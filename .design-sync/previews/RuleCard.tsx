import { RuleCard, demo } from "familyfi-design-system";
const groups = [{ id: demo.group.id, name: demo.group.name }];
const card = (id: string, overrides = {}) => (
  <div style={{ maxWidth: 460 }}>
    <RuleCard rule={{ ...demo.rules.find((rule) => rule.id === id)!, ...overrides }} groups={groups} networks={[]} catalogNames={demo.catalogNames} timezone={demo.timezone} now={demo.now} onToggle={() => {}} onAction={() => {}} />
  </div>
);
export const BlockingNow = () => card("r-homework");
export const InternetRule = () => card("r-night");
export const TurnedOff = () => card("r-video", { enabled: false });
