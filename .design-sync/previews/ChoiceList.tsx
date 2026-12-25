import { useState } from "react";
import { ChoiceList } from "familyfi-design-system";
const lengths = [{ value: "15", label: "15 minutes" }, { value: "30", label: "30 minutes" }, { value: "60", label: "1 hour" }, { value: "day", label: "Until tomorrow", disabled: true }];
export const PauseLength = () => {
  const [value, set] = useState("30");
  return <div style={{ maxWidth: 360 }}><ChoiceList name="length" value={value} segments={lengths} onChange={set} /></div>;
};
export const Disabled = () => <div style={{ maxWidth: 360 }}><ChoiceList name="length-off" value="15" segments={lengths} onChange={() => {}} disabled /></div>;
