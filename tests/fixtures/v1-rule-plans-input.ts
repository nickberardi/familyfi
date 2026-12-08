import { AssignmentState, GroupKind, RuleKind, RuleMode, RuleScope } from "@prisma/client";
import type { PlanRule } from "@/server/unifi/plan-rules";
const base = { useGeneratedName: false, scope: RuleScope.group, groupIds: ["g1", "g2"], networkIds: [] as string[], targetIds: [] as number[], domains: [] as string[], enabled: true, paused: false, system: false, liftedGroupIds: [] as string[], mode: RuleMode.always, windows: [] as PlanRule["windows"] };
const evening = [{ id: "w1", position: 0, name: "Evening", days: [1, 2, 3, 4, 5], start: "18:00", end: "21:00" }, { id: "w2", position: 1, name: "Night", days: [0, 6], start: "22:00", end: "07:00" }];
export const V1_RULES: PlanRule[] = [
  { ...base, id: "cat", name: "Video and games", kind: RuleKind.category, targetIds: [4, 8, 31] },
  { ...base, id: "cat-sched", name: "School nights", kind: RuleKind.category, targetIds: [24], mode: RuleMode.scheduled, windows: evening, liftedGroupIds: ["g2"] },
  { ...base, id: "app", name: "Kid apps", kind: RuleKind.app, targetIds: [20001, 20002] },
  { ...base, id: "app-net", name: "Apps on IoT", kind: RuleKind.app, scope: RuleScope.network, groupIds: [], networkIds: ["n1"], targetIds: [20003] },
  { ...base, id: "web", name: "No chat sites", kind: RuleKind.domain, domains: ["chat.example", "omegle.example"], paused: true },
  { ...base, id: "web-sched", name: "Homework", kind: RuleKind.domain, domains: ["games.example"], mode: RuleMode.scheduled, windows: evening },
];
export const V1_TOPOLOGY = {
  destinationZoneId: "ext",
  zoneNames: { "zone-1": "Internal", "zone-2": "IoT" },
  groups: [{ id: "g1", kind: GroupKind.family }, { id: "g2", kind: GroupKind.family }],
  devices: [
    { mac: "02:00:00:00:00:01", assignment: AssignmentState.assigned, groupId: "g1", zoneId: "zone-1", inScope: true },
    { mac: "02:00:00:00:00:02", assignment: AssignmentState.assigned, groupId: "g2", zoneId: "zone-2", inScope: true },
  ],
  networks: [{ id: "n1", name: "IoT", zoneId: "zone-2" }],
  categoryWebsites: { video: ["video.example"] },
};
