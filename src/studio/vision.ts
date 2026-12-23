// Local looks are only for editing a finished quick shot.
export const looks = ["natural", "sun", "film", "mono"] as const;
export type Look = (typeof looks)[number];
export type Subject = "人像" | "风景" | "静物";
export const subjects: Subject[] = ["人像", "风景", "静物"];
export const groups = [
  "日常随拍",
  "情侣朋友",
  "旅行游客",
  "摄影初学者",
  "摄影爱好者",
];
export const recipes = {
  natural: {
    name: "自然纪实",
    tag: "原色",
    zoom: 1,
    exp: 0,
    sat: 1,
    con: 1,
    warm: 0,
  },
  sun: {
    name: "暖调特写",
    tag: "暖光",
    zoom: 1.52,
    exp: 0.12,
    sat: 0.94,
    con: 1.04,
    warm: 0.09,
  },
  film: {
    name: "电影留白",
    tag: "冷调",
    zoom: 1.2,
    exp: -0.1,
    sat: 0.8,
    con: 1.16,
    warm: -0.06,
  },
  mono: {
    name: "黑白光影",
    tag: "黑白",
    zoom: 1.32,
    exp: 0,
    sat: 0,
    con: 1.27,
    warm: 0,
  },
};
export type Profile = {
  group: string;
  // Explicit choices and inferred subjects must never share a field.
  subject: Subject;
  checkSubject: boolean;
  recentSubjects: (Subject | null)[];
  likes: Look[];
  history: Look[];
  layout: "智能" | "并排" | "大图";
  quiet: boolean;
  remember: boolean;
  ready: boolean;
};
export const defaults: Profile = {
  group: groups[0],
  subject: "人像",
  checkSubject: false,
  recentSubjects: [],
  likes: [],
  history: [],
  layout: "智能",
  quiet: false,
  remember: true,
  ready: false,
};
export function readProfile(raw: string | null): Profile {
  try {
    const x = JSON.parse(raw || "null");
    if (
      !x ||
      !groups.includes(x.group) ||
      !subjects.includes(x.subject) ||
      !["智能", "并排", "大图"].includes(x.layout)
    )
      return defaults;
    const valid = (v: unknown[]): Look[] =>
      v.filter((i): i is Look => looks.includes(i as Look));
    const history = x.remember === false ? [] : valid(x.history).slice(-15);
    const recent = Array.isArray(x.recentSubjects) ? x.recentSubjects : [];
    return {
      group: x.group,
      subject: x.subject,
      // Legacy profiles may have had their selection replaced by a guided shot.
      checkSubject:
        x.checkSubject === true ||
        (x.checkSubject === undefined &&
          (x.ready === true || history.length > 0)),
      recentSubjects: history.map((_, i) => {
        const s = recent[recent.length - history.length + i];
        return subjects.includes(s) ? s : null;
      }),
      layout: x.layout,
      quiet: x.quiet === true,
      remember: x.remember !== false,
      ready: x.ready === true,
      likes: [...new Set(valid(x.likes))],
      history,
    };
  } catch {
    return defaults;
  }
}
export function learnShot(
  p: Profile,
  look: Look,
  subject: Subject | null,
  skip: boolean,
) {
  if (!p.remember || skip) return p;
  return {
    ...p,
    history: [...p.history.slice(-14), look],
    recentSubjects: [...p.recentSubjects.slice(-14), subject],
  };
}
export function savePreferences(p: Profile): Profile {
  return {
    ...p,
    ready: true,
    checkSubject: false,
    history: p.remember ? p.history : [],
    recentSubjects: p.remember ? p.recentSubjects : [],
  };
}
export function undoLearning(p: Profile) {
  return {
    ...p,
    history: p.history.slice(0, -1),
    recentSubjects: p.recentSubjects.slice(0, -1),
  };
}
export function priority(p: Profile) {
  const score = (k: Look) =>
    (p.likes.includes(k) ? 10 : 0) +
    p.history
      .slice()
      .reverse()
      .reduce((v, s, i) => v + (s === k ? Math.pow(0.82, i) : 0), 0);
  return [...looks].sort((a, b) => score(b) - score(a));
}
export function prefersLarge(p: Profile) {
  if (p.layout !== "智能") return p.layout === "大图";
  const latest = p.history.slice(-4);
  return (
    latest.length >= 3 &&
    latest.filter((item) => item === priority(p)[0]).length >= 3
  );
}
export type Light = {
  level: number;
  side: number;
  highlights: number;
  cx: number;
  cy: number;
};
export const neutral: Light = {
  level: 130,
  side: 0,
  highlights: 0,
  cx: 0.5,
  cy: 0.5,
};
export const clamp = (x: number, a: number, b: number) =>
  Math.max(a, Math.min(b, x));
