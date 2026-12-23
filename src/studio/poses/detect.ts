import OutlineWorker from "./outline.worker.ts?worker";
import { referenceTarget, type Target } from "./body";
import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import simdScript from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import simdWasm from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import plainScript from "@mediapipe/tasks-vision/vision_wasm_nosimd_internal.js?url";
import plainWasm from "@mediapipe/tasks-vision/vision_wasm_nosimd_internal.wasm?url";
import heavyModel from "./pose_landmarker_heavy.task?url";
import liteModel from "./pose_landmarker_lite.task?url";

// Shared still-image detector. Quick framing also uses it on a small local
// canvas when the browser cannot run the separate video worker.
let pending: Promise<PoseLandmarker> | undefined;
let release: ReturnType<typeof setTimeout> | undefined;
let activeHeavy = false;
async function configuration(heavy: boolean) {
  const simd = await FilesetResolver.isSimdSupported();
  return {
    files: {
      wasmLoaderPath: simd ? simdScript : plainScript,
      wasmBinaryPath: simd ? simdWasm : plainWasm,
    },
    options: {
      baseOptions: {
        modelAssetPath: heavy ? heavyModel : liteModel,
        delegate: "CPU",
      },
      runningMode: "IMAGE",
      numPoses: 3,
      minPoseDetectionConfidence: 0.52,
      minPosePresenceConfidence: 0.55,
      outputSegmentationMasks: false,
    },
  } as const;
}

export async function detectReference(
  image: HTMLImageElement | HTMLCanvasElement,
  signal: AbortSignal,
  heavy = false,
) {
  signal.throwIfAborted();
  clearTimeout(release);
  if (pending && activeHeavy !== heavy) {
    void pending.then(
      (d) => d.close(),
      () => {},
    );
    pending = undefined;
  }
  activeHeavy = heavy;
  const job = (pending ??= configuration(heavy).then(({ files, options }) =>
    PoseLandmarker.createFromOptions(files, options),
  ));
  try {
    const detector = await job;
    signal.throwIfAborted();
    if (job !== pending) throw new Error("姿势识别已切换");
    return detector.detect(image);
  } catch (error) {
    if (!signal.aborted && pending === job) {
      pending = undefined;
      void job.then(
        (detector) => detector.close(),
        () => {},
      );
    }
    throw error;
  } finally {
    if (pending === job) {
      clearTimeout(release);
      release = setTimeout(() => {
        if (pending === job) {
          pending = undefined;
          void job.then(
            (detector) => detector.close(),
            () => {},
          );
        }
      }, 90000);
    }
  }
}

async function segmentedTarget(
  input: HTMLCanvasElement,
  signal: AbortSignal,
  heavy: boolean,
) {
  const config = await configuration(heavy);
  signal.throwIfAborted();
  const frame = input
    .getContext("2d")!
    .getImageData(0, 0, input.width, input.height);
  const worker = new OutlineWorker();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let releaseSignal: (() => void) | undefined;
  try {
    return await new Promise<Target | undefined>((resolve, reject) => {
      const fail = () => reject(new Error("轮廓分割不可用"));
      signal.addEventListener("abort", fail, { once: true });
      releaseSignal = () => signal.removeEventListener("abort", fail);
      worker.onerror = worker.onmessageerror = fail;
      worker.onmessage = ({ data }) => {
        if (data.failed) return fail();
        if (data.ready) {
          clearTimeout(timer);
          timer = setTimeout(fail, 3500);
        } else resolve(data.target);
      };
      timer = setTimeout(fail, 14000);
      worker.postMessage({ ...config, frame }, [frame.data.buffer]);
    });
  } finally {
    clearTimeout(timer);
    releaseSignal?.();
    worker.terminate();
  }
}

export async function detectOutline(
  input: HTMLCanvasElement,
  signal: AbortSignal,
  heavy: boolean,
) {
  if (
    !import.meta.env.DEV &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof Worker !== "undefined"
  ) {
    try {
      return await segmentedTarget(input, signal, heavy);
    } catch {
      signal.throwIfAborted();
    }
  }
  const raw = await detectReference(input, signal, heavy);
  try {
    return referenceTarget(raw, input.width, input.height);
  } finally {
    raw.close();
  }
}
