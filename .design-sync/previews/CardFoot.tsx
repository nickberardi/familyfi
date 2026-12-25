import { CardFoot } from "familyfi-design-system";
const box = { maxWidth: 420, background: "var(--ff-card)", border: "1px solid var(--ff-line)", borderRadius: 14 };
export const Actions = () => <div style={box}><CardFoot actions={[{ label: "Details", href: "#", navigates: true }, { label: "Block", onPress: () => {} }]} /></div>;
export const StrongAction = () => <div style={box}><CardFoot lines={["Blocked until 6:00 PM"]} actions={[{ label: "Details", href: "#", navigates: true }, { label: "Resume", strong: true, onPress: () => {} }]} /></div>;
export const LeadingAndDisabled = () => <div style={box}><CardFoot leading={{ label: "Show less", onPress: () => {} }} actions={[{ label: "Pause", disabled: true }]} /></div>;
