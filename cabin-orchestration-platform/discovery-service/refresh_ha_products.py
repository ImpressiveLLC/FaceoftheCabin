"""Refresh the W-222 lock from an explicitly selected upstream Git commit."""
import hashlib
import json
from pathlib import Path
import re
from subprocess import check_output
import sys

from app.ha_products import parse_brand


def refresh(repo, revision):
    if not re.fullmatch("[a-f0-9]{40}", revision):
        raise ValueError("Supply the full upstream commit SHA")

    def git(*args):
        return check_output(["git", "-C", repo, *args])

    directory = "src/data/devices/"
    files = {}
    count = 0
    for path in git("ls-tree", "--name-only", revision, directory).decode().splitlines():
        if not path.endswith(".json"):
            continue
        raw = git("show", revision + ":" + path)
        slug = Path(path).stem
        count += len(parse_brand(slug, json.loads(raw)))
        files[slug] = hashlib.sha256(raw).hexdigest()
    if not count:
        raise ValueError("No products found")
    lock = Path(__file__).parent / "app/ha_products.lock.json"
    lock.write_text(json.dumps(dict(revision=revision, files=files), indent=2, sort_keys=False) + "\n",
                    encoding="utf-8", newline="\n")
    print(f"{len(files)} manufacturers, {count} products")


if __name__ == "__main__":
    refresh(*sys.argv[1:])
