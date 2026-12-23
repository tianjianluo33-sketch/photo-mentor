import {
  atStep,
  degrees,
  headTilt,
  length,
  sub,
  type Body,
  type Target,
  type V,
} from "./body.ts";
import type { Motion } from "./plan.ts";
import clips from "./voiceClips.json" with { type: "json" };

type Clip = keyof typeof clips;
type Phase = 0 | 1 | 2;
export type Direction = {
  phase: Phase;
  id: Clip;
  text: string;
  start: number;
  duration: number;
};

const gestures = {
  自然下垂: "drop",
  腰侧: "waist",
  胸前: "chest",
  腹前: "belly",
  耳侧: "ear",
  下巴: "chin",
  抬高: "high",
  向外伸: "out",
  握手机: "phone",
} as const satisfies Record<Motion["left"], string>;
type Hand =
  | (typeof gestures)[keyof typeof gestures]
  | "shoulder"
  | "reach"
  | "over"
  | "tilt"
  | "low";

// Work in the same centimeter skeleton as the 3D demonstration. Never fill a
// missing wrist from the earlier AI plan or an extrapolated off-frame limb.
function hand(
  body: Body,
  wrist: V | undefined,
  shoulder: V | undefined,
  yaw: number,
): Hand | undefined {
  if (!wrist || !shoulder) return;
  const [x, y, z] = sub(wrist, shoulder);
  const side = Math.abs(x * Math.cos(yaw) - z * Math.sin(yaw));
  const forward = x * Math.sin(yaw) + z * Math.cos(yaw);
  if (side > 25 && y > 21) return "tilt";
  if (side > 25 && y < -23) return "low";
  if (y > 32) return "high";
  if (y > 23 && (!body.head || wrist[1] > body.head[1] + 2)) return "over";
  if (body.head && length(sub(wrist, body.head)) < 19) {
    return wrist[1] < body.head[1] - 6 ? "chin" : "ear";
  }
  if (side > 31 && Math.abs(y) < 24) return "out";
  if (forward > 38 && Math.abs(y) < 25) return "reach";
  if (y > 4) return "shoulder";
  if (y < -45) return "drop";
  const center = Math.abs(wrist[0] * Math.cos(yaw) - wrist[2] * Math.sin(yaw));
  if (y < -25 && center > 12) return "waist";
  if (y < -21) return "belly";
  return center < 18 ? "chest" : "shoulder";
}

function legs(b: Body, yaw: number): Clip | undefined {
  if (!b.lh || !b.rh || !b.lk || !b.rk) return;
  if (b.la && b.ra && Math.abs(b.la[1] - b.ra[1]) > 35) return "steady";
  // Only infer sitting from two clearly horizontal thighs. A single bent
  // knee in a cropped portrait says nothing about support or foot position.
  if (Math.abs(b.lh[1] - b.lk[1]) < 17 && Math.abs(b.rh[1] - b.rk[1]) < 17)
    return "sit";
  if (!b.la || !b.ra || Math.abs(b.la[1] - b.ra[1]) > 14) return;
  const [x, , z] = sub(b.la, b.ra);
  const d = x * Math.sin(yaw) + z * Math.cos(yaw);
  if (Math.abs(d) > 24) return d > 0 ? "stepL" : "stepR";
}

function turn(angle: number): Clip {
  if (Math.abs(angle) > 113) return "back";
  if (Math.abs(angle) >= 62) return angle > 0 ? "profileL" : "profileR";
  if (Math.abs(angle) >= 32) return angle > 0 ? "turnL" : "turnR";
  if (Math.abs(angle) >= 12) return angle > 0 ? "smallL" : "smallR";
  return "front";
}

