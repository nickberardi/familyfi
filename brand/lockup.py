"""Build the lockup's SVGs from Inter and the check shield master.

    python3 brand/lockup.py <inter-600.ttf> <inter-700.ttf>

Writes check-shield-dark.svg (from the check-shield-light.svg master), wordmark-{light,dark}.svg, tagline-{light,dark}.svg and
lockup-{light,dark}.svg into brand/. Text is outlined, so the files need no font to draw. The
geometry is the code's (`src/lib/logo.ts`, `src/ui/Logo.web.tsx`), in em of the wordmark's size:
the check shield is 0.503em tall, its foot 0.329em above the baseline (its outline level with the
dot of Family's i), centred on the stem of the dotless ı; the tagline is spaced 0.18em with 2.8em × 0.12em cyan rules 0.82em from the text.
Needs fonttools and uharfbuzz (pip). Inter is @fontsource/inter 5.3.1's latin 600 and 700.
"""

import re
import sys
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont

BRAND = Path(__file__).resolve().parent
CYAN = "#03a0ef"
NAVY = "#000a1e"
GROUNDS = {
    # ground behind the check shield, ink of "Family", ink of the tagline
    "light": {"ground": "#ffffff", "ink": "#1c1c1e", "tag": "#3a3a3c"},
    "dark": {"ground": NAVY, "ink": "#ffffff", "tag": "#7e849a"},
}
SIZE = 100.0  # the wordmark's font size, in SVG units
CHECK = {"height": 0.503, "foot": 0.329}
PAD = {"top": 0.0, "side": 0.08, "bottom": 0.08}  # src/lib/logo.ts WORDMARK_PAD
# The check shield master is traced from shield-check-light.png (292 × 343); the code's geometry
# is measured against that whole frame, so the master is placed inside it at its traced offset.
CHECK_FRAME = (292, 343)
CHECK_OFFSET = (2, 11)


class Face:
    def __init__(self, path):
        self.tt = TTFont(path)
        self.upem = self.tt["head"].unitsPerEm
        self.glyphs = self.tt.getGlyphSet()
        self.hb = hb.Font(hb.Face(hb.Blob.from_file_path(path)))

    def shape(self, text, size, tracking):
        """Glyphs as (name, x) with kerning, plus the advance, at `size` with `tracking` em after each letter but the last."""
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        hb.shape(self.hb, buf, {"kern": True, "liga": True})
        scale = size / self.upem
        x, out = 0.0, []
        for i, (info, pos) in enumerate(zip(buf.glyph_infos, buf.glyph_positions)):
            out.append((self.tt.getGlyphName(info.codepoint), x + pos.x_offset * scale))
            x += pos.x_advance * scale
            if i < len(buf.glyph_infos) - 1:
                x += tracking * size
        return out, x

    def path(self, name, x, baseline, size):
        pen = SVGPathPen(self.glyphs)
        self.glyphs[name].draw(pen)
        d = pen.getCommands()
        s = size / self.upem
        return f'<path d="{d}" transform="matrix({s:.5f} 0 0 {-s:.5f} {x:.3f} {baseline:.3f})"/>'

    def bounds(self, name):
        pen = BoundsPen(self.glyphs)
        self.glyphs[name].draw(pen)
        return pen.bounds


def check_shield(ground):
    """The check shield on a ground: the light master with its backing painted that ground's colour."""
    master = (BRAND / "check-shield-light.svg").read_text()
    return re.sub(r'(<g class="ground">.*?</g>)', lambda m: m.group(1).replace('fill="#ffffff"', f'fill="{ground}"'), master, flags=re.S)


def inner(svg, x, y, w, h):
    """Nest an SVG file's drawing at x, y in a w × h box."""
    vb = re.search(r'viewBox="([^"]+)"', svg).group(1)
    body = re.search(r"<svg[^>]*>(.*)</svg>", svg, re.S).group(1)
    return f'<svg x="{x:.3f}" y="{y:.3f}" width="{w:.3f}" height="{h:.3f}" viewBox="{vb}">{body}</svg>'


