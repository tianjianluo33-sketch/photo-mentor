import type { Subject } from "./vision";
export type Result = {
  src: string;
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

async function get(url: URL, parent: AbortSignal) {
  const req = new AbortController();
  const stop = () => req.abort();
  parent.throwIfAborted();
  parent.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 9000);
  try {
    const res = await fetch(url, {
      signal: req.signal,
      referrerPolicy: "no-referrer",
      credentials: "omit",
    });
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
      if (unsuitable.test(labels)) return [];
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
): Promise<Result[]> {
  const words = keywords(q);
  const person = subject === "人像";
  const score = (name: string) =>
    words.filter((w) => name.toLowerCase().includes(w)).length;
  const priority = (name: string) =>
    score(name) +
    (/unsplash|lifestyle|pexels/i.test(name) ? 2 : 0) +
    (person && /woman|man|girl|family|holding|smiling|people/i.test(name)
      ? 1
      : 0);
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({
    origin: "*",
    action: "query",
    generator: "search",
    gsrsearch: q + " filetype:bitmap",
    gsrnamespace: "6",
    gsrlimit: "24",
    prop: "imageinfo",
    iiprop: "url|extmetadata|mime",
    iiextmetadatafilter: "Artist|LicenseShortName|Categories",
    iiurlwidth: "960",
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
        (person &&
          (!people.test(name) ||
            unrelated.test(labels) ||
            /portrait gallery|interiors? of|interior |artworks|mirror portrait|geograph\.org/i.test(
              labels,
            ))) ||
        (subject && !score(name)) ||
        unsuitable.test(labels)
      )
        return [];
      return [
        {
          src,
          href: info.descriptionurl,
          name,
          author: plain(info.extmetadata?.Artist?.value) || "查看作者",
          licence:
            plain(info.extmetadata?.LicenseShortName?.value) || "查看许可",
          via: "Wikimedia Commons" as const,
        },
      ];
    })
    .sort((a, b) => priority(b.name) - priority(a.name));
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
  let reached = false;
  for (const source of [openverse, commons]) {
    signal.throwIfAborted();
    try {
      if (source === openverse && (subject === "人像" || subject === "静物")) {
        const photos = await openverse(q, signal, subject, true);
        if (photos.length) return photos.slice(0, 6);
      }
      const matches = await source(q, signal, subject);
      reached = true;
      if (matches.length) return matches.slice(0, 6);
    } catch {
      signal.throwIfAborted();
    }
  }
  if (!reached)
    throw Error("图库暂时连不上，可以重试、导入参考图或直接按方案拍。");
  return [];
}
