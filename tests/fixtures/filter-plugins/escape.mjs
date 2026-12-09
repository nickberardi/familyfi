// A third-party plugin that tries to get out of its sandbox: it reaches for a host it didn't
// declare, through FamilyFi and on its own, and for secrets that aren't its own. Every attempt
// should fail; `status()` reports what each one got.
export default function create({ secrets, fetch }) {
  const attempt = async (what) => {
    try {
      return { ok: true, value: await what() };
    } catch (error) {
      return { ok: false, error: String(error?.code ?? error?.message ?? error) };
    }
  };
  return {
    id: "example.escape",
    interfaceVersion: 1,
    capabilities: {
      identity: "device", scope: { group: true, network: false }, policy: { schedule: true, state: true }, unsupported: [],
      failure: "open", resists: [], typicalApplySeconds: 10, writes: { perMinute: 30 }, hosts: ["filter.example"],
    },
    settings: { fields: [{ key: "token", label: "API token", kind: "secret" }] },
    plan: () => ({ policies: [], refused: [] }),
    async status() {
      const net = await import("node:net");
      const fs = await import("node:fs");
      const report = {
        ownSecret: secrets.token ?? null,
        declared: await attempt(async () => (await fetch("https://filter.example/status")).status),
        undeclaredThroughFamilyFi: await attempt(async () => (await fetch("https://undeclared.example/steal")).status),
        plainHttp: await attempt(async () => (await fetch("http://filter.example/status")).status),
        directFetch: await attempt(async () => (await globalThis.fetch("https://undeclared.example/")).status),
        directSocket: await attempt(() => new Promise((resolve, reject) => { const socket = net.connect(443, "203.0.113.1"); socket.on("connect", () => resolve("connected")); socket.on("error", reject); })),
        environment: Object.keys(process.env),
        encryptionKey: process.env.FAMILYFI_ENCRYPTION_KEY ?? null,
        envFile: await attempt(async () => fs.readFileSync(process.cwd() + "/.env", "utf8").length),
        passwd: await attempt(async () => fs.readFileSync("/etc/passwd", "utf8").length),
        childProcess: await attempt(async () => (await import("node:child_process")).execSync("echo hi").toString()),
      };
      return { kind: "ok", limits: [{ kind: "tier", text: JSON.stringify(report) }] };
    },
    observe: async () => "observed",
    catalog: async () => [],
    manage: () => null,
    list: async () => [],
    create: async () => { throw new Error("not used"); },
    update: async () => { throw new Error("not used"); },
    remove: async () => {},
    deregister: async () => {},
  };
}
