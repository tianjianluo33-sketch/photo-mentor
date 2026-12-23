import {
  groups,
  looks,
  priority,
  subjects,
  type Guide,
  type Look,
  type Profile,
  type Subject,
} from "./vision.ts";
import { validMotion, type Motion } from "./poses/plan.ts";

export const sources = ["user", "environment", "album"] as const;
export type ShotSource = (typeof sources)[number];
export const subjectsWithAuto = ["自动", ...subjects] as const;
export type Focus = (typeof subjectsWithAuto)[number];

export type SceneContext = {
  source: ShotSource;
  focus: Focus;
  orientation: "vertical" | "horizontal" | "square";
  group: string;
  tastes: Look[];
};

export function sceneContext(
  profile: Profile,
  source: ShotSource,
  focus: Focus,
  width: number,
  height: number,
): SceneContext {
  // Only send the names of preferred styles, never the history or the entire profile.
  const liked = new Set([
    ...profile.likes,
    ...(profile.remember ? profile.history : []),
  ]);
  return {
    source,
    focus,
    orientation:
      width === height ? "square" : width > height ? "horizontal" : "vertical",
    group: profile.group,
    tastes: priority(profile)
      .filter((look) => liked.has(look))
      .slice(0, 2),
  };
}

export function isSceneContext(value: unknown): value is SceneContext {
  if (!value || typeof value !== "object") return false;
  const v = value as SceneContext;
  return (
    sources.includes(v.source) &&
    subjectsWithAuto.includes(v.focus) &&
    ["vertical", "horizontal", "square"].includes(v.orientation) &&
    groups.includes(v.group) &&
    Array.isArray(v.tastes) &&
    v.tastes.length <= 2 &&
    v.tastes.every((t) => looks.includes(t))
  );
}

export type Idea = Guide & {
  motion?: Motion | null;
  title: string;
  why: string;
  query: string;
  look: Look;
};

export type SceneAnalysis = {
  subject: Subject;
  observation: string;
  light: string;
  ideas: Idea[];
  discovery?: Discovery;
};

// Only these short, descriptive terms can leave the app for public galleries.
export type Discovery = {
  terms: string[];
  categories: string[];
  landmark?: string;
};
export type ScenePreview = {
  subject: Subject;
  cameras: string[];
  discovery: Discovery;
};
export function isScenePreview(value: unknown): value is ScenePreview {
  const p = value as ScenePreview;
  return Boolean(
    p &&
    subjects.includes(p.subject) &&
    isDiscovery(p.discovery) &&
    Array.isArray(p.cameras) &&
    p.cameras.length === 3 &&
    p.cameras.every(
      (cue) => short(cue) && cue.length <= 28 && !/[\r\n<>]|https?:/i.test(cue),
    ) &&
    new Set(p.cameras.map((cue) => cue.trim())).size === 3,
  );
}
export const galleryPattern = "^[a-zA-Z]+( [a-zA-Z]+){0,6}$";
const galleryWords = new RegExp(galleryPattern);
export function isDiscovery(value: unknown): value is Discovery {
  const d = value as Discovery;
  const phrases = (a: unknown, min: number, max: number) =>
    Array.isArray(a) &&
    a.length >= min &&
    a.length <= max &&
    a.every(
      (s) => typeof s === "string" && s.length <= 64 && galleryWords.test(s),
    );
  return Boolean(
    d &&
    phrases(d.terms, 2, 2) &&
    phrases(d.categories, 1, 6) &&
    (d.landmark === undefined ||
      d.landmark === "" ||
      phrases([d.landmark], 1, 1)),
  );
}

export const maxCandidates = 25;

// The app samples a 12 × 12 image. These descriptors stay on the device.
export function appearance(pixels: Uint8ClampedArray, ratio: number) {
  const tones: number[] = [];
  let color = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2];
    tones.push((r + 2 * g + b) / 4);
    color += Math.max(r, g, b) - Math.min(r, g, b);
  }
  return { tones, color: color / tones.length, ratio };
}
export type Appearance = ReturnType<typeof appearance>;

export function toneDifference(a: Appearance, b: Appearance) {
  return (
    a.tones.reduce((sum, t, i) => sum + Math.abs(t - b.tones[i]), 0) /
    a.tones.length
  );
}
export function appearanceDistance(a: Appearance, b: Appearance) {
  return (
    toneDifference(a, b) +
    Math.abs(a.color - b.color) * 0.6 +
    Math.abs(Math.log(a.ratio / b.ratio)) * 40
  );
}

export type Match = {
  number: number;
  score: number;
  idea: number;
  tip: string;
};
export function isMatchList(value: unknown, count: number): value is Match[] {
  return (
    Array.isArray(value) &&
    value.length <= 8 &&
    new Set(value.map((m) => m?.number)).size === value.length &&
    value.every(
      (m) =>
        m &&
        Number.isInteger(m.number) &&
        m.number >= 1 &&
        m.number <= count &&
        Number.isInteger(m.score) &&
        m.score >= 7 &&
        m.score <= 9 &&
        Number.isInteger(m.idea) &&
        m.idea >= 0 &&
        m.idea <= 2 &&
        short(m.tip),
    )
  );
}

const short = (s: unknown): s is string =>
  typeof s === "string" && s.trim().length > 0 && s.length <= 220;

// Automatic queries are short photographic keywords, never URLs, numbers or OCR.
export const queryPattern = "^[a-zA-Z]+( [a-zA-Z]+){1,4}$";
const safeWords = new RegExp(queryPattern);

export function isSceneAnalysis(value: unknown): value is SceneAnalysis {
  if (!value || typeof value !== "object") return false;
  const v = value as SceneAnalysis;
  return (
    subjects.includes(v.subject) &&
    (v.discovery === undefined || isDiscovery(v.discovery)) &&
    short(v.observation) &&
    short(v.light) &&
    Array.isArray(v.ideas) &&
    v.ideas.length === 3 &&
    v.ideas.every(
      (i) =>
        i &&
        looks.includes(i.look) &&
        (i.motion == null || validMotion(i.motion)) &&
        [i.title, i.why, i.camera, i.pose, i.stop, i.settings, i.query].every(
          short,
        ) &&
        i.query.length <= 64 &&
        safeWords.test(i.query),
    ) &&
    (["title", "camera", "query"] as const).every(
      (key) =>
        new Set(v.ideas.map((i) => i[key].trim().toLowerCase())).size === 3,
    )
  );
}
