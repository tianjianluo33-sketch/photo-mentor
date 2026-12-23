import { jpeg, requestHeaders } from "./studioFixtures.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createPortraitServer } from "../server/portrait.mjs";
import {
  analyzeScene,
  estimatePose,
  editPhoto,
  matchPhotos,
  IncompleteSceneError,
  ServiceError,
} from "../server/provider.mjs";
import {
  isSceneAnalysis,
  isMatchList,
  maxCandidates,
  appearance,
  appearanceDistance,
  toneDifference,
  isSceneContext,
  sceneContext,
  type SceneAnalysis,
} from "../src/studio/scene.ts";
import { defaults } from "../src/studio/vision.ts";
import { readSceneStream } from "../src/studio/sceneStream.ts";
import {
  searchPhotos,
  sceneQueries,
  categoryNames,
  mixCandidates,
  sceneCandidates,
} from "../src/studio/search.ts";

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
const photo = await jpeg();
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

test("the on-device comparison distinguishes framing, color and light placement", () => {
  const pixels = new Uint8ClampedArray([220, 180, 120, 255, 40, 20, 0, 255]);
  const original = appearance(pixels, 0.65);
  const wide = appearance(pixels, 1.5);
  const mono = appearance(
    new Uint8ClampedArray([175, 175, 175, 255, 20, 20, 20, 255]),
    0.65,
  );
  const reversed = appearance(
    new Uint8ClampedArray([40, 20, 0, 255, 220, 180, 120, 255]),
    0.65,
  );
  assert.equal(toneDifference(original, wide), 0);
  assert.equal(appearanceDistance(original, original), 0);
  assert.equal(mono.color, 0);
  for (const other of [wide, mono, reversed])
    assert.ok(appearanceDistance(original, other) > 0);
});

test("automatic discovery anchors to the original and limits outbound search terms", () => {
  const discovery = {
    landmark: "Mount Fuji",
    terms: ["snow volcano", "peak sunrise"],
    categories: ["Mountains at sunrise", "Volcanoes"],
  };
  const scene: SceneAnalysis = { ...sample, subject: "风景", discovery };
  assert.ok(isSceneAnalysis(scene));
  assert.deepEqual(sceneQueries(scene), ["Mount Fuji sunrise", "Mount Fuji"]);
  assert.equal(categoryNames(scene)[0], "Mount Fuji");
  for (const change of [
    { landmark: "https://example.com" },
    { terms: ["coffee", "street 110"] },
    { terms: ["foo"] },
    { categories: ["data:image/jpeg"] },
    { categories: ["A|B"] },
  ])
    assert.ok(
      !isSceneAnalysis({ ...scene, discovery: { ...discovery, ...change } }),
    );
  const portrait: SceneAnalysis = {
    ...scene,
    subject: "人像",
    discovery: { ...discovery, terms: ["window light", "coffee cup"] },
  };
  assert.deepEqual(sceneQueries(portrait), [
    "portrait window light",
    "portrait coffee cup",
  ]);
  assert.ok(!categoryNames(portrait).includes("Mount Fuji"));
  const changedIdea = {
    ...portrait,
    ideas: portrait.ideas.map((i) => ({ ...i, query: "beach portrait" })),
  };
  assert.deepEqual(categoryNames(changedIdea), categoryNames(portrait));
  assert.ok(!categoryNames(changedIdea).includes("People on beaches"));
});

test("portrait searches prioritize actual category clues over vintage titles and skip synthetic images", async (t) => {
  const scene: SceneAnalysis = {
    ...sample,
    subject: "人像",
    discovery: {
      terms: ["window portrait", "woman holding cup"],
      categories: ["Women at windows"],
    },
  };
  const page = (name: string, labels: string) => ({
    title: "File:" + name + ".jpg",
    imageinfo: [
      {
        mime: "image/jpeg",
        thumburl: "https://upload.wikimedia.org/330px-" + name + ".jpg",
        descriptionurl: "https://commons.wikimedia.org/wiki/File:" + name,
        extmetadata: { Categories: { value: labels } },
      },
    ],
  });
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.searchParams.get("prop") === "categoryinfo")
      return Response.json({
        query: {
          pages: [
            { title: "Category:Women at windows", categoryinfo: { files: 4 } },
          ],
        },
      });
    if (url.searchParams.get("generator") !== "categorymembers")
      return new Response("", { status: 503 });
    return Response.json({
      query: {
        pages: [
          page("Window_portrait_1930", "Women at windows|Archives"),
          page("DALL-E_1", "Women at windows"),
          page("DSC1", "Women at windows"),
          page("DSC2", "Women at windows|Women holding cups|Portraits"),
        ],
      },
    });
  });
  const photos = await sceneCandidates(scene, new AbortController().signal);
  assert.deepEqual(
    photos.map((p) => p.name),
    ["DSC2", "DSC1", "Window portrait 1930"],
  );
});

