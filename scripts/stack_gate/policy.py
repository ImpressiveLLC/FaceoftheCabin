"""A4 offline proof. Read fixed policy inputs as data, never import or run them."""
import json
import re
from types import MappingProxyType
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
        for name in (*MODULES, "variants.json"):
            path = "scripts/stack_gate/" + name
            entry = git(root, "ls-tree", "--full-tree", before, "--", path)
            if not entry.startswith(b"100644 blob "):
                raise Refused("Missing or non-regular base policy input")
            files[name] = git(root, "cat-file", "blob", f"{before}:{path}")
    except (OSError, subprocess.SubprocessError) as exc:
        raise Refused("Base policy unavailable") from exc
    return files


def variants_from(raw):
    """Allow only named synthetic mode fixtures, never arbitrary environment keys."""
    def unique(pairs):
        if len(dict(pairs)) != len(pairs):
            raise Refused("Duplicate variant")
        return dict(pairs)

    try:
        values = json.loads(raw, object_pairs_hook=unique)
    except (ValueError, TypeError) as exc:
        raise Refused("Invalid variant document") from exc
    if not isinstance(values, dict) or not values:
        raise Refused("Missing variants")
    for name, env in values.items():
        if (not re.fullmatch("[a-z][a-z0-9_-]*", name) or not isinstance(env, str)
                or not re.fullmatch("(SIM_MODE=[a-z0-9_-]+)?", env)):
            raise Refused("Invalid synthetic variant")
    return MappingProxyType(values)
