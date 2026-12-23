import test from "node:test";
import assert from "node:assert/strict";
import {
  candidates,
  center,
  compareStudy,
  full,
  survey,
  type Study,
} from "../src/studio/framing/composition.ts";
import { basis, project, type CameraState } from "../src/studio/framing/aim.ts";
import {
  device,
  propose,
  backup,
  quantize,
  writeVerified,
  hasChanges,
} from "../src/studio/framing/controls.ts";
import {
  direction,
  followTap,
  isMoving,
  luminance,
  projectedCue,
  side,
  stabilize,
  stillMatches,
  type Reading,
} from "../src/studio/framing/live.ts";

function person(x: number, y: number) {
  const pts = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  const put = (i: number, dx: number, dy: number) =>
    (pts[i] = { x: x + dx, y: y + dy, visibility: 1 });
  put(0, 0, 0.02);
  put(2, -0.028, 0);
  put(5, 0.028, 0);
  put(7, -0.066, 0.01);
  put(8, 0.066, 0.01);
  put(11, 0.17, 0.14);
  put(12, -0.17, 0.14);
  put(15, 0.1, 0.32);
  put(16, -0.1, 0.32);
  return pts;
}
function frame(lum = 130, people = [person(0.5, 0.41)]) {
  const pixels = new Uint8ClampedArray(80 * 80 * 4).fill(lum);
  return survey(pixels, 80, 80, 0.65, people);
}

