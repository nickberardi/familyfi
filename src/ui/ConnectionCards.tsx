"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { hopLinks, type HopLink, type HopMark } from "@/lib/connection-hops";
import {
  connectionScreenCopy,
  type ConnectionAlert,
  type ConnectionReader,
  type SecurityRow,
  type StatusLine,
  type WayIn,
  type WayRow,
} from "@/lib/connection-ways";
import type { IconName } from "@/lib/icons";

import { Alert } from "./Alert";
import { Button } from "./Button";
import { Tag } from "./Tag";
import { PRESS_OPACITY, useUI } from "./UIContext";
import { useLargeText } from "./use-large-text";

/**
 * The Connection screen's cards, the same in the FamilyFi app and FamilyFi Me (words from
 * `connection-ways`): the top card with the house, the diagram and what is happening; every way in
 * the device holds; FamilyFi and the gateway; and the security details, folded. A device that
 * can't reach FamilyFi is never drawn as alarming: its link turns grey, and the title stays in ink.
 * On the phone only, so the web never draws them.
 */

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

const MARK_ICON: Record<HopMark, IconName> = { ok: "check", failed: "x", trying: "arrows-clockwise", off: "minus", unknown: "question" };

const WAY_ICON: Record<WayIn | "lookup", IconName> = {
  home: "house-line",
  quick: "cloud",
  cloudflareAutomatic: "cloud",
  cloudflareAdvanced: "lock-simple",
  myDomain: "globe-simple",
  tailscale: "plugs-connected",
  lookup: "magnifying-glass",
};

/** A phone's 44pt touch target for the small Check now, as AskStrip's Answer has. */
const TOUCH = { minHeight: 44 };

const TONE_TOKEN = { on: "on", danger: "danger", muted: "muted" } as const;

/** The device, FamilyFi and (in the FamilyFi app) the gateway, with a mark on each link. FamilyFi Me can't read the gateway, so it draws two. */
export function ReachDiagram({ links, device, gateway }: { links: ReturnType<typeof hopLinks>; device: string; gateway: boolean }) {
  const copy = connectionScreenCopy(useWords());
  const ui = useUI();
  const node = (label: string, icon: IconName, filled: boolean) => (
    <View style={styles.node}>
      <View style={[styles.nodeIcon, filled ? { backgroundColor: ui.color("ink") } : { borderWidth: 1.5, borderColor: ui.color("hairline") }]}>
        <ui.Icon name={icon} size={24} color={ui.color(filled ? "card" : "accent")} />
      </View>
      <Text style={[styles.nodeLabel, { fontFamily: ui.font, color: ui.color("ink") }]}>{label}</Text>
    </View>
  );
  const link = ({ tone, mark }: HopLink) => {
    const color = ui.color(TONE_TOKEN[tone]);
    const filled = mark === "ok" || mark === "failed";
    return (
      <View style={styles.link}>
        {mark === "ok" ? (
          <View style={[styles.line, { backgroundColor: color }]} />
        ) : (
          <View style={styles.dashes}>
            {DASHES.map((key) => (
              <View key={key} style={[styles.dash, { backgroundColor: color }]} />
            ))}
          </View>
        )}
        <View style={[styles.halo, { backgroundColor: ui.color("card") }]}>
          <View style={[styles.badge, filled ? { backgroundColor: color } : { borderWidth: 1.5, borderColor: color, backgroundColor: ui.color("card") }]}>
            <ui.Icon name={MARK_ICON[mark]} size={13} color={filled ? ui.color("card") : color} />
          </View>
        </View>
      </View>
    );
  };
  const spoken = gateway
    ? `${device}, ${links.phone.label}, ${copy.familyfi}, ${links.unifi.label}, ${copy.gateway}`
    : `${device}, ${links.phone.label}, ${copy.familyfi}`;
  return (
    <View style={styles.diagram} accessible accessibilityLabel={spoken} testID="reach-diagram">
      {node(device, "device-mobile", false)}
      {link(links.phone)}
      {node(copy.familyfi, "hard-drives", true)}
      {gateway ? link(links.unifi) : null}
      {gateway ? node(copy.gateway, "shield-check", false) : null}
    </View>
  );
}

/** A link that isn't working is drawn dashed, its segments spread across it. */
const DASHES = Array.from({ length: 7 }, (_, index) => index);

/**
 * The top card: the house's name with Check now (or nothing while it tries), the diagram, the title
 * and line from `connectionHeadline`, a note when there is one, and Try again now while nothing answers.
 */
