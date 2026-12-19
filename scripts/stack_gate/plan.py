"""Compare paired synthetic renders for #970. This module never runs Compose."""
import re


class Refused(ValueError):
    """A scoped service set cannot be established from the supplied evidence."""


def services_of(document):
    if not isinstance(document, dict):
        raise Refused("Missing or failed render")
    services = document.get("services")
    if not isinstance(services, dict) or not {"homeassistant", "frigate"} <= services.keys():
        raise Refused("Incomplete services")
    for name, definition in services.items():
        if not isinstance(name, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", name):
            raise Refused("Unsafe service name")
        if not isinstance(definition, dict) or not (definition.get("image") or definition.get("build")):
            raise Refused("Incomplete service definition")
    return services


def coupled(services, selected):
    for service in services.values():
        for key in ("network_mode", "pid", "ipc"):
            value = service.get(key, "")
            if value.startswith("service:") and value[8:] in selected:
                return True
        if any(item.split(":")[0] in selected for item in service.get("volumes_from", [])):
            return True
    return False


def candidates(pairs, *, frigate_changed):
    """Return sorted review candidates, or an empty tuple for validation only.

    Each pair uses the same synthetic environment at both revisions. A failed
    render must be included as None. Do not omit a failed variant.
    """
    if not isinstance(frigate_changed, bool):
        raise Refused("Missing Frigate change evidence")
    selected = {"frigate"} if frigate_changed else set()
    inventory = None
    for base, head in pairs:
        old, new = services_of(base), services_of(head)
        if old.keys() - new.keys():
            raise Refused("Service removed or renamed")
        if old["homeassistant"] != new["homeassistant"]:
            raise Refused("Home Assistant requires separate maintenance")
        if any(base.get(k) != head.get(k) for k in (base.keys() | head.keys()) - {"services"}):
            raise Refused("Changed shared configuration")
        if inventory is not None and inventory != new.keys():
            raise Refused("Inconsistent services across variants")
        inventory = new.keys()
        for name, definition in new.items():
            if old.get(name) != definition:
                if "build" in definition or "build" in old.get(name, {}):
                    raise Refused("Separate build review required")
                selected.add(name)
    if inventory is None:
        raise Refused("No rendered pairs")
    return tuple(sorted(selected))
