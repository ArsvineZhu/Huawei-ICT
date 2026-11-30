from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
for group in ("skills", "templates"):
    destination = root / "submission" / group
    destination.mkdir(parents=True, exist_ok=True)
    for skill in sorted((root / "nexent" / group).iterdir()):
        if not (skill / "SKILL.md").is_file():
            continue
        with ZipFile(destination / (skill.name + ".zip"), "w", ZIP_DEFLATED) as archive:
            for member in sorted(skill.rglob("*")):
                if member.is_file() and not member.is_symlink() and not member.name.startswith("."):
                    archive.write(member, member.relative_to(skill))
        print(skill.name)
