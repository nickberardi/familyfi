"""Fixtures: a FamilyFi household answered over HTTP, and an entry paired with it."""

from __future__ import annotations

import base64
import json
from pathlib import Path
import re
import sys
from typing import Any

import pytest

# The integration is imported as Home Assistant loads it: `custom_components.familyfi`, from the repository root.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from pytest_homeassistant_custom_component.common import MockConfigEntry  # noqa: E402
from pytest_homeassistant_custom_component.test_util.aiohttp import AiohttpClientMocker, AiohttpClientMockResponse  # noqa: E402

from custom_components.familyfi.const import CONF_DEVICE_ID, CONF_FROM_APP, CONF_INSTANCE_ID, DOMAIN  # noqa: E402

URL = "http://familyfi.local:7001"
INSTANCE = "instance-1"
FINGERPRINT = "fp-1"
DEVICE = "device-ha"


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations: None) -> None:
    """Home Assistant loads custom integrations only when a test allows it."""


def pairing_code(url: str = URL, *, client_type: str = "agent", fingerprint: str = FINGERPRINT, invite: str = "invite-1") -> str:
    payload = {"version": 1, "clientType": client_type, "url": url, "code": f"{invite}.secret", "fingerprint": fingerprint}
    return base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")


def claim_answer(scope: str = "agent:full") -> dict[str, Any]:
    return {"token": "bearer-1", "refreshToken": "refresh-1", "session": {"expiresAt": "2099-01-01T00:00:00.000Z"}, "device": {"id": DEVICE, "scope": scope}}


def card(access: str = "available", **extra: Any) -> dict[str, Any]:
    """The card FamilyFi draws (`?include=status`): blocked with Unblock lifting the pause while paused."""
    if access in ("paused", "blocked"):
        return {"badge": "blocked", "change": "none", "blocked": True, "unblock": {"run": "unblockNow"}, **extra}
    return {"badge": "online", "change": "none", "blocked": False, **extra}


def group(
    gid: str, name: str, *, access: str = "available", kind: str = "family", ask: dict[str, Any] | None = None, status: dict[str, Any] | None = None
) -> dict[str, Any]:
    return {
        "id": gid,
        "kind": kind,
        "name": name,
        "familyRole": "teen",
        "deviceCount": 2,
        "suspension": {"active": access == "paused", "until": None, "by": None},
        "allowance": {"active": False, "until": None, "by": None},
        "internetRuleIds": [],
        "access": access,
        "ask": ask,
        "status": status if status is not None else card(access),
    }


class Household:
    """What FamilyFi answers, which a test can change before the next refresh."""

    def __init__(self) -> None:
        self.groups = [group("g-abby", "Abby"), group("g-tv", "TV", kind="things")]
        self.rules = [
            {"id": "quarantine", "name": "Quarantine", "kind": "quarantine", "enabled": True},
            {"id": "r-bed", "name": "Bedtime", "kind": "internet", "enabled": True, "groupIds": ["g-abby"]},
        ]
        self.checkup: dict[str, Any] = {"findings": []}
        self.update: dict[str, Any] = {"available": False, "currentVersion": "2.1.0", "latestVersion": None}
        self.installer: dict[str, Any] = {"updater": {"configured": True}, "lastRun": None}
        self.writes: list[tuple[str, str, Any]] = []
        self.claims: list[Any] = []
        self.answers: dict[tuple[str, str], tuple[int, Any]] = {}
        self.scope = "agent:full"
        self.api_version = "2.2.0"


@pytest.fixture
def household() -> Household:
    return Household()


@pytest.fixture
def familyfi(household: Household, aioclient_mock: AiohttpClientMocker) -> Household:
    """FamilyFi over HTTP: reads answer from `household`, writes are recorded and answered 200,
    and `household.answers[(method, path)] = (status, body)` changes one answer."""

    async def answer(method: str, url, data):
        method, path = method.upper(), url.path
        if (method, path) in household.answers:
            status, body = household.answers[(method, path)]
            return AiohttpClientMockResponse(method, url, status=status, json=body)
        reads = {
            "/api/v1/connection/identity": lambda: {"instanceId": INSTANCE, "keyFingerprint": FINGERPRINT, "householdName": "The Household"},
            # Without ?include=status FamilyFi leaves each card out, as a FamilyFi before 2.2.0 always does.
            "/api/v1/groups": lambda: {
                "groups": household.groups
                if url.query.get("include") == "status"
                else [{k: v for k, v in g.items() if k != "status"} for g in household.groups]
            },
            "/api/v1/rules": lambda: {"rules": household.rules},
            "/api/v1/settings/household": lambda: {"household": {"timezone": "America/New_York"}},
            "/api/v1/checkup": lambda: {"checkup": household.checkup},
            "/api/v1/health": lambda: {"status": "ok", "version": "2.1.0", "apiVersion": household.api_version, "update": household.update},
            "/api/v1/settings/update": lambda: household.installer,
        }
        if method == "GET" and path in reads:
            return AiohttpClientMockResponse(method, url, json=reads[path]())
        if method == "POST" and path == "/api/v1/paired/invites/invite-1/claim":
            household.claims.append(data)
            return AiohttpClientMockResponse(method, url, json=claim_answer(household.scope))
        household.writes.append((method, path, data))
        return AiohttpClientMockResponse(method, url, json={})

    for method in ("get", "post", "delete", "put", "patch"):
        aioclient_mock.request(method, re.compile(r".*"), side_effect=answer)
    return household


@pytest.fixture
def entry(hass, hass_storage) -> MockConfigEntry:
    """An entry paired as Connect an agent pairs one, its tokens already saved."""
    hass_storage[f"familyfi.{INSTANCE}"] = {
        "version": 1,
        "minor_version": 1,
        "key": f"familyfi.{INSTANCE}",
        "data": {"token": "bearer-1", "refresh_token": "refresh-1", "expires_at": "2099-01-01T00:00:00+00:00"},
    }
    config_entry = MockConfigEntry(
        domain=DOMAIN,
        title="The Household",
        unique_id=INSTANCE,
        data={"url": URL, CONF_DEVICE_ID: DEVICE, CONF_INSTANCE_ID: INSTANCE, CONF_FROM_APP: False},
    )
    config_entry.add_to_hass(hass)
    return config_entry


async def setup(hass, entry) -> None:
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
