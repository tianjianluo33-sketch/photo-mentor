import test from "node:test";
import assert from "node:assert/strict";
import {
  atStep,
  bones,
  length,
  referenceTarget,
  sub,
} from "../src/studio/poses/body.ts";
import {
  alignMotion,
  gestures,
  planTarget,
  validMotion,
  type Motion,
} from "../src/studio/poses/plan.ts";

function person() {
  const points = Array.from({ length: 33 }, () => ({
    x: 0,
    y: 0,
    z: 0,
    visibility: 0,
    presence: 1,
  }));
  const put = (id: number, x: number, y: number, z = 0) =>
    Object.assign(points[id], { x, y, z, visibility: 0.95 });
  put(0, 0.5, 0.19, -0.1);
  put(7, 0.54, 0.14);
  put(8, 0.46, 0.14);
  put(11, 0.64, 0.28);
  put(12, 0.36, 0.28);
  put(13, 0.73, 0.45);
  put(14, 0.27, 0.45);
  put(15, 0.57, 0.39, -0.14);
  put(16, 0.43, 0.39, -0.14);
  put(23, 0.58, 0.55);
  put(24, 0.42, 0.55);
  put(25, 0.58, 0.73);
  put(26, 0.42, 0.73);
  put(27, 0.56, 0.92);
  put(28, 0.44, 0.92);
  return points;
}
const photo = (...people: ReturnType<typeof person>[]) =>
  referenceTarget(
    { landmarks: people, worldLandmarks: structuredClone(people) },
    1000,
    800,
  );

test("the selected photograph fixes alignment in its own pixels, independent of the orbiting demo", () => {
  const p = person(),
    t = photo(p)!;
  assert.deepEqual(t.screen!.image.lw, [570, 312, 0]);
  assert.deepEqual(t.screen!.image.rs, [360, p[12].y * 800, 0]);
  assert.match(t.tips[2], /低头/);
  const initial = structuredClone(t.screen);
  for (const n of [0, 1, 1.6, 2.5, 3]) atStep(t, n);
  assert.deepEqual(t.screen, initial);
  p[15].x = 0.85;
  assert.equal(photo(p)!.screen!.image.lw![0], 850);
});

test("no skeleton for a non-portrait, a tiny bystander or an unreliable torso", () => {
  assert.equal(photo(), undefined);
  const p = person();
  assert.equal(
    photo(p.map((k) => ({ ...k, x: k.x * 0.02, y: k.y * 0.02 }))),
    undefined,
  );
  p[11].presence = 0.1;
  assert.equal(photo(p), undefined);
  p[11].presence = 1;
  p[12].z = NaN;
  assert.equal(photo(p), undefined);
  assert.equal(
    referenceTarget({ landmarks: [person()], worldLandmarks: [] }, 800, 600),
    undefined,
  );
});

test("one large subject wins without mixing in another person's limbs", () => {
  const p = person(),
    small = person().map((k) => ({ ...k, x: k.x * 0.4, y: k.y * 0.4 }));
  p[27].y = 1.1;
  p[26].visibility = 0.15;
  const t = photo(small, p)!;
  assert.deepEqual(t.screen!.image.ls, [640, p[11].y * 800, 0]);
  assert.ok(
    !t.screen!.image.la && !t.screen!.image.ra && !t.body.rk && !t.body.la,
  );
});

test("close-up keeps a visible wrist, clips only high confidence nearby elbows and omits missing legs", () => {
  const p = person();
  for (const id of [23, 24, 25, 26, 27, 28]) p[id].y = 1.4;
  p[13].y = 1.08;
  p[14].y = 1.65;
  const t = photo(p)!;
  assert.deepEqual(t.screen!.cropped, ["le"]);
  assert.ok(t.body.le && t.body.lw && t.screen!.image.rw);
  assert.ok(
    !t.body.re &&
      !t.body.rw &&
      !t.body.hip &&
      !t.body.la &&
      !t.screen!.image.chest,
  );
  p[15].visibility = 0.12;
  p[16].visibility = 0.16;
  assert.equal(photo(p), undefined);
});

const standing: Motion = {
  stance: "正立",
  torso: -20,
  gaze: 5,
  left: "自然下垂",
  right: "自然下垂",
};
test("accepted directions are feasible and a spoken cup pose cannot leave both hands hanging", () => {
  assert.equal(validMotion(standing), true);
  assert.equal(validMotion({ ...standing, gaze: 90 }), false);
  assert.equal(validMotion({ ...standing, torso: 1.2 }), false);
  assert.equal(validMotion({ ...standing, right: "unknown" } as Motion), false);
  const m = alignMotion(standing, "人站直，杯子放胸前，脸微微朝镜头。");
  assert.equal(m.left, "胸前");
  assert.equal(m.right, "胸前");
  assert.equal(alignMotion(standing, "右手捧花在胸前").left, "自然下垂");
  assert.equal(alignMotion(standing, "不要双手放在胸前。"), standing);
  assert.equal(planTarget(m).screen, undefined);
  assert.match(planTarget(m).tips[1], /胸前/);
});

test("fixed-length 3D limbs stay connected through every phase, including raised hands", () => {
  for (const left of gestures) {
    const target = planTarget({ ...standing, left, right: "下巴" });
    for (const instant of [0, 0.5, 1, 1.4, 1.75, 2, 2.7, 3]) {
      const { body } = atStep(target, instant);
      for (const [parent, child, cm] of bones) {
        if (!target.body[child]) continue;
        const span = length(sub(body[parent]!, body[child]!));
        assert.ok(Math.abs(span - cm) < 0.0001, child + " at " + instant);
      }
    }
  }
});
