"""Writes to FamilyFi, and the actions automations call on a group."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

import voluptuous as vol

from homeassistant.components.switch import DOMAIN as SWITCH_DOMAIN
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv, entity_registry as er, service
from homeassistant.util import dt as dt_util

from .api import FamilyFiAuthError, FamilyFiError, wire_time
from .const import DOMAIN
from .coordinator import FamilyFiCoordinator

ATTR_DURATION = "duration"
ATTR_UNTIL = "until"
ATTR_MINUTES = "minutes"
ATTR_RULE = "rule"
ATTR_ASK_ID = "ask_id"

# FamilyFi's reasons a Home Assistant user can act on, translated (exceptions in translations/en.json).
KNOWN_REFUSALS = {
    "agent_scope",
    "agent_remote",
    "administrator_required",
    "ask_closed",
    "still_blocked",
    "not_in_window",
    "not_paused",
    "not_blocked",
    "not_unblocked",
    "indefinite",
    "demo_locked",
    "updater_not_configured",
    "no_update_available",
    "update_in_progress",
}


async def write(coordinator: FamilyFiCoordinator, method: str, path: str, body: dict[str, Any] | None) -> Any:
    """A write, then a fresh read so every entity shows what FamilyFi now says."""
    try:
        answer = await coordinator.client.request(method, path, body)
    except FamilyFiAuthError as err:
        coordinator.config_entry.async_start_reauth(coordinator.hass)
        raise HomeAssistantError(translation_domain=DOMAIN, translation_key="signed_out") from err
    except FamilyFiError as err:
        key = err.code if err.code in KNOWN_REFUSALS else "refused"
        raise HomeAssistantError(translation_domain=DOMAIN, translation_key=key, translation_placeholders={"message": str(err)}) from err
    await coordinator.async_request_refresh()
    return answer


def until_from(call_data: dict[str, Any]) -> str | None:
    """`duration` or `until` as FamilyFi's ISO time; neither means until someone resumes."""
    duration: timedelta | None = call_data.get(ATTR_DURATION)
    until: datetime | None = call_data.get(ATTR_UNTIL)
    if duration is not None and until is not None:
        raise ServiceValidationError(translation_domain=DOMAIN, translation_key="duration_or_until")
    if duration is not None:
        return wire_time(dt_util.utcnow() + duration)
    if until is not None:
        return wire_time(until)
    return None


TIME_FIELDS: dict[vol.Marker, Any] = {
    vol.Optional(ATTR_DURATION): cv.positive_time_period,
    vol.Optional(ATTR_UNTIL): cv.datetime,
}


def _group(entity: Any) -> Any:
    """The group behind a Blocked switch; a rule's switch takes no group action."""
    if not hasattr(entity, "group_id"):
        raise ServiceValidationError(translation_domain=DOMAIN, translation_key="not_a_group", translation_placeholders={"entity": entity.entity_id})
    return entity


async def _pause(entity: Any, call: Any) -> None:
    entity = _group(entity)
    await entity.async_pause(until_from(call.data))


async def _extend(entity: Any, call: Any) -> None:
    entity = _group(entity)
    await entity.async_extend(call.data[ATTR_MINUTES])


async def _resume(entity: Any, call: Any) -> None:
    entity = _group(entity)
    await entity.async_resume()


async def _unblock(entity: Any, call: Any) -> None:
    entity = _group(entity)
    await entity.async_unblock(until_from(call.data))


async def _allow_rule(entity: Any, call: Any) -> None:
    entity = _group(entity)
    registry = er.async_get(call.hass)
    rule_entity = registry.async_get(call.data[ATTR_RULE])
    if rule_entity is None or rule_entity.platform != DOMAIN or "_rule_" not in (rule_entity.unique_id or ""):
        raise ServiceValidationError(translation_domain=DOMAIN, translation_key="not_a_rule")
    await entity.async_allow_rule(rule_entity.unique_id.split("_rule_", 1)[1], until_from(call.data))


async def _answer(entity: Any, call: Any) -> None:
    entity = _group(entity)
    await entity.async_answer_ask(until_from(call.data), call.data.get(ATTR_ASK_ID))


async def _decline(entity: Any, call: Any) -> None:
    entity = _group(entity)
    await entity.async_decline_ask(call.data.get(ATTR_ASK_ID))


def async_setup_actions(hass: HomeAssistant) -> None:
    """Register the group actions once, on the groups' Blocked switches."""
    actions: list[tuple[str, dict[vol.Marker, Any], Any]] = [
        ("pause", TIME_FIELDS, _pause),
        ("extend", {vol.Required(ATTR_MINUTES): vol.All(vol.Coerce(int), vol.Range(min=1, max=24 * 60))}, _extend),
        ("resume", {}, _resume),
        ("unblock", TIME_FIELDS, _unblock),
        ("allow_rule", {vol.Required(ATTR_RULE): cv.entity_id, **TIME_FIELDS}, _allow_rule),
        ("answer_ask", {**TIME_FIELDS, vol.Optional(ATTR_ASK_ID): cv.string}, _answer),
        ("decline_ask", {vol.Optional(ATTR_ASK_ID): cv.string}, _decline),
    ]
    for name, schema, func in actions:
        service.async_register_platform_entity_service(
            hass,
            DOMAIN,
            name,
            entity_domain=SWITCH_DOMAIN,
            schema=schema,
            func=func,
        )
