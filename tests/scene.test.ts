import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createPortraitServer } from "../server/portrait.mjs";
import {
  analyzeScene,
  editPhoto,
  IncompleteSceneError,
  ServiceError,
} from "../server/provider.mjs";
import {
  isSceneAnalysis,
  isSceneContext,
  sceneContext,
  type SceneAnalysis,
} from "../src/studio/scene.ts";
import { defaults } from "../src/studio/vision.ts";
import { searchPhotos } from "../src/studio/search.ts";

const sample: SceneAnalysis = {
  observation: "键盘右边有杯子，背后有电线。",
  light: "左侧屏幕更亮。",
  subject: "静物",
  ideas: ["俯拍桌面", "侧看杯沿", "键盘引导线"].map((title, i) => ({
    title,
    why: "避开电线。",
    look: "film",
    camera: ["从正上方拍。", "放到杯口高度。", "从桌角斜着拍。"][i],
    pose: "把杯子移到右边。",
    stop: "桌沿保持水平。",
    settings: "点杯沿对焦。",
    query: ["keyboard desk", "coffee mug", "keyboard closeup"][i],
  })),
};
const photo =
  "data:image/jpeg;base64," +
  Buffer.concat([
    Buffer.from([255, 216, 255, 224]),
    Buffer.alloc(40),
    Buffer.from([255, 217]),
  ]).toString("base64");
const context = sceneContext(
  { ...defaults, likes: ["film"], history: ["sun", "film"] },
  "environment",
  "自动",
  1600,
  900,
);

test("creative requests use the actual lens and minimal taste summary, never a default subject or raw history", () => {
  assert.deepEqual(context, {
    source: "environment",
    group: defaults.group,
    tastes: ["film", "sun"],
    focus: "自动",
    orientation: "horizontal",
  });
  assert.ok(isSceneContext(context));
  assert.ok(!isSceneContext({ ...context, source: "live" }));
  assert.ok(!isSceneContext({ ...context, tastes: ["raw history"] }));
  assert.deepEqual(
    sceneContext(
      { ...defaults, remember: false, history: ["film"] },
      "album",
      "风景",
      900,
      1600,
    ).tastes,
    [],
  );
});

test("a scene requires three real alternatives and short search terms", () => {
  assert.ok(isSceneAnalysis(sample));
  assert.ok(!isSceneAnalysis({ ...sample, ideas: sample.ideas.slice(0, 2) }));
  for (const patch of [
    { title: sample.ideas[0].title },
    { camera: sample.ideas[0].camera },
    { query: "https://example.com/a" },
    { query: "phone 555" },
    { pose: "" },
  ]) {
    const bad = structuredClone(sample);
    Object.assign(bad.ideas[1], patch);
    assert.ok(!isSceneAnalysis(bad));
  }
});

test("vision receives the actual JPEG, front-camera constraint and schema. Refusals and incomplete results stop the flow", async (t) => {
  let result: unknown = { usable: true, ...sample };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const body = JSON.parse(init.body);
    assert.equal(body.store, false);
    assert.equal(body.input[0].content[1].image_url, photo);
    assert.match(body.input[0].content[0].text, /前置自拍/);
    assert.match(body.instructions, /一只手拿手机/);
    assert.equal(body.text.format.strict, true);
    assert.equal(body.text.format.schema.properties.ideas.minItems, 3);
    return Response.json({
      output: [
        { content: [{ type: "output_text", text: JSON.stringify(result) }] },
      ],
    });
  });
  const run = () =>
    analyzeScene({
      key: "fixture",
      visionModel: "fixture",
      photo,
      context: { ...context, source: "user" },
    });
  assert.deepEqual(await run(), sample);
  const hand = {
    shoulders: "左肩稍靠前",
    gaze: "看镜头",
    expression: "轻轻微笑",
    freeHand: "另一只手轻托下巴",
  };
  const portrait = (freeHand: string) => ({
    usable: true,
    ...sample,
    subject: "人像",
    ideas: sample.ideas.map((i) => ({
      ...i,
      pose: "双手捧杯",
      selfiePose: { ...hand, freeHand },
    })),
  });
  result = portrait(hand.freeHand);
  const selfie = await run();
  assert.equal(
    selfie.ideas[0].pose,
    "左肩稍靠前，看镜头，轻轻微笑，另一只手轻托下巴。",
  );
  assert.ok(!("selfiePose" in selfie.ideas[0]));
  result = portrait("双手捧杯");
  await assert.rejects(run(), { status: 502 });
  result = { usable: false, observation: "请重拍" };
  await assert.rejects(run(), { status: 422, message: "请重拍" });
  result = { usable: true, ...sample, ideas: [] };
  await assert.rejects(run(), { status: 502 });
});

