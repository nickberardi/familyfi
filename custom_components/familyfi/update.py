"""A newer FamilyFi release, with Install, for FamilyFi on its own Docker host.

FamilyFi running as the Home Assistant app is updated by Home Assistant itself, so this entity is
not added then: only one update shows.
"""

from __future__ import annotations

from typing import Any

from homeassistant.components.update import UpdateEntity, UpdateEntityFeature
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .actions import write
from .const import CONF_FROM_APP
from .coordinator import FamilyFiConfigEntry, FamilyFiCoordinator
from .entity import FamilyFiEntity

PARALLEL_UPDATES = 1


async def async_setup_entry(hass: HomeAssistant, entry: FamilyFiConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    if not entry.data.get(CONF_FROM_APP):
        async_add_entities([FamilyFiUpdate(entry.runtime_data)])


class FamilyFiUpdate(FamilyFiEntity, UpdateEntity):
    """FamilyFi's own update check, and its installer when one is set up."""

    _attr_translation_key = "firmware"
    _attr_title = "FamilyFi"

    def __init__(self, coordinator: FamilyFiCoordinator) -> None:
        super().__init__(coordinator, "update")

    @property
    def _update(self) -> dict[str, Any]:
        return self.coordinator.data.health.get("update") or {}

    @property
    def supported_features(self) -> UpdateEntityFeature:
        features = UpdateEntityFeature.RELEASE_NOTES | UpdateEntityFeature.PROGRESS
        installer = self.coordinator.data.installer or {}
        if (installer.get("updater") or {}).get("configured"):
            features |= UpdateEntityFeature.INSTALL
        return features

    @property
    def installed_version(self) -> str | None:
        return self.coordinator.data.health.get("version")

    @property
    def latest_version(self) -> str | None:
        update = self._update
        # Only a release FamilyFi offers its own track counts; otherwise it is the version running.
        return update.get("latestVersion") if update.get("available") else self.installed_version

    @property
    def release_url(self) -> str | None:
        return self._update.get("releaseUrl")

    @property
    def in_progress(self) -> bool:
        last = (self.coordinator.data.installer or {}).get("lastRun") or {}
        return last.get("status") == "requested"

    async def async_release_notes(self) -> str | None:
        return self._update.get("releaseNotes")

    async def async_install(self, version: str | None, backup: bool, **kwargs: Any) -> None:
        # FamilyFi's installer backs up the database before every install.
        await write(self.coordinator, "POST", "/api/v1/settings/update/install", None)
        self.coordinator.refresh_installer_soon()
