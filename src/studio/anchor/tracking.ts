import type { CameraState } from "../framing/aim.ts";
import type { Point } from "../framing/composition.ts";

// Optical motion is measured in raw (unmirrored) preview pixels. One unit
// of x and y represents the same angle. Only the view flips for selfies.
export type Size = { w: number; h: number };
export type Axis = NonNullable<CameraState["axis"]>;
export type Transform = { a: number; b: number; x: number; y: number };
export const identity: Transform = { a: 1, b: 0, x: 0, y: 0 };
export const scaleOf = (m: Transform) => Math.hypot(m.a, m.b);
export const center = ({ w, h }: Size) => ({ x: w / 2, y: h / 2 });
export const apply = (m: Transform, p: Point) => ({
  x: m.a * p.x - m.b * p.y + m.x,
  y: m.b * p.x + m.a * p.y + m.y,
});
export function compose(m: Transform, n: Transform): Transform {
  return { ...apply(m, n), a: m.a * n.a - m.b * n.b, b: m.b * n.a + m.a * n.b };
}
export function around(p: Point, to: Point, a: number, b = 0): Transform {
  return { a, b, x: to.x - a * p.x + b * p.y, y: to.y - b * p.x - a * p.y };
}

const dot = (v: number[], u: number[]) =>
  v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
// Project the optical axis and roll from vectors, so crossing north or
// holding the phone upright never causes an Euler-angle discontinuity.
export function rotation(from: Axis, to: Axis, size: Size) {
  const c = center(size);
  const depth = dot(from.forward, to.forward);
  if (depth < 0.36 || from.rotation !== to.rotation) return;
  const f = Math.max(size.w, size.h) / (2 * Math.tan((33 * Math.PI) / 180));
  const p = {
    x: c.x + (f * dot(from.forward, to.right)) / depth,
    y: c.y - (f * dot(from.forward, to.up)) / depth,
  };
  const angle = Math.atan2(
    dot(from.up, to.right) - dot(from.right, to.up),
    dot(from.up, to.up) + dot(from.right, to.right),
  );
  return around(c, p, Math.cos(angle) / depth, Math.sin(angle) / depth);
}

export function gray(data: Uint8ClampedArray) {
  const mono = new Uint8Array(data.length / 4);
  for (let i = 0, j = 0; i < data.length; i += 4, j++)
    mono[j] = (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10;
  return mono;
}
type Feature = Point & { patch: Float32Array };
type Link = { src: Point; dst: Point };
const radius = 3,
  side = radius * 2 + 1,
  count = side * side;

// Retain small zero-mean, unit-length patches at distributed background
// corners. Never update them from a later frame or a moving person's pose.
export function features(
  mono: Uint8Array,
  size: Size,
  exclude: (p: Point) => boolean,
) {
  const { w, h } = size,
    points: Feature[] = [];
  const step = Math.max(12, Math.ceil(Math.max(w, h) / 15));
  for (let row = 5; row < h - 5; row += step)
    for (let col = 5; col < w - 5; col += step) {
      let best = 520,
        bx = 0,
        by = 0;
      for (let y = row; y < Math.min(h - 5, row + step); y += 2)
        for (let x = col; x < Math.min(w - 5, col + step); x += 2) {
          if (exclude({ x, y })) continue;
          let xx = 0,
            yy = 0,
            xy = 0;
          for (let j = -2; j <= 2; j++)
            for (let i = -2; i <= 2; i++) {
              const k = (y + j) * w + x + i,
                dx = mono[k + 1] - mono[k - 1],
                dy = mono[k + w] - mono[k - w];
              xx += dx * dx;
              yy += dy * dy;
              xy += dx * dy;
            }
          const score = (xx * yy - xy * xy) / (xx + yy + 1);
          if (
            score > best &&
            !points.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < 36)
          ) {
            best = score;
            bx = x;
            by = y;
          }
        }
      if (!bx) continue;
      const patch = new Float32Array(count);
      let sum = 0,
        k = 0,
        norm = 0;
      for (let j = -radius; j <= radius; j++)
        for (let i = -radius; i <= radius; i++)
          sum += patch[k++] = mono[(by + j) * w + bx + i];
      for (let i = 0; i < count; i++) {
        patch[i] -= sum / count;
        norm += patch[i] ** 2;
      }
      if (norm < count * 24) continue;
      for (let i = 0; i < count; i++) patch[i] /= Math.sqrt(norm);
      points.push({ x: bx, y: by, patch });
    }
  return points;
}

