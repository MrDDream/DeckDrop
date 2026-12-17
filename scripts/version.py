"""Vérifie qu'une version est prête à publier : python3 scripts/version.py v1.2.3"""

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def problems(tag):
    version = json.loads((ROOT / "package.json").read_text())["version"]
    if tag != f"v{version}":
        yield f"la version publiée est {tag}, mais package.json contient {version}"
    for name in ("README.md", "README.fr.md"):
        links = re.findall(r"/releases/download/\S+?\.zip", (ROOT / name).read_text())
        if not links:
            yield f"{name} : adresse du ZIP absente"
        for link in links:
            if link != f"/releases/download/{tag}/DeckDrop-{tag}.zip":
                yield f"{name} : l'adresse du ZIP est celle d'une autre version ({link})"


found = list(problems(sys.argv[1]))
print("\n".join(found) or f"{sys.argv[1]} : prête")
sys.exit(bool(found))
