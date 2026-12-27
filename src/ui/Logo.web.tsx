"use client";

/**
 * The FamilyFi mark, in code.
 *
 * The shield and the small check shield are artwork, placed — not geometry, and never
 * re-traced by hand. Only the wordmark is live text, because it has to invert on a
 * light ground and sit on the same baseline as the rest of the rail.
 *
 * Geometry is in em of the wordmark's font size (`@/lib/logo`): the
 * check shield is 0.503em tall and 0.411em wide with its foot 0.329em above the
 * baseline, so its outline's top is level with the dot of Family's "i", never higher,
 * centred on the stem of a dotless "ı". It is placed from the bottom of the ı's line
 * box, which sits `WEB_LINE.baseline` below the baseline. Those ems are resolved to pixels here because
 * the wordmark's size is a number this component already has, which lets both images
 * go through `next/image` rather than shipping the full-resolution PNGs to a browser. The native
 * app's `Logo.tsx` draws the same lockup from the same geometry (`@/lib/logo`).
 *
 * The check shield is cut once per ground: its interior and the buffer band around its
 * edge are painted white or navy so the mark never traps the wrong colour where it
 * overlaps the F. Pick by the ground it sits on, not by a theme — hence `onDeep`.
 *
 * Provenance: every brand PNG is rendered from an SVG master in `brand/` by
 * `scripts/brand/render.mjs` (`brand/assets.json` lists them), and the apps render theirs from
 * the same masters. To change the artwork, change the SVG and render again; never edit a PNG.
 */

import Image from "next/image";

import { isEnglish } from "@/i18n/format";
import { useWords } from "@/i18n/WordsProvider";
import { CHECK_SHIELD, LOGO_SIZES, WEB_LINE, WORDMARK_PAD, type LogoSize } from "@/lib/logo";
import shieldCheckDeep from "../../public/brand/shield-check-deep.png";
import shieldCheckLight from "../../public/brand/shield-check-light.png";
import shieldFamily from "../../public/brand/shield-family.png";

/** Source aspect ratio of the shield artwork, so a height alone sizes it. */
const SHIELD_RATIO = shieldFamily.width / shieldFamily.height;

export type { LogoSize };

/**
 * The shield with the family inside — the mark itself.
 *
 * `alt` carries the product name so the lockup has exactly one accessible name; the
 * wordmark and tagline beside it are marked decorative rather than read out twice.
 */
export function Shield({ size = 28 }: { size?: number }) {
  const width = Math.round(size * SHIELD_RATIO);
  return (
    <Image
      src={shieldFamily}
      alt="FamilyFi" // not shown: the product's name
      height={size}
      width={width}
      priority
      className="block flex-none"
      // Both sizes in CSS too: the base styles give every img `height: auto`, and a
      // CSS size on one axis only makes Next.js warn about the aspect ratio.
      style={{ width, height: size }}
    />
  );
}

/**
 * The wordmark: Family in ink, Fi in brand cyan, the check shield dotting the i.
 *
 * Decorative, like the tagline: the "i" is a dotless "\u0131" so the check shield can
 * take its place, which a screen reader would spell out as written. `Shield` stands
 * beside it carrying the real name, so the lockup is announced once and correctly.
 */
export function Wordmark({ size = 21, onDeep = false }: { size?: number; onDeep?: boolean }) {
  return (
    <div
      aria-hidden
      className="leading-none font-bold whitespace-nowrap"
      style={{
        fontFamily: "var(--ff-font-display)",
        fontSize: size,
        letterSpacing: "-0.01em",
        // Room for the check shield past the ı and for the y's tail below, so a parent that clips
        // never cuts them off. Both sides, so a centred wordmark stays centred.
        padding: `${WORDMARK_PAD.top}em ${WORDMARK_PAD.side}em ${WORDMARK_PAD.bottom}em`,
        color: onDeep ? "var(--ff-brand-on-deep)" : "var(--ff-ink)",
      }}
    >
      Family{/* not shown: the wordmark */}
      <span style={{ color: "var(--ff-brand-cyan)" }}>
        F{/* not shown: the wordmark */}
        <span className="relative inline-block align-baseline leading-none">
          {"ı"}
          <Image
            src={onDeep ? shieldCheckDeep : shieldCheckLight}
            alt=""
            aria-hidden
            height={Math.round(size * CHECK_SHIELD.height)}
            width={Math.round(size * CHECK_SHIELD.width)}
            style={{
              // Exact, and the foot rounded down, so rounding never lifts the outline above the dot.
              width: size * CHECK_SHIELD.width,
              height: size * CHECK_SHIELD.height,
              position: "absolute",
              left: "50%",
              bottom: Math.floor((CHECK_SHIELD.foot + WEB_LINE.baseline) * size),
              transform: "translateX(-50%)",
              maxWidth: "none",
            }}
          />
        </span>
      </span>
    </div>
  );
}

/**
 * FAMILY INTERNET CONTROLS between two brand rules, as the artwork sets it.
 *
 * Decorative: at 7.5–13px this is part of the mark rather than copy, and `Shield`
 * already names the product, so a screen reader is not made to spell it a second time.
 */
export function Tagline({
  size = 10,
  onDeep = false,
  rules = true,
}: {
  size?: number;
  onDeep?: boolean;
  rules?: boolean;
}) {
  const words = useWords();
  // A longer language's words take two centred lines, since one would fill the rail to its edges.
  const oneLine = isEnglish(words);
  const rule = (
    <span
      className="block"
      // Shorter where the words leave less room, as a longer language's do in the rail.
      style={{ width: "2.8em", minWidth: "1em", height: "0.12em", background: "var(--ff-brand-cyan)" }}
    />
  );
  return (
    <div
      aria-hidden
      className="flex max-w-full items-center font-semibold uppercase"
      style={{
        gap: "0.82em",
        fontSize: size,
        letterSpacing: "0.18em",
        whiteSpace: oneLine ? "nowrap" : "normal",
        color: onDeep ? "var(--ff-brand-on-deep-2)" : "var(--ff-muted)",
      }}
    >
      {rules ? rule : null}
      <span className={oneLine ? undefined : "text-center text-balance"} style={oneLine ? undefined : { maxWidth: "14em", lineHeight: 1.5 }}>
        {words.t("shell.tagline")}
      </span>
      {rules ? rule : null}
    </div>
  );
}

/**
 * The lockup. `stacked` is the signature — shield over wordmark over tagline, as the
 * artwork reads. `inline` is the condensed arrangement for bars wider than they are
 * tall: shield left, wordmark and tagline beside it.
 */
export function Logo({
  variant = "stacked",
  size = "md",
  tagline = true,
  onDeep = false,
}: {
  variant?: "stacked" | "inline";
  size?: LogoSize;
  tagline?: boolean;
  onDeep?: boolean;
}) {
  const s = LOGO_SIZES[size];
  const stacked = variant === "stacked";
  return (
    <div
      className="flex min-w-0"
      style={{
        gap: s.gap,
        ...(stacked ? { flexDirection: "column", alignItems: "center" } : { alignItems: "center" }),
      }}
    >
      <Shield size={s.shield} />
      <div
        className="grid"
        style={{ gap: stacked ? 6 : 3, justifyItems: stacked ? "center" : "start" }}
      >
        <Wordmark size={s.word} onDeep={onDeep} />
        {tagline ? <Tagline size={s.tag} onDeep={onDeep} /> : null}
      </div>
    </div>
  );
}