test("original and 36 candidate crops preserve aspect and remain within the snapshot", () => {
  assert.equal(candidates.length, 37);
  for (const { x, y, size } of candidates) {
    assert.ok(size > 0 && x >= 0 && y >= 0 && x + size <= 1 && y + size <= 1);
  }
  const blank = frame(130, [])();
  assert.deepEqual(blank.box, full);
  assert.equal(blank.ev, 0);
  assert.equal(blank.kind, "scene");
  assert.equal(frame(30, [])().ev, 0.6);
  assert.equal(frame(250, [])().ev, -0.6);
});
test("less headroom is suggested only for a meaningful improvement and preserves all faces and hands", () => {
  const first = frame()();
  assert.equal(first.kind, "person");
  assert.ok(first.box.size < 1 && first.box.y > 0);
  const second = frame(135, [person(0.5, 0.23)])();
  assert.equal(second.box.size, 1);
  assert.equal(compareStudy(first, second), "构图更接近目标");
  assert.equal(compareStudy(first, first), "变化不明显");
  const nearLeft = person(0.2, 0.33),
    nearRight = person(0.8, 0.36);
  nearLeft[15] = { x: 0.023, y: 0.86, visibility: 1 };
  nearRight[16] = { x: 0.98, y: 0.88, visibility: 1 };
  const group = frame(140, [nearLeft, nearRight])();
  assert.equal(group.people, 2);
  assert.deepEqual(group.box, full);
});
test("a tap meters the selected part of the preview, without inferring a person", () => {
  const pixels = new Uint8ClampedArray(80 * 80 * 4).fill(140);
  for (let y = 0; y < 80; y++) pixels.fill(45, y * 320, y * 320 + 110);
  const analyze = survey(pixels, 80, 80, 0.7, []);
  const left = analyze({ x: 0.2, y: 0.35 }),
    right = analyze({ x: 0.72, y: 0.35 });
  assert.equal(left.kind, "touch");
  assert.equal(left.ev, 0.6);
  assert.equal(right.ev, 0);
  assert.deepEqual(left.point, { x: 0.2, y: 0.35 });
  assert.equal(compareStudy(left, right), "已重新测量");
});
const pose = (a = 0, b = 90, rotation = 0, front = false): CameraState => ({
  axis: basis(a, b, 0, rotation, front),
  aspect: 0.6,
  zoom: 1,
  crop: full,
  front,
});
const goal: Study = {
  ...frame()(),
  box: { size: 0.8, x: 0.2, y: 0.1 },
  point: { x: 0.5, y: 0.45 },
};
const origin = pose();
test("orientation projection handles wrap, device pitch, front lens, aspect changes and offscreen targets", () => {
  const p = project(goal, origin, origin)!;
  assert.equal(p.turn, "right");
  const right = project(goal, origin, pose(356))!;
  assert.ok(right.mid.x < p.mid.x && right.centered);
  assert.ok(project(goal, origin, pose(0, 94))!.mid.y > 0.5);
  assert.ok(project(goal, origin, pose(0, 86))!.mid.y < 0.5);
  assert.equal(project(goal, origin, pose(180)), undefined);
  assert.equal(project(goal, origin, pose(0, 90, 90)), undefined);
  assert.equal(project(goal, origin, { ...origin, aspect: 1.6 }), undefined);
  const selfie = pose(0, 90, 0, true);
  assert.ok(project(goal, selfie, pose(356, 90, 0, true))!.mid.x < 0.6);
  const manual = project(goal, { ...origin, axis: undefined }, origin)!;
  assert.equal(manual.active, false);
  assert.deepEqual(manual.mid, center(goal.box));
});
test("software crop reprojects the target to full preview and remains stable on recheck", () => {
  const applied = { ...origin, crop: goal.box };
  const aim = project(goal, origin, applied)!;
  assert.ok(aim.aligned);
  assert.ok(Math.abs(aim.focus.x - 0.375) < 1e-6);
  assert.ok(project({ ...goal, box: full }, applied, applied)!.aligned);
});
const live = { ...goal, box: { size: 0.68, x: 0.16, y: 0.16 }, ev: 0.6 };
const centered = project(live, origin, origin)!;
function fakeTrack(ignore = false) {
  let values = {
    zoom: 1,
    exposureCompensation: 0.1,
    pointsOfInterest: [] as { x: number; y: number }[],
  };
  const requests: MediaTrackConstraints[] = [];
  const track = {
    getCapabilities: () => ({
      zoom: { min: 1, max: 1.4, step: 0.1 },
      exposureCompensation: { min: -0.5, max: 0.5, step: 0.1 },
    }),
    getSettings: () => ({ ...values }),
    getConstraints: () => ({
      width: { ideal: 1280 },
      advanced: [{ frameRate: 30 }],
    }),
    applyConstraints: async (c: MediaTrackConstraints) => {
      requests.push(c);
      if (!ignore) values = { ...values, ...c.advanced?.at(-1) };
    },
  } as unknown as MediaStreamTrack;
  return { track, requests };
}
test("Fix it plans without mutating, respects reported ranges and verifies changes and undo", async () => {
  const { track, requests } = fakeTrack();
  const d = device(track);
  const fix = propose(live, centered, d);
  assert.equal(requests.length, 0);
  assert.equal(fix.values.zoom, 1.4);
  assert.equal(fix.values.exposureCompensation, 0.5);
  assert.equal(fix.values.pointsOfInterest?.length, 1);
  assert.equal(fix.crop, undefined);
  assert.equal(quantize(1.7, { min: 1, max: 1.66, step: 0.25 }), 1.5);
  const prior = backup(track, fix.values);
  assert.ok(await writeVerified(track, prior.constraints, fix.values));
  assert.deepEqual(requests[0].width, { ideal: 1280 });
  assert.deepEqual(requests[0].advanced?.[0], { frameRate: 30 });
  assert.ok(await writeVerified(track, prior.constraints, prior.values));
  assert.deepEqual(device(track).now, d.now);
});
test("no silent success if advanced controls are ignored or rejected", async () => {
  const { track } = fakeTrack(true);
  assert.equal(await writeVerified(track, {}, { zoom: 1.3 }), false);
  track.applyConstraints = async () => {
    throw Error("unsupported");
  };
  assert.equal(await writeVerified(track, {}, { zoom: 1.3 }), false);
});
test("missing camera controls leave EV and metering manual and crop only with consent", () => {
  const noCamera = device({} as MediaStreamTrack);
  const fix = propose(live, centered, noCamera);
  assert.ok(fix.crop);
  assert.deepEqual(fix.values, {});
  const still = { ...live, box: full, ev: 0 };
  assert.equal(
    hasChanges(propose(still, project(still, origin, origin)!, noCamera)),
    false,
  );
  const movable = propose(
    goal,
    project(goal, origin, origin)!,
    device(fakeTrack().track),
  );
  assert.equal(movable.values.zoom, undefined);
  assert.ok(movable.crop);
});