export function metering(
  pixels: Uint8ClampedArray,
  w: number,
  h: number,
): Light {
  let left = 0,
    right = 0,
    high = 0,
    total = 0,
    X = 0,
    Y = 0;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const l =
      0.2126 * pixels[i * 4] +
      0.7152 * pixels[i * 4 + 1] +
      0.0722 * pixels[i * 4 + 2];
    lum[i] = l;
    if (i % w < w / 2) left += l;
    else right += l;
    if (l >= 244) high++;
    if (i >= w && i % w > 0) {
      const x = ((i % w) + 0.5) / w,
        y = (Math.floor(i / w) + 0.5) / h;
      // Favor local detail close to the centre without claiming face detection.
      const weight =
        (Math.abs(l - lum[i - 1]) + Math.abs(l - lum[i - w])) *
        Math.sin(x * Math.PI) *
        Math.sin(y * Math.PI);
      X += weight * x;
      Y += weight * y;
      total += weight;
    }
  }
  return {
    level: (left + right) / (w * h),
    side: ((right - left) * 2) / (w * h),
    highlights: high / (w * h),
    cx: total ? X / total : 0.5,
    cy: total ? Y / total : 0.5,
  };
}
export function brightness(m: Light) {
  return m.highlights > 0.13
    ? -0.3
    : m.level < 65
      ? 0.5
      : m.level < 96
        ? 0.23
        : m.level > 202
          ? -0.25
          : 0;
}
export function observation(m: Light) {
  if (m.highlights > 0.13)
    return "亮部有点刺眼，先压一点曝光，看看细节回来了没。";
  if (m.level < 65) return "现场偏暗，找个支点靠一下，按快门时稳住。";
  if (Math.abs(m.side) > 19)
    return (m.side < 0 ? "左" : "右") + "边更亮，试试让光从侧面落在主体上。";
  if (m.level > 202) return "画面偏亮，点一下最亮的地方测光。";
  return "两边亮度接近，看看画面边缘有没有多余的东西。";
}
export function box(w: number, h: number, k: Look, m: Light) {
  const z = recipes[k].zoom;
  const width = Math.max(1, Math.round(w / z)),
    height = Math.max(1, Math.round(h / z));
  const focus = k === "film" ? (m.side > 0 ? 0.355 : 0.645) : 0.5;
  return {
    x: clamp(Math.round(w * m.cx - width * focus), 0, w - width),
    y: clamp(Math.round(h * m.cy - height * 0.53), 0, h - height),
    width,
    height,
  };
}
export type Guide = {
  camera: string;
  pose: string;
  stop: string;
  settings: string;
};
export function steps(s: Subject, k: Look, m: Light): Guide {
  const side = m.side < 0 ? "左" : "右";
  const pose = {
    人像: [
      "肩膀放松，先看向光源，再回头看镜头。",
      "侧过肩膀，手轻搭衣领，轻轻笑一下。",
      "朝留白一侧慢慢走，眼睛看向远处。",
      "侧脸朝亮处，微抬下巴，视线越过镜头。",
    ],
    风景: [
      "用一处近景压住画面下沿，保持地平线水平。",
      "专心拍最亮的一小片，排除周围干扰。",
      "让山脊、岸线或道路从角落切入，延伸到远处。",
      "找亮暗交界的轮廓，尽量让画面只有两三层。",
    ],
    静物: [
      "让物体之间留一点空隙，别让边缘碰在一起。",
      "转动物品，让光掠过表面的纹理。",
      "主体放一侧，另一边留给光和影子。",
      "让影子落在干净背景上，突出边缘。",
    ],
  }[s][looks.indexOf(k)];
  const [camera, stop] = {
    natural: [
      s === "人像"
        ? "手机抬到眼睛高度，稍微往侧边挪。"
        : "手机放平，先保留完整的环境。",
      s === "人像"
        ? "等头顶和背景里的竖线分开。"
        : "检查四角，保留完整的主体。",
    ],
    sun: [
      "靠近一点，把最有意思的细节放在中心。",
      s === "人像"
        ? "眼睛靠上方三分线，给下巴留出空隙。"
        : "细节占画面一半时停下。",
    ],
    film: [
      "给" + side + "侧多留些空间，把主体移到另一侧。",
      "让主体落到竖直的三分线上。",
    ],
    mono: ["横移一点，找一个明暗反差更大的角度。", "等主体轮廓和背景分开。"],
  }[k];
  return {
    camera,
    pose,
    stop,
    settings:
      (k === "natural" ? "1× 主摄" : "先用 1× 靠近，留意裁切") +
      " · " +
      (s === "人像" ? "点眼睛对焦" : "点主体对焦") +
      " · " +
      (m.level < 65 ? "靠稳手机" : "按亮部测光"),
  };
}
export type Source = HTMLImageElement | HTMLVideoElement;
export function dimensions(el: Source): [number, number] {
  return el instanceof HTMLVideoElement
    ? [el.videoWidth, el.videoHeight]
    : [el.naturalWidth, el.naturalHeight];
}
export function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("浏览器不支持图像处理。");
  return ctx;
}
export function measure(src: Source) {
  const c = canvas(64, 64);
  c.drawImage(src, 0, 0, 64, 64);
  return metering(c.getImageData(0, 0, 64, 64).data, 64, 64);
}
export async function loadPhoto(src: string) {
  const img = new Image();
  if (src.startsWith("https:")) img.crossOrigin = "anonymous";
  img.referrerPolicy = "no-referrer";
  img.src = src;
  await img.decode().catch(() => {
    throw Error("图片加载失败，请试试 JPEG、PNG 或 WebP 照片。");
  });
  if (!img.naturalWidth || img.naturalWidth * img.naturalHeight > 70000000)
    throw Error("图片过大，请缩小后再试。");
  return img;
}
// Render a still preview or export.
export function paint(
  ctx: CanvasRenderingContext2D,
  src: Source,
  k: Look,
  m: Light,
  ev: number,
) {
  const [w, h] = dimensions(src);
  if (!w || !h) return;
  const p = box(w, h, k, m);
  const { width, height } = ctx.canvas;
  ctx.drawImage(src, p.x, p.y, p.width, p.height, 0, 0, width, height);
  if (k === "natural" && !ev) return;
  const { sat, con, warm, exp } = recipes[k],
    gain = 2 ** (exp + ev);
  const rgb = ctx.getImageData(0, 0, width, height),
    a = rgb.data;
  for (let i = 0; i < a.length; i += 4) {
    const L = 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];
    const base = 128 * (1 - con) + L * (1 - sat) * con * gain;
    a[i] = base + a[i] * sat * con * gain * (1 + warm);
    a[i + 1] = base + a[i + 1] * sat * con * gain;
    a[i + 2] = base + a[i + 2] * sat * con * gain * (1 - warm);
  }
  ctx.putImageData(rgb, 0, 0);
}
export function renderPhoto(
  src: Source,
  k: Look,
  m: Light,
  ev: number,
  limit = 2160,
) {
  const [w, h] = dimensions(src);
  if (!w || !h) throw Error("请等取景画面出现。");
  const { width, height } = box(w, h, k, m);
  const f = Math.min(1, limit / Math.max(width, height));
  const ctx = canvas(
    Math.max(1, Math.round(width * f)),
    Math.max(1, Math.round(height * f)),
  );
  paint(ctx, src, k, m, ev);
  return ctx.canvas.toDataURL("image/jpeg", 0.94);
}
// Only a sparse edge guide is kept in memory. It is not a pose model.
export function trace(src: HTMLImageElement) {
  const [sw, sh] = dimensions(src),
    f = Math.min(1, 520 / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * f)),
    h = Math.max(1, Math.round(sh * f));
  const ctx = canvas(w, h);
  ctx.drawImage(src, 0, 0, w, h);
  const a = ctx.getImageData(0, 0, w, h).data;
  const out = ctx.createImageData(w, h),
    b = out.data;
  const l = (i: number) =>
    0.25 * a[i * 4] + 0.6 * a[i * 4 + 1] + 0.15 * a[i * 4 + 2];
  for (let i = w + 1; i < w * (h - 1); i++) {
    if (!((i + 1) % w) || !(i % w)) continue;
    const g = Math.abs(l(i - 1) - l(i + 1)) + Math.abs(l(i - w) - l(i + w));
    if (g > 24) {
      b[i * 4] = 226;
      b[i * 4 + 1] = 246;
      b[i * 4 + 2] = 255;
      b[i * 4 + 3] = Math.min(255, (g - 24) * 5);
    }
  }
  ctx.putImageData(out, 0, 0);
  return ctx.canvas.toDataURL();
}
