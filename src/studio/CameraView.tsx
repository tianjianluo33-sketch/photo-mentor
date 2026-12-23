import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Grid3x3,
  Images,
  BookOpen,
  SwitchCamera,
  Volume2,
  Square,
  X,
} from "lucide-react";
import { canvas, dimensions, type Guide, type Source } from "./vision";
import type { Reference } from "./References";
import type { Target } from "./poses/body";
import { CameraPose, PoseControls } from "./poses/CameraPose";
import { homePosition } from "./poses/layout";
import { manualTarget, presets } from "./poses/plan";
import { PoseDemo } from "./poses/PoseDemo";
import { directions } from "./poses/directions";
import { narrate, type Narrator, type SpeechState } from "./poses/narrator";
import voiceTrack from "./poses/coach-zh.mp3?url";

export type Lens = "environment" | "user";
export type CameraMode = "creative" | "quick" | "follow";
export type Guidance = {
  name: string;
  canPose?: boolean;
  plan: Guide;
  ref?: Reference & { outline: string };
  target?: Target;
};

export function stillJPEG(src: Source, limit = 2160, quality = 0.94) {
  const [w, h] = dimensions(src);
  if (!w || !h) throw Error("请等取景画面出现。");
  const f = Math.min(1, limit / Math.max(w, h));
  const ctx = canvas(
    Math.max(1, Math.round(w * f)),
    Math.max(1, Math.round(h * f)),
  );
  ctx.drawImage(src, 0, 0, ctx.canvas.width, ctx.canvas.height);
  return ctx.canvas.toDataURL("image/jpeg", quality);
}

type Props = {
  mode: CameraMode;
  guide?: Guidance;
  initialLens: Lens;
  busy: boolean;
  auto: boolean;
  disableAuto: () => void;
  onClose: (error?: string) => void;
  onMode: (m: CameraMode) => void;
  onShutter: (src: string, source: Lens) => void;
  onAlbum: () => void;
};

