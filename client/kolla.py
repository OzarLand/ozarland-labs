# SPDX-License-Identifier: GPL-3.0-or-later
"""Makes the real `kolla-ansible` run in a browser, in front of the simulated hosts.

`kolla-ansible` starts `ansible-playbook`, which starts one process per host and per task, and each of them sends a
module to a host over SSH. A browser has no process and no SSH: here everything runs in this process, one task after the
other, and each module goes to the simulated hosts. Playbooks, roles, variables, templates, handlers and results are
handled by Ansible itself.

This file works inside ansible-core, so it has its licence: GNU General Public License, version 3 or later.
"""

import atexit
import collections
import contextlib
import contextvars
import copy
import fnmatch
import gc
import inspect
import io
import itertools
import json
import os
import operator
import re
import runpy
import shlex
import shutil
import signal
import subprocess
import sys
import threading
import types
import typing

import multiprocessing.queues

import lab_cloud  # provided by the page: the simulated cloud, and its hosts

LIBRARY = "/kolla"
SHARE = f"{LIBRARY}/share/kolla-ansible"
FOLDER = "/tmp/.ansible-remote"


def _stand_in(name, **content):
    """A module of the standard library that a browser does not have."""
    try:
        __import__(name)
    except ImportError:
        module = types.ModuleType(name)
        module.__dict__.update(content)
        sys.modules[name] = module


_stand_in("fcntl", LOCK_EX=2, LOCK_UN=8, LOCK_SH=1, LOCK_NB=4, lockf=lambda *args: None, flock=lambda *args: None)
_stand_in("termios")
_stand_in("grp", getgrgid=lambda gid: types.SimpleNamespace(gr_name="root"))
_stand_in("pwd")
import pwd  # noqa: E402

if not hasattr(pwd, "getpwuid"):
    pwd.getpwuid = lambda uid: types.SimpleNamespace(pw_name="root", pw_dir="/root", pw_uid=uid)
_stand_in("_posixshmem", shm_open=None, shm_unlink=None)
_stand_in("_multiprocessing", SemLock=type("SemLock", (), {"SEM_VALUE_MAX": 1}))

SETTINGS = {
    "ANSIBLE_COLLECTIONS_PATH": LIBRARY,
    "ANSIBLE_HOME": "/tmp/.ansible",
    "ANSIBLE_LOCAL_TEMP": "/tmp/.ansible-local",
    "KOLLA_ANSIBLE_DATA_FILES_PATH": SHARE,
    "ANSIBLE_FORKS": "1",
    "ANSIBLE_DEPRECATION_WARNINGS": "False",
}


class _Queue:
    """What the processes of Ansible use to talk. Here there is one process."""

    def __init__(self, *args, **kwargs):
        self.items = collections.deque()
        self.on_put = lambda: None

    def put(self, item):
        self.items.append(item)
        self.on_put()

    def get(self):
        return self.items.popleft()

    def close(self):
        pass


class _Idle:
    """A process or a thread that never starts."""

    exitcode = 0

    def __init__(self, *args, **kwargs):
        pass

    def start(self):
        pass

    def join(self, *args):
        pass

    terminate = close = join

    def is_alive(self):
        return False


multiprocessing.queues.SimpleQueue = _Queue
if not hasattr(os, "register_at_fork"):
    os.register_at_fork = lambda **steps: None


def _look_here(path):
    """The module `stat` on the deploy host itself: does the learner have this file?"""
    if path == "/etc/localtime":
        # It has the time zone, as any computer.
        return {"exists": True, "path": path, "isdir": False, "isreg": True, "islnk": False}
    if not os.path.exists(path):
        return {"exists": False}
    folder = os.path.isdir(path)
    return {"exists": True, "path": path, "isdir": folder, "isreg": not folder, "islnk": False, "writeable": True}


def _write_here(path, text):
    """The module `copy` on the deploy host: a file of the learner, made from a template."""
    before = open(path).read() if os.path.isfile(path) else None
    with open(path, "w") as file:
        file.write(text)
    return {"changed": before != text, "dest": path}


def _find_here(args):
    """The module `find` on the deploy host: the learner's files of a folder."""
    paths, patterns, recurse = args.get("paths", args.get("path")), args.get("patterns", args.get("pattern", "*")), args.get("recurse")
    found = []
    for path in [paths] if isinstance(paths, str) else paths:
        for folder, folders, files in os.walk(path):
            found += [os.path.join(folder, name) for name in files if _matches(name, patterns)]
            if not recurse:
                break
    return {"changed": False, "files": [{"path": path} for path in sorted(found)], "matched": len(found), "examined": len(found)}


