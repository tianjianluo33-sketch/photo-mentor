import type { Subject } from "./vision";
import {
  maxCandidates,
  type SceneAnalysis,
  type ScenePreview,
} from "./scene.ts";
type SearchScene = SceneAnalysis | ScenePreview;
function galleryTerms(scene: SearchScene) {
  return (
    scene.discovery?.terms ??
    ("ideas" in scene ? scene.ideas.map((i) => i.query) : [])
  );
}
export type Result = {
  src: string;
  thumbnail?: string;
  tip?: string;
  name: string;
  href: string;
  author: string;
  licence: string;
  licenceUrl?: string;
  via: "Openverse" | "Wikimedia Commons";
};

const plain = (s: unknown) =>
  typeof s === "string"
    ? s
        .replace(/<[^>]*>/g, "")
        .replace(/&amp;/g, "&")
        .trim()
        .slice(0, 90)
    : "";
const unsuitable =
  /\b(nude|nudes|nudity|naked|erotic|undress|underwear|lingerie|bodysuit|porn|explicit|nsfw|painting|paintings|museum|illustration|drawing|screenshot|diagram|rendering|artwork|sketch|oil on canvas)\b|裸体|内衣|油画|插画/i;
const secure = (s: unknown): s is string =>
  typeof s === "string" && /^https:\/\/[A-Za-z0-9.-]+\//.test(s);

const retryAfter = new Map<string, number>();
async function get(url: URL, parent: AbortSignal) {
  const req = new AbortController();
  const stop = () => req.abort();
  parent.throwIfAborted();
  if ((retryAfter.get(url.host) ?? 0) > Date.now()) throw Error("图库限流");
  parent.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 9000);
  try {
    const res = await fetch(url, {
      signal: req.signal,
      referrerPolicy: "no-referrer",
      credentials: "omit",
    });
    if (res.status === 429) {
      const delay = Number(res.headers.get("Retry-After"));
      if (delay > 0 && Number.isFinite(delay))
        retryAfter.set(url.host, Date.now() + delay * 1000);
    }
    if (!res.ok) throw Error();
    const data = await res.json();
    if (data.error) throw Error();
    return data;
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", stop);
  }
}

type OpenPhoto = {
  id: string;
  title: string;
  creator: string;
  foreign_landing_url: string;
  license: string;
  license_version: string;
  license_url: string;
  mature: boolean;
  tags?: { name: string }[];
};

const people =
  /\b(portraits?|person|people|man|woman|female|male|face|couple|selfie|model|girl|boy|family|lady|men|women|friends|hands?|eyes|holding|smiling)\b/i;
const unrelated =
  /\b(pet|dog|puppy|cat|kitten|bird|statue|planet|jupiter|galaxy|software|glazing|diagram|architecture|politician|official portrait|portrait gallery|self portrait in a mirror)\b/i;
function keywords(q: string) {
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(
      (w) =>
        ![
          "in",
          "a",
          "and",
          "at",
          "of",
          "by",
          "with",
          "the",
          "on",
          "from",
        ].includes(w),
    );
}

