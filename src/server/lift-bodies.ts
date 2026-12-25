import { z } from "zod";
import { bodyTooLarge, jsonError, readText } from "./http";
import { readJson } from "./guard";

/*
 * What the blocking verbs take (docs/api.md): block, unblock, resume and extend on a group or a
 * device, pause, resume, extend and enable on a rule, and the answer to a child's ask. Each body is
 * strict: a field a verb doesn't know is refused, never ignored.
 */

const Until = z.string().datetime();
const Minutes = z.number().int().positive();
const RuleId = z.string().min(1);

/** What resume and extend act on: the block, the unblock, or one rule's lift; exactly one of them. */
const Of = { of: z.enum(["block", "unblock"]).optional(), ruleId: RuleId.optional() };
const oneTarget = (body: { of?: unknown; ruleId?: unknown }) => (body.of === undefined) !== (body.ruleId === undefined);

export type LiftTarget = { of?: "block" | "unblock"; ruleId?: string };

export const EmptyBody = z.object({}).strict();
export const ExtendBody = z.object({ minutes: Minutes }).strict();
export const EnableBody = z.object({ enabled: z.boolean() }).strict();
/** With no `until`, or null, until someone ends it. */
export const OpenUntilBody = z.object({ until: Until.nullable().optional() }).strict();
/** A device's block always has an end. */
export const UntilBody = z.object({ until: Until }).strict();
export const UnblockBody = z.object({ ruleId: RuleId.optional(), until: Until.nullable().optional() }).strict();
export const DeviceUnblockBody = z.object({ ruleId: RuleId.optional(), until: Until.optional() }).strict();
export const ResumeTargetBody = z.object(Of).strict().refine(oneTarget);
export const ExtendTargetBody = z.object({ ...Of, minutes: Minutes }).strict().refine(oneTarget);
export const AnswerBody = z.discriminatedUnion("answer", [
  z.object({ answer: z.literal("yes"), until: Until.nullable().optional() }).strict(),
  z.object({ answer: z.literal("no") }).strict(),
]);

/** What each body takes, as its refusal says it. */
const TAKES = new Map<z.ZodType, string>([
  [EmptyBody, "This takes no fields."],
  [ExtendBody, "This takes minutes, a positive integer, and nothing else."],
  [EnableBody, "This takes enabled, true or false, and nothing else."],
  [OpenUntilBody, "This takes only until, a time or null."],
  [UntilBody, "This takes until, a time, and nothing else."],
  [UnblockBody, "This takes only ruleId, and until, a time or null."],
  [DeviceUnblockBody, "This takes only ruleId, and until, a time."],
  [ResumeTargetBody, "This takes either of (block or unblock) or ruleId, and nothing else."],
  [ExtendTargetBody, "This takes either of (block or unblock) or ruleId, with minutes, a positive integer, and nothing else."],
  [AnswerBody, "This takes answer, yes or no, and with yes an optional until, a time or null."],
]);

/** Reads a verb's body. Only a body whose every field is optional may be left out, which reads as `{}`. */
export async function readVerbBody<S extends z.ZodType>(request: Request, schema: S): Promise<{ ok: true; body: z.output<S> } | { ok: false; response: Response }> {
  const read = schema.safeParse({}).success ? await readOptionalJson(request) : await readJson(request);
  if (!read.ok) return read;
  const parsed = schema.safeParse(read.value);
  if (!parsed.success) return { ok: false, response: jsonError(400, "invalid_request", TAKES.get(schema)!) };
  return { ok: true, body: parsed.data };
}

/**
 * A body that may be left out: none, or only whitespace, reads as `{}`. One that is there but is not
 * JSON, such as a truncated pause with its time, is refused before anything is written.
 */
export async function readOptionalJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const text = await readText(request);
  if (text === null) return { ok: false, response: bodyTooLarge() };
  if (text.trim() === "") return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, response: jsonError(400, "invalid_json", "Request body must be JSON.") };
  }
}
