import { useEffect, useRef, useState, type RefObject } from "react";
import { canvas, loadPhoto } from "../vision";
import { allowOrientation, project, readAxis, type CameraState } from "./aim";
import {
  compareStudy,
  full,
  survey,
  type Crop,
  type Point,
  type Study,
} from "./composition";
import {
  backup,
  device,
  hasHardware,
  propose,
  writeVerified,
  type Backup,
  type Fix,
} from "./controls";

type Sample = {
  analyze: ReturnType<typeof survey>;
  study: Study;
  still: string;
  source: CameraState;
  comparison?: string;
  unavailable: boolean;
};
type Applied = {
  before: Sample;
  backup: Backup;
  fix: Fix;
  uncertain?: boolean;
};

// Both a test shot and the real shutter use this exact rectangle. CSS guides
// are siblings, never composited onto the JPEG.
export function framedJPEG(
  v: HTMLVideoElement,
  rect: Crop,
  limit = 2160,
  quality = 0.94,
) {
  const w = v.videoWidth,
    h = v.videoHeight;
  if (!w || !h) throw Error("相机还没准备好");
  const scale = Math.min(rect.size, limit / Math.max(w, h));
  const c = canvas(
    Math.max(1, Math.round(w * scale)),
    Math.max(1, Math.round(h * scale)),
  );
  c.drawImage(
    v,
    w * rect.x,
    h * rect.y,
    w * rect.size,
    h * rect.size,
    0,
    0,
    c.canvas.width,
    c.canvas.height,
  );
  return c.canvas.toDataURL("image/jpeg", quality);
}

