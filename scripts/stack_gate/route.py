"""Offline first-stage push routing for #970. No decision authorizes an apply."""
from enum import Enum
import re
import subprocess

INFRA = "cabin-orchestration-platform/infra/"
STACK = INFRA + "production-stack/"


class Route(Enum):
    HOSTED_ONLY = "hosted_only"
    VALIDATE_SMOKE = "validate_smoke"
    REQUIRE_PLAN = "require_plan"
    REFUSE = "refuse"


def route(paths):
    """Classify a complete list of repository-relative paths, including deletions."""
    if not paths:
        return Route.REFUSE
    result = Route.HOSTED_ONLY
    for path in paths:
        if "\\" in path or any(part in ("", ".", "..") for part in path.split("/")):
            return Route.REFUSE
        if path.startswith(STACK):
            if path in (STACK + "README.md", STACK + ".env.production-stack.example"):
                continue
            if path not in (STACK + "docker-compose.yml", STACK + "frigate/config.yml"):
                return Route.REFUSE
            result = Route.REQUIRE_PLAN
        elif path == INFRA + "docker-compose.m920q.yml" and result == Route.HOSTED_ONLY:
            result = Route.VALIDATE_SMOKE
    return result


class UnsupportedGit(RuntimeError):
    pass


def git(root, *args):
    return subprocess.check_output(
        ["git", "--no-lazy-fetch", "--no-replace-objects", "-C", str(root), *args],
        stderr=subprocess.DEVNULL, timeout=30)


def changed_paths(root, before, after):
    """Return immutable push evidence. Missing or invalid history yields no evidence."""
    if not all(re.fullmatch("[0-9a-f]{40}", sha) and sha != "0" * 40 for sha in (before, after)):
        return frozenset()
    try:
        git(root, "--version")
    except (OSError, subprocess.SubprocessError) as exc:
        raise UnsupportedGit("Git with --no-lazy-fetch is required") from exc
    try:
        git(root, "merge-base", "--is-ancestor", before, after)
        # Disable rename detection so both deleted and added paths are evaluated.
        raw = git(root, "diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", before, after, "--")
        if raw.endswith(b"\0"):
            return frozenset(raw[:-1].decode("utf-8").split("\0"))
    except (OSError, subprocess.SubprocessError, UnicodeDecodeError):
        pass
    return frozenset()
