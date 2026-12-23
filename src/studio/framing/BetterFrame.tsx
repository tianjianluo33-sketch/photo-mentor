import { useEffect, useRef } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowRight,
  ArrowLeft,
  Check,
  Focus,
  Scan,
  ScanLine,
  SlidersHorizontal,
  Undo2,
  X,
  RotateCcw,
  Move,
  Sun,
  ZoomIn,
  ChevronsUp,
  ChevronsDown,
  Aperture,
  type LucideIcon,
} from "lucide-react";
import { bound, type Crop } from "./composition";
import { hasChanges } from "./controls";
import type { Framing } from "./useFraming";
import "./framing.css";

const pct = (v: number) => v * 100 + "%";
const n = (v: number) => String(Number(v.toFixed(2)));
const zoom = (v: number) => n(v) + "×";
const ev = (v: number) => (v > 0 ? "+" : "") + n(v) + " EV";

export function cropStyle(c: Crop) {
  if (c.size === 1) return;
  return {
    width: pct(1 / c.size),
    height: pct(1 / c.size),
    left: pct(-c.x / c.size),
    top: pct(-c.y / c.size),
  };
}

export function FrameEntry({
  f,
  onToggle,
}: {
  f: Framing;
  onToggle: () => void;
}) {
  return (
    <button
      className="bfEntry"
      role="switch"
      aria-checked={f.enabled}
      disabled={!!f.busy}
      onClick={onToggle}
    >
      智能取景
      <i aria-hidden="true" />
    </button>
  );
}

export function TargetBox({ f }: { f: Framing }) {
  const { aim, preview, pin } = f;
  const loading = preview.detector === "loading" && !pin;
  const box = aim?.box;
  const side = box ? Math.min(0.95, box.size) : 0;
  const focus =
    pin ??
    (f.study?.kind === "person" || f.study?.kind === "detail"
      ? aim?.focus
      : undefined);
  const horizontal = f.cue === "left" || f.cue === "right";
  const vertical = f.cue === "up" || f.cue === "down";
  const mark = aim && (horizontal ? aim.mid.x : aim.mid.y);
  return (
    <div className={"bfOverlay" + (f.ready ? " isReady" : "")}>
      <button
        className="bfPick"
        aria-label="在取景画面点选主体"
        disabled={!!f.busy}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          f.choose(
            e.detail
              ? {
                  x: bound((e.clientX - r.left) / r.width, 0.01, 0.99),
                  y: bound((e.clientY - r.top) / r.height, 0.01, 0.99),
                }
              : { x: 0.5, y: 0.5 },
          );
        }}
      />
      {aim && box && !loading && !f.study?.lowDetail && (
        <div
          className="bfBox"
          aria-hidden="true"
          style={{
            left: pct(bound(aim.mid.x - side / 2, 0.014, 1 - side - 0.014)),
            top: pct(bound(aim.mid.y - side / 2, 0.014, 1 - side - 0.014)),
            width: pct(side),
            height: pct(side),
          }}
        >
          <i />
          <i />
          <i />
          <i />
        </div>
      )}
      {!loading && (horizontal || vertical) && mark !== undefined && (
        <span
          className={"bfRuler" + (horizontal ? " horizontal" : "")}
          aria-hidden="true"
        >
          <b />
          <i
            style={{
              [horizontal ? "left" : "top"]: pct(
                bound(0.5 + (mark - 0.5) * 2, 0.08, 0.92),
              ),
            }}
          />
        </span>
      )}
      {focus && !loading && (pin || f.confirm) && (
        <span
          aria-hidden="true"
          className="bfFocus"
          style={{ left: pct(focus.x), top: pct(focus.y) }}
        />
      )}
    </div>
  );
}

function instruction(f: Framing): [LucideIcon, string] {
  const { preview, study, cue } = f;
  if (f.busy || f.message) return [ScanLine, f.busy || f.message];
  if (f.applied?.uncertain) return [Aperture, "请检查相机设置"];
  if (preview.interrupted) return [Scan, "预览暂停，仍可拍照"];
  if (!preview.detector || (preview.detector === "loading" && !f.pin))
    return study?.ev && !f.pin
      ? [Sun, "曝光建议 " + ev(study.ev)]
      : [Scan, "本机识别中…"];
  if (!study || !cue) return [ScanLine, "正在更新取景…"];
  if (preview.detector === "limited" && study.kind === "scene" && !study.ev)
    return [Focus, "请点选主体"];
  switch (cue) {
    case "head":
      return [ArrowUp, "向上抬，留出头顶"];
    case "left":
      return [ArrowLeft, "镜头往左转一点"];
    case "right":
      return [ArrowRight, "镜头往右转一点"];
    case "up":
      return [ArrowUp, "镜头往上抬一点"];
    case "down":
      return [ArrowDown, "镜头往下压一点"];
    case "closer":
      return [ChevronsUp, "再靠近一点"];
    case "back":
      return [ChevronsDown, "稍微退后一点"];
    case "brighten":
      return [
        Sun,
        study.level < 26 ? "找个亮一点的地方" : "提亮一点 · " + ev(study.ev),
      ];
    case "darken":
      return [
        Sun,
        study.level > 233 ? "避开强光" : "压暗一点 · " + ev(study.ev),
      ];
    case "select":
      return [Focus, "点一下要拍的主体"];
    case "hold":
      return f.ready ? [Check, "就这样，可以拍了"] : [Move, "稳住手机"];
  }
}

