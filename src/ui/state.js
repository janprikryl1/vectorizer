// The one mutable UI state object. Every UI module reads and writes it here,
// so there is a single place to look for what the app currently holds.

export const state = {
  source: null,      // { rgba, width, height, outWidth, outHeight, name }
  result: null,      // { svg, stats }
  view: "vector",
  mode: "color",
  zoom: 1,
  ox: 0,
  oy: 0,
  split: 50,
  busy: false,
  silent: false,     // true while a preset writes the controls
};
