// All crop/subject coordinates refer to one unmirrored frame of the visible preview.
// A square in normalized coordinates retains the source camera's aspect ratio.
export type Point = { x: number; y: number };
export type Crop = Point & { size: number };
export const full: Crop = { x: 0, y: 0, size: 1 };
export const center = (box: Crop) => ({
  x: box.x + box.size / 2,
  y: box.y + box.size / 2,
});
export const bound = (n: number, low = 0, high = 1) =>
  Math.max(low, Math.min(high, n));
type Landmark = Point & { visibility?: number; presence?: number };
type Person = { eye: Point; top: number; radius: number; safe: Point[] };
type Meter = { level: number; high: number; detail: number };
export type Study = {
  point: Point;
  box: Crop;
  ev: number;
  kind: "person" | "touch" | "scene" | "detail";
  lowDetail?: boolean;
  people: number;
  headroom?: number;
  level: number;
  clipped: number;
  cost: number;
};

export const candidates: Crop[] = [
  full,
  ...[0.55, 0.68, 0.8, 0.9].flatMap((size) =>
    [0, 0.5, 1].flatMap((v) =>
      [0, 0.5, 1].map((u) => ({ size, x: u * (1 - size), y: v * (1 - size) })),
    ),
  ),
];

function readPeople(landmarks: Landmark[][], aspect: number) {
  const visible = (pt?: Landmark) =>
    pt &&
    (pt.visibility ?? 1) >= 0.58 &&
    (pt.presence ?? 1) >= 0.5 &&
    pt.x >= 0 &&
    pt.x <= 1 &&
    pt.y >= 0 &&
    pt.y <= 1;
  const people: Person[] = [];
  for (const pts of landmarks) {
    const face = [pts[2], pts[5]].filter((p) => visible(p));
    if (!face.length && visible(pts[0])) face.push(pts[0]);
    if (!face.length) continue;
    const eye = {
      x: face.reduce((sum, p) => sum + p.x, 0) / face.length,
      y: face.reduce((sum, p) => sum + p.y, 0) / face.length,
    };
    const span = (a: number, b: number) =>
      visible(pts[a]) && visible(pts[b])
        ? Math.hypot((pts[a].x - pts[b].x) * aspect, pts[a].y - pts[b].y)
        : 0;
    const radius = bound(
      Math.max(span(7, 8) * 0.64, span(2, 5) * 1.35, span(11, 12) * 0.22),
      0.026,
      0.3,
    );
    const top = bound(eye.y - 1.28 * radius);
    // Do not introduce a cut through a visible face, arm, hand, knee or foot.
    const safe = [
      { x: bound(eye.x - radius / aspect), y: top },
      { x: bound(eye.x + radius / aspect), y: bound(eye.y + 1.55 * radius) },
    ];
    for (const i of [
      0, 7, 8, 11, 12, 13, 14, 15, 16, 19, 20, 25, 26, 27, 28, 31, 32,
    ]) {
      if (visible(pts[i])) safe.push({ x: pts[i].x, y: pts[i].y });
    }
    people.push({ eye, top, radius, safe });
  }
  return people.sort((a, b) => b.radius - a.radius);
}

