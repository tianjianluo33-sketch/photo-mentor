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
import { WebPhotos } from "./References";
import { Buddy } from "./buddy";
import {
  learnShot,
  loadPhoto,
  measure,
  neutral,
  priority,
  recipes,
  renderPhoto,
  type Profile,
  type Guide,
} from "./vision";
import {
  draft,
  editDraft,
  canAutoAnalyze,
  guidanceStep,
  initialCamera,
  type Draft,
  type Entry,
} from "./review";
import type { ShotSource } from "./scene";
import type { Target } from "./poses/body";
import { ModelPanel, ModelStrip } from "./poses/ModelScreen";
import { useModelGuide, type ModelGuide } from "./poses/useModelGuide";
import { PoseChoice, usePose, followLabel } from "./poses/PoseChoice";
import { CameraWeather, type WeatherProps } from "./Weather";

const sample = "./portrait-example/window-scene.webp";
const manualGuide: Guide = {
  camera: "调整距离，让主体与取景框里的示范大小接近。",
  pose: "切换到叠图，参考主体在画面中的位置和朝向。",
  stop: "观察画面四角，避开干扰主体的线条和杂物。",
  settings: "先用主摄，对准主体，按快门时稳住手机。",
};

type Props = WeatherProps & {
  how: Entry;
  profile: Profile;
  tone: "iris" | "rose" | "aqua";
  update: (p: Profile) => void;
  exit: () => void;
};

