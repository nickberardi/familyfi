"""An event when a person asks for more time, for automations and notifications."""

from __future__ import annotations

from homeassistant.components.event import EventEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .binary_sensor import ask_attributes, waiting
from .coordinator import FamilyFiConfigEntry, FamilyFiCoordinator
from .entity import FamilyFiGroupEntity

PARALLEL_UPDATES = 0


async def async_setup_entry(hass: HomeAssistant, entry: FamilyFiConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    coordinator = entry.runtime_data
    groups: set[str] = set()

    @callback
    def add_new() -> None:
        new = [AskEvent(coordinator, group_id) for group_id in coordinator.data.groups.keys() - groups]
        groups.update(coordinator.data.groups)
        if new:
            async_add_entities(new)

    add_new()
    entry.async_on_unload(coordinator.async_add_listener(add_new))


class AskEvent(FamilyFiGroupEntity, EventEntity):
    """Fires `asked` once for each new ask, with what was asked."""

    _attr_translation_key = "ask"
    _attr_event_types = ["asked"]

    def __init__(self, coordinator: FamilyFiCoordinator, group_id: str) -> None:
        super().__init__(coordinator, group_id, "ask")
        # An ask already waiting when Home Assistant starts was announced before; only new ones fire.
        ask = waiting(self.familyfi_group)
        self._seen = ask["id"] if ask else None

    @callback
    def _handle_coordinator_update(self) -> None:
        if self.group_id in self.coordinator.data.groups:
            ask = waiting(self.familyfi_group)
            if ask and ask["id"] != self._seen:
                self._seen = ask["id"]
                self._trigger_event("asked", ask_attributes(self.coordinator, self.familyfi_group, ask))
        super()._handle_coordinator_update()
