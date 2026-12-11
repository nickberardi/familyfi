import { useState } from "react";
import { Segmented } from "familyfi-design-system";
const modes = [{ value: "block", label: "Block chosen apps" }, { value: "allowOnly", label: "Allow only chosen apps" }];
export const TwoChoices = () => {
  const [value, set] = useState("block");
  return <Segmented name="mode" value={value} segments={modes} onChange={set} />;
};
export const Sizes = () => (
  <div style={{ display: "grid", gap: 12, justifyItems: "start" }}>
    <Segmented name="a" size="sm" value="always" segments={[{ value: "always", label: "Always" }, { value: "scheduled", label: "At set times" }]} onChange={() => {}} />
    <Segmented name="b" size="md" value="scheduled" segments={[{ value: "always", label: "Always" }, { value: "scheduled", label: "At set times" }]} onChange={() => {}} />
    <Segmented name="c" size="lg" value="always" segments={[{ value: "always", label: "Always" }, { value: "scheduled", label: "At set times" }, { value: "off", label: "Off", disabled: true }]} onChange={() => {}} />
  </div>
);
