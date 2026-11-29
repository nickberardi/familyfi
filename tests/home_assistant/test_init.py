"""Setting up, the entities, the actions and Repairs, against a FamilyFi answered over HTTP."""

from __future__ import annotations

import re

from freezegun.api import FrozenDateTimeFactory
import pytest

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import device_registry as dr, issue_registry as ir

from custom_components.familyfi.const import DOMAIN, SCAN_INTERVAL

from conftest import DEVICE, INSTANCE, Household, card, group, setup

Z_TIME = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")


async def refresh(hass: HomeAssistant, freezer: FrozenDateTimeFactory) -> None:
    freezer.tick(SCAN_INTERVAL)
    from pytest_homeassistant_custom_component.common import async_fire_time_changed

    async_fire_time_changed(hass)
    await hass.async_block_till_done()


async def test_sets_up_a_device_per_group_under_the_server(hass: HomeAssistant, entry, familyfi) -> None:
    await setup(hass, entry)
    assert entry.state is ConfigEntryState.LOADED
    devices = {identifier: device for device in dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id) for _, identifier in device.identifiers}
    server, abby, tv = devices[INSTANCE], devices[f"{INSTANCE}_group_g-abby"], devices[f"{INSTANCE}_group_g-tv"]
    assert abby.via_device_id == server.id
    assert (abby.model, tv.model) == ("Person", "Things")
    assert hass.states.get("switch.abby_blocked").state == "off"
    # Quarantine is FamilyFi's own: never a switch.
    assert hass.states.get("switch.the_household_bedtime") is not None
    assert not [state for state in hass.states.async_all("switch") if "quarantine" in state.entity_id]


async def test_switch_pauses_and_unblocks(hass: HomeAssistant, entry, familyfi, household: Household) -> None:
    await setup(hass, entry)
    await hass.services.async_call("switch", "turn_on", {"entity_id": "switch.abby_blocked"}, blocking=True)
    await hass.services.async_call("switch", "turn_off", {"entity_id": "switch.abby_blocked"}, blocking=True)
    assert [(m, p) for m, p, _ in household.writes] == [
        ("POST", "/api/v1/groups/g-abby/rules/internet/pause"),
        ("POST", "/api/v1/groups/g-abby/unblock"),
    ]


async def test_actions_send_familyfi_times(hass: HomeAssistant, entry, familyfi, household: Household) -> None:
    await setup(hass, entry)
    await hass.services.async_call(DOMAIN, "pause", {"entity_id": "switch.abby_blocked", "duration": {"minutes": 30}}, blocking=True)
    await hass.services.async_call(DOMAIN, "extend", {"entity_id": "switch.abby_blocked", "minutes": 15}, blocking=True)
    await hass.services.async_call(DOMAIN, "resume", {"entity_id": "switch.abby_blocked"}, blocking=True)
    await hass.services.async_call(
        DOMAIN, "allow_rule", {"entity_id": "switch.abby_blocked", "rule": "switch.the_household_bedtime", "duration": {"minutes": 20}}, blocking=True
    )
    (_, _, pause), (_, _, extend), (_, resume_path, _), (_, allow_path, allow) = household.writes
    assert Z_TIME.match(pause["until"])
    assert extend == {"minutes": 15}
    assert resume_path == "/api/v1/groups/g-abby/rules/internet/resume"
    assert allow_path == "/api/v1/groups/g-abby/rules/r-bed/allow"
    assert Z_TIME.match(allow["until"])


async def test_answers_and_declines_a_persons_ask(hass: HomeAssistant, entry, familyfi, household: Household, freezer) -> None:
    ask = {"id": "ask-1", "about": "pause", "minutes": 30, "state": "waiting", "at": "2026-11-29T01:00:00.000Z"}
    household.groups[0] = group("g-abby", "Abby", access="paused", ask=ask)
    await setup(hass, entry)
    assert hass.states.get("binary_sensor.abby_ask_waiting").state == "on"
    assert hass.states.get("switch.abby_blocked").state == "on"

    await hass.services.async_call(DOMAIN, "answer_ask", {"entity_id": "switch.abby_blocked"}, blocking=True)
    method, path, body = household.writes[-1]
    assert path == "/api/v1/groups/g-abby/rules/internet/resume"
    assert body["askId"] == "ask-1" and Z_TIME.match(body["until"])

    await hass.services.async_call(DOMAIN, "decline_ask", {"entity_id": "switch.abby_blocked"}, blocking=True)
    assert household.writes[-1][1] == "/api/v1/groups/g-abby/asks/ask-1/decline"


