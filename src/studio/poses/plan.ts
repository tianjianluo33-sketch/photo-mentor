import {
  add,
  direction,
  length,
  mid,
  scale,
  sub,
  unit,
  type Body,
  type Target,
  type V,
} from "./body.ts";

export const stances = ["正立", "迈步", "坐姿", "半身"] as const;
export const gestures = [
  "自然下垂",
  "腰侧",
  "胸前",
  "腹前",
  "耳侧",
  "下巴",
  "抬高",
  "向外伸",
  "握手机",
] as const;
export type Motion = {
  stance: (typeof stances)[number];
  torso: number;
  gaze: number;
  left: (typeof gestures)[number];
  right: (typeof gestures)[number];
};
export function validMotion(m: Motion) {
  return (
    !!m &&
    stances.includes(m.stance) &&
    gestures.includes(m.left) &&
    gestures.includes(m.right) &&
    [m.torso, m.gaze].every((v) => Number.isInteger(v) && Math.abs(v) <= 90) &&
    Math.abs(m.torso - m.gaze) <= 85
  );
}
// Explicit hand placement in the spoken direction wins over conflicting
// structured data. Only adjust clear cues, never infer a missing pose.
export function alignMotion(m: Motion, pose: string): Motion {
  if (typeof pose !== "string") return m;
  for (const instruction of pose.split(/[，。；,]/u)) {
    if (/不要|避免|别|不必|放下|离开|从胸|移开|松开/u.test(instruction))
      continue;
    if (!/胸前|胸口/u.test(instruction)) continue;
    if (/双手|两手/u.test(instruction))
      return { ...m, left: "胸前", right: "胸前" };
    if (/左手/u.test(instruction) && !/右手/u.test(instruction))
      return { ...m, left: "胸前" };
    if (/右手/u.test(instruction) && !/左手/u.test(instruction))
      return { ...m, right: "胸前" };
    if (
      /杯|捧|抱|书|花束/u.test(instruction) &&
      m.left === "自然下垂" &&
      m.right === "自然下垂"
    )
      return { ...m, left: "胸前", right: "胸前" };
  }
  return m;
}
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// Solve the elbow for fixed upper/lower arm lengths. A lateral pole keeps elbows
// out of the torso when both hands reach the same prop.
function arm(shoulder: V, target: V, pole: V) {
  const delta = sub(target, shoulder),
    u = unit(delta),
    d = Math.max(6, Math.min(54.95, length(delta)));
  const v = unit(sub(pole, scale(u, dot(pole, u))));
  const along = (30 * 30 - 25 * 25 + d * d) / (2 * d);
  const bend = Math.sqrt(Math.max(0, 30 * 30 - along * along));
  return [
    add(shoulder, add(scale(u, along), scale(v, bend))),
    add(shoulder, scale(u, d)),
  ];
}
export function planTarget(m: Motion): Target {
  const side = direction(m.torso + 90),
    forward = direction(m.torso);
  const local = (x: number, y: number, z: number) =>
    add(add(scale(side, x), scale(forward, z)), [0, y, 0]);
  const body: Body = { neck: [0, 0, 0], head: local(0, 23, 2) };
  if (m.stance !== "半身") body.hip = [0, -49, 0];
  else body.chest = [0, -24, 0];
  for (const s of [-1, 1]) {
    const left = s === 1;
    const hand = left ? m.left : m.right;
    const sh = local(18 * s, -1, 0);
    const goals: Record<Motion["left"], V> = {
      自然下垂: [22, -55, 4],
      腰侧: [16, -40, 7],
      胸前: [7, -12, 24],
      腹前: [7, -29, 25],
      耳侧: [11, 22, 5],
      下巴: [3, 14, 11],
      抬高: [30, 44, 14],
      向外伸: [68, -10, 5],
      握手机: [13, 17, 49],
    };
    const [x, y, z] = goals[hand];
    const [el, wr] = arm(sh, local(s * x, y, z), local(0.56 * s, -1, -0.55));
    body[left ? "ls" : "rs"] = sh;
    body[left ? "le" : "re"] = el;
    body[left ? "lw" : "rw"] = wr;
    if (!body.hip) continue;
    const hip = local(10 * s, -49, 0);
    const step = m.stance === "迈步" ? s * 16 : 0;
    const knee = add(
      hip,
      m.stance === "坐姿" ? local(2 * s, -5, 43) : local(2 * s, -42, step),
    );
    const ankle = add(knee, local(0, -42, step * 0.4));
    body[left ? "lh" : "rh"] = hip;
    body[left ? "lk" : "rk"] = knee;
    body[left ? "la" : "ra"] = ankle;
  }
  body.neck = mid(body.ls!, body.rs!);
  const towards = (v: number) => (v < 0 ? "画面左侧" : "画面右侧");
  const cue = (g: Motion["left"]) =>
    ({
      自然下垂: "自然下垂",
      腰侧: "放在腰侧",
      胸前: "抬到胸前",
      腹前: "放在腹前",
      耳侧: "靠近耳朵",
      下巴: "靠近下巴",
      抬高: "向上抬高",
      向外伸: "向外伸",
      握手机: "举起手机",
    })[g];
  return {
    body,
    motion: m,
    facing: direction(m.gaze),
    tips: [
      (m.stance === "坐姿"
        ? "坐稳，"
        : m.stance === "迈步"
          ? "迈出半步，"
          : "") +
        (Math.abs(m.torso) < 12
          ? "肩膀朝向镜头。"
          : "身体转向" + towards(m.torso) + "。"),
      m.left === m.right
        ? "双手" + cue(m.left) + "。"
        : "左手" + cue(m.left) + "，右手" + cue(m.right) + "。",
      Math.abs(m.gaze) < 12 ? "脸转回镜头。" : "脸朝" + towards(m.gaze) + "。",
    ],
  };
}