export function ConnectionTopCard({
  house,
  reader,
  links,
  headline,
  alert,
  gatewayDown,
  trying,
  checking,
  onCheck,
  onRetry,
  footer,
  testID = "connection-top",
}: {
  house: string;
  reader: ConnectionReader;
  links: ReturnType<typeof hopLinks>;
  headline: { title: string; body: string };
  alert?: ConnectionAlert | null;
  /** FamilyFi answers but can't reach the gateway. */
  gatewayDown?: { title: string; body: string } | null;
  trying: boolean;
  checking: boolean;
  onCheck: () => void;
  onRetry: () => void;
  /** Below the rest: the tab notice's what-to-expect list and buttons. */
  footer?: ReactNode;
  testID?: string;
}) {
  const copy = connectionScreenCopy(useWords());
  const ui = useUI();
  // At large text the house's name keeps its row and Check now goes under it, as card buttons stack.
  const largeText = useLargeText();
  return (
    <View style={[styles.card, styles.pad, { backgroundColor: ui.color("card") }]} testID={testID}>
      <View style={[styles.houseRow, largeText && styles.houseStack]}>
        <Text style={[styles.house, largeText && styles.houseLarge, { fontFamily: ui.font, color: ui.color("muted") }]} numberOfLines={largeText ? undefined : 1}>
          {house}
        </Text>
        {trying || footer ? null : <Button label={checking ? copy.checking : copy.check} kind="secondary" size="md" busy={checking} onPress={onCheck} testID="connection-check" style={TOUCH} />}
      </View>
      <ReachDiagram links={links} device={reader.device} gateway={reader.app === "app"} />
      <View style={styles.headline}>
        <Text style={[styles.title, { fontFamily: ui.font, color: ui.color("ink") }]} role="heading" testID="connection-title">
          {headline.title}
        </Text>
        <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("ink-2") }]}>{headline.body}</Text>
      </View>
      {gatewayDown ? (
        <Alert tone="danger" title={gatewayDown.title}>
          {gatewayDown.body}
        </Alert>
      ) : null}
      {alert ? (
        <Alert tone={alert.tone} title={alert.title ?? undefined} action={alert.guide ? { label: alert.guide.label, href: alert.guide.url } : undefined} testID="connection-alert">
          {alert.body}
        </Alert>
      ) : null}
      {footer ?? (trying ? <Button label={copy.tryAgain} busy={checking} onPress={onRetry} testID="connection-retry" /> : null)}
    </View>
  );
}

const EXPECT_ICON = { shield: "shield-check", users: "users-three", house: "house-line" } as const satisfies Record<string, IconName>;

/** The tab notice's grey box: what keeps working, and what comes back, while the device tries. */
export function ExpectList({ lines }: { lines: { icon: keyof typeof EXPECT_ICON; text: string }[] }) {
  const ui = useUI();
  return (
    <View style={[styles.expect, { backgroundColor: ui.color("field") }]} testID="offline-expect">
      {lines.map((line) => (
        <View key={line.icon} style={styles.expectRow}>
          <ui.Icon name={EXPECT_ICON[line.icon]} size={17} color={ui.color("ink-2")} />
          <Text style={[styles.body, styles.grow, { fontFamily: ui.font, color: ui.color("ink-2") }]}>{line.text}</Text>
        </View>
      ))}
    </View>
  );
}

/** A card with a 14/600 title and a muted line over its rows, as the Watch page draws one. */
function TitledCard({ title, sub, children, testID }: { title: string; sub?: string | null; children: ReactNode; testID?: string }) {
  const ui = useUI();
  return (
    <View style={[styles.card, { backgroundColor: ui.color("card") }]} testID={testID}>
      <View style={[styles.head, { borderBottomColor: ui.color("hairline-card") }]}>
        <Text style={[styles.cardTitle, { fontFamily: ui.font, color: ui.color("ink") }]} role="heading">
          {title}
        </Text>
        {sub ? <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("ink-2") }]}>{sub}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function Separator({ inset = 0 }: { inset?: number }) {
  const ui = useUI();
  return <View style={[styles.separator, { marginLeft: inset, backgroundColor: ui.color("hairline") }]} />;
}

/** Every way in the device holds, then Finding home: each with its glyph, name, tag, line and address. */
export function WaysCard({ heading, rows }: { heading: { title: string; body: string }; rows: WayRow[] }) {
  const ui = useUI();
  return (
    <TitledCard title={heading.title} sub={heading.body} testID="connection-ways">
      {rows.map((row, index) => (
        <View key={row.id}>
          {index > 0 ? <Separator inset={18 + 32 + 12} /> : null}
          <View style={styles.row} testID={`connection-way-${row.id}`}>
            <View style={[styles.glyph, { backgroundColor: ui.color("field") }]}>
              <ui.Icon name={WAY_ICON[row.way]} size={17} color={ui.color("ink-2")} />
            </View>
            <View style={styles.grow}>
              <View style={styles.rowHead}>
                <Text style={[styles.rowTitle, styles.grow, { fontFamily: ui.font, color: ui.color("ink") }]}>{row.name}</Text>
                {row.tag ? <Tag tone={row.tag.tone}>{row.tag.label}</Tag> : null}
              </View>
              <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("ink-2") }]}>{row.body}</Text>
              {row.address ? (
                // Not selectable: the break after each dot is a zero-width space, which a copy would carry.
                <Text style={[styles.mono, { color: ui.color("ink-3") }]}>
                  {/* Breaks at the dots, never mid-word. */}
                  {row.address.replace(/\./g, ".​")}
                </Text>
              ) : null}
            </View>
          </View>
        </View>
      ))}
    </TitledCard>
  );
}

