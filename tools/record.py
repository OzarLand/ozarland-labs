#!/usr/bin/env python3
"""Records how a real cloud answers, to compare it with the simulated one.

It needs Python 3.9 and the `openstack` command, signed in to a project where you may create things. It makes one
network, one router, one security group, one key pair, one VM and one floating IP, then removes them:

    python3 record.py --release 2026.1 --image cirros --flavor m1.tiny --external public

Nothing is sent. The result is a file on your disk. It holds the names of the fields, a few values that say nothing
about you (a status, a protocol), and the error messages without their addresses, names and identifiers. Read it before
you share it.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time

PREFIX = "ozl-rec-"
CIDR = "10.242.77.0/24"
# Made for this file. Nobody has the private half.
PUBLIC_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f ozl-rec"

# Each step: its name, its command, and the name under which the identifier of what it makes is kept.
# `{image}` and the like are replaced before the command runs. A step whose names are not known yet is left out.
# Several steps are refused on purpose: the message of the refusal is what we want.
STEPS = [
    ("network-create", "network create ozl-rec-net", "net"),
    ("subnet-create", f"subnet create --network {{net}} --subnet-range {CIDR} ozl-rec-subnet", "subnet"),
    ("subnet-overlap", "subnet create --network {net} --subnet-range 10.242.77.128/25 ozl-rec-overlap", "overlap"),
    ("router-create", "router create ozl-rec-router", "router"),
    ("gateway-not-external", "router set --external-gateway {net} {router}", None),
    ("gateway-set", "router set --external-gateway {external} {router}", None),
    ("interface-add", "router add subnet {router} {subnet}", None),
    ("interface-twice", "router add subnet {router} {subnet}", None),
    ("router-show", "router show {router}", None),
    ("router-in-use", "router delete {router}", None),
    ("network-in-use", "network delete {net}", None),
    ("group-create", "security group create ozl-rec-group", "group"),
    ("rule-icmp", "security group rule create --protocol icmp {group}", None),
    ("rule-ssh", "security group rule create --protocol tcp --dst-port 22 {group}", None),
    ("rule-twice", "security group rule create --protocol tcp --dst-port 22 {group}", None),
    ("key-create", "keypair create --public-key {key_file} ozl-rec-key", "key"),
    ("key-twice", "keypair create --public-key {key_file} ozl-rec-key", None),
    ("vm-no-flavor", "server create --image {image} --flavor ozl-rec-none --network {net} ozl-rec-no", "no"),
    (
        "vm-create",
        "server create --image {image} --flavor {flavor} --network {net} --security-group {group}"
        " --key-name ozl-rec-key --wait ozl-rec-vm",
        "vm",
    ),
    ("vm-show", "server show {vm}", None),
    ("vm-start-active", "server start {vm}", None),
    ("ports", "port list --server {vm} --long", None),
    ("floating-create", "floating ip create {external}", "floating"),
    ("floating-add", "server add floating ip {vm} {address}", None),
    ("floating-show", "floating ip show {floating}", None),
    ("interface-needed", "router remove subnet {router} {subnet}", None),
    ("gateway-needed", "router unset --external-gateway {router}", None),
    ("group-in-use", "security group delete {group}", None),
    ("vm-stop", "server stop {vm}", None),
    ("vm-stopped", "server show {vm}", None),
    ("vm-stop-again", "server stop {vm}", None),
    ("events", "server event list {vm}", None),
]

# Only what this run has made is removed, by its identifier.
CLEANUP = [
    ("no", "server delete --wait {no}"),
    ("vm", "server delete --wait {vm}"),
    ("floating", "floating ip delete {floating}"),
    ("subnet", "router remove subnet {router} {subnet}"),
    ("router", "router delete {router}"),
    ("overlap", "subnet delete {overlap}"),
    ("subnet", "subnet delete {subnet}"),
    ("net", "network delete {net}"),
    ("group", "security group delete {group}"),
    ("key", "keypair delete ozl-rec-key"),
]

# To find what a step has made although it ended badly, such as a VM in error. `main` checks that these names are free.
LOOKUP = {
    "no": "server show ozl-rec-no",
    "vm": "server show ozl-rec-vm",
    "subnet": "subnet show ozl-rec-subnet",
    "overlap": "subnet show ozl-rec-overlap",
    "router": "router show ozl-rec-router",
    "net": "network show ozl-rec-net",
    "group": "security group show ozl-rec-group",
    "key": "keypair show ozl-rec-key",
}

# Fields whose value is the same for everyone, or chosen by this file. All the others only keep their type.
OPEN_FIELDS = {
    "admin_state_up", "cidr", "description", "direction", "enable_dhcp", "ether_type", "ip_version", "is_shared",
    "normalized_cidr", "os-dcf:diskconfig", "os-ext-sts:power_state", "os-ext-sts:task_state", "os-ext-sts:vm_state",
    "port_range_max", "port_range_min", "port_security_enabled", "progress", "protocol", "remote_ip_prefix",
    "router:external", "shared", "stateful", "status", "type", "action",
}  # fmt: skip


def clean_text(text, secrets):
    """An error message without addresses, identifiers, and the names of this account."""
    for secret in sorted(secrets, key=len, reverse=True):
        text = text.replace(secret, "<private>")
    for pattern, mark in [
        (r"https?://[^\s,'\"]+", "<url>"),
        (r"\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b", "<mail>"),
        (r"host='[^']*'", "host=<host>"),
        (r"\b(?:[\w-]+\.){2,}[A-Za-z]{2,}\b", "<host>"),
        (r"\breq-[0-9a-f-]{36}\b", "<request>"),
        (r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", "<id>"),
        (r"\b[0-9a-f]{32}\b", "<id>"),
        (r"\b(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}\b", "<mac>"),
        (r"(?<![\w:])(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}(?![\w:])", "<ip>"),
        (r"\b(?!10\.242\.77\.|0\.0\.0\.0\b)\d{1,3}(?:\.\d{1,3}){3}\b", "<ip>"),
    ]:
        text = re.sub(pattern, mark, text)
    return text.strip()


def clean_value(field, value, secrets):
    if value is None or isinstance(value, bool) or value in ("", [], {}):
        return value
    if field.lower() in ("name", "key_name") and str(value).startswith(PREFIX):
        return value
    if field.lower() in OPEN_FIELDS and isinstance(value, (str, int, float)):
        return clean_text(value, secrets) if isinstance(value, str) else value
    kinds = {str: "text", int: "number", float: "number", list: "list", dict: "object"}
    return f"<{kinds[type(value)]}>"


def clean_output(output, secrets):
    if isinstance(output, list):
        return [clean_output(row, secrets) for row in output]
    if isinstance(output, dict):
        return {field: clean_value(field, value, secrets) for field, value in output.items()}
    return None


def record(run, options, secrets=(), say=lambda text: None):
    """Plays the steps with `run(arguments) -> (code, output, errors)` and returns the recording."""
    names = {name: options[name] for name in ("image", "flavor", "external")}
    # The names you gave are private too: the recording shows the words of this file instead.
    private = [s for s in secrets if s and len(s) > 2]
    given = {value: f"<{name}>" for name, value in names.items()}
    made = {}
    steps = []

    def play(command, values):
        return run([word.format(**values) for word in command.split()])

    def show(command):
        code, output, _ = play(f"{command} -f json", names)
        return json.loads(output) if code == 0 else {}

    def clean_error(text):
        for value, mark in given.items():
            text = re.sub(rf"(?<![\w-]){re.escape(value)}(?![\w-])", mark, text)
        return clean_text(text, private)

    with tempfile.TemporaryDirectory() as folder:
        names["key_file"] = os.path.join(folder, "key.pub")
        with open(names["key_file"], "w", encoding="ascii") as file:
            file.write(PUBLIC_KEY + "\n")
        try:
            for step, command, makes in STEPS:
                if not set(re.findall(r"{(\w+)}", command)) <= names.keys():
                    say(f"{step}: left out, something before it did not work")
                    continue
                say(f"{step}: openstack {command}")
                has_output = re.search(r" (create|show|list) ", f" {command} ")
                code, output, errors = play(command + (" -f json" if has_output else ""), names)
                result = json.loads(output) if code == 0 and has_output and output.strip() else None
                if code == 0 and makes:
                    names[makes] = made[makes] = (result or {}).get("id") or (result or {}).get("ID") or "made"
                    if makes == "floating":
                        names["address"] = result["floating_ip_address"]
                steps.append(
                    {
                        "step": step,
                        "command": f"openstack {command}",
                        "code": code,
                        "error": clean_error(errors) if code else "",
                        "output": clean_output(result, private),
                    }
                )
                if step == "vm-stop" and code == 0:
                    for _ in range(60):
                        if show("server show {vm}".format(**names)).get("status") == "SHUTOFF":
                            break
                        time.sleep(2)
        finally:
            for name, command in LOOKUP.items():
                found = {} if name in made else show(command)
                if found:
                    names[name] = made[name] = found.get("id") or found["name"]
            left = []
            for name, command in CLEANUP:
                needs = set(re.findall(r"{(\w+)}", command)) | {name}
                if needs <= made.keys():
                    code, _, errors = play(command, names)
                    # An interface may never have been plugged in: its router and its subnet then go away all the same.
                    if code and "remove subnet" not in command:
                        left.append(f"openstack {command.format(**names)}\n  {errors.strip()}")
            say("Everything is removed." if not left else "NOT REMOVED. Please run again:\n" + "\n".join(left))
    return {"format": 1, "release": options["release"], "client": options.get("client", ""), "steps": steps}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--release", required=True, help="release of your cloud, such as 2026.1")
    parser.add_argument("--image", required=True, help="a small image")
    parser.add_argument("--flavor", required=True, help="a small flavor that fits the image")
    parser.add_argument("--external", required=True, help="the external network")
    parser.add_argument("--output", default="recording.json")
    options = parser.parse_args()

    def run(arguments):
        done = subprocess.run(["openstack", *arguments], capture_output=True, text=True, check=False)
        return done.returncode, done.stdout, done.stderr

    code, output, errors = run(["token", "issue", "-f", "json"])
    if code:
        sys.exit(f"The openstack command is not signed in:\n{errors}")
    for kind in ("network", "subnet", "router", "security group", "keypair", "server"):
        code, output, errors = run([*kind.split(), "list", "-f", "json"])
        if code:
            sys.exit(errors)
        if any(str(item["Name"]).startswith(PREFIX) for item in json.loads(output)):
            sys.exit(f"This project already has a {kind} whose name starts with {PREFIX}. Remove it first.")

    print(f"This creates a few things named {PREFIX}* in your project, one VM included, then removes them.")
    print("It takes a few minutes. Use a test project, not one in production.")
    if input("Type yes to go on: ").strip() != "yes":
        sys.exit("Nothing was done.")

    plain = ("OS_IDENTITY_API_VERSION", "OS_INTERFACE", "OS_AUTH_TYPE")
    secrets = [value for name, value in os.environ.items() if name.startswith("OS_") and name not in plain]
    client = run(["--version"])[1].strip()
    recording = record(run, {**vars(options), "client": client}, secrets, say=print)
    with open(options.output, "w", encoding="utf-8") as file:
        json.dump(recording, file, indent=2)
        file.write("\n")
    print(f"\nWritten: {options.output}. Read it before you share it: it must hold nothing about you or your cloud.")


if __name__ == "__main__":
    main()
