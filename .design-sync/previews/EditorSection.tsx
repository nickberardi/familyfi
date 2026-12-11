import { EditorSection, TextField } from "familyfi-design-system";
export const Section = () => (
  <div style={{ maxWidth: 760 }}>
    <EditorSection title="Name" note="What you and Sam will see for this profile.">
      <TextField label="Name" value="Homework" onChange={() => {}} />
    </EditorSection>
  </div>
);
export const WithBadge = () => (
  <div style={{ maxWidth: 760 }}>
    <EditorSection title="Apps and websites" note="Chosen in FamilyFi on an iPhone or iPad." badge="Experimental">
      <div style={{ fontSize: 14 }}>6 apps, 2 categories and 1 website</div>
    </EditorSection>
  </div>
);
