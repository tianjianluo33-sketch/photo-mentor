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
let activeHeavy = false,
  activeMask = false;
async function open(heavy: boolean, mask: boolean) {
  const simd = await FilesetResolver.isSimdSupported();
  return PoseLandmarker.createFromOptions(
    {
      wasmLoaderPath: simd ? simdScript : plainScript,
      wasmBinaryPath: simd ? simdWasm : plainWasm,
    },
    {
      baseOptions: {
        modelAssetPath: heavy ? heavyModel : liteModel,
        delegate: "CPU",
      },
      runningMode: "IMAGE",
      numPoses: 3,
      minPoseDetectionConfidence: 0.52,
      minPosePresenceConfidence: 0.55,
      outputSegmentationMasks: mask,
    },
  );
}

export async function detectReference(
  image: HTMLImageElement | HTMLCanvasElement,
  signal: AbortSignal,
  heavy = false,
  mask = false,
) {
  signal.throwIfAborted();
  clearTimeout(release);
  if (pending && (activeHeavy !== heavy || activeMask !== mask)) {
    void pending.then(
      (d) => d.close(),
      () => {},
    );
    pending = undefined;
  }
  activeHeavy = heavy;
  activeMask = mask;
  const job = (pending ??= open(heavy, mask));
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
