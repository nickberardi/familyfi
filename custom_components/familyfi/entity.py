"""What every FamilyFi entity shares: the server device and one device per group."""

from __future__ import annotations

from typing import Any

from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import CONF_INSTANCE_ID, DOMAIN, MANUFACTURER
from .coordinator import FamilyFiCoordinator


def server_device(coordinator: FamilyFiCoordinator) -> DeviceInfo:
    """The FamilyFi server: its version, and a link to its web app."""
    entry = coordinator.config_entry
    health = coordinator.data.health if coordinator.data else {}
    return DeviceInfo(
        identifiers={(DOMAIN, entry.data[CONF_INSTANCE_ID])},
        name=entry.title,
        manufacturer=MANUFACTURER,
        model="FamilyFi server",
        sw_version=health.get("version"),
        entry_type=DeviceEntryType.SERVICE,
        configuration_url=coordinator.client.url,
    )


def group_page(coordinator: FamilyFiCoordinator, group: dict[str, Any]) -> str:
    """The group's page in the web app."""
    section = "family" if group.get("kind") == "family" else "things"
    return f"{coordinator.client.url}/{section}/{group['id']}"


class FamilyFiEntity(CoordinatorEntity[FamilyFiCoordinator]):
    """An entity of the FamilyFi server itself."""

    _attr_has_entity_name = True

    def __init__(self, coordinator: FamilyFiCoordinator, key: str) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{coordinator.config_entry.data[CONF_INSTANCE_ID]}_{key}"
        self._attr_device_info = server_device(coordinator)


class FamilyFiGroupEntity(CoordinatorEntity[FamilyFiCoordinator]):
    """An entity of one group, on the group's own device."""

    _attr_has_entity_name = True

    def __init__(self, coordinator: FamilyFiCoordinator, group_id: str, key: str) -> None:
        super().__init__(coordinator)
        self.group_id = group_id
        instance = coordinator.config_entry.data[CONF_INSTANCE_ID]
        group = coordinator.data.groups[group_id]
        self._attr_unique_id = f"{instance}_group_{group_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, f"{instance}_group_{group_id}")},
            name=group["name"],
            manufacturer=MANUFACTURER,
            model="Person" if group.get("kind") == "family" else "Things",
            via_device_id=coordinator.server_device_id,
            entry_type=DeviceEntryType.SERVICE,
            configuration_url=group_page(coordinator, group),
        )

    @property
    def familyfi_group(self) -> dict[str, Any]:
        return self.coordinator.data.groups[self.group_id]

    @property
    def available(self) -> bool:
        return super().available and self.group_id in self.coordinator.data.groups