export function useFraming(
  video: RefObject<HTMLVideoElement | null>,
  track: MediaStreamTrack | undefined,
  front: boolean,
  aspect: number,
) {
  const [open, setOpen] = useState(false);
  const [sample, setSample] = useState<Sample>();
  const [picking, pick] = useState(false);
  const [applied, save] = useState<Applied>();
  const [phase, wait] = useState<
    "idle" | "start" | "study" | "write" | "restore"
  >("idle");
  const busy = {
    idle: "",
    start: "请保持手机稳定",
    study: "已拍下，正在比较构图…",
    write: "正在核对相机设置…",
    restore: "正在复原相机…",
  }[phase];
  const writing = phase === "write" || phase === "restore";
  const [message, note] = useState("");
  const [confirm, review] = useState<{
    fix: Fix;
    mid: Point;
    device: ReturnType<typeof device>;
  }>();
  const [zoom, zoomTo] = useState(1);
  const [axis, orient] = useState<CameraState["axis"]>();
  const last = useRef<CameraState["axis"]>(undefined);
  const [motion, allowMotion] = useState<boolean>();
  const job = useRef<AbortController | null>(null);
  const crop = applied?.fix.crop ?? full;
  const current = { axis, aspect, front, crop, zoom };
  const aim = sample && project(sample.study, sample.source, current);
  function reset() {
    job.current?.abort();
    last.current = undefined;
    setOpen(false);
    setSample(undefined);
    save(undefined);
    wait("idle");
    note("");
    pick(false);
    review(undefined);
    orient(undefined);
  }
  useEffect(() => {
    reset();
    return () => {
      job.current?.abort();
    };
  }, [track]);
  useEffect(() => {
    if (!open || !motion) return;
    let then = 0;
    function read(e: DeviceOrientationEvent) {
      const value = readAxis(e, front);
      if (!value) return;
      last.current = value;
      const now = performance.now();
      if (now - then > 65) {
        orient(value);
        then = now;
      }
    }
    window.addEventListener("deviceorientation", read);
    return () => window.removeEventListener("deviceorientation", read);
  }, [open, front, motion]);

  async function shoot() {
    if (busy || !track || !video.current) return;
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    const { signal } = controller;
    wait("start");
    note("");
    pick(false);
    review(undefined);
    try {
      const allowed = motion ?? (await allowOrientation());
      signal.throwIfAborted();
      allowMotion(allowed);
      if (allowed && !last.current)
        await new Promise((resolve) => setTimeout(resolve, 400));
      signal.throwIfAborted();
      const v = video.current!;
      const state = {
        ...current,
        zoom: device(track).now.zoom || 1,
        aspect: v.videoWidth / v.videoHeight,
        axis: last.current,
      };
      const still = framedJPEG(v, crop, 960, 0.88);
      wait("study");
      const image = await loadPhoto(still);
      const ctx = canvas(80, 80);
      ctx.drawImage(image, 0, 0, 80, 80);
      let landmarks: Parameters<typeof survey>[4] = [],
        unavailable = false;
      const detector = new AbortController();
      signal.addEventListener("abort", () => detector.abort(), { once: true });
      let timer: number | undefined;
      try {
        const task = import("../poses/detect").then((m) =>
          m.detectReference(image, detector.signal),
        );
        const timeout = new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => {
            detector.abort();
            reject(Error());
          }, 14000);
        });
        landmarks = (await Promise.race([task, timeout])).landmarks;
      } catch {
        unavailable = true;
      } finally {
        clearTimeout(timer);
      }
      signal.throwIfAborted();
      const analyze = survey(
        ctx.getImageData(0, 0, 80, 80).data,
        80,
        80,
        state.aspect,
        landmarks,
      );
      const study = analyze();
      setSample({
        study,
        analyze,
        still,
        source: state,
        unavailable,
        comparison: sample ? compareStudy(sample.study, study) : undefined,
      });
      orient(last.current);
      zoomTo(state.zoom);
    } catch {
      if (!signal.aborted) note("未能拍下测试照，等画面稳定后再试。");
    } finally {
      if (!signal.aborted) wait("idle");
    }
  }

  function choose(p?: Point) {
    if (!sample) return;
    setSample({ ...sample, study: sample.analyze(p), comparison: undefined });
    note("");
    pick(false);
  }

  function prepare() {
    if (!sample || !track || !aim || applied) return;
    const d = device(track);
    note("");
    review({ fix: propose(sample.study, aim, d), mid: aim.mid, device: d });
  }
  async function apply() {
    if (!track || !sample || !confirm || busy || applied) return;
    const { fix, mid } = confirm;
    review(undefined);
    note("");
    if (!aim || Math.hypot(aim.mid.x - mid.x, aim.mid.y - mid.y) > 0.055) {
      note("手机方向变了，请重新确认。");
      return;
    }
    const signal = job.current?.signal;
    wait("write");
    try {
      const prior = backup(track, fix.values);
      let accepted = true;
      if (hasHardware(fix))
        accepted = await writeVerified(track, prior.constraints, fix.values);
      if (signal?.aborted) return;
      if (!accepted) {
        const restored = await writeVerified(
          track,
          prior.constraints,
          prior.values,
        );
        if (signal?.aborted) return;
        if (!restored)
          save({
            before: sample,
            backup: prior,
            fix: { ...fix, crop: undefined },
            uncertain: true,
          });
        note(
          restored
            ? "设备未确认调整，已恢复原设置。"
            : "设备未确认复原，请撤销或重开相机。",
        );
      } else save({ before: sample, backup: prior, fix });
      zoomTo(device(track).now.zoom || 1);
    } catch {
      if (!signal?.aborted) note("无法读取相机设置，请重新测试。");
    } finally {
      if (!signal?.aborted) wait("idle");
    }
  }

  async function undo(close = false) {
    if (!track || !applied) {
      if (close) reset();
      return;
    }
    if (busy) return;
    const signal = job.current?.signal;
    const { backup: prior, before } = applied;
    wait("restore");
    const ok = await writeVerified(track, prior.constraints, prior.values);
    if (signal?.aborted) return;
    wait("idle");
    if (!ok) {
      note("未能确认复原，请切换镜头或重开相机。");
      return;
    }
    if (close) {
      reset();
      return;
    }
    save(undefined);
    setSample(before);
    zoomTo(device(track).now.zoom || 1);
    note("已撤销本次调整");
  }
  return {
    open,
    setOpen,
    sample,
    crop,
    picking,
    pick,
    busy,
    writing,
    message,
    applied,
    aim,
    confirm,
    review,
    prepare,
    shoot,
    apply,
    undo,
    choose,
    collapse: () => {
      if (applied) {
        pick(false);
        setOpen(false);
      } else reset();
    },
    close: () => (applied ? void undo(true) : reset()),
  };
}
export type Framing = ReturnType<typeof useFraming>;
