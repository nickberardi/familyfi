import { useState } from "react";
import { ScreenTimeProfileForm, blankProfileDraft, demo, profileDraft } from "familyfi-design-system";
const rules = demo.rules.filter((rule) => rule.id !== "r-games");
function Form({ id }: { id?: string }) {
  const saved = demo.screenTime.profiles.find((profile) => profile.id === id) ?? null;
  const [draft, setDraft] = useState(saved ? profileDraft(saved) : blankProfileDraft());
  return (
    <div style={{ maxWidth: 760 }}>
      <ScreenTimeProfileForm draft={draft} saved={saved} childName="Sam" rules={rules} others={demo.screenTime.profiles.filter((profile) => profile.id !== id)} error="" edit={(next) => setDraft(next)} onDelete={saved ? () => {} : undefined} />
    </div>
  );
}
export const Existing = () => <Form id="p-bedtime" />;
export const New = () => <Form />;
