import test from "node:test";
import assert from "node:assert/strict";
import { basis } from "../src/studio/framing/aim.ts";
import {
  apply,
  center,
  identity,
  features,
  matchScene,
  rotation,
  scaleOf,
  sceneAnchor,
  type Size,
} from "../src/studio/anchor/tracking.ts";
import {
  cameraCue,
  personCue,
  fitScreen,
  home,
  steadiness,
  foreground,
  type Landmark,
  type Screen,
} from "../src/studio/anchor/alignment.ts";
import { contour, outlineSize } from "../src/studio/anchor/contour.ts";

const size: Size = { w: 156, h: 208 },
  c = center(size);
const initial = basis(0, 90, 0, 0, false);
const right = basis(354, 90, 0, 0, false);

test("a right pan moves the scene left, tilt up moves it down and north wraps without jumping", () => {
  const moved = rotation(initial, right, size)!;
  assert.ok(apply(moved, c).x < c.x - 10);
  assert.equal(cameraCue(moved, size)?.arrow, "left");
  const raised = rotation(initial, basis(0, 96, 0, 0, false), size)!;
  assert.ok(apply(raised, c).y > c.y);
  assert.equal(cameraCue(raised, size)?.arrow, "down");
  assert.equal(rotation(initial, basis(180, 90, 0, 0, false), size), undefined);
  assert.equal(rotation(initial, basis(0, 90, 0, 90, false), size), undefined);
  const selfie = rotation(
    basis(0, 90, 0, 0, true),
    basis(354, 90, 0, 0, true),
    size,
  )!;
  assert.ok(apply(selfie, c).x < c.x);
  assert.equal(cameraCue(selfie, size)?.arrow, "left");
});

function texture(x: number, y: number) {
  const tile =
    Math.sin(x * 0.77 + Math.cos(y * 0.13) * 2) +
    Math.cos(y * 0.55 - Math.cos(x * 0.42) * 3) +
    0.63 * Math.sin(x * 0.3 + y * 0.44);
  return Math.max(0, Math.min(255, 125 + tile * 47));
}
function sample(dx = 0, dy = 0, zoom = 1, cover = false) {
  const data = new Uint8Array(size.w * size.h);
  for (let y = 0; y < size.h; y++)
    for (let x = 0; x < size.w; x++) {
      data[y * size.w + x] =
        cover && x > 40 && x < 115 && y > 32 && y < 165
          ? 40
          : texture(c.x + (x - dx - c.x) / zoom, c.y + (y - dy - c.y) / zoom);
    }
  return data;
}
const raw = sample(),
  fixed = features(
    raw,
    size,
    (p) => p.x > 37 && p.x < 118 && p.y > 29 && p.y < 169,
  );
