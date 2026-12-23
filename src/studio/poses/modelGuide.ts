import {
  atStep,
  degrees,
  headTilt,
  length,
  sub,
  type Body,
  type Joint,
  type Target,
  type V,
} from "./body.ts";
import { type Motion, validMotion } from "./plan.ts";

export type ModelPose = Pick<Target, "body" | "facing" | "motion">;
type Side = "l" | "r";
type Arrow = "left" | "right" | "up" | "down";
export type Cue = {
  phase: 0 | 1 | 2 | 3;
  part: string;
  text: string;
  highlight: Joint[];
  arrow?: Arrow;
  side?: Side;
};
const checks = [
  "guide",
  "checking",
  "unclear",
  "multiple",
  "partial",
  "close",
  "raiseL",
  "raiseR",
  "lowerL",
  "lowerR",
  "turnL",
  "turnR",
  "faceL",
  "faceR",
  "unavailable",
] as const;
export type Check = (typeof checks)[number];
export type ModelFrame = { pose: ModelPose; step: number; check: Check };
const arms: Record<Side, Joint[]> = { l: ["le", "lw"], r: ["re", "rw"] };
const shoulders: Joint[] = ["ls", "rs", "hip", "chest"];
const joints = [
  "neck",
  "head",
  "chest",
  "hip",
  "ls",
  "le",
  "lw",
  "lh",
  "lk",
  "la",
  "rs",
  "re",
  "rw",
  "rh",
  "rk",
  "ra",
];
const rounded = (v: V, mirror: boolean): V =>
  v.map((n, i) => Math.round(n * (mirror && !i ? -100 : 100)) / 100) as V;

// Build a fresh, neck-centred, standard-length rig. Never copy source pixel
// positions, image data, plan text or framing into a session.
export function modelPose(target: Target, mirror = false): ModelPose {
  const { body: rig, facing } = atStep(target, 3);
  const body: Body = {};
  for (const [id, v] of Object.entries(rig)) {
    const joint =
      mirror && id.length === 2 ? (id[0] === "l" ? "r" : "l") + id[1] : id;
    body[joint as Joint] = rounded(v, mirror);
  }
  const m = target.screen ? undefined : target.motion;
  const motion = m && {
    stance: m.stance,
    torso: mirror ? -m.torso : m.torso,
    gaze: mirror ? -m.gaze : m.gaze,
    left: mirror ? m.right : m.left,
    right: mirror ? m.left : m.right,
  };
  return {
    body,
    ...(facing && { facing: rounded(facing, mirror) }),
    ...(motion && { motion }),
  };
}

const fields = (x: unknown, keys: string[]) =>
  !!x &&
  typeof x === "object" &&
  !Array.isArray(x) &&
  Object.keys(x).every((k) => keys.includes(k));
const vector = (v: V, limit: number) =>
  Array.isArray(v) &&
  v.length === 3 &&
  v.every((n) => Number.isFinite(n) && Math.abs(n) <= limit);
export function isModelFrame(x: ModelFrame) {
  if (
    !fields(x, ["pose", "step", "check"]) ||
    !checks.includes(x.check) ||
    !Number.isInteger(x.step) ||
    x.step < 0 ||
    !fields(x.pose, ["body", "facing", "motion"])
  )
    return false;
  const { body, facing, motion } = x.pose;
  if (
    !fields(body, joints) ||
    !body.neck ||
    !body.ls ||
    !body.rs ||
    !Object.values(body).every((p) => vector(p, 180))
  )
    return false;
  if (facing !== undefined && !vector(facing, 1)) return false;
  if (
    motion !== undefined &&
    (!fields(motion, ["stance", "torso", "gaze", "left", "right"]) ||
      !validMotion(motion))
  )
    return false;
  return x.step < modelSteps(x.pose).length;
}

function yaw(p: ModelPose) {
  if (!p.body.ls || !p.body.rs) return 0;
  const v = sub(p.body.ls, p.body.rs);
  return p.motion?.torso ?? Math.atan2(-v[2], v[0]) / degrees;
}
function faceAngle(p: ModelPose) {
  const f = p.facing;
  if (!p.body.head || !f || f[2] < 0 || Math.abs(yaw(p)) > 112) return;
  return p.motion?.gaze ?? Math.atan2(f[0], f[2]) / degrees;
}

