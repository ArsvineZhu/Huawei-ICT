from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
destination = root / "submission" / "skills"
destination.mkdir(parents=True, exist_ok=True)
for skill in sorted((root / "nexent" / "skills").iterdir()):
    if not (skill / "SKILL.md").is_file():
        continue
    with ZipFile(destination / (skill.name + ".zip"), "w", ZIP_DEFLATED) as archive:
        for member in sorted(skill.rglob("*")):
            if member.is_file():
                archive.write(member, member.relative_to(skill))
    print(skill.name)