// +x is camera-right, i.e. a subject facing the camera turns to *their left*.
// Only the viewfinder mirror changes the pose. Preview orbit and lens do not.
export function directions(
  t: Target,
  mirror = false,
  prompt = "",
): Direction[] {
  const { body: b } = atStep(t, 3);
  const m = t.screen ? undefined : t.motion;
  const axis = b.ls && b.rs && sub(b.ls, b.rs);
  const yaw = m ? m.torso * degrees : axis ? Math.atan2(-axis[2], axis[0]) : 0;
  const sign = mirror ? -1 : 1;
  const torso = m ? m.torso * sign : (yaw * sign) / degrees;
  const result: Direction[] = [];
  function add(phase: Phase, id: Clip) {
    result.push({ phase, id, ...clips[id] });
  }

  const stance = m
    ? m.stance === "坐姿"
      ? "sit"
      : m.stance === "迈步"
        ? "stepL"
        : undefined
    : legs(b, yaw);
  if (stance === "sit" || stance === "steady") add(0, stance);
  if (axis && !(stance === "sit" && Math.abs(torso) < 12)) add(0, turn(torso));
  else if (!stance) add(0, "easy");
  if (stance === "stepL" || stance === "stepR")
    add(0, (stance === "stepL") !== mirror ? "stepL" : "stepR");
  if (
    t.screen &&
    b.hip &&
    axis &&
    Math.abs(torso) < 45 &&
    Math.abs(b.hip[0]) > 14 &&
    b.hip[0] * axis[1] > 0
  ) {
    add(0, b.hip[0] * sign < 0 ? "leanL" : "leanR");
  }

  // Verbalize only an allowlisted detail from the matching plan. A manual
  // override, an AI estimate of a reference and a photo have no such context.
  const plan = m && (!t.label || t.label === "方案动作") ? prompt : "";
  const a = m ? gestures[m.left] : hand(b, b.lw, b.ls, yaw);
  const c = m ? gestures[m.right] : hand(b, b.rw, b.rs, yaw);
  const [left, right] = mirror ? [c, a] : [a, c];
  const close = !m && b.lw && b.rw && length(sub(b.lw, b.rw)) < 15;
  if (left && left === right) {
    if (
      left === "chest" &&
      /捧.{0,3}杯|杯.{0,5}胸前/.test(plan) &&
      !/不用|别|不要|没有/.test(plan)
    )
      add(1, "cup");
    else if (close && left === "high") add(1, "highTogether");
    else add(1, `${left}B`);
  } else if (
    close &&
    left &&
    right &&
    [left, right].every((h) => h === "belly" || h === "chest")
  ) {
    add(1, "together");
  } else {
    if (left) add(1, `${left}L`);
    if (right) add(1, `${right}R`);
  }

  // Only cue outward elbows when the whole bent arm was actually measured.
  if (t.screen) {
    function wide(s: "l" | "r") {
      const e = b[`${s}e`],
        w = b[`${s}w`],
        sh = b[`${s}s`];
      return !!(
        e &&
        w &&
        sh &&
        !t.screen!.cropped.includes(`${s}e`) &&
        length(sub(w, sh)) < 41 &&
        (e[0] - sh[0]) * (s === "l" ? 1 : -1) > 22
      );
    }
    const l = wide("l"),
      r = wide("r");
    if (l || r) add(1, l && r ? "bendB" : l !== mirror ? "bendL" : "bendR");
  }

  const f = t.facing;
  if (f && b.head && Math.abs(torso) <= 113 && f[2] >= -0.01) {
    const angle = m ? m.gaze * sign : (Math.atan2(f[0], f[2]) * sign) / degrees;
    if (Math.abs(angle) < (m ? 12 : 18)) {
      add(
        2,
        /微笑|笑一下|浅笑/.test(plan) && !/不要|不笑|别|不用/.test(plan)
          ? "gazeSmile"
          : "gaze",
      );
    } else if (Math.abs(angle - torso) < 12) add(2, "follow");
    else if (
      Math.sign(angle) === Math.sign(torso) &&
      Math.abs(torso) > Math.abs(angle)
    )
      add(2, "returnSome");
    else if (Math.abs(angle) < 38) add(2, angle > 0 ? "gazeL" : "gazeR");
    else add(2, angle > 0 ? "faceL" : "faceR");
    const tilt = headTilt(t.body, f);
    if (tilt < -0.34) add(2, "down");
    if (tilt > 0.32) add(2, "up");
  }
  add(2, "hold");
  if (result.some((d) => /[左右]/.test(d.text)))
    result.unshift({ phase: 0, id: "intro", ...clips.intro });
  return result;
}
