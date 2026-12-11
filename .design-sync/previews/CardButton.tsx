import { CardButton, CardMenuButton, CardTextButton } from "familyfi-design-system";
const row = { display: "flex", gap: 12, alignItems: "center" };
export const BlockAndResume = () => (
  <div style={row}>
    <CardButton action={{ label: "Block", onPress: () => {} }} />
    <CardButton action={{ label: "Resume", strong: true, onPress: () => {} }} />
    <CardButton action={{ label: "Block", disabled: true, onPress: () => {} }} />
  </div>
);
export const TextButton = () => (
  <div style={row}>
    <CardTextButton action={{ label: "Pause", onPress: () => {} }} />
    <CardTextButton action={{ label: "Resume", strong: true, onPress: () => {} }} />
  </div>
);
