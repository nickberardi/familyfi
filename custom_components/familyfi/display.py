"""What a group card says: its badge, its status line and its Blocked switch.

FamilyFi draws them (`GET /groups?include=status`, from API 2.2.0), so Home Assistant shows exactly
what the FamilyFi app shows. An older FamilyFi sends no status: the switch then follows its access
state, and Repairs asks for an update.
"""

from __future__ import annotations

from typing import Any


def card(group: dict[str, Any]) -> dict[str, Any] | None:
    """The card's status, as FamilyFi sent it."""
    return group.get("status")


def block_switch_on(group: dict[str, Any]) -> bool:
    """Whether the group's Blocked switch is on: exactly when its internet is off."""
    status = card(group)
    if status is not None:
        return bool(status.get("blocked"))
    return group.get("access") in ("paused", "blocked")


BADGES = ["blocked", "unblocked", "online"]


def badge(group: dict[str, Any]) -> str | None:
    """The card's badge: blocked, unblocked or online; None for one a newer FamilyFi adds."""
    status = card(group)
    if status is not None:
        value = status.get("badge", "online")
        return value if value in BADGES else None
    return "blocked" if block_switch_on(group) else "online"


def status_line(group: dict[str, Any]) -> str | None:
    """The line under the card's name."""
    status = card(group)
    return status.get("line") if status else None


def unblock(group: dict[str, Any]) -> dict[str, Any] | None:
    """What the card's Unblock button sends now, or None while it shows no Unblock."""
    status = card(group)
    return status.get("unblock") if status else None
