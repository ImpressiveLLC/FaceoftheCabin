"""Offline #970 scope contract. No I/O, runner, or deployment authorization."""
from dataclasses import dataclass
from hashlib import sha256
import re

from plan import Refused, coupled, services_of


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
        return _arguments(self.pins)


@dataclass(frozen=True)
class Recovery:
    pins: tuple[tuple[str, str], ...]
    restore_config: str | None
    compose_digest: str
    release_failed: bool = True


def _scope(names, snapshot, current_env):
    if not names:
        raise Refused("Empty service scope")
    if not isinstance(snapshot, Snapshot):
        raise Refused("No last-known-good snapshot")
    if not re.fullmatch("[a-f0-9]{64}", snapshot.env_digest or "") or snapshot.env_digest != current_env:
        raise Refused("Missing evidence or env drift")
    if not re.fullmatch("[a-f0-9]{64}", snapshot.compose_digest or ""):
        raise Refused("Missing Compose definition evidence")
    pins = []
    for name in sorted(names):
        if name == "homeassistant" or not re.fullmatch("[a-zA-Z0-9][a-zA-Z0-9_.-]*", name):
            raise Refused("Excluded or invalid service")
        image = snapshot.pins.get(name)
        if not re.fullmatch("sha256:[0-9a-f]{64}", image or ""):
            raise Refused("Missing immutable image pin")
        pins.append((name, image))
    config = None
    if "frigate" in names:
        config = snapshot.frigate_digest
        if not re.fullmatch("[a-f0-9]{64}", config or ""):
            raise Refused("Missing Frigate config evidence")
    return Scope(tuple(pins), snapshot.compose_digest, current_env, config)


def dispatch(requested, rendered, snapshot, current_env):
    """Empty list means validation only. Validate manual targets against the rendered stack."""
    if not isinstance(requested, (list, tuple)) or not all(isinstance(n, str) for n in requested):
        raise Refused("Expected an explicit service list")
    if not requested:
        return None
    eligible = services_of(rendered)
    names = set(requested)
    if len(names) != len(requested) or not names.issubset(eligible):
        raise Refused("Duplicate or ineligible service")
    if any("build" in eligible[name] for name in names):
        raise Refused("Separate build review required")
    if coupled(eligible, names):
        raise Refused("Selected service has coupled consumers")
    return _scope(names, snapshot, current_env)


def rollback(scope, snapshot, current_env):
    """Recheck the same evidence and preserve the failed release disposition."""
    if not isinstance(scope, Scope):
        raise Refused("No prior scoped plan")
    checked = _scope({name for name, _ in scope.pins}, snapshot, current_env)
    if checked != scope:
        raise Refused("Recovery evidence changed")
    return Recovery(checked.pins, checked.frigate_digest, checked.compose_digest)

@dataclass(frozen=True)
class BoundRestore:
    compose: bytes
    pins: tuple[tuple[str, str], ...]
    frigate: bytes | None

    @property
    def arguments(self):
        return _arguments(self.pins)


def _arguments(pins):
    if not pins:
        raise Refused("Empty service scope")
    return ("up", "-d", "--no-build", "--no-deps", *(name for name, _ in pins))


def bind_restore(recovery, saved_compose, override, resolve_selected, *, saved_frigate=None):
    """Check synthetic restore inputs against the selected snapshot before use.

    The resolver receives the saved definition and an image-only override.
    Its result must describe exactly the selected services, by local image ID.
    """
    if not isinstance(saved_compose, bytes) or not saved_compose:
        raise Refused("Missing saved Compose bytes")
    if sha256(saved_compose).hexdigest() != recovery.compose_digest:
        raise Refused("Saved Compose definition changed")
    if recovery.restore_config is None:
        if saved_frigate is not None:
            raise Refused("Unexpected Frigate config")
    elif (not isinstance(saved_frigate, bytes) or not saved_frigate
          or sha256(saved_frigate).hexdigest() != recovery.restore_config):
        raise Refused("Missing or changed Frigate config")
    expected = {"services": {name: {"image": image} for name, image in recovery.pins}}
    if not recovery.pins or override != expected:
        raise Refused("Missing or changed image override")
    if resolve_selected(saved_compose, expected) != dict(recovery.pins):
        raise Refused("Unexpected resolved recovery images")
    return BoundRestore(saved_compose, recovery.pins, saved_frigate)
