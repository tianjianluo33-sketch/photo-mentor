import { project, type Aim, type CameraState } from "./aim.ts";
import { bound, type Point, type Study } from "./composition.ts";

export const framingKey = "frame.studio.quick-framing.v1";
export type Detector = "loading" | "ready" | "limited";
export type Reading = {
  study: Study;
  source: CameraState;
  detector: Detector;
  at: number;
};

type Direction =
  | NonNullable<Aim["turn"]>
  | "select"
  | "darken"
  | "brighten"
  | "head"
  | "closer"
  | "back"
  | "hold";
export function direction(s: Study, aim: Aim): Direction {
  if (s.lowDetail && !s.ev) return "select";
  if (s.level < 26) return "brighten";
  if (s.level > 233) return "darken";
  if (s.headroom !== undefined && s.headroom < 0.018) return "head";
  if (aim.turn) return aim.turn;
  if (!aim.aligned) return aim.box.size < 1 ? "closer" : "back";
  if (s.ev) return s.ev > 0 ? "brighten" : "darken";
  return "hold";
}

export type Guidance = {
  reading: Reading;
  cue: Direction;
  steady: boolean;
  changing: boolean;
};

// Orientation interpolates the target between visual readings. It can tell
// us to stop a turn early, but only fresh frames can choose a new direction.
export function projectedCue(cue: Direction, aim: Aim): Direction {
  const { x, y } = aim.mid;
  if (
    (cue === "up" && y >= 0.465) ||
    (cue === "down" && y <= 0.535) ||
    (cue === "left" && x >= 0.465) ||
    (cue === "right" && x <= 0.535)
  )
    return "hold";
  return cue;
}

// Require two observations for a new instruction. Keep the previous target
// through a single noisy frame, but never signal success while moving.
export function stabilize() {
  let accepted: Guidance | undefined,
    candidate = "",
    repeats = 0;
  let since: number | undefined;
  return (next: Reading, moving: boolean): Guidance | undefined => {
    const { study, source } = next;
    const cue = direction(study, project(study, source, source)!);
    const key = study.kind + "/" + study.people + "/" + cue;
    if (candidate !== key) {
      candidate = key;
      repeats = 0;
    }
    repeats++;
    const last = accepted?.reading;
    const drift = last
      ? Math.hypot(
          study.point.x - last.study.point.x,
          study.point.y - last.study.point.y,
        )
      : 0;
    const jump = last && (next.at - last.at > 1250 || drift > 0.19);
    if (jump) {
      accepted = undefined;
      since = undefined;
      repeats = 1;
    }
    const changed =
      !accepted ||
      accepted.cue !== cue ||
      last?.study.kind !== study.kind ||
      last.study.people !== study.people;
    if (repeats < 2 && changed) {
      since = undefined;
      return accepted && { ...accepted, steady: false, changing: true };
    }
    if (moving || drift > 0.025 || cue !== "hold" || changed) since = undefined;
    if (!moving && cue === "hold" && since === undefined) since = next.at;
    accepted = {
      reading: next,
      cue,
      steady: since !== undefined && next.at - since >= 550,
      changing: false,
    };
    return accepted;
  };
}

// The dialog describes a specific area, lighting and lens. Do not silently
// apply that plan to a different subject while the photographer is reading.
export function stillMatches(
  first: Reading,
  expected: Aim,
  current: Guidance | undefined,
  aim: Aim | undefined,
  now: number,
) {
  if (!current || current.changing || !aim) return false;
  const { reading } = current;
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  return (
    now - reading.at < 1500 &&
    first.study.kind === reading.study.kind &&
    first.study.people === reading.study.people &&
    first.study.ev === reading.study.ev &&
    first.source.zoom === reading.source.zoom &&
    distance(expected.mid, aim.mid) < 0.05 &&
    distance(expected.focus, aim.focus) < 0.055 &&
    Math.abs(expected.box.size - aim.box.size) < 0.035
  );
}

// Track a tap against the small luminance map, not a frozen photograph.
// Search locally and drop the pin instead of following an unrelated patch.
export const side = 80;
export function luminance(rgba: Uint8ClampedArray) {
  const map = new Uint8Array(side * side);
  for (let i = 0; i < map.length; i++) {
    const j = i * 4;
    map[i] = (rgba[j] + 2 * rgba[j + 1] + rgba[j + 2]) >> 2;
  }
  return map;
}
export function isMoving(a: Uint8Array | undefined, b: Uint8Array) {
  if (!a) return true;
  let sum = 0;
  for (let i = 0; i < b.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / b.length > 9;
}
export function followTap(a: Uint8Array, b: Uint8Array, pin: Point) {
  const x = Math.round(pin.x * (side - 1)),
    y = Math.round(pin.y * (side - 1));
  const left = Math.max(-5, -x),
    right = Math.min(5, side - 1 - x);
  const top = Math.max(-5, -y),
    bottom = Math.min(5, side - 1 - y);
  let best = Infinity,
    dx = 0,
    dy = 0;
  const count = (right - left + 1) * (bottom - top + 1);
  for (let v = -9; v <= 9; v++) {
    if (y + top + v < 0 || y + bottom + v >= side) continue;
    for (let u = -9; u <= 9; u++) {
      if (x + left + u < 0 || x + right + u >= side) continue;
      let error = 0;
      for (let j = top; j <= bottom; j++) {
        const base = (y + j) * side + x;
        for (let i = left; i <= right; i++)
          error += Math.abs(a[base + i] - b[base + i + v * side + u]);
      }
      const loss = error / count + 0.36 * (Math.abs(u) + Math.abs(v));
      if (loss < best) {
        best = loss;
        dx = u;
        dy = v;
      }
    }
  }
  if (best > 29) return;
  return {
    x: bound(pin.x + dx / (side - 1), 0.01, 0.99),
    y: bound(pin.y + dy / (side - 1), 0.01, 0.99),
  };
}
