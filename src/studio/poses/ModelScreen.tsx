import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Expand,
  Pause,
  Play,
  QrCode,
  RotateCcw,
  ScanLine,
  Smartphone,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { currentCue, modelSteps, type ModelFrame } from "./modelGuide";
import { canPair, useViewer } from "./modelLink";
import type { ModelGuide } from "./useModelGuide";
import type { Target } from "./body";
import { makeRenderer, type View } from "./renderer";
import "./modelScreen.css";

function Actor({ frame }: { frame: ModelFrame }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ReturnType<typeof makeRenderer> | null>(null);
  const [error, fail] = useState(false);
  const [replay, again] = useState(0);
  const poseKey = JSON.stringify(frame.pose);
  const target = useMemo<Target>(
    () => ({ ...JSON.parse(poseKey), tips: ["", "", ""] }),
    [poseKey],
  );
  useEffect(() => {
    try {
      renderer.current = makeRenderer(canvas.current!, target);
      fail(false);
    } catch {
      fail(true);
    }
    return () => {
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [target]);
  useEffect(() => {
    const model = renderer.current;
    if (!model) return;
    const cue = currentCue(frame);
    const steps = modelSteps(frame.pose);
    const progress =
      cue.phase === 3 ||
      (steps[frame.step - 1]?.phase === cue.phase && !cue.side) ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    const view: View = {
      zoom: 1,
      pitch: 2,
      yaw: 0,
      mirror: true,
      highlight: cue.highlight,
    };
    let request = 0,
      t = 3;
    const draw = () => model.draw(t, view, true);
    function tick(now: number) {
      const f = progress ? 1 : Math.min(1, Math.max(0, (now - start) / 1450));
      t = Math.min(3, cue.phase + f);
      if (cue.side) {
        const other = steps[frame.step - 1]?.side ? 2 : 1;
        view.armTimes =
          cue.side === "l" ? { l: t, r: other } : { r: t, l: other };
      }
      draw();
      if (f < 1) request = requestAnimationFrame(tick);
    }
    tick(start);
    const resize = new ResizeObserver(draw);
    resize.observe(canvas.current!);
    return () => {
      cancelAnimationFrame(request);
      resize.disconnect();
    };
  }, [frame, replay, target]);
  return (
    <button
      className="modelActor"
      aria-label="重播这一步动作"
      onClick={() => again((x) => x + 1)}
    >
      <canvas ref={canvas} aria-hidden="true" />
      {error && <small>示范暂不可用，请看文字提示</small>}
    </button>
  );
}

const arrows = {
  up: ArrowUp,
  down: ArrowDown,
  left: ArrowLeft,
  right: ArrowRight,
};
function Stage({
  frame,
  children,
  status,
}: {
  frame: ModelFrame;
  children?: ReactNode;
  status: string;
}) {
  const cue = currentCue(frame);
  const steps = modelSteps(frame.pose);
  const Arrow = cue.arrow && arrows[cue.arrow];
  const review = frame.check !== "guide";
  return (
    <section className="modelStage" aria-label="模特动作示范">
      <header>
        <span>
          <i />
          FRAME
        </span>
        <span>{status}</span>
      </header>
      <div className="modelBody">
        <Actor frame={frame} />
        <div className="modelPrompt" aria-live="polite">
          <div className="modelProgress" aria-hidden="true">
            {steps.map((_, i) => (
              <span key={i} className={i <= frame.step ? "done" : ""} />
            ))}
          </div>
          <b>
            {review
              ? "本机 AI · 拍后提示"
              : frame.step + 1 + " / " + steps.length + "　" + cue.part}
          </b>
          <h1>
            {Arrow && <Arrow aria-hidden="true" strokeWidth={3} />}
            {cue.text}
          </h1>
          <small>
            {frame.check === "close"
              ? "仅比较可见的肩膀、手腕高度和脸部朝向"
              : frame.check === "partial" || frame.check === "unclear"
                ? "尽量露出双肩、双手和脸部"
                : frame.check === "unavailable"
                  ? "继续跟着火柴人摆姿势"
                  : "像照镜子一样，按你自己的左右摆"}
          </small>
        </div>
      </div>
      {children}
    </section>
  );
}

function Controls({ guide: g }: { guide: ModelGuide }) {
  return (
    <div className="modelControls">
      <button aria-label="上个动作" onClick={() => g.move(-1)}>
        <ChevronLeft />
      </button>
      <button className="modelPlay" onClick={g.toggle}>
        {g.playing ? (
          <Pause size={17} />
        ) : g.last ? (
          <RotateCcw size={17} />
        ) : (
          <Play size={17} />
        )}
        {g.playing ? "暂停" : g.last ? "重新演示" : "自动演示"}
      </button>
      <button aria-label="下个动作" onClick={() => g.move(1)}>
        <ChevronRight />
      </button>
    </div>
  );
}

const statuses = {
  opening: "正在生成配对码…",
  waiting: "等待扫码",
  connected: "模特已连接",
  retrying: "正在重连",
  expired: "配对已过期",
  failed: "暂时无法连接",
};
function Pairing({ guide: g }: { guide: ModelGuide }) {
  const { link, state, retry } = g.paired;
  const [copy, copied] = useState<"done" | "manual">();
  return (
    <div className="modelPair">
      <div className="modelPairTitle">
        <Smartphone size={21} />
        模特屏
      </div>
      {g.sharing ? (
        <>
          <h2 role="status">
            {state === "waiting" ? "用另一部手机扫码" : statuses[state]}
          </h2>
          {link ? (
            <>
              <div className="modelQR">
                <QRCodeSVG
                  value={link}
                  size={208}
                  level="M"
                  marginSize={4}
                  title="模特屏配对码"
                />
              </div>
              <button
                className="modelCopy"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(link);
                    copied("done");
                  } catch {
                    copied("manual");
                  }
                }}
              >
                {copy === "done" ? <Check size={15} /> : <Copy size={15} />}
                {copy === "done" ? "已复制" : "复制模特屏链接"}
              </button>
              {copy === "manual" && (
                <input
                  aria-label="模特屏链接"
                  readOnly
                  value={link}
                  onFocus={(e) => e.target.select()}
                />
              )}
              <p>
                把第二块屏幕放在镜头旁，朝向模特。回到取景后，点「自动演示」或逐步切换。
              </p>
            </>
          ) : (
            state !== "opening" && (
              <button className="modelMain" onClick={retry}>
                重新配对
              </button>
            )
          )}
          <button className="modelMain" onClick={() => g.view(undefined)}>
            返回取景 <ArrowRight size={18} />
          </button>
        </>
      ) : (
        <>
          <h2>让模特看见动作</h2>
          <p>
            每次只做一个动作，橙色标出要动的部位。拍完后，本机 AI
            会对比肩膀朝向、手腕高度和脸的方向。
          </p>
          {canPair ? (
            <button className="modelMain" onClick={() => g.share(true)}>
              <QrCode size={19} />
              生成双屏配对码
            </button>
          ) : (
            <small>双屏同步请用联网版 FRAME</small>
          )}
        </>
      )}
      <button className="modelAlt" onClick={() => g.view("stage")}>
        <Expand size={17} />
        本机全屏示范
      </button>
      {canPair && (
        <small>
          双屏仅同步火柴人关节、步骤与拍后提示，照片留在本机。持链接可查看，最长
          20 分钟。
        </small>
      )}
      <button className="modelEnd" onClick={g.stop}>
        结束模特屏
      </button>
    </div>
  );
}
export function ModelPanel({ guide: g }: { guide: ModelGuide }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const open = !!g.panel;
  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [open]);
  if (!open || !g.frame) return null;
  const large = g.panel === "stage";
  const close = g.dismiss;
  return (
    <dialog
      ref={dialog}
      className={"modelDialog" + (large ? " isStage" : "")}
      aria-label="模特屏设置"
      onCancel={close}
    >
      <button className="modelDismiss" aria-label="返回拍摄端" onClick={close}>
        <X size={20} />
      </button>
      {large ? (
        <Stage frame={g.frame} status="本机示范">
          {g.frame.check === "guide" ? (
            <Controls guide={g} />
          ) : (
            <button className="modelAlt" onClick={close}>
              查看成片
            </button>
          )}
        </Stage>
      ) : (
        <Pairing guide={g} />
      )}
    </dialog>
  );
}

