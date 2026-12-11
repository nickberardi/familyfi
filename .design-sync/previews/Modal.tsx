import { Button, DialogFooter, DialogHeader, Modal } from "familyfi-design-system";
export const Confirm = () => (
  <Modal size="confirm" label="Delete profile" onClose={() => {}}>
    <div style={{ padding: 20, display: "grid", gap: 12 }}>
      <div style={{ fontSize: 17, fontWeight: 600 }}>Delete the Bedtime profile?</div>
      <div style={{ fontSize: 14, color: "var(--ff-ink-2)" }}>Its apps stop being blocked on Sam's devices. The Bedtime rule keeps blocking the internet at home.</div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <Button label="Cancel" kind="cancel" size="md" onPress={() => {}} />
        <Button label="Delete profile" kind="destructive" size="md" onPress={() => {}} />
      </div>
    </div>
  </Modal>
);