async def test_an_ask_fires_one_event(hass: HomeAssistant, entry, familyfi, household: Household, freezer) -> None:
    await setup(hass, entry)
    assert hass.states.get("event.abby_ask").state == "unknown"
    household.groups[0] = group(
        "g-abby", "Abby", access="paused", ask={"id": "ask-2", "about": "pause", "minutes": 30, "state": "waiting", "at": "2026-11-29T01:00:00.000Z"}
    )
    await refresh(hass, freezer)
    first = hass.states.get("event.abby_ask")
    assert first.attributes["ask_id"] == "ask-2"
    await refresh(hass, freezer)
    assert hass.states.get("event.abby_ask").state == first.state


WAITING = {"about": "pause", "minutes": 30, "state": "waiting", "at": "2026-11-29T01:00:00.000Z"}


async def test_a_yes_is_the_cards_unblock(hass: HomeAssistant, entry, familyfi, household: Household) -> None:
    """A yes sends what the card's Unblock sends now, so a Block button default is lifted too."""
    household.groups[0] = group("g-abby", "Abby", access="blocked", ask={"id": "ask-u", **WAITING}, status=card("blocked", unblock={"run": "unblock"}))
    household.groups[1] = group(
        "g-tv",
        "TV",
        kind="things",
        access="blocked",
        ask={"id": "ask-r", **WAITING},
        status=card("blocked", unblock={"run": "pauseRule", "ruleId": "r-video", "name": "Video"}),
    )
    await setup(hass, entry)
    await hass.services.async_call(DOMAIN, "answer_ask", {"entity_id": "switch.abby_blocked"}, blocking=True)
    await hass.services.async_call(DOMAIN, "answer_ask", {"entity_id": "switch.tv_blocked"}, blocking=True)
    (_, unblock_path, unblock), (_, pause_path, pause) = household.writes
    assert unblock_path == "/api/v1/groups/g-abby/unblock" and Z_TIME.match(unblock["until"])
    assert pause_path == "/api/v1/groups/g-tv/rules/r-video/pause" and Z_TIME.match(pause["until"])


async def test_a_yes_longer_than_the_pause_ends_it(hass: HomeAssistant, entry, familyfi, household: Household) -> None:
    paused = group("g-abby", "Abby", access="paused", ask={"id": "ask-p", **WAITING})
    paused["suspension"]["until"] = "2026-11-29T00:00:00.000Z"
    household.groups[0] = paused
    await setup(hass, entry)
    await hass.services.async_call(DOMAIN, "answer_ask", {"entity_id": "switch.abby_blocked"}, blocking=True)
    assert household.writes == [("POST", "/api/v1/groups/g-abby/rules/internet/resume", {"askId": "ask-p"})]


async def test_a_yes_without_a_length_never_lifts_with_no_end(hass: HomeAssistant, entry, familyfi, household: Household) -> None:
    ask = {"id": "ask-l", "about": "pause", "state": "waiting", "at": "2026-11-29T01:00:00.000Z"}
    household.groups[0] = group("g-abby", "Abby", access="blocked", ask=ask, status=card("blocked", unblock={"run": "unblock"}))
    await setup(hass, entry)
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(DOMAIN, "answer_ask", {"entity_id": "switch.abby_blocked"}, blocking=True)
    assert household.writes == []


async def test_a_card_without_unblock_has_no_yes(hass: HomeAssistant, entry, familyfi, household: Household) -> None:
    household.groups[0] = group("g-abby", "Abby", access="paused", ask={"id": "ask-n", **WAITING}, status=card("available"))
    await setup(hass, entry)
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(DOMAIN, "answer_ask", {"entity_id": "switch.abby_blocked"}, blocking=True)
    assert household.writes == []