test("manual and automatic searches stay separate. Categories can return photos during a keyword outage", async (t) => {
  const scene: SceneAnalysis = {
    ...sample,
    discovery: {
      terms: ["coffee mug", "mug desk"],
      categories: ["Coffee cups"],
    },
  };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.credentials, "omit");
    assert.equal(init.body, undefined);
    assert.doesNotMatch(decodeURIComponent(url.href), /data:|base64|杯子|键盘/);
    if (url.searchParams.get("prop") === "categoryinfo")
      return Response.json({
        query: {
          pages: [
            { title: "Category:Coffee cups", categoryinfo: { files: 21 } },
          ],
        },
      });
    if (url.searchParams.get("generator") !== "categorymembers")
      return new Response("", { status: 503 });
    const page = {
      title: "File:DSC0001.jpg",
      imageinfo: [
        {
          mime: "image/jpeg",
          thumburl: "https://thumb.wikimedia.org/data/330px-cup.jpg",
          descriptionurl: "https://commons.wikimedia.org/wiki/File:cup.jpg",
          extmetadata: {
            Artist: { value: "Someone" },
            LicenseShortName: { value: "CC BY" },
          },
        },
      ],
    };
    return Response.json({
      query: { pages: [page, page, { ...page, title: "File:Explicit.jpg" }] },
    });
  });
  const result = await sceneCandidates(scene, new AbortController().signal);
  assert.equal(result.length, 1);
  assert.equal(result[0].licence, "CC BY");
  assert.match(result[0].thumbnail!, /330px-/);
  assert.match(result[0].src, /960px-/);
  const other = {
    ...result[0],
    src: "https://example.org/r",
    href: "https://example.org/2",
  };
  assert.deepEqual(mixCandidates([result, [other, ...result]]), [
    result[0],
    other,
  ]);
});

test("a fast gallery can start thumbnail work before the other sources settle", async (t) => {
  let release!: () => void;
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  const hosts = new Set<string>();
  t.mock.method(globalThis, "fetch", async (url) => {
    hosts.add(url.host);
    if (url.host !== "api.openverse.org") {
      await slow;
      return Response.json({ query: { pages: [] } });
    }
    return Response.json({
      results: [
        {
          title: "Keyboard desk",
          id: "aaaaaaaa-0000-0000-0000-000000000000",
          mature: false,
          creator: "A",
          license: "cc0",
          foreign_landing_url: "https://example.org/photo",
        },
      ],
    });
  });
  const previews: string[] = [];
  const pending = sceneCandidates(
    sample,
    new AbortController().signal,
    (batch) => previews.push(...batch.map((item) => item.name)),
  );
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual([...hosts].sort(), [
      "api.openverse.org",
      "commons.wikimedia.org",
    ]);
    assert.deepEqual(previews, ["Keyboard desk"]);
  } finally {
    release();
  }
  assert.equal((await pending).length, 1);
});

const earlyPreview = {
  subject: sample.subject,
  cameras: sample.ideas.map((i) => i.camera),
  discovery: {
    landmark: "",
    terms: ["keyboard desk", "coffee mug"],
    categories: ["Coffee cups", "Keyboards"],
  },
};

