"""A4 offline proof. Read fixed policy inputs as data, never import or run them."""
import re
import subprocess

from plan import Refused
from route import git


MODULES = ("route.py", "plan.py", "decide.py", "recovery.py")


def base_policy(root, before):
    """The trusted caller must supply the push event's authenticated base commit."""
    if not re.fullmatch("[0-9a-f]{40}", before):
        raise Refused("Expected a full base commit")
    files = {}
    try:
        if git(root, "cat-file", "-t", before).strip() != b"commit":
            raise Refused("Policy base is not a commit")
        for name in MODULES:
            path = "scripts/stack_gate/" + name
            entry = git(root, "ls-tree", "--full-tree", before, "--", path)
            if not entry.startswith(b"100644 blob "):
                raise Refused("Missing or non-regular base policy module")
            files[name] = git(root, "cat-file", "blob", f"{before}:{path}")
    except (OSError, subprocess.SubprocessError) as exc:
        raise Refused("Base policy unavailable") from exc
    return files
