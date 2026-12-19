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
            if path == STACK + "README.md":
                continue
            if path not in (STACK + "docker-compose.yml", STACK + "frigate/config.yml"):
                return Route.REFUSE
            result = Route.REQUIRE_PLAN
        elif path == INFRA + "docker-compose.m920q.yml" and result == Route.HOSTED_ONLY:
            result = Route.VALIDATE_SMOKE
    return result


def classify_push(root, before, after):
    """Compare both event endpoints in a local fixture, never just HEAD's parent."""
    if not all(re.fullmatch("[0-9a-f]{40}", sha) and sha != "0" * 40 for sha in (before, after)):
        return Route.REFUSE

    def git(*args):
        return subprocess.check_output(
            ["git", "--no-lazy-fetch", "--no-replace-objects", "-C", str(root), *args],
            stderr=subprocess.DEVNULL, timeout=30)

    try:
        git("merge-base", "--is-ancestor", before, after)
        # Disable rename detection so both deleted and added paths are evaluated.
        raw = git("diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", before, after, "--")
        if not raw.endswith(b"\0"):
            return Route.REFUSE
        return route(raw[:-1].decode("utf-8").split("\0"))
    except (OSError, subprocess.SubprocessError, UnicodeDecodeError):
        return Route.REFUSE
