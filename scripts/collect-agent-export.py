import json
import shutil
import sys
from pathlib import Path
from zipfile import ZipFile

if len(sys.argv) != 2:
    raise SystemExit("Usage: python3 scripts/collect-agent-export.py /path/to/Nexent-export.zip")

source = Path(sys.argv[1]).expanduser()
destination = Path(__file__).resolve().parents[1] / "submission" / "nexent-agent"
expected = {"finance-review", "ontology-construction", "disclosure-recheck"}
with ZipFile(source) as archive:
    payload = archive.read("agent.json")
    data = json.loads(payload)
    root_id = str(data.get("agent_id"))
    if root_id not in data.get("agent_info", {}) or not isinstance(data.get("mcp_info"), list):
        raise SystemExit("This file does not contain a Nexent Agent export.")
    skills = {Path(name).stem for name in archive.namelist() if name.startswith("skills/") and name.endswith(".zip")}
    if not expected.issubset(skills):
        raise SystemExit("Expected Nexent export with all three Mingzheng Skills installed.")
    destination.mkdir(parents=True, exist_ok=True)
    (destination / "agent.json").write_bytes(payload)
    if source.resolve() != (destination / "agent.zip").resolve():
        shutil.copyfile(source, destination / "agent.zip")
print(destination)
