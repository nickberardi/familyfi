/**
 * The FamilyFi lockup's geometry, shared by the web's and the native app's `Logo` (`src/ui`).
 * Measured off the supplied artwork in em of the wordmark's font size: the check shield that dots
 * the "ı" is 0.503em tall and 0.411em wide, its foot 0.425em above the baseline.
 */
export type LogoSize = "sm" | "md" | "lg";

export const LOGO_SIZES: Record<LogoSize, { shield: number; word: number; tag: number; gap: number }> = {
  sm: { shield: 28, word: 15, tag: 7.5, gap: 9 },
  md: { shield: 42, word: 22, tag: 9, gap: 12 },
  lg: { shield: 104, word: 52, tag: 13, gap: 16 },
};

/** `shield-family.png` is 523 × 684 (rendered from `brand/shield-family.svg`), so a height alone sizes it. */
export const SHIELD_RATIO = 523 / 684;

export const CHECK_SHIELD = { height: 0.503, width: 0.411, foot: 0.425 } as const;

/**
 * Room the wordmark keeps around its 1em line box, in em, so a parent that clips its overflow
 * never cuts it off: the check shield stands 0.064em above the box and 0.079em past the narrow
 * ı's advance, and the y's tail falls 0.072em below it.
 */
export const WORDMARK_PAD = { top: 0.07, side: 0.08, bottom: 0.08 } as const;

/**
 * The native wordmark's line box: 1.1em tall, with the check shield's foot measured from a baseline
 * 0.25em above its bottom. The check shield stands 0.078em above that taller box, so the native
 * wordmark keeps that much room above it instead of the web's 0.07em.
 */
export const NATIVE_LINE = { height: 1.1, baseline: 0.25 } as const;

/** How far, in em, the check shield stands above a line box `height` em tall whose baseline is `baseline` em above its bottom. */
export function checkShieldAbove(line: { height: number; baseline: number }): number {
  return line.baseline + CHECK_SHIELD.foot + CHECK_SHIELD.height - line.height;
}

/** The native wordmark's room, in em: the web's, and above it whatever the taller line box needs. */
export const NATIVE_WORDMARK_PAD = {
  ...WORDMARK_PAD,
  top: Math.max(WORDMARK_PAD.top, checkShieldAbove(NATIVE_LINE)),
} as const;

export const TAGLINE = "Family internet controls";
