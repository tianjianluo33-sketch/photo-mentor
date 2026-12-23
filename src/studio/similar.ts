import { requestMatches } from "../portraitClient";
import {
  maxCandidates,
  appearance,
  appearanceDistance,
  toneDifference,
  type Appearance,
  type Match,
  type SceneAnalysis,
  type ScenePreview,
} from "./scene";
import { loadPhoto } from "./vision";
import { sceneCandidates, type Result } from "./search";

export type RankedPhoto = Result & { match: Match; distance: number };

const maxSide = 256;

function sample(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 12;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0, 12, 12);
  return appearance(
    ctx.getImageData(0, 0, 12, 12).data,
    image.naturalWidth / image.naturalHeight,
  );
}

async function thumbnail(item: Result, signal: AbortSignal) {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";
  const abort = () => image.removeAttribute("src");
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 2500);
  try {
    image.src = item.thumbnail ?? item.src;
    await image.decode();
    const w = image.naturalWidth,
      h = image.naturalHeight;
    if (Math.min(w, h) < 90 || Math.max(w / h, h / w) > 3) return;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const scale = Math.min(1, maxSide / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL("image/jpeg", 0.78);
    return { jpeg, stats: sample(image), item };
  } catch {
    signal.throwIfAborted();
    // Individual missing or cross-origin thumbnails are never sent or displayed.
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

type Candidate = NonNullable<Awaited<ReturnType<typeof thumbnail>>>;

function distinctPhoto(
  next: Candidate,
  original: Appearance,
  photos: Candidate[],
) {
  return (
    next.jpeg.length <= 95_000 &&
    !(original.color > 14 && next.stats.color < 8) &&
    toneDifference(original, next.stats) >= 4 &&
    !photos.some((p) => toneDifference(p.stats, next.stats) < 5)
  );
}

async function loadCandidates(
  pool: Result[],
  original: Appearance,
  signal: AbortSignal,
  prefetched: Map<string, ReturnType<typeof thumbnail>>,
  count: (n: number, photo?: Candidate) => void,
) {
  // Rolling slots let a fast thumbnail start as soon as one slot frees up.
  // Restore source order before deduplication and numbering for the model.
  const loaded: (Candidate | undefined)[] = [];
  let cursor = 0,
    completed = 0;
  const until = Date.now() + 4500;
  async function worker() {
    while (cursor < pool.length && Date.now() < until) {
      signal.throwIfAborted();
      const i = cursor++;
      const item = pool[i];
      loaded[i] = await (prefetched.get(item.src) ?? thumbnail(item, signal));
      count(++completed, loaded[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, pool.length) }, worker));
  signal.throwIfAborted();
  if (!loaded.some(Boolean)) throw Error("候选照片加载失败，请稍后重试。");
  const photos: Candidate[] = [];
  let budget = 1_180_000;
  for (const next of loaded) {
    if (
      !next ||
      next.jpeg.length > budget ||
      !distinctPhoto(next, original, photos)
    )
      continue;
    budget -= next.jpeg.length;
    photos.push(next);
    if (photos.length === maxCandidates) break;
  }
  return photos;
}

function searchKey(scene: SceneAnalysis | ScenePreview) {
  return JSON.stringify([scene.subject, scene.discovery]);
}

export function prepareGallery(
  scene: SceneAnalysis | ScenePreview,
  signal: AbortSignal,
) {
  const early = new Map<string, ReturnType<typeof thumbnail>>();
  const pending = sceneCandidates(scene, signal, (items) => {
    for (const item of items.slice(0, 2)) {
      if (!early.has(item.src) && early.size < 6)
        early.set(
          item.src,
          thumbnail(item, signal).catch(() => undefined),
        );
    }
  });
  // A cancelled analysis may never consume this lookup.
  void pending.catch(() => {});
  return { key: searchKey(scene), pending, early, signal };
}

export type Gallery = ReturnType<typeof prepareGallery>;

export async function similarPhotos(
  scene: SceneAnalysis,
  ticket: string,
  original: string,
  signal: AbortSignal,
  progress: (stage: "load" | "match", detail: string) => void,
  preview: (items: Result[]) => void,
  gallery?: Gallery,
): Promise<RankedPhoto[]> {
  const { early, pending } =
    gallery && !gallery.signal.aborted && gallery.key === searchKey(scene)
      ? gallery
      : prepareGallery(scene, signal);
  const [pool, stats] = await Promise.all([
    pending,
    loadPhoto(original).then(sample),
  ]);
  signal.throwIfAborted();
  if (!pool.length) return [];
  const ready: Candidate[] = [];
  const update = (n: number, next?: Candidate) => {
    progress("load", "读取候选照片 · " + n + "/" + pool.length);
    if (next && ready.length < 5 && distinctPhoto(next, stats, ready)) {
      ready.push(next);
      preview(ready.map((c) => c.item));
    }
  };
  update(0);
  const batch = await loadCandidates(pool, stats, signal, early, update);
  if (!batch.length) return [];
  progress("match", "比对 " + batch.length + " 张实拍的构图与光线");
  const matches = await requestMatches(
    ticket,
    batch.map((candidate) => candidate.jpeg),
    signal,
  );
  return matches.map((match) => ({
    ...batch[match.number - 1].item,
    distance: appearanceDistance(stats, batch[match.number - 1].stats),
    match,
    tip: match.tip,
  }));
}
