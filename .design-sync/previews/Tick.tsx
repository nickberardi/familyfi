import { Tick } from "familyfi-design-system";
const row = { display: "flex", gap: 10, alignItems: "center", fontSize: 14 };
export const States = () => (
  <div style={{ display: "grid", gap: 10 }}>
    <div style={row}><Tick on /> Homework time</div>
    <div style={row}><Tick on={false} /> Streaming TV</div>
    <div style={row}><Tick on={false} mixed /> Every rule</div>
  </div>
);