def _matches(name, patterns):
    patterns = patterns.split(",") if isinstance(patterns, str) else patterns
    return any(fnmatch.fnmatch(name, pattern) for pattern in patterns)


def _command_here(line):
    """A command that a role runs on the deploy host: a Python program of Kolla-Ansible, or `grep` in one file."""
    words = shlex.split(line)
    if line in ("pgrep nscd", "true"):
        return {"changed": True, "rc": int(line != "true"), "stdout": "", "stdout_lines": [], "stderr": "", "stderr_lines": []}
    if words[0] == "grep" and len(words) == 3:
        with open(words[2]) as file:
            found = [text.rstrip("\n") for text in file if re.search(words[1], text.rstrip("\n"))]
        return {"changed": True, "rc": 0 if found else 1, "stdout": "\n".join(found), "stdout_lines": found, "stderr": "", "stderr_lines": []}
    if not words[1:] or not words[1].startswith(SHARE):
        raise FileNotFoundError(2, "Not simulated on this computer", line)
    _, program, *args = words
    before, output = sys.argv, io.StringIO()
    sys.argv = [program, *args]
    try:
        with contextlib.redirect_stdout(output), contextlib.suppress(SystemExit):
            runpy.run_path(program, run_name="__main__")
    finally:
        sys.argv = before
    text = output.getvalue().rstrip("\n")
    return {"changed": True, "rc": 0, "stdout": text, "stdout_lines": text.split("\n"), "stderr": "", "stderr_lines": []}


def _prepare_screens():
    """Ansible prepares its two outputs for the processes that it starts. There are none."""
    for screen in sys.stdout, sys.stderr:
        screen.buffer = types.SimpleNamespace(write=screen.write, flush=screen.flush)
        screen.reconfigure = lambda **options: None


def _forget_ansible():
    """Python keeps what the last run loaded, some 60 MB, as long as one of these places remembers it."""
    for name in [n for n in sys.modules if n.split(".")[0] in ("ansible", "ansible_collections")]:
        del sys.modules[name]
    ours = lambda thing: "ansible" in str(getattr(getattr(thing, "__self__", thing), "__module__", "")) or "ansible" in type(thing).__module__
    sys.meta_path[:] = [finder for finder in sys.meta_path if not ours(finder)]
    sys.path_hooks[:] = [hook for hook in sys.path_hooks if not ours(hook)]
    for path in [p for p, finder in sys.path_importer_cache.items() if ours(finder)]:
        del sys.path_importer_cache[path]
    for clear in typing._cleanups:
        clear()
    for number in (signal.SIGTERM, signal.SIGINT):
        signal.signal(number, signal.SIG_DFL)
    # This process never ends, and never makes another one.
    os.register_at_fork = lambda **functions: None
    atexit.register = lambda function, *args, **kwargs: function
    gc.collect()


