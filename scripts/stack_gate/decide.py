"""Join push evidence with synthetic render results. No execution authority."""
from dataclasses import dataclass
import hashlib
import json
import subprocess

from plan import Refused, candidates
from route import STACK, Route, changed_paths, git, route


@dataclass(frozen=True)
class Proposal:
    route: Route
    services: tuple
    digest: str


def _coupled(services, selected):
    for service in services.values():
        for key in ("network_mode", "pid", "ipc"):
            value = service.get(key, "")
            if value.startswith("service:") and value[8:] in selected:
                return True
        if any(item.split(":")[0] in selected for item in service.get("volumes_from", [])):
            return True
    return False


def decide(root, before, after, render, variants):
    """Render committed Compose bytes using a supplied offline fixture renderer."""
    paths = changed_paths(root, before, after)
    stage = route(paths)
    evidence = [before, after, sorted(paths)]
    selected = ()
    if stage == Route.REQUIRE_PLAN:
        if not variants or not isinstance(variants, frozenset):
            raise Refused("Expected a frozen variant set")
        compose = STACK + "docker-compose.yml"
        renders = []
        for sha in (before, after):
            try:
                source = git(root, "cat-file", "blob", f"{sha}:{compose}")
            except (OSError, subprocess.SubprocessError) as exc:
                raise Refused("Missing Compose input") from exc
            result = render(source, variants)
            if not isinstance(result, dict) or result.keys() != variants:
                raise Refused("Incomplete or unexpected variant evidence")
            renders.append(result)
        left, right = renders
        if compose not in paths and left != right:
            raise Refused("Render drift without Compose edit")
        pairs = [(left[key], right[key]) for key in sorted(variants)]
        selected = candidates(pairs, frigate_changed=STACK + "frigate/config.yml" in paths)
        if any(_coupled(doc["services"], selected) for pair in pairs for doc in pair):
            raise Refused("Selected service has coupled consumers")
        evidence.extend(renders)
        if not selected:
            stage = Route.VALIDATE_SMOKE
    digest = hashlib.sha256(json.dumps(evidence, sort_keys=True, allow_nan=False).encode()).hexdigest()
    return Proposal(stage, selected, digest)