export function ModelEntry({
  guide: g,
  target,
  mirror,
  onOpen,
}: {
  guide: ModelGuide;
  target: Target;
  mirror: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      className="modelEntry"
      aria-label="模特屏"
      onClick={() => {
        onOpen();
        g.start(target, mirror);
      }}
    >
      <Smartphone size={16} />
      {g.sharing ? statuses[g.paired.state] : "模特屏"}
    </button>
  );
}
export function ModelStrip({ guide: g }: { guide: ModelGuide }) {
  if (!g.frame) return null;
  const cue = currentCue(g.frame);
  const review = g.frame.check !== "guide";
  return (
    <div className={"modelStrip" + (review ? " review" : "")}>
      <button onClick={() => g.view("stage")} aria-label="查看全屏示范">
        <span>
          <small>
            {review
              ? "本机 AI · 拍后提示"
              : "模特动作　" + (g.frame.step + 1) + " / " + g.count}
          </small>
          <b aria-live="polite">{cue.text}</b>
        </span>
        <Expand size={16} />
      </button>
      {review ? (
        <button className="modelStop" onClick={g.stop}>
          结束模特屏
        </button>
      ) : (
        <Controls guide={g} />
      )}
    </div>
  );
}
export function ModelViewer({ id }: { id: string }) {
  const { frame, status } = useViewer(id);
  useEffect(() => {
    const title = document.title;
    document.title = "FRAME · 模特屏";
    let lock: WakeLockSentinel | undefined,
      closed = false;
    async function keepAwake() {
      if (!document.hidden && navigator.wakeLock && (!lock || lock.released)) {
        try {
          lock = await navigator.wakeLock.request("screen");
          if (closed) void lock.release();
        } catch {
          /* The browser may restrict wake locks. */
        }
      }
    }
    if (frame) {
      void keepAwake();
      document.addEventListener("visibilitychange", keepAwake);
    }
    return () => {
      document.title = title;
      closed = true;
      document.removeEventListener("visibilitychange", keepAwake);
      void lock?.release();
    };
  }, [!!frame]);
  return (
    <main className="modelViewer">
      {frame ? (
        <Stage frame={frame} status={status || "模特屏 · 已连接"}>
          <div className="modelFooter">
            {frame.check !== "guide" ? (
              "已拍下照片 · 等待摄影师继续"
            ) : currentCue(frame).phase === 3 ? (
              "等摄影师按下快门"
            ) : (
              <>
                <RotateCcw size={15} /> 轻点火柴人重播 · 由拍摄端切换动作
              </>
            )}
          </div>
        </Stage>
      ) : (
        <div className="modelEmpty">
          <ScanLine size={40} />
          <h2>{status}</h2>
          <a href="./studio.html">打开 FRAME</a>
        </div>
      )}
    </main>
  );
}
