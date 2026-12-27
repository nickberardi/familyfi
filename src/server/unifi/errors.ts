import { say, type Message } from "@/i18n/message";
import { MessageError } from "../message-error";

export class UnifiHttpError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;
  readonly body: string;

  constructor(status: number, method: string, path: string, body: string) {
    super(`UniFi ${method} ${path} failed with HTTP ${status}${body ? `: ${body.slice(0, 500)}` : ""}`); // not shown: UniFi's own words, passed on as they are
    this.name = "UnifiHttpError";
    this.status = status;
    this.method = method;
    this.path = path;
    this.body = body;
  }
}

export class UnifiConfigError extends MessageError {
  constructor(text: Message | string) {
    super(text);
    this.name = "UnifiConfigError";
  }
}

/**
 * Saving a different console or site could not remove FamilyFi's policies from the one it is
 * leaving. Nothing was saved; the operator may save again choosing to forget that one.
 */
export class PreviousTargetError extends UnifiConfigError {
  constructor() {
    super(say("errors.unifiPreviousUnreachable"));
    this.name = "PreviousTargetError";
  }
}

/** A request that got no answer at all: the address refused it, couldn't be reached, or its certificate wasn't trusted. */
export class UnifiNetworkError extends Error {
  constructor(message: string, options: { cause: unknown }) {
    super(message, options);
    this.name = "UnifiNetworkError";
  }
}

export class UnifiTimeoutError extends Error {
  constructor(method: string, path: string) {
    super(`UniFi ${method} ${path} timed out`); // not shown: a technical error, not FamilyFi's sentence; Sync explains it, Checkup and gateway.devicesError pass it on raw
    this.name = "UnifiTimeoutError";
  }
}

/** A write to a UniFi policy FamilyFi has no record of creating on this console and site. */
export class PolicyOwnershipError extends MessageError {
  readonly policyId: string;

  constructor(action: "update" | "delete", policyId: string) {
    super(say(action === "update" ? "errors.policyNotOursUpdate" : "errors.policyNotOursDelete", { policy: policyId }));
    this.name = "PolicyOwnershipError";
    this.policyId = policyId;
  }
}
