import { useState } from "react";
import { TogglePill } from "familyfi-design-system";
export const OnAndOff = () => {
  const [on, set] = useState(true);
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
      <TogglePill on={on} onToggle={() => set(!on)} label="Homework time" />
      <TogglePill on={false} onToggle={() => {}} label="Bedtime" />
      <TogglePill on onToggle={() => {}} label="Lock DNS" disabled />
    </div>
  );
};
