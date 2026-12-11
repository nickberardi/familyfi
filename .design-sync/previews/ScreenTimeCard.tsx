import { ScreenTimeCard, demo } from "familyfi-design-system";
const base = { group: demo.group, rules: demo.rules, onNew: () => {}, onOpenProfile: () => {}, onOpenAlwaysAllowed: () => {}, onRetry: () => {} };
const box = { maxWidth: 560 };
export const Profiles = () => <div style={box}><ScreenTimeCard {...base} screenTime={demo.screenTime} status="ready" device="on" /></div>;
export const NoProfilesYet = () => <div style={box}><ScreenTimeCard {...base} screenTime={{ profiles: [], alwaysAllowed: null }} status="ready" device="on" /></div>;
export const ScreenTimeOff = () => <div style={box}><ScreenTimeCard {...base} screenTime={demo.screenTime} status="ready" device="off" /></div>;
export const NoFamilyFiMe = () => <div style={box}><ScreenTimeCard {...base} screenTime={null} status="ready" device="none" /></div>;
export const LoadFailed = () => <div style={box}><ScreenTimeCard {...base} screenTime={null} status="failed" device="on" /></div>;
