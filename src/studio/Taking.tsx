import { useEffect, useMemo, useRef, useState } from "react";
import {
  Aperture,
  Camera,
  ChevronLeft,
  Download,
  Images,
  RefreshCw,
  Scan,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { preparePortrait } from "../portraitClient";
import {
  CameraView,
  type CameraMode,
  type Guidance,
  type Lens,
} from "./CameraView";
import { CreativeReview, type Selection, type Shot } from "./CreativeReview";
import { WebPhotos, type Reference } from "./References";
import { Buddy } from "./buddy";
import {
  loadPhoto,
  measure,
  neutral,
  priority,
  recipes,
  renderPhoto,
  trace,
  type Look,
  type Profile,
  type Guide,
} from "./vision";
import type { ShotSource } from "./scene";
import { referenceTarget, type Target } from "./poses/body";
import { planTarget } from "./poses/plan";
import { PoseDemo } from "./poses/PoseDemo";

export type Entry = "quick" | "creative" | "sample" | "file" | "web" | "guide";
const sample = "./portrait-example/window-scene.webp";
const sampleRef: Reference = {
  src: "./portrait-example/window-portrait.webp",
  source: "教学样片",
  name: "捧杯人像",
  plan: {
    camera: "手机与眼睛同高，向右挪一步，让木条离开头顶。",
    pose: "肩膀朝窗，杯子捧到胸前，回头看镜头，轻轻笑一下。",
    stop: "取半身，眼睛靠近上方三分线，留一点窗框。",
    settings: "用 1× 主摄，向前靠近，点眼睛对焦。",
  },
};
const manualGuide: Guide = {
  camera: "移动手机，试着让主体和轮廓的大小接近。",
  pose: "切换到叠图，参考主体在画面中的位置和朝向。",
  stop: "观察画面四角，避开干扰主体的线条和杂物。",
  settings: "先用主摄，对准主体，按快门时稳住手机。",
};

type Props = {
  how: Entry;
  profile: Profile;
  tone: "iris" | "rose" | "aqua";
  update: (p: Profile) => void;
  exit: () => void;
};
type Result = { src: string; source: ShotSource; guided: boolean };

// Optional local edits are confined to a finished quick shot, never to the creative workflow.
function Finished({
  result,
  profile,
  save,
  again,
  analyze,
  exit,
}: {
  result: Result;
  profile: Profile;
  save: (v: Look) => void;
  again: () => void;
  analyze: () => void;
  exit: () => void;
}) {
  const [look, setLook] = useState<Look>("natural");
  const [ev, offset] = useState(0);
  const [img, load] = useState<HTMLImageElement>();
  const [compare, show] = useState(false);
  useEffect(() => {
    let disposed = false;
    if (!result.guided)
      loadPhoto(result.src)
        .then((i) => {
          if (!disposed) load(i);
        })
        .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [result]);
  const light = useMemo(() => (img ? measure(img) : neutral), [img]);
  const output = useMemo(
    () =>
      img && (look !== "natural" || ev)
        ? renderPhoto(img, look, light, ev)
        : result.src,
    [img, light, result.src, look, ev],
  );
  return (
    <div className="studioGrid">
      <div className="viewfinder">
        <img
          src={compare ? result.src : output}
          alt={compare ? "原图" : "本次成片"}
        />
      </div>
      <section className="stack options">
        {!result.guided && img && (
          <>
            <div className="looks">
              {priority(profile).map((k) => (
                <button
                  key={k}
                  aria-pressed={k === look}
                  onClick={() => {
                    setLook(k);
                    show(false);
                  }}
                >
                  {recipes[k].tag}
                </button>
              ))}
            </div>
            <div className="row field ev">
              <Sun size={18} />
              <input
                aria-label="曝光补偿"
                type="range"
                min="-1"
                max="1"
                step=".05"
                value={ev}
                onChange={(e) => {
                  offset(Number(e.target.value));
                  show(false);
                }}
              />
              <small>{ev.toFixed(2)}</small>
              <button onClick={() => offset(0)}>重置</button>
            </div>
            {output !== result.src && (
              <button
                className="link"
                aria-pressed={compare}
                onClick={() => show(!compare)}
              >
                {compare ? "看成片" : "对比原图"}
              </button>
            )}
          </>
        )}
        <a
          className="primary"
          href={output}
          download={"FRAME-" + Date.now() + ".jpg"}
          onClick={() => save(look)}
        >
          <Download size={18} />
          保存 JPEG
        </a>
        <button className="soft" onClick={again}>
          <RefreshCw size={16} />
          再拍一张
        </button>
        {!result.guided && (
          <button className="link" onClick={analyze}>
            <Sparkles size={16} />
            分析这张照片
          </button>
        )}
        <button className="link" onClick={exit}>
          回到首页
        </button>
        <small>照片保留在本机，不含辅助线。退出前请先保存。</small>
      </section>
    </div>
  );
}

export function Taking({ how, profile, tone, update, exit }: Props) {
  const [camera, open] = useState<CameraMode | null>(
    how === "creative" || how === "quick" ? how : null,
  );
  const [quick, quickMode] = useState(how === "quick");
  const [web, browse] = useState(how === "web");
  const [scene, setScene] = useState<Shot | null>(
    how === "sample"
      ? { id: 0, src: sample, source: "album", demo: true }
      : null,
  );
  const [guide, setGuide] = useState<Guidance>();
  const lookup = useRef<AbortController | null>(null);
  const [result, finish] = useState<Result | null>(null);
  const [auto, allow] = useState(false);
  const [busy, wait] = useState(false);
  const [msg, note] = useState("");
  const lens = useRef<Lens>("environment");
  const seq = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const template = useRef<HTMLInputElement>(null);
  const pendingRef = useRef<Selection | undefined>(undefined);
  const chosen = useRef<Selection | undefined>(undefined);
  const fileIntent = useRef<CameraMode>("creative");
  const remembered = useRef(false);
  function cancel() {
    seq.current++;
    wait(false);
    note("");
  }
  function start(mode: CameraMode) {
    cancel();
    finish(null);
    open(mode);
    if (mode !== "follow") {
      quickMode(mode === "quick");
      setScene(null);
      setGuide(undefined);
    }
  }
  function back() {
    cancel();
    if (result) {
      if (result.guided) finish(null);
      else start("quick");
    } else if (guide && how !== "guide") {
      lookup.current?.abort();
      setGuide(undefined);
    } else if (scene && !scene.demo) start("creative");
    else exit();
  }
  function upload(intent: CameraMode) {
    fileIntent.current = intent;
    file.current?.click();
  }
  function importRef(s: Selection) {
    pendingRef.current = s;
    template.current?.click();
  }
  async function follow(s: Selection, preview = false) {
    const id = ++seq.current;
    lookup.current?.abort();
    wait(true);
    note("");
    try {
      const ref = s.ref;
      const image = ref ? await loadPhoto(ref.src) : undefined;
      if (id !== seq.current) return;
      const overlay =
        ref && image ? { ...ref, outline: trace(image) } : undefined;
      // A concrete reference owns the pose. A previous idea may describe
      // a different person or action and must not fill missing landmarks.
      const external = ref && !ref.plan;
      chosen.current = s;
      setGuide({
        name: external
          ? "参考图带拍"
          : (s.idea?.title ?? ref?.name ?? "轮廓带拍"),
        plan: ref ? (ref.plan ?? manualGuide) : (s.idea ?? manualGuide),
        ref: overlay,
        target: !ref && s.idea?.motion ? planTarget(s.idea.motion) : undefined,
        detecting: !!overlay,
      });
      if (!preview) open("follow");
      if (overlay && image) void identify(overlay, image);
    } catch {
      if (id === seq.current)
        note("这张图暂时无法读取轮廓，请换一张或直接按方案拍。");
    } finally {
      if (id === seq.current) wait(false);
    }
  }
  async function identify(
    ref: NonNullable<Guidance["ref"]>,
    image: HTMLImageElement,
  ) {
    const controller = new AbortController();
    lookup.current = controller;
    const update = (target?: Target, reason?: string) => {
      if (controller.signal.aborted) return;
      setGuide((current) =>
        current?.ref === ref
          ? { ...current, detecting: false, target, reason }
          : current,
      );
    };
    const timer = setTimeout(() => {
      update(undefined, "姿势加载超时，仍可使用轮廓和叠图。");
      controller.abort();
    }, 90_000);
    try {
      const { detectReference } = await import("./poses/detect");
      const detected = await detectReference(image, controller.signal);
      const target = referenceTarget(
        detected,
        image.naturalWidth,
        image.naturalHeight,
      );
      update(
        target,
        target ? undefined : "没找到清晰的人物姿势，已保留原图轮廓。",
      );
    } catch {
      update(undefined, "姿势识别暂不可用，仍可使用轮廓和叠图。");
    } finally {
      clearTimeout(timer);
    }
  }
  function capture(src: string, source: ShotSource, mode: CameraMode) {
    cancel();
    if (source !== "album") lens.current = source;
    open(null);
    finish(null);
    if (mode === "creative") {
      setScene({ id: seq.current, src, source });
      quickMode(false);
      setGuide(undefined);
    } else {
      remembered.current = false;
      finish({ src, source, guided: mode === "follow" });
    }
  }
  function save(look: Look) {
    if (remembered.current || !profile.remember || !result) return;
    const selected = result.guided ? chosen.current : undefined;
    if (result.guided && !selected?.idea) return;
    update({
      ...profile,
      subject: selected?.subject ?? profile.subject,
      history: [...profile.history.slice(-14), selected?.idea?.look ?? look],
    });
    remembered.current = true;
  }
  async function pick(input: HTMLInputElement, isRef: boolean) {
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    const id = ++seq.current;
    wait(true);
    try {
      const src = await preparePortrait(f);
      if (id !== seq.current) return;
      if (isRef)
        await follow({
          ...(pendingRef.current ?? { subject: profile.subject }),
          ref: { src, name: "自选参考图", source: "本机参考" },
        });
      else capture(src, "album", fileIntent.current);
    } catch (e) {
      if (id === seq.current) {
        wait(false);
        open(null);
        note((e as Error).message);
      }
    }
  }
  useEffect(() => {
    if (how === "file" && navigator.userActivation?.isActive)
      upload("creative");
    if (how === "guide") void follow({ subject: "人像", ref: sampleRef }, true);
    return () => {
      seq.current++;
      lookup.current?.abort();
    };
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [scene, guide, result, camera]);
  const ref = guide?.ref;
  return (
    <div className="capture">
      <input
        ref={file}
        hidden
        type="file"
        accept="image/*"
        onChange={(e) => void pick(e.currentTarget, false)}
      />
      <input
        ref={template}
        hidden
        type="file"
        accept="image/*"
        onChange={(e) => void pick(e.currentTarget, true)}
      />
      {camera && (
        <CameraView
          mode={camera}
          initialLens={lens.current}
          guide={camera === "follow" ? guide : undefined}
          auto={auto}
          disableAuto={() => allow(false)}
          busy={busy}
          onShutter={(src, source) => capture(src, source, camera)}
          onAlbum={() => upload(camera)}
          onMode={(mode) => {
            open(mode);
            quickMode(mode === "quick");
          }}
          onClose={(error) => {
            if (!error && !guide) {
              exit();
              return;
            }
            if (!error && (scene || web)) {
              lookup.current?.abort();
              setGuide(undefined);
            }
            open(null);
            note(error || "");
          }}
        />
      )}
      <div hidden={!!camera}>
        <div className="row between bar">
          <button className="icon" onClick={back} aria-label="返回上一步">
            <ChevronLeft />
          </button>
          <strong>
            {result
              ? "成片回看"
              : guide
                ? "跟拍指导"
                : scene
                  ? "创意拍摄"
                  : web
                    ? "找参考图"
                    : quick
                      ? "快速拍照"
                      : "创意拍摄"}
          </strong>
          <button className="icon" onClick={exit} aria-label="回首页">
            <X />
          </button>
        </div>
        {msg && (
          <p className="note" role="status">
            {msg}
          </p>
        )}
        {busy && <small role="status">正在准备照片…</small>}
        {web && !scene && (
          <div hidden={!!guide || !!result}>
            <div className="stack startPane">
              <WebPhotos
                subject={profile.subject}
                useRefImage={(ref) =>
                  void follow({ subject: profile.subject, ref })
                }
              />
              <button
                className="link"
                onClick={() => importRef({ subject: profile.subject })}
              >
                <Images size={16} />
                导入参考图
              </button>
              <button className="soft" onClick={() => browse(false)}>
                改用自己的现场照
              </button>
            </div>
          </div>
        )}
        {scene && (
          <div hidden={!!guide || !!result}>
            <CreativeReview
              key={scene.id}
              shot={scene}
              profile={profile}
              update={update}
              auto={auto}
              setAuto={allow}
              retake={() => start("creative")}
              replace={() => upload("creative")}
              follow={follow}
              importRef={importRef}
            />
          </div>
        )}
        {result ? (
          <Finished
            result={result}
            profile={profile}
            save={save}
            exit={exit}
            again={() => start(result.guided ? "follow" : "quick")}
            analyze={() => {
              allow(false);
              capture(result.src, result.source, "creative");
            }}
          />
        ) : guide ? (
          <div className="stack startPane">
            {ref && (
              <div className="startPicture">
                <img
                  src={ref.src}
                  alt={ref.name}
                  crossOrigin="anonymous"
                  referrerPolicy="no-referrer"
                />
              </div>
            )}
            <h2>{guide.name}</h2>
            <p>
              {guide.target?.screen
                ? "按参考图的肩膀和手腕标记安排站位。"
                : guide.plan.camera + " " + guide.plan.pose}
            </p>
            {guide.detecting && (
              <small role="status">正在本机识别姿势，首次加载约 31 MB…</small>
            )}
            {guide.reason && <small role="status">{guide.reason}</small>}
            {guide.target && !camera && <PoseDemo target={guide.target} />}
            {ref?.href && (
              <a href={ref.href} target="_blank" rel="noreferrer">
                原作与许可
              </a>
            )}
            <button className="primary" onClick={() => start("follow")}>
              <Scan size={17} />
              打开相机跟拍
            </button>
            <button
              className="link"
              onClick={() =>
                importRef(chosen.current ?? { subject: profile.subject })
              }
            >
              <Images size={16} />
              导入参考图
            </button>
            {scene && (
              <button
                className="link"
                onClick={() => {
                  setGuide(undefined);
                  note("");
                }}
              >
                返回拍摄方案
              </button>
            )}
          </div>
        ) : !scene && !camera && !web ? (
          <div className="stack startPane">
            <div className="startPicture">
              {busy ? (
                <Aperture size={60} />
              ) : (
                <Buddy tone={tone} mood="wink" />
              )}
            </div>
            <h2>{quick ? "准备好就拍吧" : "先拍一张现场照"}</h2>
            <p>
              {quick
                ? "按快门后可回看和保存。"
                : "拍下来或从相册选图，再让 AI 分析现场、找参考图。"}
            </p>
            <div className="row actions">
              <button
                className="primary"
                disabled={busy}
                onClick={() => start(quick ? "quick" : "creative")}
              >
                <Camera size={18} />
                打开相机
              </button>
              <button
                className="soft"
                disabled={busy}
                onClick={() => upload(quick ? "quick" : "creative")}
              >
                <Images size={17} />
                选现场照
              </button>
            </div>
            {!quick && (
              <button
                className="link"
                disabled={busy}
                onClick={() =>
                  setScene({
                    id: ++seq.current,
                    src: sample,
                    source: "album",
                    demo: true,
                  })
                }
              >
                体验窗边人像样片
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
