"""Packs the wheels of the client into one archive. Runs inside Pyodide, so the compiled files fit its Python."""

import configparser
import io
import json
import pathlib
import py_compile
import shutil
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


def pack(wheels):
    unpack(wheels)
    commands = command_names()
    trim()
    compile_all()
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(p for p in ROOT.rglob("*") if p.is_file()):
            info = zipfile.ZipInfo(str(path.relative_to(ROOT)), (2026, 4, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, path.read_bytes())
    pathlib.Path("/client.zip").write_bytes(buffer.getvalue())
    return json.dumps(commands)
