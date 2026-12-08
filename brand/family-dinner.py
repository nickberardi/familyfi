#!/usr/bin/env python3
"""Draw `family-dinner.svg`: the family at the dinner table, phones away, under a lamp.

Drawn, not traced, in the brand figures' flat style: the brand navy, cyan and white alone, the
navy ground left transparent, faces with no features, hair as a cyan line around a navy mass, and
a navy gap between touching parts. FamilyFi Me's TV pictures are rendered from it.

    python3 brand/family-dinner.py            # writes brand/family-dinner.svg
"""
import os
import re
import sys

NAVY = "#000a1e"
CYAN = "#03a0ef"
WHITE = "#ffffff"
GAP = 7  # the navy line between touching parts, as the brand figures draw them

W, H = 1600, 640
TOP = 80  # headroom above the scene, so the lamp hangs from the top edge
TABLE_Y = 470  # top edge of the table


def head(cx, cy, s, tilt, hair, side):
    """A featureless head: a rounded face, an ear, the neck, and the hair as a cyan line."""
    out = []
    g = f'<g transform="rotate({tilt} {cx} {cy + 60 * s})">'
    out.append(g)
    # neck
    out.append(f'<rect x="{cx - 20 * s}" y="{cy + 40 * s}" width="{40 * s}" height="{60 * s}" rx="{8 * s}" fill="{WHITE}"/>')
    rx, ry = 50 * s, 60 * s
    # hair: navy mass with a cyan outline over the top of the head
    if hair == "short":
        d = (f"M{cx - rx - 8 * s},{cy + 2 * s} C{cx - rx - 14 * s},{cy - ry - 30 * s} {cx + rx + 20 * s},{cy - ry - 40 * s} {cx + rx + 8 * s},{cy - 6 * s} "
             f"C{cx + rx - 6 * s},{cy - 30 * s} {cx + 10 * s},{cy - 40 * s} {cx - 10 * s},{cy - 30 * s} "
             f"C{cx - 26 * s},{cy - 24 * s} {cx - rx + 2 * s},{cy - 18 * s} {cx - rx - 8 * s},{cy + 2 * s} Z")
    elif hair == "long":
        d = (f"M{cx - rx - 14 * s},{cy + 70 * s} C{cx - rx - 30 * s},{cy - ry - 40 * s} {cx + rx + 30 * s},{cy - ry - 40 * s} {cx + rx + 14 * s},{cy + 70 * s} "
             f"C{cx + rx + 4 * s},{cy + 40 * s} {cx + rx - 4 * s},{cy - 10 * s} {cx + rx - 14 * s},{cy - 26 * s} "
             f"C{cx + 10 * s},{cy - 40 * s} {cx - 20 * s},{cy - 36 * s} {cx - rx + 14 * s},{cy - 26 * s} "
             f"C{cx - rx + 4 * s},{cy - 10 * s} {cx - rx - 4 * s},{cy + 40 * s} {cx - rx - 14 * s},{cy + 70 * s} Z")
    elif hair == "pony":
        d = (f"M{cx - rx - 8 * s},{cy + 4 * s} C{cx - rx - 14 * s},{cy - ry - 34 * s} {cx + rx + 14 * s},{cy - ry - 34 * s} {cx + rx + 8 * s},{cy + 4 * s} "
             f"C{cx + rx - 4 * s},{cy - 24 * s} {cx + 10 * s},{cy - 36 * s} {cx - 10 * s},{cy - 30 * s} "
             f"C{cx - 26 * s},{cy - 26 * s} {cx - rx + 2 * s},{cy - 16 * s} {cx - rx - 8 * s},{cy + 4 * s} Z "
             f"M{cx + side * (rx + 2 * s)},{cy - 30 * s} c{side * 30 * s},{-6 * s} {side * 44 * s},{30 * s} {side * 30 * s},{70 * s} "
             f"c{side * -6 * s},{-24 * s} {side * -18 * s},{-40 * s} {side * -34 * s},{-50 * s} Z")
    else:  # mop, the younger child's
        d = (f"M{cx - rx - 12 * s},{cy + 10 * s} C{cx - rx - 26 * s},{cy - ry - 40 * s} {cx + rx + 26 * s},{cy - ry - 40 * s} {cx + rx + 12 * s},{cy + 10 * s} "
             f"C{cx + rx - 2 * s},{cy - 16 * s} {cx + 24 * s},{cy - 22 * s} {cx + 14 * s},{cy - 34 * s} "
             f"C{cx},{cy - 20 * s} {cx - 20 * s},{cy - 22 * s} {cx - 30 * s},{cy - 34 * s} "
             f"C{cx - 36 * s},{cy - 20 * s} {cx - rx},{cy - 16 * s} {cx - rx - 12 * s},{cy + 10 * s} Z")
    out.append(f'<path d="{d}" fill="{NAVY}" stroke="{CYAN}" stroke-width="{9 * s}" stroke-linejoin="round"/>')
    # face: slightly pointed chin, like the brand's
    rx, ry = 50 * s, 60 * s
    out.append(
        f'<path d="M{cx - rx},{cy - 5 * s} C{cx - rx},{cy - ry - 10 * s} {cx + rx},{cy - ry - 10 * s} {cx + rx},{cy - 5 * s} '
        f'C{cx + rx},{cy + 35 * s} {cx + 22 * s},{cy + ry} {cx},{cy + ry} C{cx - 22 * s},{cy + ry} {cx - rx},{cy + 35 * s} {cx - rx},{cy - 5 * s} Z" '
        f'fill="{WHITE}" stroke="{NAVY}" stroke-width="{GAP}"/>'
    )
    # ear on the side away from the way they face
    ex = cx - side * (rx - 2 * s)
    out.append(f'<ellipse cx="{ex}" cy="{cy + 2 * s}" rx="{12 * s}" ry="{17 * s}" fill="{WHITE}" stroke="{NAVY}" stroke-width="{GAP * 0.8}"/>')
    # the hair again over the face, navy only: the cyan line stays on its outer edge, as the brand draws it
    out.append(f'<path d="{d}" fill="{NAVY}"/>')
    out.append("</g>")
    return out


