import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import simdScript from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import simdWasm from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import plainScript from "@mediapipe/tasks-vision/vision_wasm_nosimd_internal.js?url";
import plainWasm from "@mediapipe/tasks-vision/vision_wasm_nosimd_internal.wasm?url";
import model from "./pose_landmarker_heavy.task?url";

// Only the selected still image enters this detector. Share initialization, never photos.
let pending: Promise<PoseLandmarker> | undefined;
let release: ReturnType<typeof setTimeout> | undefined;
async function open() {
  const simd = await FilesetResolver.isSimdSupported();
  return PoseLandmarker.createFromOptions(
    {
      wasmLoaderPath: simd ? simdScript : plainScript,
      wasmBinaryPath: simd ? simdWasm : plainWasm,
    },
    {
      baseOptions: { modelAssetPath: model, delegate: "CPU" },
      runningMode: "IMAGE",
      numPoses: 3,
      minPoseDetectionConfidence: 0.52,
      minPosePresenceConfidence: 0.55,
      outputSegmentationMasks: false,
    },
  );
}

export async function detectReference(
  image: HTMLImageElement,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  clearTimeout(release);
  const job = (pending ??= open());
  try {
    const detector = await job;
    signal.throwIfAborted();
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
