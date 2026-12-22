import { requestMatches } from "../portraitClient";
import {
  maxCandidates,
  appearance,
  appearanceDistance,
  toneDifference,
  type Appearance,
  type Match,
  type SceneAnalysis,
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
  const timer = setTimeout(abort, 4500);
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

async function loadCandidates(
  pool: Result[],
  original: Appearance,
  signal: AbortSignal,
) {
  type Candidate = NonNullable<Awaited<ReturnType<typeof thumbnail>>>;
  const photos: Candidate[] = [];
  let decoded = false;
  const until = Date.now() + 12500;
  // Keep the original aspect ratio and bind each thumbnail to its source.
  let budget = 1_180_000;
  for (
    let index = 0;
    index < pool.length && photos.length < maxCandidates && Date.now() < until;
    index += 5
  ) {
    signal.throwIfAborted();
    const batch = await Promise.all(
      pool.slice(index, index + 5).map((item) => thumbnail(item, signal)),
    );
    for (const next of batch) {
      if (!next) continue;
      decoded = true;
      if (
        next.jpeg.length > 95_000 ||
        next.jpeg.length > budget ||
        (original.color > 14 && next.stats.color < 8) ||
        toneDifference(original, next.stats) < 4 ||
        photos.some((p) => toneDifference(p.stats, next.stats) < 5)
      )
        continue;
      budget -= next.jpeg.length;
      photos.push(next);
      if (photos.length === maxCandidates) break;
    }
  }
  signal.throwIfAborted();
  if (!decoded) throw Error("候选照片加载失败，请稍后重试。");
  return photos;
}

export async function similarPhotos(
  scene: SceneAnalysis,
  ticket: string,
  original: string,
  signal: AbortSignal,
  progress: (s: string) => void,
): Promise<RankedPhoto[]> {
  const pool = await sceneCandidates(scene, signal);
  if (!pool.length) return [];
  progress("正在查看候选照片…");
  const stats = sample(await loadPhoto(original));
  const batch = await loadCandidates(pool, stats, signal);
  if (!batch.length) return [];
  progress(`正在对照原片，筛选 ${batch.length} 张实拍…`);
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
