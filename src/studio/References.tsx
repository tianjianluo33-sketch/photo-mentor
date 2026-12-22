import { useEffect, useRef, useState } from "react";
import { Search, ExternalLink, Globe, Sparkles } from "lucide-react";
import {
  portraitEndpoint,
  requestPlan,
  requestReference,
} from "../portraitClient";
import type { PortraitPlan } from "../portrait";
import type { Subject } from "./vision";
import { loadPhoto, neutral, renderPhoto } from "./vision";
export type Reference = {
  src: string;
  name: string;
  source: string;
  href?: string;
  plan?: PortraitPlan;
};
type Result = {
  src: string;
  name: string;
  href: string;
  author: string;
  licence: string;
};
const plain = (s: string = "") =>
  s
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .slice(0, 75);
export async function searchPhotos(
  q: string,
  signal: AbortSignal,
): Promise<Result[]> {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({
    origin: "*",
    action: "query",
    generator: "search",
    gsrsearch: q + " filetype:bitmap",
    gsrnamespace: "6",
    gsrlimit: "12",
    prop: "imageinfo",
    iiprop: "url|extmetadata|mime",
    iiextmetadatafilter: "Artist|LicenseShortName",
    iiurlwidth: "960",
    format: "json",
    formatversion: "2",
  }).toString();
  const res = await fetch(url, { signal, referrerPolicy: "no-referrer" });
  if (!res.ok) throw Error("搜索暂时不可用。");
  const data = await res.json();
  if (data.error) throw Error("搜索暂时不可用。");
  return (data.query?.pages ?? []).flatMap((p: any) => {
    const info = p.imageinfo?.[0],
      src = info?.thumburl || info?.url;
    if (
      !/^https:\/\/(?:thumb|upload)\.wikimedia\.org\//.test(src) ||
      !info?.descriptionurl?.startsWith("https://commons.wikimedia.org/") ||
      !/^image\/(jpeg|webp|png)$/.test(info.mime)
    )
      return [];
    if (
      /(nud[eity]|erotic|undress|underwear|lingerie|bodysuit|porn|explicit|裸体|内衣)/i.test(
        p.title,
      )
    )
      return [];
    return [
      {
        src,
        href: info.descriptionurl,
        name: p.title.replace(/^File:/, "").replace(/\.\w+$/, ""),
        author: plain(info.extmetadata?.Artist?.value) || "查看作者",
        licence: plain(info.extmetadata?.LicenseShortName?.value) || "查看许可",
      },
    ];
  });
}
export function WebPhotos({
  subject,
  useRefImage,
}: {
  subject: Subject;
  useRefImage: (r: Reference) => void;
}) {
  const [q, query] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [status, say] = useState("");
  const last = useRef<AbortController | null>(null);
  useEffect(() => () => last.current?.abort(), []);
  async function search(term: string) {
    query(term);
    last.current?.abort();
    const req = new AbortController();
    last.current = req;
    setResults([]);
    say("正在找照片…");
    const timer = setTimeout(() => req.abort("timeout"), 14000);
    try {
      const items = await searchPhotos(term.trim(), req.signal);
      if (req.signal.aborted) return;
      setResults(items);
      say(items.length ? "" : "没有合适的图片，试试更简短的英文关键词。");
    } catch {
      if (!req.signal.aborted || req.signal.reason === "timeout")
        say("图库繁忙或网络中断，请重试或选择本机参考图。");
    } finally {
      clearTimeout(timer);
    }
  }
  const tags =
    subject === "人像"
      ? [
          ["窗边人像", "window light portrait"],
          ["街头人像", "street portrait"],
          ["剪影", "human silhouette sunset"],
        ]
      : subject === "风景"
        ? [
            ["湖畔", "lake sunset"],
            ["城市蓝调", "blue hour city skyline"],
            ["雪山", "mountain sunrise"],
          ]
        : [
            ["咖啡", "coffee still life"],
            ["花卉", "flower closeup"],
            ["器物", "ceramic still life"],
          ];
  return (
    <div className="stack web">
      <form
        className="row field"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) search(q);
        }}
      >
        <Search size={18} />
        <input
          placeholder="地点、物品或风格"
          aria-label="搜索参考照片"
          value={q}
          onChange={(e) => query(e.target.value)}
        />
        <button disabled={!q.trim()}>搜索</button>
      </form>
      <div className="row chips">
        {tags.map(([tag, term]) => (
          <button key={term} onClick={() => search(term)}>
            {tag}
          </button>
        ))}
      </div>
      <small>
        <Globe size={13} /> 在 Wikimedia Commons
        搜索。仅发送关键词，请自行核对每张照片的作者与许可。
      </small>
      {status && <p role="status">{status}</p>}
      <div className="onlineGrid">
        {results.map((item) => (
          <article key={item.href}>
            <button
              onClick={() =>
                useRefImage({
                  name: item.name,
                  source: "网络参考",
                  src: item.src,
                  href: item.href,
                })
              }
            >
              <img
                src={item.src}
                loading="lazy"
                referrerPolicy="no-referrer"
                alt={item.name}
              />
              用作轮廓
            </button>
            <a target="_blank" rel="noreferrer" href={item.href}>
              {item.author} · {item.licence} <ExternalLink size={12} />
            </a>
          </article>
        ))}
      </div>
    </div>
  );
}
export function AiPhoto({
  photo,
  onUse,
  demo,
}: {
  photo: HTMLImageElement;
  onUse: (r: Reference) => void;
  demo: boolean;
}) {
  const [status, say] = useState("idle");
  const [error, alert] = useState("");
  const [plan, show] = useState<PortraitPlan | null>(null);
  const [generated, done] = useState("");
  const ticket = useRef(""),
    pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const req = new AbortController();
    if (!portraitEndpoint) say("off");
    else
      fetch(portraitEndpoint + "/status", { signal: req.signal })
        .then((r) => r.json())
        .then((r) => say(r.configured ? "ready" : "off"))
        .catch(() => {
          if (!req.signal.aborted) say("off");
        });
    return () => {
      req.abort();
      pending.current?.abort();
    };
  }, []);
  async function run() {
    const req = new AbortController();
    pending.current = req;
    alert("");
    try {
      if (!ticket.current) {
        say("正在分析人物和环境…");
        const result = await requestPlan(
          renderPhoto(photo, "natural", neutral, 0, 1280),
          "phone",
          "普通手机",
          req.signal,
        );
        show(result.plan);
        ticket.current = result.ticket;
      }
      say("正在生成参考人像…");
      const src = await requestReference(ticket.current, req.signal);
      done(src);
      say("done");
    } catch (e) {
      if (req.signal.aborted) return;
      if (e instanceof Error && "status" in e && e.status === 410) {
        ticket.current = "";
        show(null);
      }
      alert(e instanceof Error ? e.message : "未能完成，请重试。");
      say("ready");
    }
  }
  return (
    <div className="stack">
      {status === "off" ? (
        demo ? (
          <>
            <p className="message">
              这是配套的 AI 教学样片。尚未连接模型，没有上传照片或实时生成。
            </p>
            <img
              className="generated"
              alt="AI 教学样片，窗边半身侧肩"
              src="./portrait-example/window-portrait.webp"
            />
            <button
              className="primary"
              onClick={() =>
                onUse({
                  src: "./portrait-example/window-portrait.webp",
                  source: "AI 教学样片",
                  name: "窗边侧肩人像",
                })
              }
            >
              跟着样片拍
            </button>
          </>
        ) : (
          <p className="message">
            尚未连接人像模型。请使用本地构图或导入一张参考图。接入项目的 AI
            服务后，可根据现场人像生成新姿势。
          </p>
        )
      ) : (
        <>
          {status === "ready" ? (
            <>
              <small>
                仅适用于有人物的现场照。点击后会把压缩照片通过项目服务发送给
                OpenAI，分析并生成一张参考图。请先获得被摄者同意，可能消耗模型额度。
              </small>
              <button className="primary" onClick={run}>
                <Sparkles size={17} />
                {ticket.current ? "重试生图" : "同意上传并生成"}
              </button>
            </>
          ) : (
            status !== "done" && (
              <small role="status">
                {status === "idle" ? "检查服务状态…" : status}
              </small>
            )
          )}
          {error && <div role="alert">{error}</div>}
          {plan && (
            <>
              <strong>{plan.title}</strong>
              <span>
                {plan.camera} {plan.pose}
              </span>
            </>
          )}
          {generated && plan && (
            <>
              <img
                className="generated"
                src={generated}
                alt="AI 生成参考人像"
              />
              <button
                className="primary"
                onClick={() =>
                  onUse({
                    src: generated,
                    name: plan.title,
                    source: "AI 生成",
                    plan,
                  })
                }
              >
                用这张带拍
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
