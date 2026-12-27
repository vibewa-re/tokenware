// Charts drawn as pixel art: one canvas pixel per cell, scaled up. Series differ
// by colour and by how densely they're dithered, since there are only three colours.

const INK = [17, 17, 17];
const BLUE = [59, 130, 246];
const PURPLE = [147, 51, 234];

/** Fills for ranked series, ordered so that neighbours in a stack contrast. */
export const FILLS = [
  { color: BLUE, density: 1 },
  { color: INK, density: 1 },
  { color: PURPLE, density: 1 },
  { color: BLUE, density: 0.5 },
  { color: INK, density: 0.5 },
  { color: PURPLE, density: 0.5 },
];
export const OTHER_FILL = { color: INK, density: 0.25 };
/** Blue to purple across the whole canvas, for charts with one series. */
export const GRADIENT = { density: 1 };
const GRID = { color: [190, 190, 190], density: 1 };
const HOVER = { color: [238, 238, 238], density: 1 };
const BLANK = { color: [255, 255, 255], density: 1 };

const ROW_COUNT = 72;

export function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** A 4×4 ordered dither. */
function threshold(x, y) {
  x &= 3;
  y &= 3;
  const z = x ^ y;
  return (((z & 1) << 3) | ((y & 1) << 2) | (z & 2) | ((y & 2) >> 1)) / 16;
}

/** Sizes the canvas in cells and hands `draw` a function that fills a rectangle of them. */
function paint(canvas, cols, rows, cell, draw) {
  canvas.width = cols;
  canvas.height = rows;
  canvas.style.width = `${cols * cell}px`;
  canvas.style.height = `${rows * cell}px`;
  const context = canvas.getContext("2d");
  const image = context.createImageData(cols, rows);
  draw((left, top, width, height, { color, density }) => {
    for (let x = Math.max(0, left); x < Math.min(cols, left + width); x++) {
      const rgb = color ?? BLUE.map((from, i) => from + ((PURPLE[i] - from) * x) / cols);
      for (let y = Math.max(0, top); y < Math.min(rows, top + height); y++) {
        if (threshold(x, y) >= density) continue;
        const at = (y * cols + x) * 4;
        image.data.set(rgb, at);
        image.data[at + 3] = 255;
      }
    }
  });
  context.putImageData(image, 0, 0);
  return canvas;
}

export function swatch(fill) {
  const canvas = el("canvas", { className: "swatch", ariaHidden: "true" });
  return paint(canvas, 4, 4, 3, (rect) => rect(0, 0, 4, 4, fill));
}

export function sparkline(values, fill) {
  const cols = 48;
  const rows = 12;
  const bins = Math.min(24, values.length);
  const sums = Array(bins).fill(0);
  values.forEach((value, i) => (sums[Math.floor((i * bins) / values.length)] += value));
  const max = Math.max(...sums);
  return paint(el("canvas", { ariaHidden: "true" }), cols, rows, 2, (rect) => {
    sums.forEach((sum, i) => {
      if (!sum) return;
      const height = Math.max(1, Math.round((sum / max) * rows));
      const left = Math.floor((i * cols) / bins);
      rect(left, rows - height, Math.max(1, Math.floor(cols / bins) - 1), height, fill);
    });
  });
}

/** One full-width bar split by share. */
export function shareBar(segments, label) {
  const canvas = el("canvas", { role: "img", ariaLabel: label });
  const host = el("div", {}, canvas);
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  onWidth(host, (width) => {
    const cols = Math.floor(width / 4);
    paint(canvas, cols, 8, 4, (rect) => {
      let sum = 0;
      for (const { value, fill } of segments) {
        const left = Math.round((sum / total) * cols);
        sum += value;
        const right = Math.round((sum / total) * cols);
        rect(left, 0, right - left - (right < cols ? 1 : 0), 8, fill);
      }
    });
  });
  return host;
}

/** Calls back with the element's width, now and whenever it changes. */
function onWidth(element, callback) {
  let last = 0;
  new ResizeObserver(([entry]) => {
    const width = Math.floor(entry.contentRect.width);
    if (!width || width === last) return;
    last = width;
    callback(width);
  }).observe(element);
}

/** A round step that splits `max` into two to four parts. */
function niceStep(max) {
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  return power * [1, 2, 2.5, 5, 10].find((factor) => factor * power >= rough);
}

/**
 * Stacked bars.
 * - buckets: [{ label, title }]
 * - series: [{ name, fill, values }], drawn bottom to top
 * - axis, format: turn a value into text, for the axis and the tooltip
 * - share: values are parts of 1, so the axis is fixed and there's no total
 */
