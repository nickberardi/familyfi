#!/usr/bin/env node
/**
 * Upgrades a database built by an earlier release to the current migrations, the way every
 * household upgrades. For each start release it builds a scratch database from that
 * release's own migrations, fills every table with synthetic household data, applies
 * today's migrations, and fails if a migration errors, loses rows, or leaves the database
 * different from prisma/schema.prisma.
 *
 * The rows are generated from the release's schema as read from PostgreSQL, so nothing
 * here is written for any one version.
 *
 *   check-migration-upgrade.mjs              every supported release (the default)
 *   check-migration-upgrade.mjs --latest     the newest release only
 *   check-migration-upgrade.mjs --from v0.5.0  (or just `v0.5.0`) that release only
 *
 * Each release's filled database is also dumped and restored over a database already at this
 * checkout with scripts/runtime/restore-database.sh, the way docs/operations.md restores a backup,
 * and the restored database must then upgrade the same way.
 *
 * Releases whose prisma/migrations are identical build identical databases, so each
 * distinct set is upgraded once and the releases that share it are reported with it. Up to
 * CONCURRENT_UPGRADES sets upgrade at once, each in its own scratch databases, and the database at
 * this checkout that each dump is restored over is built once and copied.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { applyDatabaseUrl } from "../runtime/print-database-url.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * The oldest release a household may upgrade from: the first release built on the flattened
 * baseline (issue #153). Prerelease databases from the old history are not upgraded; they
 * start over. Until this release is tagged there is nothing to upgrade from. Raise this only
 * with a release note telling households on older versions which release to step through.
 */
export const OLDEST_SUPPORTED_RELEASE = "v0.22.3";

/** Every scratch database starts with this, and nothing without it is ever dropped. */
export const SCRATCH_PREFIX = "familyfi_upgrade_";
/** Rows per table: one bare (nulls and defaults), the rest with every column filled. */
const ROWS_PER_TABLE = 3;
/**
 * Migration histories upgraded at once, each in its own scratch databases. Each upgrade is mostly
 * waiting on the Prisma CLI and pg_dump, so a few side by side take the check from one long line
 * of them to a fraction of it.
 */
const CONCURRENT_UPGRADES = 3;
/** This checkout's migrations, applied once and copied for each restore (CREATE DATABASE … TEMPLATE). */
const HEAD_TEMPLATE = `${SCRATCH_PREFIX}head`;

/** A command's exit status and output, without holding up the upgrades running beside it. */
function runAsync(command, args, { input, env, cwd } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => resolve({ status: 1, stdout, stderr: `${stderr}${command}: ${error.message}` }));
    child.on("close", (status) => resolve({ status: status ?? 1, stdout, stderr }));
    child.stdin.on("error", () => undefined);
    child.stdin.end(input ?? "");
  });
}

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

