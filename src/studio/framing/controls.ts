import { bound, type Crop, type Point, type Study } from "./composition.ts";
import type { Aim } from "./aim.ts";
type Range = { min: number; max: number; step?: number };
type Values = {
  zoom?: number;
  exposureCompensation?: number;
  pointsOfInterest?: Point[];
};
export type Device = {
  now: Values;
  ranges: { zoom?: Range; exposureCompensation?: Range };
  point: boolean;
};
export type Fix = {
  values: Values;
  crop?: Crop;
};
export type Backup = { constraints: MediaTrackConstraints; values: Values };
function range(r: Range | undefined, current?: number) {
  if (
    r &&
    Number.isFinite(current) &&
    Number.isFinite(r.min) &&
    Number.isFinite(r.max) &&
    r.max > r.min &&
    current! >= r.min &&
    current! <= r.max
  )
    return r;
}
export function device(track: MediaStreamTrack): Device {
  let now: Values = {},
    caps: Device["ranges"] = {};
  try {
    now = track.getSettings() as Values;
  } catch {
    /* no readback */
  }
  try {
    caps = track.getCapabilities() as Device["ranges"];
  } catch {
    /* no writable range */
  }
  const canSet = typeof track.applyConstraints === "function";
  return {
    now,
    ranges: canSet
      ? {
          zoom: range(caps.zoom, now.zoom),
          exposureCompensation: range(
            caps.exposureCompensation,
            now.exposureCompensation,
          ),
        }
      : {},
    point:
      canSet &&
      Array.isArray(now.pointsOfInterest) &&
      now.pointsOfInterest.every(
        (p) => Number.isFinite(p.x) && Number.isFinite(p.y),
      ),
  };
}
export function quantize(value: number, r: Range) {
  const v = bound(value, r.min, r.max);
  const step = r.step || 0;
  if (step <= 0 || !Number.isFinite(step)) return Number(v.toFixed(5));
  const n = Math.min(
    Math.round((v - r.min) / step),
    Math.floor((r.max - r.min) / step + 1e-6),
  );
  return Number(bound(r.min + n * step, r.min, r.max).toFixed(5));
}
export function propose(s: Study, aim: Aim, d: Device): Fix {
  const values: Values = {};
  const original = d.now.zoom || 1;
  const factor = bound(1 / aim.box.size, 1, 1 / 0.55);
  const requestedZoom = original * factor;
  let crop: Crop | undefined;
  // Optical/device zoom always expands around the lens axis. Never cut off
  // an off-centre target by applying that zoom before the phone is aimed.
  if (factor > 1.05) {
    const r = d.ranges.zoom;
    if (r && aim.centered) {
      const z = quantize(requestedZoom, r);
      if (
        z > original + 0.01 &&
        z <= original / 0.55 &&
        z <= requestedZoom * 1.025
      )
        values.zoom = z;
    }
    if (values.zoom === undefined) {
      const size = 1 / factor;
      crop = {
        size,
        x: bound(aim.mid.x - size / 2, 0, 1 - size),
        y: bound(aim.mid.y - size / 2, 0, 1 - size),
      };
    }
  }
  const base = d.now.exposureCompensation ?? 0,
    r = d.ranges.exposureCompensation;
  if (s.ev && r) {
    const ev = quantize(base + s.ev, r);
    if (
      Math.abs(ev - base) > 0.01 &&
      Math.abs(ev - base) <= 0.75 &&
      Math.sign(ev - base) === Math.sign(s.ev)
    )
      values.exposureCompensation = ev;
  }
  const zoom = (values.zoom ?? original) / original;
  const focus = {
    x: (aim.focus.x - 0.5) * zoom + 0.5,
    y: (aim.focus.y - 0.5) * zoom + 0.5,
  };
  // Interest points belong to the camera track, ahead of any software crop.
  if (
    d.point &&
    s.kind !== "scene" &&
    [focus.x, focus.y].every((n) => n >= 0 && n <= 1)
  ) {
    const old = d.now.pointsOfInterest?.[0];
    if (!old || Math.hypot(old.x - focus.x, old.y - focus.y) > 0.01)
      values.pointsOfInterest = [focus];
  }
  return { values, crop };
}
export const hasChanges = (f: Fix) =>
  !!f.crop || Object.keys(f.values).length > 0;
export const hasHardware = (f: Fix) => Object.keys(f.values).length > 0;
export function backup(track: MediaStreamTrack, values: Values): Backup {
  const now = device(track).now;
  const prior: Values = {};
  for (const k of Object.keys(values) as (keyof Values)[]) {
    if (now[k] === undefined) throw Error("相机能力有变化，请重新测量。");
    Object.assign(prior, { [k]: now[k] });
  }
  return { values: prior, constraints: track.getConstraints?.() ?? {} };
}
function matches(actual: Values, desired: Values) {
  for (const key of ["zoom", "exposureCompensation"] as const) {
    if (
      desired[key] !== undefined &&
      (!Number.isFinite(actual[key]) ||
        Math.abs(actual[key]! - desired[key]!) > 0.015)
    )
      return false;
  }
  const points = desired.pointsOfInterest;
  if (points) {
    const seen = actual.pointsOfInterest;
    if (
      !Array.isArray(seen) ||
      seen.length !== points.length ||
      points.some(
        (p, i) =>
          !Number.isFinite(seen[i]?.x) ||
          !Number.isFinite(seen[i]?.y) ||
          Math.hypot(seen[i].x - p.x, seen[i].y - p.y) > 0.02,
      )
    )
      return false;
  }
  return true;
}
// Optional advanced constraints can resolve successfully even if silently
// ignored. Only acknowledge settings actually reported by the track.
export async function writeVerified(
  track: MediaStreamTrack,
  base: MediaTrackConstraints,
  values: Values,
) {
  if (!Object.keys(values).length) return true;
  if (track.readyState === "ended") return false;
  // Some tracks report an empty set of metering points but reject writes.
  // If the attempted write changed nothing, rollback is already verified.
  if (matches(device(track).now, values)) return true;
  const retain = (part: MediaTrackConstraintSet) =>
    Object.fromEntries(
      Object.entries(part).filter(([k]) => !(k in values) && k !== "advanced"),
    );
  const advanced = (base.advanced ?? [])
    .map(retain)
    .filter((v) => Object.keys(v).length);
  try {
    await track.applyConstraints({
      ...retain(base),
      advanced: [...advanced, values as MediaTrackConstraintSet],
    });
  } catch {
    return false;
  }
  for (let i = 0; i < 5; i++) {
    if (matches(device(track).now, values)) return true;
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  return false;
}
