import { atStep, type Body, type Joint, type Target, type V } from "./body.ts";

export type Placed = Target & {
  screen: NonNullable<Target["screen"]>;
  heightCm: number;
};
export type Adjustment = {
  x: number;
  y: number;
  zoom: number;
  mirror: boolean;
  alpha: number;
};
export const homePosition = (): Adjustment => ({
  x: 0,
  y: 0,
  zoom: 1,
  mirror: false,
  alpha: 0.62,
});
export const limit = (x: number, low: number, high: number) =>
  Math.min(high, Math.max(low, x));

// A plan has real limb lengths but no source pixels. Frame the complete
// mannequin on the camera aspect ratio, respecting the planned thirds.
function project(t: Target, body: Body, ratio: number): Placed["screen"] {
  const width = 1000 * ratio,
    height = 1000;
  const pts = Object.values(body);
  const top = Math.max(...pts.map((p) => p[1] + 5), body.head![1] + 12);
  const bottom = Math.min(...pts.map((p) => p[1])) - 6;
  const left = Math.min(...pts.map((p) => p[0])) - 9,
    right = Math.max(...pts.map((p) => p[0])) + 9;
  const { x, y, size } = t.framing ?? { x: 0.5, y: 0.5, size: 0.86 };
  const s = Math.min(
    (width * 0.9) / (right - left),
    (height * Math.min(0.96, size)) / (top - bottom),
  );
  const w = (right - left) * s,
    h = (top - bottom) * s;
  const cx = limit(width * x, w / 2, width - w / 2),
    cy = limit(height * y, h / 2, height - h / 2);
  const image: Body = {};
  for (const [joint, p] of Object.entries(body)) {
    image[joint as Joint] = [
      cx + (p[0] - (left + right) / 2) * s,
      cy - (p[1] - (top + bottom) / 2) * s,
      0,
    ];
  }
  return { image, width, height, radius: s * 9.1, cropped: [] };
}

// The face, wrists and shoulders use the exact source x/y coordinates.
// Only depth is inferred from the 3D rig. The camera is orthographic.
export function place(t: Target, ratio: number): Placed {
  const final = atStep(t, 3);
  const screen = t.screen ?? project(t, final.body, ratio);
  const { image, radius, width, height } = screen;
  const unit = Math.max(radius / 9.1, Math.min(width, height) / 500);
  const body: Body = {};
  for (const [key, pt] of Object.entries(image)) {
    const id = key as Joint;
    const point: V = [
      (pt[0] - width / 2) / unit,
      (height / 2 - pt[1]) / unit,
      final.body[id]?.[2] ?? 0,
    ];
    body[id] = point;
  }
  return { ...t, body, screen, heightCm: height / unit };
}
export function pivot(t: Placed) {
  const { image, width, height } = t.screen;
  const neck = image.neck!,
    end = image.hip ?? image.chest ?? neck;
  return [(neck[0] + end[0]) / (2 * width), (neck[1] + end[1]) / (2 * height)];
}
