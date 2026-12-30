/** What every step of a sync pass shares. */
import type { Household } from "@prisma/client";
import type { Message } from "@/i18n/message";
import { messageText } from "@/i18n/message";
import { ENGLISH } from "@/i18n/english";
import { errorText } from "../message-error";
import type { UnifiClient } from "../unifi/client";

export type Pass = {
  household: Household;
  client: UnifiClient;
  /** The console and site the pass writes to. */
  identity: string;
  siteId: string;
  revision: number;
  /** Through UniFi's cloud rather than the gateway's address: a failure to reach it is worded for that. */
  cloud: boolean;
  now: Date;
  /** Throws once the lock has lapsed: asked before each write. */
  stillHeld: () => void;
  failures: Failures;
};

/** What went wrong in a pass that carried on. */
export class Failures {
  count = 0;
  /** Each failure as it was raised; the run reports the first in plain words. */
  readonly errors: (Message | string)[] = [];
  first: unknown;

  /** A write that failed, with the error it threw. */
  note(error: unknown) {
    if (this.errors.length === 0) this.first = error;
    this.errors.push(errorText(error));
  }

  /** Kept on the failed policy for diagnosis, in English: no one is shown it. */
  last(): string {
    return messageText(this.errors.at(-1)!, ENGLISH);
  }
}