function gesture(
  p: ModelPose,
  s: Side,
): Motion["left"] | "肩侧" | "向前伸" | "斜上方" | undefined {
  const b = p.body,
    w = b[(s + "w") as Joint],
    sh = b[(s + "s") as Joint];
  if (!w || !sh) return;
  if (p.motion) return s === "l" ? p.motion.left : p.motion.right;
  const angle = yaw(p) * degrees;
  const [x, y, z] = sub(w, sh);
  const out = Math.abs(x * Math.cos(angle) - z * Math.sin(angle));
  if (out > 25 && y > 20) return "斜上方";
  if (y > 32) return "抬高";
  if (b.head && length(sub(w, b.head)) < 19)
    return w[1] < b.head[1] - 6 ? "下巴" : "耳侧";
  if (out > 31 && Math.abs(y) < 24) return "向外伸";
  if (x * Math.sin(angle) + z * Math.cos(angle) > 38 && Math.abs(y) < 26)
    return "向前伸";
  if (y > 22) return "抬高";
  if (y > 3) return "肩侧";
  if (y < -45) return "自然下垂";
  const mid = Math.abs(w[0] * Math.cos(angle) - w[2] * Math.sin(angle));
  if (y < -25 && mid > 12) return "腰侧";
  if (y < -21) return "腹前";
  return mid < 18 ? "胸前" : "肩侧";
}
const actions = {
  自然下垂: "自然垂下",
  腰侧: "放在腰侧",
  胸前: "抬到胸前",
  腹前: "放在腹前",
  耳侧: "靠近耳边",
  下巴: "轻托下巴",
  抬高: "举过头顶",
  向外伸: "向外伸",
  握手机: "举起手机",
  肩侧: "抬到肩旁",
  向前伸: "向前伸",
  斜上方: "斜向上伸",
};

export function modelSteps(p: ModelPose): Cue[] {
  // Camera +x points to the subject's anatomical left. Instructions are
  // always for the subject. The viewer separately behaves like a mirror.
  const b = p.body,
    a = yaw(p),
    deg = Math.abs(a),
    left = a > 0;
  const turn =
    deg > 112
      ? "背向镜头"
      : deg < 12
        ? "双肩朝向镜头"
        : "身体向" +
          (left ? "左" : "右") +
          (deg < 32 ? "微转" : deg < 62 ? "转一点" : "侧转");
  const steps: Cue[] = [
    {
      phase: 0,
      part: "身体",
      text: turn,
      highlight: shoulders,
      arrow: deg >= 12 && deg <= 112 ? (left ? "left" : "right") : undefined,
    },
  ];
  const sitting = p.motion
    ? p.motion.stance === "坐姿"
    : b.lh &&
      b.rh &&
      b.lk &&
      b.rk &&
      Math.abs(b.lh[1] - b.lk[1]) < 17 &&
      Math.abs(b.rh[1] - b.rk[1]) < 17;
  if (sitting)
    steps.unshift({
      phase: 0,
      part: "坐姿",
      text: "先坐稳，放松双肩",
      highlight: ["hip", "lh", "rh", "lk", "rk"],
    });
  else if (b.la && b.ra && Math.abs(b.la[1] - b.ra[1]) < 14) {
    const [x, , z] = sub(b.la, b.ra);
    const distance = x * Math.sin(a * degrees) + z * Math.cos(a * degrees);
    if (Math.abs(distance) > 24)
      steps.push({
        phase: 0,
        part: "脚步",
        text: (distance > 0 ? "左" : "右") + "脚向前半步",
        highlight: distance > 0 ? ["lk", "la"] : ["rk", "ra"],
      });
  }
  const l = gesture(p, "l"),
    r = gesture(p, "r");
  if (l && l === r) {
    steps.push({
      phase: 1,
      part: "双手",
      text: "双手" + actions[l],
      highlight: [...arms.l, ...arms.r],
    });
  } else {
    for (const s of ["l", "r"] as const) {
      const g = s === "l" ? l : r;
      if (!g) continue;
      const hand = s === "l" ? "左手" : "右手";
      steps.push({
        phase: 1,
        part: hand,
        text: hand + actions[g],
        highlight: arms[s],
        side: s,
        arrow: g === "自然下垂" ? "down" : g === "抬高" ? "up" : undefined,
      });
    }
  }
  const angle = faceAngle(p);
  if (angle !== undefined) {
    const front = Math.abs(angle) < (p.motion ? 12 : 18);
    const text = front
      ? "脸朝镜头"
      : Math.abs(angle - a) < 12
        ? "脸和身体同向"
        : "脸向" +
          (angle > 0 ? "左" : "右") +
          (Math.abs(angle) > 40 ? "侧转" : "微转");
    steps.push({
      phase: 2,
      part: "脸部",
      text,
      highlight: ["head"],
      arrow: front ? undefined : angle > 0 ? "left" : "right",
    });
    const tilt = headTilt(b, p.facing!);
    if (tilt < -0.34 || tilt > 0.32)
      steps.push({
        phase: 2,
        part: "下巴",
        text: tilt > 0 ? "下巴微抬" : "下巴微收",
        highlight: ["head"],
        arrow: tilt > 0 ? "up" : "down",
      });
  }
  steps.push({ phase: 3, part: "定格", text: "保持这个姿势", highlight: [] });
  return steps;
}