def body(cx, top, s, shirt):
    """Shoulders and chest down to the table, behind it."""
    w = 118 * s
    d = (f"M{cx - w + 8 * s},{TABLE_Y + 10} L{cx - w},{top + 150 * s} L{cx - w - 34 * s},{top + 132 * s} "
         f"C{cx - w - 30 * s},{top + 60 * s} {cx - w - 10 * s},{top + 8 * s} {cx - 34 * s},{top - 4 * s} "
         f"C{cx - 20 * s},{top + 18 * s} {cx + 20 * s},{top + 18 * s} {cx + 34 * s},{top - 4 * s} "
         f"C{cx + w + 10 * s},{top + 8 * s} {cx + w + 30 * s},{top + 60 * s} {cx + w + 34 * s},{top + 132 * s} "
         f"L{cx + w},{top + 150 * s} L{cx + w - 8 * s},{TABLE_Y + 10} Z")
    out = [f'<path d="{d}" fill="{shirt}" stroke="{NAVY}" stroke-width="{GAP}" stroke-linejoin="round"/>']
    return out


def limb(points, width):
    p = " ".join(f"{x},{y}" for x, y in points)
    return [
        f'<polyline points="{p}" fill="none" stroke="{NAVY}" stroke-width="{width + GAP * 2}" stroke-linecap="round" stroke-linejoin="round"/>',
        f'<polyline points="{p}" fill="none" stroke="{WHITE}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"/>',
    ]


def person(cx, head_y, s, shirt, hair, tilt, side, hands):
    """A person behind the table: hands are where the left and right hands rest."""
    out = []
    top = head_y + 95 * s
    w = 118 * s
    elbows = [(cx - w - 6 * s, TABLE_Y - 34 * s), (cx + w + 6 * s, TABLE_Y - 34 * s)]
    shoulders = [(cx - w - 10 * s, top + 110 * s), (cx + w + 10 * s, top + 110 * s)]
    for sh, el in zip(shoulders, elbows):
        out += limb([sh, el], 46 * s)
    out += body(cx, top, s, shirt)
    for el, hand in zip(elbows, hands):
        out += limb([el, hand], 42 * s)
        out.append(f'<circle cx="{hand[0]}" cy="{hand[1]}" r="{27 * s}" fill="{WHITE}" stroke="{NAVY}" stroke-width="{GAP}"/>')
    out += head(cx, head_y, s, tilt, hair, side)
    return out


