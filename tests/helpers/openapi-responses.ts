/**
 * Checks a route handler's response against `openapi/familyfi.v1.yaml`: the status must
 * be documented for that path and method, a JSON body must match its schema, and a
 * handler's language headers must be documented exactly where they are sent. The
 * integration config's `openapi-responses` plugin wraps every handler in `src/app/api`
 * with `checkedHandler`, so every response any integration test receives is checked —
 * familyfi-mobile generates its API types from this document, and a drifted field breaks it
 * silently.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import YAML from "yaml";

type Operation = { responses?: Record<string, ResponseDoc> };
type ResponseDoc = { $ref?: string; headers?: Record<string, unknown>; content?: Record<string, { schema?: unknown }> };

const SPEC_ID = "familyfi-openapi";
const spec = YAML.parse(readFileSync(path.resolve(__dirname, "../../openapi/familyfi.v1.yaml"), "utf8")) as {
  paths: Record<string, Record<string, Operation>>;
};

// OpenAPI 3.1 schemas are JSON Schema 2020-12. Not strict: the document also carries
// OpenAPI's own keywords (`example`, `discriminator`), which are not validation rules.
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(spec, SPEC_ID);

/** A JSON Pointer segment, as `$ref` spells `/` and `~` inside a key. */
const pointer = (key: string) => key.replace(/~/g, "~0").replace(/\//g, "~1");

function lookup(ref: string): ResponseDoc {
  return ref
    .replace(/^#\//, "")
    .split("/")
    .reduce<unknown>((node, key) => (node as Record<string, unknown>)[key.replace(/~1/g, "/").replace(/~0/g, "~")], spec) as ResponseDoc;
}

export async function assertDocumentedResponse(method: string, pathTemplate: string, response: Response): Promise<void> {
  const where = `${method} ${pathTemplate} → ${response.status}`;
  const operation = spec.paths[pathTemplate]?.[method.toLowerCase()];
  if (!operation) throw new Error(`${method} ${pathTemplate} is not in the OpenAPI document.`);
  const key = String(response.status) in (operation.responses ?? {}) ? String(response.status) : "default";
  const documented = operation.responses?.[key];
  if (!documented) throw new Error(`${where}: this status is not documented in the OpenAPI document.`);

  const resolved = documented.$ref ? lookup(documented.$ref) : documented;
  if (!resolved.content?.["application/json"]?.schema) return;
  const schemaRef = documented.$ref
    ? `${SPEC_ID}${documented.$ref}/content/${pointer("application/json")}/schema`
    : `${SPEC_ID}#/paths/${pointer(pathTemplate)}/${method.toLowerCase()}/responses/${key}/content/${pointer("application/json")}/schema`;

  const text = await response.clone().text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`${where}: documented as JSON, but the body is not JSON: ${text.slice(0, 200)}`);
  }
  const validate = ajv.getSchema(schemaRef) ?? ajv.compile({ $ref: schemaRef });
  if (!validate(body)) {
    throw new Error(
      `${where} does not match the OpenAPI document: ${ajv.errorsText(validate.errors, { separator: "; " })}\n` +
        `body: ${JSON.stringify(body).slice(0, 500)}`,
    );
  }
}

/** What is wrong with an answer's language headers, given the headers the contract lists for it. Each is compared on its own. */
export function languageHeaderProblems(documented: Record<string, unknown>, response: Response): string[] {
  const headers = [
    ["Content-Language", "Content-Language" in documented, response.headers.has("content-language")],
    ["Vary: Accept-Language", "Vary" in documented, /\bAccept-Language\b/i.test(response.headers.get("vary") ?? "")],
  ] as const;
  return headers.filter(([, listed, sent]) => listed !== sent).map(([name, listed]) => `${name} is ${listed ? "documented but not sent" : "sent but not documented"}`);
}

/** Content-Language, and Accept-Language in Vary: documented where the handler sends them, and only there. */
export function assertLanguageHeaders(method: string, pathTemplate: string, response: Response, request?: Request): void {
  const documented = spec.paths[pathTemplate]?.[method.toLowerCase()]?.responses?.[String(response.status)];
  const headers = (documented?.$ref ? lookup(documented.$ref) : documented)?.headers ?? {};
  // Health's 200 sends them only with `gateway=true`, and its description says so.
  const plainHealth = pathTemplate === "/api/v1/health" && response.status === 200 && (!request || new URL(request.url).searchParams.get("gateway") !== "true");
  const problems = languageHeaderProblems(plainHealth ? {} : headers, response);
  if (problems.length) throw new Error(`${method} ${pathTemplate} → ${response.status}: ${problems.join("; ")}.`);
}

/** A route handler that checks each response it returns before handing it back. */
export function checkedHandler<Args extends unknown[]>(
  method: string,
  pathTemplate: string,
  handler: (...args: Args) => Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args) => {
    const response = await handler(...args);
    await assertDocumentedResponse(method, pathTemplate, response);
    assertLanguageHeaders(method, pathTemplate, response, args[0] instanceof Request ? args[0] : undefined);
    return response;
  };
}
