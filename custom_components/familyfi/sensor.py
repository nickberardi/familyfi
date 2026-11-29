"""Each group's status, and the number of Checkup notes."""

from __future__ import annotations

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .coordinator import FamilyFiConfigEntry, FamilyFiCoordinator
from .display import badge, status_line
from .entity import FamilyFiEntity, FamilyFiGroupEntity

PARALLEL_UPDATES = 0
BADGES = ["blocked", "unblocked", "online"]


async def async_setup_entry(hass: HomeAssistant, entry: FamilyFiConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    coordinator = entry.runtime_data
    groups: set[str] = set()
    async_add_entities([CheckupNotesSensor(coordinator)])

    @callback
    def add_new() -> None:
        new = [StatusSensor(coordinator, group_id) for group_id in coordinator.data.groups.keys() - groups]
        groups.update(coordinator.data.groups)
        if new:
            async_add_entities(new)

    add_new()
    entry.async_on_unload(coordinator.async_add_listener(add_new))


class StatusSensor(FamilyFiGroupEntity, SensorEntity):
    """The card's badge, with its status line beside it."""

    _attr_translation_key = "status"
    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = BADGES

    def __init__(self, coordinator: FamilyFiCoordinator, group_id: str) -> None:
        super().__init__(coordinator, group_id, "status")

    @property
    def native_value(self) -> str:
        data = self.coordinator.data
        return badge(self.familyfi_group, data.rules, data.timezone)

    @property
    def extra_state_attributes(self) -> dict[str, str | None]:
        data = self.coordinator.data
        return {"status_line": status_line(self.familyfi_group, data.rules, data.timezone)}


class CheckupNotesSensor(FamilyFiEntity, SensorEntity):
    """Checkup's notes: things that may be on purpose, so they stay out of Repairs."""

    _attr_translation_key = "checkup_notes"
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator: FamilyFiCoordinator) -> None:
        super().__init__(coordinator, "checkup_notes")

    @property
    def native_value(self) -> int:
        return len(self.coordinator.data.notes())

    @property
    def extra_state_attributes(self) -> dict[str, list[str]]:
        return {"notes": [(note.get("message") or {}).get("text", note["check"]) for note in self.coordinator.data.notes()]}
