#!/usr/bin/env node
/**
 * Render a repository's brand PNGs from the SVG masters in `brand/`.
 *
 *   node scripts/brand/render.mjs <manifest.json>          write every PNG
 *   node scripts/brand/render.mjs <manifest.json> --check  fail when a PNG differs from its render
 *
 * The apps run this file from `vendor/familyfi` with their own manifest, so every shield, figure
 * and lockup piece in every repository comes from the same SVG. A manifest lists outputs; paths
 * are relative to the manifest. Each output is a canvas with layers:
 *
 *   {
 *     "out": "../public/brand/app-icon.png",
 *     "size": [512, 512],                 // canvas, in pixels
 *     "background": "#000a1e",            // optional ground
 *     "radius": 112,                      // optional rounded corners, which also clip the layers
 *     "layers": [{
 *       "source": "shield-family.svg",
 *       "box": [101, 62, 300, 393],       // where the source goes (fitted, centred)
 *       "crop": [0, 0, 1024, 900],        // optional part of the source, in its own pixels
 *       "bleed": true                     // optional, for figures cut off at the waist: stretch the
 *     }]                                  //   source's bottom edge down to the canvas's, or with a
 *                                         //   colour ("#03a0ef") fill the box's width with it instead
 *   }
 *
 * A layer can also be `{ "source": …, "height": 684 }` alone, as the whole canvas at that height.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Resvg } from "@resvg/resvg-js";

function readSvg(file) {
  const text = fs.readFileSync(file, "utf8");
  const open = text.match(/<svg\b[^>]*>/);
  if (!open) throw new Error(`${file} is not an SVG`);
  const attr = (name) => open[0].match(new RegExp(`\\b${name}="([^"]+)"`))?.[1];
  const width = Number.parseFloat(attr("width"));
  const height = Number.parseFloat(attr("height"));
  const viewBox = (attr("viewBox") ?? `0 0 ${width} ${height}`).split(/[\s,]+/).map(Number);
  const body = text.slice(text.indexOf(open[0]) + open[0].length, text.lastIndexOf("</svg>")).replace(/<title>.*?<\/title>/s, "");
  return { width, height, viewBox, body };
}

const n = (v) => Number(v.toFixed(4));

/** The canvas as one SVG document, with each layer nested in place. */
export function composeSvg(output, dir) {
  const [W, H] = output.size ?? [];
  const parts = [];
  let canvas = [W, H];
  for (const layer of output.layers) {
    const src = readSvg(path.resolve(dir, layer.source));
    const [vx, vy, vw] = src.viewBox;
    const unit = vw / src.width; // viewBox units per source pixel
    const [cx, cy, cw, ch] = layer.crop ?? [0, 0, src.width, src.height];
    let [bx, by, bw, bh] = layer.box ?? [0, 0, 0, 0];
    if (layer.height) {
      bh = layer.height;
      bw = (layer.height * cw) / ch;
      canvas = [Math.round(bw), Math.round(bh)];
    }
    const scale = Math.min(bw / cw, bh / ch);
    const w = cw * scale;
    const h = ch * scale;
    const x = bx + (bw - w) / 2;
    const y = by + (bh - h) / 2;
    const view = [vx + cx * unit, vy + cy * unit, cw * unit, ch * unit].map(n).join(" ");
    parts.push(`<svg x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" viewBox="${view}" preserveAspectRatio="none">${src.body}</svg>`);
    if (typeof layer.bleed === "string" && y + h < canvas[1]) {
      parts.push(`<rect x="${n(x)}" y="${n(y + h - 0.5)}" width="${n(w)}" height="${n(canvas[1] - y - h + 0.5)}" fill="${layer.bleed}"/>`);
    } else if (layer.bleed && y + h < canvas[1]) {
      // The source's last half pixel row, stretched down to the canvas's bottom edge.
      const row = [vx + cx * unit, vy + (cy + ch - 0.5) * unit, cw * unit, 0.5 * unit].map(n).join(" ");
      parts.push(`<svg x="${n(x)}" y="${n(y + h - 0.5)}" width="${n(w)}" height="${n(canvas[1] - y - h + 0.5)}" viewBox="${row}" preserveAspectRatio="none">${src.body}</svg>`);
    }
  }
  const [cw, ch] = canvas;
  const r = output.radius ?? 0;
  const clip = r ? `<clipPath id="tile"><rect width="${cw}" height="${ch}" rx="${r}"/></clipPath>` : "";
  const ground = output.background ? `<rect width="${cw}" height="${ch}" rx="${r}" fill="${output.background}"/>` : "";
  const content = r ? `<g clip-path="url(#tile)">${ground}${parts.join("")}</g>` : ground + parts.join("");
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${ch}" viewBox="0 0 ${cw} ${ch}">${clip}${content}</svg>`,
    size: [cw, ch],
  };
}

export function renderPng(output, dir) {
  const { svg } = composeSvg(output, dir);
  return new Resvg(svg, { fitTo: { mode: "original" } }).render().asPng();
}

/** Decode a PNG to RGBA through resvg itself, so the check needs no image library. */
function pixels(png) {
  // A PNG's IHDR chunk holds its width and height at bytes 16 and 20.
  const pw = png.readUInt32BE(16);
  const ph = png.readUInt32BE(20);
  const image = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${pw}" height="${ph}"><image width="${pw}" height="${ph}" xlink:href="data:image/png;base64,${png.toString("base64")}"/></svg>`,
    { fitTo: { mode: "original" } },
  ).render();
  return { width: image.width, height: image.height, data: image.pixels };
}

/** How far a committed PNG is from its render: null when they match. */
export function difference(committed, rendered) {
  const a = pixels(committed);
  const b = pixels(rendered);
  if (a.width !== b.width || a.height !== b.height) return `is ${a.width}×${a.height}, renders ${b.width}×${b.height}`;
  let off = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    for (let c = 0; c < 4; c++) {
      if (Math.abs(a.data[i + c] - b.data[i + c]) > 24) {
        off++;
        break;
      }
    }
  }
  const share = off / (a.width * a.height);
  return share > 0.002 ? `${(share * 100).toFixed(2)}% of its pixels differ from its render` : null;
}

export function readManifest(file) {
  const dir = path.dirname(path.resolve(file));
  return { dir, outputs: JSON.parse(fs.readFileSync(file, "utf8")).outputs };
}

function main(argv) {
  const [file, flag] = argv;
  if (!file) {
    console.error("usage: render.mjs <manifest.json> [--check]");
    return 2;
  }
  const { dir, outputs } = readManifest(file);
  let failed = 0;
  for (const output of outputs) {
    const target = path.resolve(dir, output.out);
    const png = renderPng(output, dir);
    if (flag === "--check") {
      const why = fs.existsSync(target) ? difference(fs.readFileSync(target), png) : "is missing";
      if (why) {
        failed++;
        console.error(`${output.out} ${why}; run node scripts/brand/render.mjs ${file}`);
      }
    } else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, png);
      console.log(`${output.out} ${png.length} bytes`);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