async def test_an_old_notification_never_answers_a_newer_ask(hass: HomeAssistant, entry, familyfi, household: Household) -> None:
    household.groups[0] = group("g-abby", "Abby", access="paused", ask={"id": "ask-new", **WAITING})
    await setup(hass, entry)
    for action in ("answer_ask", "decline_ask"):
        with pytest.raises(ServiceValidationError):
            await hass.services.async_call(DOMAIN, action, {"entity_id": "switch.abby_blocked", "ask_id": "ask-old"}, blocking=True)
    assert household.writes == []
    await hass.services.async_call(DOMAIN, "decline_ask", {"entity_id": "switch.abby_blocked", "ask_id": "ask-new"}, blocking=True)
    assert household.writes[-1][1] == "/api/v1/groups/g-abby/asks/ask-new/decline"


async def test_an_older_familyfi_asks_for_an_update_and_stays_up(hass: HomeAssistant, entry, familyfi, household: Household) -> None:
    household.api_version = "2.1.0"
    household.update = {"available": True, "currentVersion": "2.1.0", "latestVersion": "2.2.0"}
    familyfi.answers[("GET", "/api/v1/settings/update")] = (403, {"error": {"code": "agent_scope", "message": "No."}})
    household.groups = [{k: v for k, v in g.items() if k != "status"} for g in household.groups]
    await setup(hass, entry)
    assert entry.state is ConfigEntryState.LOADED
    assert hass.states.get("switch.abby_blocked").state == "off"
    assert ir.async_get(hass).async_get_issue(DOMAIN, f"update_familyfi_{entry.entry_id}") is not None


async def test_no_waiting_ask_is_the_callers_mistake(hass: HomeAssistant, entry, familyfi) -> None:
    await setup(hass, entry)
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(DOMAIN, "answer_ask", {"entity_id": "switch.abby_blocked"}, blocking=True)


async def test_a_refusal_is_shown_in_familyfis_words(hass: HomeAssistant, entry, familyfi) -> None:
    await setup(hass, entry)
    familyfi.answers[("POST", "/api/v1/groups/g-abby/rules/internet/extend")] = (409, {"error": {"code": "not_paused", "message": "This group isn't paused."}})
    with pytest.raises(HomeAssistantError, match="isn't paused"):
        await hass.services.async_call(DOMAIN, "extend", {"entity_id": "switch.abby_blocked", "minutes": 5}, blocking=True)


async def test_checkup_problems_are_repairs(hass: HomeAssistant, entry, familyfi, household: Household, freezer) -> None:
    household.checkup = {
        "findings": [
            {"id": "f1", "check": "gateway_reachable", "kind": "problem", "message": {"key": "x", "text": "The gateway isn't answering."}},
            {"id": "f2", "check": "update_available", "kind": "problem", "message": {"key": "y", "text": "A newer FamilyFi is out."}},
            {"id": "f3", "check": "dns", "kind": "note", "message": {"key": "z", "text": "A note."}},
        ]
    }
    await setup(hass, entry)
    issues = ir.async_get(hass)
    assert issues.async_get_issue(DOMAIN, f"checkup_{entry.entry_id}_f1") is not None
    assert issues.async_get_issue(DOMAIN, f"checkup_{entry.entry_id}_f2") is None
    assert hass.states.get("sensor.the_household_checkup_notes").state == "1"

    household.checkup = {"findings": []}
    await refresh(hass, freezer)
    assert issues.async_get_issue(DOMAIN, f"checkup_{entry.entry_id}_f1") is None


async def test_update_installs_with_familyfis_installer(hass: HomeAssistant, entry, familyfi, household: Household, freezer) -> None:
    household.update = {
        "available": True,
        "currentVersion": "2.1.0",
        "latestVersion": "2.2.0",
        "releaseUrl": "https://example.invalid",
        "releaseNotes": "Notes",
    }
    await setup(hass, entry)
    state = hass.states.get("update.the_household_firmware") or next(s for s in hass.states.async_all("update"))
    assert state.state == "on"
    assert state.attributes["latest_version"] == "2.2.0"
    await hass.services.async_call("update", "install", {"entity_id": state.entity_id}, blocking=True)
    assert household.writes[-1][1] == "/api/v1/settings/update/install"


async def test_removing_disconnects_home_assistant(hass: HomeAssistant, entry, familyfi, household: Household) -> None:
    await setup(hass, entry)
    await hass.config_entries.async_remove(entry.entry_id)
    assert ("DELETE", f"/api/v1/paired/devices/{DEVICE}", None) in household.writes


