import { useEffect, useRef, useState } from "react";
import {
  Box,
  FlipHorizontal2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  X,
} from "lucide-react";
import type { Target } from "./body";
import type { Narrator, SpeechState } from "./narrator";
import { makeRenderer, type View } from "./renderer";
import "./poses.css";

const front = (): View => ({ yaw: 0, pitch: 4, zoom: 1, mirror: false });
const phase = (t: number) => Math.min(2, Math.floor(t));
type Voice = { speech: SpeechState; player: Narrator };
type Props = {
  target: Target;
  compact?: boolean;
  mirrored?: boolean;
  voice?: Voice;
};

function VoiceScript({ speech, player }: Voice) {
  const { status, cue, index, total, system } = speech;
  const stopped = status === "paused" || status === "error";
  return (
    <div className="poseScript spokenScript">
      <div className="voiceTitle">
        <b>
          {status === "error"
            ? "语音不可用"
            : status === "loading"
              ? "准备语音…"
              : status === "paused"
                ? "已暂停"
                : system
                  ? "系统语音"
                  : "AI 合成语音"}
        </b>
        <span>
          {index + 1} / {total}
        </span>
      </div>
      <div className="poseLine" aria-live="polite">
        {cue.text}
      </div>
      <div className="poseActions">
        <button aria-label="重听这句" onClick={player.repeat}>
          <RotateCcw size={16} />
        </button>
        <button
          className="posePlay"
          aria-label={stopped ? "继续语音" : "暂停语音"}
          onClick={stopped ? player.repeat : player.pause}
        >
          {stopped ? <Play size={15} /> : <Pause size={15} />}
          <span>{stopped ? "继续" : "暂停"}</span>
        </button>
        <button
          aria-label="下一句"
          disabled={index + 1 === total}
          onClick={player.next}
        >
          <SkipForward size={16} />
        </button>
      </div>
    </div>
  );
}