export function survey(
  pixels: Uint8ClampedArray,
  w: number,
  h: number,
  aspect: number,
  landmarks: Landmark[][],
) {
  const people = readPeople(landmarks, aspect);
  const lum = new Float32Array(w * h),
    edge = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const j = i * 4;
    lum[i] =
      0.2126 * pixels[j] + 0.7152 * pixels[j + 1] + 0.0722 * pixels[j + 2];
    if (i >= w && i % w)
      edge[i] = Math.abs(lum[i] - lum[i - 1]) + Math.abs(lum[i] - lum[i - w]);
  }
  function meter(x: number, y: number, width: number, height: number): Meter {
    let count = 0,
      sum = 0,
      high = 0,
      detail = 0;
    for (
      let j = Math.max(0, Math.floor(y * h));
      j < Math.min(h, (y + height) * h);
      j++
    )
      for (
        let i = Math.max(0, Math.floor(x * w));
        i < Math.min(w, (x + width) * w);
        i++
      ) {
        const k = j * w + i;
        count++;
        sum += lum[k];
        detail += edge[k];
        if (lum[k] >= 244) high++;
      }
    return { level: sum / count, high: high / count, detail: detail / count };
  }
  const frames = candidates.map((box) => ({
    box,
    light: meter(box.x, box.y, box.size, box.size),
  }));
  const scene = frames[0].light;
  const keep = people.flatMap((p) => p.safe);
  // A small, isolated area of contrast can be a useful anchor for still life.
  // Ignore diffuse texture, empty backgrounds and long edges (e.g. horizons).
  function isolatedDetail() {
    if (scene.detail < 1.2) return;
    let sum = 0,
      x = 0,
      y = 0,
      xx = 0,
      yy = 0;
    for (let i = 0; i < edge.length; i++) {
      const weight = Math.max(
        0,
        Math.min(120, edge[i]) - Math.max(12, scene.detail * 1.5),
      );
      if (!weight) continue;
      const u = (i % w) / w,
        v = Math.floor(i / w) / h;
      sum += weight;
      x += u * weight;
      y += v * weight;
      xx += u * u * weight;
      yy += v * v * weight;
    }
    if (sum < w * h * 0.45) return;
    x /= sum;
    y /= sum;
    const sx = Math.sqrt(Math.max(0, xx / sum - x * x));
    const sy = Math.sqrt(Math.max(0, yy / sum - y * y));
    if (Math.min(sx, sy) < 0.024 || Math.max(sx, sy) > 0.18) return;
    return { x, y, sx, sy };
  }
  const detail = !people.length ? isolatedDetail() : undefined;
  return function analyze(tap?: Point): Study {
    const face = tap ? undefined : people[0];
    const point = tap ?? face?.eye ?? detail ?? { x: 0.5, y: 0.5 };
    const kind = face ? "person" : tap ? "touch" : detail ? "detail" : "scene";
    const radius = face ? bound(face.radius * 0.74, 0.03, 0.16) : 0.075;
    const subject =
      kind === "scene"
        ? scene
        : meter(
            point.x - radius / aspect,
            point.y - radius,
            (radius * 2) / aspect,
            radius * 2,
          );
    const anchors = [...keep, point];
    if (!tap && detail) {
      const { x, y, sx, sy } = detail;
      anchors.push(
        { x: bound(x - 2 * sx), y: bound(y - 2 * sy) },
        { x: bound(x + 2 * sx), y: bound(y + 2 * sy) },
      );
    }
    const poseCost = (box: Crop, light: Meter) => {
      const { x, y, size: s } = box;
      if (
        anchors.some(
          (p) =>
            p.x < x - 1e-6 ||
            p.x > x + s + 1e-6 ||
            p.y < y - 1e-6 ||
            p.y > y + s + 1e-6,
        )
      )
        return Infinity;
      if (face && y > 0 && (face.top - y) / s < 0.04) return Infinity;
      const px = (point.x - x) / s,
        py = (point.y - y) / s;
      const off = Math.min(
        Math.abs(px - 0.5),
        Math.abs(px - 1 / 3),
        Math.abs(px - 2 / 3),
      );
      const cost = face
        ? Math.abs((face.top - y) / s - 0.115) * 2.4 +
          Math.abs(py - 0.3) * 1.4 +
          off * 1.4 +
          Math.max(0, 0.058 - face.radius / s) * 4
        : kind !== "scene"
          ? off * 1.65 +
            Math.min(
              Math.abs(py - 0.48),
              Math.abs(py - 0.34),
              Math.abs(py - 0.66),
            ) *
              1.8
          : 0;
      // Avoid choosing a tiny crop for a marginal score gain. Without a
      // person or explicit subject only strong edge glare can justify a crop.
      const glare =
        Math.max(0, light.high - 0.035) * (kind === "scene" ? 1.5 : 0.45);
      const loss =
        Math.max(0, scene.detail - light.detail) / Math.max(1, scene.detail);
      return (
        cost + glare + (1 - s) * (kind === "scene" ? 0.6 : 0.38) + loss * 0.18
      );
    };
    let best = full;
    const cost = poseCost(full, scene);
    let minimum = cost;
    for (const { box, light } of frames.slice(1)) {
      const c = poseCost(box, light);
      if (c < minimum) {
        best = box;
        minimum = c;
      }
    }
    if (cost - minimum < 0.095 || (kind === "scene" && scene.detail < 3))
      best = full;
    const ev =
      subject.high > 0.14 || subject.level > 204
        ? -0.6
        : subject.level > 182 || (scene.high > 0.14 && subject.level > 110)
          ? -0.3
          : subject.level < 74 && scene.high < 0.065
            ? 0.6
            : subject.level < 103 && scene.high < 0.12
              ? 0.3
              : 0;
    return {
      box: best,
      point,
      kind,
      ev,
      people: people.length,
      lowDetail: kind === "scene" && scene.detail < 3,
      level: subject.level,
      clipped: scene.high,
      cost,
      headroom: face?.top,
    };
  };
}

export function compareStudy(first: Study, next: Study) {
  if (
    first.kind !== next.kind ||
    first.people !== next.people ||
    first.kind === "touch"
  )
    return "已重新测量";
  const change = first.cost - next.cost;
  if (change > 0.095) return "构图更接近目标";
  if (change < -0.095) return "上次构图更合适";
  if (Math.abs(next.ev) < Math.abs(first.ev)) return "主体曝光改善";
  if (Math.abs(next.ev) > Math.abs(first.ev)) return "注意曝光变化";
  return "变化不明显";
}
