import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";

// The caller transfers at most one small ImageData at a time. No frame
// leaves this device and the worker is terminated on leaving quick capture.
let detector: PoseLandmarker;
self.onmessage = async ({ data }) => {
  try {
    if (data.model) {
      const files = (await FilesetResolver.isSimdSupported())
        ? data.simd
        : data.plain;
      detector = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: data.model, delegate: "CPU" },
        runningMode: "VIDEO",
        numPoses: 3,
        minPoseDetectionConfidence: 0.52,
        minPosePresenceConfidence: 0.55,
        outputSegmentationMasks: false,
      });
      self.postMessage({ ready: true });
    } else {
      const { landmarks } = detector.detectForVideo(data.frame, data.time);
      self.postMessage({ landmarks });
    }
  } catch {
    self.postMessage({ failed: true });
  }
};
