// Assembles the finished SVG document.
// All regions that share a palette color are merged into a single <path> with
// fill-rule="evenodd", which keeps nesting (shapes inside holes) correct while
// cutting both the file size and the element count dramatically.

import { toHex } from "./color.js";
import { regionPath } from "./fit.js";

export function buildSVG(opts) {
  const {
    width, height, outWidth, outHeight,
    palette, regions, chains,
    hasTransparency, seamFix, seamWidth = 0.5,
  } = opts;

  const colorCount = palette.rgb.length / 3;
  const byColor = new Map();
  const area = new Float64Array(colorCount);

  for (const region of regions) {
    area[region.label] += region.size;
    let bucket = byColor.get(region.label);
    if (!bucket) byColor.set(region.label, (bucket = []));
    bucket.push(region);
  }

  const used = [...byColor.keys()].sort((a, b) => area[b] - area[a]);

  // The largest color can be replaced by a full-bleed rectangle behind
  // everything else - unless the image has transparent areas that it would
  // then paint over.
  let background = -1;
  if (!hasTransparency && used.length > 1) background = used[0];

  const parts = [];
  parts.push(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + outWidth + '" height="' + outHeight +
    '" viewBox="0 0 ' + width + " " + height + '" shape-rendering="geometricPrecision">',
  );

  if (background >= 0) {
    const hex = toHex(palette.rgb[background * 3], palette.rgb[background * 3 + 1], palette.rgb[background * 3 + 2]);
    parts.push('<rect width="' + width + '" height="' + height + '" fill="' + hex + '"/>');
  }

  let pathCount = background >= 0 ? 1 : 0;
  for (const label of used) {
    if (label === background) continue;
    const bucket = byColor.get(label);
    bucket.sort((a, b) => b.size - a.size);
    let d = "";
    for (const region of bucket) d += regionPath(region, chains);
    if (!d) continue;
    const hex = toHex(palette.rgb[label * 3], palette.rgb[label * 3 + 1], palette.rgb[label * 3 + 2]);
    const seam = seamFix
      ? ' stroke="' + hex + '" stroke-width="' + seamWidth + '" stroke-linejoin="round"'
      : "";
    parts.push('<path fill="' + hex + '" fill-rule="evenodd"' + seam + ' d="' + d + '"/>');
    pathCount++;
  }

  parts.push("</svg>");
  const svg = parts.join("\n");

  return {
    svg,
    pathCount,
    colors: used.map((label) => ({
      hex: toHex(palette.rgb[label * 3], palette.rgb[label * 3 + 1], palette.rgb[label * 3 + 2]),
      share: area[label],
    })),
  };
}
