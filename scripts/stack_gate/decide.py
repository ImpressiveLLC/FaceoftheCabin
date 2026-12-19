"""Join push evidence with synthetic render results. No execution authority."""
from dataclasses import dataclass
import hashlib
import json
import subprocess

from plan import Refused, candidates, coupled
from policy import base_policy, variants_from
from recovery import Scope, dispatch
from route import STACK, Route, changed_paths, git, route


@dataclass(frozen=True)
class Proposal:
    route: Route
    scope: Scope | None
    digest: str


def decide(root, before, after, render, *, snapshot=None, current_env=None):
    """Render committed Compose bytes using a supplied offline fixture renderer."""
    paths = changed_paths(root, before, after)
    stage = route(paths)
    evidence = [before, after, sorted(paths)]
    scope = None
    if stage == Route.REQUIRE_PLAN:
        variants = variants_from(base_policy(root, before)["variants.json"])
        evidence.append(dict(variants))
        compose = STACK + "docker-compose.yml"
        renders = []
        for sha in (before, after):
            try:
                source = git(root, "cat-file", "blob", f"{sha}:{compose}")
            except (OSError, subprocess.SubprocessError) as exc:
                raise Refused("Missing Compose input") from exc
            result = render(source, variants)
            if not isinstance(result, dict) or result.keys() != variants.keys():
                raise Refused("Incomplete or unexpected variant evidence")
            renders.append(result)
        left, right = renders
        if compose not in paths and left != right:
            raise Refused("Render drift without Compose edit")
        pairs = [(left[key], right[key]) for key in sorted(variants)]
        selected = candidates(pairs, frigate_changed=STACK + "frigate/config.yml" in paths)
        for old, new in pairs:
            if set(selected) - old["services"].keys():
                raise Refused("New service requires separate first install")
            if coupled(old["services"], selected):
                raise Refused("Selected service has coupled consumers")
            # The same snapshot and service set must be eligible in every variant.
            scope = dispatch(selected, new, snapshot, current_env)
        evidence.extend(renders)
        if not selected:
            stage = Route.VALIDATE_SMOKE
    digest = hashlib.sha256(json.dumps(evidence, sort_keys=True, allow_nan=False).encode()).hexdigest()
    return Proposal(stage, scope, digest)
