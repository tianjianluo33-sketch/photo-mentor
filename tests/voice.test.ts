import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { directions } from "../src/studio/poses/directions.ts";
import {
  planTarget,
  manualTarget,
  gestures,
  type Motion,
} from "../src/studio/poses/plan.ts";
import { referenceTarget } from "../src/studio/poses/body.ts";
import clips from "../src/studio/poses/voiceClips.json" with { type: "json" };
import { narrate, type SpeechState } from "../src/studio/poses/narrator.ts";

const motion: Motion = {
  stance: "迈步",
  torso: 42,
  gaze: -25,
  left: "耳侧",
  right: "腰侧",
};
const cues = (m: Motion, mirror = false) =>
  directions(planTarget(m), mirror).map((d) => d.id);

test("directions follow subject left, right and step, mirror once, and never read the screen tips", () => {
  const t = planTarget(motion);
  t.tips = ["画面左", "橙色的点", "切换叠图"];
  assert.deepEqual(
    directions(t).map((d) => d.id),
    ["intro", "turnL", "stepL", "earL", "waistR", "gazeR", "hold"],
  );
  assert.deepEqual(
    directions(t, true).map((d) => d.id),
    ["intro", "turnR", "stepR", "waistL", "earR", "gazeL", "hold"],
  );
  assert.deepEqual(
    cues({ ...motion, torso: 65, gaze: 24, stance: "坐姿" }).slice(1),
    ["sit", "profileL", "earL", "waistR", "returnSome", "hold"],
  );
  assert.deepEqual(t.motion, motion);
});

test("every gesture, one-handed selfie and paired hands use speakable clips in demo phase order", () => {
  for (const left of gestures)
    for (const right of gestures) {
      const t = planTarget({ ...motion, stance: "半身", left, right });
      for (const mirror of [true, false]) {
        const d = directions(t, mirror);
        assert.ok(
          d.every(
            (v, i) =>
              v.duration > 0 &&
              v.text.length >= 3 &&
              (i === 0 || v.phase >= d[i - 1].phase),
          ),
        );
        assert.equal(
          d.filter((v) => v.phase === 1).length,
          left === right ? 1 : 2,
        );
        assert.ok(
          !d.some((v) => /画面|参考|圆点|手机上|左脚|右脚/.test(v.text)),
        );
      }
    }
  assert.ok(cues({ ...motion, right: "握手机" }, true).includes("phoneL"));
});

test("allowlisted prop and expression details belong solely to the selected plan", () => {
  const phrase = "双手捧杯，轻轻笑一下。";
  const t = planTarget({ ...motion, left: "胸前", right: "胸前", gaze: 0 });
  const script = directions(t, false, phrase);
  assert.ok(
    script.some((d) => d.id === "cup") &&
      script.some((d) => d.id === "gazeSmile"),
  );
  for (const other of [manualTarget(2), { ...t, label: "AI 推测" as const }]) {
    assert.ok(
      !directions(other, false, phrase).some((d) => /杯|笑/.test(d.text)),
    );
  }
});

test("reference landmarks speak the visible arm only and never use a prior plan to fill gaps", () => {
  const pts = Array.from({ length: 33 }, () => ({
    x: 0,
    y: 0,
    z: 0,
    visibility: 0,
  }));
  for (const [i, x, y] of [
    [11, 0.64, 0.56],
    [12, 0.36, 0.56],
    [13, 0.7, 0.34],
    [15, 0.72, 0.12],
    [14, 0.32, 0.75],
    [16, 0.27, 0.95],
    [2, 0.525, 0.35],
    [5, 0.475, 0.35],
  ])
    Object.assign(pts[i], { x, y, visibility: 1 });
  pts[16].visibility = 0.1;
  const t = referenceTarget(
    { landmarks: [pts], worldLandmarks: [pts] },
    800,
    1000,
  )!;
  const spoken = (mirror: boolean) =>
    directions({ ...t, motion }, mirror, "右手捧杯，轻轻笑一下。").map(
      (v) => v.id,
    );
  assert.deepEqual(spoken(false), ["intro", "front", "highL", "hold"]);
  assert.deepEqual(spoken(true), ["intro", "front", "highR", "hold"]);
  pts[15].visibility = 0;
  const unseen = referenceTarget(
    { landmarks: [pts], worldLandmarks: [pts] },
    800,
    1000,
  )!;
  assert.deepEqual(
    directions(unseen).map((v) => v.id),
    ["front", "hold"],
  );
});

