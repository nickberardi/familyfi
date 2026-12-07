/**
 * The FamilyFi lockup's geometry, shared by the web's and the native app's `Logo` (`src/ui`).
 * In em of the wordmark's font size: the check shield that dots the "ı" is 0.503em tall and 0.411em
 * wide, its foot 0.329em above the baseline, so the top of its outline is level with the top of the
 * dot on Family's "i" and never higher (2026-12-07, Nick).
 */
export type LogoSize = "sm" | "md" | "lg";

export const LOGO_SIZES: Record<LogoSize, { shield: number; word: number; tag: number; gap: number }> = {
  sm: { shield: 28, word: 15, tag: 7.5, gap: 9 },
  md: { shield: 42, word: 22, tag: 9, gap: 12 },
  lg: { shield: 104, word: 52, tag: 13, gap: 16 },
};

/** `shield-family.png` is 523 × 684 (rendered from `brand/shield-family.svg`), so a height alone sizes it. */
export const SHIELD_RATIO = 523 / 684;

/**
 * `inkTop` is how far the top of the shield's cyan outline sits below the top of its 0.503em frame
 * (44 of the frame's 343 pixels): the band above it is the backing painted the ground's colour.
 */
export const CHECK_SHIELD = { height: 0.503, width: 0.411, foot: 0.329, inkTop: 0.0645 } as const;

/**
 * Room the wordmark keeps around its line box, in em, so a parent that clips its overflow never
 * cuts it off: the check shield reaches 0.079em past the narrow ı's advance, and the y's tail falls
 * 0.072em below the box. Nothing stands above it, so it keeps none there.
 */
export const WORDMARK_PAD = { top: 0, side: 0.08, bottom: 0.08 } as const;

/**
 * The wordmark's line boxes, in em, with where the baseline sits above each box's bottom: the web
 * sets it `leading-none` (Inter's 1.21em content area centred in 1em), and the native app in 1.1em
 * with the check shield's foot measured from 0.25em up. The check shield is placed from the box's
 * bottom, so each platform adds its own baseline to `CHECK_SHIELD.foot`.
 */
export const WEB_LINE = { height: 1, baseline: 0.136 } as const;
/**
 * Native's 0.25em baseline is carried over from the earlier placement, not measured: React Native
 * sets the baseline per platform and font (the app draws the system font), so the native check
 * shield's height against the dot is shown by the apps' iPhone and Android screenshots, not here.
 */
export const NATIVE_LINE = { height: 1.1, baseline: 0.25 } as const;

/** How far, in em, the check shield stands above a line box `height` em tall whose baseline is `baseline` em above its bottom. */
export function checkShieldAbove(line: { height: number; baseline: number }): number {
  return line.baseline + CHECK_SHIELD.foot + CHECK_SHIELD.height - line.height;
}

export const TAGLINE = "Family internet controls";