// Compare only visible joints on one finished still. Vertical wrist offsets
// are shoulder-relative on standard-length arms, independent of framing.
// A dead band avoids giving a direction for small monocular estimation errors.
export function comparePose(goal: ModelPose, actual: ModelPose): Check {
  const deltaYaw = yaw(goal) - yaw(actual);
  if (Math.abs(deltaYaw) > 40) {
    if (Math.abs(yaw(goal)) > 100 || Math.abs(yaw(actual)) > 100)
      return "partial";
    return deltaYaw > 0 ? "turnL" : "turnR";
  }
  let best = 16,
    checked = 0,
    missing = false,
    change: Check | undefined;
  for (const s of ["l", "r"] as const) {
    const wrist = (s + "w") as Joint,
      sh = (s + "s") as Joint;
    const g = goal.body[wrist],
      a = actual.body[wrist];
    if (!g) continue;
    if (!a) {
      missing = true;
      continue;
    }
    checked++;
    const delta = g[1] - goal.body[sh]![1] - (a[1] - actual.body[sh]![1]);
    if (Math.abs(delta) > best) {
      best = Math.abs(delta);
      change =
        delta > 0
          ? s === "l"
            ? "raiseL"
            : "raiseR"
          : s === "l"
            ? "lowerL"
            : "lowerR";
    }
  }
  if (change) return change;
  const g = faceAngle(goal),
    a = faceAngle(actual);
  if (g !== undefined && a !== undefined) {
    if (Math.abs(g - a) > 30) return g > a ? "faceL" : "faceR";
    checked++;
  } else if (g !== undefined) missing = true;
  return !checked ? "unclear" : missing ? "partial" : "close";
}

export function currentCue(frame: ModelFrame): Cue {
  const { check, pose, step } = frame;
  if (check === "guide") return modelSteps(pose)[step];
  const cue: Cue = { phase: 3, part: "拍后提示", text: "", highlight: [] };
  if (check === "turnL" || check === "turnR") {
    const left = check === "turnL";
    return {
      ...cue,
      text: left ? "身体再向左转" : "身体再向右转",
      arrow: left ? "left" : "right",
      highlight: shoulders,
    };
  }
  if (check === "faceL" || check === "faceR") {
    const left = check === "faceL";
    return {
      ...cue,
      text: left ? "脸再向左转一点" : "脸再向右转一点",
      arrow: left ? "left" : "right",
      highlight: ["head"],
    };
  }
  if (
    check === "raiseL" ||
    check === "raiseR" ||
    check === "lowerL" ||
    check === "lowerR"
  ) {
    const up = check.startsWith("raise"),
      left = check.endsWith("L");
    return {
      ...cue,
      text: (left ? "左手" : "右手") + (up ? "再抬高一点" : "再放低一点"),
      arrow: up ? "up" : "down",
      highlight: arms[left ? "l" : "r"],
    };
  }
  cue.text = {
    checking: "正在对比动作",
    unclear: "动作没看清",
    partial: "换个角度再试",
    multiple: "请单人入镜",
    close: "动作大致接近",
    unavailable: "暂时无法对比",
  }[check];
  return cue;
}
