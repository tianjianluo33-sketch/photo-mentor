import type { Motion } from "./plan.ts";

// L/R here are the subject's anatomical sides. Image coordinates are never
// mirrored or rotated by the orbit controls of the separate 3D viewer.
export type V = [number, number, number];
export type Joint =
  | "head"
  | "neck"
  | "chest"
  | "hip"
  | "ls"
  | "le"
  | "lw"
  | "lh"
  | "lk"
  | "la"
  | "rs"
  | "re"
  | "rw"
  | "rh"
  | "rk"
  | "ra";
export type Body = Partial<Record<Joint, V>>;
export type Target = {
  body: Body;
  motion?: Motion;
  label?: "方案动作" | "参考图动作" | "手选姿势" | "AI 推测" | "自拍示意";
  framing?: { x: number; y: number; size: number };
  facing?: V;
  tips: [string, string, string];
  screen?: {
    width: number;
    height: number;
    image: Body;
    radius: number;
    cropped: Joint[];
    // Local, selected-person contour in the same pixels as the joints.
    outline?: string;
  };
};

export const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
export const sub = (a: V, b: V) => add(a, scale(b, -1));
export const mid = (a: V, b: V) => scale(add(a, b), 0.5);
export const length = (a: V) => Math.hypot(...a);
export const unit = (v: V): V => scale(v, 1 / (length(v) || 1));
// A high camera can make a level face appear to point down. Only call out
// a tilt when the camera view and the subject's torso agree on its direction.
export function headTilt(body: Body, facing: V) {
  if (!body.neck || !body.hip)
    return Math.abs(facing[1]) > 0.65 ? facing[1] : 0;
  const up = unit(sub(body.neck, body.hip));
  const tilt = up[0] * facing[0] + up[1] * facing[1] + up[2] * facing[2];
  return Math.sign(tilt) === Math.sign(facing[1])
    ? Math.sign(tilt) * Math.min(Math.abs(tilt), Math.abs(facing[1]))
    : 0;
}
export const degrees = Math.PI / 180;
export function direction(yaw: number, tilt = 0): V {
  const y = yaw * degrees,
    p = tilt * degrees;
  return [Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)];
}

// Ordered from the shoulder midpoint outward. Distances in cm for the display rig.
type Bone = [Joint, Joint, number, V, number];
export const bones: Bone[] = [
  ["neck", "hip", 49, [0, -1, 0], 0],
  ["neck", "chest", 23, [0, -1, 0], 0],
  ["neck", "ls", 18, [1, -0.07, 0], 0],
  ["neck", "rs", 18, [-1, -0.07, 0], 0],
  ["hip", "lh", 10, [1, 0, 0], 0],
  ["hip", "rh", 10, [-1, 0, 0], 0],
  ["lh", "lk", 43, [0.04, -1, 0.02], 0],
  ["rh", "rk", 43, [-0.04, -1, 0.02], 0],
  ["lk", "la", 42, [0, -1, -0.02], 0],
  ["rk", "ra", 42, [0, -1, -0.02], 0],
  ["ls", "le", 30, [0.13, -1, 0], 1],
  ["rs", "re", 30, [-0.13, -1, 0], 1],
  ["le", "lw", 25, [0, -1, 0.15], 1],
  ["re", "rw", 25, [0, -1, 0.15], 1],
  ["neck", "head", 23, [0, 1, 0.1], 2],
];

// Interpolate directions on the unit sphere, including a bend for opposite vectors.
function arc(from: V, to: V, t: number): V {
  const a = unit(from),
    b = unit(to);
  if (t <= 0) return a;
  if (t >= 1) return b;
  const cos = Math.min(
    1,
    Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]),
  );
  if (cos > 0.9999) return a;
  const angle = Math.acos(cos) * t;
  let axis = sub(b, scale(a, cos));
  if (length(axis) < 1e-5)
    axis =
      Math.abs(a[2]) < 0.9
        ? sub([0, 0, 1], scale(a, a[2]))
        : sub([1, 0, 0], scale(a, a[0]));
  return add(scale(a, Math.cos(angle)), scale(unit(axis), Math.sin(angle)));
}

