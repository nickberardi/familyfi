/** Which text the web app's page carries. */
import type { Area } from "./words";

/**
 * The areas the web's pages and components read; the page is sent these and no others.
 * `tests/unit/web-areas.test.ts` fails when web code reads an entry from another area.
 */
export const WEB_AREAS = ["alerts", "child", "connect", "countries", "devices", "groups", "lengths", "rules", "settings", "setup", "shell", "time", "waits"] as const satisfies readonly Area[];
