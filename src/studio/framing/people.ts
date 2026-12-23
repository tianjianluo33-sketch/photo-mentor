import PeopleWorker from "./people.worker.ts?worker&inline";
import simdScript from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import simdWasm from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import plainScript from "@mediapipe/tasks-vision/vision_wasm_nosimd_internal.js?url";
import plainWasm from "@mediapipe/tasks-vision/vision_wasm_nosimd_internal.wasm?url";
import lite from "../poses/pose_landmarker_lite.task?url";
import type { survey } from "./composition";
import type { Detector } from "./live";

type Faces = Parameters<typeof survey>[4];
type Detection = { landmarks: Faces; detector: Detector };
const loading: Detection = { landmarks: [], detector: "loading" };
const limited: Detection = { landmarks: [], detector: "limited" };
const url = (path: string) => new URL(path, document.baseURI).href;

export function people(signal: AbortSignal) {
  let worker: Worker | undefined;
  let ready = false,
    unavailable = false;
  let resolve: ((value: Detection) => void) | undefined;
  let timer: number | undefined;
  const fallback = new AbortController();
  function release() {
    clearTimeout(timer);
    worker?.terminate();
    worker = undefined;
    resolve?.(loading);
    resolve = undefined;
  }
  signal.addEventListener(
    "abort",
    () => {
      release();
      fallback.abort();
    },
    { once: true },
  );
  // The bundled classic worker supports the existing WASM loader. Vite's
  // development server uses module workers, so use the canvas path there.
  if (
    !import.meta.env.DEV &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof Worker !== "undefined"
  ) {
    try {
      worker = new PeopleWorker();
      worker.onmessage = ({ data }) => {
        clearTimeout(timer);
        if (data.failed) return release();
        if (data.ready) ready = true;
        else {
          resolve?.({ landmarks: data.landmarks, detector: "ready" });
          resolve = undefined;
        }
      };
      worker.onerror = release;
      worker.onmessageerror = release;
      worker.postMessage({
        model: url(lite),
        simd: {
          wasmLoaderPath: url(simdScript),
          wasmBinaryPath: url(simdWasm),
        },
        plain: {
          wasmLoaderPath: url(plainScript),
          wasmBinaryPath: url(plainWasm),
        },
      });
      timer = window.setTimeout(release, 20000);
    } catch {
      release();
    }
  }
  // On devices without worker WebGL, initialize the on-device still detector
  // in the background. Keep metering available while assets are loading.
  let detect: typeof import("../poses/detect").detectReference | undefined;
  let warming = false;
  return async function read(
    ctx: CanvasRenderingContext2D,
    time: number,
  ): Promise<Detection> {
    if (signal.aborted || unavailable) return limited;
    if (worker) {
      if (!ready) return loading;
      try {
        const frame = ctx.getImageData(
          0,
          0,
          ctx.canvas.width,
          ctx.canvas.height,
        );
        const result = new Promise<Detection>((done) => {
          resolve = done;
        });
        worker.postMessage({ frame, time }, [frame.data.buffer]);
        timer = window.setTimeout(release, 2200);
        return result;
      } catch {
        release();
      }
    }
    if (!detect) {
      if (!warming) {
        warming = true;
        timer = window.setTimeout(() => {
          unavailable = true;
          fallback.abort();
        }, 20000);
        void import("../poses/detect")
          .then(async (m) => {
            await m.detectReference(ctx.canvas, fallback.signal);
            detect = m.detectReference;
          })
          .catch(() => {
            unavailable = true;
          })
          .finally(() => clearTimeout(timer));
      }
      return loading;
    }
    try {
      const { landmarks } = await detect(ctx.canvas, fallback.signal);
      return { landmarks, detector: "ready" };
    } catch {
      unavailable = true;
      return limited;
    }
  };
}