export function atStep(
  target: Target,
  time: number,
  armTimes?: { l: number; r: number },
) {
  const progress = (i: number, at = time) => {
    const x = Math.max(0, Math.min(1, (at - i) / 0.86));
    return x * x * (3 - 2 * x);
  };
  const body: Body = { neck: [0, 0, 0] };
  for (const [from, to, size, initial, step] of bones) {
    const origin = body[from],
      a = target.body[from],
      b = target.body[to];
    if (!origin || !a || !b) continue;
    const delta = sub(b, a);
    if (length(delta) < 1e-6) continue;
    const at =
      step === 1 && armTimes ? armTimes[to.startsWith("l") ? "l" : "r"] : time;
    body[to] = add(
      origin,
      scale(arc(initial, delta, progress(step, at)), size),
    );
  }
  const facing = target.facing && arc([0, 0, 1], target.facing, progress(2));
  return { body, facing };
}

type Landmark = {
  x: number;
  y: number;
  z: number;
  visibility?: number;
  presence?: number;
};
type Detection = { landmarks: Landmark[][]; worldLandmarks: Landmark[][] };
const indices = {
  ls: 11,
  rs: 12,
  le: 13,
  re: 14,
  lw: 15,
  rw: 16,
  lh: 23,
  rh: 24,
  lk: 25,
  rk: 26,
  la: 27,
  ra: 28,
} as const;
const valid = (p: Landmark | undefined) =>
  !!p && [p.x, p.y, p.z].every(Number.isFinite);

