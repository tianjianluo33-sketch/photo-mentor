import {
  center,
  full,
  type Crop,
  type Point,
  type Study,
} from "./composition.ts";

type V = [number, number, number];
type Axis = { right: V; up: V; forward: V; rotation: number };
export type CameraState = {
  axis?: Axis;
  aspect: number;
  zoom: number;
  crop: Crop;
  front: boolean;
};
const rad = Math.PI / 180;
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// DeviceOrientation uses intrinsic Z-X'-Y''. Resolve the optical axis
// instead of subtracting Euler angles near the portrait singularity.
export function basis(
  alpha: number,
  beta: number,
  gamma: number,
  rotation: number,
  front: boolean,
): Axis {
  function world(x: number, y: number, z: number): V {
    const a = alpha * rad,
      b = beta * rad,
      g = gamma * rad;
    const X = x * Math.cos(g) + z * Math.sin(g),
      Z = -x * Math.sin(g) + z * Math.cos(g);
    const Y = y * Math.cos(b) - Z * Math.sin(b);
    return [
      X * Math.cos(a) - Y * Math.sin(a),
      X * Math.sin(a) + Y * Math.cos(a),
      y * Math.sin(b) + Z * Math.cos(b),
    ];
  }
  const c = Math.cos(rotation * rad),
    s = Math.sin(rotation * rad);
  return {
    right: front ? world(-c, s, 0) : world(c, -s, 0),
    up: world(s, c, 0),
    forward: world(0, 0, front ? 1 : -1),
    rotation,
  };
}
export function readAxis(e: DeviceOrientationEvent, front: boolean) {
  const { alpha, beta, gamma } = e;
  if (
    alpha === null ||
    beta === null ||
    gamma === null ||
    ![alpha, beta, gamma].every(Number.isFinite)
  )
    return;
  return basis(
    alpha,
    beta,
    gamma,
    window.screen.orientation?.angle ?? window.orientation ?? 0,
    front,
  );
}
export async function allowOrientation() {
  if (typeof DeviceOrientationEvent === "undefined") return false;
  const api = DeviceOrientationEvent as typeof DeviceOrientationEvent & {
    requestPermission?: () => Promise<string>;
  };
  try {
    return (
      !api.requestPermission || (await api.requestPermission()) === "granted"
    );
  } catch {
    return false;
  }
}

export function project(study: Study, from: CameraState, to: CameraState) {
  const a = from.axis,
    b = to.axis;
  const active = !!(
    a &&
    b &&
    a.rotation === b.rotation &&
    to.front === from.front
  );
  const changed =
    Math.abs(Math.log(to.aspect / from.aspect)) > 0.05 ||
    (a && b && a.rotation !== b.rotation) ||
    to.front !== from.front;
  // No calibrated intrinsics on the media track. Estimate the long-axis
  // field of view, and suppress the target if it moves behind the lens.
  const span = 2 * Math.tan(33 * rad),
    w = span * Math.min(1, from.aspect),
    h = span * Math.min(1, 1 / from.aspect);
  function point(p: Point) {
    let x = from.crop.x + p.x * from.crop.size - 0.5,
      y = from.crop.y + p.y * from.crop.size - 0.5;
    if (active && a && b && a !== b) {
      const ray = a.forward.map(
        (v, i) => v + (a.right[i] * x * w - a.up[i] * y * h) / from.zoom,
      ) as V;
      const d = dot(ray, b.forward);
      if (d < 0.35) return;
      x = ((dot(ray, b.right) / d) * to.zoom) / w;
      y = ((-dot(ray, b.up) / d) * to.zoom) / h;
    } else {
      x *= to.zoom / from.zoom;
      y *= to.zoom / from.zoom;
    }
    return {
      x: (0.5 + x - to.crop.x) / to.crop.size,
      y: (0.5 + y - to.crop.y) / to.crop.size,
    };
  }
  const mid = point(center(study.box)),
    focus = point(study.point);
  if (
    changed ||
    !mid ||
    !focus ||
    [mid.x, mid.y, focus.x, focus.y].some((n) => n < 0 || n > 1)
  )
    return;
  const size =
    (study.box.size * from.crop.size * to.zoom) / (from.zoom * to.crop.size);
  const box = { x: mid.x - size / 2, y: mid.y - size / 2, size };
  const dx = mid.x - 0.5,
    dy = mid.y - 0.5;
  const centered = Math.max(Math.abs(dx), Math.abs(dy)) < 0.038;
  const turn: "left" | "right" | "up" | "down" | undefined = centered
    ? undefined
    : Math.abs(dx) > Math.abs(dy) + 0.005
      ? dx > 0
        ? "right"
        : "left"
      : dy > 0
        ? "down"
        : "up";
  return {
    box,
    focus,
    mid,
    active,
    turn,
    centered,
    aligned: centered && Math.abs(size - full.size) < 0.05,
  };
}
export type Aim = NonNullable<ReturnType<typeof project>>;
