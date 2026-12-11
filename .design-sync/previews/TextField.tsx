import { useState } from "react";
import { TextField } from "familyfi-design-system";
const box = { maxWidth: 360, display: "grid", gap: 14 };
export const Name = () => {
  const [value, set] = useState("Homework");
  return <div style={box}><TextField label="Name" value={value} onChange={set} maxLength={30} /></div>;
};
export const PlaceholderMonoAndDisabled = () => (
  <div style={box}>
    <TextField label="Website" value="" onChange={() => {}} placeholder="example.com" url />
    <TextField label="MAC address" value="3c:22:fb:91:0a:5e" onChange={() => {}} mono />
    <TextField label="Gateway" value="192.168.1.1" onChange={() => {}} disabled />
  </div>
);
