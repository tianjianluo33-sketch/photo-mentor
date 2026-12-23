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
test("a tap meters the selected part of the frozen still, without inferring a person", () => {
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