async function openverse(
  q: string,
  signal: AbortSignal,
  subject?: Subject,
  stock = false,
): Promise<Result[]> {
  const words = keywords(q);
  // Use two core terms for stock photos and keep the rest for ranking.
  const person = subject === "人像";
  const key = words.find((w) => people.test(w));
  const main = person && key ? [key, ...words.filter((w) => w !== key)] : words;
  const url = new URL("https://api.openverse.org/v1/images/");
  url.search = new URLSearchParams({
    q: stock ? main.slice(0, 2).join(" ") : q,
    ...(stock ? { source: "stocksnap" } : {}),
    mature: "false",
    category: "photograph",
    page_size: "12",
  }).toString();
  const data = await get(url, signal);
  // Rank by overlap with the plan's subject and scene. Prefer different photographers.
  const pool: OpenPhoto[] = data.results;
  const matches = pool
    .flatMap((item) => {
      if (
        item.mature !== false ||
        !/^[a-f0-9-]{36}$/.test(item.id) ||
        !secure(item.foreign_landing_url) ||
        !item.license
      )
        return [];
      const name = plain(item.title);
      const labels = [name, ...(item.tags ?? []).map((t) => plain(t.name))]
        .join(" ")
        .toLowerCase();
      if (
        unsuitable.test(labels) ||
        /\b(ai.generated|generative ai|midjourney)\b/i.test(labels)
      )
        return [];
      if (person && (unrelated.test(labels) || !people.test(labels))) return [];
      if (subject && words.filter((w) => labels.includes(w)).length < 2)
        return [];
      const score = words.reduce(
        (s, w, i) => s + (labels.includes(w) ? (i === 0 ? 3 : 1) : 0),
        0,
      );
      return [{ item, name, score }];
    })
    .sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  return matches.flatMap(({ item, name }) => {
    const author = plain(item.creator);
    if ((author && seen.has(author)) || seen.has(item.id)) return [];
    seen.add(author);
    seen.add(item.id);
    return [
      {
        src: "https://api.openverse.org/v1/images/" + item.id + "/thumb/",
        name: name || q,
        author: author || "查看作者",
        licence: [
          plain(item.license).toUpperCase(),
          plain(item.license_version),
        ]
          .join(" ")
          .trim(),
        licenceUrl: secure(item.license_url) ? item.license_url : undefined,
        href: item.foreign_landing_url,
        via: "Openverse" as const,
      },
    ];
  });
}

type CommonPhoto = {
  title: string;
  imageinfo?: {
    thumburl?: string;
    url: string;
    descriptionurl: string;
    mime: string;
    extmetadata?: Record<string, { value: string }>;
  }[];
};
async function commons(
  q: string,
  signal: AbortSignal,
  subject?: Subject,
  category?: string,
  small = false,
): Promise<Result[]> {
  const words = [...new Set(keywords(q))];
  const person = subject === "人像";
  const score = (name: string) =>
    words.filter((w) => name.toLowerCase().includes(w)).length;
  const priority = (name: string, categories: string) =>
    score(name) +
    (/unsplash|lifestyle|pexels/i.test(name) ? 2 : 0) +
    (person && /woman|man|girl|family|holding|smiling|people/i.test(name)
      ? 1
      : 0) +
    (small && person ? score(categories) : 0) -
    (small &&
    person &&
    /\b(?:18\d\d|19[0-6]\d|sepia|archives?|film stills?)\b/i.test(
      name + " " + categories,
    )
      ? 5
      : 0);
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({
    origin: "*",
    action: "query",
    ...(category
      ? {
          generator: "categorymembers",
          gcmtitle: "Category:" + category,
          gcmtype: "file",
          gcmlimit: "40",
        }
      : {
          generator: "search",
          gsrsearch: q + " filetype:bitmap",
          gsrnamespace: "6",
          gsrlimit: "24",
        }),
    prop: "imageinfo",
    iiprop: "url|extmetadata|mime",
    iiextmetadatafilter: "Artist|LicenseShortName|Categories",
    iiurlwidth: small ? "330" : "960",
    format: "json",
    formatversion: "2",
  }).toString();
  const data = await get(url, signal);
  const pages: CommonPhoto[] = data.query?.pages ?? [];
  return pages
    .flatMap((p) => {
      const info = p.imageinfo?.[0],
        src = info?.thumburl || info?.url;
      const name = plain(p.title)
        .replace(/^File:/, "")
        .replace(/\.\w+$/, "")
        .replaceAll("_", " ");
      const categories = String(
        info?.extmetadata?.Categories?.value ?? "",
      ).slice(0, 1600);
      const labels = name + " " + categories;
      if (
        !src ||
        !/^https:\/\/(?:thumb|upload)\.wikimedia\.org\//.test(src) ||
        !info?.descriptionurl?.startsWith("https://commons.wikimedia.org/") ||
        !/^image\/(jpeg|webp|png)$/.test(info.mime) ||
        (small &&
          (!info.thumburl ||
            /\b(maps?|paintings?|engravings?|drawings?|illustrations?|scans?|postcards?|lithographs?|montage|logos?|historical images|prints?|ai.generated|generative ai|dall.e|midjourney|screenshots?)\b/i.test(
              labels,
            ))) ||
        (person &&
          !category &&
          (!people.test(name) ||
            unrelated.test(labels) ||
            /portrait gallery|interiors? of|interior |artworks|mirror portrait|geograph\.org/i.test(
              labels,
            ))) ||
        (subject && !category && !score(name)) ||
        unsuitable.test(labels)
      )
        return [];
      return [
        {
          priority: priority(name, categories),
          src: small ? src.replace(/\/330px-/, "/960px-") : src,
          ...(small ? { thumbnail: src } : {}),
          href: info.descriptionurl,
          name,
          author: plain(info.extmetadata?.Artist?.value) || "查看作者",
          licence:
            plain(info.extmetadata?.LicenseShortName?.value) || "查看许可",
          via: "Wikimedia Commons" as const,
        },
      ];
    })
    .sort((a, b) => b.priority - a.priority)
    .map(({ priority: _, ...item }) => item);
}

