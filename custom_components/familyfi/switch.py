"""Each group's Blocked switch, and an on/off switch for each rule."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from homeassistant.components.switch import SwitchEntity
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from .actions import write
from .api import wire_time
from .coordinator import FamilyFiConfigEntry, FamilyFiCoordinator
from .display import block_switch_on, card, unblock
from .entity import FamilyFiEntity, FamilyFiGroupEntity

PARALLEL_UPDATES = 1

# Quarantine is switched only inside FamilyFi; from outside it can only be paused.
NOT_SWITCHABLE = {"quarantine"}


async def async_setup_entry(hass: HomeAssistant, entry: FamilyFiConfigEntry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    coordinator = entry.runtime_data
    groups: set[str] = set()
    rules: set[str] = set()

    @callback
    def add_new() -> None:
        new: list[SwitchEntity] = []
        for group_id in coordinator.data.groups.keys() - groups:
            groups.add(group_id)
            new.append(BlockedSwitch(coordinator, group_id))
        for rule_id, rule in coordinator.data.rules.items():
            if rule_id in rules or rule_id in NOT_SWITCHABLE:
                continue
            rules.add(rule_id)
            new.append(RuleSwitch(coordinator, rule_id, rule.get("builtIn")))
        if new:
            async_add_entities(new)

    add_new()
    entry.async_on_unload(coordinator.async_add_listener(add_new))


class BlockedSwitch(FamilyFiGroupEntity, SwitchEntity):
    """The group's internet, as the Control Center switch: on pauses all internet, off unblocks."""

    _attr_translation_key = "blocked"

    def __init__(self, coordinator: FamilyFiCoordinator, group_id: str) -> None:
        super().__init__(coordinator, group_id, "blocked")

    @property
    def is_on(self) -> bool:
        return block_switch_on(self.familyfi_group)

    async def async_turn_on(self, **kwargs: Any) -> None:
        await write(self.coordinator, "POST", f"/api/v1/groups/{self.group_id}/rules/internet/pause", {})

    async def async_turn_off(self, **kwargs: Any) -> None:
        await write(self.coordinator, "POST", f"/api/v1/groups/{self.group_id}/unblock", {})

    # Actions on the group, called through the Blocked switch (actions.py).
    async def async_pause(self, until: str | None) -> None:
        await write(self.coordinator, "POST", f"/api/v1/groups/{self.group_id}/rules/internet/pause", {"until": until})

    async def async_extend(self, minutes: int) -> None:
        await write(self.coordinator, "POST", f"/api/v1/groups/{self.group_id}/rules/internet/extend", {"minutes": minutes})

    async def async_resume(self) -> None:
        await write(self.coordinator, "POST", f"/api/v1/groups/{self.group_id}/rules/internet/resume", {})

    async def async_unblock(self, until: str | None) -> None:
        await write(self.coordinator, "POST", f"/api/v1/groups/{self.group_id}/unblock", {"until": until})

    async def async_allow_rule(self, rule_id: str, until: str | None) -> None:
        await write(self.coordinator, "POST", f"/api/v1/groups/{self.group_id}/rules/{rule_id}/allow", {"until": until})

    def waiting_ask(self, ask_id: str | None = None) -> dict[str, Any]:
        """The ask waiting now; with `ask_id`, only that one, so an old notification never answers a newer ask."""
        ask = self.familyfi_group.get("ask")
        if not ask or ask.get("state") != "waiting":
            if ask_id:
                raise ServiceValidationError(translation_domain="familyfi", translation_key="ask_closed")
            raise ServiceValidationError(
                translation_domain="familyfi", translation_key="no_waiting_ask", translation_placeholders={"group": self.familyfi_group["name"]}
            )
        if ask_id and ask.get("id") != ask_id:
            raise ServiceValidationError(translation_domain="familyfi", translation_key="ask_closed")
        return ask

    async def async_answer_ask(self, until: str | None, ask_id: str | None = None) -> None:
        """Yes, as a parent says it in the FamilyFi app.

        Time in a rule is that rule's allow with the ask. An ask to be unblocked is the card's own
        Unblock, as FamilyFi says it is now: a break in a pause that alone blocks (resume with the ask,
        until the time asked for), or the group's unblock, or its Block button rule paused for it,
        until then; FamilyFi answers the ask yes once nothing it is about blocks.
        """
        ask = self.waiting_ask(ask_id)
        group_path = f"/api/v1/groups/{self.group_id}"
        if ask.get("about") == "rule":
            body: dict[str, Any] = {"askId": ask["id"]}
            if until:
                body["until"] = until
            await write(self.coordinator, "POST", f"{group_path}/rules/{ask['ruleId']}/allow", body)
            return
        if until is None and ask.get("minutes"):
            until = wire_time(dt_util.utcnow() + timedelta(minutes=ask["minutes"]))
        group = self.familyfi_group
        if card(group) is None:
            # FamilyFi before 2.2.0 says nothing of its card: a break in the pause, as before.
            if until is None:
                raise ServiceValidationError(translation_domain="familyfi", translation_key="answer_needs_time")
            await write(self.coordinator, "POST", f"{group_path}/rules/internet/resume", {"askId": ask["id"], "until": until})
            return
        action = unblock(group)
        if action is None:
            raise ServiceValidationError(translation_domain="familyfi", translation_key="nothing_to_unblock", translation_placeholders={"group": group["name"]})
        if action["run"] == "unblockNow":
            end = (group.get("suspension") or {}).get("until")
            # A break that would outlast the pause just ends it, as the FamilyFi app's Unblock does.
            if until is None or (end and dt_util.parse_datetime(until) >= dt_util.parse_datetime(end)):
                await write(self.coordinator, "POST", f"{group_path}/rules/internet/resume", {"askId": ask["id"]})
            else:
                await write(self.coordinator, "POST", f"{group_path}/rules/internet/resume", {"askId": ask["id"], "until": until})
        elif until is None:
            # The FamilyFi app asks how long here; a yes from Home Assistant never lifts with no end.
            raise ServiceValidationError(translation_domain="familyfi", translation_key="answer_needs_time")
        elif action["run"] == "pauseRule":
            await write(self.coordinator, "POST", f"{group_path}/rules/{action['ruleId']}/pause", {"until": until})
        else:
            await write(self.coordinator, "POST", f"{group_path}/unblock", {"until": until})

    async def async_decline_ask(self, ask_id: str | None = None) -> None:
        ask = self.waiting_ask(ask_id)
        await write(self.coordinator, "POST", f"/api/v1/groups/{self.group_id}/asks/{ask['id']}/decline", None)


class RuleSwitch(FamilyFiEntity, SwitchEntity):
    """A rule, on or off for every group it covers."""

    def __init__(self, coordinator: FamilyFiCoordinator, rule_id: str, built_in: str | None) -> None:
        super().__init__(coordinator, f"rule_{rule_id}")
        self.rule_id = rule_id
        if built_in:
            self._attr_translation_key = f"rule_{built_in}"
        else:
            self._attr_translation_key = "rule"

    @property
    def _rule(self) -> dict[str, Any] | None:
        return self.coordinator.data.rules.get(self.rule_id)

    @property
    def translation_placeholders(self) -> dict[str, str]:
        rule = self._rule
        return {"name": rule["name"] if rule else self.rule_id}

    @property
    def available(self) -> bool:
        return super().available and self._rule is not None

    @property
    def is_on(self) -> bool | None:
        rule = self._rule
        return bool(rule["enabled"]) if rule else None

    async def async_turn_on(self, **kwargs: Any) -> None:
        await write(self.coordinator, "POST", f"/api/v1/rules/{self.rule_id}/on", None)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await write(self.coordinator, "POST", f"/api/v1/rules/{self.rule_id}/off", None)
