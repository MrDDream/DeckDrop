"""Assemble le ZIP du plugin selon la structure attendue par Decky Loader."""

import pathlib
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
FILES = {
    "plugin.json": "plugin.json",
    "package.json": "package.json",
    "main.py": "main.py",
    "README.md": "README.md",
    "LICENSE": "LICENSE",
    "dist/index.js": "dist/index.js",
    "backend/out/deckdropd": "bin/deckdropd",
}


def main():
    target = pathlib.Path(sys.argv[1])
    target.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for source, name in FILES.items():
            info = zipfile.ZipInfo(f"DeckDrop/{name}", (2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = (0o100755 if name.startswith("bin/") else 0o100644) << 16
            archive.writestr(info, (ROOT / source).read_bytes())
    print(f"{target} ({target.stat().st_size / 1e6:.1f} Mo)")


main()
