# Vektorizér

Converts raster images (PNG, JPEG, WebP, GIF, BMP) to vector SVG.
It does the same job as Vector Magic, but is an independent implementation with
no dependencies. All computation runs in the browser and the image is never
uploaded anywhere.

The user interface is in Czech.

## Running

```bash
npm start
```

Then open <http://localhost:5177>. There is nothing to install; `server.mjs` is a
plain static server built on the Node standard library.

## Tests

```bash
npm test
```

Four suites, all dependency-free:

| file | what it verifies |
| --- | --- |
| `test/trace.test.mjs` | tracer geometry: the area enclosed by the outlines must exactly match the region's pixel count, and outlines must be closed loops along the grid |
| `test/path.test.mjs` | generated path data: every subpath closes at its own start point, and consecutive chains join exactly |
| `test/subpixel.test.mjs` | accuracy of subpixel edge placement: measures how far the outline deviates from the circle the image was rendered from |
| `test/pipeline.test.mjs` | the whole pipeline on synthetic images: palette, transparency, despeckling, speed |

## How it works

The pipeline (`src/lib/pipeline.js`) has seven steps:

1. **Denoising** (`segment.js`): a multistage 3×3 median which, unlike a blur,
   does not smear edges and, unlike a plain median, does not erase thin lines
   (text, line art). It removes isolated noise pixels and JPEG artifacts.

2. **Palette** (`quantize.js`): k-means++ in the CIELAB color space, so color
   distance matches what the eye sees. Colors are sought **only in flat areas**
   of the image: pixels on antialiased edges are a transition between two colors,
   and if they were counted, they would get their own palette entries and every
   edge would gain a ragged fringe. Whatever a palette chosen this way misses
   (such as the color of a one-pixel-wide line, which has no flat interior) is
   added by a repair pass: it looks for pixels that are close neither to any
   palette color **nor** to the line segment between two of them, the latter
   being exactly the definition of an antialiased transition. Flat graphics with
   at most *N* colors are taken over exactly, without approximation.

3. **Segmentation** (`segment.js`): each pixel gets the nearest palette color.
   With a small palette (up to 16 colors), smoothed edge pixels that lie on the
   transition between two colors are assigned to one of those two, not to a third
   color that happens to be closer (otherwise black text gets a light blue fringe
   and thin strokes break up). Then come 4-connected components and cleanup:
   regions smaller than the given threshold are absorbed into the neighbor with
   which they share the longest border.

4. **Outline tracing** (`trace.js`): this is the core. Outlines do not follow
   pixels but *cracks*, that is, the grid between pixels. Cracks are grouped into
   **chains** leading from one junction (a vertex where three or more regions
   meet) to another. A region's outline is then a list of chains.

   The point of this design: a chain is simplified and smoothed **only once**, and
   the regions on both sides of it refer to the same result. Adjacent shapes
   therefore have literally the same border geometry, with no white gaps and no
   overlaps. Common vectorizers trace each region separately and then have to
   cover up the gaps.

5. **Subpixel edges** (`subpixel.js`): grid tracing can only place an edge on
   whole pixels, so the outline carries roughly a third of a pixel of staircase
   error that no later smoothing can remove. The antialiased original, however,
   still knows where the edge lies within the pixel: a pixel 30% covered by the
   foreground is 30% of the way along the color transition between the two
   regions. The values of the four pixels around a vertex give the value of that
   transition field and its gradient, and the vertex is moved onto the half-value
   isoline. The shift depends only on the vertex itself, never on which region or
   chain is asking, so shared borders and junctions stay welded together.

   In the measured case, the average deviation of the outline from the original
   drops from 0.38 px to 0.09 px. Where there is no transition pixel (pixel art,
   already posterized graphics), edges do not move at all, as there is nothing to
   read.

6. **Simplification and curves** (`fit.js`): Ramer-Douglas-Peucker, followed by
   conversion to cubic Bézier curves with tangents from central differences.
   Corners are recognized by turning angle, but only when both arms are long
   enough: remnants of the pixel staircase also turn by 90°, and if they were
   treated as corners, a circle would become a saw blade. Right angles of real
   shapes stay sharp at any smoothing setting.

7. **SVG** (`svg.js`): regions of the same color are merged into a single path
   with `fill-rule="evenodd"`, which also correctly handles shapes nested in holes
   and greatly reduces file size. The largest color is drawn as a background
   rectangle and its paths are omitted entirely.

The heavy computation runs in a Web Worker (`src/worker.js`), so the UI stays
responsive; whenever a setting changes, the running computation is cancelled and
a new one is started.

## Controls

| what | how |
| --- | --- |
| load | drag and drop, the button, or <kbd>Ctrl</kbd>+<kbd>V</kbd> from the clipboard |
| view | <kbd>1</kbd> original, <kbd>2</kbd> vector, <kbd>3</kbd> comparison with a draggable divider |
| zoom | mouse wheel, <kbd>+</kbd> / <kbd>−</kbd>, <kbd>0</kbd> to fit the window |
| pan | drag with the mouse |
| export | SVG, copy the code to the clipboard, or PNG at double resolution |

Images with a side longer than 2400 px are downscaled for the computation, but the
SVG is saved at the original size (vectors scale without loss).

## Settings

The Czech label shown in the UI is given in parentheses.

- **Number of colors** (*Počet barev*): palette limit. Flat graphics keep the
  exact colors of the original.
- **Detail** (*Detail*): outline simplification tolerance, from 0.1 px to 3 px.
- **Smoothing** (*Vyhlazení*): angular polygons at zero, smooth curves at one
  hundred.
- **Despeckling** (*Čištění plošek*): the pixel count below which a region is
  absorbed into its surroundings.
- **Denoising** (*Potlačení šumu*): number of median passes.
- **Keep transparency** (*Zachovat průhlednost*): transparent areas stay unfilled.
- **Subpixel edges** (*Subpixelové hrany*): uses the original's antialiasing to
  work out where the edge lies within a pixel. Turn it off if you want outlines
  exactly on the pixel grid.
- **Overlap edges** (*Překrývat hrany*): a half-pixel stroke in the same color as
  the fill. The geometry of neighboring shapes matches exactly, but browsers
  antialias each path separately, so a hairline can show through where they meet;
  this covers it.

## Structure

```
index.html          UI
assets/styles.css   styling (light and dark theme, following the system)
server.mjs          static server for development
src/main.js         UI entry point, wires together the modules from src/ui/
src/ui/             UI by feature: input, options, runner, results, viewer,
                    export; shared dom.js and state.js
src/worker.js       runs the pipeline off the main thread
src/samples.js      sample images
src/lib/            pipeline: color, quantize, segment, trace, subpixel, fit, svg;
                    labels.js with the special label values
test/               tests (node, no dependencies)
```