/** FamilyFi's link to the gateway, and the last change, each as the server last reported it. */
export function GatewayCard({ gateway, change }: { gateway: StatusLine; change: StatusLine }) {
  const copy = connectionScreenCopy(useWords());
  const ui = useUI();
  const line = (label: string, status: StatusLine, testID: string) => (
    <View style={styles.kv} testID={testID}>
      <View style={styles.grow}>
        <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("ink") }]}>{label}</Text>
        {status.detail ? <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("muted") }]}>{status.detail}</Text> : null}
      </View>
      <Text style={[styles.rowTitle, styles.status, { fontFamily: ui.font, color: ui.color(status.tone === "on" ? "on-ink" : TONE_TOKEN[status.tone]) }]}>{status.label}</Text>
    </View>
  );
  return (
    <TitledCard title={copy.gatewayCard} testID="connection-gateway">
      {line(copy.gateway, gateway, "connection-gateway-status")}
      <Separator inset={18} />
      {line(copy.lastChange, change, "connection-last-change")}
    </TitledCard>
  );
}

/** Who the device acts as, the household's key and each way in's certificate, folded until opened. */
export function SecurityCard({ rows }: { rows: SecurityRow[] }) {
  const copy = connectionScreenCopy(useWords());
  const ui = useUI();
  const [open, setOpen] = useState(false);
  return (
    <View style={[styles.card, { backgroundColor: ui.color("card") }]} testID="connection-security">
      <Pressable
        onPress={() => setOpen(!open)}
        role="button"
        aria-expanded={open}
        style={({ pressed }) => [styles.kv, styles.fold, pressed && { opacity: PRESS_OPACITY }]}
        testID="connection-security-toggle"
      >
        <Text style={[styles.rowTitle, styles.grow, { fontFamily: ui.font, color: ui.color("ink") }]}>{copy.security}</Text>
        <ui.Icon name={open ? "caret-down" : "caret-right"} size={16} color={ui.color("muted")} />
      </Pressable>
      {open
        ? rows.map((row) => (
            <View key={row.id}>
              <Separator inset={18} />
              <View style={styles.kv}>
                <View style={styles.grow}>
                  <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("ink") }]}>{row.label}</Text>
                  {row.detail ? <Text style={[styles.body, { fontFamily: ui.font, color: ui.color("muted") }]}>{row.detail}</Text> : null}
                </View>
                {row.value ? (
                  <Text style={[row.id === "signed-in" ? styles.body : styles.mono, { fontFamily: row.id === "signed-in" ? ui.font : MONO, color: ui.color("ink-2") }]} selectable>
                    {row.value}
                  </Text>
                ) : null}
              </View>
            </View>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, overflow: "hidden" },
  pad: { padding: 18, gap: 12 },
  houseRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  house: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: "600" },
  houseStack: { flexDirection: "column", alignItems: "flex-start" },
  houseLarge: { flex: 0, alignSelf: "stretch" },
  diagram: { flexDirection: "row", alignItems: "flex-start", alignSelf: "stretch" },
  node: { width: 84, alignItems: "center", gap: 6 },
  nodeIcon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  nodeLabel: { fontSize: 14, lineHeight: 20, fontWeight: "600", textAlign: "center" },
  // The badge sits on the line at the icons' centre; the links reach under the nodes' padding.
  link: { flex: 1, height: 48, alignItems: "center", justifyContent: "center", marginHorizontal: -14 },
  line: { position: "absolute", left: 0, right: 0, height: 2, borderRadius: 1 },
  dashes: { position: "absolute", left: 0, right: 0, flexDirection: "row", justifyContent: "space-between" },
  dash: { width: 5, flexShrink: 1, height: 2, borderRadius: 1 },
  halo: { padding: 3, borderRadius: 14 },
  badge: { width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  headline: { gap: 4 },
  title: { fontSize: 19, lineHeight: 25, fontWeight: "600" },
  body: { fontSize: 14, lineHeight: 20 },
  expect: { borderRadius: 10, padding: 12, gap: 10 },
  expectRow: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  head: { padding: 18, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  cardTitle: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
  row: { flexDirection: "row", gap: 12, paddingHorizontal: 18, paddingVertical: 14, alignItems: "flex-start" },
  rowHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowTitle: { fontSize: 14, lineHeight: 20, fontWeight: "600" },
  glyph: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  mono: { fontFamily: MONO, fontSize: 14, lineHeight: 20, marginTop: 2 },
  kv: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingVertical: 14 },
  fold: { minHeight: 48 },
  status: { flexShrink: 1, textAlign: "right" },
  separator: { height: StyleSheet.hairlineWidth },
  grow: { flex: 1 },
});
