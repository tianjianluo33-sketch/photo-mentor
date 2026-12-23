import { useEffect, useMemo, useRef, useState } from "react";
import type { Draft } from "./review";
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
  Sun,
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
import {
  type Idea,
  type Focus,
  sceneContext,
  type SceneAnalysis,
  type ShotSource,
  subjectsWithAuto,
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
  const [focus, choose] = useState<Focus>("自动");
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
    void analyze();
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
    if (busy === "analysis") revoke();
    req.current?.abort();
    req.current = null;
    setBusy(null);
  }
  async function endAnalysis() {
    if (clearing || !ticket.current) return;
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
  async function analyze() {
    if (req.current || !portraitEndpoint || blocked) return;
    const task = new AbortController();
    setCleanup("");
    req.current = task;
    setBusy("analysis");
    alert("");
    showManual(false);
    try {
      const img = await loadPhoto(shot.src);
      if (task.signal.aborted) return;
      const photo = stillJPEG(img, 1280, 0.82);
      operation.current ??= crypto.randomUUID();
      const result = await requestScene(
        photo,
        sceneContext(
          profile,
          shot.source,
          focus,
          img.naturalWidth,
          img.naturalHeight,
        ),
        task.signal,
        operation.current,
      );
      operation.current = undefined;
      if (task.signal.aborted) {
        void forgetScene(result.ticket);
        return;
      }
      if (ticket.current) void forgetScene(ticket.current);
      ticket.current = result.ticket;
      enableClaude(result.claudeAvailable);
      save({});
      select(0);
      setAnalysis(result.analysis);
      setEditor(false);
      enlarge(false);
    } catch (e) {
      // A transport failure may have occurred after acceptance. Retrying
      // that same intent must reuse its identifier.
      if (!(e instanceof TypeError)) operation.current = undefined;
      if (!task.signal.aborted) {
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
          结束分析并清除项目暂存
        </button>
      )}
    </>
  );
  const focusPicker = (
    <div className="row chips" aria-label="拍摄重点">
      {subjectsWithAuto.map((s) => (
        <button
          key={s}
          aria-pressed={s === focus}
          onClick={() => {
            if (s !== focus) operation.current = undefined;
            choose(s);
          }}
        >
          {s}
        </button>
      ))}
    </div>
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
      <small>
        请先征得被拍者同意。OpenAI
        会分析压缩照与偏好，并对照图库缩略图筛选相似实拍。
        图库检索使用关键词和分类。照片在项目服务内存中保留约 10
        分钟。分析、比对与生图均使用模型额度。
      </small>
      <Privacy />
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
      导入自己的参考图
    </button>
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
            <div role="status" className="pending stack">
              <Sparkles size={26} />
              <h2>正在分析这张照片</h2>
              <p>看看主体、光线和背景，找出三个值得尝试的角度。</p>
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
                  <div>
                    <h2>这里可以怎么拍？</h2>
                    <p>分析这张现场照，给你三种拍法和相似实拍。</p>
                  </div>
                  {focusPicker}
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
                  <button className="link" onClick={() => showManual(!manual)}>
                    {manual ? "收起搜索" : "自己找参考图"}
                    <ChevronDown size={16} />
                  </button>
                </>
              )}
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
              {handPick}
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
          <div>
            <strong>
              <Sparkles size={15} />{" "}
              {demo
                ? "教学示例"
                : shot.source === "user" && subject === "人像"
                  ? "自拍 · AI 分析"
                  : subject + " · AI 分析"}
            </strong>
            <p>{analysis.observation}</p>
            <small>
              <Sun size={14} /> {analysis.light}
            </small>
          </div>
        </div>
        {actions}
        {!offline && (
          <button
            className="link reanalyze"
            aria-expanded={editor}
            onClick={() => setEditor(!editor)}
          >
            <RefreshCw size={14} />
            {demo ? "用 AI 重新分析样片" : "调整拍摄重点"}
            <ChevronDown size={15} />
          </button>
        )}
        {ticket.current && !clearing && (
          <button
            className="link endAnalysis"
            onClick={() => void endAnalysis()}
          >
            结束分析并清除项目暂存
          </button>
        )}
        {editor && (
          <div className="stack message">
            {focusPicker}
            {consent}
            <button
              className="primary"
              disabled={busy !== null || blocked}
              onClick={approve}
            >
              同意并重新分析
            </button>
          </div>
        )}
      </aside>
      <section className="ideaBoard stack">
        <div className="ideaTabs" aria-label="三种拍法">
          {analysis.ideas.map((it, i) => (
            <button
              key={i}
              aria-pressed={i === selected}
              onClick={() => {
                select(i);
                alert("");
              }}
            >
              <small>0{i + 1}</small>
              {it.title}
            </button>
          ))}
        </div>
        <WebPhotos
          needsScene={shot.demo}
          key={ticket.current}
          ticket={ticket.current}
          claude={claude}
          original={shot.src}
          scene={demo ? undefined : analysis}
          selected={selected}
          autoQuery={idea.query}
          subject={subject}
          large={prefersLarge(profile)}
          useRefImage={(ref) => follow({ ...choice, ref })}
        />
        {!shot.demo && !src && subject === "人像" && (
          <PoseChoice key={selected} pose={pose} />
        )}
        <div className="ideaCard stack">
          <div className="row between">
            <strong>{idea.why}</strong>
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
          <dl>
            {[
              ["机位", idea.camera],
              [
                subject === "人像"
                  ? "姿势"
                  : subject === "静物"
                    ? "摆放"
                    : "前景",
                idea.pose,
              ],
              ["构图", idea.stop],
              ["对焦", idea.settings],
            ].map(([label, text]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
          {claude && (
            <ClaudeIdeas
              key={ticket.current}
              ticket={ticket.current}
              selected={selected}
            />
          )}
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
                        name: idea.title,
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
        <PhotoSources />
        {handPick}
      </section>
    </div>
  );
}
