/**
 * The NextDNS API as the NextDNS plugin reaches it (issue 607): one request at a time to
 * `api.nextdns.io`, with the household's API key. Tests and development use the simulator
 * (`simulator.ts`) in its place; nothing in the test suite reaches the real service.
 */

export const NEXTDNS_HOST = "api.nextdns.io";

export type NextDnsMethod = "GET" | "POST" | "PATCH" | "DELETE";

/** One NextDNS API call: the parsed JSON body, or null for an empty answer. */
export type NextDnsApi = { request(method: NextDnsMethod, path: string, body?: unknown): Promise<unknown> };

export class NextDnsHttpError extends Error {
  constructor(
    readonly status: number,
    readonly method: NextDnsMethod,
    readonly path: string,
  ) {
    super(`NextDNS answered ${status} to ${method} ${path}.`);
    this.name = "NextDnsHttpError";
  }
}

export class NextDnsNetworkError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "NextDnsNetworkError";
  }
}

/** The real service, through `fetch`. */
export function fetchNextDnsApi(apiKey: string, fetcher: typeof fetch = fetch): NextDnsApi {
  return {
    async request(method, path, body) {
      let response: Response;
      try {
        response = await fetcher(`https://${NEXTDNS_HOST}${path}`, {
          method,
          headers: { "X-Api-Key": apiKey, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch (error) {
        throw new NextDnsNetworkError("FamilyFi couldn't reach NextDNS.", { cause: error });
      }
      if (!response.ok) throw new NextDnsHttpError(response.status, method, path);
      const text = await response.text();
      return text ? (JSON.parse(text) as unknown) : null;
    },
  };
}
