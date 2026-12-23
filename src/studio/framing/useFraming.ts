import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { canvas } from "../vision";
import {
  allowOrientation,
  project,
  readAxis,
  type Aim,
  type CameraState,
} from "./aim";
import { bound, full, type Crop, type Point } from "./composition";
import { framingKey, projectedCue, stillMatches, type Reading } from "./live";
import { watchPreview, type Preview } from "./preview";
import {
  backup,
  device,
  hasHardware,
  propose,
  writeVerified,
  type Backup,
  type Fix,
} from "./controls";

type Applied = { backup: Backup; fix: Fix; uncertain?: boolean };

// Only the shutter encodes the actual preview rectangle. CSS guides are
// siblings, never composited onto the JPEG.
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
  quick: boolean,
) {
  const [enabled, setEnabled] = useState(() => {
    try {
      return localStorage.getItem(framingKey) === "1";
    } catch {
      return false;
    }
  });
  const open = quick && enabled && !!track;
  const [preview, publish] = useState<Preview>({});
  const feed = useRef<ReturnType<typeof watchPreview> | undefined>(undefined);
  const [applied, save] = useState<Applied>();
  const [busy, wait] = useState("");
  const [message, note] = useState("");
  const [confirm, review] = useState<{
    fix: Fix;
    reading: Reading;
    aim: Aim;
    device: ReturnType<typeof device>;
  }>();
  const [axis, orient] = useState<CameraState["axis"]>();
  const last = useRef<CameraState["axis"]>(undefined);
  const [motion, allowMotion] = useState(true);
  const crop = open ? (applied?.fix.crop ?? full) : full;
  const { guidance, pin, detector } = preview;
  const reading = guidance?.reading;
  const current = {
    axis,
    aspect,
    front,
    crop,
    zoom: reading?.source.zoom ?? 1,
  };
  const aim = reading && project(reading.study, reading.source, current);

  function toggle() {
    if (busy) return;
    if (!enabled) {
      // Request iOS motion access only in response to the switch gesture.
      // Visual readings continue even when permission is declined.
      allowMotion(false);
      void allowOrientation().then(allowMotion);
    }
    setEnabled(!enabled);
    try {
      localStorage.setItem(framingKey, enabled ? "0" : "1");
    } catch {
      /* Keep the selection for this camera session. */
    }
  }
  useLayoutEffect(() => {
    last.current = undefined;
    orient(undefined);
    review(undefined);
    save(undefined);
    note("");
    wait("");
    publish({});
    if (!open || !track || !video.current) return;
    const session = watchPreview(
      video.current,
      track,
      front,
      () => last.current,
      publish,
    );
    feed.current = session;
    return () => {
      feed.current = undefined;
      session.stop();
    };
  }, [open, track, front, video]);

  // Changing the crop, lens or orientation invalidates both tracking and
  // any in-flight answer, including a proposal being confirmed.
  useLayoutEffect(() => {
    review(undefined);
    feed.current?.reset(crop, !!busy);
  }, [crop, aspect, track, busy, open]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => note(""), 2600);
    return () => window.clearTimeout(timer);
  }, [message]);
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
  }, [open, front, motion, track]);

  function choose(p?: Point) {
    if (!open || busy) return;
    feed.current?.reset(crop, false, p);
    note("");
  }
  const canPrepare = !!(
    aim &&
    reading &&
    !guidance?.changing &&
    !busy &&
    (detector !== "loading" || pin || reading.study.ev)
  );
  function prepare() {
    if (!canPrepare || !track || !reading || !aim || applied) return;
    const d = device(track);
    note("");
    review({ fix: propose(reading.study, aim, d), reading, aim, device: d });
  }
  async function apply() {
    const session = feed.current;
    if (!session || !track || !confirm || busy || applied) return;
    const { fix } = confirm;
    review(undefined);
    if (
      !stillMatches(
        confirm.reading,
        confirm.aim,
        guidance,
        aim,
        performance.now(),
      )
    ) {
      note("画面变了，请再点调整");
      return;
    }
    note("");
    wait("正在调整相机…");
    try {
      const prior = backup(track, fix.values);
      const accepted =
        !hasHardware(fix) ||
        (await writeVerified(track, prior.constraints, fix.values));
      if (feed.current !== session) return;
      if (!accepted) {
        const restored = await writeVerified(
          track,
          prior.constraints,
          prior.values,
        );
        if (feed.current !== session) return;
        if (restored && fix.crop) {
          // The crop was separately disclosed and confirmed. Never claim
          // that an unsupported focus or exposure request succeeded.
          save({
            backup: { ...prior, values: {} },
            fix: { values: {}, crop: fix.crop },
          });
          note("仅应用数码裁切");
          return;
        }
        if (!restored)
          save({
            backup: prior,
            fix: { ...fix, crop: undefined },
            uncertain: true,
          });
        note(restored ? "设备未确认，已恢复原设置" : "请撤销或重开相机");
      } else {
        save({ backup: prior, fix });
        note(fix.crop ? "已应用数码裁切" : "已调整相机");
      }
    } catch {
      if (feed.current === session) note("无法读取相机设置");
    } finally {
      if (feed.current === session) wait("");
    }
  }
  async function undo() {
    const session = feed.current;
    if (!session || !track || !applied || busy) return;
    const { backup: prior } = applied;
    wait("正在复原相机…");
    const ok = await writeVerified(track, prior.constraints, prior.values);
    if (feed.current !== session) return;
    wait("");
    if (!ok) {
      note("请切换镜头或重开相机");
      return;
    }
    save(undefined);
    note("已撤销调整");
  }
  const study = reading?.study;
  const cue = aim && guidance && projectedCue(guidance.cue, aim);
  const settled =
    cue === "hold" &&
    aim?.aligned &&
    guidance?.steady &&
    reading?.detector !== "loading" &&
    !busy;
  const ready = !!(
    settled &&
    !message &&
    !preview.interrupted &&
    !applied?.uncertain &&
    !(detector === "limited" && study?.kind === "scene")
  );
  const distance = aim
    ? Math.hypot(aim.mid.x - 0.5, aim.mid.y - 0.5) + Math.abs(1 - aim.box.size)
    : 1;
  const progress = ready ? 1 : !aim ? 0 : bound(0.88 - distance, 0.12, 0.88);
  return {
    enabled,
    open,
    toggle,
    crop,
    preview,
    pin,
    busy,
    message,
    applied,
    aim,
    confirm,
    review,
    canPrepare,
    prepare,
    apply,
    undo,
    choose,
    ready,
    progress,
    study,
    cue,
    changedHardware: !!applied && hasHardware(applied.fix),
  };
}
export type Framing = ReturnType<typeof useFraming>;