export function barChart({ label, buckets, series, axis, format, share = false }) {
  const count = buckets.length;
  const totals = buckets.map((_, i) => series.reduce((sum, { values }) => sum + values[i], 0));
  const highest = share ? 1 : Math.max(...totals);
  const step = share ? 0.25 : highest ? niceStep(highest) : 1;
  const lines = Math.max(1, Math.ceil(highest / step - 1e-9));
  const max = lines * step;

  const canvas = el("canvas", { role: "img", ariaLabel: label });
  const tip = el("div", { className: "tip", hidden: true });
  const plot = el("div", { className: "plot" }, canvas, tip);
  const chart = el("div", { className: "chart" }, plot);

  for (let line = 0; line <= lines; line++) {
    const tick = el("span", { className: "tick y", textContent: axis(line * step) });
    tick.style.top = `${100 - (line / lines) * 100}%`;
    plot.append(tick);
  }

  let width = 0;
  let hovered = -1;
  /** Edges of the hovered band, as fractions of the plot's width. */
  let band = [0, 0];

  function draw() {
    const cell = width / count < 12 ? 2 : 4;
    const cols = Math.floor(width / cell);
    const rows = (ROW_COUNT * 4) / cell;
    const slot = Math.floor(cols / count);
    const gap = slot < 3 ? 0 : Math.max(1, Math.round(slot * 0.15));
    const bar = Math.max(1, slot - gap);
    const left = (i) => Math.floor((i * cols) / count);
    paint(canvas, cols, rows, cell, (rect) => {
      if (hovered >= 0) {
        // The gap on both sides too, so it shows around a full-height bar.
        const start = left(hovered) - gap;
        const size = bar + 2 * gap;
        rect(start, 0, size, rows, HOVER);
        band = [start, start + size].map((x) => (x * cell) / width);
      }
      for (let line = 0; line <= lines; line++) {
        const y = Math.min(rows - 1, Math.round(rows - (line / lines) * rows));
        for (let x = 0; x < cols; x += 4) rect(x, y, 1, 1, GRID);
      }
      for (let i = 0; i < count; i++) {
        if (!totals[i]) continue;
        const height = (value) => Math.max(1, Math.round((value / max) * rows));
        const top = height(totals[i]);
        let sum = 0;
        let base = 0;
        for (const { values, fill } of series) {
          if (!values[i]) continue;
          sum += values[i];
          const next = Math.min(top, height(sum));
          const parted = next < top && next - base > 2 ? 1 : 0;
          rect(left(i), rows - next, bar, next - base, BLANK);
          rect(left(i), rows - next + parted, bar, next - base - parted, fill);
          base = next;
        }
      }
    });
  }

  function hover(i) {
    if (i === hovered) return;
    hovered = i;
    draw();
    tip.hidden = i < 0;
    if (i < 0) return;
    const rows = series.filter(({ values }) => values[i]);
    const list = el("dl", {});
    // Listed top to bottom, as stacked.
    for (const { name, fill, values } of rows.toReversed()) {
      list.append(el("div", {}, swatch(fill), el("dt", {}, name), el("dd", {}, format(values[i]))));
    }
    if (!share && rows.length !== 1) {
      list.append(el("div", {}, el("dt", {}, "Total"), el("dd", {}, format(totals[i]))));
    }
    tip.replaceChildren(el("div", {}, buckets[i].title), list);
    const right = i >= count / 2;
    tip.style.left = right ? "" : `${band[1] * 100}%`;
    tip.style.right = right ? `${(1 - band[0]) * 100}%` : "";
  }

  const track = (event) => {
    const x = event.clientX - plot.getBoundingClientRect().left;
    hover(Math.min(count - 1, Math.max(0, Math.floor((x / width) * count))));
  };
  plot.addEventListener("pointermove", track);
  plot.addEventListener("pointerdown", track);
  plot.addEventListener("pointerleave", () => hover(-1));

  onWidth(plot, (next) => {
    width = next;
    draw();
    for (const tick of plot.querySelectorAll(".tick.x")) tick.remove();
    const every = Math.ceil(count / Math.max(1, Math.floor(width / 110)));
    for (let i = count - 1; i >= 0; i -= every) {
      const tick = el("span", { className: "tick x", textContent: buckets[i].label });
      const center = ((i + 0.5) / count) * width;
      tick.style.left = `${Math.min(width - 28, Math.max(28, center))}px`;
      plot.append(tick);
    }
  });
  return chart;
}
