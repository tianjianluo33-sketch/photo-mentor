import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { FlipHorizontal2, RotateCcw } from "lucide-react";
import type { Target } from "./body";
import { homePosition, limit, place, pivot, type Adjustment } from "./layout";
import { makeRenderer } from "./renderer";
import { Skeleton } from "./Skeleton";

type Controls = {
  value: Adjustment;
  change: Dispatch<SetStateAction<Adjustment>>;
};
export function PoseControls({
  value,
  change,
  children,
}: Controls & { children?: ReactNode }) {
  return (
    <div className="poseControls" aria-label="调整取景模特">
      <button
        aria-pressed={value.mirror}
        onClick={() => change((p) => ({ ...p, mirror: !p.mirror }))}
      >
        <FlipHorizontal2 size={16} />
        镜像
      </button>
      <label>
        透明度
        <input
          type="range"
          min="0"
          max="80"
          step="1"
          value={Math.round(100 - value.alpha * 100)}
          onChange={(e) => {
            const alpha = 1 - e.target.valueAsNumber / 100;
            change((p) => ({ ...p, alpha }));
          }}
        />
      </label>
      <button onClick={() => change(homePosition())}>
        <RotateCcw size={14} />
        复位
      </button>
      {children}
    </div>
  );
}
export function CameraPose({
  target,
  ratio,
  value,
  change,
}: Controls & { target: Target; ratio: number }) {
  const placed = useMemo(() => place(target, ratio), [target, ratio]);
  const [cx, cy] = pivot(placed);
  const aspect = placed.screen.width / placed.screen.height;
  const width = Math.min(1, aspect / ratio),
    height = Math.min(1, ratio / aspect);
  const ax = 0.5 + (cx - 0.5) * width,
    ay = 0.5 + (cy - 0.5) * height;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);
  useEffect(() => {
    const el = canvas.current!;
    let model: ReturnType<typeof makeRenderer> | undefined;
    const fail = () => setFallback(true);
    const draw = () => {
      try {
        model?.draw(3, { yaw: 0, pitch: 0, zoom: 1, mirror: false }, true);
      } catch {
        fail();
      }
    };
    const resize = new ResizeObserver(draw);
    el.addEventListener("webglcontextlost", fail);
    try {
      model = makeRenderer(el, placed, placed.heightCm);
      setFallback(false);
      resize.observe(el);
      draw();
    } catch {
      fail();
    }
    return () => {
      el.removeEventListener("webglcontextlost", fail);
      resize.disconnect();
      model?.dispose();
    };
  }, [placed]);
  const points = useRef(new Map<number, [number, number]>()).current;
  const measure = () => {
    const [a, b] = [...points.values()];
    return b
      ? {
          x: (a[0] + b[0]) / 2,
          y: (a[1] + b[1]) / 2,
          span: Math.hypot(a[0] - b[0], a[1] - b[1]),
        }
      : { x: a[0], y: a[1], span: 0 };
  };
  return (
    <div
      className="cameraPose"
      role="img"
      aria-label="取景火柴人，单指移动，双指缩放"
      onPointerDown={(e) => {
        if (e.button !== 0 || points.size >= 2) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        points.set(e.pointerId, [e.clientX, e.clientY]);
      }}
      onPointerMove={(e) => {
        if (!points.has(e.pointerId)) return;
        const prev = measure();
        points.set(e.pointerId, [e.clientX, e.clientY]);
        const next = measure();
        const rect = e.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        change((p) => {
          const zoom = limit(
            p.zoom * (prev.span > 2 ? next.span / prev.span : 1),
            0.35,
            3.5,
          );
          const z = zoom / p.zoom;
          const x =
            p.x +
            (next.x - prev.x) / rect.width +
            ((prev.x - rect.left) / rect.width - ax - p.x) * (1 - z);
          const y =
            p.y +
            (next.y - prev.y) / rect.height +
            ((prev.y - rect.top) / rect.height - ay - p.y) * (1 - z);
          return {
            ...p,
            zoom,
            x: limit(x, 0.04 - ax, 0.96 - ax),
            y: limit(y, 0.04 - ay, 0.96 - ay),
          };
        });
      }}
      onPointerCancel={(e) => points.delete(e.pointerId)}
      onLostPointerCapture={(e) => points.delete(e.pointerId)}
      onPointerUp={(e) => points.delete(e.pointerId)}
    >
      <div
        className="poseFrame"
        style={{
          width: width * 100 + "%",
          height: height * 100 + "%",
          opacity: value.alpha,
          transformOrigin: cx * 100 + "% " + cy * 100 + "%",
          transform:
            "translate(" +
            (100 * value.x) / width +
            "%, " +
            (100 * value.y) / height +
            "%) scale(" +
            (value.mirror ? -value.zoom : value.zoom) +
            "," +
            value.zoom +
            ")",
        }}
      >
        <canvas
          ref={canvas}
          aria-hidden="true"
          style={{ visibility: fallback ? "hidden" : "visible" }}
        />
        {fallback && <Skeleton target={placed} />}
      </div>
    </div>
  );
}