def _load_ansible():
    """Loads Ansible as a new process does, and makes it run each task here, in front of the simulated hosts."""
    _forget_ansible()

    _prepare_screens()
    from ansible.utils import multiprocessing as processes

    processes.context = types.SimpleNamespace(
        Process=_Idle, SimpleQueue=_Queue, Lock=threading.RLock, RLock=threading.RLock, parent_process=lambda: None
    )
    from ansible._internal import _task
    from ansible.errors import AnsibleConnectionFailure
    from ansible.executor.process import worker
    from ansible.executor.task_executor import TaskExecutor
    from ansible.plugins import strategy
    from ansible.plugins.action import ActionBase
    from ansible.utils.hashing import secure_hash_s

    strategy.threading = types.SimpleNamespace(
        Thread=_Idle, Lock=threading.RLock, RLock=threading.RLock, Condition=threading.Condition
    )
    prepare = strategy.StrategyBase.__init__

    def init(self, tqm):
        prepare(self, tqm)
        results = tqm._final_q
        # The loop that reads the results stops at this mark. It starts again with the next result.
        results.get = lambda: results.items.popleft() if results.items else strategy.StrategySentinel()
        results.on_put = lambda: strategy.results_thread_main(self)

    def start(self):
        task = self._task.copy()
        task._uuid = self._task._uuid
        with _task.TaskContext(task):
            result = TaskExecutor(
                self._host,
                task,
                self._task_vars,
                self._play_context,
                self._loader,
                self._shared_loader_obj,
                self._final_q,
                self._variable_manager,
            ).run()
        self._final_q.send_task_result(
            worker._RawTaskResult(host=self._host, task=self._task, return_data=result, task_fields=task.dump_attrs())
        )

    strategy.StrategyBase.__init__ = init
    worker.WorkerProcess.start = start
    worker.WorkerQueue = _Queue

    _hurry()
    sent = {}

    def execute(self, module_name=None, module_args=None, tmp=None, task_vars=None, **kwargs):
        args = dict(self._task.args if module_args is None else module_args)
        host = self._task.delegate_to or task_vars["inventory_hostname"]
        module = (module_name or self._task.action).rpartition(".")[2]
        if host == "localhost" and module == "stat":
            return {"changed": False, "stat": _look_here(args["path"])}
        if host == "localhost" and module == "find":
            return _find_here(args)
        if host == "localhost" and module == "command":
            return _command_here(args.get("_raw_params") or args["cmd"])
        if host == "localhost" and module == "copy" and args.get("src") in sent:
            return _write_here(args["dest"], sent.pop(args["src"]))
        source = args.get("src")
        answer = json.loads(
            lab_cloud.module(
                host,
                module,
                json.dumps(args, default=str),
                sent.pop(source, None) if isinstance(source, str) else None,
                bool(self._task.check_mode),
            )
        )
        if answer.get("unreachable"):
            raise AnsibleConnectionFailure(answer["msg"])
        if "text" in answer:
            answer["stat"]["checksum"] = secure_hash_s(answer.pop("text"))
        return answer

    def send(self, local_path, remote_path):
        with open(local_path) as file:
            sent[remote_path] = file.read()
        return remote_path

    def open_folder(self, *args, **kwargs):
        self._connection._shell.tmpdir = FOLDER
        return FOLDER

    def close_folder(self, *args, **kwargs):
        self._connection._shell.tmpdir = None

    ActionBase._execute_module = execute
    ActionBase._transfer_file = send
    ActionBase._make_tmp_path = open_folder
    ActionBase._remove_tmp_path = close_folder
    ActionBase._fixup_perms2 = lambda self, *args, **kwargs: []
    ActionBase._remote_expand_user = lambda self, path, *args, **kwargs: path


