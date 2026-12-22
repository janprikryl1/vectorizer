// Runs the pipeline off the UI thread and streams progress back.

import { vectorize } from "./lib/pipeline.js";

self.onmessage = (event) => {
  const { id, input, options } = event.data;
  try {
    const result = vectorize(
      {
        rgba: new Uint8ClampedArray(input.rgba),
        width: input.width,
        height: input.height,
        outWidth: input.outWidth,
        outHeight: input.outHeight,
      },
      options,
      (value, label) => self.postMessage({ id, type: "progress", value, label }),
    );
    self.postMessage({ id, type: "done", svg: result.svg, stats: result.stats });
  } catch (error) {
    self.postMessage({ id, type: "error", message: String(error?.message ?? error) });
  }
};
