"""What a group card says: its badge, its status line and its Blocked switch.

FamilyFi's display rules live in FamilyFi (its group card, the apps and Watches all follow them).
PENDING Nick's choice: the server sends them on each group, or a Python copy checked against
FamilyFi's display examples. Until then this reads FamilyFi's own access state.
"""

from __future__ import annotations

from typing import Any


def block_switch_on(group: dict[str, Any], rules: dict[str, dict[str, Any]], timezone: str) -> bool:
    """Whether the group's Blocked switch is on: exactly when its internet is off."""
    return group.get("access") in ("paused", "blocked")


def badge(group: dict[str, Any], rules: dict[str, dict[str, Any]], timezone: str) -> str:
    """The card's badge: blocked, unblocked or online."""
    return "blocked" if block_switch_on(group, rules, timezone) else "online"


def status_line(group: dict[str, Any], rules: dict[str, dict[str, Any]], timezone: str) -> str | None:
    """The line under the card's name."""
    return None
