import { DayTimeline, demo } from "familyfi-design-system";
const bands = [
  { kind: "window" as const, from: 960, to: 1080, label: "Homework time", source: "Homework time" },
  { kind: "category" as const, from: 1200, to: 1320, label: "Streaming TV", source: "Streaming TV", tone: 1 },
  { kind: "window" as const, from: 1320, to: 1440, label: "Bedtime", source: "Bedtime" },
  { kind: "window" as const, from: 0, to: 420, label: "Bedtime", source: "Bedtime" },
];
export const Today = () => <div style={{ maxWidth: 640 }}><DayTimeline bands={bands} timezone={demo.timezone} now={demo.now} label="Sam's day" legend={false} /></div>;
export const WithLegend = () => <div style={{ maxWidth: 640 }}><DayTimeline bands={bands} timezone={demo.timezone} now={demo.now} label="Sam's day" legend /></div>;
export const PausedAndLifted = () => (
  <div style={{ maxWidth: 640 }}>
    <DayTimeline
      bands={[{ kind: "pause" as const, from: 990, to: 1050, label: "Paused", source: "You" }, { kind: "window" as const, from: 960, to: 1080, label: "Homework time", source: "Homework time", dim: true }, { kind: "allowance" as const, from: 1230, to: 1260, label: "More time", source: "You" }]}
      timezone={demo.timezone}
      now={demo.now}
      label="Sam's day"
      legend
    />
  </div>
);
