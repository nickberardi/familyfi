"""Pairing: a pasted Connect an agent code, the Home Assistant app's own announcement, and pairing again."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from homeassistant.config_entries import SOURCE_HASSIO, SOURCE_USER
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers.service_info.hassio import HassioServiceInfo

from custom_components.familyfi.const import CONF_DEVICE_ID, CONF_FROM_APP, CONF_INSTANCE_ID, DOMAIN

from conftest import DEVICE, INSTANCE, URL, Household, pairing_code

APP_URL = "http://abc12345-familyfi:7001"


async def paste(hass: HomeAssistant, code: str):
    flow = await hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_USER})
    return await hass.config_entries.flow.async_configure(flow["flow_id"], {"pairing_code": code})


async def test_pairs_with_a_full_access_code(hass: HomeAssistant, familyfi: Household, hass_storage) -> None:
    result = await paste(hass, pairing_code())
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "The Household"
    assert result["data"] == {"url": URL, CONF_DEVICE_ID: DEVICE, CONF_INSTANCE_ID: INSTANCE, CONF_FROM_APP: False}
    assert familyfi.claims == [{"token": "secret", "deviceName": "Home Assistant"}]
    # The sign-in is kept before the entry exists, so a restart never loses it.
    assert hass_storage[f"familyfi.{INSTANCE}"]["data"]["refresh_token"] == "refresh-1"


async def test_refuses_what_is_not_a_full_access_agent_code(hass: HomeAssistant, familyfi: Household) -> None:
    assert (await paste(hass, "not a code"))["errors"] == {"pairing_code": "invalid_code"}
    assert (await paste(hass, pairing_code(client_type="app")))["errors"] == {"pairing_code": "not_agent_code"}
    assert (await paste(hass, pairing_code(fingerprint="someone-else")))["errors"] == {"pairing_code": "other_household"}
    assert familyfi.claims == []

    familyfi.scope = "agent:readOnly"
    assert (await paste(hass, pairing_code()))["errors"] == {"pairing_code": "needs_full_access"}
    # A read-only pairing can't do anything here, so it is let go.
    assert ("DELETE", f"/api/v1/paired/devices/{DEVICE}", None) in familyfi.writes


async def test_says_when_familyfi_refuses_the_code(hass: HomeAssistant, familyfi: Household) -> None:
    familyfi.answers[("POST", "/api/v1/paired/invites/invite-1/claim")] = (410, {"error": {"code": "invite_expired", "message": "This code has expired."}})
    assert (await paste(hass, pairing_code()))["errors"] == {"base": "code_refused"}


async def test_one_household_pairs_once(hass: HomeAssistant, familyfi: Household, entry) -> None:
    result = await paste(hass, pairing_code())
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "already_configured"


def announcement(code: str | None) -> HassioServiceInfo:
    config = {"host": "abc12345-familyfi", "port": 7001, **({"code": code} if code else {})}
    return HassioServiceInfo(config=config, name="FamilyFi", slug="abc12345_familyfi", uuid="1234")


def supervisor_with(code: str | None):
    messages = [SimpleNamespace(service="familyfi", addon="abc12345_familyfi", config={"code": code})] if code else []
    client = SimpleNamespace(discovery=SimpleNamespace(list=AsyncMock(return_value=messages)))
    return patch("homeassistant.components.hassio.get_supervisor_client", return_value=client)


async def test_the_app_pairs_on_one_click_with_its_current_code(hass: HomeAssistant, familyfi: Household) -> None:
    flow = await hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_HASSIO}, data=announcement(pairing_code(APP_URL, invite="stale")))
    assert flow["type"] is FlowResultType.FORM
    assert flow["step_id"] == "hassio_confirm"
    # The app renews its code until it is claimed: the one it announces now is the one spent.
    with supervisor_with(pairing_code(APP_URL)):
        result = await hass.config_entries.flow.async_configure(flow["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"]["url"] == APP_URL
    assert result["data"][CONF_FROM_APP] is True


async def test_the_app_without_an_administrator_asks_for_a_code(hass: HomeAssistant, familyfi: Household) -> None:
    flow = await hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_HASSIO}, data=announcement(None))
    with supervisor_with(None):
        result = await hass.config_entries.flow.async_configure(flow["flow_id"], {})
    assert result["step_id"] == "hassio_code"
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"pairing_code": pairing_code()})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    # Where the app was found wins over the address the code was made at.
    assert result["data"]["url"] == APP_URL


async def test_the_app_at_a_new_address_moves_the_entry(hass: HomeAssistant, familyfi: Household, entry) -> None:
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_HASSIO}, data=announcement(None))
    assert result["reason"] == "already_configured"
    assert entry.data["url"] == APP_URL


async def test_pairs_again_after_the_sign_in_ends(hass: HomeAssistant, familyfi: Household, entry) -> None:
    result = await entry.start_reauth_flow(hass)
    assert result["step_id"] == "reauth_confirm"
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"pairing_code": pairing_code()})
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reauth_successful"


async def test_a_new_address_for_the_same_household(hass: HomeAssistant, familyfi: Household, entry) -> None:
    result = await entry.start_reconfigure_flow(hass)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {"url": "http://familyfi.local:7001/"})
    assert result["reason"] == "reconfigure_successful"
    assert entry.data["url"] == URL


async def test_the_app_reconnects_on_one_click(hass: HomeAssistant, familyfi: Household, entry) -> None:
    hass.config_entries.async_update_entry(entry, data={**entry.data, CONF_FROM_APP: True})
    result = await entry.start_reauth_flow(hass)
    assert result["step_id"] == "reauth_app"
    with supervisor_with(pairing_code(APP_URL)):
        result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reauth_successful"


async def test_the_app_without_a_new_code_asks_for_one(hass: HomeAssistant, familyfi: Household, entry) -> None:
    hass.config_entries.async_update_entry(entry, data={**entry.data, CONF_FROM_APP: True})
    result = await entry.start_reauth_flow(hass)
    with supervisor_with(None):
        result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["step_id"] == "reauth_confirm"