def _hurry():
    """The same results in less time. Ansible does this work again for every template, on several cores."""
    from ansible._internal._templating import _jinja_bits, _lazy_containers

    # The code made from a template depends on its text and on the way to read it.
    kept = _hurry.templates
    environment = _jinja_bits.AnsibleEnvironment
    compile_template = environment.compile

    def compile_once(self, source, name=None, filename=None, raw=False, defer_init=False):
        if not isinstance(source, str):
            return compile_template(self, source, name, filename, raw, defer_init)
        reading = _jinja_bits._TemplateCompileContext.current(optional=True)
        marks = (self.block_start_string, self.block_end_string, self.variable_start_string, self.variable_end_string)
        marks += (self.comment_start_string, self.comment_end_string, self.line_statement_prefix, self.line_comment_prefix)
        marks += (self.trim_blocks, self.lstrip_blocks, self.newline_sequence, self.keep_trailing_newline)
        key = (str(source), name, filename, raw, defer_init, marks, reading and reading.escape_backslashes)
        if key not in kept:
            kept[key] = compile_template(self, source, name, filename, raw, defer_init)
        return kept[key]

    environment.compile = compile_once

    # Each template wraps all the variables of its host, several hundred, before it reads a few of them.
    class Wrapped(tuple):
        __slots__ = ()
        value = property(operator.itemgetter(0))

        def __new__(cls, value):
            return tuple.__new__(cls, (value,))

    def wrap(values):
        return map(tuple.__new__, itertools.repeat(Wrapped), zip(values))

    # The same variables serve for many templates: the wrapped ones are kept, and copied in one go.
    ready = {}

    def wrap_items(values):
        if len(values) < 100:
            return zip(values.keys(), wrap(values.values()))
        names, wrapped = ready.get(id(values), ((), {}))
        now = list(values.values())
        if len(names) != len(values) or not all(map(operator.is_, names, values)) or not all(
            map(operator.is_, map(operator.itemgetter(0), wrapped.values()), now)
        ):
            wrapped = dict(zip(values.keys(), wrap(now)))
            if len(ready) > 50:
                ready.clear()
            ready[id(values)] = (list(values), wrapped)
        return wrapped

    def source(values, lazy_options):
        templar = _lazy_containers.TemplateContext.current().templar
        items = wrap_items(values) if isinstance(values, dict) else wrap(values)
        return _lazy_containers._LazyValueSource(source=items, templar=templar, lazy_options=lazy_options)

    _lazy_containers._LazyValue = Wrapped
    for container in ("Dict", "List"):
        getattr(_lazy_containers, f"_AnsibleLazyTemplate{container}")._lazy_values = staticmethod(source)

    # The variables of a group are in many files, which do not change during a run. Ansible joins them for each task.
    from ansible.plugins.vars import host_group_vars

    load = host_group_vars.VarsModule.load_found_files
    joined = {}

    def load_once(self, loader, data, found_files):
        key = tuple(found_files)
        if key not in joined:
            joined[key] = load(self, loader, {}, found_files)
        return host_group_vars.combine_vars(data, joined[key])

    host_group_vars.VarsModule.load_found_files = load_once

    # For each task, Ansible marks each variable a second time, for the old name `vars`. A text always gets the same mark.
    from ansible.vars import manager

    mark = manager._DEPRECATE_VARS.tag
    marked = {}

    def mark_once(value):
        if not isinstance(value, str):
            return mark(value)
        found = marked.get(id(value))
        if found is None or found[0] is not value:
            found = marked[id(value)] = (value, mark(value))
        return found[1]

    manager._DEPRECATE_VARS = types.SimpleNamespace(tag=mark_once)

    # A task is copied several times, with about forty fields each time.
    from ansible.playbook import base
    from ansible.utils.sentinel import Sentinel

    copy_fields = base.FieldAttributeBase.copy
    plans = {}

    def plan(kind):
        """The fields of a kind of object: where to read each one, where to write it. None when a field is special."""
        fields = []
        for name, field in kind.fattributes.items():
            if inspect.getattr_static(kind, name) is not field:
                return None
            fields.append((f"_{name}", [f"_{n}" for n in (field.name, field.alias) if n]))
        return fields if kind.__setattr__ is object.__setattr__ else None

    def copy_fast(self):
        kind = type(self)
        if kind not in plans:
            plans[kind] = plan(kind)
        if plans[kind] is None:
            return copy_fields(self)
        new, here = kind(), self.__dict__
        there = new.__dict__
        for source, targets in plans[kind]:
            value = here[source] if source in here else getattr(self, source, Sentinel)
            if value is not None and value is not Sentinel and type(value) not in (bool, int, str):
                value = copy.copy(value)
            for target in targets:
                there[target] = value
        for name in ("_loader", "_variable_manager", "_origin", "_validated", "_finalized", "_uuid"):
            there[name] = getattr(self, name)
        if hasattr(self, "_ds"):
            new._ds = self._ds
        return new

    base.FieldAttributeBase.copy = copy_fast


_hurry.templates = {}


def _start(command, program, args):
    """Runs a command of Ansible, as `ansible.cli.CLI.cli_executor` does."""
    from ansible.errors import AnsibleError

    try:
        # What the run writes in the variables of its context goes away with it.
        return contextvars.copy_context().run(lambda: command([program, *args]).run())
    except AnsibleError as error:
        print(f"[ERROR]: {error}", file=sys.stderr)
        return error.exit_code if hasattr(error, "exit_code") else 1
    except SystemExit as stop:
        return stop.code


def _ansible_playbook(args):
    _load_ansible()
    from ansible.cli.playbook import PlaybookCLI

    return _start(PlaybookCLI, "ansible-playbook", args)


def _ansible(args):
    os.environ.update(SETTINGS)
    _load_ansible()
    from ansible.cli.adhoc import AdHocCLI

    return _start(AdHocCLI, "ansible", args)


def _ansible_inventory(args):
    os.environ.update(SETTINGS)
    _load_ansible()
    from ansible.cli.inventory import InventoryCLI

    return _start(InventoryCLI, "ansible-inventory", args)


