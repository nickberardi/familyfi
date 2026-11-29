"""Reads the household from FamilyFi every 30 seconds, and keeps Checkup's problems in Repairs."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
import logging
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .api import FamilyFiAuthError, FamilyFiClient, FamilyFiError
from .const import DOMAIN, INSTALLER_INTERVAL, MIN_API_VERSION, SCAN_INTERVAL

_LOGGER = logging.getLogger(__name__)

type FamilyFiConfigEntry = ConfigEntry[FamilyFiCoordinator]

# The newer-release problem is the update entity's (or, in the Home Assistant app, the app's own update).
NOT_A_REPAIR = {"update_available"}


def _version(text: str) -> tuple[int, ...]:
    """A version such as 2.2.0, comparable; anything unreadable counts as oldest."""
    try:
        return tuple(int(part) for part in text.split("-", 1)[0].split("."))
    except ValueError:
        return (0,)


@dataclass
class FamilyFiData:
    """One read of the household."""

    groups: dict[str, dict[str, Any]]
    rules: dict[str, dict[str, Any]]
    household: dict[str, Any]
    checkup: dict[str, Any]
    health: dict[str, Any]
    installer: dict[str, Any] | None = None
    read_at: datetime = field(default_factory=dt_util.utcnow)

    @property
    def timezone(self) -> str:
        return self.household.get("timezone") or "UTC"

    def problems(self) -> list[dict[str, Any]]:
        """Checkup's open problems, as Repairs shows them."""
        return [
            finding
            for finding in self.checkup.get("findings", [])
            if finding.get("kind") == "problem" and not finding.get("dismissed") and finding.get("check") not in NOT_A_REPAIR
        ]

    def notes(self) -> list[dict[str, Any]]:
        """Checkup's notes that are not marked intended: things that may be on purpose."""
        return [finding for finding in self.checkup.get("findings", []) if finding.get("kind") == "note" and not finding.get("dismissed")]


class FamilyFiCoordinator(DataUpdateCoordinator[FamilyFiData]):
    """The household as FamilyFi last answered it."""

    config_entry: FamilyFiConfigEntry

    def __init__(self, hass: HomeAssistant, entry: FamilyFiConfigEntry, client: FamilyFiClient) -> None:
        super().__init__(hass, _LOGGER, config_entry=entry, name=DOMAIN, update_interval=SCAN_INTERVAL)
        self.client = client
        self.server_device_id: str | None = None
        self._installer: dict[str, Any] | None = None
        self._installer_read: datetime | None = None

    async def _async_update_data(self) -> FamilyFiData:
        try:
            # Each group with its card as FamilyFi draws it (API 2.2.0; an older FamilyFi leaves it out).
            groups = (await self.client.request("GET", "/api/v1/groups?include=status"))["groups"]
            rules = (await self.client.request("GET", "/api/v1/rules"))["rules"]
            household = (await self.client.request("GET", "/api/v1/settings/household"))["household"]
            checkup = (await self.client.request("GET", "/api/v1/checkup"))["checkup"]
            health = await self.client.health()
            installer = await self._read_installer(health)
        except FamilyFiAuthError as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except FamilyFiError as err:
            raise UpdateFailed(str(err)) from err
        data = FamilyFiData(
            groups={group["id"]: group for group in groups},
            rules={rule["id"]: rule for rule in rules},
            household=household,
            checkup=checkup,
            health=health,
            installer=installer,
        )
        self._sync_repairs(data)
        self._sync_api_version(data)
        return data

    async def _read_installer(self, health: dict[str, Any]) -> dict[str, Any] | None:
        """Whether FamilyFi can install an update, read only while one is offered, and at most every half hour."""
        if not (health.get("update") or {}).get("available"):
            return self._installer
        now = dt_util.utcnow()
        if self._installer_read is None or now - self._installer_read >= INSTALLER_INTERVAL:
            self._installer_read = now
            try:
                self._installer = await self.client.request("GET", "/api/v1/settings/update")
            except FamilyFiAuthError:
                raise
            except FamilyFiError as err:
                # Only the update entity's Install needs it, and a FamilyFi before 2.2.0 refuses it to
                # agents: the household's entities stay up, and Install stays hidden.
                _LOGGER.debug("FamilyFi did not say whether it can install updates: %s", err)
        return self._installer

    def refresh_installer_soon(self) -> None:
        """Read the installer again on the next refresh, after an install."""
        self._installer_read = None

    def _sync_api_version(self, data: FamilyFiData) -> None:
        """A repair asking for an update while FamilyFi is older than this integration needs."""
        version = str(data.health.get("apiVersion") or "0.0.0")
        issue_id = f"update_familyfi_{self.config_entry.entry_id}"
        if _version(version) < _version(MIN_API_VERSION):
            ir.async_create_issue(
                self.hass,
                DOMAIN,
                issue_id,
                is_fixable=False,
                severity=ir.IssueSeverity.WARNING,
                translation_key="update_familyfi",
                translation_placeholders={"version": version, "needed": MIN_API_VERSION},
                data={"entry_id": self.config_entry.entry_id},
            )
        else:
            ir.async_delete_issue(self.hass, DOMAIN, issue_id)

    def _sync_repairs(self, data: FamilyFiData) -> None:
        """One repair per open Checkup problem; a problem FamilyFi no longer finds takes its repair with it."""
        entry = self.config_entry
        current = set()
        for finding in data.problems():
            message = finding.get("message") or {}
            # Per entry, so two households' findings never share a repair.
            issue_id = f"checkup_{entry.entry_id}_{finding['id']}"
            current.add(issue_id)
            ir.async_create_issue(
                self.hass,
                DOMAIN,
                issue_id,
                is_fixable=False,
                severity=ir.IssueSeverity.WARNING,
                translation_key="checkup_problem",
                translation_placeholders={"title": message.get("text") or finding["check"], "url": f"{self.client.url}/checkup"},
                learn_more_url=f"{self.client.url}/checkup",
                data={"check": finding["check"], "entry_id": entry.entry_id},
            )
        registry = ir.async_get(self.hass)
        for (domain, issue_id), issue in list(registry.issues.items()):
            if domain == DOMAIN and issue_id.startswith("checkup_") and issue_id not in current and (issue.data or {}).get("entry_id") == entry.entry_id:
                ir.async_delete_issue(self.hass, DOMAIN, issue_id)
