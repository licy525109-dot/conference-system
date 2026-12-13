// A local digit matcher for a tightly cropped WPS page counter, never a full screen.
const COLS = 14, ROWS = 20;
type Gray = { width: number; height: number; ink: Uint8Array };
type Glyph = { pixels: Float32Array; aspect: number; height: number; top: number };
type Sample = Glyph & { char: string };
let templates: Sample[] | undefined;

// Estimate background from the dominant brightness/alpha bin. Alpha also lets us
// read transparent canvas crops without assuming black or white as the matte.
function grayscale({ width, height, data }: ImageData): Gray | null {
  const n = width * height;
  if (width < 8 || height < 8 || n > 512 * 1024 || data.length !== 4 * n) return null;
  const ink = new Uint8Array(n);
  const histogram = new Uint32Array(1024);
  let mode = 0;
  for (let i = 0; i < n; i++) {
    const j = i * 4, alpha = data[j + 3];
    ink[i] = ((data[j] + 2 * data[j + 1] + data[j + 2]) * alpha) / 1020;
    const key = ((alpha >> 3) << 5) | (ink[i] >> 3);
    if (++histogram[key] > histogram[mode]) mode = key;
  }
  const bg = (mode & 31) * 8 + 4, alpha = (mode >> 5) * 8 + 4;
  const distribution = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    ink[i] = Math.max(Math.abs(ink[i] - bg), Math.abs(data[4 * i + 3] - alpha));
    distribution[ink[i]]++;
  }
  let peak = 255, count = 0;
  while (peak && (count += distribution[peak]) < Math.max(6, n * 0.005)) peak--;
  if (peak < 40) return null;
  for (let i = 0; i < n; i++) ink[i] = Math.min(255, Math.max(0, (ink[i] - 8) * 255 / (peak - 8)));
  return { width, height, ink };
}

// Scale each ink rectangle independently while preserving antialiased edges.
function glyph(image: Gray, from: number, to: number): Glyph | null {
  const { ink, width, height } = image;
  let left = to, right = from, top = height, bottom = 0;
  for (let y = 0; y < height; y++) {
    for (let x = from; x < to; x++) if (ink[y * width + x] >= 76) {
      left = Math.min(x, left); right = Math.max(x + 1, right);
      top = Math.min(y, top); bottom = Math.max(y + 1, bottom);
    }
  }
  const w = right - left, h = bottom - top;
  if (h < 7 || w < 2 || w > h * 1.1 || w < h * 0.11) return null;
  const pixels = new Float32Array(COLS * ROWS);
  let norm = 0;
  for (let y = 0; y < ROWS; y++) {
    const fy = top + ((y + 0.5) * h / ROWS) - 0.5, y0 = Math.max(top, Math.floor(fy)), y1 = Math.min(bottom - 1, y0 + 1);
    const dy = Math.max(0, fy - y0);
    for (let x = 0; x < COLS; x++) {
      const fx = left + ((x + 0.5) * w / COLS) - 0.5, x0 = Math.max(left, Math.floor(fx)), x1 = Math.min(right - 1, x0 + 1);
      const dx = Math.max(0, fx - x0);
      const value = (1 - dy) * ((1 - dx) * ink[y0 * width + x0] + dx * ink[y0 * width + x1])
        + dy * ((1 - dx) * ink[y1 * width + x0] + dx * ink[y1 * width + x1]);
      pixels[y * COLS + x] = value;
      norm += value * value;
    }
  }
  if (!norm) return null;
  norm = Math.sqrt(norm);
  for (let i = 0; i < pixels.length; i++) pixels[i] /= norm;
  return { pixels, aspect: w / h, height: h, top };
}

function buildTemplates(): Sample[] {
  if (typeof document === "undefined") return [];
  const canvas = document.createElement("canvas");
  const alphabet = "0123456789/";
  const fonts = ["Arial", '"Microsoft YaHei", sans-serif', '"PingFang SC", sans-serif', "system-ui", '"Helvetica Neue", sans-serif'];
  const cell = 48;
  canvas.width = cell * alphabet.length;
  canvas.height = cell;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  const samples: Sample[] = [];
  for (const font of fonts) for (const weight of [400, 700]) for (const size of [14, 34]) {
    ctx.clearRect(0, 0, canvas.width, cell);
    ctx.font = weight + " " + size + "px " + font;
    for (let i = 0; i < alphabet.length; i++) ctx.fillText(alphabet[i], cell * i + 5, 36);
    const image = grayscale(ctx.getImageData(0, 0, canvas.width, cell));
    if (!image) continue;
    for (let i = 0; i < alphabet.length; i++) {
      const sample = glyph(image, cell * i, cell * (i + 1));
      if (sample) samples.push({ ...sample, char: alphabet[i] });
    }
  }
  return samples;
}

function match(input: Glyph) {
  const scores = new Map<string, number>();
  for (const sample of templates ??= buildTemplates()) {
    let score = -0.3 * Math.abs(sample.aspect - input.aspect);
    for (let i = 0; i < input.pixels.length; i++) score += input.pixels[i] * sample.pixels[i];
    if (score > (scores.get(sample.char) ?? 0)) scores.set(sample.char, score);
  }
  const [[char, best] = ["", 0], [, second] = ["", 0]] = [...scores].sort((a, b) => b[1] - a[1]);
  return { char, best, gap: best - second };
}

// A cut between adjacent columns costs the strongest stroke crossing it.
// This separates digits touching the slash even when no column is entirely blank.
function boundaries({ ink, width, height }: Gray) {
  const cost = new Uint8Array(width + 1);
  const strength = new Uint8Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      strength[x] = Math.max(strength[x], ink[i]);
      if (x) cost[x] = Math.max(cost[x], Math.min(ink[i - 1], ink[i]));
    }
  }
  return { cost, strength };
}

function regions(image: Gray, cuts: ReturnType<typeof boundaries>, threshold: number) {
  const boxes = [];
  let from = 0;
  for (let x = 1; x <= image.width; x++) {
    if (cuts.cost[x] >= threshold) continue;
    if (x - from >= 2 || cuts.strength[from] >= threshold) boxes.push([from, x]);
    from = x;
  }
  return boxes;
}

export function readWpsCounter(image: ImageData): { page: number; total: number } | null {
  const gray = grayscale(image);
  if (!gray) return null;
  const cuts = boundaries(gray);
  const seen = new Set<string>();
  for (const threshold of [58, 82, 105, 132, 164, 190, 214, 241, 253]) {
    const boxes = regions(gray, cuts, threshold);
    if (boxes.length < 3 || boxes.length > 9) continue;
    const key = boxes.join(";");
    if (seen.has(key)) continue;
    seen.add(key);
    let text = "";
    for (const [left, right] of boxes) {
      const shape = glyph(gray, left, right);
      if (!shape) break;
      const result = match(shape);
      if (result.best < 0.82 || result.gap < 0.018) break;
      text += result.char;
    }
    if (text.length !== boxes.length || !/^\d{1,4}\/\d{1,4}$/.test(text)) continue;
    const [page, total] = text.split("/").map(Number);
    if (page > 0 && page <= total) return { page, total };
  }
  return null;
}