def scene():
    out = []
    # the lamp over the table
    lx = 800
    out.append(f'<line x1="{lx}" y1="{-TOP}" x2="{lx}" y2="70" stroke="{CYAN}" stroke-width="5"/>')
    out.append(f'<path d="M{lx - 70},128 C{lx - 66},84 {lx - 30},70 {lx},70 C{lx + 30},70 {lx + 66},84 {lx + 70},128 Z" fill="{CYAN}"/>')
    out.append(f'<ellipse cx="{lx}" cy="130" rx="26" ry="10" fill="{WHITE}"/>')

    t = TABLE_Y
    # dad, on the left, turned toward the middle, one hand passing the bowl
    out += person(250, 200, 1.0, CYAN, "short", 6, 1, [(196, t - 8), (440, 400)])
    # older child, a girl with a ponytail, white shirt
    out += person(560, 268, 0.82, WHITE, "pony", -4, -1, [(520, t - 8), (606, t - 8)])
    # the younger child in the middle
    out += person(800, 300, 0.72, CYAN, "mop", 0, 1, [(764, t - 8), (840, t - 8)])
    # mum, white shirt, long hair, turned toward the kids
    out += person(1060, 206, 0.96, WHITE, "long", -6, -1, [(1010, t - 8), (1114, t - 8)])
    # older brother on the right
    out += person(1340, 262, 0.84, CYAN, "short", -5, -1, [(1296, t - 8), (1388, t - 8)])

    # the table: a white top edge and a cyan front
    out.append(f'<rect x="40" y="{t}" width="{W - 80}" height="26" rx="13" fill="{WHITE}"/>')
    out.append(f'<rect x="70" y="{t + 34}" width="{W - 140}" height="56" rx="6" fill="{CYAN}"/>')
    for lx_ in (110, W - 140):
        out.append(f'<rect x="{lx_}" y="{t + 96}" width="30" height="{H - t - 96}" fill="{CYAN}"/>')
    # plates, glasses and the dish on the table top, seen from the front
    for px in (250, 560, 800, 1060, 1340):
        out.append(f'<path d="M{px - 34},{t - 8} C{px - 30},{t - 40} {px + 30},{t - 40} {px + 34},{t - 8} Z" fill="{CYAN}"/>')
        out.append(f'<ellipse cx="{px}" cy="{t - 4}" rx="70" ry="12" fill="{WHITE}" stroke="{NAVY}" stroke-width="{GAP}"/>')
    for gx in (370, 680, 920, 1180, 1460):
        out.append(f'<path d="M{gx - 16},{t - 62} L{gx + 16},{t - 62} L{gx + 12},{t - 2} L{gx - 12},{t - 2} Z" fill="{NAVY}" stroke="{WHITE}" stroke-width="5"/>')
        out.append(f'<rect x="{gx - 11}" y="{t - 36}" width="22" height="30" fill="{CYAN}"/>')
    # the bowl the dad passes, steaming
    bx, by = 468, 392
    out.append(f'<path d="M{bx - 62},{by - 16} L{bx + 62},{by - 16} C{bx + 58},{by + 30} {bx + 30},{by + 40} {bx},{by + 40} C{bx - 30},{by + 40} {bx - 58},{by + 30} {bx - 62},{by - 16} Z" fill="{WHITE}" stroke="{NAVY}" stroke-width="{GAP}"/>')
    out.append(f'<rect x="{bx - 62}" y="{by - 4}" width="124" height="10" fill="{CYAN}"/>')
    for sx in (bx - 24, bx, bx + 24):
        out.append(f'<path d="M{sx},{by - 30} c-10,-14 10,-22 0,-36 c-10,-14 10,-22 0,-36" fill="none" stroke="{WHITE}" stroke-width="5" stroke-linecap="round"/>')
    return out


def tidy(text):
    """Numbers to two places, so the master stays small and its diffs readable."""
    return re.sub(r"-?\d+\.\d{3,}", lambda m: f"{float(m.group()):.2f}".rstrip("0").rstrip("."), text)


def main(path):
    body_ = tidy("\n".join(scene()))
    svg = (f'<svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H + TOP}" viewBox="0 {-TOP} {W} {H + TOP}">\n'
           f'<title>A family at dinner, phones away</title>\n{body_}\n</svg>\n')
    open(path, "w").write(svg)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "family-dinner.svg"))
