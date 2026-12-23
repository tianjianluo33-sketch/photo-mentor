import type { Target, V } from "../poses/body.ts";

type Screen = NonNullable<Target["screen"]>;

// Keep each row of float pixels aligned to 16 bytes. Unaligned
// widths can abort the WASM graph when it copies a padded mask.
// Resize only the detection canvas, never the photo saved by the user.
export function outlineSize(sourceWidth: number, sourceHeight: number) {
  const scale = Math.min(1, 1280 / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(4, 4 * Math.round((sourceWidth * scale) / 4));
  const height = Math.min(
    1280,
    Math.max(1, Math.round((sourceHeight * width) / sourceWidth)),
  );
  return { width, height };
}

// Walk the exposed edges of a binary matte once, smoothing short spans.
// Skip specks and break at the photograph boundary instead of drawing a
// rectangle through a cropped arm or along the bottom of a half portrait.
export function contour(
  width: number,
  height: number,
  inside: (x: number, y: number) => boolean,
) {
  const s = Math.min(1, 400 / Math.max(width, height)),
    w = Math.round(width * s),
    h = Math.round(height * s);
  if (!w || !h) return "";
  const stride = w + 1,
    edges = new Map<number, number>();
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (inside((x + 0.5) / w, (y + 0.5) / h)) mask[y * w + x] = 1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        j = y * stride + x;
      if (!mask[i]) continue;
      if (!y || !mask[i - w]) edges.set(j, j + 1);
      if (x === w - 1 || !mask[i + 1]) edges.set(j + 1, j + stride + 1);
      if (y === h - 1 || !mask[i + w]) edges.set(j + stride + 1, j + stride);
      if (!x || !mask[i - 1]) edges.set(j + stride, j);
    }
  const parts: string[] = [];
  while (edges.size) {
    let k = edges.keys().next().value!;
    const loop: number[] = [];
    while (edges.has(k)) {
      loop.push(k);
      const next = edges.get(k)!;
      edges.delete(k);
      k = next;
    }
    if (loop.length < 24) continue;
    let connected = false;
    for (let i = 0; i < loop.length + 4; i += 4) {
      let x = 0,
        y = 0;
      for (let n = 0; n < 7; n++) {
        const id = loop[(i + n) % loop.length];
        x += id % stride;
        y += Math.floor(id / stride);
      }
      if (x < 4 || y < 4 || x > 7 * w - 4 || y > 7 * h - 4) {
        connected = false;
        continue;
      }
      parts.push(
        (connected ? "L" : "M") +
          ((x * width) / (7 * w)).toFixed(1) +
          " " +
          ((y * height) / (7 * h)).toFixed(1),
      );
      connected = true;
    }
  }
  return parts.join("");
}

export function fromMask(
  screen: Screen,
  mask: {
    width: number;
    height: number;
    getAsFloat32Array: () => Float32Array;
  },
) {
  const pixels = mask.getAsFloat32Array(),
    { width: w, height: h } = mask;
  return contour(
    screen.width,
    screen.height,
    (x, y) => pixels[Math.floor(y * h) * w + Math.floor(x * w)] > 0.52,
  );
}

// Plans have no source image. Outline the union of tapered body sections.
// Omit unobserved limbs rather than inferring extra arms behind a subject.
export function outlineFor(screen: Screen) {
  if (screen.outline) return screen.outline;
  const { width, height, image: b, radius: r } = screen;
  const k = Math.min(1, 400 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * k));
  canvas.height = Math.max(1, Math.round(height * k));
  const ctx = canvas.getContext("2d")!;
  ctx.scale(canvas.width / width, canvas.height / height);
  function ellipse(p: V, rx: number, ry = rx) {
    ctx!.beginPath();
    ctx!.ellipse(p[0], p[1], rx, ry, 0, 0, Math.PI * 2);
    ctx!.fill();
  }
  function limb(p: V | undefined, q: V | undefined, s: number, e: number) {
    if (!p || !q) return;
    const angle = Math.atan2(q[1] - p[1], q[0] - p[0]),
      x = Math.sin(angle) * r,
      y = -Math.cos(angle) * r;
    ctx!.beginPath();
    ctx!.moveTo(p[0] + x * s, p[1] + y * s);
    ctx!.lineTo(q[0] + x * e, q[1] + y * e);
    ctx!.lineTo(q[0] - x * e, q[1] - y * e);
    ctx!.lineTo(p[0] - x * s, p[1] - y * s);
    ctx!.fill();
    ellipse(p, r * s);
    ellipse(q, r * e);
  }
  const neck = b.neck!;
  if (b.head) {
    ellipse(b.head, r, 1.27 * r);
    limb(b.head, neck, 0.43, 0.58);
  }
  const mid = b.hip ?? b.chest ?? ([neck[0], neck[1] + r * 5, 0] as V);
  const across = Math.hypot(b.ls![0] - b.rs![0], b.ls![1] - b.rs![1]);
  const waist: V = [
    neck[0] * 0.4 + mid[0] * 0.6,
    neck[1] * 0.4 + mid[1] * 0.6,
    0,
  ];
  limb(neck, waist, Math.max(1.1, Math.min(1.85, (0.42 * across) / r)), 1.34);
  limb(waist, mid, 1.34, b.hip ? 1.82 : 1.48);
  for (const side of ["l", "r"] as const) {
    const a = b[`${side}s`],
      e = b[`${side}e`],
      w = b[`${side}w`];
    limb(neck, a, 0.95, 0.65);
    limb(a, e, 0.67, 0.46);
    limb(e, w, 0.47, 0.29);
    if (w && e) ellipse(w, r * 0.38, r * 0.55);
    const hip = b[`${side}h`],
      knee = b[`${side}k`],
      ankle = b[`${side}a`];
    limb(hip, knee, 0.91, 0.56);
    limb(knee, ankle, 0.57, 0.33);
    if (ankle && knee)
      ellipse([ankle[0], ankle[1] + 0.3 * r, 0], r * 0.51, r * 0.46);
  }
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return contour(
    width,
    height,
    (x, y) =>
      pixels[
        4 *
          (Math.floor(y * canvas.height) * canvas.width +
            Math.floor(x * canvas.width)) +
          3
      ] > 120,
  );
}
