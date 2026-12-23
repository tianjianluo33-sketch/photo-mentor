import { useEffect, useRef, useState, useMemo } from "react";
import { CloudSun, Grid3x3, Images, SwitchCamera, X } from "lucide-react";
import { canvas, dimensions, type Guide, type Source } from "./vision";
import type { Reference } from "./References";
import type { Target } from "./poses/body";
import { FollowCamera } from "./anchor/FollowCamera";
import type { ModelGuide } from "./poses/useModelGuide";
import {
  FrameEntry,
  FrameDeck,
  ShutterProgress,
  TargetBox,
  cropStyle,
} from "./framing/BetterFrame";
import { device } from "./framing/controls";
import { useFraming, framedJPEG } from "./framing/useFraming";

export type Lens = "environment" | "user";
export type CameraMode = "creative" | "quick" | "follow";
export type Guidance = {
  name: string;
  canPose?: boolean;
  plan: Guide;
  ref?: Reference;
  target?: Target;
};

export function stillJPEG(
  src: Source,
  limit = 2160,
  quality = 0.94,
  mirror = false,
) {
  const [w, h] = dimensions(src);
  if (!w || !h) throw Error("请等取景画面出现。");
  const f = Math.min(1, limit / Math.max(w, h));
  const ctx = canvas(
    Math.max(1, Math.round(w * f)),
    Math.max(1, Math.round(h * f)),
  );
  if (mirror) {
    ctx.translate(ctx.canvas.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(src, 0, 0, ctx.canvas.width, ctx.canvas.height);
  return ctx.canvas.toDataURL("image/jpeg", quality);
}

type Props = {
  model: ModelGuide;
  mode: CameraMode;
  preparingGuide: boolean;
  onWeather: () => void;
  guide?: Guidance;
  initialLens: Lens;
  busy: boolean;
  auto: boolean;
  disableAuto: () => void;
  onClose: (error?: string) => void;
  onMode: (m: "creative" | "quick") => void;
  onShutter: (src: string, source: Lens) => void;
  onAlbum: () => void;
  onImport: () => void;
  onPose: (target: Target) => void;
};

export function CameraView({
  model,
  mode,
  preparingGuide,
  onWeather,
  guide,
  initialLens,
  busy,
  auto,
  disableAuto,
  onClose,
  onMode,
  onShutter,
  onAlbum,
  onImport,
  onPose,
}: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const [lens, flip] = useState(initialLens);
  const [ready, setReady] = useState(false);
  const [grid, toggleGrid] = useState(true);
  const [ratio, resize] = useState(0.75);
  const [error, note] = useState("");
  const close = useRef(onClose);
  close.current = onClose;
  const actualLens = useRef<Lens>(lens);
  const stream = ready
    ? (video.current?.srcObject as MediaStream | null)
    : null;
  const track = stream?.getVideoTracks()[0];
  const framing = useFraming(
    video,
    track,
    actualLens.current === "user",
    ratio,
    mode === "quick",
  );
  const [enhanced, requestZoom] = useState(false);
  const [generation, reopen] = useState(0);
  const zoomReady = useMemo(
    () => track && !!device(track).ranges.zoom,
    [track],
  );
  const canRequestZoom = useMemo(
    () =>
      !!(
        navigator.mediaDevices?.getSupportedConstraints?.() as
          { zoom?: boolean } | undefined
      )?.zoom,
    [],
  );
  const locked = busy || !!framing.busy;
  function releaseAdjustments() {
    // Do not carry a zoom-enabled stream or a confirmed hardware change
    // into ordinary capture. A software crop disappears synchronously.
    if (enhanced || framing.changedHardware) {
      setReady(false);
      requestZoom(false);
      reopen((n) => n + 1);
    }
  }
  const sharing = useRef(false);
  sharing.current = model.sharing;
  const [suspended, suspend] = useState(false);
  useEffect(() => {
    if (!suspended) return;
    const resume = () => {
      if (!document.hidden) suspend(false);
    };
    document.addEventListener("visibilitychange", resume);
    resume();
    return () => document.removeEventListener("visibilitychange", resume);
  }, [suspended]);
  useEffect(() => {
    if (suspended) return;
    const v = video.current!;
    let stream: MediaStream | undefined;
    let disposed = false;
    const timer = window.setTimeout(
      () => fail("等待相机授权超时。请检查相机权限，重新打开或从相册选图。"),
      15000,
    );
    setReady(false);
    note("");
    function release() {
      disposed = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      v.srcObject = null;
    }
    function fail(message: string) {
      if (disposed) return;
      release();
      close.current(message);
    }
    function pause() {
      if (!document.hidden) return;
      // Sending a copied link may briefly take the photographer out of the
      // browser. Release the camera, keeping the short-lived pairing intact.
      if (sharing.current) {
        release();
        setReady(false);
        suspend(true);
      } else fail("相机已暂停。可以重新打开或从相册选图。");
    }
    async function open() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Error();
        const constraints = {
          facingMode: { ideal: lens },
          width: { ideal: 1920 },
          height: { ideal: 1440 },
        };
        // Some browsers only expose the zoom range on a track explicitly
        // opened for that permission. Never request it on ordinary capture.
        const openStream = (zoom: boolean) =>
          navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { ...constraints, ...(zoom ? { zoom: true } : {}) },
          });
        try {
          stream = await openStream(enhanced);
        } catch (e) {
          if (disposed) return;
          if (!enhanced) throw e;
          stream = await openStream(false);
        }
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
        if (!disposed) {
          window.clearTimeout(timer);
          if (v.videoHeight) resize(v.videoWidth / v.videoHeight);
          setReady(true);
        }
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
  }, [lens, suspended, enhanced, generation]);
  const front = actualLens.current === "user";
  const mirrored = mode === "follow" && front;
  const image = (
    <video
      style={mirrored ? { transform: "scaleX(-1)" } : cropStyle(framing.crop)}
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
  );
  function shoot() {
    try {
      // Encode only the video. On the selfie lens the finished portrait
      // has exactly the same handedness as the mirrored guide and preview.
      onShutter(
        framing.crop.size === 1
          ? stillJPEG(video.current!, 2160, 0.94, mirrored)
          : framedJPEG(video.current!, framing.crop),
        actualLens.current,
      );
    } catch {
      note("未能拍照，请等画面稳定后再试。");
    }
  }
  function changeLens() {
    setReady(false);
    requestZoom(false);
    flip(lens === "user" ? "environment" : "user");
  }
  const weatherButton = (
    <button
      className="glass"
      aria-label="查看天气"
      aria-haspopup="dialog"
      onClick={onWeather}
    >
      <CloudSun size={21} />
    </button>
  );
  if (mode === "follow" && guide)
    return (
      <FollowCamera
        model={model}
        guide={guide}
        weatherButton={weatherButton}
        video={video}
        image={image}
        track={track}
        front={front}
        ratio={ratio}
        error={error}
        locked={locked}
        onClose={() => onClose()}
        onImport={onImport}
        onPose={onPose}
        onSwitch={changeLens}
        onShoot={shoot}
      />
    );
  return (
    <section
      className="cameraScreen"
      data-quick={mode === "quick"}
      aria-label="相机取景"
    >
      <div className="cameraTop">
        <button
          className="glass"
          aria-label="关闭相机"
          onClick={() => onClose()}
        >
          <X size={21} />
        </button>
        {mode === "quick" ? (
          <strong className="bfBrand">
            <svg viewBox="0 0 28 26" aria-hidden="true">
              <path d="M2 16a12 12 0 1 1 24 0Z" fill="currentColor" />
              <path
                d="M3 19h22M6 22h16M11 25h6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            FRAME
          </strong>
        ) : (
          <strong>创意拍摄</strong>
        )}
        {weatherButton}
        <button
          className="glass"
          aria-label="九宫格"
          aria-pressed={grid}
          onClick={() => toggleGrid(!grid)}
        >
          <Grid3x3 size={19} />
        </button>
        {mode === "quick" && (
          <FrameEntry
            f={framing}
            onToggle={() => {
              if (framing.enabled) releaseAdjustments();
              framing.toggle();
            }}
          />
        )}
      </div>
      <div className="cameraStage">
        <div
          className="pixels"
          style={{
            aspectRatio: String(ratio),
            width: "min(100cqw, calc(100cqh * " + ratio + "))",
          }}
        >
          {image}
          {ready && grid && <span className="rules" />}
          {ready && framing.open && <TargetBox f={framing} />}
        </div>
        {!ready && <p role="status">正在连接相机…</p>}
      </div>
      <div className="cameraDeck">
        {error && <small role="alert">{error}</small>}
        {framing.open ? (
          <FrameDeck
            f={framing}
            zoomDenied={enhanced && !zoomReady}
            requestZoom={
              !enhanced && canRequestZoom && zoomReady === false
                ? () => {
                    setReady(false);
                    requestZoom(true);
                  }
                : undefined
            }
          />
        ) : (
          <div className="shotHint">
            {mode === "quick" ? (
              "直接拍照，照片留在本机"
            ) : auto ? (
              <button onClick={disableAuto}>已开启拍后自动分析 · 关闭</button>
            ) : preparingGuide ? (
              "先拍现场照，确认跟拍后再显示轮廓"
            ) : (
              "先拍一张现场照，拍完再分析"
            )}
          </div>
        )}
        <div className="cameraBar">
          <button
            className="glass"
            aria-label="从相册选择"
            disabled={locked}
            onClick={onAlbum}
          >
            <Images size={21} />
          </button>
          <button
            className="shutter"
            aria-label={mode === "creative" ? "拍下现场" : "按快门"}
            disabled={!ready || locked}
            onClick={shoot}
          >
            <span />
            {framing.open && <ShutterProgress f={framing} />}
          </button>
          <button
            className="glass"
            disabled={locked}
            aria-label="切换镜头"
            onClick={changeLens}
          >
            <SwitchCamera />
          </button>
        </div>

        <div className="cameraModes">
          <button
            aria-pressed={mode === "quick"}
            onClick={() => onMode("quick")}
          >
            快速拍照
          </button>
          <button
            aria-pressed={mode === "creative"}
            disabled={!!framing.busy}
            onClick={() => {
              releaseAdjustments();
              onMode("creative");
            }}
          >
            创意拍摄
          </button>
        </div>
      </div>
    </section>
  );
}