// Check exact Commons categories independently of the keyword index. A category
// can include files whose title is just a camera filename or a local-language name.
export function categoryNames(scene: SearchScene) {
  const { discovery, subject } = scene;
  const terms = galleryTerms(scene);
  const words = new Set(
    keywords([...terms, ...(discovery?.categories ?? [])].join(" ")),
  );
  const specific: string[] = [];
  if (subject === "人像") {
    const who =
      words.has("woman") || words.has("women")
        ? "Women"
        : words.has("man") || words.has("men")
          ? "Men"
          : "People";
    if (words.has("window") || words.has("windows"))
      specific.push(who + " at windows", "Window light portraits");
    if (words.has("coffee"))
      specific.push("People with coffee", "People drinking coffee");
    if (
      words.has("cup") ||
      words.has("mug") ||
      words.has("cups") ||
      words.has("mugs")
    )
      specific.push(who + " holding cups", who + " with mugs");
    if (words.has("beach")) specific.push("People on beaches");
  }
  if (words.has("mountain") || words.has("peak")) {
    if (words.has("alpenglow")) specific.push("Alpenglow");
    for (const time of ["sunrise", "sunset"])
      if (words.has(time)) specific.push("Mountains at " + time);
  }
  if (words.has("miniature") && (words.has("room") || words.has("interior")))
    specific.push("Dollhouses");
  const names = discovery?.categories ?? [];
  return [
    ...new Set([
      ...(subject === "风景" && discovery?.landmark
        ? [discovery.landmark]
        : []),
      ...specific.slice(0, 1),
      ...names.filter(
        (n) =>
          n.split(" ").length > 1 &&
          subject === "人像" &&
          /holding|at |with |drinking/i.test(n),
      ),
      ...names.slice(0, 1),
      ...specific.slice(1, 3),
      ...names.slice(1),
      ...specific.slice(3),
      ...terms.map((t) => t[0].toUpperCase() + t.slice(1)),
    ]),
  ];
}

async function albums(scene: SearchScene, signal: AbortSignal, words: string) {
  const names = categoryNames(scene);
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({
    origin: "*",
    action: "query",
    prop: "categoryinfo",
    format: "json",
    formatversion: "2",
    titles: names.map((n) => "Category:" + n).join("|"),
  }).toString();
  const data = await get(url, signal);
  const pages: { title: string; categoryinfo?: { files: number } }[] =
    data.query?.pages ?? [];
  const valid = new Set(
    pages.filter((p) => p.categoryinfo?.files).map((p) => p.title.slice(9)),
  );
  const chosen = names.filter((n) => valid.has(n)).slice(0, 2);
  const lists = await Promise.allSettled(
    chosen.map((name) => commons(words, signal, scene.subject, name, true)),
  );
  signal.throwIfAborted();
  return lists.flatMap((l) => (l.status === "fulfilled" ? [l.value] : []));
}

