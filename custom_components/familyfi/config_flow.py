"""Set FamilyFi up from Home Assistant: paste a code from Connect an agent, or confirm the app."""

from __future__ import annotations

from collections.abc import Mapping
import logging
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import SOURCE_REAUTH, ConfigFlow, ConfigFlowResult
from homeassistant.const import CONF_URL
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.service_info.hassio import HassioServiceInfo

from .api import (
    FamilyFiClient,
    FamilyFiConnectionError,
    FamilyFiError,
    PairingCode,
    claim,
    decode_pairing_code,
    fetch_identity,
)
from .const import CONF_DEVICE_ID, CONF_FROM_APP, CONF_INSTANCE_ID, CONF_PAIRING_CODE, DOMAIN, FULL_SCOPE

_LOGGER = logging.getLogger(__name__)

DEVICE_NAME = "Home Assistant"
CODE_SCHEMA = vol.Schema({vol.Required(CONF_PAIRING_CODE): str})


class FamilyFiConfigFlow(ConfigFlow, domain=DOMAIN):
    """Pairs Home Assistant with FamilyFi as an agent with full access."""

    VERSION = 1

    def __init__(self) -> None:
        self._url: str | None = None
        self._from_app = False
        self._name = "FamilyFi"
        self._app_slug: str | None = None
        self._app_code: str | None = None

    async def _pair(self, code_text: str, *, url: str | None) -> tuple[dict[str, Any], dict[str, str]]:
        """Claim a pairing code. `url` is where FamilyFi was found, which wins over the code's own address."""
        errors: dict[str, str] = {}
        try:
            code: PairingCode = decode_pairing_code(code_text)
        except ValueError:
            return {}, {CONF_PAIRING_CODE: "invalid_code"}
        if code.client_type not in (None, "agent"):
            return {}, {CONF_PAIRING_CODE: "not_agent_code"}
        target = (url or code.url).rstrip("/")
        session = async_get_clientsession(self.hass)
        try:
            identity = await fetch_identity(session, target)
            # A code made by another household's FamilyFi must not be spent here.
            if code.fingerprint and identity.get("keyFingerprint") != code.fingerprint:
                return {}, {CONF_PAIRING_CODE: "other_household"}
            await self.async_set_unique_id(identity["instanceId"])
            if self.source == SOURCE_REAUTH:
                self._abort_if_unique_id_mismatch(reason="other_household")
            else:
                self._abort_if_unique_id_configured(updates={CONF_URL: target})
            answer = await claim(session, target, code, DEVICE_NAME)
        except FamilyFiConnectionError:
            return {}, {"base": "cannot_connect"}
        except FamilyFiError as err:
            _LOGGER.debug("FamilyFi refused the pairing code: %s (%s)", err, err.code)
            errors["base"] = "code_refused" if err.code != "agent_remote" else "agent_remote"
            return {}, errors
        client = FamilyFiClient(self.hass, session, identity["instanceId"], target)
        await client.async_save_claim(answer)
        if answer["device"].get("scope") != FULL_SCOPE:
            # A read-only agent can't block, unblock or answer: let it go rather than keep a sign-in that does nothing.
            try:
                await client.request("DELETE", f"/api/v1/paired/devices/{answer['device']['id']}")
            except FamilyFiError:
                _LOGGER.debug("Could not disconnect the read-only pairing")
            await client.async_remove()
            return {}, {CONF_PAIRING_CODE: "needs_full_access"}
        self._name = identity.get("householdName") or "FamilyFi"
        return {
            CONF_URL: target,
            CONF_DEVICE_ID: answer["device"]["id"],
            CONF_INSTANCE_ID: identity["instanceId"],
            CONF_FROM_APP: self._from_app,
        }, {}

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Paste a code from Pair Device, Connect an agent, with Full access."""
        errors: dict[str, str] = {}
        if user_input is not None:
            data, errors = await self._pair(user_input[CONF_PAIRING_CODE], url=None)
            if not errors:
                return self.async_create_entry(title=self._name, data=data)
        return self.async_show_form(step_id="user", data_schema=CODE_SCHEMA, errors=errors)

    async def async_step_hassio(self, discovery_info: HassioServiceInfo) -> ConfigFlowResult:
        """The FamilyFi app announced itself: its address inside Home Assistant and a code to pair with."""
        config = discovery_info.config
        self._url = f"http://{config['host']}:{config['port']}"
        self._from_app = True
        self._app_slug = discovery_info.slug
        self._app_code = config.get("code")
        try:
            identity = await fetch_identity(async_get_clientsession(self.hass), self._url)
        except FamilyFiError:
            return self.async_abort(reason="cannot_connect")
        await self.async_set_unique_id(identity["instanceId"])
        # The app moved (a new address after a restart or update): follow it.
        self._abort_if_unique_id_configured(updates={CONF_URL: self._url, CONF_FROM_APP: True})
        self._name = identity.get("householdName") or "FamilyFi"
        self.context["title_placeholders"] = {"name": self._name}
        return await self.async_step_hassio_confirm()

    async def _app_code_now(self) -> str | None:
        """The code the app announces now: it renews its code until one is claimed, so read it when the person confirms."""
        from homeassistant.components.hassio import get_supervisor_client  # noqa: PLC0415 - only with a Supervisor

        try:
            for message in await get_supervisor_client(self.hass).discovery.list():
                if message.service == DOMAIN and self._app_slug in (None, message.addon) and message.config.get("code"):
                    return message.config["code"]
        except Exception:  # noqa: BLE001 - any Supervisor failure falls back to the code discovery carried
            _LOGGER.debug("Could not read the FamilyFi app's current announcement", exc_info=True)
        return self._app_code

    async def async_step_hassio_confirm(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Always ask before setting up what was found; one click pairs with the app's own code."""
        if user_input is not None:
            code = await self._app_code_now()
            if code:
                data, errors = await self._pair(code, url=self._url)
                if not errors:
                    return self.async_create_entry(title=self._name, data=data)
            # No code yet (no FamilyFi administrator), or it was refused: paste one instead.
            return await self.async_step_hassio_code()
        self._set_confirm_only()
        return self.async_show_form(step_id="hassio_confirm", description_placeholders={"name": self._name})

    async def async_step_hassio_code(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Pair the app with a code from its web UI, when it has none to offer yet."""
        errors: dict[str, str] = {}
        if user_input is not None:
            data, errors = await self._pair(user_input[CONF_PAIRING_CODE], url=self._url)
            if not errors:
                return self.async_create_entry(title=self._name, data=data)
        return self.async_show_form(
            step_id="hassio_code",
            data_schema=CODE_SCHEMA,
            errors=errors,
            description_placeholders={"name": self._name, "url": self._url or ""},
        )

    async def async_step_reauth(self, entry_data: Mapping[str, Any]) -> ConfigFlowResult:
        """The sign-in ended (disconnected, unused 90 days, or a backup restored an older one)."""
        if entry_data.get(CONF_FROM_APP):
            return await self.async_step_reauth_app()
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_app(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """The FamilyFi app announces a new code once Home Assistant's sign-in ends: one click takes it."""
        entry = self._get_reauth_entry()
        if user_input is not None:
            self._from_app = True
            code = await self._app_code_now()
            if code:
                data, errors = await self._pair(code, url=entry.data[CONF_URL])
                if not errors:
                    return self.async_update_reload_and_abort(entry, data_updates=data)
            # Not announced yet (the app announces within five minutes), or refused: paste one instead.
            return await self.async_step_reauth_confirm()
        self._set_confirm_only()
        return self.async_show_form(step_id="reauth_app", description_placeholders={"name": entry.title})

    async def async_step_reauth_confirm(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """A new code signs Home Assistant in again, keeping its entities."""
        entry = self._get_reauth_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            self._from_app = entry.data.get(CONF_FROM_APP, False)
            data, errors = await self._pair(user_input[CONF_PAIRING_CODE], url=entry.data[CONF_URL])
            if not errors:
                return self.async_update_reload_and_abort(entry, data_updates=data)
        return self.async_show_form(step_id="reauth_confirm", data_schema=CODE_SCHEMA, errors=errors)

    async def async_step_reconfigure(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """A new address for the same FamilyFi, without pairing again."""
        entry = self._get_reconfigure_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            url = user_input[CONF_URL].rstrip("/")
            try:
                identity = await fetch_identity(async_get_clientsession(self.hass), url)
            except FamilyFiError:
                errors["base"] = "cannot_connect"
            else:
                await self.async_set_unique_id(identity["instanceId"])
                self._abort_if_unique_id_mismatch(reason="other_household")
                return self.async_update_reload_and_abort(entry, data_updates={CONF_URL: url})
        return self.async_show_form(
            step_id="reconfigure",
            data_schema=vol.Schema({vol.Required(CONF_URL, default=entry.data[CONF_URL]): str}),
            errors=errors,
        )
