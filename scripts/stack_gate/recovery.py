"""Offline #970 scope contract. No I/O, runner, or deployment authorization."""
from dataclasses import dataclass
import re


class Blocked(ValueError):
    pass


@dataclass(frozen=True)
class Snapshot:
    compose_digest: str
    env_digest: str
    pins: dict[str, str]
    frigate_digest: str | None


@dataclass(frozen=True)
class Scope:
    pins: tuple[tuple[str, str], ...]
    compose_digest: str
    env_digest: str
    frigate_digest: str | None

    @property
    def arguments(self):
        return ("up", "-d", "--no-build", "--no-deps", *(name for name, _ in self.pins))


@dataclass(frozen=True)
class Recovery:
    arguments: tuple[str, ...]
    pins: tuple[tuple[str, str], ...]
    restore_config: str | None
    compose_digest: str
    release_failed: bool = True


def _scope(names, snapshot, current_env):
    if not names:
        raise Blocked("Empty service scope")
    if not isinstance(snapshot, Snapshot):
        raise Blocked("No last-known-good snapshot")
    if not re.fullmatch("[a-f0-9]{64}", snapshot.env_digest or "") or snapshot.env_digest != current_env:
        raise Blocked("Missing evidence or env drift")
    if not re.fullmatch("[a-f0-9]{64}", snapshot.compose_digest or ""):
        raise Blocked("Missing Compose definition evidence")
    pins = []
    for name in sorted(names):
        if name == "homeassistant" or not re.fullmatch("[a-zA-Z0-9][a-zA-Z0-9_.-]*", name):
            raise Blocked("Excluded or invalid service")
        image = snapshot.pins.get(name)
        if not re.fullmatch("sha256:[0-9a-f]{64}", image or ""):
            raise Blocked("Missing immutable image pin")
        pins.append((name, image))
    config = None
    if "frigate" in names:
        config = snapshot.frigate_digest
        if not re.fullmatch("[a-f0-9]{64}", config or ""):
            raise Blocked("Missing Frigate config evidence")
    return Scope(tuple(pins), snapshot.compose_digest, current_env, config)


def dispatch(requested, eligible, snapshot, current_env):
    """Empty list means validation only. Eligibility must already exclude coupled services."""
    if not isinstance(requested, (list, tuple)) or not all(isinstance(n, str) for n in requested):
        raise Blocked("Expected an explicit service list")
    if not requested:
        return None
    names = set(requested)
    if len(names) != len(requested) or not names.issubset(eligible):
        raise Blocked("Duplicate or ineligible service")
    return _scope(names, snapshot, current_env)


def rollback(scope, snapshot, current_env):
    """Recheck the same evidence and preserve the failed release disposition."""
    if not isinstance(scope, Scope):
        raise Blocked("No prior scoped plan")
    checked = _scope({name for name, _ in scope.pins}, snapshot, current_env)
    if checked != scope:
        raise Blocked("Recovery evidence changed")
    return Recovery(checked.arguments, checked.pins, checked.frigate_digest, checked.compose_digest)