test("the shipped Mandarin track contains ordered, non-overlapping clips for every caption", () => {
  const bytes = readFileSync(
    new URL("../src/studio/poses/coach-zh.mp3", import.meta.url),
  );
  assert.ok(bytes.length >= 100000 && bytes.length < 2_000_000);
  let end = 0;
  for (const { start, duration, text } of Object.values(clips)) {
    assert.ok(
      start >= end && duration > 0.4 && duration < 7 && text.endsWith("。"),
    );
    end = start + duration;
  }
  // Single-channel CBR MP3 at 56 kb/s. Allow for encoder padding / ID3.
  assert.ok(Math.abs((bytes.length * 8) / 56000 - end) < 1.5);
});

test("speech fallback owns only its own queue and stale end events cannot restart a stopped session", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls: { text: string; onend: () => void }[] = [];
  const synth = {
    getVoices: () => [],
    speak: (v: (typeof calls)[number]) => calls.push(v),
    cancel: () => {
      cancelled++;
    },
  };
  let cancelled = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const restore = () => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  };
  t.after(restore);
  const Utterance = class {
    text: string;
    constructor(text: string) {
      this.text = text;
    }
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance },
  });
  Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
    configurable: true,
    value: Utterance,
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "SpeechSynthesisUtterance");
  });
  const log: (SpeechState | undefined)[] = [];
  const lines = directions(planTarget(motion));
  const player = narrate(lines, "unused", (state) => log.push(state));
  assert.equal(log.at(-1)?.system, true);
  const late = calls[0].onend;
  player.pause();
  late();
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 1);
  player.repeat();
  assert.equal(calls[1].text, lines[0].text);
  calls[1].onend();
  t.mock.timers.tick(399);
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1);
  assert.equal(calls[2].text, lines[1].text);
  calls[2].onend();
  t.mock.timers.tick(1400);
  assert.equal(calls.length, 3);
  player.next();
  assert.equal(calls[3].text, lines[2].text);
  const stale = calls[3].onend;
  player.stop();
  stale();
  player.repeat();
  t.mock.timers.tick(20000);
  assert.equal(calls.length, 4);
  assert.equal(log.at(-1), undefined);
  assert.equal(cancelled, 2);
});

test("a high camera angle alone must not tell a level-faced person to look down", () => {
  const t = planTarget({ ...motion, stance: "正立", torso: 0, gaze: 0 });
  const { motion: unused, ...photo } = t;
  photo.body.hip = [0, -34, -35];
  photo.facing = [0.12, -0.63, 0.77];
  assert.ok(!directions(photo).some((c) => c.id === "down"));
  photo.body.hip = [0, -48, 0];
  assert.ok(directions(photo).some((c) => c.id === "down"));
});

test("a one-legged reference guides the upper body and distinguishes diagonal reach from touching the head", () => {
  const t = {
    body: {
      neck: [0, 0, 0],
      ls: [16, -8, 0],
      rs: [-16, 8, 0],
      le: [46, -5, -2],
      re: [-40, 25, -5],
      lw: [69, 2, 3],
      rw: [-57, 43, -2],
      head: [11, 16, 13],
      hip: [-26, -33, -25],
      lh: [-16, -33, -25],
      rh: [-36, -33, -25],
      lk: [-22, -85, -29],
      rk: [-59, 8, -24],
      la: [-41, -116, -48],
      ra: [-59, 39, -52],
    },
    tips: ["", "", ""],
    screen: { width: 720, height: 640, radius: 20, image: {}, cropped: [] },
    facing: [0.81, -0.13, 0.57],
  } satisfies import("../src/studio/poses/body.ts").Target;
  assert.deepEqual(
    directions(t).map((v) => v.id),
    ["intro", "steady", "front", "leanL", "outL", "tiltR", "faceL", "hold"],
  );
  assert.deepEqual(
    directions(t, true).map((v) => v.id),
    ["intro", "steady", "front", "leanR", "tiltL", "outR", "faceR", "hold"],
  );
});
