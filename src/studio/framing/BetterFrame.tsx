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
  Camera,
  RotateCcw,
  Move,
  Sun,
  ZoomIn,
} from "lucide-react";
import { bound, type Crop } from "./composition";
import { hasChanges } from "./controls";
import type { Framing } from "./useFraming";
import "./framing.css";

const pct = (v: number) => v * 100 + "%";
const n = (v: number) => String(Number(v.toFixed(2)));
const zoom = (v: number) => n(v) + "×";
const ev = (v: number) => (v > 0 ? "+" : "") + n(v) + " EV";
const turns = {
  left: "向左转动手机",
  right: "向右转动手机",
  up: "向上抬一点",
  down: "向下压一点",
};
const arrows = {
  left: ArrowLeft,
  right: ArrowRight,
  up: ArrowUp,
  down: ArrowDown,
};

export function cropStyle(c: Crop) {
  if (c.size === 1) return;
  return {
    width: pct(1 / c.size),
    height: pct(1 / c.size),
    left: pct(-c.x / c.size),
    top: pct(-c.y / c.size),
  };
}
export function FrameEntry({ f }: { f: Framing }) {
  if (f.open) return null;
  return (
    <button className="bfEntry" onClick={() => f.setOpen(true)}>
      {f.applied ? <Check size={17} /> : <Scan size={17} />}
      {f.applied ? "已调整 · 取景" : "智能取景"}
    </button>
  );
}

export function TargetBox({ f }: { f: Framing }) {
  const { sample, aim, picking, busy } = f;
  if (!sample || busy) return null;
  if (picking)
    return (
      <button
        className="bfPick"
        aria-label="在测试照上指定主体"
        onClick={(e) => {
          if (!e.detail) return;
          const r = e.currentTarget.getBoundingClientRect();
          f.choose({
            x: bound((e.clientX - r.left) / r.width, 0.01, 0.99),
            y: bound((e.clientY - r.top) / r.height, 0.01, 0.99),
          });
        }}
      >
        <img src={sample.still} alt="本次测试照" />
        <b>点一下要拍的主体</b>
      </button>
    );
  if (!aim) return null;
  const { box, focus, mid, aligned, turn } = aim;
  const Arrow = turn && arrows[turn];
  // Inset the edges by a few pixels so a full-frame confirmation remains visible.
  const inset = box.size > 0.96 ? 0.013 : 0;
  return (
    <div
      className={"bfOverlay" + (aligned ? " isReady" : "")}
      aria-hidden="true"
    >
      <div
        className="bfBox"
        style={{
          left: pct(box.x + inset),
          top: pct(box.y + inset),
          width: pct(box.size - inset * 2),
          height: pct(box.size - inset * 2),
        }}
      >
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="bfTag">
        {aligned ? <Check size={14} /> : <Scan size={14} />}Better Frame
      </div>
      {sample.study.kind !== "scene" && (
        <span
          style={{ left: pct(focus.x), top: pct(focus.y) }}
          className="bfFocus"
        />
      )}
      {turn && (
        <>
          <span className="bfCross">+</span>
          <span
            className="bfPin"
            style={{ left: pct(mid.x), top: pct(mid.y) }}
          />
          {Arrow && (
            <span className="bfArrow">
              <Arrow size={22} strokeWidth={2.7} />
              {turns[turn]}
            </span>
          )}
        </>
      )}
    </div>
  );
}

