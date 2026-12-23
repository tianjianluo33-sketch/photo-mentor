import { useEffect, useMemo, useRef, useState } from "react";
import type { Draft } from "./review";
import { SceneProgress, type Stage } from "./SceneProgress";
import { Privacy } from "./Privacy";
import { PoseChoice, usePose, followLabel } from "./poses/PoseChoice";
import type { Target } from "./poses/body";
import { ClaudeIdeas } from "./Claude";
import { ideaTarget } from "./poses/plan";
import {
  Camera,
  Scan,
  Heart,
  Images,
  RefreshCw,
  Sparkles,
  Download,
  ChevronDown,
  Maximize2,
} from "lucide-react";
import {
  portraitEndpoint,
  forgetScene,
  requestReference,
  requestScene,
} from "../portraitClient";
import { stillJPEG } from "./CameraView";
import { WebPhotos, PhotoSources, type Reference } from "./References";
import { prepareGallery, type Gallery } from "./similar";
import {
  type Idea,
  sceneContext,
  type SceneAnalysis,
  type ShotSource,
} from "./scene";
import {
  type Profile,
  type Subject,
  prefersLarge,
  loadPhoto,
  recipes,
} from "./vision";

export type Shot = {
  id: number;
  src: string;
  source: ShotSource;
  demo?: boolean;
  automatic?: boolean;
  fromEdit?: Draft;
};
export type Selection = {
  target?: Target;
  idea?: Idea;
  subject: Subject;
  ref?: Reference;
};

type Props = {
  shot: Shot;
  profile: Profile;
  update: (p: Profile) => void;
  auto: boolean;
  setAuto: (v: boolean) => void;
  retake: () => void;
  edit?: () => void;
  replace: () => void;
  follow: (s: Selection) => void;
  importRef: (s: Selection) => void;
};

// Only used for the bundled lesson. Never returned for a camera or album image.
const lesson: SceneAnalysis = {
  subject: "人像",
  observation:
    "左边的窗把脸照亮了，但深色竖梁正好连着头顶。先换机位，把线条让开。",
  light: "窗光从左侧照进来，保留脸上柔和的明暗。",
  ideas: [
    {
      title: "捧杯回眸",
      motion: {
        stance: "半身",
        torso: -36,
        gaze: 0,
        left: "胸前",
        right: "胸前",
      },
      why: "拍到转头一瞬间的自然表情。",
      camera: "手机抬到眼睛高度，向右挪一步，让竖梁离开头顶。",
      pose: "肩膀朝窗，杯子捧到胸前，回头看镜头，轻轻笑一下。",
      stop: "取半身，眼睛靠近上方三分线，留一点窗框。",
      settings: "用 1× 主摄，点眼睛对焦。",
      query: "window light portrait",
      look: "natural",
    },
    {
      title: "杯沿特写",
      why: "用手和白杯讲一个安静的午后故事。",
      camera: "手机靠近杯子，从肩膀高度略微向下拍。",
      pose: "双手松松围住白杯，让光落在指尖。",
      stop: "杯口落在画面中心，浅色衣袖填满两侧时拍。",
      settings: "点杯沿对焦，下调曝光，保住杯子的白色纹理。",
      query: "hands coffee mug",
      look: "sun",
    },
    {
      title: "窗框留白",
      motion: {
        stance: "正立",
        torso: -50,
        gaze: -75,
        left: "腹前",
        right: "腹前",
      },
      why: "把人放在画面右侧，给窗外的光留空间。",
      camera: "后退一步，手机放到胸口高度，横向取景。",
      pose: "靠近窗边，身体侧过来，视线越过窗框看向远处。",
      stop: "窗框在左，人物靠右侧三分线，等侧脸和深色竖梁分开时拍。",
      settings: "点亮侧脸对焦，轻轻调低曝光。",
      query: "window profile portrait",
      look: "film",
    },
  ],
};

function message(e: unknown) {
  return e instanceof TypeError || !(e instanceof Error)
    ? "暂时连不上服务，请检查网络后重试。"
    : e.message;
}

