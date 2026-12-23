import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Scan, RefreshCw, Cloud } from "lucide-react";
import { portraitEndpoint, requestPose } from "../../portraitClient";
import { loadPhoto } from "../vision";
import { stillJPEG } from "../CameraView";
import { referenceTarget, type Target } from "./body";
import { manualTarget, planTarget, presets } from "./plan";
import { fromMask, outlineFor } from "../anchor/contour";
import { place } from "./layout";
import "./poses.css";

type Source = "lite" | "heavy" | "cloud";
type Result = {
  key?: string;
  busy?: Source;
  detected?: Target;
  chosen?: Target;
  message?: string;
};
export function usePose(src?: string, proposal?: Target, key = src) {
  const [result, set] = useState<Result>({});
  // Do not display a selection from the previous idea for even one render.
  const state =
    result.key === key ? result : { busy: src ? ("lite" as const) : undefined };
  const job = useRef<AbortController | null>(null);
  function choose(chosen?: Target) {
    job.current?.abort();
    set({ key, detected: state.detected, chosen });
  }
  async function read(mode: Source, previous?: Target) {
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    const signal = controller.signal;
    if (!src) return;
    set({
      key,
      busy: mode,
      detected: previous,
      chosen: previous ? state.chosen : undefined,
    });
    const finish = (detected?: Target, message?: string) => {
      if (!signal.aborted && job.current === controller)
        set({
          key,
          detected: detected ?? previous,
          chosen: detected ? undefined : state.chosen,
          message,
        });
    };
    const timeout = setTimeout(
      () => {
        finish(undefined, "等待超时，可以重试或手选姿势。");
        controller.abort();
      },
      mode === "lite" ? 30000 : 90000,
    );
    try {
      const image = await loadPhoto(src);
      signal.throwIfAborted();
      if (mode === "cloud") {
        const { motion, x, y, size } = await requestPose(
          stillJPEG(image, 1024, 0.86),
          signal,
        );
        finish({
          ...planTarget(motion),
          framing: { x: x / 100, y: y / 100, size: size / 100 },
          label: "AI 推测",
        });
      } else {
        const { detectReference } = await import("./detect");
        // Bound the returned segmentation buffer on high-resolution phone photos.
        const scale = Math.min(
          1,
          1280 / Math.max(image.naturalWidth, image.naturalHeight),
        );
        const input = document.createElement("canvas");
        input.width = Math.max(1, Math.round(image.naturalWidth * scale));
        input.height = Math.max(1, Math.round(image.naturalHeight * scale));
        input
          .getContext("2d")!
          .drawImage(image, 0, 0, input.width, input.height);
        const raw = await detectReference(
          input,
          signal,
          mode === "heavy",
          true,
        ).catch(() => detectReference(input, signal, mode === "heavy"));
        try {
          const detected = referenceTarget(raw, input.width, input.height);
          const screen = detected?.screen;
          if (screen && raw.segmentationMasks?.length) {
            const index = raw.landmarks.findIndex(
              (p) =>
                p[11] &&
                p[12] &&
                Math.abs(p[11].x * input.width - screen.image.ls![0]) < 0.01 &&
                Math.abs(p[12].y * input.height - screen.image.rs![1]) < 0.01,
            );
            const mask = raw.segmentationMasks[index];
            if (mask) {
              try {
                screen.outline = fromMask(screen, mask);
              } catch {
                /* Use only the observed joints when this mask is unavailable. */
              }
            }
          }
          finish(detected, detected ? undefined : "没有识别出清晰的人物。");
        } finally {
          raw.close();
        }
      }
    } catch (e) {
      finish(
        undefined,
        mode === "cloud" && e instanceof Error
          ? e.message
          : "本机识别暂不可用，可以重新识别或手选姿势。",
      );
    } finally {
      clearTimeout(timeout);
    }
  }
  useEffect(() => {
    if (src) void read("lite");
    else set({ key });
    return () => job.current?.abort();
  }, [src, key]);
  return {
    target: state.chosen ?? state.detected ?? proposal,
    src,
    proposal,
    ...state,
    choose,
    retry: (mode: Source) => read(mode, state.detected),
  };
}
type Choice = ReturnType<typeof usePose>;
function ContourPreview({ target, src }: { target: Target; src?: string }) {
  const screen = useMemo(() => place(target, 0.75).screen, [target]);
  const path = useMemo(() => outlineFor(screen), [screen]);
  return (
    <div className="outlinePreview">
      <svg
        viewBox={"0 0 " + screen.width + " " + screen.height}
        role="img"
        aria-label="人物轮廓预览"
      >
        {src && target.screen && (
          <image
            href={src}
            width={screen.width}
            height={screen.height}
            opacity=".58"
            crossOrigin="anonymous"
          />
        )}
        <path
          d={path}
          fill="none"
          stroke="white"
          strokeWidth="2"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}
export function PoseChoice({
  pose,
  small = false,
}: {
  pose: Choice;
  small?: boolean;
}) {
  const { src, target, proposal, busy, detected, message, choose, retry } =
    pose;
  const [consent, confirm] = useState(false);
  useEffect(() => confirm(false), [src]);
  return (
    <div className={"poseChoice" + (small ? " poseSmall" : "")}>
      {target && <ContourPreview target={target} src={src} />}
      {busy && (
        <div className="poseReading" role="status">
          <span />
          {busy === "cloud"
            ? "AI 正在推测姿势…"
            : busy === "heavy"
              ? "正在精细识别…"
              : target
                ? "已可按方案拍摄，正在匹配图片…"
                : "正在本机提取人物轮廓…"}
        </div>
      )}
      {message && (
        <small role="status">
          {message}
          {target ? "已保留当前示范。" : "可选相近动作，或保留原图取景。"}
        </small>
      )}
      {!src && !target && (
        <small>这套方案没有可直接演示的人体动作，可以手选姿势。</small>
      )}
      {proposal && detected && (
        <div className="poseSources" aria-label="动作来源">
          <button aria-pressed={target === detected} onClick={() => choose()}>
            {detected.label ?? "参考图动作"}
          </button>
          <button
            aria-pressed={target === proposal}
            onClick={() => choose(proposal)}
          >
            方案动作
          </button>
        </div>
      )}
      <details className="morePoses" open={(!target && !busy) || undefined}>
        <summary>
          <Scan size={16} />
          {target ? "换姿势" : "手选姿势"}
          {src ? " · 重新识别" : ""}
          <ChevronDown size={15} />
        </summary>
        <div className="posePresets">
          {presets.map(([title], i) => (
            <button
              key={title}
              onClick={(e) => {
                choose(manualTarget(i));
                e.currentTarget.closest("details")?.removeAttribute("open");
              }}
            >
              {title}
            </button>
          ))}
        </div>
        {proposal && target !== proposal && !detected && (
          <button onClick={() => choose(proposal)}>恢复方案动作</button>
        )}
        {src && (
          <div className="poseSources">
            <button disabled={!!busy} onClick={() => retry("lite")}>
              <RefreshCw size={13} /> 本机重试
            </button>
            <button disabled={!!busy} onClick={() => retry("heavy")}>
              精细识别 · 31 MB
            </button>
            {portraitEndpoint && (
              <button
                disabled={!!busy}
                onClick={() => confirm(!consent)}
                aria-expanded={consent}
              >
                <Cloud size={14} /> AI 推测
              </button>
            )}
          </div>
        )}
        {consent && (
          <div className="cloudConfirm">
            <small>
              仅将这张压缩后的参考图发送给 OpenAI 推测动作，将使用 1 次 AI
              额度。请确认你有权上传。结果可能与原图有差异。
            </small>
            <div className="poseSources">
              <button onClick={() => confirm(false)}>取消</button>
              <button
                className="primary"
                disabled={!!busy}
                onClick={() => {
                  confirm(false);
                  void retry("cloud");
                }}
              >
                同意并推测姿势
              </button>
            </div>
          </div>
        )}
      </details>
    </div>
  );
}
export function followLabel({ target, busy, src }: Choice) {
  if (target) return "按轮廓跟拍";
  if (busy) return "正在准备姿势…";
  return src ? "用原图带拍" : "按这个方案拍";
}