test("every static target is the exact digital capture rectangle, including the tightest crop", () => {
  const track = device({} as MediaStreamTrack);
  for (const box of candidates.slice(1)) {
    const plan = { ...goal, box, point: center(box) };
    const aim = project(plan, origin, origin)!;
    const fix = propose(plan, aim, track);
    assert.ok(fix.crop);
    assert.ok(Math.abs(fix.crop.x - box.x) < 1e-6);
    assert.ok(Math.abs(fix.crop.y - box.y) < 1e-6);
    assert.ok(Math.abs(fix.crop.size - box.size) < 1e-6);
  }
});

function reading(at: number, changes: Partial<Study> = {}): Reading {
  return {
    at,
    source: origin,
    detector: "ready",
    study: { ...goal, box: full, ...changes },
  };
}
test("live cues follow fresh camera pixels without motion access and prioritize one action", () => {
  const noAxis = { ...origin, axis: undefined };
  const cue = (s: Study) => direction(s, project(s, noAxis, noAxis)!);
  assert.equal(cue(goal), "right");
  assert.equal(cue({ ...goal, box: { x: 0, y: 0.1, size: 0.8 } }), "left");
  assert.equal(cue({ ...goal, box: { x: 0.1, y: 0.2, size: 0.8 } }), "down");
  assert.equal(cue({ ...goal, box: { x: 0.1, y: 0, size: 0.8 } }), "up");
  assert.equal(cue(live), "closer");
  assert.equal(cue(frame(140, [person(0.5, 0.23)])()), "hold");
  assert.equal(cue(frame(65, [person(0.5, 0.23)])()), "brighten");
  assert.equal(cue(frame(220, [person(0.5, 0.23)])()), "darken");
  assert.equal(cue(frame(130, [])()), "select");
  assert.equal(cue(frame(130, [person(0.5, 0.05)])()), "head");
});

test("two matching frames change direction, an isolated dropout cannot mark a moving shot ready", () => {
  const update = stabilize();
  assert.equal(update(reading(0, goal), true), undefined);
  const held = update(reading(380, goal), false)!;
  assert.equal(held.reading.study.box, goal.box);
  const spike = update(reading(760), false)!;
  assert.equal(spike.reading, held.reading);
  assert.ok(spike.changing && !spike.steady);
  assert.equal(update(reading(1140, goal), false)?.changing, false);
  update(reading(1520), true);
  assert.equal(update(reading(1900), false)?.reading.study.box, full);
  assert.equal(update(reading(2280), false)?.steady, false);
  assert.equal(update(reading(2660), false)?.steady, true);
  assert.equal(update(reading(3040), true)?.steady, false);
  assert.equal(
    update(reading(3420, { point: { x: 0.02, y: 0.04 } }), false),
    undefined,
  );
  assert.equal(
    update(reading(3800, { point: { x: 0.02, y: 0.04 } }), false)?.steady,
    false,
  );
  assert.equal(update(reading(5600), false), undefined);
});