def _ansible_vault(args):
    os.environ.update(SETTINGS)
    helps = not args or {"-h", "--help", "--version"} & set(args)
    if "edit" in args[:1] or "create" in args[:1]:
        return _refuse(f"ansible-vault {args[0]}: it opens an editor, and this is not simulated. Use decrypt or view.")
    if not helps and not any(arg.startswith(("--vault-password-file", "--vault-pass-file", "--vault-id")) for arg in args):
        return _refuse("ansible-vault: without --vault-password-file, it asks for a password on the keyboard. This page cannot: put the password in a file.")
    _load_ansible()
    from ansible.cli.vault import VaultCLI

    return _start(VaultCLI, "ansible-vault", args)


def _ansible_galaxy(args):
    """Nothing is downloaded: the page already has what the roles need. The names come from the list that is asked for."""
    import yaml

    with open(args[args.index("--requirements-file") + 1]) as file:
        wanted = yaml.safe_load(file)["collections"]
    root = os.path.expanduser("~/.ansible/collections/ansible_collections")
    print("Starting galaxy collection install process\nProcess install dependency map\nStarting collection install process")
    for collection in wanted:
        name = collection["name"]
        if name.startswith("https://"):
            name = "openstack.kolla"
        folder = f"{root}/{name.replace('.', '/')}"
        os.makedirs(folder, exist_ok=True)
        with open(f"{folder}/README.md", "w") as file:
            file.write(f"{name}. In this simulation, the collection itself is inside the page.\n")
        print(f"Installing '{name}' to '{folder}'\n{name} was installed successfully")


_STARTED = {"ansible-playbook": _ansible_playbook, "ansible-galaxy": _ansible_galaxy}


def _run(command, check=False, **kwargs):
    """`subprocess.run`, for the programs that this deploy host has."""
    program, *args = command
    if program not in _STARTED:
        raise FileNotFoundError(2, "Not simulated", program)
    code = _STARTED[program](args) or 0
    if check and code:
        raise subprocess.CalledProcessError(code, command)
    return subprocess.CompletedProcess(command, code)


subprocess.run = _run


def _kolla_ansible(args):
    os.environ.update(SETTINGS)
    reason = lab_cloud.refuse(json.dumps(args))
    if reason:
        print(f"kolla-ansible: {reason}", file=sys.stderr)
        return 2
    from cliff.app import App
    from kolla_ansible.cmd.kolla_ansible import main

    # `openstack` uses the same library, which reads the name of the program once.
    before, App.NAME = App.NAME, "kolla-ansible"
    try:
        return main(args)
    except SystemExit as stop:
        return stop.code
    finally:
        App.NAME = before


def _genpwd(args):
    """The real program, with shorter SSH keys: seven keys of 4096 bits take forty seconds in a browser."""
    _prepare_screens()
    from kolla_ansible.cmd import genpwd

    genpwd.generate_RSA.__defaults__ = (1024,)
    # The page keeps no modes. A password in the file means that the program has already been there, and closed it.
    path = "/etc/kolla/passwords.yml"
    if os.path.exists(path):
        with open(path) as file:
            if re.search(r"^\w+: *\S", file.read(), re.M):
                os.chmod(path, 0o600)
    genpwd.main()


# The two programs below are simulated: a page cannot install anything. The files that they leave are the real ones.

RELEASE = "2026.1"
TOOLS = ["ansible", "ansible-inventory", "ansible-vault", "kolla-ansible", "kolla-genpwd"]
OUTSIDE = """error: externally-managed-environment

\u00d7 This environment is externally managed
\u2570\u2500> To install Python packages system-wide, try apt install
    python3-xyz, where xyz is the package you are trying to
    install.

    If you wish to install a non-Debian-packaged Python package,
    create a virtual environment using python3 -m venv path/to/venv.
    Then use path/to/venv/bin/python and path/to/venv/bin/pip. Make
    sure you have python3-full installed.

hint: See PEP 668 for the detailed specification."""


def _program(venv, *names):
    """A small file for each program of a virtual environment."""
    for name in names:
        with open(f"{venv}/bin/{name}", "w") as file:
            file.write(f"#!/bin/sh\n# In this simulation, the program itself is inside the page.\nexport VIRTUAL_ENV={venv}\nexec in-page {name} \"$@\"\n")


def _refuse(text, code=1):
    print(text, file=sys.stderr)
    return code


