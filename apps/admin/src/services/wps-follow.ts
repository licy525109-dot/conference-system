export interface PageReading { page: number; total: number }
export interface SlideTarget extends PageReading {
  sid: string; itemId: string; basePages: number; speaker: string; title: string;
}

export interface Region { x: number; y: number; width: number; height: number }

export function orderedPages(files: File[]) {
  const entries = files.map(file => {
    const match = file.name.match(/(\d+)[^\d.]*\.(?:png|jpe?g)$/i);
    if (!match) throw new Error("请选择按页码编号的 JPG 或 PNG 图片，例如 1.png、2.png。");
    return { file, page: Number(match[1]) };
  }).sort((a, b) => a.page - b.page);
  if (!entries.length || entries.length > 9999 || entries.some(({ page }, i) => page !== i + 1)) {
    throw new Error("请从第 1 页开始选择全部图片，不要遗漏或重复页码。");
  }
  return entries.map(({ file }) => file);
}

// Only keep downsampled pixel signatures in memory. Never serialise the slide or capture.
export function createSlideMatcher() {
  const canvas = document.createElement("canvas");
  const w = canvas.width = 48, h = canvas.height = 27;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  const signatures: Uint8ClampedArray[] = [];
  let ratio = 0;

  function sample(source: CanvasImageSource, box: Region) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, box.x, box.y, box.width, box.height, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  }

  async function add(file: File) {
    const bitmap = await createImageBitmap(file);
    try {
      const { width, height } = bitmap;
      if (!ratio) ratio = width / height;
      if (Math.abs(width / height / ratio - 1) > .02) throw new Error("图片比例不一致，请用同一份演示文稿重新导出。");
      signatures.push(sample(bitmap, { x: 0, y: 0, width, height }));
    } finally { bitmap.close(); }
  }

  function read(video: HTMLVideoElement): PageReading | null {
    if (!signatures.length) return null;
    const vw = video.videoWidth, vh = video.videoHeight;
    const width = Math.min(vw, vh * ratio), height = Math.min(vh, vw / ratio);
    const pixels = sample(video, { x: (vw - width) / 2, y: (vh - height) / 2, width, height });
    // Blackouts and whiteouts are also WPS presenter commands, never infer a slide from them.
    let lightest = 0, darkest = 255;
    for (let j = 0; j < pixels.length; j += 4) {
      const luma = (pixels[j] + pixels[j + 1] + pixels[j + 2]) / 3;
      lightest = Math.max(lightest, luma);
      darkest = Math.min(darkest, luma);
    }
    if (lightest < 12 || darkest > 243) return null;
    let best = Infinity, second = Infinity, page = 0;
    const maxError = w * h * 3 * 14 ** 2;
    for (let i = 0; i < signatures.length; i++) {
      const ref = signatures[i];
      let error = 0;
      for (let j = 0; j < pixels.length; j += 4) {
        error += (pixels[j] - ref[j]) ** 2 + (pixels[j + 1] - ref[j + 1]) ** 2 + (pixels[j + 2] - ref[j + 2]) ** 2;
        if (error >= second || error > maxError * 3) break;
      }
      if (error < best) {
        second = best;
        best = error;
        page = i + 1;
      } else second = Math.min(second, error);
    }
    // Repeated/near-identical slides, transitional frames and unrelated windows must not advance.
    if (best > maxError || second < best * 1.8 + w * h * 3 * 2 ** 2) return null;
    return { page, total: signatures.length };
  }
  return { add, read };
}
