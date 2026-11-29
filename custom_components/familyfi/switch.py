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
from .display import block_switch_on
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
        data = self.coordinator.data
        return block_switch_on(self.familyfi_group, data.rules, data.timezone)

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

    def waiting_ask(self) -> dict[str, Any]:
        ask = self.familyfi_group.get("ask")
        if not ask or ask.get("state") != "waiting":
            raise ServiceValidationError(
                translation_domain="familyfi", translation_key="no_waiting_ask", translation_placeholders={"group": self.familyfi_group["name"]}
            )
        return ask

    async def async_answer_ask(self, until: str | None) -> None:
        """Yes, as a parent says it: a break in the pause, or time in the rule asked about."""
        ask = self.waiting_ask()
        if ask.get("about") == "rule":
            body: dict[str, Any] = {"askId": ask["id"]}
            if until:
                body["until"] = until
            await write(self.coordinator, "POST", f"/api/v1/groups/{self.group_id}/rules/{ask['ruleId']}/allow", body)
            return
        if until is None and ask.get("minutes"):
            until = wire_time(dt_util.utcnow() + timedelta(minutes=ask["minutes"]))
        if until is None:
            raise ServiceValidationError(translation_domain="familyfi", translation_key="answer_needs_time")
        await write(self.coordinator, "POST", f"/api/v1/groups/{self.group_id}/rules/internet/resume", {"askId": ask["id"], "until": until})

    async def async_decline_ask(self) -> None:
        ask = self.waiting_ask()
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
