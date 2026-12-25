import { Button } from "familyfi-design-system";
const row = { display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" as const };
export const Roles = () => (
  <div style={row}>
    <Button label="Save" kind="primary" size="md" onPress={() => {}} />
    <Button label="Add a rule" kind="secondary" size="md" onPress={() => {}} />
    <Button label="Delete rule" kind="destructive" size="md" onPress={() => {}} />
    <Button label="Cancel" kind="cancel" size="md" onPress={() => {}} />
    <Button label="Not now" kind="quiet" size="md" onPress={() => {}} />
  </div>
);
export const PhoneSize = () => (
  <div style={row}>
    <Button label="Block until 6:00 PM" kind="primary" size="lg" onPress={() => {}} />
    <Button label="Cancel" kind="cancel" size="lg" onPress={() => {}} />
  </div>
);
export const BusyAndDisabled = () => (
  <div style={row}>
    <Button label="Saving" kind="primary" size="md" busy onPress={() => {}} />
    <Button label="Save" kind="primary" size="md" disabled onPress={() => {}} />
    <Button label="Add a rule" kind="secondary" size="md" disabled onPress={() => {}} />
  </div>
);