export function CameraView({
  mode,
  guide,
  initialLens,
  busy,
  auto,
  disableAuto,
  onClose,
  onMode,
  onShutter,
  onAlbum,
}: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [lens, flip] = useState(initialLens);
  const [ready, setReady] = useState(false);
  const [grid, toggleGrid] = useState(true);
  const [ratio, resize] = useState(0.75);
  const [chosen, setOverlay] = useState<"火柴人" | "轮廓" | "叠图" | "关闭">();
  const [manualStep, go] = useState<number>();
  const [instructions, showInstructions] = useState(true);
  const [error, note] = useState("");
  const close = useRef(onClose);
  close.current = onClose;
  const ref = guide?.ref;
  const [adjust, change] = useState(homePosition);
  const [manual, setManual] = useState<Target>();
  const [picking, pick] = useState(false);
  const target = manual ?? guide?.target;
  const overlay = chosen ?? (target ? "火柴人" : ref ? "叠图" : "关闭");
  const showing = !!target && overlay === "火柴人";
  const step = manualStep ?? (target ? 1 : 0);
  const narrator = useRef<Narrator | undefined>(undefined);
  const [speech, speak] = useState<SpeechState>();
  const stopVoice = () => narrator.current?.stop();
  function toggleVoice() {
    if (speech) return stopVoice();
    if (!target || !ready || !showing) return;
    showInstructions(true);
    go(1);
    narrator.current = narrate(
      directions(target, adjust.mirror, guide?.plan.pose),
      voiceTrack,
      (state) => {
        if (!state) narrator.current = undefined;
        speak(state);
      },
    );
  }
  useLayoutEffect(() => {
    if (!instructions || step !== 1 || !ready) stopVoice();
  }, [instructions, step, ready]);
  useLayoutEffect(() => {
    window.addEventListener("pagehide", stopVoice);
    return () => {
      window.removeEventListener("pagehide", stopVoice);
      stopVoice();
    };
  }, [target, adjust.mirror, showing, lens]);
  const actualLens = useRef<Lens>(lens);
  useEffect(() => {
    const v = video.current!;
    let stream: MediaStream | undefined;
    let disposed = false;
    setReady(false);
    note("");
    function release() {
      stopVoice();
      disposed = true;
      stream?.getTracks().forEach((t) => t.stop());
      v.srcObject = null;
    }
    function fail(message: string) {
      if (disposed) return;
      release();
      close.current(message);
    }
    function pause() {
      if (document.hidden) fail("相机已暂停。可以重新打开或从相册选图。");
    }
    async function open() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Error();
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: lens },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          },
        });
        if (disposed) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const track = stream.getVideoTracks()[0];
        const facing = track?.getSettings?.().facingMode;
        actualLens.current =
          facing === "user" || facing === "environment" ? facing : lens;
        track?.addEventListener("ended", () =>
          fail("相机已断开，请重新打开。"),
        );
        v.srcObject = stream;
        await v.play();
        if (!disposed) setReady(true);
      } catch (e) {
        fail(
          e instanceof Error && e.name === "NotAllowedError"
            ? "没有相机权限，可以在浏览器设置中允许，或从相册选图。"
            : "相机暂不可用，可以从相册选图。",
        );
      }
    }
    document.addEventListener("visibilitychange", pause);
    void open();
    return () => {
      document.removeEventListener("visibilitychange", pause);
      release();
    };
  }, [lens]);
  const lines = guide && [
    guide.plan.camera,
    guide.plan.pose,
    guide.plan.stop,
    guide.plan.settings,
  ];
  return (
    <section className="cameraScreen" aria-label="相机取景">
      <div className="cameraTop">
        <button
          className="glass"
          aria-label="关闭相机"
          onClick={() => onClose()}
        >
          <X size={21} />
        </button>
        <strong>
          {guide?.name ?? (mode === "creative" ? "创意拍摄" : "快速拍照")}
          {showing && (
            <small className="cameraPoseHint">单指移动 · 双指缩放</small>
          )}
        </strong>
        <button
          className="glass"
          aria-label="九宫格"
          aria-pressed={grid}
          onClick={() => toggleGrid(!grid)}
        >
          <Grid3x3 size={19} />
        </button>
      </div>
      <div className="cameraStage">
        <div
          className="pixels"
          style={{
            aspectRatio: String(ratio),
            width: "min(100cqw, calc(100cqh * " + ratio + "))",
          }}
        >
          <video
            ref={video}
            muted
            playsInline
            autoPlay
            aria-label="本机相机取景"
            onResize={(e) => {
              const v = e.currentTarget;
              if (v.videoHeight) resize(v.videoWidth / v.videoHeight);
            }}
          />
          {ready && grid && <span className="rules" />}
          {ready && showing && (
            <CameraPose
              target={target}
              ratio={ratio}
              value={adjust}
              change={change}
            />
          )}
          {ready && ref && (overlay === "轮廓" || overlay === "叠图") && (
            <img
              className={"ghost " + (overlay === "叠图" ? "faint" : "")}
              crossOrigin="anonymous"
              referrerPolicy="no-referrer"
              src={overlay === "轮廓" ? ref.outline : ref.src}
              alt="参考辅助线"
            />
          )}
        </div>
        {!ready && <p role="status">正在连接相机…</p>}
      </div>
      <div className="cameraDeck">
        {error && <small role="alert">{error}</small>}
        {picking && (
          <div className="cameraPresets" aria-label="选择示范姿势">
            {presets.map(([label], i) => (
              <button
                key={label}
                onClick={() => {
                  setManual(manualTarget(i));
                  change(homePosition());
                  pick(false);
                  setOverlay("火柴人");
                  showInstructions(true);
                  go(1);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {showing && (
          <PoseControls value={adjust} change={change}>
            <button
              className="poseVoice"
              onClick={toggleVoice}
              disabled={!ready || busy}
              aria-pressed={!!speech}
            >
              {speech ? (
                <Square size={13} fill="currentColor" />
              ) : (
                <Volume2 size={16} />
              )}
              {speech ? "停止语音" : "语音带拍"}
            </button>
          </PoseControls>
        )}
        {guide && !instructions ? null : guide && lines ? (
          <div
            className={"guideText" + (showing && step === 1 ? " hasActor" : "")}
          >
            <button onClick={() => go((step + 3) % 4)} aria-label="上一步">
              <ChevronLeft />
            </button>
            {target && showing && step === 1 ? (
              <PoseDemo
                target={target}
                compact
                mirrored={adjust.mirror}
                voice={
                  speech && narrator.current
                    ? { speech, player: narrator.current }
                    : undefined
                }
              />
            ) : (
              <div aria-live="polite">
                <b>
                  {step + 1}/4 ·{" "}
                  {["调整机位", "安排主体", "确定构图", "拍摄参数"][step]}
                </b>
                {lines[step]}
              </div>
            )}
            <button onClick={() => go((step + 1) % 4)} aria-label="下一步">
              <ChevronRight />
            </button>
          </div>
        ) : (
          <div className="shotHint">
            {mode === "quick" ? (
              "直接拍照，照片留在本机"
            ) : auto ? (
              <button onClick={disableAuto}>已开启拍后自动分析 · 关闭</button>
            ) : (
              "先拍一张现场照，拍完再分析"
            )}
          </div>
        )}
        <div className="cameraBar">
          <button
            className="glass"
            aria-label={guide ? "跟拍步骤" : "从相册选择"}
            aria-pressed={guide ? instructions : undefined}
            disabled={busy}
            onClick={guide ? () => showInstructions(!instructions) : onAlbum}
          >
            {guide ? <BookOpen size={21} /> : <Images size={21} />}
          </button>
          <button
            className="shutter"
            aria-label={mode === "creative" ? "拍下现场" : "按快门"}
            disabled={!ready || busy}
            onClick={() => {
              stopVoice();
              try {
                // The only read of video pixels happens inside this shutter event.
                onShutter(stillJPEG(video.current!), actualLens.current);
              } catch {
                note("未能拍照，请等画面稳定后再试。");
              }
            }}
          >
            <span />
          </button>
          <button
            className="glass"
            disabled={busy}
            aria-label="切换镜头"
            onClick={() => flip(lens === "user" ? "environment" : "user")}
          >
            <SwitchCamera />
          </button>
        </div>
        {mode !== "follow" ? (
          <div className="cameraModes">
            <button
              aria-pressed={mode === "quick"}
              onClick={() => onMode("quick")}
            >
              快速拍照
            </button>
            <button
              aria-pressed={mode === "creative"}
              onClick={() => onMode("creative")}
            >
              创意拍摄
            </button>
          </div>
        ) : guide && (target || ref || guide.canPose) ? (
          <div className="cameraModes">
            <button
              aria-pressed={overlay === "火柴人"}
              onClick={() => {
                if (!target) {
                  pick((v) => !v);
                  return;
                }
                setOverlay("火柴人");
                showInstructions(true);
                go(1);
              }}
            >
              火柴人
            </button>
            {(ref
              ? (["轮廓", "叠图", "关闭"] as const)
              : (["关闭"] as const)
            ).map((o) => (
              <button
                key={o}
                aria-pressed={overlay === o}
                onClick={() => {
                  pick(false);
                  setOverlay(o);
                }}
              >
                {o}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
