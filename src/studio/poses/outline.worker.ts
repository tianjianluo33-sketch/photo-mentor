import { PoseLandmarker } from "@mediapipe/tasks-vision";
import { fromMask } from "../anchor/contour";
import { referenceTarget } from "./body";

// Segmentation can abort inside the browser's WASM runtime. Run one still in
// an isolated worker and transfer only the selected pose and its vector path.
self.onmessage = async ({ data }) => {
  try {
    const { files, options, frame } = data;
    const detector = await PoseLandmarker.createFromOptions(files, {
      ...options,
      outputSegmentationMasks: true,
    });
    self.postMessage({ ready: true });
    detector.detect(frame, (result) => {
      const target = referenceTarget(result, frame.width, frame.height);
      const screen = target?.screen;
      if (screen && result.segmentationMasks?.length) {
        const index = result.landmarks.findIndex(
          (p) =>
            p[11] &&
            p[12] &&
            Math.abs(p[11].x * frame.width - screen.image.ls![0]) < 0.01 &&
            Math.abs(p[12].y * frame.height - screen.image.rs![1]) < 0.01,
        );
        const mask = result.segmentationMasks[index];
        if (mask) {
          try {
            // The borrowed mask remains valid only during the callback.
            screen.outline = fromMask(screen, mask);
          } catch {
            // Preserve the observed joints if texture readback is unavailable.
          }
        }
      }
      self.postMessage({ target });
    });
  } catch {
    self.postMessage({ failed: true });
  }
};
