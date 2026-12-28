"""Makes the real `openstack` client run in a browser, in front of the simulated cloud.

Only what the browser lacks is replaced: the network, the clock that `--wait` waits on, and three system calls.
The commands, their options, their output and their error messages are those of the client itself.
"""

import io
import itertools
import json
import logging
import os
import pathlib
import sys
import time
import types

import lab_cloud  # provided by the page: the simulated cloud

sys.path.insert(0, "/client")

for name in ("getuid", "geteuid", "getgid", "getegid"):
    setattr(os, name, lambda: 1000)

# The SDK looks at the machine to choose between IPv4 and IPv6, and at the shell it was started from.
psutil = types.ModuleType("psutil")
psutil.net_if_addrs = dict
psutil.process_iter = lambda *args, **kwargs: iter(())
sys.modules["psutil"] = psutil

# Waiting moves the clock of the simulation; nobody has to sit through it.
time.sleep = lab_cloud.advance

import autopage  # noqa: E402
import requests  # noqa: E402
from requests.adapters import BaseAdapter  # noqa: E402


class LabAdapter(BaseAdapter):
    """Hands each HTTP request to the simulated cloud. Nothing leaves the page."""

    def send(self, request, **kwargs):
        body = request.body.read() if hasattr(request.body, "read") else request.body
        if isinstance(body, bytes):
            body = body.decode(errors="replace")
        status, headers, text = json.loads(
            lab_cloud.handle(request.method, request.url, json.dumps(dict(request.headers)), body)
        )
        if status == 0:
            raise requests.exceptions.ConnectionError(text, request=request)
        response = requests.Response()
        response.status_code = status
        response.headers.update(headers)
        response._content = text.encode()
        response._content_consumed = True
        response.raw = io.BytesIO(response._content)
        response.url = request.url
        response.request = request
        response.connection = self
        response.encoding = "utf-8"
        response.reason = ""
        return response

    def close(self):
        pass


requests.Session.get_adapter = lambda self, url, _adapter=LabAdapter(): _adapter

sys.argv = ["openstack"]  # the client takes its own name from here
from openstackclient import shell  # noqa: E402

from openstackclient.common.clientmanager import ClientManager  # noqa: E402
from openstackclient.volume import client as volume_client  # noqa: E402
from osc_lib.clientmanager import ClientCache  # noqa: E402

BASE_ENV = dict(os.environ)


class Screen(io.StringIO):
    """Collects what the client prints. On a terminal, the client fits its tables to the width."""

    def __init__(self, terminal, live=False):
        super().__init__()
        self.terminal = terminal
        self.live = live

    def write(self, text):
        """A long command shows its output while it runs."""
        if not self.live:
            return super().write(text)
        lab_cloud.show(text)
        return len(text)

    @property
    def encoding(self):
        return "utf-8"

    def isatty(self):
        return self.terminal


# The page scrolls by itself: long help texts do not go through `less`.
autopage.AutoPager.to_terminal = lambda self: False


def _read_files(folders):
    files = {}
    for path in itertools.chain.from_iterable(pathlib.Path(folder).rglob("*") for folder in folders):
        # The client keeps its own cache there: it is not the learner's.
        if path.is_file() and ".cache" not in path.parts:
            files[str(path)] = path.read_bytes().decode(errors="replace")
    return files


def _write_files(folders, wanted):
    for folder in folders:
        pathlib.Path(folder).mkdir(parents=True, exist_ok=True)
    for path in _read_files(folders):
        if path not in wanted:
            os.unlink(path)
    for path, text in wanted.items():
        target = pathlib.Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
        target.chmod(0o644)


def _forget_connections():
    """The client keeps its connections, so its account, until its process ends. Here each command is a new one."""
    for owner in ClientManager.__mro__:
        for name, value in vars(owner).items():
            if isinstance(value, ClientCache):
                value._handle = None
    # The client removes this line each time it makes a volume client, and fails when it is no longer there.
    volume_client.API_VERSIONS.setdefault("2", "cinderclient.v2.client.Client")


def _openstack(args):
    _forget_connections()
    return shell.main(args)


# What the learner can run. `kolla.py` adds `kolla-ansible` in the labs that have it.
PROGRAMS = {"openstack": _openstack}


def run(request):
    """Runs one command line. The learner's files come in with it and go out with its result."""
    request = json.loads(request)
    os.environ.clear()
    os.environ.update(BASE_ENV)
    os.environ.update(request["env"])
    _write_files(request["folders"], request["files"])
    os.chdir(request["cwd"] if os.path.isdir(request["cwd"]) else request["home"])

    streams = sys.stdin, sys.stdout, sys.stderr
    sys.stdin, sys.stdout, sys.stderr = (
        io.StringIO(request["stdin"]),
        Screen(request["terminal"], request["live"]),
        Screen(request["terminal"], request["live"]),
    )
    os.get_terminal_size = lambda *args: os.terminal_size((request["columns"], 40))
    sys.argv = [request["program"], *request["args"]]
    try:
        code = PROGRAMS[request["program"]](request["args"])
    except SystemExit as stop:
        code = stop.code
    except Exception as error:  # the client prints its own errors: this one is ours
        print(f"The client stopped: {type(error).__name__}: {error}", file=sys.stderr)
        code = 1
    finally:
        out, err = sys.stdout.getvalue(), sys.stderr.getvalue()
        sys.stdin, sys.stdout, sys.stderr = streams
        # Each command sets up its logs; without this the messages of the next one would come out twice.
        logging.getLogger().handlers.clear()
    if isinstance(code, str):
        err, code = f"{err}{code}\n", 1
    files = _read_files(request["folders"])
    return json.dumps({"stdout": out, "stderr": err, "code": int(code or 0), "files": files})
