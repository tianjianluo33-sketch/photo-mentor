import { useLayoutEffect, useState, useRef, type RefObject } from "react";
import { canvas } from "../vision";
import { readAxis } from "../framing/aim";
import type { Detector } from "../framing/live";
import {
  cameraCue,
  foreground,
  personCue,
  steadiness,
  type Cue,
  type Layout,
  type Landmark,
} from "./alignment";
import {
  features,
  gray,
  sceneAnchor,
  identity,
  apply,
  center,
  type Axis,
  type Size,
  type Tracking,
  type Transform,
} from "./tracking";

type View = {
  tracking: Tracking;
  motion?: Transform;
  cue: Cue;
  progress: number;
  sensor: boolean;
};
const preparing: View = {
  tracking: "waiting",
  cue: { text: "对准想拍的位置" },
  progress: 0,
  sensor: false,
};
export function useScene(
  video: RefObject<HTMLVideoElement | null>,
  track: MediaStreamTrack | undefined,
  size: Size,
  layout: Layout | undefined,
  front: boolean,
  mirror: boolean,
  revision: number,
  editing: boolean,
) {
  const [view, publish] = useState(preparing);
  const live = useRef<{
    detector: Detector;
    landmarks: Landmark[][];
    at: number;
  }>({
    detector: "loading",
    landmarks: [],
    at: -Infinity,
  });
  // Person detection is deliberately independent of anchoring. Starting a
  // new lock must not restart WASM or let a person steer the background.
  useLayoutEffect(() => {
    const v = video.current;
    if (!v || !track) return;
    const controller = new AbortController(),
      { signal } = controller;
    live.current = { detector: "loading", landmarks: [], at: -Infinity };
    let timer = 0,
      last = -1;
    void import("../framing/people")
      .then(({ people }) => {
        if (signal.aborted) return;
        const read = people(signal);
        const scale = 448 / Math.max(size.w, size.h);
        const buffer = canvas(
          Math.round(size.w * scale),
          Math.round(size.h * scale),
        );
        async function sample() {
          if (signal.aborted) return;
          const at = performance.now();
          try {
            if (
              document.hidden ||
              track!.muted ||
              v!.readyState < 2 ||
              last === v!.currentTime
            )
              return;
            last = v!.currentTime;
            buffer.drawImage(
              v!,
              0,
              0,
              buffer.canvas.width,
              buffer.canvas.height,
            );
            const result = await read(buffer, at);
            if (!signal.aborted && performance.now() - at < 600)
              live.current = { ...result, at };
          } catch {
            if (!signal.aborted)
              live.current = { detector: "limited", landmarks: [], at };
          } finally {
            if (!signal.aborted)
              timer = window.setTimeout(
                sample,
                Math.max(85, 165 - (performance.now() - at)),
              );
          }
        }
        void sample();
      })
      .catch(() => {
        if (!signal.aborted)
          live.current = {
            detector: "limited",
            landmarks: [],
            at: performance.now(),
          };
      });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [video, track, size]);

  useLayoutEffect(() => {
    publish(preparing);
    const v = video.current;
    if (!v || !track || !layout || editing) return;
    const { w, h } = size;
    const buffer = canvas(w, h);
    const check = steadiness();
    let session: ReturnType<typeof sceneAnchor> | undefined;
    let masked = false;
    let axis: Axis | undefined,
      eventAt = -Infinity;
    let then = -Infinity,
      decoded = -1,
      animation = 0,
      measured = -Infinity,
      painted = -Infinity;
    let previous = identity,
      stillAt = -Infinity,
      first = -Infinity,
      lastRetry = -Infinity,
      weak = false;
    const read = (event: DeviceOrientationEvent) => {
      const next = readAxis(event, front);
      if (!next) return;
      if (axis && next.rotation !== axis.rotation) {
        session = undefined;
        first = -Infinity;
      }
      axis = next;
      eventAt = performance.now();
    };
    const draw = (now: number) => {
      animation = requestAnimationFrame(draw);
      if (document.hidden || now - painted < 24) return;
      painted = now;
      const current = now - eventAt < 1600 ? axis : undefined;
      const fresh =
        v.readyState >= 2 && !track.muted && v.currentTime !== decoded;
      if (fresh && now - then >= 55) {
        decoded = v.currentTime;
        then = now;
        if (first === -Infinity) first = now;
        if (now - first < 180) return;
        try {
          buffer.drawImage(v, 0, 0, w, h);
          const frame = gray(buffer.getImageData(0, 0, w, h).data);
          // Only retry an uninitialized lock. Never replace a lost anchor
          // with whatever happens to be in front of the camera now.
          const people = live.current;
          const freshPose =
            people.detector === "ready" && now - people.at < 420;
          if (!session || (weak && !axis && now - lastRetry > 660)) {
            const occupied = foreground(
              freshPose ? people.landmarks : [],
              size,
            );
            const points = features(
              frame,
              size,
              (p) => layout.exclude(p) || occupied(p),
            );
            weak = points.length < 5;
            session = sceneAnchor(size, points, current);
            masked = freshPose;
            lastRetry = now;
          }
          if (!masked && freshPose) {
            session.maskPerson(foreground(people.landmarks, size));
            masked = true;
          }
          session.update(frame, now, current);
          measured = now;
        } catch {
          session = undefined;
        }
      }
      if (!session && (first === -Infinity || now - first < 220)) return;
      const sensor = !!current;
      if (!session || now - measured > 420) {
        check(now, false, 0);
        publish({
          tracking: "lost",
          cue: { text: "等待相机画面" },
          progress: 0,
          sensor,
        });
        return;
      }
      const { tracking, motion } = session.view(now, current);
      const actual = live.current;
      if (!motion) {
        check(now, false, 0);
        publish({
          tracking,
          progress: 0,
          sensor,
          cue: {
            text:
              tracking === "lost" ? "回到原画面或重新锁定" : "对准有细节的背景",
          },
        });
        return;
      }
      const c = center(size),
        p = apply(motion, c),
        q = apply(previous, c);
      const shift = Math.hypot(p.x - q.x, p.y - q.y);
      if (
        shift > 1.7 ||
        Math.hypot(previous.a - motion.a, previous.b - motion.b) > 0.02
      )
        stillAt = now;
      previous = motion;
      const camera = cameraCue(motion, size, front);
      let cue: Cue;
      if (camera) cue = camera;
      else if (actual.detector === "limited") cue = { text: "请手动对齐轮廓" };
      else if (actual.detector === "loading") cue = { text: "正在识别人物…" };
      else if (now - actual.at > 550) cue = { text: "等待人物入镜" };
      else
        cue = personCue(actual.landmarks, layout, motion, size, front, mirror);
      if (tracking !== "scene" && cue.aligned) cue = { text: "请手动确认距离" };
      const progress = check(
        now,
        !!cue.aligned && now - stillAt > 130,
        actual.at,
      );
      if (progress === 1) cue = { text: "可以拍了", aligned: true };
      publish({ motion, tracking, cue, progress, sensor });
    };
    window.addEventListener("deviceorientation", read);
    animation = requestAnimationFrame(draw);
    return () => {
      window.removeEventListener("deviceorientation", read);
      cancelAnimationFrame(animation);
    };
  }, [video, track, size, layout, front, mirror, revision, editing, live]);
  return view;
}