export function mixCandidates(groups: Result[][]) {
  const seen = new Set<string>(),
    pool: Result[] = [];
  const limit = maxCandidates + 7;
  for (
    let i = 0;
    groups.some((g) => i < g.length) && pool.length < limit;
    i++
  ) {
    for (const list of groups) {
      const item = list[i];
      if (!item || seen.has(item.src) || seen.has(item.href)) continue;
      pool.push(item);
      seen.add(item.src);
      seen.add(item.href);
      if (pool.length === limit) break;
    }
  }
  return pool;
}

export function sceneQueries(scene: SearchScene) {
  const [first, second] = galleryTerms(scene);
  const landmark = scene.subject === "风景" ? scene.discovery?.landmark : "";
  if (landmark) {
    const words = keywords([first, second].join(" "));
    const lighting = [
      "alpenglow",
      "sunrise",
      "sunset",
      "dawn",
      "dusk",
      "twilight",
      "night",
      "fog",
      "winter",
      "snow",
      "reflection",
    ].find((w) => words.includes(w));
    return [lighting ? landmark + " " + lighting : landmark, landmark];
  }
  if (scene.subject === "人像") {
    const keepPerson = (term: string) =>
      people.test(term) ? term : "portrait " + term;
    return [keepPerson(first), keepPerson(second)];
  }
  return [first, second];
}

export async function sceneCandidates(
  scene: SearchScene,
  signal: AbortSignal,
  onBatch?: (items: Result[]) => void,
) {
  const [first, second] = sceneQueries(scene);
  const { subject } = scene;
  const terms = [first, second, ...(scene.discovery?.categories ?? [])].join(
    " ",
  );
  signal.throwIfAborted();
  // Give all sources a shared deadline, including the category lookup and
  // its follow-up queries. Completed sources survive a slow sibling.
  const search = new AbortController();
  const stop = () => search.abort();
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 4500);
  const limit = search.signal;
  const sources = [
    commons(first, limit, subject, undefined, true).then((r) => [r]),
    openverse(first, limit, subject, subject === "人像").then((r) => [r]),
    ...(first.toLowerCase() === second.toLowerCase()
      ? []
      : [commons(second, limit, subject, undefined, true).then((r) => [r])]),
    albums(scene, limit, terms),
  ];
  const groups = await Promise.allSettled(
    sources.map(async (source) => {
      const lists = await source;
      if (!signal.aborted) lists.forEach((items) => onBatch?.(items));
      return lists;
    }),
  );
  clearTimeout(timer);
  signal.removeEventListener("abort", stop);
  signal.throwIfAborted();
  const pools = groups.flatMap((g) =>
    g.status === "fulfilled" ? g.value : [],
  );
  if (!pools.length) throw Error("暂时连不上图库。可以稍后重试或导入参考图。");
  return mixCandidates(pools);
}

export async function searchPhotos(
  q: string,
  signal: AbortSignal,
  subject?: Subject,
): Promise<Result[]> {
  // "window profile" alone finds technical drawings. Retain a human
  // subject in automatic portrait searches, without changing a manual query.
  if (subject === "人像" && !people.test(q)) {
    const terms = keywords(q).filter((w) => w !== "profile");
    q = ["portrait", ...terms].join(" ");
  }
  signal.throwIfAborted();
  const request = new AbortController();
  const stop = () => request.abort();
  signal.addEventListener("abort", stop, { once: true });
  let reached = false;
  async function openPhotos() {
    if (subject === "人像" || subject === "静物") {
      const stock = await openverse(q, request.signal, subject, true);
      if (stock.length) return stock;
    }
    return openverse(q, request.signal, subject);
  }
  try {
    // A fast empty response should never hide another gallery's photos.
    const sources = [openPhotos(), commons(q, request.signal, subject)];
    const matches = await Promise.any(
      sources.map(async (source) => {
        const items = await source;
        reached = true;
        if (!items.length) throw Error("empty");
        return items;
      }),
    );
    signal.throwIfAborted();
    return matches.slice(0, 6);
  } catch {
    signal.throwIfAborted();
    if (reached) return [];
    throw Error("图库暂时连不上，可以重试、导入参考图或直接按方案拍。");
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
