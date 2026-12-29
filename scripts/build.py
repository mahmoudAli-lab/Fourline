"""Make a single-file executable with the Python standard library."""
from pathlib import Path
import tempfile
import shutil
import zipapp

root = Path(__file__).resolve().parents[1]
out = root / "dist" / "fourline.pyz"
out.parent.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    app = Path(tmp)
    shutil.copytree(root / "fourline", app / "fourline",
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    for guide in (root / "skills").glob("fourline*/SKILL.md"):
        target = app / "fourline" / "_skills" / guide.parent.name
        target.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(guide, target / "SKILL.md")
    (app / "__main__.py").write_text(
        "from fourline.cli import main\nraise SystemExit(main())\n", encoding="utf-8")
    shutil.copyfile(root / "LICENSE", app / "LICENSE")
    zipapp.create_archive(app, out, interpreter="/usr/bin/env python3", compressed=True)
print(out)