function instruction(f: Framing) {
  const { sample, aim, applied } = f;
  if (!sample) return "找一个更好的取景";
  if (!aim) return "取景已变化，请再拍一张";
  if (applied?.uncertain) return "请检查相机设置";
  if (aim.turn)
    return aim.active
      ? "把橙点移到十字中央"
      : sample.study.headroom !== undefined && sample.study.headroom > 0.205
        ? "减少头顶留白"
        : "沿箭头调整取景";
  if (!aim.aligned && aim.box.size < 1) return "靠近一点，或放大主体";
  if (!aim.aligned) return "稍微退后一点";
  if (applied?.before === sample) return "已调整，拍一张检查效果";
  if (sample.study.kind === "scene" && !sample.study.ev)
    return "保持构图，或点选主体";
  return "保持当前构图";
}
function details(f: Framing) {
  const { aim, sample, message, applied } = f;
  if (message) return message;
  if (!sample)
    return "拍一张测试照，在本机分析。允许使用手机方向后，目标框会随转动更新。";
  if (!aim) return "请对准原来的场景，重新测量。";
  if (applied?.before === sample) {
    const { crop, values: v } = applied.fix;
    return [
      crop
        ? "数码裁切 " + zoom(1 / crop.size)
        : v.zoom
          ? "镜头 " + zoom(v.zoom)
          : "",
      v.exposureCompensation !== undefined ? ev(v.exposureCompensation) : "",
      v.pointsOfInterest ? "主体测光点" : "",
      "已应用",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const { study: s } = sample;
  const subject =
    s.kind === "touch"
      ? "已选主体"
      : s.kind === "person"
        ? s.people > 1
          ? "多人同框"
          : "人物"
        : sample.unavailable
          ? "识别不可用"
          : "未识别人像";
  const hint =
    s.headroom !== undefined && s.headroom > 0.205 && s.box.y > 0
      ? "减少头顶留白"
      : subject;
  const light = s.ev !== 0 ? "建议 " + ev(s.ev) : "";
  const move =
    aim.box.size < 0.95
      ? (aim.active ? "方向估算" : "静态框") + " · " + zoom(1 / aim.box.size)
      : "";
  return [
    sample.comparison ?? (aim?.turn && !aim.active ? "转动后请再拍检查" : hint),
    move,
    light,
  ]
    .filter(Boolean)
    .join(" · ");
}

function FixSheet({ f }: { f: Framing }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const { fix, device } = f.confirm!;
  const { values: v, crop } = fix;
  const point = f.sample!.study.kind !== "scene";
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
          Fix it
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
              : f.sample!.study.ev
                ? "手动 " + ev(f.sample!.study.ev)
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
                  : "手动对准橙圈"}
          </dd>
        </div>
      </dl>
      {crop && (
        <p>按目标框裁切，成片分辨率会降低。若已移动手机，请先重新测量。</p>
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

export function FrameDeck({
  f,
  requestZoom,
  zoomDenied,
}: {
  f: Framing;
  requestZoom?: () => void;
  zoomDenied: boolean;
}) {
  if (!f.open) return null;
  const { sample, aim, busy, picking, applied } = f;
  const Arrow = aim?.turn ? arrows[aim.turn] : aim?.aligned ? Check : Move;
  return (
    <section className="bfDeck" aria-label="智能取景">
      <div className="bfLine">
        <div aria-live="polite">
          <strong>
            {busy ? (
              <ScanLine size={18} />
            ) : sample ? (
              <Arrow size={18} />
            ) : (
              <Scan size={18} />
            )}
            {busy || (picking ? "点选测试照里的主体" : instruction(f))}
          </strong>
          <small>
            {busy
              ? "测试照只在本机处理"
              : picking
                ? "仅改变取景建议，确认后才会调相机。"
                : !sample && zoomDenied
                  ? "未开放镜头变焦，可用数码裁切。方向权限用于跟随，本机分析测试照。"
                  : details(f)}
          </small>
        </div>
        <button
          aria-label={applied ? "退出并复原" : "关闭智能取景"}
          disabled={f.writing || !!(busy && applied)}
          onClick={f.close}
        >
          <X size={18} />
        </button>
      </div>
      {!busy && (
        <div className="bfActions">
          {!sample ? (
            <>
              {requestZoom && (
                <button onClick={requestZoom}>申请镜头变焦</button>
              )}
              <button className="bfPrimary" onClick={() => void f.shoot()}>
                <Camera size={17} />
                拍一张测构图
              </button>
            </>
          ) : picking ? (
            <>
              <button onClick={() => f.pick(false)}>返回</button>
              <button onClick={() => f.choose()}>
                <RotateCcw size={15} />
                自动选主体
              </button>
            </>
          ) : (
            <>
              {!applied && (
                <button onClick={() => f.pick(true)}>
                  <Focus size={16} />
                  点选主体
                </button>
              )}
              <button onClick={() => void f.shoot()}>
                <Camera size={16} />
                再拍检查
              </button>
              {applied ? (
                <button className="bfPrimary" onClick={() => void f.undo()}>
                  <Undo2 size={16} />
                  撤销
                </button>
              ) : (
                aim && (
                  <button className="bfPrimary" onClick={f.prepare}>
                    <SlidersHorizontal size={16} />
                    Fix it
                  </button>
                )
              )}
            </>
          )}
        </div>
      )}
      {f.confirm && <FixSheet f={f} />}
    </section>
  );
}