function Player({
  target,
  compact = false,
  expand,
  mirrored = false,
  voice,
}: Props & {
  expand?: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [step, setStep] = useState(2),
    [playing, play] = useState(false),
    [slow, slowDown] = useState(false);
  const [mirror, reflect] = useState(false),
    [error, fail] = useState(false);
  const model = useRef<ReturnType<typeof makeRenderer> | null>(null);
  const view = useRef(front()),
    time = useRef(3),
    task = useRef(0);
  const fingers = useRef(new Map<number, [number, number]>());
  const speed = useRef(1);
  const draw = () =>
    model.current?.draw(
      time.current,
      view.current,
      compact || document.documentElement.dataset.appearance === "dark",
    );
  function pause() {
    cancelAnimationFrame(task.current);
    play(false);
  }
  function run(end: number) {
    cancelAnimationFrame(task.current);
    let last = performance.now();
    play(true);
    const tick = (now: number) => {
      time.current = Math.min(
        end,
        time.current +
          (Math.min(90, Math.max(0, now - last)) * speed.current) / 1550,
      );
      setStep(phase(time.current));
      last = now;
      draw();
      if (time.current < end) task.current = requestAnimationFrame(tick);
      else play(false);
    };
    task.current = requestAnimationFrame(tick);
  }
  useEffect(() => {
    const el = canvas.current!;

    time.current = 3;
    view.current = front();
    setStep(2);
    reflect(false);
    fail(false);
    play(false);
    const resize = new ResizeObserver(() => {
      if (!el.clientWidth) pause();
      else draw();
    });
    const theme = new MutationObserver(draw);
    resize.observe(el);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-appearance"],
    });
    try {
      model.current = makeRenderer(el, target);
      draw();
    } catch {
      fail(true);
    }
    return () => {
      cancelAnimationFrame(task.current);
      resize.disconnect();
      theme.disconnect();
      model.current?.dispose();
      model.current = null;
    };
  }, [target, compact]);
  const spokenPhase = voice?.speech.cue.phase;
  useEffect(() => {
    if (spokenPhase === undefined) return;
    time.current = spokenPhase;
    run(spokenPhase + 0.96);
    return () => {
      pause();
      time.current = 3;
      setStep(2);
      draw();
    };
  }, [spokenPhase]);
  const reset = () => {
    view.current = front();
    reflect(false);
    draw();
  };
  const pointers = fingers.current;
  const span = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
  };
  const mirroredHint = mirror !== mirrored;
  const title = target.label ?? (target.screen ? "参考图动作" : "方案动作");
  const partial =
    !target.body.la || !target.body.ra || !target.body.lw || !target.body.rw;
  return (
    <section
      className={"posePlayer" + (compact ? " poseMini" : "")}
      aria-label="3D 动作示范"
    >
      {!compact && (
        <div className="poseHeader">
          <Box size={17} />
          3D 动作示范 <small>{title}</small>
        </div>
      )}
      <div className="poseStage">
        <canvas
          ref={canvas}
          style={{ transform: mirrored ? "scaleX(-1)" : undefined }}
          role="img"
          aria-label={"可旋转火柴人 · " + title}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            pointers.set(e.pointerId, [e.clientX, e.clientY]);
          }}
          onPointerMove={(e) => {
            const before = pointers.get(e.pointerId);
            if (!before) return;
            const oldSpan = span();
            pointers.set(e.pointerId, [e.clientX, e.clientY]);
            const v = view.current;
            if (pointers.size > 1 && oldSpan > 0)
              v.zoom = Math.max(
                0.65,
                Math.min(2.8, (v.zoom * span()) / oldSpan),
              );
            else {
              v.yaw += (before[0] - e.clientX) * (compact ? 1.6 : 0.95);
              v.pitch = Math.max(
                -60,
                Math.min(65, v.pitch + (e.clientY - before[1]) * 0.5),
              );
            }
            draw();
          }}
          onLostPointerCapture={(e) => pointers.delete(e.pointerId)}
        />
        <span className="poseHelp">
          {error ? "3D 暂不可用" : compact ? "拖动旋转" : "拖动旋转 · 双指缩放"}
        </span>
        {!compact && (
          <div className="poseTools">
            <button onClick={reset} aria-label="回正模特">
              <RotateCcw size={15} />
              回正
            </button>
            <button
              aria-pressed={mirror}
              onClick={() => {
                view.current.mirror = !mirror;
                reflect(!mirror);
                draw();
              }}
            >
              <FlipHorizontal2 size={16} />
              镜像
            </button>
          </div>
        )}
      </div>
      {voice ? (
        <VoiceScript {...voice} />
      ) : (
        <div className="poseScript">
          {compact ? (
            <div className="poseMiniTitle">
              <b>{title}</b>
              <button
                aria-label="放大动作示范"
                onClick={() => {
                  pause();
                  expand?.();
                }}
              >
                <Maximize2 size={15} />
              </button>
            </div>
          ) : (
            <div className="poseSteps" role="group" aria-label="分步演示">
              {["站姿", "手部", "视线"].map((name, i) => (
                <button
                  key={name}
                  disabled={error}
                  aria-pressed={step === i}
                  onClick={() => {
                    time.current = i;
                    setStep(i);
                    run(i === 2 ? 3 : i + 0.98);
                  }}
                >
                  <span>{i + 1}</span>
                  {name}
                </button>
              ))}
            </div>
          )}
          <div className="poseLine" aria-live="polite">
            {mirroredHint
              ? target.tips[step].replace(/[左右]/g, (c) =>
                  c === "右" ? "左" : "右",
                )
              : target.tips[step]}
          </div>
          <div className="poseActions">
            <button
              className="posePlay"
              disabled={error}
              onClick={() => {
                if (playing) pause();
                else {
                  if (time.current >= 3) time.current = 0;
                  run(3);
                }
              }}
            >
              {playing ? <Pause size={13} /> : <Play size={13} />}
              {playing ? "暂停" : time.current >= 3 ? "演示动作" : "继续演示"}
            </button>
            {compact ? (
              <button aria-label="回正模特" onClick={reset}>
                <RotateCcw size={15} />
              </button>
            ) : (
              <button
                aria-pressed={slow}
                onClick={() => {
                  speed.current = slow ? 1 : 0.5;
                  slowDown(!slow);
                }}
              >
                慢放
              </button>
            )}
          </div>
        </div>
      )}
      {!compact && (
        <small>
          {target.screen
            ? target.screen.cropped.length
              ? "手肘超出画面，弯曲角度为估计。"
              : partial
                ? "仅演示能识别的部位，侧面与动作过程为估计。"
                : "以参考图为准，侧面与动作过程为估计。"
            : target.label === "AI 推测"
              ? "动作由 AI 推测，拍摄前请对照原图。"
              : "镜像预览只影响此处的模特。"}
        </small>
      )}
    </section>
  );
}

export function PoseDemo({ target, compact, mirrored, voice }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [large, enlarge] = useState(false);
  useEffect(() => {
    if (large) dialog.current?.showModal();
  }, [large]);
  return (
    <>
      <Player
        voice={voice}
        mirrored={mirrored}
        target={target}
        compact={compact}
        expand={() => enlarge(true)}
      />
      {large && (
        <dialog
          ref={dialog}
          className="poseDialog"
          aria-label="放大动作示范"
          onClose={() => enlarge(false)}
        >
          <button
            className="poseDismiss"
            aria-label="收起动作示范"
            onClick={() => dialog.current?.close()}
          >
            <X size={19} />
          </button>
          <Player mirrored={mirrored} target={target} />
        </dialog>
      )}
    </>
  );
}
