"""Packs the wheels of the client into one archive. Runs inside Pyodide, so the compiled files fit its Python."""

import configparser
import io
import json
import pathlib
import py_compile
import shutil
import tarfile
import zipfile

ROOT = pathlib.Path("/pack")

# Never loaded by the commands of the labs. Everything else stays, licences included.
DROPPED = [
    "setuptools*",
    "pkg_resources",
    "_distutils_hack",
    "distutils-precedence.pth",
    "bin",
    "*/tests",
    "*/test",
    "netaddr/eui/*.txt",
    "netaddr/eui/*.idx",
    "netaddr/ip/*.xml",
    "**/locale",
    "**/*.pyi",
    "**/*.c",
    "**/*.h",
    "**/*.pxd",
    "**/*.pyx",
]
KEPT_LEXERS = {"__init__.py", "_mapping.py", "python.py", "special.py", "text.py"}


def drop(path):
    shutil.rmtree(path) if path.is_dir() else path.unlink(missing_ok=True)


def unpack(wheels):
    for wheel in wheels:
        with zipfile.ZipFile(wheel) as archive:
            archive.extractall(ROOT)
    # Some wheels put part of their files in `<name>.data/purelib`.
    for lib in [*ROOT.glob("*.data/purelib"), *ROOT.glob("*.data/platlib")]:
        shutil.copytree(lib, ROOT, dirs_exist_ok=True)
    for data in ROOT.glob("*.data"):
        shutil.rmtree(data)


def trim():
    for pattern in DROPPED:
        for path in list(ROOT.glob(pattern)):
            if path.exists():
                drop(path)
    for lexer in (ROOT / "pygments/lexers").glob("*.py"):
        if lexer.name not in KEPT_LEXERS:
            lexer.unlink()


def compile_all():
    """Replaces each module by its compiled form: the client then starts about two seconds sooner."""
    for source in list(ROOT.rglob("*.py")):
        name = "/" + str(source.relative_to(ROOT))
        py_compile.compile(
            source,
            cfile=source.with_suffix(".pyc"),
            dfile=name,
            doraise=True,
            invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH,
        )
        source.unlink()


def command_names():
    """The commands the terminal completes with Tab."""
    names = set()
    for path in [*ROOT.glob("python_openstackclient-*.dist-info/entry_points.txt"), *ROOT.glob("osc_placement-*.dist-info/entry_points.txt")]:
        parser = configparser.ConfigParser(delimiters=("=",), strict=False)
        parser.optionxform = str
        parser.read_string(path.read_text())
        for section in parser.sections():
            kept = ("compute.v2", "image.v2", "network.v2", "identity.v3", "common", "volume.v3", "placement.v1")
            if section.startswith("openstack.") and section.endswith(kept):
                names.update(option.replace("_", " ") for option in parser.options(section))
    return sorted(names)


def write(target):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(p for p in ROOT.rglob("*") if p.is_file()):
            info = zipfile.ZipInfo(str(path.relative_to(ROOT)), (2026, 4, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, path.read_bytes())
    pathlib.Path(target).write_bytes(buffer.getvalue())


def pack(wheels):
    unpack(wheels)
    commands = command_names()
    trim()
    compile_all()
    write("/client.zip")
    return json.dumps(commands)


# The part of each collection that the roles of Kolla-Ansible name, with its licence.
COLLECTIONS = {
    "ansible/posix": ["modules/authorized_key.py", "modules/firewalld.py", "modules/selinux.py", "modules/sysctl.py"],
    "ansible/utils": ["filter/ipaddr.py", "module_utils/**/*.py"],
    "community/crypto": ["modules/openssl_csr*.py", "modules/openssl_privatekey*.py", "modules/x509*.py"],
    "community/docker": ["modules/docker_image_info.py", "modules/docker_prune.py"],
    "community/general": ["filter/json_query.py", "modules/git_config.py", "modules/modprobe.py", "modules/ufw.py"],
    "containers/podman": ["modules/podman_image_info.py"],
}
COLLECTION_FILES = ["LICENSE*", "LICENSES/*", "COPYING*", "README.md", "MANIFEST.json", "meta/*"]


def _trim_collections():
    root = ROOT / "ansible_collections"
    kept = set()
    for name, plugins in COLLECTIONS.items():
        for pattern in [*COLLECTION_FILES, "plugins/plugin_utils/**/*.py", *(f"plugins/{p}" for p in plugins)]:
            kept.update(path for path in (root / name).glob(pattern) if path.is_file())
    for path in root.rglob("*"):
        if path.is_file() and path not in kept:
            path.unlink()


def _add_roles(archive):
    """`openstack.kolla`, which prepares the hosts. It only exists as sources."""
    target = ROOT / "ansible_collections/openstack/kolla"
    with tarfile.open(archive) as sources:
        for member in sources.getmembers():
            path = member.name.partition("/")[2]
            if member.isfile() and (path.startswith("roles/") or path in ("COPYING", "README.md", "galaxy.yml")):
                (target / path).parent.mkdir(parents=True, exist_ok=True)
                (target / path).write_bytes(sources.extractfile(member).read())


def pack_kolla(wheels, roles):
    """Ansible and Kolla-Ansible stay as their authors wrote them: Ansible finds its plugins by their source files."""
    shutil.rmtree(ROOT, ignore_errors=True)
    for wheel in wheels:
        with zipfile.ZipFile(wheel) as archive:
            names = archive.namelist()
            if wheel.startswith("/wheels/ansible-"):
                names = [n for n in names if n.startswith(("ansible-", *(f"ansible_collections/{c}/" for c in COLLECTIONS)))]
            archive.extractall(ROOT, names)
    for data in ROOT.glob("kolla_ansible-*.data/data/share"):
        shutil.move(data, ROOT / "share")
    _trim_collections()
    _add_roles(roles)
    unused = ["*.data", "ansible_test", "ansible/galaxy/data", "kolla_ansible/tests", "bin", "share/kolla-ansible/doc", "share/kolla-ansible/tools", "**/tests"]
    for pattern in unused:
        for path in list(ROOT.glob(pattern)):
            if path.exists():
                drop(path)
    write("/kolla.zip")