function readPerson(
  p: Landmark[],
  w: Landmark[],
  width: number,
  height: number,
) {
  const visible = (i: number, margin = 0, confidence = 0.55) => {
    const pt = p[i];
    return (
      valid(pt) &&
      valid(w[i]) &&
      (pt.visibility ?? 0) >= confidence &&
      (pt.presence ?? 1) >= 0.5 &&
      pt.x >= -margin &&
      pt.x <= 1 + margin &&
      pt.y >= -margin &&
      pt.y <= 1 + margin
    );
  };
  if (!visible(11) || !visible(12)) return;
  const pixel = (i: number): V => [p[i].x * width, p[i].y * height, 0];
  const world = (i: number): V => [w[i].x, -w[i].y, -w[i].z];
  const image: Body = {},
    body: Body = {};
  for (const key of Object.keys(indices) as (keyof typeof indices)[]) {
    const i = indices[key];
    if (!visible(i)) continue;
    image[key] = pixel(i);
    body[key] = world(i);
  }
  // A half portrait can have a clearly visible wrist with an elbow just
  // beyond the edge. Mark those two segments as estimates and clip to the photo.
  const cropped: Joint[] = [];
  for (const [elbow, wrist] of [
    ["le", "lw"],
    ["re", "rw"],
  ] as const) {
    const i = indices[elbow];
    if (image[elbow] || !image[wrist]) continue;
    if (visible(i, 0.24, 0.65)) {
      image[elbow] = pixel(i);
      body[elbow] = world(i);
      cropped.push(elbow);
    } else {
      // A visible wrist can still be a dot without guessing the hidden joint.
      delete body[wrist];
    }
  }
  for (const [parent, child] of [
    ["lh", "lk"],
    ["rh", "rk"],
    ["lk", "la"],
    ["rk", "ra"],
  ] as const) {
    if (!image[parent]) {
      delete image[child];
      delete body[child];
    }
  }
  for (const map of [image, body]) {
    map.neck = mid(map.ls!, map.rs!);
    if (map.lh && map.rh) map.hip = mid(map.lh, map.rh);
  }
  // The 3D mannequin has a short torso for half portraits. Keep this
  // display-only segment out of the photographic alignment overlay.
  if (!body.hip) {
    const axis = sub(body.ls!, body.rs!);
    const down: V = [axis[1], -axis[0], 0];
    body.chest = add(
      body.neck!,
      Math.abs(axis[0]) < 0.08 ? [0, -1, 0] : scale(down, axis[0] > 0 ? 1 : -1),
    );
    for (const joint of ["lh", "rh", "lk", "rk", "la", "ra"] as const)
      delete body[joint];
  }
  if (!image.le && !image.re && !image.hip && !image.lw && !image.rw) return;
  const shoulderWidth = length(sub(image.ls!, image.rs!));
  const torsoHeight = image.hip ? length(sub(image.neck!, image.hip)) : 0;
  const scalePx = maxSpan(shoulderWidth, torsoHeight);
  if (scalePx < Math.min(width, height) * 0.055) return;
  let facing: V | undefined;
  const ears = visible(7) && visible(8),
    eyes = visible(2) && visible(5);
  let radius = scalePx * 0.24;
  if (ears || eyes || visible(0)) {
    const head = ears
      ? mid(pixel(7), pixel(8))
      : eyes
        ? mid(pixel(2), pixel(5))
        : pixel(0);
    if (ears) radius = Math.max(radius, 0.61 * length(sub(pixel(7), pixel(8))));
    radius = Math.min(
      radius,
      Math.min(width, height) * 0.29,
      0.66 * length(sub(head, image.neck!)),
    );
    image.head = add(head, [
      0,
      ears ? -radius * 0.13 : eyes ? 0 : -radius * 0.3,
      0,
    ]);
    body.head = ears
      ? mid(world(7), world(8))
      : eyes
        ? mid(world(2), world(5))
        : world(0);
    if (visible(0) && ears) {
      const gaze = sub(world(0), body.head);
      if (length(gaze) > 0.02) facing = unit(gaze);
      // Profiles collapse in monocular depth. A nose outside the projected
      // ear span is stronger evidence for yaw than a nearly frontal estimate.
      if (facing && facing[2] > 0 && radius > 1) {
        const offset = (pixel(0)[0] - head[0]) / radius;
        if (Math.abs(offset) > 0.48 && Math.abs(facing[0]) < 0.45) {
          const yaw =
            Math.sign(offset) * Math.min(1.35, Math.abs(offset) * 1.38);
          const level = Math.sqrt(Math.max(0, 1 - facing[1] ** 2));
          facing = [level * Math.sin(yaw), facing[1], level * Math.cos(yaw)];
        }
      }
    }
  }
  if (!image.head && !image.hip) return;
  const palms = [image.lw, image.rw].filter((a): a is V => !!a);
  const high = palms.filter((pt) => pt[1] < image.neck![1]).length;
  const together =
    palms.length === 2 && length(sub(palms[0], palms[1])) < scalePx * 0.65;
  const tips: Target["tips"] = [
    shoulderWidth < torsoHeight * 0.54
      ? "身体侧转，先对齐肩膀和躯干的方向。"
      : "先让双肩与参考线的位置、倾斜方向一致。",
    !palms.length
      ? "手腕被遮挡，先对齐可见的肩肘。"
      : high === 2
        ? "两只手都抬到肩膀上方。"
        : high
          ? "把标记较高的那只手抬到肩膀上方。"
          : together
            ? "双手靠拢，手腕对齐橙色圆点。"
            : "手腕对齐橙色圆点，注意手肘的角度。",
    !facing
      ? "头部方向不清楚，可以切换叠图确认。"
      : facing[2] < -0.35
        ? "脸转向镜头另一侧，参考原图确认方向。"
        : headTilt(body, facing) < -0.34
          ? "下巴微收，低头看向下方。"
          : headTilt(body, facing) > 0.32
            ? "下巴微抬，脸稍微朝上。"
            : Math.abs(facing[0]) < 0.32
              ? "脸朝镜头，表情参考原图。"
              : facing[0] > 0
                ? "脸转向画面右侧。"
                : "脸转向画面左侧。",
  ];
  const target: Target = {
    body,
    facing,
    tips,
    screen: { width, height, image, radius, cropped },
  };
  return { target, rank: scalePx * (1 + 0.06 * palms.length) };
}
function maxSpan(shoulders: number, torso: number) {
  return Math.max(shoulders, torso * 0.72);
}

export function referenceTarget(
  result: Detection,
  width: number,
  height: number,
): Target | undefined {
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) return;
  return result.landmarks
    .flatMap((p, i) => {
      const r = readPerson(p, result.worldLandmarks[i] ?? [], width, height);
      return r ? [r] : [];
    })
    .sort((a, b) => b.rank - a.rank)[0]?.target;
}
