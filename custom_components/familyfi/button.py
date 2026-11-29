"""Check now: runs FamilyFi's Checkup."""

from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .actions import write
from .coordinator import FamilyFiConfigEntry, FamilyFiCoordinator
from .entity import FamilyFiEntity

PARALLEL_UPDATES = 1


async def async_setup_entry(hass: HomeAssistant, entry: FamilyFiConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    async_add_entities([CheckNow(entry.runtime_data)])


class CheckNow(FamilyFiEntity, ButtonEntity):
    """Checkup runs against the gateway now; Repairs follows what it finds."""

    _attr_translation_key = "check_now"
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator: FamilyFiCoordinator) -> None:
        super().__init__(coordinator, "check_now")

    async def async_press(self) -> None:
        await write(self.coordinator, "POST", "/api/v1/checkup/run", None)