export const presets = [
  ["自然站立", "正立", -15, 0, "自然下垂", "腰侧"],
  ["侧身回望", "正立", 65, 5, "自然下垂", "耳侧"],
  ["半身捧杯", "半身", -22, 0, "胸前", "胸前"],
  ["托腮", "半身", 15, 0, "下巴", "腹前"],
  ["向前走", "迈步", 30, 15, "腰侧", "自然下垂"],
  ["坐姿", "坐姿", -40, -20, "腹前", "腹前"],
] as const;
export function manualTarget(index: number): Target {
  const [, stance, torso, gaze, left, right] = presets[index];
  return {
    ...planTarget({ stance, torso, gaze, left, right }),
    label: "手选姿势",
  };
}
export function ideaTarget(
  idea: { motion?: Motion | null; stop: string; pose: string },
  selfie = false,
): Target | undefined {
  let m = idea.motion;
  if (!m && selfie) {
    const text = idea.pose;
    const free = /脸颊/.test(text)
      ? "耳侧"
      : /下巴$|托下巴/.test(text)
        ? "下巴"
        : /搭肩膀/.test(text)
          ? "胸前"
          : /原来的物品/.test(text)
            ? "腹前"
            : "自然下垂";
    m = {
      stance: "半身",
      torso: /左肩稍靠前/.test(text) ? -20 : /右肩稍靠前/.test(text) ? 20 : 0,
      gaze: /画面右侧/.test(text) ? 30 : /画面左侧/.test(text) ? -30 : 0,
      left: free,
      right: "握手机",
    };
  }
  if (!m || !validMotion(m)) return;
  const x =
    /(?:人[物像]?|身体|脸|主体|眼睛).{0,5}(?:靠|在|居|偏|放|于)右|右侧?三分/.test(
      idea.stop,
    )
      ? 2 / 3
      : /(?:人[物像]?|身体|脸|主体|眼睛).{0,5}(?:靠|在|居|偏|放|于)左|左侧?三分/.test(
            idea.stop,
          )
        ? 1 / 3
        : 0.5;
  const target = planTarget(m);
  if (selfie) target.tips[1] = idea.pose;
  return {
    ...target,
    label: selfie ? "自拍示意" : "方案动作",
    framing: { x, y: 0.5, size: 0.86 },
  };
}
export function validEstimate(v: {
  motion: Motion;
  x: number;
  y: number;
  size: number;
}) {
  return (
    !!v &&
    validMotion(v.motion) &&
    [v.x, v.y, v.size].every(
      (n) => Number.isInteger(n) && n >= 0 && n <= 100,
    ) &&
    v.size >= 10
  );
}
