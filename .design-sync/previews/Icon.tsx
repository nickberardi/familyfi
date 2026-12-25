import { Icon } from "familyfi-design-system";
const names = ["users-three", "shield-check", "clock", "wifi-high", "gear", "plus", "caret-right", "warning"] as const;
export const Glyphs = () => (
  <div style={{ display: "flex", gap: 18, alignItems: "center" }}>
    {names.map((name) => <Icon key={name} name={name as never} size={22} />)}
  </div>
);
export const SizeAndColour = () => (
  <div style={{ display: "flex", gap: 18, alignItems: "center" }}>
    <Icon name={"shield-check" as never} size={16} />
    <Icon name={"shield-check" as never} size={22} color="var(--ff-accent)" />
    <Icon name={"shield-check" as never} size={32} color="var(--ff-danger)" />
  </div>
);
