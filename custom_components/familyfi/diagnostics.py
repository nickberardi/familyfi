"""Diagnostics for a support request, with every token and address left out."""

from __future__ import annotations

from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.const import CONF_URL
from homeassistant.core import HomeAssistant

from .const import CONF_DEVICE_ID, CONF_INSTANCE_ID
from .coordinator import FamilyFiConfigEntry

TO_REDACT = {
    CONF_URL,
    CONF_DEVICE_ID,
    CONF_INSTANCE_ID,
    "token",
    "refreshToken",
    "mac",
    "ip",
    "ipAddress",
    "hostname",
    "devices",
    "name",
    "displayName",
    "by",
    "from",
}


async def async_get_config_entry_diagnostics(hass: HomeAssistant, entry: FamilyFiConfigEntry) -> dict[str, Any]:
    data = entry.runtime_data.data
    return {
        "entry": async_redact_data(dict(entry.data), TO_REDACT),
        "version": data.health.get("version"),
        "update": {key: data.health.get("update", {}).get(key) for key in ("status", "available", "currentVersion", "latestVersion")},
        "installer": async_redact_data(data.installer or {}, TO_REDACT),
        "timezone": data.timezone,
        "groups": async_redact_data(list(data.groups.values()), TO_REDACT),
        "rules": async_redact_data(list(data.rules.values()), TO_REDACT),
        "checkup": async_redact_data(data.checkup, TO_REDACT),
    }
