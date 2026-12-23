import { useEffect, useRef, useState } from "react";
import { Search, ExternalLink, Globe, Scan, X } from "lucide-react";
import type { Subject, Guide } from "./vision";
import { searchPhotos, type Result } from "./search";
import { similarPhotos, type RankedPhoto, type Gallery } from "./similar";
import type { SceneAnalysis } from "./scene";
import { stillJPEG } from "./CameraView";
import { usePose, PoseChoice, followLabel } from "./poses/PoseChoice";
import type { Target } from "./poses/body";
import { ClaudeRank } from "./Claude";
import { SceneProgress, type Stage } from "./SceneProgress";

export type Reference = {
  src: string;
  name: string;
  source: string;
  href?: string;
  plan?: Guide;
  target?: Target;
};

const tags = {
  人像: [
    ["窗边人像", "window light portrait"],
    ["街头人像", "street portrait"],
    ["剪影", "human silhouette sunset"],
  ],
  风景: [
    ["湖畔", "lake sunset"],
    ["城市蓝调", "blue hour city skyline"],
    ["雪山", "mountain sunrise"],
  ],
  静物: [
    ["咖啡", "coffee still life"],
    ["花卉", "flower closeup"],
    ["器物", "ceramic still life"],
  ],
};

function Preview({
  item,
  needsScene,
  close,
  usePhoto,
}: {
  item: Result;
  needsScene: boolean;
  close: () => void;
  usePhoto: (src: string, target?: Target) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [photo, prepare] = useState<string>();
  const [failed, fail] = useState(false);
  const [src, display] = useState(item.src);
  const pose = usePose(needsScene ? undefined : photo);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      className="refDialog poseRefDialog"
      ref={dialog}
      onClose={close}
      aria-label="参考图大图"
    >
      <div className="stack">
        <div className="row between">
          <b>{item.via}</b>
          <button className="icon" aria-label="关闭大图" onClick={close}>
            <X size={19} />
          </button>
        </div>
        <img
          src={src}
          onLoad={(e) => {
            try {
              prepare(stillJPEG(e.currentTarget, 1600, 0.97));
            } catch {
              fail(true);
            }
          }}
          onError={() => {
            if (item.thumbnail && src !== item.thumbnail)
              display(item.thumbnail);
            else fail(true);
          }}
          alt={item.name}
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
        />
        {item.tip && <p className="matchTip">{item.tip}</p>}
        {photo && !needsScene && <PoseChoice pose={pose} small />}
        <a target="_blank" rel="noreferrer" href={item.href}>
          {item.name} · {item.author} <ExternalLink size={14} />
        </a>
        <small>
          请核对原作许可 ·{" "}
          <a
            href={item.licenceUrl || item.href}
            target="_blank"
            rel="noreferrer"
          >
            {item.licence}
          </a>
        </small>
        {failed && (
          <small role="alert">这张图暂时无法读取，请换一张参考图。</small>
        )}
        <button
          className="primary poseFollow"
          disabled={!photo || (!!pose.busy && !pose.target)}
          onClick={() => photo && usePhoto(photo, pose.target)}
        >
          <Scan size={18} />
          {!photo
            ? "准备参考图"
            : needsScene
              ? "选这张，去拍现场照"
              : followLabel(pose)}
        </button>
      </div>
    </dialog>
  );
}

