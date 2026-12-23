import { useEffect, useRef, useState } from "react";
import { loadPhoto } from "../vision";
import { referenceTarget, type Target } from "./body";
import {
  comparePose,
  modelPose,
  modelSteps,
  type Check,
  type ModelFrame,
} from "./modelGuide";
import { useShare } from "./modelLink";

type Session = { target: Target; mirror: boolean; frame: ModelFrame };
function prepare(target: Target, mirror: boolean): Session {
  return {
    target,
    mirror,
    frame: { pose: modelPose(target, mirror), step: 0, check: "guide" },
  };
}

async function checkPhoto(
  src: string,
  goal: ModelFrame["pose"],
  signal: AbortSignal,
): Promise<Check> {
  const [image, { detectReference }] = await Promise.all([
    loadPhoto(src),
    import("./detect"),
  ]);
  const result = await detectReference(image, signal);
  if (result.landmarks.length > 1) return "multiple";
  const detected = referenceTarget(
    result,
    image.naturalWidth,
    image.naturalHeight,
  );
  if (!detected) return "unclear";
  return comparePose(goal, modelPose(detected));
}

// Keep the pairing across the shutter and a retake, but never carry a
// correction over to a different pose, a different photo, or a new session.
export function useModelGuide() {
  const [session, set] = useState<Session>();
  const [panel, view] = useState<"menu" | "stage">();
  const [sharing, share] = useState(false);
  const [choosing, choose] = useState(false);
  const [playing, play] = useState(false);
  const job = useRef<AbortController | null>(null);
  const frame = session?.frame;
  const paired = useShare(frame, sharing);
  const count = frame ? modelSteps(frame.pose).length : 0;
  const last = frame?.step === count - 1;
  function change(next: Partial<ModelFrame>) {
    set((prev) => prev && { ...prev, frame: { ...prev.frame, ...next } });
  }
  function stop() {
    job.current?.abort();
    play(false);
    share(false);
    choose(false);
    set(undefined);
    view(undefined);
  }
  function start(target: Target, mirror: boolean) {
    choose(!session);
    if (!session || session.target !== target || session.mirror !== mirror)
      set(prepare(target, mirror));
    view("menu");
  }
  function dismiss() {
    if (choosing && panel === "menu" && !sharing) stop();
    else view(undefined);
  }
  function reflect(mirror: boolean) {
    if (session && mirror !== session.mirror) {
      job.current?.abort();
      set(prepare(session.target, mirror));
      play(false);
    }
  }
  function move(offset: number) {
    if (!frame) return;
    play(false);
    change({ step: (frame.step + offset + count) % count });
  }
  function toggle() {
    if (last) change({ step: 0 });
    play(!playing);
  }
  useEffect(() => {
    if (!playing || !frame || frame.check !== "guide") return;
    if (last) {
      play(false);
      return;
    }
    const timer = setTimeout(() => change({ step: frame.step + 1 }), 3800);
    return () => clearTimeout(timer);
  }, [playing, frame, last]);
  useEffect(() => () => job.current?.abort(), []);
  function captured(src: string) {
    if (!frame) return;
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    play(false);
    change({ check: "checking", step: count - 1 });
    const timer = setTimeout(() => {
      controller.abort();
      change({ check: "unavailable" });
    }, 25000);
    controller.signal.onabort = () => clearTimeout(timer);
    void checkPhoto(src, frame.pose, controller.signal)
      .catch(() => "unavailable" as const)
      .then((check) => {
        clearTimeout(timer);
        if (!controller.signal.aborted) change({ check });
      });
  }
  function retake() {
    if (!frame) return;
    job.current?.abort();
    const hand = frame.check.endsWith("L") ? "l" : "r";
    const focus = frame.check.startsWith("turn")
      ? 0
      : frame.check.startsWith("face")
        ? 2
        : /^(raise|lower)/.test(frame.check)
          ? 1
          : 3;
    const step = modelSteps(frame.pose).findIndex(
      (c) => c.phase === focus && (!c.side || c.side === hand),
    );
    change({ check: "guide", step: step < 0 ? count - 1 : step });
  }
  return {
    session,
    frame,
    panel,
    view,
    dismiss,
    start,
    stop,
    playing,
    toggle,
    move,
    share,
    sharing,
    paired,
    reflect,
    captured,
    retake,
    count,
    last,
  };
}
export type ModelGuide = ReturnType<typeof useModelGuide>;