test("album plans keep the shooting cue without echoed field instructions", async (t) => {
  const cue = "让前景山脊落在下缘，保留上方天空。";
  const prefix = "风景请写前景、线条和空间：";
  const result = { ...structuredClone(sample), usable: true, subject: "风景" };
  result.ideas[0].pose = prefix + cue;
  result.ideas[1].pose = "风景中保留右侧山脊。";
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      output: [
        { content: [{ type: "output_text", text: JSON.stringify(result) }] },
      ],
    }),
  );
  const run = () =>
    analyzeScene({
      key: "fixture",
      visionModel: "fixture",
      photo,
      context: { ...context, source: "album" },
    });
  const { ideas } = await run();
  assert.equal(ideas[0].pose, cue);
  assert.equal(ideas[1].pose, result.ideas[1].pose);
  result.ideas[0].pose = prefix;
  await assert.rejects(run(), { status: 502 });
});

test("scene analysis alone spends one slot. Each optional image is bound to a different server-side plan and expires", async (t) => {
  let now = 0;
  const edits: number[] = [];
  const server = createPortraitServer({
    env: { OPENAI_API_KEY: "test", PORTRAIT_DAILY_CALLS: "4" },
    now: () => now,
    sceneProvider: async (data) => {
      assert.deepEqual(data.context, context);
      assert.equal(data.photo, photo);
      return sample;
    },
    imageProvider: async (data) => {
      assert.equal(data.orientation, "horizontal");
      assert.equal(data.photo, photo);
      assert.equal(data.plan.light, sample.light);
      edits.push(sample.ideas.findIndex((i) => i.camera === data.plan.camera));
      if (edits.length === 1) throw new ServiceError(502, "请重试");
      return photo;
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const post = (path: string, payload: unknown) =>
    fetch(
      "http://127.0.0.1:" + server.address().port + "/api/portrait/" + path,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
  assert.equal((await post("scene", { photo: "bad", context })).status, 400);
  assert.equal(
    (await post("scene", { photo, context: { ...context, focus: "invalid" } }))
      .status,
    400,
  );
  const { ticket, analysis } = await (
    await post("scene", { photo, context })
  ).json();
  assert.deepEqual(analysis, sample);
  assert.deepEqual(edits, []);
  assert.equal((await post("reference", { ticket })).status, 400);
  assert.equal((await post("reference", { ticket, idea: 3 })).status, 400);
  const generate = (idea: number) =>
    post("reference", { ticket, idea, plan: { camera: "ignored" } });
  assert.equal((await generate(2)).status, 502);
  assert.equal((await generate(2)).status, 200);
  assert.equal((await generate(2)).status, 410);
  assert.equal((await generate(0)).status, 200);
  assert.deepEqual(edits, [2, 2, 0]);
  assert.equal((await post("scene", { photo, context })).status, 429);
  now = 601000;
  assert.equal((await generate(1)).status, 410);
});

test("landscape and object reference generation keeps the photo orientation and selected plan", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/images/edits");
    assert.equal(init.body.get("size"), "1536x1024");
    assert.equal(init.body.get("image").type, "image/jpeg");
    assert.match(init.body.get("prompt"), /Do not introduce people/);
    assert.ok(init.body.get("prompt").includes(sample.ideas[2].camera));
    return Response.json({ data: [{ b64_json: photo.split(",")[1] }] });
  });
  assert.equal(
    await editPhoto({
      key: "fixture",
      imageModel: "fixture",
      photo,
      orientation: "horizontal",
      plan: sample.ideas[2],
    }),
    photo,
  );
});

test("keyword lookup only sends search terms and excludes unsafe, unrelated and duplicate works", async (t) => {
  const item = {
    id: "a1b2c3d4-a123-4abc-99aa-111122223333",
    title: "woman window",
    creator: "A",
    license: "cc0",
    mature: false,
    foreign_landing_url: "https://example.org/work",
  };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url.searchParams.get("q"), "woman window");
    assert.equal(init.body, undefined);
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.credentials, "omit");
    const bad = [
      { mature: true },
      { title: "woman window painting" },
      { title: "old street" },
      { foreign_landing_url: "javascript:bad" },
    ];
    return Response.json({
      results: [
        ...bad.map((patch, i) => ({
          ...item,
          creator: String(i),
          id: item.id.replace(/^a/, String(i)),
          ...patch,
        })),
        item,
        item,
      ],
    });
  });
  const matches = await searchPhotos(
    "woman by window",
    new AbortController().signal,
    "人像",
  );
  assert.deepEqual(
    matches.map((i) => i.author),
    ["A"],
  );
  assert.equal(
    matches[0].src,
    "https://api.openverse.org/v1/images/" + item.id + "/thumb/",
  );
});

