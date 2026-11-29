"""Constants for the FamilyFi integration."""

from __future__ import annotations

from datetime import timedelta
from typing import Final

DOMAIN: Final = "familyfi"
MANUFACTURER: Final = "FamilyFi"

CONF_DEVICE_ID: Final = "device_id"
CONF_INSTANCE_ID: Final = "instance_id"
CONF_PAIRING_CODE: Final = "pairing_code"
CONF_FROM_APP: Final = "from_app"

# FamilyFi has no push to Home Assistant: the integration reads every 30 seconds, and again right
# after each of its own writes. These reads touch FamilyFi's database only, never the gateway.
SCAN_INTERVAL: Final = timedelta(seconds=30)
# Whether FamilyFi's installer is set up changes rarely, and reading it may make FamilyFi ask
# GitHub again, so it is read at most this often.
INSTALLER_INTERVAL: Final = timedelta(minutes=30)

# The one scope Home Assistant needs: household controls, answering asks and installing updates.
FULL_SCOPE: Final = "agent:full"

# The API that draws each group's card (`?include=status`) and lets an agent answer asks.
MIN_API_VERSION: Final = "2.2.0"
