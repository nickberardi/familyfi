"""FamilyFi: a household's internet controls, from Home Assistant."""

from __future__ import annotations

import logging

from homeassistant.const import CONF_URL, Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv, device_registry as dr, issue_registry as ir
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.typing import ConfigType

from .actions import async_setup_actions
from .api import FamilyFiClient, FamilyFiError
from .const import CONF_DEVICE_ID, CONF_INSTANCE_ID, DOMAIN
from .entity import server_device
from .coordinator import FamilyFiConfigEntry, FamilyFiCoordinator

_LOGGER = logging.getLogger(__name__)

PLATFORMS = [Platform.BINARY_SENSOR, Platform.BUTTON, Platform.EVENT, Platform.SENSOR, Platform.SWITCH, Platform.UPDATE]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    async_setup_actions(hass)
    return True


def _client(hass: HomeAssistant, entry: FamilyFiConfigEntry) -> FamilyFiClient:
    return FamilyFiClient(hass, async_get_clientsession(hass), entry.data[CONF_INSTANCE_ID], entry.data[CONF_URL])


async def async_setup_entry(hass: HomeAssistant, entry: FamilyFiConfigEntry) -> bool:
    coordinator = FamilyFiCoordinator(hass, entry, _client(hass, entry))
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    # The server's device comes first, so each group's device can name it as the way in.
    server = dr.async_get(hass).async_get_or_create(config_entry_id=entry.entry_id, **server_device(coordinator))
    coordinator.server_device_id = server.id
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    @callback
    def remove_stale_groups() -> None:
        """A group deleted in FamilyFi takes its device with it."""
        registry = dr.async_get(hass)
        prefix = f"{entry.data[CONF_INSTANCE_ID]}_group_"
        for device in dr.async_entries_for_config_entry(registry, entry.entry_id):
            for domain, identifier in device.identifiers:
                if domain == DOMAIN and identifier.startswith(prefix) and identifier[len(prefix) :] not in coordinator.data.groups:
                    registry.async_update_device(device.id, remove_config_entry_id=entry.entry_id)

    remove_stale_groups()
    entry.async_on_unload(coordinator.async_add_listener(remove_stale_groups))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: FamilyFiConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: FamilyFiConfigEntry) -> None:
    """Removing the integration disconnects Home Assistant from FamilyFi and forgets its sign-in."""
    client = _client(hass, entry)
    try:
        await client.request("DELETE", f"/api/v1/paired/devices/{entry.data[CONF_DEVICE_ID]}")
    except FamilyFiError as err:
        _LOGGER.warning("FamilyFi kept Home Assistant's pairing; remove it on Pair Device (%s)", err)
    await client.async_remove()
    for (domain, issue_id), issue in list(ir.async_get(hass).issues.items()):
        if domain == DOMAIN and (issue.data or {}).get("entry_id") == entry.entry_id:
            ir.async_delete_issue(hass, DOMAIN, issue_id)


async def async_remove_config_entry_device(hass: HomeAssistant, entry: FamilyFiConfigEntry, device: dr.DeviceEntry) -> bool:
    """A group's device can be removed once FamilyFi no longer has the group."""
    prefix = f"{entry.data[CONF_INSTANCE_ID]}_group_"
    groups = entry.runtime_data.data.groups
    return not any(domain == DOMAIN and identifier.startswith(prefix) and identifier[len(prefix) :] in groups for domain, identifier in device.identifiers)
