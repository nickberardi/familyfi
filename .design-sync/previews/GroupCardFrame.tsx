import { useState } from "react";
import { GroupCardFrame, demo, groupCardControls, internetWindowsForGroup } from "familyfi-design-system";
function Card({ group = demo.group, startOpen = false }: { group?: typeof demo.group; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const controls = groupCardControls(group, demo.rules, demo.timezone, demo.now, () => {});
  return (
    <div style={{ maxWidth: 420 }}>
      <GroupCardFrame group={group} rules={demo.rules} windows={internetWindowsForGroup(demo.rules, group.id, demo.now)} timezone={demo.timezone} now={demo.now} open={open} onToggle={() => setOpen(!open)} action={controls.action} ask={controls.ask} menu={controls.menu} />
    </div>
  );
}
export const RuleBlocking = () => <Card />;
export const Paused = () => <Card group={{ ...demo.group, suspension: { active: true, until: "2026-10-15T22:00:00Z", by: null } }} />;
export const Things = () => <Card group={{ ...demo.group, id: "g-tv", kind: "things", name: "TV", monogram: "TV", familyRole: null as never, internetRuleIds: [] }} />;
