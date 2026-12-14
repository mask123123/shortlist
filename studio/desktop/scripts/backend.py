"""Stage only approved Python modules, catalog snapshots and migrations for PyInstaller."""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT.parent / "server"
WORK = ROOT / "dist/build-api"
STAGE = WORK / "source"
manifest = json.loads((ROOT / "scripts/resources.json").read_text())
migrations = {str(p.relative_to(SOURCE)) for p in SOURCE.glob("migrations/versions/*.py")}
if migrations != {p for p in manifest["serverData"] if p.startswith("migrations/versions/")}:
    raise SystemExit("Backend migrations changed. Review scripts/resources.json before bundling.")
if WORK.exists():
    shutil.rmtree(WORK)
STAGE.mkdir(parents=True)
for name in manifest["server"] + manifest["serverData"]:
    source = SOURCE / name
    if source.resolve() != source or source.suffix not in {".py", ".json", ".ini"}:
        raise SystemExit(f"Invalid backend source {name}")
    target = STAGE / name
    target.parent.mkdir(exist_ok=True, parents=True)
    shutil.copyfile(source, target)
shutil.copyfile(ROOT / "python/runner.py", STAGE / "runner.py")
args = [
    sys.executable,
    "-B",
    "-m",
    "PyInstaller",
    "--noconfirm",
    "--onedir",
    "--clean",
    "--log-level=WARN",
    "--name=shortlist-server",
    "--distpath",
    str(WORK / "dist"),
    "--workpath",
    str(WORK / "build"),
    "--specpath",
    str(WORK),
    "--exclude-module=pytest",
    "--exclude-module=psycopg",
    "--exclude-module=psycopg_binary",
    "--hidden-import=sqlalchemy.dialects.sqlite",
    "--hidden-import=email_validator",
    "--copy-metadata=email-validator",
]
for name in manifest["serverData"]:
    args += ["--add-data", f"{STAGE / name}:{Path(name).parent}"]
subprocess.run(
    [*args, "runner.py"],
    check=True,
    cwd=STAGE,
    env={**os.environ, "PYTHONPATH": "", "PYINSTALLER_CONFIG_DIR": str(WORK / "cache")},
)
