import type { Words } from "@/i18n/words";
import { ApiError, apiErrorOf, TransportError, waitForChange as pollChange, type ApiRequest } from "./api-client";
import { CSRF_COOKIE, CSRF_HEADER } from "./constants";

export { ApiError };

/** The language of the page, for what these calls say themselves. The root layout's `ApiWords` sets it before any other effect runs. */
let words: Words | null = null;

/** The words in use now, for code made before the page says its language, such as the household store. */
export function apiWords(): Words {
  if (!words) throw new Error("No language for the API calls yet: draw <ApiWords /> first, or call setApiWords(words)."); // not shown: for a developer
  return words;
}

export function setApiWords(next: Words): void {
  words = next;
}

function csrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(new RegExp(`(?:^|; )${CSRF_COOKIE}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : "";
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (method !== "GET" && method !== "HEAD") headers.set(CSRF_HEADER, csrfToken());
  if (init.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch (error) {
    // No response at all: the server is down or restarting, or the network is.
    throw new TransportError(error, apiWords());
  }
  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  if (!response.ok) throw apiErrorOf(json, response.status, apiWords());
  return json as T;
}

/** `api` as the shared store and writes call it: a JSON body, serialized here. */
export const request: ApiRequest = (path, init = {}) =>
  api(path, { method: init.method, body: init.body === undefined ? undefined : JSON.stringify(init.body) });

export function waitForChange(changeId: string, attempts = 40) {
  return pollChange(request, changeId, { attempts, words: apiWords() });
}