test("the visual anchor uses background motion even when the person leaves, and returns without integrated drift", () => {
  const lock = sceneAnchor(size, fixed);
  for (const dx of [0, -4, -7, -12, -16, -20, -24, -21, -15, -11, -6, 0]) {
    lock.update(sample(dx, 3, 1, true), 10);
    const view = lock.view(10);
    assert.equal(view.tracking, "scene");
    const p = apply(view.motion!, c);
    assert.ok(Math.abs(p.x - c.x - dx) < 1.2);
    assert.ok(Math.abs(p.y - c.y - 3) < 1.2);
  }
});
test("scale is measured from the scene, independent of how large the actor is", () => {
  let m = identity;
  for (const zoom of [1, 1.02, 1.05, 1.085, 1.12, 1.15, 1.18]) {
    m = matchScene(sample(0, 0, zoom), size, fixed, m)!;
    assert.ok(m);
    assert.ok(Math.abs(scaleOf(m) - zoom) < 0.035);
  }
  assert.equal(cameraCue(m, size)?.text, "手机后退一点");
});
test("blank or covered scenery cannot silently replace a lock and the same frame can be reacquired", () => {
  const blank = new Uint8Array(raw.length);
  const lock = sceneAnchor(size, fixed);
  assert.equal(features(blank, size, () => false).length, 0);
  assert.equal(sceneAnchor(size, []).view(1).tracking, "waiting");
  lock.update(raw, 10);
  lock.update(blank, 550);
  assert.equal(lock.view(550).motion, undefined);
  assert.equal(lock.view(550).tracking, "lost");
  lock.update(raw, 600);
  assert.equal(lock.view(600).tracking, "scene");
  lock.maskPerson(() => true);
  assert.equal(lock.view(610).motion, undefined);
});
test("with only device motion, retain the original direction, hide behind lens, recover on return", () => {
  const lock = sceneAnchor(size, [], initial);
  const shifted = lock.view(300, right);
  assert.equal(shifted.tracking, "motion");
  assert.ok(apply(shifted.motion!, c).x < c.x);
  assert.equal(lock.view(350, basis(160, 90, 0, 0, false)).tracking, "lost");
  assert.equal(cameraCue(lock.view(400, initial).motion!, size), undefined);
});
const screen: Screen = {
  width: 501,
  height: 903,
  radius: 49,
  cropped: [],
  image: {
    head: [268, 324, 0],
    neck: [266, 425, 0],
    ls: [335, 425, 0],
    rs: [197, 425, 0],
    le: [354, 538, 0],
    re: [176, 538, 0],
    lw: [315, 559, 0],
    rw: [229, 559, 0],
  },
};
test("when features disappear, orientation continues from the measured scale without claiming a visual lock", () => {
  const lock = sceneAnchor(size, fixed, initial);
  for (let i = 0; i <= 6; i++)
    lock.update(sample(0, 0, 1 + 0.02 * i), 60 * i, initial);
  const last = lock.view(361, initial);
  assert.ok(last.tracking === "scene" && scaleOf(last.motion!) > 1.08);
  lock.update(new Uint8Array(raw.length), 780, initial);
  const fallback = lock.view(781, initial);
  assert.equal(fallback.tracking, "motion");
  assert.ok(
    Math.abs(scaleOf(last.motion!) - scaleOf(fallback.motion!)) < 0.001,
  );
  assert.ok(apply(lock.view(900, right).motion!, c).x < c.x);
  lock.update(sample(0, 0, 1.12), 960, initial);
  assert.equal(lock.view(961, initial).tracking, "scene");
});
const goal = fitScreen(screen, size, { ...home, zoom: 1.76 });
function actor(offset = 0) {
  const p: Landmark[] = [];
  for (const [name, i] of [
    ["head", 0],
    ["ls", 11],
    ["rs", 12],
    ["le", 13],
    ["re", 14],
    ["lw", 15],
    ["rw", 16],
  ] as const) {
    const pt = goal.joints[name]!;
    p[i] = { x: pt.x / size.w + offset, y: pt.y / size.h };
  }
  return p;
}
test("camera centering cannot approve an empty, occluded, displaced or ambiguous portrait", () => {
  const check = (people: Landmark[][]) =>
    personCue(people, goal, identity, size, false);
  assert.equal(check([actor()]).aligned, true);
  assert.equal(check([]).aligned, undefined);
  assert.equal(check([actor(), actor()]).aligned, undefined);
  const hidden = actor();
  hidden[15].visibility = 0.12;
  assert.equal(check([hidden]).aligned, undefined);
  assert.equal(check([actor(0.13)]).arrow, "left");
  assert.equal(check([actor(-0.13)]).arrow, "right");
  assert.equal(foreground([actor()], size)(goal.joints.neck!), true);
  assert.equal(goal.exclude(goal.joints.head!), true);
  const flip = fitScreen(screen, size, { ...home, zoom: 1.76, mirror: true });
  assert.equal(
    personCue([actor(0.22)], flip, identity, size, true).arrow,
    "left",
  );
  assert.ok(Math.abs(flip.joints.lw!.x + goal.joints.lw!.x - size.w) < 0.001);
});
test("green requires a steady half second with at least three independent pose readings and resets on movement", () => {
  const progress = steadiness();
  assert.equal(progress(0, true, 1), 0);
  assert.ok(progress(560, true, 1) < 1);
  assert.ok(progress(580, true, 2) < 1);
  assert.equal(progress(590, true, 3), 1);
  assert.equal(progress(620, false, 3), 0);
  assert.equal(progress(650, true, 4), 0);
});
test("reference masks use aligned rows even for 2:3 portraits and odd-width thumbnails", () => {
  assert.deepEqual(outlineSize(960, 1440), { width: 852, height: 1278 });
  for (const [w, h] of [
    [853, 1280],
    [854, 1280],
    [501, 903],
    [330, 495],
    [4032, 3024],
    [1080, 1920],
  ]) {
    const { width, height } = outlineSize(w, h);
    assert.equal(width % 4, 0);
    assert.ok(width <= 1280 && height <= 1280);
    assert.ok(Math.abs(width / height - w / h) < 0.003);
  }
});

test("a person's cropped mask yields an open contour without a spurious frame or tiny specks", () => {
  assert.equal(
    contour(100, 100, () => false),
    "",
  );
  assert.equal(
    contour(100, 100, () => true),
    "",
  );
  const path = contour(
    100,
    100,
    (x, y) => (x > 0.2 && x < 0.8 && y > 0.25) || (x < 0.01 && y < 0.01),
  );
  assert.ok(path.startsWith("M"));
  assert.ok(path.includes("L"));
  assert.ok(!path.includes("NaN") && !path.includes("Z"));
});
