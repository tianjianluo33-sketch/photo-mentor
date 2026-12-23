import type { Target, Joint } from "../poses/body.ts";
import type { Point } from "../framing/composition.ts";
import {
  apply,
  center,
  scaleOf,
  type Size,
  type Transform,
} from "./tracking.ts";

export type Screen = NonNullable<Target["screen"]>;
export type Landmark = Point & { visibility?: number; presence?: number };
export type Direction = "left" | "right" | "up" | "down";
export type Cue = { text: string; arrow?: Direction; aligned?: boolean };
export type Placement = { x: number; y: number; zoom: number; mirror: boolean };
export const home: Placement = { x: 0, y: 0, zoom: 1, mirror: false };

export function fitScreen(screen: Screen, size: Size, adjust: Placement) {
  const { width, height } = screen,
    { w, h } = size;
  const scale = Math.min(w / width, h / height) * adjust.zoom;
  const x = (w - width * scale) / 2 + w * adjust.x,
    y = (h - height * scale) / 2 + h * adjust.y;
  const sign = adjust.mirror ? -1 : 1;
  const map = ([u, v]: number[]): Point => ({
    x: x + scale * (sign === 1 ? u : width - u),
    y: y + scale * v,
  });
  const joints: Partial<Record<Joint, Point>> = {};
  for (const [name, p] of Object.entries(screen.image))
    joints[name as Joint] = map(p);
  const points = Object.values(joints);
  const r = screen.radius * scale;
  const left = Math.min(...points.map((p) => p.x)) - r * 0.95;
  const right = Math.max(...points.map((p) => p.x)) + r * 0.95;
  const top = Math.min(...points.map((p) => p.y)) - r * 1.3;
  const bottom = joints.hip ? Math.max(...points.map((p) => p.y)) + r * 1.4 : h;
  return {
    joints,
    radius: r,
    transform:
      "translate(" +
      (x + (sign === 1 ? 0 : width * scale)) +
      " " +
      y +
      ") scale(" +
      scale * sign +
      " " +
      scale +
      ")",
    exclude: (p: Point) => {
      if (p.y < top - 4 || p.y > bottom + 4) return false;
      if (
        joints.head &&
        p.y < joints.neck!.y - r &&
        ![joints.lw, joints.rw, joints.le, joints.re].some(
          (q) => q && q.y < joints.neck!.y,
        )
      )
        return Math.abs(p.x - joints.head.x) < 1.24 * r + 4;
      return p.x > left - 3 && p.x < right + 3;
    },
  };
}
export type Layout = ReturnType<typeof fitScreen>;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (p: Point, q: Point) => ({
  x: (p.x + q.x) / 2,
  y: (p.y + q.y) / 2,
});
const visible = (p?: Landmark): p is Landmark =>
  !!p &&
  Number.isFinite(p.x + p.y) &&
  (p.visibility ?? 1) > 0.54 &&
  (p.presence ?? 1) > 0.48 &&
  p.x >= 0 &&
  p.x <= 1 &&
  p.y >= 0 &&
  p.y <= 1;

// A person may be standing outside the desired pose when the lock is
// created. Avoid using their hair, clothes or face as background detail.
export function foreground(people: Landmark[][], size: Size) {
  const boxes = people.flatMap((person) => {
    if (!visible(person[11]) || !visible(person[12])) return [];
    const points = person.filter(visible);
    const shoulder =
      Math.max(0.1, Math.abs(person[11].x - person[12].x)) * size.w;
    const x = points.map((p) => p.x * size.w),
      y = points.map((p) => p.y * size.h);
    const head = person.slice(0, 11).filter(visible);
    const crown = Math.min(...head.map((p) => p.y * size.h));
    const raised = person
      .slice(13, 23)
      .some((p) => visible(p) && p.y < Math.max(person[11].y, person[12].y));
    const bottom =
      visible(person[27]) && visible(person[28])
        ? Math.max(...y) + 0.35 * shoulder
        : size.h;
    return [
      {
        left: Math.min(...x) - 0.25 * shoulder - 3,
        right: Math.max(...x) + 0.25 * shoulder + 3,
        top: Math.min(...y) - shoulder * 0.53 - 3,
        hair:
          !raised && head.length
            ? {
                x: (head.reduce((v, p) => v + p.x, 0) * size.w) / head.length,
                to:
                  Math.min(person[11].y, person[12].y) * size.h -
                  shoulder * 0.27,
                from: crown - shoulder * 0.52 - 3,
                width: shoulder * 0.49 + 4,
              }
            : undefined,
        bottom,
      },
    ];
  });
  return (p: Point) =>
    boxes.some((b) =>
      b.hair && p.y < b.hair.to
        ? p.y >= b.hair.from && Math.abs(p.x - b.hair.x) < b.hair.width
        : p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom,
    );
}

