// A third-party plugin that hangs on observe() and crashes on list(), for core case C17.
export default function create() {
  return {
    id: "example.unreliable",
    interfaceVersion: 1,
    capabilities: {
      identity: "device", scope: { group: true, network: false }, policy: { schedule: true, state: true }, unsupported: [],
      failure: "open", resists: [], typicalApplySeconds: 10, writes: { perMinute: 30 }, hosts: [],
    },
    plan: () => ({ policies: [], refused: [] }),
    status: async () => ({ kind: "ok" }),
    observe: () => new Promise(() => {}),
    catalog: async () => [],
    manage: () => null,
    list: async () => { process.exit(70); },
    create: async () => { throw new Error("not used"); },
    update: async () => { throw new Error("not used"); },
    remove: async () => {},
    deregister: async () => {},
  };
}
