# SPDX-License-Identifier: GPL-3.0-or-later
"""Makes the real `kolla-ansible` run in a browser, in front of the simulated hosts.

`kolla-ansible` starts `ansible-playbook`, which starts one process per host and per task, and each of them sends a
module to a host over SSH. A browser has no process and no SSH: here everything runs in this process, one task after the
other, and each module goes to the simulated hosts. Playbooks, roles, variables, templates, handlers and results are
handled by Ansible itself.

This file works inside ansible-core, so it has its licence: GNU General Public License, version 3 or later.
"""

import collections
import contextlib
import copy
import fnmatch
import inspect
import io
import itertools
import json
import os
import operator
import runpy
import shlex
import subprocess
import sys
import threading
import types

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
    if not os.path.exists(path):
        return {"exists": False}
    folder = os.path.isdir(path)
    return {"exists": True, "path": path, "isdir": folder, "isreg": not folder, "islnk": False}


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


def _python_here(line):
    """A Python program of Kolla-Ansible that a role runs on the deploy host."""
    interpreter, program, *args = shlex.split(line)
    if not program.startswith(SHARE):
        raise FileNotFoundError(2, "Not simulated", program)
    before, output = sys.argv, io.StringIO()
    sys.argv = [program, *args]
    try:
        with contextlib.redirect_stdout(output), contextlib.suppress(SystemExit):
            runpy.run_path(program, run_name="__main__")
    finally:
        sys.argv = before
    text = output.getvalue().rstrip("\n")
    return {"changed": True, "rc": 0, "stdout": text, "stdout_lines": text.split("\n"), "stderr": "", "stderr_lines": []}


def _load_ansible():
    """Loads Ansible as a new process does, and makes it run each task here, in front of the simulated hosts."""
    for name in [n for n in sys.modules if n.split(".")[0] in ("ansible", "ansible_collections")]:
        del sys.modules[name]

    # Ansible prepares its two outputs for the processes that it starts. There are none.
    for screen in sys.stdout, sys.stderr:
        screen.buffer = types.SimpleNamespace(write=screen.write, flush=screen.flush)
        screen.reconfigure = lambda **options: None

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
            return _python_here(args["_raw_params"])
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


def _ansible_playbook(args):
    _load_ansible()
    from ansible.cli.playbook import PlaybookCLI

    try:
        return PlaybookCLI(["ansible-playbook", *args]).run()
    except SystemExit as stop:
        return stop.code


_STARTED = {"ansible-playbook": _ansible_playbook}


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
    from kolla_ansible.cmd.kolla_ansible import main

    try:
        return main(args)
    except SystemExit as stop:
        return stop.code


sys.path.append(LIBRARY)
PROGRAMS["kolla-ansible"] = _kolla_ansible  # noqa: F821, the table of `bootstrap.py`, which runs before this file