type DeckProps = { f: Framing; requestZoom?: () => void; zoomDenied: boolean };
function FixSheet({ f, requestZoom, zoomDenied }: DeckProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const { fix, device, reading } = f.confirm!;
  const { values: v, crop } = fix;
  const point = reading.study.kind !== "scene";
  const has = hasChanges(fix);
  const close = () => f.review(undefined);
  const base = device.now;
  return (
    <dialog
      className="bfDialog"
      aria-label="确认相机调整"
      ref={dialog}
      onCancel={close}
    >
      <div className="bfHeading">
        <span>
          <SlidersHorizontal size={18} />
          相机调整
        </span>
        <button onClick={close} aria-label="取消调整">
          <X size={19} />
        </button>
      </div>
      <h2>{has ? "确认这次调整" : "保留当前设置"}</h2>
      <dl>
        <div>
          <dt>
            <ZoomIn size={18} />
            取景倍率
          </dt>
          <dd>
            {crop
              ? "数码裁切 " + zoom(1 / crop.size)
              : v.zoom
                ? zoom(base.zoom!) + " → " + zoom(v.zoom)
                : "保持不变"}
          </dd>
        </div>
        <div>
          <dt>
            <Sun size={18} />
            曝光补偿
          </dt>
          <dd>
            {v.exposureCompensation !== undefined
              ? ev(base.exposureCompensation!) +
                " → " +
                ev(v.exposureCompensation)
              : reading.study.ev
                ? "手动 " + ev(reading.study.ev)
                : "保持不变"}
          </dd>
        </div>
        <div>
          <dt>
            <Focus size={18} />
            对焦与测光
          </dt>
          <dd>
            {!point
              ? "保持不变"
              : v.pointsOfInterest
                ? "请求目标点"
                : device.point
                  ? "保持不变"
                  : "手动对准主体"}
          </dd>
        </div>
      </dl>
      {crop && <p>按目标框裁切，成片分辨率会降低。</p>}
      {zoomDenied && crop && <p>镜头变焦不可用，可选择数码裁切。</p>}
      {requestZoom && crop && f.confirm!.aim.centered && (
        <button
          className="bfPermission"
          onClick={() => {
            close();
            requestZoom();
          }}
        >
          申请镜头变焦并重新取景
        </button>
      )}
      {v.pointsOfInterest && <p>设备决定目标点用于对焦、测光或两者。</p>}
      <p>
        {has
          ? "只应用可用的项目，可撤销。手动项需要你自行调整。"
          : "无需自动调整，或浏览器未开放对应设置。可按提示手动调整。"}
      </p>
      <div className="bfActions">
        <button onClick={close}>{has ? "取消" : "返回取景"}</button>
        {has && (
          <button className="bfPrimary" onClick={() => void f.apply()}>
            <Check size={17} />
            确认应用
          </button>
        )}
      </div>
    </dialog>
  );
}

export function FrameDeck({ f, requestZoom, zoomDenied }: DeckProps) {
  const [Icon, text] = instruction(f);
  return (
    <section
      className={"bfDeck" + (f.ready ? " isReady" : "")}
      aria-label="取景提示"
    >
      <div className="bfCue" role="status">
        <Icon size={18} />
        {text}
      </div>
      {f.pin && (
        <button
          className="bfAuto"
          aria-label="自动选主体"
          onClick={() => f.choose()}
        >
          <RotateCcw size={16} />
          自动
        </button>
      )}
      <button
        className="bfAdjust"
        aria-label={f.applied ? "撤销调整" : "调整相机"}
        disabled={!!f.busy || (!f.applied && !f.canPrepare)}
        onClick={f.applied ? () => void f.undo() : f.prepare}
      >
        {f.applied ? (
          <>
            <Undo2 size={16} />
            撤销
          </>
        ) : (
          <>
            <SlidersHorizontal size={16} />
            调整
          </>
        )}
      </button>
      {f.confirm && (
        <FixSheet f={f} requestZoom={requestZoom} zoomDenied={zoomDenied} />
      )}
    </section>
  );
}

export function ShutterProgress({ f }: { f: Framing }) {
  return (
    <svg
      className={"bfDial" + (f.ready ? " isReady" : "")}
      aria-hidden="true"
      viewBox="0 0 76 76"
    >
      <circle
        cx="38"
        cy="38"
        r="35.5"
        pathLength="100"
        strokeDasharray={f.progress * 100 + " 100"}
      />
    </svg>
  );
}
