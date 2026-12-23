import { canvas } from "../vision";
import { full, survey, type Crop, type Point } from "./composition";
import type { CameraState } from "./aim";
import { device } from "./controls";
import {
  followTap,
  isMoving,
  luminance,
  side,
  stabilize,
  type Detector,
  type Guidance,
} from "./live";

export type Preview = {
  guidance?: Guidance;
  detector?: Detector;
  pin?: Point;
  interrupted?: boolean;
};

export function watchPreview(
  video: HTMLVideoElement,
  track: MediaStreamTrack,
  front: boolean,
  axis: () => CameraState["axis"],
  publish: (update: Preview) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let detect: ReturnType<typeof import("./people").people> | undefined;
  let loading = true;
  void import("./people")
    .then((m) => {
      if (!signal.aborted) detect = m.people(signal);
    })
    .catch(() => {
      loading = false;
    });
  let timer: number,
    version = 0,
    paused = false;
  let crop = full,
    pin: Point | undefined;
  let buffer: CanvasRenderingContext2D | undefined,
    meter: CanvasRenderingContext2D | undefined;
  let previous: Uint8Array | undefined,
    filter = stabilize();
  let lastTime = -1,
    lastFrame = 0;
  function reset(rect: Crop, pause: boolean, point?: Point) {
    version++;
    crop = rect;
    paused = pause;
    pin = point;
    previous = undefined;
    filter = stabilize();
    lastTime = -1;
    publish({ pin });
  }
  // Single-flight loop. A slow detector reduces the cadence rather than
  // building up old frames. Only the real shutter ever encodes a JPEG.
  async function tick() {
    if (signal.aborted) return;
    const id = version,
      at = performance.now();
    try {
      if (paused || document.hidden || track.readyState === "ended") return;
      const w = video.videoWidth,
        h = video.videoHeight;
      if (
        !w ||
        !h ||
        video.readyState < 2 ||
        video.currentTime === lastTime ||
        track.muted
      ) {
        if (lastFrame && at - lastFrame > 1400) {
          reset(crop, false);
          publish({ interrupted: true });
          lastFrame = 0;
        }
        return;
      }
      lastFrame = at;
      lastTime = video.currentTime;
      const scale = Math.min(crop.size, 512 / Math.max(w, h));
      const width = Math.max(1, Math.round(w * scale)),
        height = Math.max(1, Math.round(h * scale));
      if (
        !buffer ||
        buffer.canvas.width !== width ||
        buffer.canvas.height !== height
      )
        buffer = canvas(width, height);
      meter ??= canvas(side, side);
      const source: CameraState = {
        axis: axis(),
        front,
        aspect: w / h,
        crop,
        zoom: device(track).now.zoom || 1,
      };
      buffer.drawImage(
        video,
        w * crop.x,
        h * crop.y,
        w * crop.size,
        h * crop.size,
        0,
        0,
        width,
        height,
      );
      meter.drawImage(buffer.canvas, 0, 0, side, side);
      const pixels = meter.getImageData(0, 0, side, side).data;
      const { landmarks, detector } = detect
        ? await detect(buffer, at)
        : {
            landmarks: [],
            detector: loading ? ("loading" as const) : ("limited" as const),
          };
      if (
        signal.aborted ||
        id !== version ||
        document.hidden ||
        video.videoWidth !== w ||
        video.videoHeight !== h
      )
        return;
      if (performance.now() - at > 1200) {
        reset(crop, false);
        publish({ interrupted: true });
        return;
      }
      const map = luminance(pixels);
      if (pin && previous) pin = followTap(previous, map, pin);
      const study = survey(pixels, side, side, source.aspect, landmarks)(pin);
      const guidance = filter(
        { study, source, detector, at },
        isMoving(previous, map),
      );
      previous = map;
      publish({ guidance, detector, pin });
    } catch {
      if (!signal.aborted && id === version) {
        reset(crop, false);
        publish({ interrupted: true });
      }
    } finally {
      if (!signal.aborted) {
        const elapsed = performance.now() - at;
        timer = window.setTimeout(
          tick,
          Math.max(380 - elapsed, Math.min(650, elapsed * 1.4)),
        );
      }
    }
  }
  timer = window.setTimeout(tick, 0);
  return {
    reset,
    stop() {
      clearTimeout(timer);
      controller.abort();
      buffer = meter = undefined;
      previous = undefined;
    },
  };
}