test(
  "a single progressive request gives three complete cues before the final ticket",
  { timeout: 5000 },
  async (t) => {
    const post = globalThis.fetch;
    const server = createPortraitServer({
      env: { OPENAI_API_KEY: "fixture", PORTRAIT_DAILY_CALLS: "1" },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.close();
      server.closeAllConnections();
    });
    const target =
      "http://127.0.0.1:" + server.address().port + "/api/portrait/scene";
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    const writeEvent = async (event: unknown) => {
      const bytes = Buffer.from("data: " + JSON.stringify(event) + "\r\n\r\n");
      for (let i = 0; i < bytes.length; i += 19)
        await writer.write(bytes.subarray(i, i + 19));
    };
    t.mock.method(globalThis, "fetch", async (_url, init) => {
      assert.equal(JSON.parse(init.body).stream, true);
      return new Response(stream.readable, {
        headers: { "Content-Type": "text/event-stream" },
      });
    });
    const pending = post(target, {
      method: "POST",
      headers: requestHeaders(),
      body: JSON.stringify({ context, photo, progressive: true }),
    });
    const model = {
      usable: true,
      ...earlyPreview,
      observation: sample.observation,
      light: sample.light,
      ideas: sample.ideas.map(({ title, why, camera, ...rest }) => rest),
    };
    const text = JSON.stringify(model);
    for (const delta of [text.slice(0, 36), text.slice(36)]) {
      await writeEvent({ type: "response.output_text.delta", delta });
    }
    const response = await pending;
    assert.match(response.headers.get("content-type")!, /ndjson/);
    let received!: () => void;
    const previewed = new Promise<void>((resolve) => {
      received = resolve;
    });
    const result = readSceneStream(response, (preview) => {
      assert.deepEqual(preview, earlyPreview);
      received();
    });
    await previewed;
    await writeEvent({
      type: "response.completed",
      response: { output: [{ content: [{ type: "output_text", text }] }] },
    });
    const completed = await result;
    assert.equal(completed.status, 200);
    assert.ok(isSceneAnalysis(completed.analysis));
    assert.equal(typeof completed.ticket, "string");
    assert.deepEqual(
      completed.analysis.ideas.map((i) => i.camera),
      earlyPreview.cameras,
    );
    assert.equal(
      (
        await post(target, {
          method: "POST",
          headers: requestHeaders(),
          body: JSON.stringify({ context, photo }),
        })
      ).status,
      429,
    );
  },
);

test("a broken stream or invalid keywords cannot promote a preview to a completed result", async () => {
  const malformed = {
    ...earlyPreview,
    discovery: {
      ...earlyPreview.discovery,
      terms: ["https://example.com", "cup"],
    },
  };
  const events = [{ preview: malformed }, { preview: earlyPreview }]
    .map((e) => JSON.stringify(e) + "\n")
    .join("");
  const seen: unknown[] = [];
  await assert.rejects(
    readSceneStream(new Response(events), (preview) => seen.push(preview)),
    TypeError,
  );
  assert.deepEqual(seen, [earlyPreview]);
  const failure = { status: 503, error: "服务中断" };
  const failed = await readSceneStream(
    new Response(events + JSON.stringify(failure) + "\n"),
    () => {},
  );
  assert.deepEqual(failed, failure);
});

test("default analysis requests short cues, with deeper reasoning reserved for details or a retry", async (t) => {
  const efforts: string[] = [];
  const compact = sample.ideas.map(({ title, why, camera, ...cue }) => cue);
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const body = JSON.parse(init.body);
    const fields = body.text.format.schema.properties.ideas.items.properties;
    assert.ok(!("title" in fields || "why" in fields || "camera" in fields));
    efforts.push(body.reasoning.effort);
    const text = JSON.stringify({
      usable: true,
      ...sample,
      ...earlyPreview,
      ideas: compact,
    });
    return Response.json({
      output: [{ content: [{ type: "output_text", text }] }],
    });
  });
  for (const options of [{}, { detailed: true }, { retry: true }]) {
    const result = await analyzeScene({
      key: "fixture",
      visionModel: "fixture",
      context,
      photo,
      ...options,
    });
    assert.ok(isSceneAnalysis(result));
    assert.deepEqual(
      result.ideas.map((i) => i.title),
      ["拍法 01", "拍法 02", "拍法 03"],
    );
    assert.deepEqual(
      result.ideas.map((i) => i.camera),
      sample.ideas.map((i) => i.camera),
    );
  }
  assert.deepEqual(efforts, ["low", "high", "high"]);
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

