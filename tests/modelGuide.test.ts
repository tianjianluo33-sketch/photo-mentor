import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createPortraitServer } from "../server/portrait.mjs";
import { atStep, type Target } from "../src/studio/poses/body.ts";
import {
  planTarget,
  manualTarget,
  type Motion,
} from "../src/studio/poses/plan.ts";
import {
  modelSteps,
  modelPose,
  comparePose,
  currentCue,
  isModelFrame,
  type ModelFrame,
} from "../src/studio/poses/modelGuide.ts";

const motion: Motion = {
  stance: "正立",
  torso: 35,
  left: "耳侧",
  right: "腰侧",
  gaze: 0,
};
const sample = (m: Partial<Motion> = {}) =>
  modelPose(planTarget({ ...motion, ...m }));
const frame: ModelFrame = { pose: sample(), step: 0, check: "guide" };

test("the actor, action text and arrows use the model's own sides, including after a camera flip", () => {
  const orig = planTarget(motion);
  const mirror = modelPose(orig, true);
  const [body, l, r, face, hold] = modelSteps(mirror);
  assert.equal(body.arrow, "right");
  assert.equal(l.text, "左手放在腰侧");
  assert.deepEqual(l.highlight, ["le", "lw"]);
  assert.equal(r.text, "右手靠近耳边");
  assert.deepEqual(r.highlight, ["re", "rw"]);
  assert.equal(face.text, "脸朝镜头");
  assert.equal(hold.phase, 3);
  assert.equal(mirror.body.rw![0], -frame.pose.body.lw![0]);
  assert.equal(mirror.body.rw![1], frame.pose.body.lw![1]);
  assert.equal(currentCue(frame).arrow, "left");
  assert.equal(
    modelSteps(modelPose(manualTarget(4), true))[1].text,
    "右脚向前半步",
  );
  assert.equal(modelSteps(modelPose(manualTarget(5)))[0].part, "坐姿");
});
test("the arm not yet demonstrated stays relaxed until its own step", () => {
  const target = planTarget(motion);
  const { body } = atStep(target, 2, { l: 2, r: 1 });
  assert.deepEqual(body.lw, atStep(target, 3).body.lw);
  assert.deepEqual(body.rw, atStep(target, 1).body.rw);
  assert.notDeepEqual(body.rw, atStep(target, 3).body.rw);
});
test("a photo owns its visible joints, no prompt or extra image data crosses to the viewer", () => {
  const target: Target = {
    ...planTarget(motion),
    label: "参考图动作",
    screen: {
      width: 400,
      height: 700,
      image: { head: [100, 50, 0] },
      radius: 10,
      cropped: [],
    },
  };
  target.motion = { ...motion, left: "向外伸", right: "握手机" };
  target.tips[0] = "PRIVATE";
  delete target.body.rw;
  delete target.facing;
  const pose = modelPose(target);
  assert.deepEqual(Object.keys(pose), ["body"]);
  assert.ok(isModelFrame({ ...frame, pose }));
  assert.doesNotMatch(
    JSON.stringify(pose),
    /PRIVATE|screen|image|width|tips|framing/,
  );
  const steps = modelSteps(pose);
  assert.equal(steps.find((c) => c.phase === 1)?.text, "左手靠近耳边");
  assert.equal(
    steps.some((c) => c.side === "r" || c.phase === 2),
    false,
  );
  assert.ok(
    modelSteps(modelPose(target, true)).some((c) => c.text === "右手靠近耳边"),
  );
});
test("post-shot review picks one visible correction, preserves its side and never invents a hidden hand", () => {
  const goal = sample();
  assert.equal(comparePose(goal, sample()), "close");
  const actual = sample({ left: "自然下垂", right: "耳侧" });
  assert.equal(comparePose(goal, actual), "raiseL");
  assert.equal(currentCue({ ...frame, check: "raiseL" }).arrow, "up");
  assert.deepEqual(currentCue({ ...frame, check: "lowerR" }).highlight, [
    "re",
    "rw",
  ]);
  delete actual.body.lw;
  assert.equal(comparePose(goal, actual), "lowerR");
  delete actual.body.rw;
  assert.equal(comparePose(goal, actual), "partial");
  delete actual.facing;
  assert.equal(comparePose(goal, actual), "unclear");
  assert.equal(comparePose(goal, sample({ gaze: 44 })), "faceR");
  assert.equal(comparePose(goal, sample({ torso: -45 })), "turnL");
});
test("model screen state rejects malformed coordinates, arbitrary strings, extra properties and bad steps", () => {
  for (const bad of [
    null,
    {},
    { ...frame, step: 100 },
    { ...frame, step: -1 },
    { ...frame, photo: "private" },
    { ...frame, check: "other" },
    { ...frame, pose: { ...frame.pose, screen: {} } },
    {
      ...frame,
      pose: { ...frame.pose, body: { ...frame.pose.body, rs: [1, 2, 999] } },
    },
    { ...frame, pose: { ...frame.pose, body: { neck: [0, 0, 0] } } },
    {
      ...frame,
      pose: { ...frame.pose, motion: { ...motion, raw: "private" } },
    },
  ]) {
    assert.equal(isModelFrame(bad as ModelFrame), false);
  }
});
test("model screen relay separates viewers and writers, expires sessions and works without cloud credentials", async (t) => {
  let clock = 1000;
  const origin = "http://localhost:5173";
  const server = createPortraitServer({ env: {}, now: () => clock });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url =
    "http://127.0.0.1:" + server.address().port + "/api/portrait/model-screen";
  function post(data: object, site = origin) {
    return fetch(url, {
      method: "POST",
      headers: { Origin: site, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  }
  const create = async () =>
    await (await post({ action: "create", frame })).json();
  const pair = await create();
  assert.ok(pair.id && pair.writer && pair.id !== pair.writer);
  const watch = { action: "watch", id: pair.id };
  const viewer = await post(watch);
  assert.equal(viewer.headers.get("Cache-Control"), "no-store");
  assert.equal(viewer.headers.get("Access-Control-Allow-Origin"), origin);
  assert.deepEqual(await viewer.json(), { frame, seq: 0, paused: false });
  const update = {
    action: "update",
    id: pair.id,
    seq: 3,
    frame: { ...frame, step: 2 },
  };
  assert.equal((await post(update)).status, 403);
  assert.equal((await post({ ...watch, action: "end" })).status, 403);
  assert.equal(
    (await post({ ...update, ...pair, frame: { ...frame, src: "photo" } }))
      .status,
    400,
  );
  assert.equal((await post(watch, "https://unrelated.invalid")).status, 403);
  assert.equal(
    (await post({ action: "create", frame, extra: "x".repeat(2100) })).status,
    413,
  );
  assert.deepEqual(await (await post({ ...update, ...pair })).json(), {
    connected: true,
  });
  await post({ ...update, ...pair, seq: 2, frame });
  assert.equal((await (await post(watch)).json()).frame.step, 2);
  clock += 17000;
  assert.equal((await (await post(watch)).json()).paused, true);
  assert.equal((await post({ action: "end", ...pair })).status, 200);
  assert.equal((await post(watch)).status, 410);
  const idle = await create();
  clock += 76000;
  assert.equal((await post({ action: "watch", id: idle.id })).status, 410);
  const timed = await create();
  for (let i = 1; i < 20; i++) {
    clock += 60000;
    assert.equal((await post({ ...update, ...timed, seq: i })).status, 200);
  }
  clock += 60000;
  assert.equal((await post({ action: "watch", id: timed.id })).status, 410);
});