export function cameraCue(
  m: Transform,
  size: Size,
  front: boolean,
): Cue | undefined {
  const c = center(size),
    target = apply(m, c);
  const x = ((target.x - c.x) / size.w) * (front ? -1 : 1),
    y = (target.y - c.y) / size.h;
  if (Math.max(Math.abs(x), Math.abs(y)) > 0.034) {
    if (Math.abs(x) > Math.abs(y))
      return x > 0
        ? { text: "镜头向右转", arrow: "right" }
        : { text: "镜头向左转", arrow: "left" };
    return y > 0
      ? { text: "镜头往下压", arrow: "down" }
      : { text: "镜头往上抬", arrow: "up" };
  }
  if (Math.abs(Math.atan2(m.b, m.a)) > 0.085) return { text: "把手机扶正" };
  if (scaleOf(m) > 1.085) return { text: "手机后退一点" };
  if (scaleOf(m) < 0.915) return { text: "手机靠近一点" };
}

// Always compare the raw camera landmarks with the same raw projection.
// The view mirror and the optional user-requested pose flip are independent.
export function personCue(
  people: Landmark[][],
  layout: Layout,
  m: Transform,
  size: Size,
  front: boolean,
  flipped: boolean,
): Cue {
  const { joints: j, radius } = layout;
  const pixel = (p: Point) => ({ x: p.x * size.w, y: p.y * size.h });
  const candidates = people.filter((p) => visible(p[11]) && visible(p[12]));
  if (!candidates.length) return { text: "请站进轮廓" };
  if (candidates.length > 1) return { text: "请让一人入镜" };
  const p = candidates[0],
    l = pixel(p[11]),
    r = pixel(p[12]);
  const at = mean(l, r),
    goal = apply(m, j.neck!);
  const dx = (goal.x - at.x) * (front ? -1 : 1),
    dy = goal.y - at.y;
  const unit = radius * scaleOf(m);
  if (Math.abs(dx) > Math.max(0.046 * size.w, 0.49 * unit))
    return dx > 0
      ? { text: "人往画面右移", arrow: "right" }
      : { text: "人往画面左移", arrow: "left" };
  const width = distance(l, r),
    wanted = distance(j.ls!, j.rs!) * scaleOf(m);
  if (j.head) {
    const pair =
      visible(p[7]) && visible(p[8])
        ? [7, 8]
        : visible(p[2]) && visible(p[5])
          ? [2, 5]
          : undefined;
    const head = pair
      ? mean(pixel(p[pair[0]]), pixel(p[pair[1]]))
      : visible(p[0])
        ? pixel(p[0])
        : undefined;
    if (!head) return { text: "让脸进入轮廓" };
    const targetHead = apply(m, j.head);
    const headSpan = distance(targetHead, goal);
    const factor = distance(head, at) / Math.max(1, headSpan);
    if (factor > 1.35 && width > wanted * 1.12) return { text: "人后退一点" };
    if (factor < 0.69 && width < wanted * 0.89) return { text: "人靠近一点" };
    if (distance(head, targetHead) > unit * 0.81)
      return { text: "头部对齐轮廓" };
  }
  if (Math.abs(dy) > Math.max(size.h * 0.045, 0.53 * unit))
    return { text: "肩膀对齐轮廓" };
  if (Math.abs(width - wanted) > Math.max(0.36 * wanted, 0.85 * unit))
    return { text: "调整肩膀角度" };
  // A missing hand is not a match, but a hand outside the reference crop
  // must never be invented or required. Mirror swaps anatomical sides once.
  for (const [key, index] of [
    ["lw", 15],
    ["rw", 16],
    ["le", 13],
    ["re", 14],
    ["lk", 25],
    ["rk", 26],
    ["la", 27],
    ["ra", 28],
  ] as const) {
    const point = j[key];
    if (!point) continue;
    const goal = apply(m, point);
    if (goal.x < 0 || goal.y < 0 || goal.x > size.w || goal.y > size.h)
      continue;
    const joint = p[flipped ? index + (index % 2 ? 1 : -1) : index];
    const lower = index >= 25,
      hand = index >= 15 && !lower;
    if (
      !visible(joint) ||
      distance(pixel(joint), goal) >
        Math.max(unit * (lower ? 1.6 : 1.12), size.h * 0.062)
    )
      return {
        text: lower ? "双腿对齐轮廓" : hand ? "手腕对齐轮廓" : "手肘对齐轮廓",
      };
  }
  return { text: "稳住", aligned: true };
}

export function steadiness() {
  let since: number | undefined,
    last = -1,
    checks = 0;
  return (at: number, ok: boolean, observation: number) => {
    if (!ok) {
      since = undefined;
      checks = 0;
      last = -1;
      return 0;
    }
    since ??= at;
    if (last !== observation) {
      last = observation;
      checks++;
    }
    return Math.min(checks >= 3 ? 1 : 0.93, Math.max(0, (at - since) / 550));
  };
}