def _python(args):
    if args in (["--version"], ["-V"]):
        print("Python 3.12.3")
        return 0
    if args[:2] == ["-m", "pip"]:
        return _pip(args[2:])
    if args[:2] != ["-m", "venv"] or len(args) != 3 or args[2].startswith("-"):
        return _refuse("python3: only this is simulated here: python3 -m venv <folder>")
    venv = os.path.abspath(os.path.expanduser(args[2]))
    if not venv.startswith(os.environ["HOME"] + "/"):
        return _refuse("python3: in this simulation, put the virtual environment in your home folder, such as ~/kolla-venv")
    os.makedirs(f"{venv}/bin", exist_ok=True)
    with open(f"{venv}/bin/activate", "w") as file:
        file.write(f"# This file must be used with \"source bin/activate\" from bash\nexport VIRTUAL_ENV={venv}\nexport PATH=\"$VIRTUAL_ENV/bin:$PATH\"\n")
    with open(f"{venv}/pyvenv.cfg", "w") as file:
        file.write("home = /usr/bin\ninclude-system-site-packages = false\nversion = 3.12.3\n")
    _program(venv, "pip", "pip3", "python3")
    return 0


def _versions():
    """The packages that the page has for Kolla-Ansible, with their versions."""
    names = (name[: -len(".dist-info")].replace("_", "-") for name in os.listdir(LIBRARY) if name.endswith(".dist-info"))
    # The collections come from this package here. On a real computer `install-deps` brings them.
    return sorted(name for name in names if not name.startswith("ansible-1"))


def _pip(args):
    venv = os.environ.get("VIRTUAL_ENV")
    if args in (["--version"], ["-V"]):
        print(f"pip 24.0 from {venv or '/usr'}/lib/python3/{'site' if venv else 'dist'}-packages/pip (python 3.12)")
        return 0
    if args[:1] != ["install"]:
        return _refuse("pip: only \"pip install\" is simulated here.")
    if not venv:
        return _refuse(OUTSIDE)
    wanted = [arg for arg in args[1:] if arg not in ("-U", "--upgrade", "-q", "--quiet")]
    if not wanted or any(arg.startswith("-") for arg in wanted):
        return _refuse("ERROR: You must give at least one requirement to install (see \"pip help install\")\nThis simulation knows no other option than -U.")
    for name in wanted:
        if name in ("pip", "setuptools", "wheel"):
            print(f"Requirement already satisfied: {name} in {venv}/lib/python3.12/site-packages")
            continue
        address, _, release = name.partition("@")
        places = [f"git+https://{place}/openstack/kolla-ansible{end}" for place in ("opendev.org", "github.com") for end in ("", ".git")]
        if name != "kolla-ansible==22.2.0" and (address not in places or release not in (f"stable/{RELEASE}", "22.2.0")):
            if "kolla-ansible" not in name:
                return _refuse(f"pip: {name} is not simulated. This page has Kolla-Ansible {RELEASE}, and what comes with it.")
            return _refuse(
                f"This is not the release {RELEASE} of Kolla-Ansible, and the page only has that one.\n"
                "On a real computer pip would say nothing: it would install another release, which deploys another OpenStack.\n"
                f"Name the release at the end of the address: git+https://opendev.org/openstack/kolla-ansible@stable/{RELEASE}"
            )
        if release:
            print(f"Collecting {name}\n  Cloning {address[4:]} (to revision {release}) to /tmp/pip-req-build")
        packages = _versions()
        for package in packages:
            print(f"Collecting {'=='.join(package.rsplit('-', 1))}")
        print(f"Installing collected packages: {', '.join(p.rsplit('-', 1)[0] for p in packages)}\nSuccessfully installed {' '.join(packages)}")
        for folder in "etc_examples/kolla", "ansible/inventory":
            shutil.copytree(f"{SHARE}/{folder}", f"{venv}/share/kolla-ansible/{folder}", dirs_exist_ok=True)
        shutil.copy(f"{SHARE}/init-runonce", f"{venv}/share/kolla-ansible/init-runonce")
        _program(venv, *TOOLS)
    return 0


sys.path.append(LIBRARY)
PROGRAMS.update({"ansible": _ansible, "ansible-inventory": _ansible_inventory, "ansible-vault": _ansible_vault, "kolla-genpwd": _genpwd})  # noqa: F821
PROGRAMS.update({"python3": _python, "pip": _pip, "pip3": _pip})  # noqa: F821
PROGRAMS["kolla-ansible"] = _kolla_ansible  # noqa: F821, the table of `bootstrap.py`, which runs before this file