test("a phone tilt moves the guide without switching instructions on an unconfirmed axis", () => {
  const diagonal = { ...goal, box: { x: 0, y: 0.2, size: 0.8 } };
  const first = project(diagonal, origin, origin)!;
  const tilted = project(diagonal, origin, pose(0, 86))!;
  assert.equal(first.turn, "down");
  assert.equal(tilted.turn, "left");
  assert.equal(projectedCue("down", tilted), "down");
  assert.equal(
    projectedCue("down", project(diagonal, origin, pose(0, 82))!),
    "hold",
  );
});

test("confirmation expires on changed subject, stale preview, new lighting or different crop", () => {
  const original = reading(0, goal),
    aim = project(goal, origin, origin)!;
  const current = {
    cue: "right" as const,
    reading: reading(3100, goal),
    steady: false,
    changing: false,
  };
  assert.ok(stillMatches(original, aim, current, aim, 3200));
  assert.equal(stillMatches(original, aim, current, aim, 5000), false);
  assert.equal(
    stillMatches(original, aim, { ...current, changing: true }, aim, 3200),
    false,
  );
  assert.equal(stillMatches(original, aim, undefined, aim, 3200), false);
  assert.equal(stillMatches(original, aim, current, undefined, 3200), false);
  for (const change of [
    { ev: 0.3 },
    { people: 2 },
    { point: { x: 0.8, y: 0.1 } },
    { box: full },
  ]) {
    const fresh = reading(3100, { ...goal, ...change });
    assert.equal(
      stillMatches(
        original,
        aim,
        { ...current, reading: fresh },
        project(fresh.study, origin, origin),
        3200,
      ),
      false,
    );
  }
});

test("a small high-contrast still life is located, diffuse or featureless scenes are not guessed", () => {
  const pixels = new Uint8ClampedArray(side * side * 4).fill(174);
  const analyze = () => survey(pixels, side, side, 0.75, [])();
  assert.equal(analyze().lowDetail, true);
  for (let y = 25; y < 45; y++)
    pixels.fill(25, (y * side + 8) * 4, (y * side + 22) * 4);
  const detail = analyze();
  assert.equal(detail.kind, "detail");
  assert.ok(Math.abs(detail.point.x - 15 / side) < 0.02);
  assert.ok(
    detail.box.x <= 8 / side && detail.box.x + detail.box.size >= 22 / side,
  );
  pixels.fill(184);
  pixels.fill(38, 0, side * side * 2);
  assert.equal(analyze().kind, "scene");
});

test("tap tracking follows a translating feature, forgets a cut and never leaves the preview", () => {
  const patch = (x: number, y: number) => {
    const pixels = new Uint8ClampedArray(side * side * 4).fill(135);
    for (let j = y - 3; j <= y + 3; j++)
      pixels.fill(12, (j * side + x - 3) * 4, (j * side + x + 4) * 4);
    return luminance(pixels);
  };
  const a = patch(30, 40),
    b = patch(37, 36);
  const pin = { x: 30 / 79, y: 40 / 79 };
  const next = followTap(a, b, pin)!;
  assert.ok(
    Math.abs(next.x - 37 / 79) < 1e-6 && Math.abs(next.y - 36 / 79) < 1e-6,
  );
  assert.equal(isMoving(a, a), false);
  const changed = new Uint8Array(a.length).fill(254);
  assert.ok(isMoving(a, changed));
  assert.equal(followTap(a, changed, pin), undefined);
  assert.deepEqual(followTap(a, a, { x: 0.01, y: 0.99 }), { x: 0.01, y: 0.99 });
});

test("a rejected optional metering write does not turn an unchanged track into a failed undo", async () => {
  const { track } = fakeTrack();
  let writes = 0;
  track.applyConstraints = async () => {
    writes++;
    throw Error("unsupported");
  };
  const requested = { pointsOfInterest: [{ x: 0.4, y: 0.3 }] };
  const saved = backup(track, requested);
  assert.equal(await writeVerified(track, {}, requested), false);
  assert.ok(await writeVerified(track, saved.constraints, saved.values));
  assert.equal(writes, 1);
});