test("visual comparison sends numbered images, discards weak or invented matches, and accepts no winners", async (t) => {
  const images = Array.from({ length: 6 }, (_, i) => photo + "candidate" + i);
  const good = {
    number: 2,
    subject: 3,
    setting: 2,
    framing: 2,
    light: 2,
    idea: 3,
    tip: " 窗口在左边，靠窗侧身。 ",
  };
  let matches = [
    good,
    good,
    { ...good, number: 1, subject: 2 },
    { ...good, number: 3, setting: 0 },
    { ...good, number: 4, framing: 0 },
    { ...good, number: 5, light: 0, setting: 1 },
    { ...good, number: 6, idea: 0 },
    { ...good, number: 7 },
  ];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const body = JSON.parse(init.body);
    assert.equal(body.store, false);
    const input = body.input[0].content;
    assert.deepEqual(
      input.filter((i) => i.type === "input_image").map((i) => i.image_url),
      [photo, ...images],
    );
    assert.equal(input[2].text, "候选 1");
    assert.equal(input[12].text, "候选 6");
    return Response.json({
      output: [
        {
          content: [{ type: "output_text", text: JSON.stringify({ matches }) }],
        },
      ],
    });
  });
  const run = () =>
    matchPhotos({
      key: "test",
      visionModel: "fixture",
      photo,
      analysis: sample,
      candidates: images,
    });
  const actual = await run();
  assert.deepEqual(actual, [
    { number: 2, score: 9, idea: 2, tip: good.tip.trim() },
  ]);
  assert.equal(isMatchList(actual, 6), true);
  assert.equal(isMatchList([...actual, ...actual], 6), false);
  assert.equal(isMatchList(actual, 1), false);
  matches = [];
  assert.deepEqual(await run(), []);
});

test("portrait matches require a shared setting or concrete action, compatible surroundings and framing", async (t) => {
  const good = {
    subject: 3,
    focusAligned: true,
    environment: "same",
    anchor: "action",
    framing: 1,
    light: 1,
    idea: 1,
    tip: "都在室内端杯，靠窗把杯子放到胸前。",
  };
  const matches = [
    good,
    { ...good, environment: "different", framing: 2, light: 2 },
    { ...good, anchor: "none", framing: 2, light: 2 },
    { ...good, anchor: "place", framing: 2 },
    { ...good, environment: "unclear" },
    { ...good, subject: 2, light: 2 },
    { ...good, anchor: "both", framing: 0, light: 2 },
    { ...good, focusAligned: false, framing: 2, light: 2 },
  ].map((m, i) => ({ ...m, number: i + 1 }));
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const fields = JSON.parse(init.body).text.format.schema.properties.matches
      .items.required;
    assert.ok(fields.includes("anchor") && fields.includes("environment"));
    assert.ok(!fields.includes("setting"));
    return Response.json({
      output: [
        {
          content: [{ type: "output_text", text: JSON.stringify({ matches }) }],
        },
      ],
    });
  });
  const actual = await matchPhotos({
    key: "fixture",
    visionModel: "test",
    photo,
    analysis: { ...sample, subject: "人像" },
    candidates: matches.map((m) => photo + m.number),
  });
  assert.deepEqual(
    actual.map((m) => [m.number, m.score]),
    [
      [1, 7],
      [4, 8],
    ],
  );
});

