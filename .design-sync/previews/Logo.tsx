import { Logo, Shield, Wordmark } from "familyfi-design-system";
export const Stacked = () => <Logo variant="stacked" size="md" />;
export const Inline = () => <Logo variant="inline" size="md" tagline={false} />;
export const OnDeep = () => <div style={{ background: "#0b2545", padding: 24, borderRadius: 14, display: "inline-block" }}><Logo variant="stacked" size="md" onDeep /></div>;
export const Parts = () => <div style={{ display: "flex", gap: 16, alignItems: "center" }}><Shield size={40} /><Wordmark size={21} /></div>;