def wordmark(bold, ground):
    g = GROUNDS[ground]
    glyphs, width = bold.shape("FamilyFı", SIZE, -0.01)
    # The box's top is the check shield's frame top, above the outline and every letter.
    ascent = (CHECK["foot"] + CHECK["height"]) * SIZE
    frame_h = CHECK["height"] * SIZE
    scale = frame_h / CHECK_FRAME[1]
    top = ascent - CHECK["foot"] * SIZE - frame_h
    descent = 0.24 * SIZE
    paths_ink, paths_cyan, shield = [], [], ""
    for i, (name, x) in enumerate(glyphs):
        target = paths_cyan if i >= 6 else paths_ink
        target.append(bold.path(name, x, ascent, SIZE))
        if name == "dotlessi":
            x0, _, x1, _ = bold.bounds(name)
            stem = x + (x0 + x1) / 2 * SIZE / bold.upem
            master = check_shield(g["ground"])
            mw, mh = (float(v) for v in re.search(r'width="([\d.]+)" height="([\d.]+)"', master).groups())
            # The traced shield is symmetric in its own box, so centring the box centres the shield.
            sx = stem - mw * scale / 2
            shield = inner(master, sx, top + CHECK_OFFSET[1] * scale, mw * scale, mh * scale)
    # Room for the check shield's backing, which overhangs the ı's advance by 0.079em: the code's
    # WORDMARK_PAD, the same on both sides so the wordmark centres as the code's does, and above.
    side, above = PAD["side"] * SIZE, PAD["top"] * SIZE
    body = (
        f'<g transform="translate({side:.3f} {above:.3f})">'
        f'<g fill="{g["ink"]}">{"".join(paths_ink)}</g>'
        f'<g fill="{CYAN}">{"".join(paths_cyan)}</g>{shield}</g>'
    )
    return width + 2 * side, ascent + descent + above, body, ascent + above


def tagline(semi, ground):
    g = GROUNDS[ground]
    size = SIZE
    glyphs, text_w = semi.shape("FAMILY INTERNET CONTROLS", size, 0.18)
    rule_w, rule_h, gap = 2.8 * size, 0.12 * size, 0.82 * size
    cap = semi.tt["OS/2"].sCapHeight * size / semi.upem
    baseline = cap
    rule_y = baseline - cap / 2 - rule_h / 2
    x_text = rule_w + gap
    paths = "".join(semi.path(n, x_text + x, baseline, size) for n, x in glyphs)
    width = x_text + text_w + gap + rule_w
    body = (
        f'<rect x="0" y="{rule_y:.3f}" width="{rule_w:.3f}" height="{rule_h:.3f}" fill="{CYAN}"/>'
        f'<g fill="{g["tag"]}">{paths}</g>'
        f'<rect x="{width - rule_w:.3f}" y="{rule_y:.3f}" width="{rule_w:.3f}" height="{rule_h:.3f}" fill="{CYAN}"/>'
    )
    return width, cap, body


def svg(w, h, body, title):
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w:.2f}" height="{h:.2f}" viewBox="0 0 {w:.3f} {h:.3f}">'
        f"<title>{title}</title>{body}</svg>\n"
    )


def main():
    semi, bold = Face(sys.argv[1]), Face(sys.argv[2])
    shield_master = (BRAND / "shield-family.svg").read_text()
    sw, sh = (float(v) for v in re.search(r'width="([\d.]+)" height="([\d.]+)"', shield_master).groups())
    for ground, g in GROUNDS.items():
        if ground != "light":
            (BRAND / f"check-shield-{ground}.svg").write_text(check_shield(g["ground"]))
        ww, wh, wbody, wbase = wordmark(bold, ground)
        (BRAND / f"wordmark-{ground}.svg").write_text(svg(ww, wh, wbody, "FamilyFi"))
        tw, th, tbody = tagline(semi, ground)
        (BRAND / f"tagline-{ground}.svg").write_text(svg(tw, th, tbody, "Family internet controls"))
        # The stacked lockup at the code's lg size: shield 104, wordmark 52, tagline 13, gaps 16 and 6.
        k = 52 / SIZE
        shield_h, gap, inner_gap, tag_k = 104, 16, 6, 13 / SIZE
        word_w, word_h = ww * k, wh * k
        tag_w, tag_h = tw * tag_k, th * tag_k
        shield_w = shield_h * sw / sh
        width = max(word_w, tag_w, shield_w) + 48
        cx = width / 2
        y = 24.0
        parts = [inner(shield_master, cx - shield_w / 2, y, shield_w, shield_h)]
        y += shield_h + gap
        # As the code lays them out: the wordmark's 1em line box (leading-none) puts the
        # baseline 0.864em below its top, and the tagline's normal line box (1.21em of Inter)
        # puts its cap height 0.242em below its top.
        # The code pads the wordmark by WORDMARK_PAD, which moves its baseline down by the top
        # pad and the tagline down by the top and bottom pads.
        parts.append(inner(svg(ww, wh, wbody, ""), cx - word_w / 2, y + (PAD["top"] + 0.864) * 52 - wbase * k, word_w, word_h))
        y += 52 * (1 + PAD["top"] + PAD["bottom"]) + inner_gap
        parts.append(inner(svg(tw, th, tbody, ""), cx - tag_w / 2, y + 0.242 * 13, tag_w, tag_h))
        y += 1.21 * 13 + 24
        back = f'<rect width="{width:.3f}" height="{y:.3f}" fill="{NAVY}"/>' if ground == "dark" else ""
        (BRAND / f"lockup-{ground}.svg").write_text(svg(width, y, back + "".join(parts), "FamilyFi, family internet controls"))
        print(ground, f"wordmark {ww:.1f}×{wh:.1f}", f"tagline {tw:.1f}×{th:.1f}", f"lockup {width:.1f}×{y:.1f}")


if __name__ == "__main__":
    main()