test("the matching endpoint binds to the original, validates thumbnails, shares quota and keeps generation independent", async (t) => {
  let now = 0,
    calls = 0;
  const thumb = await jpeg("#123456");
  const expected = [{ number: 1, score: 8, idea: 0, tip: "保留左侧的杯子。" }];
  const server = createPortraitServer({
    env: {
      OPENAI_API_KEY: "fixture",
      PORTRAIT_DAILY_CALLS: "3",
      OPENAI_MATCH_MODEL: "test-model",
    },
    sceneProvider: async () => sample,
    matchProvider: async (data) => {
      calls++;
      assert.equal(data.photo, photo);
      assert.equal(data.visionModel, "test-model");
      assert.equal(data.analysis, sample);
      assert.deepEqual(data.candidates, [thumb]);
      return expected;
    },
    imageProvider: async () => photo,
    now: () => now,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const post = (name, body) =>
    fetch(
      "http://127.0.0.1:" + server.address().port + "/api/portrait/" + name,
      {
        method: "POST",
        headers: requestHeaders(),
        body: JSON.stringify(body),
      },
    );
  const { ticket } = await (await post("scene", { photo, context })).json();
  const check = (candidates) =>
    post("matches", { ticket, candidates, photo: thumb });
  for (const invalid of [
    [],
    ["https://example.org/photo.jpg"],
    [null],
    Array(maxCandidates + 1).fill(thumb),
  ]) {
    assert.equal((await check(invalid)).status, 400);
  }
  assert.equal(calls, 0);
  assert.deepEqual(await (await check([thumb])).json(), { matches: expected });
  assert.equal((await post("reference", { ticket, idea: 0 })).status, 200);
  assert.equal((await check([thumb])).status, 429);
  now = 600001;
  assert.equal((await check([thumb])).status, 410);
  assert.equal(calls, 1);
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

test("only person plans carry a validated demonstration and explicit hand poses win", async (t) => {
  const result = { ...structuredClone(sample), usable: true, subject: "人像" };
  const motion = {
    stance: "正立",
    torso: 0,
    gaze: 0,
    left: "自然下垂",
    right: "自然下垂",
  } as const;
  result.ideas[0].pose = "人站直，杯子放胸前，脸微微朝镜头。";
  result.ideas[0].motion = motion;
  result.ideas[1].motion = { ...motion, torso: -80, gaze: 80 };
  result.ideas[2].motion = null;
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
  assert.deepEqual(ideas[0].motion, { ...motion, left: "胸前", right: "胸前" });
  assert.equal(ideas[1].motion, undefined);
  assert.equal(ideas[2].motion, undefined);
  result.subject = "静物";
  assert.equal((await run()).ideas[0].motion, undefined);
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
        headers: requestHeaders(),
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
      headers: requestHeaders(),
      body: JSON.stringify({ photo, context }),
    });
  assert.equal((await request()).status, 200);
  assert.equal((await request()).status, 422);
  assert.equal((await request()).status, 502);
  assert.equal((await request()).status, 429);
  assert.deepEqual(calls, [false, true, false, false, true, false]);
});

test("cloud pose estimation requires explicit consent, validates the still and shares the daily budget", async (t) => {
  const estimate = {
    motion: { stance: "正立", left: "腰侧", right: "胸前", torso: 20, gaze: 0 },
    x: 40,
    y: 50,
    size: 74,
  };
  let calls = 0;
  const server = createPortraitServer({
    env: { OPENAI_API_KEY: "fixture", PORTRAIT_DAILY_CALLS: "1" },
    poseProvider: async (input) => {
      calls++;
      assert.equal(input.photo, photo);
      return estimate;
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const post = (body, path = "pose") =>
    fetch(
      "http://127.0.0.1:" + server.address().port + "/api/portrait/" + path,
      {
        method: "POST",
        headers: requestHeaders(),
        body: JSON.stringify(body),
      },
    );
  for (const bad of [
    { photo },
    { photo, consent: false },
    { photo: "https://example.org/image", consent: true },
    { photo, consent: "true" },
  ]) {
    assert.equal((await post(bad)).status, 400);
  }
  assert.equal(calls, 0);
  assert.deepEqual(await (await post({ photo, consent: true })).json(), {
    estimate,
  });
  assert.equal((await post({ messages: ["怎样拍照？"] }, "chat")).status, 429);
  assert.equal(calls, 1);
});
test("cloud estimation returns only the approximate pose, rejects missing people and out-of-frame guesses", async (t) => {
  const estimate = {
    motion: {
      stance: "半身",
      left: "耳侧",
      right: "自然下垂",
      torso: -25,
      gaze: 10,
    },
    x: 35,
    y: 50,
    size: 90,
  };
  let result = { ...estimate, unrelated: "extra" };
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const req = JSON.parse(init.body);
    assert.equal(req.store, false);
    assert.equal(
      req.input[0].content.filter((c) => c.type === "input_image").length,
      1,
    );
    assert.equal(req.text.format.name, "reference_pose");
    return Response.json({
      output: [
        { content: [{ type: "output_text", text: JSON.stringify(result) }] },
      ],
    });
  });
  const run = () =>
    estimatePose({ key: "fixture", visionModel: "fixture", photo });
  assert.deepEqual(await run(), estimate);
  result.x = 150;
  await assert.rejects(run(), { status: 422 });
  result.x = 35;
  result.motion = null;
  await assert.rejects(run(), { status: 422 });
});
