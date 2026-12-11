import { Card, CardFoot } from "familyfi-design-system";
export const Plain = () => (
  <div style={{ maxWidth: 420 }}>
    <Card>
      <div style={{ padding: 18 }}>
        <div style={{ fontSize: 17, fontWeight: 600 }}>Bedtime</div>
        <div style={{ fontSize: 14, color: "var(--ff-ink-2)", marginTop: 4 }}>All internet, every day, 10:00 PM to 7:00 AM</div>
      </div>
    </Card>
  </div>
);
export const WithFoot = () => (
  <div style={{ maxWidth: 420 }}>
    <Card>
      <div style={{ padding: 18 }}>
        <div style={{ fontSize: 17, fontWeight: 600 }}>Homework time</div>
        <div style={{ fontSize: 14, color: "var(--ff-ink-2)", marginTop: 4 }}>Video and social, weekdays, 4:00 to 6:00 PM</div>
      </div>
      <CardFoot actions={[{ label: "Details", href: "#", navigates: true }, { label: "Pause", onPress: () => {} }]} />
    </Card>
  </div>
);
