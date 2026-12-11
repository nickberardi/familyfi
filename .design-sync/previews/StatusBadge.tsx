import { StatusBadge } from "familyfi-design-system";
const row = { display: "flex", gap: 16, alignItems: "center" };
export const Badges = () => (
  <div style={row}>
    <StatusBadge badge="online" />
    <StatusBadge badge="blocked" />
    <StatusBadge badge="unblocked" />
    <StatusBadge badge="limited" />
  </div>
);
