import {
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  FlipHorizontal2,
  Grid3x3,
  Images,
  Lock,
  LocateFixed,
  RotateCcw,
  Scan,
  Smartphone,
  SwitchCamera,
  X,
} from "lucide-react";
import type { Guidance } from "../CameraView";
import { allowOrientation } from "../framing/aim";
import { bound } from "../framing/composition";
import { place } from "../poses/layout";
import { manualTarget, presets } from "../poses/plan";
import type { Target } from "../poses/body";
import type { ModelGuide } from "../poses/useModelGuide";
import { ModelStrip } from "../poses/ModelScreen";
import { fitScreen, home, type Placement } from "./alignment";
import { apply, center, identity, scaleOf } from "./tracking";
import { outlineFor, windowPortrait } from "./contour";
import { useScene } from "./useScene";
import "./anchor.css";

type Props = {
  guide: Guidance;
  model: ModelGuide;
  video: RefObject<HTMLVideoElement | null>;
  image: ReactNode;
  track?: MediaStreamTrack;
  front: boolean;
  ratio: number;
  locked: boolean;
  error: string;
  onClose: () => void;
  onImport: () => void;
  onSwitch: () => void;
  onShoot: () => void;
  onPose: (target: Target) => void;
};
export function FollowCamera({
  guide,
  model,
  video,
  image,
  track,
  front,
  ratio,
  locked,
  error,
  onClose,
  onImport,
  onSwitch,
  onShoot,
  onPose,
}: Props) {
  const { ref, target } = guide;
  const [enabled, toggle] = useState(true),
    [grid, gridOn] = useState(false);
  const [panel, show] = useState(false),
    [ghost, showPhoto] = useState(!target && !!ref);
  const [revision, reset] = useState(0),
    [editing, edit] = useState(false);
  const [asked, ask] = useState(false);
  const [adjust, set] = useState<Placement>(() => ({
    ...home,
    zoom: guide.instant && target === ref?.target ? 1.76 : 1,
    mirror: model.session?.mirror ?? false,
  }));
  const size = useMemo(
    () => ({
      w: Math.round(208 * Math.min(1, ratio)),
      h: Math.round(208 * Math.min(1, 1 / ratio)),
    }),
    [ratio],
  );
  const { w, h } = size;
  const screen = useMemo(
    () => place(target ?? windowPortrait(), ratio).screen,
    [target, ratio],
  );
  const path = useMemo(
    () => (target ? outlineFor(screen) : ""),
    [screen, target],
  );
  const layout = useMemo(
    () => fitScreen(screen, size, adjust),
    [screen, size, adjust],
  );
  const active = enabled && !!track && !!target;
  const view = useScene(
    video,
    active ? track : undefined,
    size,
    layout,
    front,
    adjust.mirror,
    revision,
    editing,
  );
  const { tracking, motion, progress, cue } = view;
  const ready = active && progress === 1 && !editing;
  const m = motion ?? identity;
  const c = center(size),
    p = apply(m, c),
    tx = front ? w - p.x : p.x,
    ty = p.y;
  const dx = tx - c.x,
    dy = ty - c.y;
  const offset = Math.hypot(dx, dy);
  const clampedX = bound(tx, 8, w - 8),
    clampedY = bound(ty, 8, h - 8);
  const hasLock = !!motion && !editing;
  const iosMotion =
    typeof DeviceOrientationEvent !== "undefined" &&
    "requestPermission" in DeviceOrientationEvent;
  const request = iosMotion && !asked && !view.sensor;
  function lock() {
    reset((n) => n + 1);
  }
  function enableDirection() {
    if (request) {
      ask(true);
      void allowOrientation().then((granted) => {
        if (granted) lock();
      });
    } else {
      lock();
    }
  }

  const fingers = useRef(new Map<number, { x: number; y: number }>()).current;
  function gesture() {
    const [a, b = a] = [...fingers.values()];
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      d: Math.hypot(a.x - b.x, a.y - b.y),
    };
  }
  function touch(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / r.width,
      y: (e.clientY - r.top) / r.height,
    };
  }
  function drop(e: PointerEvent<HTMLDivElement>) {
    if (!fingers.delete(e.pointerId) || fingers.size) return;
    edit(false);
    lock();
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (!fingers.has(e.pointerId)) return;
    const prev = gesture();
    fingers.set(e.pointerId, touch(e));
    const next = gesture();
    set((old) => {
      const zoom = bound(
          old.zoom * (prev.d > 0.015 ? next.d / prev.d : 1),
          0.38,
          3.8,
        ),
        factor = zoom / old.zoom;
      const x = front ? 1 - prev.x : prev.x;
      return {
        ...old,
        zoom,
        x: bound(
          old.x +
            (front ? -1 : 1) * (next.x - prev.x) +
            (x - 0.5 - old.x) * (1 - factor),
          -0.65,
          0.65,
        ),
        y: bound(
          old.y + next.y - prev.y + (prev.y - 0.5 - old.y) * (1 - factor),
          -0.65,
          0.65,
        ),
      };
    });
  }
  function changePose(t: Target) {
    model.stop();
    set({ ...home, zoom: guide.instant && t === ref?.target ? 1.76 : 1 });
    showPhoto(false);
    toggle(true);
    onPose(t);
    show(false);
    lock();
  }
  const help = editing
    ? "松手锁定站位"
    : !hasLock && request
      ? "点左上角启用方向"
      : cue.text;
  const showOutline = editing || tracking !== "lost";
  return (
    <section
      className="cameraScreen anchorCam"
      data-settled={ready}
      aria-label="相机取景"
    >
      <div className="cameraTop">
        <button className="glass" aria-label="关闭相机" onClick={onClose}>
          <X size={21} />
        </button>
        <strong>
          <Scan size={19} />
          {target ? "轮廓跟拍" : guide.name}
        </strong>
        <button
          type="button"
          className="anchorToggle"
          role="switch"
          aria-checked={enabled}
          onClick={() => {
            if (!enabled) lock();
            toggle(!enabled);
            show(false);
          }}
        >
          引导
          <i />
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
          {image}
          {!!track && grid && <span className="rules" />}
          {!!track && enabled && ref && !target && (
            <img
              className="ghost faint"
              alt="参考叠图"
              src={ref.src}
              referrerPolicy="no-referrer"
              crossOrigin="anonymous"
              style={{ transform: front ? "scaleX(-1)" : undefined }}
            />
          )}
          {active && (
            <>
              <div
                className="anchorPlane"
                aria-label="单指移动轮廓，双指调整大小，松手锁定站位"
                onPointerDown={(e) => {
                  if (e.button !== 0 || fingers.size >= 2) return;
                  if (!fingers.size && motion) {
                    // Start the drag at the currently projected spot, even
                    // when the user has turned away from the original frame.
                    const origin = apply(motion, {
                      x: w * (0.5 + adjust.x),
                      y: h * (0.5 + adjust.y),
                    });
                    set({
                      ...adjust,
                      x: bound(origin.x / w - 0.5, -0.65, 0.65),
                      y: bound(origin.y / h - 0.5, -0.65, 0.65),
                      zoom: bound(adjust.zoom * scaleOf(motion), 0.38, 3.8),
                    });
                  }
                  e.currentTarget.setPointerCapture(e.pointerId);
                  fingers.set(e.pointerId, touch(e));
                  edit(true);
                }}
                onPointerMove={move}
                onPointerUp={drop}
                onPointerCancel={drop}
                onLostPointerCapture={drop}
              >
                <svg
                  width="100%"
                  height="100%"
                  viewBox={"0 0 " + w + " " + h}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  {showOutline && (
                    <g
                      transform={
                        front ? "translate(" + w + " 0) scale(-1 1)" : undefined
                      }
                    >
                      <g
                        transform={
                          "matrix(" +
                          [m.a, m.b, -m.b, m.a, m.x, m.y].join(" ") +
                          ")"
                        }
                      >
                        <g
                          transform={layout.transform}
                          opacity={hasLock || editing ? 1 : 0.6}
                        >
                          {ghost && ref && (
                            <image
                              href={ref.src}
                              width={screen.width}
                              height={screen.height}
                              opacity=".32"
                              preserveAspectRatio="xMidYMid meet"
                              crossOrigin="anonymous"
                            />
                          )}
                          <path
                            className="anchorContour"
                            d={path}
                            fill="none"
                            vectorEffect="non-scaling-stroke"
                            strokeWidth="2.15"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </g>
                      </g>
                    </g>
                  )}
                  {hasLock && offset > Math.min(w, h) * 0.035 && (
                    <g className="anchorSight">
                      <path
                        d={
                          "M" +
                          c.x +
                          " " +
                          c.y +
                          " L" +
                          clampedX +
                          " " +
                          clampedY
                        }
                        stroke="#fff"
                        vectorEffect="non-scaling-stroke"
                        strokeWidth="1.75"
                        strokeDasharray="2 5"
                      />
                      <circle cx={c.x} cy={c.y} r="1.8" fill="#fff" />
                      <circle
                        cx={clampedX}
                        cy={clampedY}
                        r="5.4"
                        stroke="currentColor"
                        strokeWidth="2.75"
                        vectorEffect="non-scaling-stroke"
                        fill="none"
                      />
                    </g>
                  )}
                </svg>
                {hasLock && (
                  <div
                    className="anchorCorners"
                    style={{
                      left: bound(tx / w - 0.41, 0.035, 0.145) * 100 + "%",
                      top: bound(ty / h - 0.414, 0.025, 0.147) * 100 + "%",
                    }}
                  >
                    <i />
                    <i />
                    <i />
                    <i />
                  </div>
                )}
              </div>
              <button
                className="anchorLock"
                aria-label={
                  request ? "启用方向并锁定站位" : "在当前画面重新锁定站位"
                }
                onClick={enableDirection}
              >
                {hasLock && !request ? (
                  <Lock size={13} />
                ) : (
                  <LocateFixed size={15} />
                )}
                {editing
                  ? "调整站位"
                  : request
                    ? "启用方向"
                    : tracking === "scene"
                      ? "站位已锁定"
                      : tracking === "motion"
                        ? "仅方向跟随"
                        : tracking === "lost"
                          ? "重新锁定"
                          : "锁定站位"}
              </button>
              <div className="anchorHint" role="status" aria-live="polite">
                {ready ? (
                  <Check size={18} />
                ) : cue.arrow && !editing ? (
                  <ArrowRight
                    size={19}
                    style={{
                      transform:
                        "rotate(" +
                        { up: -90, down: 90, left: 180, right: 0 }[cue.arrow] +
                        "deg)",
                    }}
                  />
                ) : (
                  <Scan size={16} />
                )}
                {help}
              </div>
            </>
          )}
          {!track && <p role="status">正在连接相机…</p>}
        </div>
      </div>
      <div className="cameraDeck">
        {error && <small role="alert">{error}</small>}
        {model.frame && <ModelStrip guide={model} />}
        <div className="cameraBar">
          <button
            className="anchorRef"
            aria-label="参考图与站位设置"
            aria-expanded={panel}
            onClick={() => show(!panel)}
          >
            {ref ? (
              <img
                src={ref.src}
                alt=""
                referrerPolicy="no-referrer"
                crossOrigin="anonymous"
                style={{ transform: front ? "scaleX(-1)" : undefined }}
              />
            ) : (
              <Images size={22} />
            )}
          </button>
          <button
            className="shutter"
            aria-label="按快门"
            disabled={!track || locked}
            onClick={onShoot}
          >
            <span />
            {active && (
              <svg viewBox="0 0 72 72" aria-hidden="true">
                <circle
                  cx="36"
                  cy="36"
                  r="33"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.3"
                  pathLength="100"
                  strokeDasharray={progress * 100 + " 100"}
                />
              </svg>
            )}
          </button>
          <button
            className="glass"
            disabled={locked}
            aria-label="切换镜头"
            onClick={() => {
              show(false);
              onSwitch();
            }}
          >
            <SwitchCamera size={23} />
          </button>
        </div>
      </div>
      {panel && (
        <div className="anchorShade" onClick={() => show(false)}>
          <section
            className="anchorSettings"
            role="dialog"
            aria-label="跟拍设置"
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <strong>{guide.name}</strong>
              <button aria-label="收起设置" onClick={() => show(false)}>
                <ChevronDown />
              </button>
            </header>
            <div className="anchorInfo">
              {ref && (
                <img
                  src={ref.src}
                  alt="参考构图"
                  referrerPolicy="no-referrer"
                  crossOrigin="anonymous"
                  style={{ transform: front ? "scaleX(-1)" : undefined }}
                />
              )}
              <div>
                {target && (
                  <p>单指拖动轮廓，双指缩放。松手后站位锁定在当前画面。</p>
                )}
                <button onClick={onImport}>
                  <Images size={16} />
                  更换参考图
                </button>
              </div>
            </div>
            <div className="anchorTools">
              {target && (
                <>
                  <button
                    aria-pressed={adjust.mirror}
                    onClick={() => {
                      set({ ...adjust, mirror: !adjust.mirror });
                      model.reflect(!adjust.mirror);
                      show(false);
                      lock();
                    }}
                  >
                    <FlipHorizontal2 size={16} />
                    翻转轮廓
                  </button>
                  <button
                    onClick={() => {
                      set({
                        ...home,
                        zoom:
                          guide.instant && target === ref?.target ? 1.76 : 1,
                      });
                      model.reflect(false);
                      toggle(true);
                      show(false);
                      lock();
                    }}
                  >
                    <RotateCcw size={16} />
                    复位
                  </button>
                  {ref && (
                    <button
                      aria-pressed={ghost}
                      onClick={() => {
                        showPhoto(!ghost);
                        toggle(true);
                        show(false);
                      }}
                    >
                      叠图
                    </button>
                  )}
                </>
              )}
              <button
                aria-pressed={grid}
                onClick={() => {
                  gridOn(!grid);
                  show(false);
                }}
              >
                <Grid3x3 size={15} />
                九宫格
              </button>
              {target && (
                <button
                  onClick={() => {
                    show(false);
                    model.start(target, adjust.mirror);
                  }}
                >
                  <Smartphone size={15} />
                  模特屏
                </button>
              )}
            </div>
            {(target || guide.canPose) && (
              <div className="anchorPresets">
                {ref?.target && (
                  <button onClick={() => changePose(ref.target!)}>
                    参考姿势
                  </button>
                )}
                {presets.map(([label], i) => (
                  <button
                    key={label}
                    onClick={() => changePose(manualTarget(i))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {!guide.instant && (
              <div className="anchorNotes">
                {Object.values({
                  camera: guide.plan.camera,
                  pose: guide.plan.pose,
                  stop: guide.plan.stop,
                  settings: guide.plan.settings,
                }).map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
