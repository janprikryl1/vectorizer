// Demo artwork, drawn here as SVG and rasterised in the browser before it is
// fed to the vectorizer, so each sample exercises a different kind of input.

const badge = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
<rect width="200" height="200" fill="#fdf6e8"/>
<circle cx="100" cy="100" r="78" fill="#1f3a5f"/>
<circle cx="100" cy="100" r="60" fill="#fdf6e8"/>
<path d="M100 48 L146 132 H54 Z" fill="#e8663c"/>
<path d="M100 78 L124 122 H76 Z" fill="#fdf6e8"/>
<rect x="88" y="138" width="24" height="24" rx="4" fill="#2f9e8f"/>
<circle cx="56" cy="56" r="9" fill="#f2c14e"/>
<circle cx="144" cy="56" r="9" fill="#f2c14e"/>
</svg>`;

const scene = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#2b3a67"/><stop offset=".55" stop-color="#b86a8c"/>
<stop offset="1" stop-color="#f3b05a"/>
</linearGradient>
<linearGradient id="far" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#6c4a76"/><stop offset="1" stop-color="#3f2d52"/>
</linearGradient>
<linearGradient id="near" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#2a2140"/><stop offset="1" stop-color="#151127"/>
</linearGradient>
</defs>
<rect width="320" height="200" fill="url(#sky)"/>
<circle cx="224" cy="118" r="26" fill="#ffe9b0" opacity=".95"/>
<path d="M0 132 L58 96 L104 124 L150 88 L206 130 L262 104 L320 134 V200 H0 Z" fill="url(#far)"/>
<path d="M0 160 L52 140 L112 166 L168 138 L236 170 L320 148 V200 H0 Z" fill="url(#near)"/>
<ellipse cx="224" cy="186" rx="96" ry="12" fill="#ffd79a" opacity=".22"/>
</svg>`;

const sketch = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 200">
<rect width="220" height="200" fill="#f7f4ec"/>
<g fill="none" stroke="#1b1b1b" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
<path d="M46 162 C46 106 70 74 110 74 C150 74 174 106 174 162"/>
<path d="M74 162 C74 124 88 102 110 102 C132 102 146 124 146 162"/>
<path d="M110 74 L110 44"/>
<circle cx="110" cy="34" r="11"/>
<path d="M30 162 H190"/>
<path d="M58 54 L74 70 M162 54 L146 70"/>
<path d="M96 132 Q110 146 124 132"/>
</g>
<circle cx="96" cy="118" r="4" fill="#1b1b1b"/>
<circle cx="124" cy="118" r="4" fill="#1b1b1b"/>
</svg>`;

export const SAMPLES = [
  { id: "badge", name: "Logo", svg: badge, width: 560, preset: "logo" },
  { id: "scene", name: "Fotografie", svg: scene, width: 640, preset: "photo" },
  { id: "sketch", name: "Kresba", svg: sketch, width: 560, preset: "sketch" },
];

/** Rasterises one sample to an ImageBitmap at the given pixel width. */
export async function rasterize(sample) {
  const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(sample.svg);
  const img = new Image();
  img.decoding = "sync";
  await new Promise((ok, fail) => {
    img.onload = ok;
    img.onerror = () => fail(new Error("Ukázku se nepodařilo načíst."));
    img.src = url;
  });
  const ratio = img.naturalHeight / img.naturalWidth;
  const w = sample.width;
  const h = Math.round(w * ratio);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, w, h);
  return createImageBitmap(canvas);
}
