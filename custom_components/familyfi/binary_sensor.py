"""Whether a person's ask is waiting on a group."""

from __future__ import annotations

from typing import Any

from homeassistant.components.binary_sensor import BinarySensorEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .coordinator import FamilyFiConfigEntry, FamilyFiCoordinator
from .entity import FamilyFiGroupEntity

PARALLEL_UPDATES = 0


async def async_setup_entry(hass: HomeAssistant, entry: FamilyFiConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    coordinator = entry.runtime_data
    groups: set[str] = set()

    @callback
    def add_new() -> None:
        new = [AskWaiting(coordinator, group_id) for group_id in coordinator.data.groups.keys() - groups]
        groups.update(coordinator.data.groups)
        if new:
            async_add_entities(new)

    add_new()
    entry.async_on_unload(coordinator.async_add_listener(add_new))


def waiting(group: dict[str, Any]) -> dict[str, Any] | None:
    ask = group.get("ask")
    return ask if ask and ask.get("state") == "waiting" else None


def ask_attributes(coordinator: FamilyFiCoordinator, group: dict[str, Any], ask: dict[str, Any]) -> dict[str, Any]:
    """What was asked, for a notification: who, about what, for how long, and until when it waits."""
    rule = coordinator.data.rules.get(ask.get("ruleId") or "")
    return {
        "ask_id": ask["id"],
        "about": ask.get("about"),
        "rule": rule["name"] if rule else None,
        "minutes": ask.get("minutes"),
        "from": (ask.get("from") or {}).get("name") or group["name"],
        "asked_at": ask.get("at"),
        "expires_at": ask.get("expiresAt"),
    }


class AskWaiting(FamilyFiGroupEntity, BinarySensorEntity):
    """On while a person's ask waits for an answer."""

    _attr_translation_key = "ask_waiting"

    def __init__(self, coordinator: FamilyFiCoordinator, group_id: str) -> None:
        super().__init__(coordinator, group_id, "ask_waiting")

    @property
    def is_on(self) -> bool:
        return waiting(self.familyfi_group) is not None

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        ask = waiting(self.familyfi_group)
        return ask_attributes(self.coordinator, self.familyfi_group, ask) if ask else None
