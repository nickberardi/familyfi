import { say } from "@/i18n/message";
import { LOCAL_INTEGRATION_PATH } from "@/lib/unifi-host";
import { UnifiConfigError } from "./errors";

export function resolveIntegrationBase(input: { baseUrl?: string; consoleId?: string }): string {
  const baseUrl = input.baseUrl?.trim();
  const consoleId = input.consoleId?.trim();
  if (baseUrl && consoleId) {
    throw new UnifiConfigError(say("errors.unifiAddressOrConsole"));
  }
  if (consoleId) {
    if (!/^[A-Za-z0-9:_-]+$/.test(consoleId)) {
      throw new UnifiConfigError(say("errors.unifiConsoleIdCharacters"));
    }
    return `https://api.ui.com/v1/connector/consoles/${consoleId}${LOCAL_INTEGRATION_PATH}`;
  }
  if (!baseUrl) {
    throw new UnifiConfigError(say("errors.unifiAddressMissing"));
  }

  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new UnifiConfigError(say("errors.unifiAddressIncomplete"));
  }
  if (parsed.protocol !== "https:") {
    throw new UnifiConfigError(say("errors.unifiAddressNotHttps"));
  }
  const path = parsed.pathname.replace(/\/+$/, "") || "/";
  if (path !== LOCAL_INTEGRATION_PATH) {
    throw new UnifiConfigError(say("errors.unifiAddressPath", { path }));
  }
  return `${parsed.origin}${LOCAL_INTEGRATION_PATH}`;
}

export function localIntegrationUrlExample(consoleIp = "192.168.0.1"): string {
  return `https://${consoleIp}${LOCAL_INTEGRATION_PATH}`;
}
