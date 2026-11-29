"""A small client for FamilyFi's HTTP API, as an agent paired with Connect an agent.

The integration holds a one-hour bearer and a refresh token that changes on every renewal.
FamilyFi ends the sign-in if a spent refresh token is used again after its replacement has been
used, so the new pair is saved before the new bearer is ever sent, and only one renewal runs at
a time.
"""

from __future__ import annotations

import asyncio
import base64
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
import json
import logging
from typing import Any

import aiohttp

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

_LOGGER = logging.getLogger(__name__)

STORAGE_VERSION = 1
# Renew a little before the hour is up, so a request never goes out with a bearer about to lapse.
RENEW_MARGIN = timedelta(minutes=5)
TIMEOUT = aiohttp.ClientTimeout(total=20)


class FamilyFiError(Exception):
    """FamilyFi refused a request or could not be reached."""

    def __init__(self, message: str, *, status: int | None = None, code: str | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.code = code


class FamilyFiConnectionError(FamilyFiError):
    """FamilyFi could not be reached."""


class FamilyFiAuthError(FamilyFiError):
    """The sign-in has ended: a new pairing code is needed."""


@dataclass(frozen=True)
class PairingCode:
    """What a Connect an agent code carries."""

    url: str
    invite_id: str
    token: str
    fingerprint: str | None
    client_type: str | None


def decode_pairing_code(code: str) -> PairingCode:
    """Decode a pairing code (base64url JSON with `url` and `code`, `<inviteId>.<token>`)."""
    text = code.strip()
    try:
        payload = json.loads(base64.urlsafe_b64decode(text + "=" * (-len(text) % 4)))
        url = str(payload["url"]).rstrip("/")
        invite_id, _, token = str(payload["code"]).partition(".")
    except (ValueError, KeyError, TypeError) as err:
        raise ValueError("invalid_code") from err
    if not url.startswith(("http://", "https://")) or not invite_id or not token:
        raise ValueError("invalid_code")
    return PairingCode(url, invite_id, token, payload.get("fingerprint"), payload.get("clientType"))


async def _json(response: aiohttp.ClientResponse) -> Any:
    try:
        return await response.json(content_type=None)
    except (aiohttp.ContentTypeError, ValueError):
        return None


def _error(status: int, body: Any) -> FamilyFiError:
    error = body.get("error") if isinstance(body, dict) else None
    code = error.get("code") if isinstance(error, dict) else None
    message = error.get("message") if isinstance(error, dict) else None
    text = message or f"FamilyFi answered HTTP {status}"
    if status == 401 or code in {"invalid_refresh", "refresh_reused", "unauthenticated"}:
        return FamilyFiAuthError(text, status=status, code=code)
    return FamilyFiError(text, status=status, code=code)


async def _request(session: aiohttp.ClientSession, method: str, url: str, *, token: str | None = None, body: Any = None) -> Any:
    headers = {"accept": "application/json"}
    if token:
        headers["authorization"] = f"Bearer {token}"
    try:
        async with session.request(method, url, json=body, headers=headers, timeout=TIMEOUT) as response:
            data = await _json(response)
            if response.status >= 400:
                raise _error(response.status, data)
            return data
    except (aiohttp.ClientError, TimeoutError) as err:
        raise FamilyFiConnectionError(f"FamilyFi could not be reached: {err}") from err


async def fetch_identity(session: aiohttp.ClientSession, url: str) -> dict[str, Any]:
    """The household's public identity (no session): its `instanceId` and `keyFingerprint`."""
    return await _request(session, "GET", f"{url}/api/v1/connection/identity")


async def claim(session: aiohttp.ClientSession, url: str, code: PairingCode, device_name: str) -> dict[str, Any]:
    """Spend a pairing code: the answer holds the bearer, the refresh token and the device."""
    return await _request(
        session,
        "POST",
        f"{url}/api/v1/paired/invites/{code.invite_id}/claim",
        body={"token": code.token, "deviceName": device_name},
    )


def _expires(session_info: dict[str, Any] | None) -> str:
    at = (session_info or {}).get("expiresAt")
    return at or (datetime.now(UTC) + timedelta(hours=1)).isoformat()


def wire_time(at: datetime) -> str:
    """A time as FamilyFi writes one: UTC, milliseconds, ending in Z."""
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.") + f"{at.microsecond // 1000:03d}Z"


class FamilyFiClient:
    """Signed-in calls to one household, its tokens kept in a Store of their own (by the household's
    `instanceId`, so a claim made while setting up is saved before the config entry exists)."""

    def __init__(self, hass: HomeAssistant, session: aiohttp.ClientSession, instance_id: str, url: str) -> None:
        self.url = url.rstrip("/")
        self._session = session
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, f"familyfi.{instance_id}", private=True, atomic_writes=True)
        self._tokens: dict[str, Any] | None = None
        self._lock = asyncio.Lock()

    async def async_save_claim(self, answer: dict[str, Any]) -> None:
        """Keep a claim's or a renewal's token pair."""
        self._tokens = {
            "token": answer["token"],
            "refresh_token": answer["refreshToken"],
            "expires_at": _expires(answer.get("session")),
        }
        await self._store.async_save(self._tokens)

    async def async_remove(self) -> None:
        """Forget the tokens, when the entry is removed."""
        await self._store.async_remove()

    async def _tokens_now(self) -> dict[str, Any]:
        if self._tokens is None:
            self._tokens = await self._store.async_load()
        if not self._tokens:
            raise FamilyFiAuthError("No FamilyFi sign-in is saved.")
        return self._tokens

    async def _bearer(self, *, refused: str | None = None) -> str:
        """The bearer to send; `refused` is one FamilyFi just answered 401 to, renewed unless another call already did."""
        async with self._lock:
            tokens = await self._tokens_now()
            expires = datetime.fromisoformat(tokens["expires_at"].replace("Z", "+00:00"))
            if tokens["token"] != refused and expires - RENEW_MARGIN > datetime.now(UTC):
                return tokens["token"]
            answer = await _request(
                self._session,
                "POST",
                f"{self.url}/api/v1/auth/refresh",
                body={"refreshToken": tokens["refresh_token"]},
            )
            # Saved before the new bearer is used: the refresh token just spent stays good only
            # until then, so a restart in between still renews.
            await self.async_save_claim(answer)
            return answer["token"]

    async def request(self, method: str, path: str, body: Any = None) -> Any:
        """A signed-in call, renewing once if FamilyFi says the bearer has lapsed."""
        token = await self._bearer()
        try:
            return await _request(self._session, method, f"{self.url}{path}", token=token, body=body)
        except FamilyFiAuthError as err:
            if err.status != 401:
                raise
        return await _request(self._session, method, f"{self.url}{path}", token=await self._bearer(refused=token), body=body)

    async def health(self) -> dict[str, Any]:
        """Health with the update check; needs no session."""
        return await _request(self._session, "GET", f"{self.url}/api/v1/health")