export function WebPhotos({
  gallery,
  subject,
  useRefImage,
  needsScene = false,
  autoQuery = "",
  large = false,
  scene,
  original,
  ticket = "",
  claude = false,
  selected = 0,
}: {
  subject: Subject;
  useRefImage: (r: Reference) => void;
  needsScene?: boolean;
  autoQuery?: string;
  large?: boolean;
  scene?: SceneAnalysis;
  original?: string;
  ticket?: string;
  claude?: boolean;
  selected?: number;
  gallery?: Gallery;
}) {
  const [q, query] = useState(autoQuery);
  const [active, run] = useState<{ term: string; origin: string } | null>(null);
  const visual = Boolean(scene && ticket && original);
  const term =
    active?.origin === autoQuery ? active.term : visual ? "" : autoQuery;
  const suggested = visual && !term;
  const topic = !visual && term === autoQuery ? subject : undefined;
  const [attempt, retry] = useState(0);
  const [results, setResults] = useState<Result[]>([]);
  const [status, say] = useState("");
  const [expanded, expand] = useState(!autoQuery);
  const [current, preview] = useState<Result | null>(null);
  const [ranked, setRanked] = useState<RankedPhoto[]>([]);
  const [order, setOrder] = useState<number[]>([]);
  const [byTaste, sortByTaste] = useState(false);
  const [progress, report] = useState("");
  const [phase, changePhase] = useState<Stage | null>("search");
  const [candidates, showCandidates] = useState<Result[]>([]);
  const [repeat, compareAgain] = useState(0);
  const [canRetry, allowRetry] = useState(false);
  // One request per photo, independent of the active idea or the keyword editor.
  useEffect(() => {
    if (!scene || !ticket || !original) return;
    const controller = new AbortController();
    const signal = controller.signal;
    report("");
    changePhase("search");
    showCandidates([]);
    allowRetry(false);
    similarPhotos(
      scene,
      ticket,
      original,
      signal,
      (stage, detail) => {
        if (signal.aborted) return;
        changePhase(stage);
        report(detail);
      },
      (items) => {
        if (!signal.aborted) showCandidates(items);
      },
      repeat === 0 ? gallery : undefined,
    )
      .then((items) => {
        if (signal.aborted) return;
        changePhase(null);
        setRanked(items);
        if (items.length) showCandidates([]);
        setOrder([]);
        sortByTaste(false);
        report(
          items.length ? "" : "没有足够相似的实拍，可换关键词或导入参考图。",
        );
      })
      .catch((e) => {
        if (signal.aborted) return;
        changePhase(null);
        report(e?.message || "实拍比对失败，请稍后重试。");
        allowRetry(repeat < 1 && e?.status !== 410 && e?.status !== 429);
      });
    return () => controller.abort();
  }, [scene, ticket, original, repeat, gallery]);
  const cache = useRef(new Map<string, Result[]>());
  function search(term: string) {
    query(term);
    run({ term: term.trim(), origin: autoQuery });
    retry((n) => n + 1);
  }
  useEffect(() => {
    query(autoQuery);
    run(null);
    expand(!autoQuery);
    preview(null);
  }, [autoQuery]);
  useEffect(() => {
    const saved = cache.current.get(term);
    setResults(saved ?? []);
    say("");
    if (!term || saved) return;
    const req = new AbortController();
    say("正在找相近的实拍…");
    searchPhotos(term, req.signal, topic)
      .then((items) => {
        if (req.signal.aborted) return;
        if (items.length) {
          if (cache.current.size >= 10) cache.current.clear();
          cache.current.set(term, items);
        }
        setResults(items);
        say(items.length ? "" : "没有找到合适的实拍，试试更短的关键词。");
      })
      .catch((e) => {
        if (!req.signal.aborted) say(e.message || "搜索失败，请重试。");
      });
    return () => req.abort();
  }, [term, attempt, topic]);
  // Prioritize visual resemblance. Break ties using the chosen shooting plan.
  const showingCandidates = suggested && !ranked.length && !!candidates.length;
  const items = showingCandidates
    ? candidates
    : suggested
      ? [...ranked]
          .sort((a, b) =>
            byTaste
              ? order.indexOf(a.match.number) - order.indexOf(b.match.number)
              : b.match.score - a.match.score ||
                Number(b.match.idea === selected) -
                  Number(a.match.idea === selected) ||
                a.distance - b.distance,
          )
          .slice(0, 5)
      : results;
  return (
    <section
      className={"stack web" + (autoQuery ? " suggested" : "")}
      aria-label="网络实拍"
    >
      <div className="row between">
        <b>
          <Globe size={16} />{" "}
          {suggested
            ? showingCandidates
              ? "图库候选"
              : "相似实拍"
            : visual
              ? "关键词搜索"
              : autoQuery
                ? "实拍参考"
                : "找参考图"}
          {autoQuery && items.length > 0 && (
            <small>
              {" "}
              ·{" "}
              {showingCandidates
                ? "未确认相似"
                : suggested
                  ? "点图看拍法"
                  : "点图跟拍"}
            </small>
          )}
        </b>
        {autoQuery && (
          <button
            className="link"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          >
            <Search size={15} />
            {expanded ? "收起搜索" : "换关键词"}
          </button>
        )}
      </div>
      {claude &&
        suggested &&
        ranked.length > 1 &&
        (order.length > 0 ? (
          <button className="link" onClick={() => sortByTaste(!byTaste)}>
            {byTaste ? "已按偏好排序 · 恢复相似度排序" : "再次按偏好排序"}
          </button>
        ) : (
          <ClaudeRank
            ticket={ticket}
            ids={ranked.map((x) => x.match.number)}
            onOrder={(ids) => {
              setOrder(ids);
              sortByTaste(true);
            }}
          />
        ))}
      {visual && !suggested && (
        <button
          className="link"
          onClick={() => {
            run(null);
            expand(false);
            query(autoQuery);
          }}
        >
          回到原片匹配
        </button>
      )}
      {expanded ? (
        <>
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
              maxLength={100}
              value={q}
              onChange={(e) => query(e.target.value)}
            />
            <button disabled={!q.trim()}>搜索</button>
          </form>
          <div className="row chips">
            {tags[subject].map(([tag, term]) => (
              <button key={term} onClick={() => search(term)}>
                {tag}
              </button>
            ))}
          </div>
        </>
      ) : null}
      {suggested && phase && <SceneProgress stage={phase} detail={progress} />}
      {suggested && !phase && progress && (
        <small role="status">{progress}</small>
      )}
      {suggested && canRetry && (
        <button className="link" onClick={() => compareAgain((n) => n + 1)}>
          重试比对
        </button>
      )}
      {!suggested && status && <p role="status">{status}</p>}
      {term && !results.length && !status && (
        <p role="status">参考图未能加载。请换个关键词或稍后重试。</p>
      )}
      {term && !results.length && !status.startsWith("正在") && (
        <button className="link" onClick={() => search(term)}>
          重新搜索
        </button>
      )}
      {items.length > 0 && (
        <div
          key={term || selected}
          className={
            "photoStrip" +
            (large ? " spacious" : "") +
            (suggested ? " similarStrip" : "")
          }
        >
          {items.map((item) => (
            <article key={item.src}>
              <button
                onClick={() => preview(item)}
                aria-label={"查看参考图 " + item.name}
              >
                <img
                  src={item.thumbnail ?? item.src}
                  crossOrigin="anonymous"
                  referrerPolicy="no-referrer"
                  alt={item.name}
                  loading="lazy"
                  onError={() => {
                    if (suggested) {
                      if (showingCandidates) {
                        showCandidates((list) =>
                          list.filter((i) => i.src !== item.src),
                        );
                        return;
                      }
                      setRanked((list) =>
                        list.filter((i) => i.src !== item.src),
                      );
                      if (items.length === 1)
                        report("实拍加载失败，请换关键词或稍后重试。");
                      return;
                    }
                    cache.current.delete(term);
                    setResults((items) =>
                      items.filter((i) => i.src !== item.src),
                    );
                  }}
                />
              </button>
              {!autoQuery && (
                <a target="_blank" rel="noreferrer" href={item.href}>
                  {item.author} · {item.licence} <ExternalLink size={11} />
                </a>
              )}
            </article>
          ))}
        </div>
      )}
      {!autoQuery && <PhotoSources />}
      {current && (
        <Preview
          needsScene={needsScene}
          item={current}
          close={() => preview(null)}
          usePhoto={(src, target) => {
            preview(null);
            useRefImage({
              target,
              src,
              name: current.name,
              source: current.via,
              href: current.href,
            });
          }}
        />
      )}
    </section>
  );
}

export function PhotoSources() {
  return (
    <small className="providerNote">
      图源{" "}
      <a href="https://openverse.org" target="_blank" rel="noreferrer">
        Openverse
      </a>
      （未经背书或认证）和 Wikimedia Commons。点图查看许可。
    </small>
  );
}
