import { Mark } from "familyfi-design-system";
const row = { display: "flex", gap: 14, alignItems: "center" };
export const Kinds = () => (
  <div style={row}>
    <Mark kind="person" label="S" density="comfortable" />
    <Mark kind="group" label="TV" density="comfortable" />
    <Mark kind="filter" label="V" density="comfortable" />
    <Mark kind="network" label="G" density="comfortable" />
  </div>
);
export const Densities = () => (
  <div style={row}>
    <Mark kind="person" label="S" density="comfortable" />
    <Mark kind="person" label="S" density="compact" />
    <Mark kind="person" label="S" density="dense" />
    <Mark kind="filter" label="V" density="filter" />
  </div>
);