test("a busy gallery falls back to attributed photos. Aborts never start another lookup", async (t) => {
  const hosts: string[] = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    hosts.push(url.host);
    if (hosts.length === 1) return new Response("", { status: 429 });
    const info = {
      mime: "image/jpeg",
      url: "https://upload.wikimedia.org/subject.jpg",
      descriptionurl: "https://commons.wikimedia.org/wiki/File:subject.jpg",
      extmetadata: { Artist: { value: "<b>Photographer</b>" } },
    };
    return Response.json({
      query: {
        pages: [
          { title: "File:Window_portrait.jpg", imageinfo: [info] },
          { title: "File:Street.jpg", imageinfo: [info] },
          {
            title: "File:Window_in_church.jpg",
            imageinfo: [
              {
                ...info,
                extmetadata: {
                  Categories: { value: "Portraits in stained glass" },
                },
              },
            ],
          },
          { title: "File:Window_Portrait_Gallery.jpg", imageinfo: [info] },
        ],
      },
    });
  });
  const signal = new AbortController();
  const results = await searchPhotos("portrait window", signal.signal, "人像");
  assert.equal(results.length, 1);
  assert.equal(results[0].author, "Photographer");
  signal.abort();
  await assert.rejects(searchPhotos("other", signal.signal));
  assert.deepEqual(hosts, ["api.openverse.org", "commons.wikimedia.org"]);
});

test("automatic side-profile searches keep the human subject, even on fallback", async (t) => {
  const urls: URL[] = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(url);
    if (url.host === "api.openverse.org") return Response.json({ results: [] });
    const info = {
      mime: "image/jpeg",
      url: "https://upload.wikimedia.org/p.jpg",
      descriptionurl: "https://commons.wikimedia.org/wiki/File:p.jpg",
    };
    return Response.json({
      query: {
        pages: [
          { title: "File:Window_profile_glazing.jpg", imageinfo: [info] },
          { title: "File:Woman_by_window.jpg", imageinfo: [info] },
        ],
      },
    });
  });
  const matches = await searchPhotos(
    "window profile",
    new AbortController().signal,
    "人像",
  );
  assert.equal(urls[0].searchParams.get("q"), "portrait window");
  assert.deepEqual(
    matches.map((r) => r.name),
    ["Woman by window"],
  );
});

test("a square still stays square in the model request", async (t) => {
  const { orientation } = sceneContext(defaults, "album", "自动", 724, 724);
  assert.equal(orientation, "square");
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    assert.equal(init.body.get("size"), "1024x1024");
    return Response.json({ data: [{ b64_json: photo.split(",")[1] }] });
  });
  await editPhoto({
    key: "fixture",
    imageModel: "fixture",
    photo,
    orientation,
    plan: sample.ideas[0],
  });
});

test("only an incomplete analysis can retry, once, within the same deadline and daily budget", async (t) => {
  const calls: boolean[] = [];
  let first: AbortSignal | undefined;
  const server = createPortraitServer({
    env: { OPENAI_API_KEY: "fixture", PORTRAIT_DAILY_CALLS: "6" },
    sceneProvider: async ({ retry = false, signal }) => {
      calls.push(retry);
      if (!retry) first = signal;
      else assert.equal(signal, first);
      if (calls.length === 2) return sample;
      if (calls.length === 3) throw new ServiceError(422, "看不清主体");
      throw new IncompleteSceneError();
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const request = () =>
    fetch("http://127.0.0.1:" + server.address().port + "/api/portrait/scene", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photo, context }),
    });
  assert.equal((await request()).status, 200);
  assert.equal((await request()).status, 422);
  assert.equal((await request()).status, 502);
  assert.equal((await request()).status, 429);
  assert.deepEqual(calls, [false, true, false, false, true, false]);
});