function locate(
  frame: Uint8Array,
  size: Size,
  points: Feature[],
  prediction: Transform,
  range: number,
) {
  const { w, h } = size;
  const links: Link[] = [];
  const offsets = new Int32Array(count);
  let k = 0,
    margin = 0;
  for (let j = -radius; j <= radius; j++)
    for (let i = -radius; i <= radius; i++) {
      const x = Math.round(prediction.a * i - prediction.b * j),
        y = Math.round(prediction.b * i + prediction.a * j);
      offsets[k++] = y * w + x;
      margin = Math.max(margin, Math.abs(x), Math.abs(y));
    }
  for (const source of points) {
    const guess = apply(prediction, source),
      px = Math.round(guess.x),
      py = Math.round(guess.y);
    // An edge feature that has left the field of view cannot vote for a
    // similar looking edge inside it. This matters when walking forward.
    if (
      px < margin - 1 ||
      px > w - margin ||
      py < margin - 1 ||
      py > h - margin
    )
      continue;
    const left = Math.max(margin, px - range),
      right = Math.min(w - margin - 1, px + range);
    const top = Math.max(margin, py - range),
      bottom = Math.min(h - margin - 1, py + range);
    let best = 0.79,
      x0 = 0,
      y0 = 0;
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) {
        const pos = y * w + x;
        let sum = 0,
          norm = 0,
          product = 0;
        for (let i = 0; i < count; i++) {
          const v = frame[pos + offsets[i]];
          sum += v;
          norm += v * v;
          product += v * source.patch[i];
        }
        const variance = norm - (sum * sum) / count;
        if (variance < 16 * count) continue;
        const similarity =
          product / Math.sqrt(variance) -
          0.00065 * ((x - px) ** 2 + (y - py) ** 2);
        if (similarity > best) {
          best = similarity;
          x0 = x;
          y0 = y;
        }
      }
    if (best > 0.79) links.push({ src: source, dst: { x: x0, y: y0 } });
  }
  return links;
}

function fit(links: Link[], size: Size) {
  const n = links.length;
  if (n < 5) return;
  let votes = 0,
    consensus: Transform | undefined;
  const baseline = Math.min(size.w, size.h) * 0.28;
  const agrees = (m: Transform, { src, dst }: Link) => {
    const dx = m.a * src.x - m.b * src.y + m.x - dst.x,
      dy = m.b * src.x + m.a * src.y + m.y - dst.y;
    return dx * dx + dy * dy <= 2.3 ** 2;
  };
  // Deterministic two-point RANSAC rejects hands, people and reflections.
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const { src: p, dst: q } = links[i],
        { src: s, dst: t } = links[j];
      const x = s.x - p.x,
        y = s.y - p.y,
        u = t.x - q.x,
        v = t.y - q.y;
      const d = x * x + y * y;
      if (d < baseline ** 2) continue;
      const m = around(p, q, (x * u + y * v) / d, (x * v - y * u) / d);
      if (scaleOf(m) < 0.5 || scaleOf(m) > 1.95) continue;
      let hits = 0;
      for (const link of links) if (agrees(m, link)) hits++;
      if (hits > votes) {
        votes = hits;
        consensus = m;
      }
    }
  if (!consensus || votes < Math.max(5, n * 0.43)) return;
  const keep = links.filter((l) => agrees(consensus!, l));
  const mean = (key: keyof Link) => ({
    x: keep.reduce((acc, l) => acc + l[key].x, 0) / votes,
    y: keep.reduce((acc, l) => acc + l[key].y, 0) / votes,
  });
  const p = mean("src"),
    q = mean("dst");
  let ab = 0,
    cross = 0,
    norm = 0;
  for (const { src, dst } of keep) {
    const x = src.x - p.x,
      y = src.y - p.y,
      u = dst.x - q.x,
      v = dst.y - q.y;
    ab += x * u + y * v;
    cross += x * v - y * u;
    norm += x * x + y * y;
  }
  return around(p, q, ab / norm, cross / norm);
}

export function matchScene(
  frame: Uint8Array,
  size: Size,
  points: Feature[],
  prediction: Transform,
  range = 8,
) {
  if (points.length < 5) return;
  const links = locate(frame, size, points, prediction, range);
  return fit(links, size);
}

export type Tracking = "scene" | "motion" | "lost" | "waiting";
export function sceneAnchor(size: Size, points: Feature[], start?: Axis) {
  let last = identity,
    lastAxis = start,
    base = start;
  let seen = -Infinity,
    measured = false,
    retry = 0;
  function estimate(axis?: Axis) {
    if (axis && base && !rotation(base, axis, size)) return;
    if (!lastAxis || !axis) return last;
    const turn = rotation(lastAxis, axis, size);
    return turn && compose(turn, last);
  }
  return {
    maskPerson(inside: (p: Point) => boolean) {
      const rest = points.filter((p) => !inside(apply(last, p)));
      if (rest.length !== points.length) {
        points = rest;
        if (points.length < 5) seen = -Infinity;
      }
    },
    update(frame: Uint8Array, at: number, axis?: Axis) {
      if (axis && !base) lastAxis = base = axis;
      const guess = estimate(axis);
      if (!guess) return;
      const expired = at - seen > 350;
      const original = axis && base ? rotation(base, axis, size) : identity;
      const match =
        matchScene(frame, size, points, guess, expired ? 14 : 9) ??
        (expired && original && ++retry % 3 === 0
          ? matchScene(frame, size, points, original, 13)
          : undefined);
      if (!match) return;
      last = match;
      lastAxis = axis;
      seen = at;
      measured = true;
    },
    view(at: number, axis?: Axis): { motion?: Transform; tracking: Tracking } {
      const estimated = estimate(axis);
      if (!estimated) return { tracking: "lost" };
      if (at - seen < 175) return { motion: estimated, tracking: "scene" };
      if (base && axis) {
        // Keep the last measured scale and translation when the points
        // leave the frame. Only direction is reliable until reacquisition.
        return { motion: estimated, tracking: "motion" };
      }
      return { tracking: measured ? "lost" : "waiting" };
    },
  };
}
