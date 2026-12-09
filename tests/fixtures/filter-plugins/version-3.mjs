// A plugin built for an interface version FamilyFi doesn't run, for core case C16.
export default function create() {
  return { id: "example.future", interfaceVersion: 3, capabilities: { hosts: [] } };
}