// Optional local edits are confined to a finished quick shot, never to the creative workflow.
function Finished({
  result,
  model,
  profile,
  change,
  save,
  again,
  analyze,
  exit,
}: {
  result: Draft;
  change: (draft: Draft) => void;
  model: ModelGuide;
  profile: Profile;
  save: () => void;
  again: () => void;
  analyze: (photo: string) => void;
  exit: () => void;
}) {
  const { look, ev } = result;
  const [exporting, setExporting] = useState(false);
  const [exportMessage, sayExport] = useState("");
  function edit(delta: Parameters<typeof editDraft>[1]) {
    setExporting(false);
    show(false);
    change(editDraft(result, delta));
  }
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
  }, [result.src, result.guided]);
  const light = useMemo(() => (img ? measure(img) : neutral), [img]);
  const output = useMemo(
    () =>
      img && (look !== "natural" || ev)
        ? renderPhoto(img, look, light, ev)
        : result.src,
    [img, light, result.src, look, ev],
  );
  // Use the rendered image for downloads and the optional phone share sheet.
  // Keep the original data URL as a fallback for embedded browsers.
  const [download, offer] = useState<{
    src: string;
    url: string;
    file: File;
    share: boolean;
  }>();
  useEffect(() => {
    let url = "";
    const timer = window.setTimeout(() => {
      try {
        const bytes = Uint8Array.from(
          atob(output.slice(output.indexOf(",") + 1)),
          (ch) => ch.charCodeAt(0),
        );
        const file = new File([bytes], "FRAME-" + Date.now() + ".jpg", {
          type: "image/jpeg",
        });
        url = URL.createObjectURL(file);
        offer({
          src: output,
          url,
          file,
          share:
            typeof navigator.share === "function" &&
            navigator.canShare?.({ files: [file] }) === true,
        });
      } catch {
        offer(undefined);
      }
    }, 120);
    return () => {
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [output]);
  const local = download?.src === output ? download : undefined;
  return (
    <div className="studioGrid">
      <div className="viewfinder">
        <img
          src={compare ? result.src : output}
          alt={compare ? "原图" : "本次成片"}
        />
      </div>
      <section className="stack options">
        {result.guided && model.frame && <ModelStrip guide={model} />}
        {!result.guided && img && (
          <>
            <div className="looks">
              {priority(profile).map((k) => (
                <button
                  key={k}
                  aria-pressed={k === look}
                  onClick={() => {
                    edit({ look: k });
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
                  edit({ ev: Number(e.target.value) });
                }}
              />
              <small>{ev.toFixed(2)}</small>
              <button onClick={() => edit({ ev: 0 })}>重置</button>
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
        {profile.remember &&
          !result.recorded &&
          (!result.guided || result.suggestion) && (
            <label className="autoChoice">
              <input
                type="checkbox"
                checked={result.skip}
                onChange={(e) => change({ ...result, skip: e.target.checked })}
              />
              本次不记住
            </label>
          )}
        <a
          className="primary"
          href={local?.url ?? output}
          download={local?.file.name ?? "FRAME.jpg"}
          onClick={() => {
            sayExport("");
            setExporting(true);
          }}
        >
          <Download size={18} />
          保存 JPEG
        </a>
        {local?.share && (
          <button
            className="soft"
            onClick={async () => {
              sayExport("");
              try {
                await navigator.share({ files: [local.file] });
                setExporting(true);
              } catch (e) {
                if (!(e instanceof Error && e.name === "AbortError"))
                  sayExport("无法打开系统分享，请使用保存 JPEG。");
              }
            }}
          >
            用系统分享或存入相册
          </button>
        )}
        {exportMessage && <small role="alert">{exportMessage}</small>}
        {exporting && (
          <div className="reviewControls stack" role="status">
            请在下载目录或相册查看文件。若浏览器只打开图片，请长按图片保存。
            <button
              className="soft"
              onClick={() => {
                save();
                setExporting(false);
              }}
            >
              {profile.remember &&
              !result.skip &&
              !result.recorded &&
              (!result.guided || result.suggestion)
                ? "已确认保存，记住这次风格"
                : "已确认保存"}
            </button>
          </div>
        )}
        {result.confirmed && !exporting && (
          <small role="status">你已确认保存这张成片。</small>
        )}
        <button className="soft" onClick={again}>
          <RefreshCw size={16} />
          再拍一张
        </button>
        {!result.guided && (
          <div className="row reviewActions">
            <button className="link" onClick={() => analyze(output)}>
              <Sparkles size={16} />
              {output === result.src ? "分析这张照片" : "分析当前效果"}
            </button>
            {output !== result.src && (
              <button className="link" onClick={() => analyze(result.src)}>
                分析原图
              </button>
            )}
          </div>
        )}
        <button className="link" onClick={exit}>
          回到首页
        </button>
        <small>
          照片只暂存在当前页面，导出不含辅助线。重拍可以恢复上一张。
        </small>
      </section>
    </div>
  );
}

function GuidePreview({
  guide,
  start,
}: {
  guide: Guidance;
  start: (target?: Target) => void;
}) {
  const pose = usePose(guide.ref?.src, guide.target);
  return (
    <>
      <h2>{guide.name}</h2>
      <p>
        {pose.target?.screen
          ? "打开相机，拖动轮廓到想让人站的位置，松手锁定。"
          : guide.plan.camera + " " + guide.plan.pose}
      </p>
      <PoseChoice pose={pose} />
      {guide.ref?.href && (
        <a href={guide.ref.href} target="_blank" rel="noreferrer">
          原作与许可
        </a>
      )}
      <button
        className="primary"
        disabled={!!pose.busy && !pose.target}
        onClick={() => start(pose.target)}
      >
        <Scan size={17} />
        {followLabel(pose)}
      </button>
    </>
  );
}
export function Taking({
  how,
  weather,
  changeWeather,
  profile,
  tone,
  update,
  exit: goHome,
}: Props) {
  const model = useModelGuide();
  const [camera, open] = useState<CameraMode | null>(() => initialCamera(how));
  const [weatherOpen, showWeather] = useState(false);
  const [quick, quickMode] = useState(how === "quick");
  const [web, browse] = useState(how === "web");
  const [scene, setScene] = useState<Shot | null>(
    how === "sample"
      ? { id: 0, src: sample, source: "album", demo: true }
      : null,
  );
  const [guide, setGuide] = useState<Guidance>();
  // A reference picked before shooting is held off the viewfinder until
  // a scene exists and the photographer explicitly starts following.
  const [queuedGuide, queueGuide] = useState<Guidance>();
  const [result, finish] = useState<Draft | null>(null);
  const [previous, keep] = useState<Draft | null>(null);
  const unsavedScene =
    scene &&
    !scene.demo &&
    (scene.fromEdit ? !scene.fromEdit.confirmed : scene.source !== "album");
  const hasWork = !!(
    (result && !result.confirmed) ||
    (previous && !previous.confirmed) ||
    unsavedScene
  );
  function exit() {
    if (
      hasWork &&
      !window.confirm(
        "退出会清除本页暂存的照片和调整。已保存的文件不受影响。确定放弃草稿？",
      )
    )
      return;
    cancel();
    model.stop();
    goHome();
  }
  function restore() {
    if (!previous) return;
    cancel();
    open(null);
    allow(false);
    if (!previous.guided) {
      setScene(null);
      setGuide(undefined);
      quickMode(true);
    }
    finish(previous);
    keep(null);
  }
  function restoreReplacingCurrent() {
    if (
      ((result && !result.confirmed) || unsavedScene) &&
      !window.confirm("放弃当前照片并恢复上一张？")
    )
      return;
    restore();
  }
  function retainCurrent() {
    if (
      previous &&
      !previous.confirmed &&
      !window.confirm("只能暂存一张旧照片。用当前照片替换上一张草稿？")
    )
      return false;
    if (result) keep(result);
    else if (scene && !scene.demo)
      keep(scene.fromEdit ?? draft(scene.src, scene.source));
    return true;
  }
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

  function cancel() {
    seq.current++;
    wait(false);
    note("");
  }
  function start(mode: CameraMode) {
    if (mode === "follow" && (!scene || scene.demo || !guide)) return;
    if ((result || (scene && mode !== "follow")) && !retainCurrent()) return;
    cancel();
    if (mode === "follow") model.retake();
    else model.stop();
    finish(null);
    open(mode);
    if (mode !== "follow") {
      chosen.current = undefined;
      queueGuide(undefined);
      quickMode(mode === "quick");
      setScene(null);
      setGuide(undefined);
    }
  }
  function back() {
    if (weatherOpen) {
      showWeather(false);
      return;
    }
    cancel();
    model.stop();
    if (camera) {
      allow(false);
      if (queuedGuide && web) {
        queueGuide(undefined);
        open(null);
      } else if (previous && (camera !== "follow" || previous.guided))
        restore();
      else if (guide) open(null);
      else exit();
    } else if (result) {
      if (result.guided) {
        if (retainCurrent()) finish(null);
      } else if (result.source === "album") exit();
      else start("quick");
    } else if (guide) {
      setGuide(undefined);
    } else if (scene?.fromEdit) {
      allow(false);
      finish(scene.fromEdit);
      setScene(null);
    } else if (scene && !scene.demo && scene.source === "album") {
      setScene(null);
      finish(draft(scene.src, scene.source));
    } else if (scene && !scene.demo) start("creative");
    else exit();
  }
  // Keep browser back inside the active workflow. The history entry holds
  // only a marker, never image bytes, a session secret, or a photo URL.
  const backAction = useRef(back);
  backAction.current = back;
  useEffect(() => {
    const marker = Date.now();
    const push = () => history.pushState({ frameCapture: marker }, "");
    function navigate() {
      if (location.hash.includes("model=")) return;
      push();
      backAction.current();
    }
    // Some embedded file viewers don't allow history changes.
    try {
      push();
    } catch {
      return;
    }
    window.addEventListener("popstate", navigate);
    return () => {
      window.removeEventListener("popstate", navigate);
      if (history.state?.frameCapture === marker) history.back();
    };
  }, []);
  useEffect(() => {
    if (!hasWork) return;
    function protect(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [hasWork]);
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
    wait(true);
    note("");
    try {
      const ref = s.ref;
      const image = ref ? await loadPhoto(ref.src) : undefined;
      if (id !== seq.current) return;
      // A concrete reference owns the pose. A previous idea may describe
      // a different person or action and must not fill missing landmarks.
      const external = ref && !ref.plan;
      const next: Guidance = {
        name: external
          ? "参考图带拍"
          : (s.idea?.title ?? ref?.name ?? "姿势带拍"),
        plan: ref ? (ref.plan ?? manualGuide) : (s.idea ?? manualGuide),
        ref:
          ref && image ? { ...ref, target: s.target ?? ref.target } : undefined,
        canPose: s.subject === "人像",
        target: s.target ?? ref?.target,
      };
      const step = guidanceStep(scene, preview);
      if (step === "capture") {
        allow(false);
        start("creative");
        queueGuide(next);
      } else {
        setGuide(next);
        if (step === "follow") open("follow");
      }
      chosen.current = s;
    } catch {
      if (id === seq.current)
        note("暂时无法读取参考图，请换一张或直接按方案拍。");
    } finally {
      if (id === seq.current) wait(false);
    }
  }
  function capture(src: string, source: ShotSource, mode: CameraMode) {
    if (source === "album" && scene && !scene.demo && !retainCurrent()) {
      cancel();
      return;
    }
    const automatic = canAutoAnalyze(auto, source, mode);
    if (!automatic) allow(false);
    cancel();
    if (mode === "follow") model.captured(src);
    if (source !== "album") lens.current = source;
    open(null);
    finish(null);
    if (mode === "creative") {
      setScene({ id: seq.current, src, source, automatic });
      quickMode(false);
      setGuide(queuedGuide);
      queueGuide(undefined);
    } else {
      const choice = mode === "follow" ? chosen.current : undefined;
      finish(
        draft(
          src,
          source,
          mode === "follow",
          choice?.idea
            ? { subject: choice.subject, look: choice.idea.look }
            : undefined,
        ),
      );
    }
  }
  function save() {
    if (!result) return;
    if (!result.recorded && (!result.guided || result.suggestion)) {
      const next = learnShot(
        profile,
        result.suggestion?.look ?? result.look,
        result.suggestion?.subject ?? null,
        result.skip,
      );
      if (next !== profile) update(next);
    }
    finish({ ...result, confirmed: true, recorded: true });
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
        await follow(
          {
            ...(pendingRef.current ?? { subject: profile.subject }),
            target: undefined,
            ref: { src, name: "自选参考图", source: "本机参考" },
          },
          true,
        );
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
    return () => {
      seq.current++;
    };
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [scene, guide, result?.id, camera]);
  const ref = guide?.ref;
  return (
    <div className="capture">
      <ModelPanel guide={model} />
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
          model={model}
          mode={camera}
          preparingGuide={!!queuedGuide || how === "guide"}
          onWeather={() => showWeather(true)}
          initialLens={lens.current}
          guide={camera === "follow" ? guide : undefined}
          auto={auto}
          disableAuto={() => allow(false)}
          busy={busy}
          onShutter={(src, source) => capture(src, source, camera)}
          onAlbum={() => upload(camera)}
          onImport={() => {
            model.stop();
            open(null);
            importRef(chosen.current ?? { subject: "人像" });
          }}
          onPose={(target) => setGuide((g) => g && { ...g, target })}
          onMode={(mode) => {
            allow(false);
            if (mode === "quick") {
              queueGuide(undefined);
              chosen.current = undefined;
            }
            open(mode);
            quickMode(mode === "quick");
          }}
          onClose={(error) => {
            showWeather(false);
            model.stop();
            allow(false);
            if (queuedGuide && web && !error) {
              queueGuide(undefined);
              open(null);
              return;
            }
            if (previous && (camera !== "follow" || previous.guided)) {
              restore();
              if (error) note(error);
              return;
            }
            if (!error && !guide) {
              exit();
              return;
            }
            if (!error && (scene || web)) {
              setGuide(undefined);
            }
            open(null);
            note(error || "");
          }}
        />
      )}
      {camera && weatherOpen && (
        <CameraWeather
          weather={weather}
          changeWeather={changeWeather}
          close={() => showWeather(false)}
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
        {previous && (!guide || result || previous.guided) && (
          <button className="link" onClick={restoreReplacingCurrent}>
            恢复上一张草稿
          </button>
        )}
        {msg && (
          <p className="note" role="status">
            {msg}
          </p>
        )}
        {busy && <small role="status">正在准备照片…</small>}
        {web && !scene && !queuedGuide && (
          <div hidden={!!guide || !!result}>
            <div className="stack startPane">
              <WebPhotos
                needsScene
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
              edit={
                scene.source === "album" && !scene.demo && !scene.fromEdit
                  ? back
                  : undefined
              }
              replace={() => upload("creative")}
              follow={follow}
              importRef={importRef}
            />
          </div>
        )}
        {result ? (
          <Finished
            key={result.id}
            model={model}
            result={result}
            profile={profile}
            change={finish}
            save={save}
            exit={exit}
            again={() =>
              start(result.guided && guide && scene ? "follow" : "quick")
            }
            analyze={(src) => {
              cancel();
              allow(false);
              finish(null);
              setScene({
                id: seq.current,
                src,
                source: result.source,
                fromEdit: result,
              });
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
            {!camera && (
              <GuidePreview
                guide={guide}
                start={(target) => {
                  setGuide({
                    ...guide,
                    target,
                    ref: guide.ref && {
                      ...guide.ref,
                      target: guide.ref.target ?? target,
                    },
                  });
                  start("follow");
                }}
              />
            )}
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
        ) : !scene && !camera && (!web || queuedGuide) ? (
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
                : queuedGuide
                  ? "已选好参考。拍下现场或选择现场照，再确认跟拍。"
                  : "拍下来或从相册选图，再让 AI 分析现场、找参考图。"}
            </p>
            <div className="row actions">
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  queuedGuide
                    ? open("creative")
                    : start(quick ? "quick" : "creative")
                }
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
            {!quick && !queuedGuide && (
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