async def test_an_ended_sign_in_asks_for_a_new_code(hass: HomeAssistant, entry, familyfi) -> None:
    familyfi.answers[("GET", "/api/v1/groups")] = (401, {"error": {"code": "unauthenticated"}})
    familyfi.answers[("POST", "/api/v1/auth/refresh")] = (401, {"error": {"code": "refresh_reused"}})
    assert not await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert [flow["context"]["source"] for flow in hass.config_entries.flow.async_progress()] == ["reauth"]


async def test_rule_switches_turn_a_rule_on_and_off(hass: HomeAssistant, entry, familyfi: Household) -> None:
    await setup(hass, entry)
    assert hass.states.get("switch.the_household_bedtime").state == "on"
    await hass.services.async_call("switch", "turn_off", {"entity_id": "switch.the_household_bedtime"}, blocking=True)
    await hass.services.async_call("switch", "turn_on", {"entity_id": "switch.the_household_bedtime"}, blocking=True)
    assert [path for _, path, _ in familyfi.writes] == ["/api/v1/rules/r-bed/off", "/api/v1/rules/r-bed/on"]


async def test_a_yes_to_a_rule_ask_allows_that_rule(hass: HomeAssistant, entry, familyfi: Household) -> None:
    familyfi.groups[0] = group(
        "g-abby", "Abby", ask={"id": "ask-3", "about": "rule", "ruleId": "r-bed", "minutes": 30, "state": "waiting", "at": "2026-11-29T01:00:00.000Z"}
    )
    await setup(hass, entry)
    await hass.services.async_call(DOMAIN, "answer_ask", {"entity_id": "switch.abby_blocked", "duration": {"minutes": 45}}, blocking=True)
    _, path, body = familyfi.writes[-1]
    assert path == "/api/v1/groups/g-abby/rules/r-bed/allow"
    assert body["askId"] == "ask-3" and Z_TIME.match(body["until"])


async def test_unblock_and_check_now(hass: HomeAssistant, entry, familyfi: Household) -> None:
    await setup(hass, entry)
    await hass.services.async_call(DOMAIN, "unblock", {"entity_id": "switch.abby_blocked"}, blocking=True)
    await hass.services.async_call("button", "press", {"entity_id": "button.the_household_run_checkup"}, blocking=True)
    assert familyfi.writes == [("POST", "/api/v1/groups/g-abby/unblock", {"until": None}), ("POST", "/api/v1/checkup/run", None)]


async def test_renews_a_lapsed_bearer_and_keeps_the_new_pair_first(hass: HomeAssistant, entry, familyfi: Household, hass_storage) -> None:
    hass_storage[f"familyfi.{INSTANCE}"]["data"]["expires_at"] = "2000-01-01T00:00:00+00:00"
    familyfi.answers[("POST", "/api/v1/auth/refresh")] = (
        200,
        {"token": "bearer-2", "refreshToken": "refresh-2", "session": {"expiresAt": "2099-01-01T00:00:00.000Z"}},
    )
    await setup(hass, entry)
    assert entry.state is ConfigEntryState.LOADED
    assert hass_storage[f"familyfi.{INSTANCE}"]["data"]["refresh_token"] == "refresh-2"


async def test_a_group_deleted_in_familyfi_takes_its_device(hass: HomeAssistant, entry, familyfi: Household, freezer) -> None:
    await setup(hass, entry)
    familyfi.groups = familyfi.groups[:1]
    await refresh(hass, freezer)
    identifiers = {identifier for device in dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id) for _, identifier in device.identifiers}
    assert f"{INSTANCE}_group_g-tv" not in identifiers
    assert f"{INSTANCE}_group_g-abby" in identifiers


async def test_diagnostics_leave_out_names_tokens_and_addresses(hass: HomeAssistant, entry, familyfi: Household) -> None:
    from custom_components.familyfi.diagnostics import async_get_config_entry_diagnostics

    await setup(hass, entry)
    text = str(await async_get_config_entry_diagnostics(hass, entry))
    for secret in ("Abby", "familyfi.local", INSTANCE, DEVICE, "bearer-1"):
        assert secret not in text