/** `[major, minor, patch]` of a `vX.Y.Z` tag. */
export const version = (tag) => tag.slice(1).split(".").map(Number);
export const compareReleases = (a, b) => {
  const [x, y] = [version(a), version(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

/** Release tags and their commits from `git ls-remote --tags` output, oldest first. */
export function parseReleaseTags(lsRemote) {
  const commits = new Map();
  for (const line of lsRemote.split("\n")) {
    const [sha, ref] = line.split("\t");
    const tag = ref?.replace("refs/tags/", "").replace("^{}", "");
    // An annotated tag is listed twice; its peeled `^{}` line names the commit.
    if (tag && (ref.endsWith("^{}") || !commits.has(tag))) commits.set(tag, sha);
  }
  return [...commits]
    .filter(([tag]) => /^v\d+\.\d+\.\d+$/.test(tag))
    .map(([tag, sha]) => ({ tag, sha }))
    .sort((a, b) => compareReleases(a.tag, b.tag));
}

/**
 * The releases to upgrade from: every release from `oldest` on, leaving out the one at
 * this commit, since a release run tests the upgrade to its own tag.
 */
export function supportedReleases(releases, head, oldest = OLDEST_SUPPORTED_RELEASE) {
  return releases.filter(({ tag, sha }) => sha !== head && compareReleases(tag, oldest) >= 0).map(({ tag }) => tag);
}

/** `{ from }` names one release, `{ latest: true }` the newest, `{}` every supported one. */
export function parseArgs(argv) {
  const options = {};
  for (let n = 0; n < argv.length; n += 1) {
    const arg = argv[n];
    if (arg === "--latest") options.latest = true;
    else if (arg === "--from") options.from = argv[++n] ?? "";
    else if (arg.startsWith("--from=")) options.from = arg.slice("--from=".length);
    else if (!arg.startsWith("-") && !("from" in options)) options.from = arg;
    else throw new Error(`Unknown option ${arg}. Use --from <tag>, --latest, or nothing for every supported release.`);
  }
  if (options.from !== undefined && !/^v\d+\.\d+\.\d+$/.test(options.from)) {
    throw new Error(`--from takes a release tag like v0.5.0, not ${options.from || "nothing"}.`);
  }
  if (options.from && options.latest) throw new Error("Use --from or --latest, not both.");
  return options;
}

/** The scratch database for one start release: `v0.5.0` → `familyfi_upgrade_v0_5_0`. */
export function scratchDatabaseName(tag) {
  return `${SCRATCH_PREFIX}${tag.replace(/[^a-z0-9]/gi, "_").toLowerCase()}`;
}

/** Drops a scratch database, refusing any name this script did not make. */
async function dropScratch(server, name) {
  if (!name.startsWith(SCRATCH_PREFIX) || !/^[a-z0-9_]+$/.test(name)) {
    throw new Error(`Refusing to drop ${name}: only ${SCRATCH_PREFIX}* scratch databases are dropped.`);
  }
  await server.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
}

/** Runs the Prisma CLI against the scratch database with the given schema and migrations. */
function prisma(work, url, name, schema, migrations, args) {
  const config = path.join(work, `${name}.prisma.config.mjs`);
  writeFileSync(
    config,
    `export default ${JSON.stringify({ schema, migrations: { path: migrations }, datasource: { url } })};\n`,
  );
  return runAsync(path.join(root, "node_modules/.bin/prisma"), [...args, "--config", config], { cwd: root });
}

/**
 * Runs a PostgreSQL client tool against `url`. pg_dump and pg_restore must be the server's major
 * version, so under scripts/test.py (FAMILYFI_TEST_POSTGRES_CONTAINER) they run in the server's
 * own container, reaching it on its loopback; otherwise the machine's own are used.
 */
function postgresTool(command, url, args, { input, env = {} } = {}) {
  const container = process.env.FAMILYFI_TEST_POSTGRES_CONTAINER;
  if (container) {
    const inside = new URL(url);
    inside.hostname = "127.0.0.1";
    inside.port = "5432";
    const vars = Object.entries({ ...env, DATABASE_URL: inside.toString() }).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
    return runAsync("docker", ["exec", "--interactive", ...vars, container, command, ...args], { input });
  }
  return runAsync(command, args, { input, env: { ...process.env, ...env, DATABASE_URL: url } });
}

/** A file path the tools in postgresTool can write and read. */
const toolPath = (work, file) => (process.env.FAMILYFI_TEST_POSTGRES_CONTAINER ? `/tmp/${file}` : path.join(work, file));

async function tables(client) {
  const { rows } = await client.query(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`,
  );
  return rows.map((row) => row.name);
}

async function rowCounts(client) {
  const counts = {};
  for (const table of await tables(client)) {
    counts[table] = Number((await client.query(`SELECT count(*) FROM "${table}"`)).rows[0].count);
  }
  return counts;
}

/** A household-shaped string for a text column, recognised by name. */
function sampleText(table, column, row) {
  const name = column.name;
  const hex = (n) => n.toString(16).padStart(2, "0");
  // Locally administered MACs and documentation IPs, as repository-hygiene requires.
  if (/mac$/i.test(name)) return `02:00:00:00:${hex(table.length)}:${hex(row)}`;
  if (/^ip$/i.test(name)) return `192.0.2.${10 + row}`;
  if (/url$/i.test(name)) return `https://192.0.2.1/upgrade/${table}/${name}/${row}`;
  if (/hostname$/i.test(name)) return `upgrade-${row}.${table.toLowerCase()}.example`;
  if (name === "domain") return `upgrade-${row}.example.com`;
  // A paired device's and an invite's client type and scope hold one of a fixed list (their CHECK
  // constraints, from v2.0.0; before it they were enums).
  if (/^(PairedDevice|Pairing)$/.test(table) && name === "clientType") return ["app", "agent", "me"][row % 3];
  if (/^(PairedDevice|Pairing)$/.test(table) && name === "scope") return ["app:full", "agent:readOnly", "me:askOnly"][row % 3];
  if (/^schedule(Start|End)$|Time$/.test(name)) return ["21:00", "07:00", "19:30"][row % 3];
  if (name === "timezone") return ["America/New_York", "Europe/London", "Pacific/Kiritimati"][row % 3];
  if (/LastFour$/.test(name)) return `${1000 + row}`;
  if (/(Hash|Fingerprint|spkiSha256)$/.test(name)) return `${table}${name}${row}`.replace(/[^a-z0-9]/gi, "").toLowerCase().padEnd(64, "0");
  return `upgrade-${table}-${name}-${row}`;
}

/**
 * A value of the column's type for the given row, or null to leave the column to its
 * default. Row 0 is bare: nullable and defaulted columns are left alone, the shape a
 * household has before it touches a setting. Later rows fill every column, varying enum
 * labels, booleans and arrays, so a migration that reads existing data sees more than one
 * shape of it.
 */
async function sampleValue(client, table, column, reference, row) {
  if (reference !== undefined) return reference;
  if (column.identity) return null;
  if (row === 0 && (column.nullable || column.hasDefault)) return null;
  const element = column.dataType === "ARRAY" ? column.udt.slice(1) : column.udt;
  let value;
  if (column.dataType === "USER-DEFINED") {
    const { rows } = await client.query(
      `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 ORDER BY e.enumsortorder`,
      [column.udt],
    );
    return rows[row % rows.length].enumlabel;
  }
  if (/^(int|numeric|float)/.test(element)) value = row + 1;
  else if (element === "bool") value = row % 2 === 1;
  else if (/^(timestamp|date)/.test(element)) value = new Date(Date.UTC(2026, 8, 14 + row, 21));
  else if (/^json/.test(element)) return JSON.stringify({ upgrade: row, items: [row] });
  else if (element === "bytea") return Buffer.from([row, 1, 2, 3]);
  else value = sampleText(table, column, row);
  if (column.dataType !== "ARRAY") return value;
  if (row === 0) return [];
  // Integer arrays hold weekdays in this schema, so keep them in 0–6.
  return typeof value === "number" ? [1, 3, 5].slice(0, row + 1) : [value, `${value}-b`];
}

/**
 * Rows in every table, parents before children, so every foreign key has a target. A table
 * whose id has a default (the household singleton) gets one row, filled. A row that would
 * break a unique constraint, such as a second child of a one-to-one parent, is skipped.
 */
async function fillEveryTable(client) {
  const names = await tables(client);
  // Each key with all its columns, in order, and the parent columns they point at: a composite key
  // (`AppleScreenTimeProfileRule` to `RuleGroup` by rule and group) takes every column from one parent row.
  const { rows: keys } = await client.query(`
    SELECT child.relname AS child, parent.relname AS parent,
           ARRAY(SELECT attname FROM unnest(fk.conkey) WITH ORDINALITY AS k(num, pos)
                 JOIN pg_attribute ON attrelid = fk.conrelid AND attnum = k.num ORDER BY k.pos)::text[] AS columns,
           ARRAY(SELECT attname FROM unnest(fk.confkey) WITH ORDINALITY AS k(num, pos)
                 JOIN pg_attribute ON attrelid = fk.confrelid AND attnum = k.num ORDER BY k.pos)::text[] AS refs
    FROM pg_constraint fk
    JOIN pg_class child ON child.oid = fk.conrelid
    JOIN pg_class parent ON parent.oid = fk.confrelid
    WHERE fk.contype = 'f' AND fk.connamespace = current_schema()::regnamespace`);
  const inserted = new Map();
  const remaining = new Set(names);
  while (remaining.size) {
    const ready = [...remaining].filter((table) =>
      keys.every((key) => key.child !== table || key.parent === table || inserted.has(key.parent)),
    );
    if (!ready.length) throw new Error(`Foreign keys form a cycle among: ${[...remaining].join(", ")}`);
    for (const table of ready) {
      const { rows: columns } = await client.query(
        `SELECT column_name AS name, data_type AS "dataType", udt_name AS udt,
                is_nullable = 'YES' AS nullable, column_default IS NOT NULL AS "hasDefault",
                is_identity = 'YES' OR column_default LIKE 'nextval(%' AS identity
         FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1
         ORDER BY ordinal_position`,
        [table],
      );
      const singleton = columns.some((column) => column.name === "id" && column.hasDefault);
      const parents = keys.filter((key) => key.child === table && key.parent !== table);
      const ids = [];
      const filledRows = [];
      const selfKeys = keys.filter((key) => key.child === table && key.parent === table);
      for (let row = singleton ? 1 : 0; row < (singleton ? 2 : ROWS_PER_TABLE); row += 1) {
        // Each key's columns come from one parent row, the row-th, or the first whose values agree
        // with a column another key already set (a group both of a profile's keys name).
        const referenced = new Map();
        for (const key of parents) {
          const rows = inserted.get(key.parent);
          if (!rows.length) continue;
          const agrees = (candidate) =>
            key.columns.every((name, n) => !referenced.has(name) || referenced.get(name) === candidate[key.refs[n]]);
          const order = rows.map((_, n) => rows[(row + n) % rows.length]);
          const chosen = order.find(agrees) ?? order[0];
          key.columns.forEach((name, n) => referenced.set(name, chosen[key.refs[n]]));
        }
        const values = [];
        for (const column of columns) {
          if (singleton && column.name === "id") continue;
          // A reference to the same table (a Watch's parent phone) points at the row before,
          // or stays empty on the first.
          const self = selfKeys.some((key) => key.columns.includes(column.name));
          const value = self
            ? ids.length
              ? await sampleValue(client, table, column, ids[row % ids.length], row)
              : null
            : await sampleValue(client, table, column, referenced.get(column.name), row);
          if (value !== null) values.push([column.name, value]);
        }
        await client.query("SAVEPOINT fill_row");
        try {
          const { rows } = await client.query(
            `INSERT INTO "${table}" (${values.map(([name]) => `"${name}"`).join(", ")})
             VALUES (${values.map((_, n) => `$${n + 1}`).join(", ")}) RETURNING *`,
            values.map(([, value]) => value),
          );
          await client.query("RELEASE SAVEPOINT fill_row");
          // A table keyed by a composite (`DeviceEdgeToken`) has no `id`, and nothing references
          // it by one; its rows still count, so record the row whether or not it has an id.
          ids.push(rows[0].id);
          filledRows.push(rows[0]);
        } catch (error) {
          await client.query("ROLLBACK TO SAVEPOINT fill_row");
          if (error.code !== "23505" || !ids.length) throw new Error(`Filling ${table}: ${error.message}`);
        }
      }
      inserted.set(table, filledRows);
      remaining.delete(table);
    }
  }
  return [...inserted.values()].reduce((sum, rows) => sum + rows.length, 0);
}

/**
 * Creates a scratch database, empty or a copy of `template`, and returns its URL. PostgreSQL copies a
 * template for one CREATE DATABASE at a time, so the upgrades running side by side take turns here.
 */
let creating = Promise.resolve();
async function createScratch(server, base, name, template) {
  const turn = creating.then(async () => {
    await dropScratch(server, name);
    await server.query(`CREATE DATABASE ${name}${template ? ` TEMPLATE ${template}` : ""}`);
  });
  creating = turn.catch(() => undefined);
  await turn;
  const scratch = new URL(base);
  scratch.pathname = `/${name}`;
  return scratch.toString();
}

const step = (what, result) => {
  if (result.status !== 0) throw new Error(`${what} failed:\n${result.stdout}${result.stderr}`);
};

/**
 * Applies this checkout's migrations to the database at `url`, then fails if any table has fewer
 * rows than `before` or the database differs from prisma/schema.prisma.
 */
async function upgradeAndCheck(work, url, label, before) {
  const schema = path.join(root, "prisma/schema.prisma");
  const migrations = path.join(root, "prisma/migrations");
  step("Applying the current migrations", await prisma(work, url, `${label}-current`, schema, migrations, ["migrate", "deploy"]));

  const upgraded = new pg.Client({ connectionString: url });
  await upgraded.connect();
  const after = await rowCounts(upgraded);
  await upgraded.end();
  const lost = Object.entries(before)
    .filter(([table, count]) => table in after && after[table] < count)
    .map(([table, count]) => `${table} ${count} → ${after[table]}`);
  const total = (counts) => Object.values(counts).reduce((sum, count) => sum + count, 0);
  if (lost.length || total(after) < total(before)) {
    throw new Error(`Rows were lost: ${lost.join(", ") || `${total(before)} → ${total(after)} in all`}.`);
  }

  const drift = await prisma(work, url, `${label}-diff`, schema, migrations, [
    "migrate", "diff", "--from-config-datasource", "--to-schema", schema, "--exit-code",
  ]);
  if (drift.status !== 0) {
    throw new Error(`The upgraded database does not match prisma/schema.prisma:\n${drift.stdout}${drift.stderr}`);
  }
}

/**
 * Builds `release`'s database in its own scratch database, fills it, upgrades it to this
 * checkout, and checks the result. Then restores a dump of the filled database over a database
 * at this checkout and checks that it upgrades the same way. Throws on any failure.
 */
async function upgradeFrom(release, server, base, work) {
  const name = scratchDatabaseName(release);
  const restoredName = `${name}_restored`;

  const releaseDir = path.join(work, release, "prisma");
  mkdirSync(path.join(work, release));
  execFileSync("sh", ["-c", `git archive ${release} prisma | tar -x -C "${path.join(work, release)}"`], { cwd: root });

  try {
    const url = await createScratch(server, base, name);
    step(
      `Building the ${release} database`,
      await prisma(work, url, `${release}-release`, path.join(releaseDir, "schema.prisma"), path.join(releaseDir, "migrations"), ["migrate", "deploy"]),
    );

    const client = new pg.Client({ connectionString: url });
    await client.connect();
    let filled;
    let before;
    try {
      // The same guard as resetDatabase: never fill anything but this run's scratch database.
      const { rows } = await client.query("SELECT current_database() AS name");
      if (rows[0].name !== name) throw new Error(`Refusing to fill ${rows[0].name}; expected ${name}.`);
      await client.query("BEGIN");
      filled = await fillEveryTable(client);
      await client.query("COMMIT");
      before = await rowCounts(client);
    } finally {
      await client.end();
    }

    const dump = toolPath(work, `${name}.dump`);
    step(`Dumping the ${release} database`, await postgresTool("sh", url, ["-c", 'pg_dump --format=custom --no-owner --file "$0" "$DATABASE_URL"', dump]));

    await upgradeAndCheck(work, url, release, before);

    // A backup taken before an update, restored once the new release has already migrated: a copy
    // of the current database, built once for every release (HEAD_TEMPLATE).
    const restored = await createScratch(server, base, restoredName, HEAD_TEMPLATE);
    step(
      `Restoring the ${release} dump over it`,
      await postgresTool("sh", restored, ["-s", "--", dump], { input: readFileSync(path.join(root, "scripts/runtime/restore-database.sh"), "utf8") }),
    );
    try {
      await upgradeAndCheck(work, restored, `${release}-restored`, before);
    } catch (error) {
      throw new Error(`After restoring its dump over the current database: ${error instanceof Error ? error.message : error}`);
    }
    return { filled, tables: Object.keys(before).length };
  } finally {
    await dropScratch(server, name);
    await dropScratch(server, restoredName);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  applyDatabaseUrl();
  const base = new URL(process.env.DATABASE_URL);
  const admin = new URL(base);
  admin.pathname = "/postgres";

  let starts;
  if (options.from) {
    starts = [options.from];
  } else {
    const all = supportedReleases(parseReleaseTags(git("ls-remote", "--tags", "origin", "v*")), git("rev-parse", "HEAD"));
    if (!all.length) {
      console.log(`No release from ${OLDEST_SUPPORTED_RELEASE} on is tagged yet, so there is nothing to upgrade from.`);
      return;
    }
    starts = options.latest ? all.slice(-1) : all;
  }
  // Shallow only in a shallow clone: --depth on a full one would cut its history at each tag, which
  // other steps of the job and a local checkout (tests/integration/min-app.test.ts among them) read.
  const depth = git("rev-parse", "--is-shallow-repository") === "true" ? ["--depth=1"] : [];
  git("fetch", "--quiet", ...depth, "origin", "--no-tags", ...starts.map((tag) => `refs/tags/${tag}:refs/tags/${tag}`));

  // Releases with the same migrations build the same database: upgrade each set once.
  const byMigrations = new Map();
  for (const tag of starts) {
    const tree = git("rev-parse", `${tag}:prisma/migrations`);
    byMigrations.set(tree, [...(byMigrations.get(tree) ?? []), tag]);
  }
  const groups = [...byMigrations.values()];
  console.log(
    `Upgrading ${starts.length} release${starts.length === 1 ? "" : "s"} (${groups.length} distinct migration histories) to this checkout: ${starts.join(", ")}.`,
  );

  const work = mkdtempSync(path.join(tmpdir(), "familyfi-upgrade-"));
  const server = new pg.Client({ connectionString: admin.toString() });
  await server.connect();
  const started = Date.now();
  try {
    const head = await createScratch(server, base, HEAD_TEMPLATE);
    step("Building the current database", await prisma(work, head, "head", path.join(root, "prisma/schema.prisma"), path.join(root, "prisma/migrations"), ["migrate", "deploy"]));

    // Up to CONCURRENT_UPGRADES histories at once. Once one fails no further one starts; those already
    // running finish and clean up. Each result prints as soon as its upgrade ends, so the run is never
    // silent for long (scripts/test.py stops a check that prints nothing for 180 s).
    const results = new Array(groups.length);
    let next = 0;
    let failed = false;
    const upgrade = async ([release, ...same]) => {
      const at = Date.now();
      try {
        const result = await upgradeFrom(release, server, base, work);
        const seconds = ((Date.now() - at) / 1000).toFixed(1);
        console.log(`✓ ${release}: ${result.filled} rows in ${result.tables} tables upgraded, and restored over the current database, no rows lost, schema matches (${seconds}s).`);
        for (const tag of same) console.log(`✓ ${tag}: same migrations as ${release}.`);
        return {};
      } catch (error) {
        failed = true;
        return { error: `✗ Upgrading from ${release} failed. ${error instanceof Error ? error.message : error}` };
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENT_UPGRADES, groups.length) }, async () => {
        while (next < groups.length && !failed) {
          const index = next++;
          results[index] = await upgrade(groups[index]);
        }
      }),
    );
    const failure = results.find((result) => result?.error);
    if (failure) throw new Error(failure.error);
  } finally {
    await dropScratch(server, HEAD_TEMPLATE);
    await server.end();
    rmSync(work, { recursive: true, force: true });
  }
  console.log(`Every start release upgraded (${((Date.now() - started) / 1000).toFixed(1)}s).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