export function CreativeReview({
  shot,
  profile,
  update,
  auto,
  setAuto,
  retake,
  edit,
  replace,
  follow,
  importRef,
}: Props) {
  const [analysis, setAnalysis] = useState<SceneAnalysis | null>(
    shot.demo ? lesson : null,
  );
  const [selected, select] = useState(0);
  const [claude, enableClaude] = useState(false);
  const [stage, changeStage] = useState<Stage>("prepare");
  const [cues, previewCues] = useState<string[]>([]);
  const warm = useRef<{ controller: AbortController; gallery: Gallery } | null>(
    null,
  );
  function stopGallery() {
    warm.current?.controller.abort();
    warm.current = null;
  }
  const [busy, setBusy] = useState<"analysis" | number | null>(null);
  const [error, alert] = useState("");
  const [generated, save] = useState<Record<number, string>>({});
  const [editor, setEditor] = useState(false);
  const [manual, showManual] = useState(false);
  // Checking is only a proposal. Unchecking revokes the live grant immediately.
  const [proposed, propose] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [cleanup, setCleanup] = useState("");
  const [clearing, setClearing] = useState(false);
  const operation = useRef<ReturnType<typeof crypto.randomUUID> | undefined>(
    undefined,
  );
  const again = auto || proposed;
  function revoke() {
    setAuto(false);
    propose(false);
  }
  function approve() {
    if (req.current || clearing) return;
    setAuto(again && shot.source !== "album" && !shot.demo);
    propose(false);
    void analyze(!!analysis && !demo);
  }
  const [large, enlarge] = useState(false);
  const ticket = useRef("");
  const req = useRef<AbortController | null>(null);

  const idea = analysis?.ideas[selected];
  const model = useMemo(
    () =>
      analysis?.subject === "人像" && idea
        ? ideaTarget(idea, shot.source === "user")
        : undefined,
    [analysis, idea, shot.source],
  );
  const subject = analysis?.subject ?? profile.subject;
  const choice = { idea, subject };
  const demo = analysis === lesson;
  const liked = idea && profile.likes.includes(idea.look);
  const src =
    demo && selected === 0
      ? "./portrait-example/window-portrait.webp"
      : generated[selected];
  const pose = usePose(
    shot.demo ? undefined : src,
    model,
    [ticket.current, selected, !!src].join("-"),
  );
  function cancel() {
    if (busy === "analysis") {
      operation.current = undefined;
      revoke();
      stopGallery();
    }
    req.current?.abort();
    req.current = null;
    setBusy(null);
  }
  async function endAnalysis() {
    if (clearing || !ticket.current) return;
    stopGallery();
    revoke();
    cancel();
    setClearing(true);
    const current = ticket.current;
    save({});
    setAnalysis(shot.demo ? lesson : null);
    enableClaude(false);
    setEditor(false);
    alert("");
    setCleanup("正在清除项目服务中的暂存…");
    const cleared = await forgetScene(current);
    if (ticket.current !== current) return;
    if (cleared) ticket.current = "";
    setCleanup(
      cleared
        ? "本次项目暂存已清除。现场照仍在本机。"
        : "未能确认清除，项目暂存约 10 分钟后过期。",
    );
    setClearing(false);
  }
  async function analyze(detailed = false) {
    if (req.current || !portraitEndpoint || blocked) return;
    const task = new AbortController();
    setCleanup("");
    req.current = task;
    stopGallery();
    previewCues([]);
    changeStage("prepare");
    setBusy("analysis");
    alert("");
    showManual(false);
    try {
      const img = await loadPhoto(shot.src);
      if (task.signal.aborted) return;
      const photo = stillJPEG(img, 1280, 0.82);
      changeStage("analyze");
      operation.current ??= crypto.randomUUID();
      const result = await requestScene(
        photo,
        sceneContext(
          profile,
          shot.source,
          "自动",
          img.naturalWidth,
          img.naturalHeight,
        ),
        task.signal,
        operation.current,
        detailed,
        (preview) => {
          if (task.signal.aborted) return;
          stopGallery();
          const controller = new AbortController();
          warm.current = {
            controller,
            gallery: prepareGallery(preview, controller.signal),
          };
          previewCues(preview.cameras);
          select(0);
          changeStage("search");
        },
      );
      if (req.current === task) operation.current = undefined;
      if (task.signal.aborted) {
        void forgetScene(result.ticket);
        return;
      }
      if (ticket.current) void forgetScene(ticket.current);
      ticket.current = result.ticket;
      enableClaude(result.claudeAvailable);
      save({});
      if (!warm.current) select(0);
      setAnalysis(result.analysis);
      setEditor(false);
      enlarge(false);
    } catch (e) {
      // A transport failure may have occurred after acceptance. Retrying
      // that same intent must reuse its identifier.
      if (req.current === task && !(e instanceof TypeError))
        operation.current = undefined;
      if (!task.signal.aborted) {
        stopGallery();
        revoke();
        setBlocked(
          e instanceof Error && e.message.includes("今日 AI 体验额度已用完"),
        );
        alert(message(e));
      }
    } finally {
      if (req.current === task) {
        req.current = null;
        setBusy(null);
      }
    }
  }
  useEffect(() => {
    if (shot.automatic && auto && shot.source !== "album" && !shot.demo)
      void analyze();
    const dispose = () => {
      operation.current = undefined;
      stopGallery();
      req.current?.abort();
      req.current = null;
      if (ticket.current) void forgetScene(ticket.current);
      ticket.current = "";
    };
    const leave = () => {
      dispose();
      revoke();
      setAnalysis(shot.demo ? lesson : null);
      setBusy(null);
      setClearing(false);
      save({});
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      dispose();
    };
  }, []);
  async function generate() {
    if (req.current || !ticket.current) return;
    const index = selected;
    const task = new AbortController();
    req.current = task;
    setBusy(index);
    alert("");
    try {
      const src = await requestReference(ticket.current, task.signal, index);
      if (!task.signal.aborted)
        save((current) => ({ ...current, [index]: src }));
    } catch (e) {
      if (!task.signal.aborted) alert(message(e));
    } finally {
      if (req.current === task) {
        req.current = null;
        setBusy(null);
      }
    }
  }

  const actions = (
    <>
      <div className="row between reviewTools">
        <button className="link" onClick={retake}>
          <Camera size={16} />
          重拍
        </button>
        <button className="link" onClick={replace}>
          <Images size={16} />
          换张照片
        </button>
        <a
          className="link"
          href={shot.src}
          download={shot.demo ? "FRAME-sample.webp" : "FRAME-scene.jpg"}
        >
          <Download size={16} />
          保存现场照
        </a>
      </div>
      {cleanup && <small role="status">{cleanup}</small>}
      {!analysis && ticket.current && !clearing && (
        <button className="link endAnalysis" onClick={() => void endAnalysis()}>
          结束并清除暂存
        </button>
      )}
    </>
  );
  const photo = (
    <button
      className="scenePhoto"
      aria-label={large ? "收起现场照" : "放大现场照"}
      onClick={() => enlarge(!large)}
    >
      <img src={shot.src} alt={shot.demo ? "教学样片" : "现场照"} />
      <Maximize2 size={14} />
    </button>
  );
  const consent = (
    <>
      <div className="sceneConsent">
        <small>
          请先征得被拍者同意。压缩照与偏好发给
          OpenAI，图库只收搜索词。项目暂存约 10 分钟，消耗 AI 额度。
        </small>
        <Privacy />
      </div>
      {shot.source !== "album" && !shot.demo && (
        <label className="autoChoice">
          <input
            type="checkbox"
            checked={again}
            onChange={(e) => (e.target.checked ? propose(true) : revoke())}
          />
          本次拍摄内，重拍后自动分析
        </label>
      )}
    </>
  );
  const offline = !portraitEndpoint;
  const handPick = (
    <button className="link" onClick={() => importRef(choice)}>
      <Images size={16} />
      导入参考图
    </button>
  );

  const tabs = (
    <div className="ideaTabs" role="group" aria-label="三种拍法">
      {[0, 1, 2].map((i) => (
        <button
          key={i}
          aria-pressed={i === selected}
          onClick={() => {
            select(i);
            alert("");
          }}
        >
          0{i + 1}
        </button>
      ))}
    </div>
  );
  if (!analysis || !idea || busy === "analysis")
    return (
      <div className={"studioGrid reviewStart" + (large ? " enlarged" : "")}>
        <div className="liveCol">
          {photo}
          {actions}
        </div>
        <section className="stack options">
          {busy === "analysis" ? (
            <div className="pending stack">
              <SceneProgress
                stage={stage}
                detail={cues.length ? "整理拍摄细节与实拍参考" : undefined}
              />
              {!!cues.length && (
                <div className="earlyCues" role="group" aria-label="机位预览">
                  {tabs}
                  <strong aria-live="polite">{cues[selected]}</strong>
                </div>
              )}
              <button className="link" onClick={cancel}>
                取消分析
              </button>
            </div>
          ) : (
            <>
              {offline ? (
                <p className="message">
                  此版本尚未连接 AI
                  服务，照片留在本机。可以手动找实拍或导入参考图。
                </p>
              ) : (
                <>
                  {!blocked && consent}
                  {error && <p role="alert">{error}</p>}
                  <button
                    className="primary"
                    disabled={clearing || blocked}
                    onClick={approve}
                  >
                    <Sparkles size={18} />
                    {blocked
                      ? "今日分析额度已用完"
                      : error
                        ? "重试分析"
                        : "同意并分析这张照片"}
                  </button>
                </>
              )}
              <div className="row referenceActions">
                {!offline && (
                  <button
                    className="link"
                    aria-expanded={manual}
                    onClick={() => showManual(!manual)}
                  >
                    {manual ? "收起搜索" : "找参考图"}
                    <ChevronDown size={16} />
                  </button>
                )}
                {handPick}
              </div>
              {(manual || offline) && (
                <WebPhotos
                  needsScene={shot.demo}
                  subject={subject}
                  useRefImage={(ref) => follow({ ...choice, ref })}
                />
              )}
              {edit && (
                <button className="soft" onClick={edit}>
                  在本机调色
                </button>
              )}
            </>
          )}
        </section>
      </div>
    );

  return (
    <div className={"sceneResults" + (large ? " enlarged" : "")}>
      <aside className="sceneAside">
        <div className="sceneSummary">
          {photo}
          {demo && <small>教学示例</small>}
        </div>
        {actions}
        <div className="row between sceneOptions">
          {!offline && (
            <button
              className="link reanalyze"
              aria-expanded={editor}
              onClick={() => setEditor(!editor)}
            >
              <RefreshCw size={14} />
              {demo ? "用 AI 分析样片" : "深入分析"}
              <ChevronDown size={15} />
            </button>
          )}
          {ticket.current && !clearing && (
            <button
              className="link endAnalysis"
              onClick={() => void endAnalysis()}
            >
              结束并清除暂存
            </button>
          )}
        </div>
        {editor && (
          <div className="stack message">
            {consent}
            <button
              className="primary"
              disabled={busy !== null || blocked}
              onClick={approve}
            >
              {demo ? "同意并分析样片" : "同意并深入分析"}
            </button>
          </div>
        )}
      </aside>
      <section className="ideaBoard stack">
        {tabs}
        {!shot.demo && !src && subject === "人像" && (
          <PoseChoice key={selected} pose={pose} />
        )}
        <div className="ideaCard stack">
          <div className="row between">
            <strong>{idea.camera}</strong>
            <button
              className={"icon" + (liked ? " liked" : "")}
              aria-label={"喜欢这个风格 · " + recipes[idea.look].name}
              aria-pressed={liked}
              onClick={() =>
                update({
                  ...profile,
                  likes: liked
                    ? profile.likes.filter((x) => x !== idea.look)
                    : [...profile.likes, idea.look],
                })
              }
            >
              <Heart size={18} fill={liked ? "currentColor" : "none"} />
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          {src && (
            <figure className="aiReference">
              <img src={src} alt={demo ? "教学样片" : "AI 生成参考图"} />
              <figcaption>{demo ? "配套教学样片" : "AI 生成参考图"}</figcaption>
            </figure>
          )}
          {!shot.demo && src && <PoseChoice key={selected} pose={pose} />}
          <div className="row actions">
            <button
              className="primary"
              disabled={!!pose.busy && !pose.target}
              onClick={() =>
                follow({
                  target: pose.target,
                  ...choice,
                  ref: src
                    ? {
                        src,
                        name: "拍法 0" + (selected + 1),
                        source: demo ? "教学样片" : "AI 生成",
                        plan: idea,
                      }
                    : undefined,
                })
              }
            >
              <Scan size={18} />
              {shot.demo ? "按示例拍现场照" : followLabel(pose)}
            </button>
            {!demo && !src && (
              <button
                className="soft"
                disabled={busy !== null}
                onClick={generate}
              >
                <Sparkles size={16} />
                {busy === selected ? "正在生成…" : "生成参考图"}
              </button>
            )}
          </div>
          {typeof busy === "number" && (
            <div role="status">
              正在生成第 {busy + 1} 张参考图{" "}
              <button className="link" onClick={cancel}>
                取消
              </button>
            </div>
          )}
        </div>
        <WebPhotos
          needsScene={shot.demo}
          key={ticket.current}
          ticket={ticket.current}
          gallery={warm.current?.gallery}
          claude={claude}
          original={shot.src}
          scene={demo ? undefined : analysis}
          selected={selected}
          autoQuery={idea.query}
          subject={subject}
          large={prefersLarge(profile)}
          useRefImage={(ref) => follow({ ...choice, ref })}
        />
        {handPick}
        {claude && (
          <details className="sceneExtra">
            <summary>更多创意</summary>
            <ClaudeIdeas
              key={ticket.current}
              ticket={ticket.current}
              selected={selected}
            />
          </details>
        )}
        <PhotoSources />
      </section>
    </div>
  );
}
