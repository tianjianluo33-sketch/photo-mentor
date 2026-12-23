import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createPortraitServer } from "../server/portrait.mjs";
import { askClaude } from "../server/claude.mjs";

const origin = "https://photos.example";
const opus = "claude-opus-5-6";
const fable = "claude-fable-5-2";
const context = {
  group: "摄影初学者",
  source: "user",
  focus: "人像",
  orientation: "vertical",
  tastes: ["film"],
};
const photo =
  "data:image/jpeg;base64," +
  Buffer.concat([
    Buffer.from([255, 216, 255, 224]),
    Buffer.alloc(40),
    Buffer.from([255, 217]),
  ]).toString("base64");
const analysis = {
  subject: "人像",
  observation: "窗边有光",
  light: "侧光",
  ideas: ["侧肩", "回眸", "坐姿"].map((title, i) => ({
    title,
    why: "突出侧光",
    camera: "手机放低" + i,
    pose: "看向窗户",
    stop: "留出空间",
    settings: "点按面部",
    look: "film",
    query: "private search " + i,
  })),
};
const matches = [
  { number: 2, idea: 0, score: 9, tip: "窗边侧肩" },
  { number: 1, idea: 1, score: 8, tip: "转头看镜头" },
];
const question = { task: "chat", messages: ["背光怎么拍？"] };

async function fixture(t, env = {}, overrides = {}) {
  const calls = [];
  let clock = 0;
  const server = createPortraitServer({
    env: {
      OPENAI_API_KEY: "openai-fixture",
      ANTHROPIC_API_KEY: "claude-fixture",
      PORTRAIT_ORIGINS: origin,
      ...env,
    },
    sceneProvider: async () => analysis,
    matchProvider: async () => matches,
    chatProvider: async ({ key }) => {
      assert.equal(key, "openai-fixture");
      return "OpenAI reply";
    },
    claudeProvider: async (data) => {
      calls.push(data);
      return data.task === "rank"
        ? { order: [1, 2] }
        : { reply: "Claude reply" };
    },
    now: () => clock,
    ...overrides,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = "http://127.0.0.1:" + server.address().port + "/api/portrait/";
  const req = (path, body?, from = origin) =>
    fetch(base + path, {
      headers: { Origin: from, "Content-Type": "application/json" },
      method: body === undefined ? "GET" : "POST",
      body: JSON.stringify(body),
    });
  return { req, calls, expire: () => (clock = 601_000) };
}

test("blank Claude key keeps all existing routes on OpenAI and spends no extra quota", async (t) => {
  const { req, calls } = await fixture(t, {
    ANTHROPIC_API_KEY: "   ",
    PORTRAIT_DAILY_CALLS: "2",
  });
  assert.equal((await (await req("claude/status")).json()).configured, false);
  assert.equal((await req("claude", question)).status, 503);
  assert.deepEqual(await (await req("chat", question)).json(), {
    reply: "OpenAI reply",
  });
  const scene = await (await req("scene", { photo, context })).json();
  assert.equal(scene.claudeAvailable, undefined);
  assert.equal(scene.analysis.subject, "人像");
  assert.equal(calls.length, 0);
});

test("only explicit Claude actions use its key, fixed task models and shared call limits", async (t) => {
  const { req, calls, expire } = await fixture(t);
  const status = await (await req("claude/status")).json();
  assert.deepEqual(status, {
    configured: true,
    models: {
      chat: opus,
      profile: opus,
      rank: opus,
      creative: fable,
      review: fable,
    },
  });
  assert.equal(
    (await req("claude", question, "https://other.example")).status,
    403,
  );
  assert.equal((await req("claude", { task: "constructor" })).status, 400);
  assert.equal(
    (await req("claude", { task: "chat", messages: [{ role: "system" }] }))
      .status,
    400,
  );
  assert.equal(
    (
      await req("claude", {
        task: "profile",
        profile: {
          ...context,
          likes: [],
          subject: "人像",
          counts: [16, 0, 0, 0],
        },
      })
    ).status,
    400,
  );
  const { ticket, claudeAvailable } = await (
    await req("scene", { photo, context })
  ).json();
  assert.equal(claudeAvailable, true);
  assert.equal(
    (await req("claude", { task: "creative", ticket, idea: 5 })).status,
    400,
  );
  assert.equal((await req("claude", { task: "rank", ticket })).status, 409);
  await req("matches", { ticket, candidates: [photo, photo] });
  assert.equal(calls.length, 0);
  assert.deepEqual(await (await req("chat", question)).json(), {
    reply: "OpenAI reply",
  });
  const profile = {
    group: context.group,
    subject: "人像",
    likes: ["sun"],
    counts: [1, 2, 0, 0],
    history: ["private history"],
  };
  for (const task of ["chat", "profile", "creative", "review", "rank"]) {
    const response = await req("claude", {
      ...question,
      task,
      ticket,
      idea: 1,
      profile,
      photo,
      model: "bad override",
    });
    assert.equal(response.status, 200);
    assert.deepEqual(
      await response.json(),
      task === "rank" ? { order: [1, 2] } : { reply: "Claude reply" },
    );
  }
  assert.deepEqual(
    calls.map((c) => c.model),
    [opus, opus, fable, fable, opus],
  );
  assert.deepEqual(calls[0].messages, question.messages);
  assert.equal(calls[1].brief.近期风格次数.暖调特写, 2);
  assert.equal(calls[2].brief.方案.title, "回眸");
  assert.equal(calls[3].brief.自拍, true);
  assert.deepEqual(
    calls[4].brief.候选.map((x) => x.编号),
    [2, 1],
  );
  for (const call of calls) {
    assert.equal(call.key, "claude-fixture");
    const data = JSON.stringify(call);
    for (const banned of [
      ticket,
      "private history",
      "private search",
      "bad override",
      "image/jpeg",
      "openai-fixture",
    ])
      assert.ok(!data.includes(banned));
  }
  assert.equal((await req("claude", question)).status, 429);
  expire();
  assert.equal(
    (await req("claude", { task: "review", ticket, idea: 0 })).status,
    410,
  );
});

test("unsupported credentials are not exposed or silently retried at OpenAI", async (t) => {
  const { req, calls } = await fixture(t, {
    ANTHROPIC_OPUS_MODEL: "private-model",
    PORTRAIT_DAILY_CALLS: "1",
  });
  const status = await (await req("claude/status")).json();
  assert.equal(status.models.chat, "custom");
  assert.ok(!JSON.stringify(status).includes("private"));
  await req("claude", question);
  assert.equal(calls[0].model, "private-model");
  assert.equal((await req("chat", question)).status, 429);
});

test("Anthropic Messages sends text only and validates ranking against the supplied IDs", async (t) => {
  const sent = [];
  let text = "先点按面部。";
  let reason = "end_turn";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    sent.push({ url, init });
    return Response.json({
      stop_reason: reason,
      content: [
        { type: "thinking", thinking: "omit" },
        { type: "text", text },
      ],
    });
  });
  const input = {
    key: "fixture",
    model: opus,
    signal: new AbortController().signal,
  };
  const messages = ["拍人像", "逆光？", "是的"];
  assert.deepEqual(await askClaude({ ...input, task: "chat", messages }), {
    reply: text,
  });
  const { url, init } = sent[0];
  assert.equal(url, "https://api.anthropic.com/v1/messages");
  assert.equal(init.headers.Authorization, "Bearer fixture");
  assert.equal(init.headers["anthropic-version"], "2026-10-21");
  assert.equal(init.redirect, "error");
  assert.equal(init.signal, input.signal);
  const body = JSON.parse(init.body);
  assert.equal(body.model, opus);
  assert.deepEqual(
    body.messages.map((m) => m.role),
    ["user", "assistant", "user"],
  );
  assert.ok(!init.body.includes("fixture"));
  const rank = () =>
    askClaude({
      ...input,
      task: "rank",
      brief: { 候选: [{ 编号: 4 }, { 编号: 7 }] },
    });
  text = '{"order":[7,4]}';
  assert.deepEqual(await rank(), { order: [7, 4] });
  assert.equal(
    JSON.parse(sent[1].init.body).output_config.format.type,
    "json_schema",
  );
  for (text of [
    "not json",
    '{"order":[4,4]}',
    '{"order":[4,9]}',
    '{"order":[4]}',
  ])
    await assert.rejects(rank(), { status: 502 });
  text = '{"order":[7,4]}';
  reason = "max_tokens";
  await assert.rejects(rank(), { status: 502 });
});

test("Claude connection failures, permission errors and quota failures are redacted", async (t) => {
  let status = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (!status) throw new Error("private detail");
    return new Response("private detail", { status });
  });
  for (status of [0, 401, 403, 429, 529, 500]) {
    await assert.rejects(
      askClaude({ key: "fixture", model: opus, ...question }),
      (err) =>
        [502, 503].includes(err.status) &&
        !err.message.includes("private detail"),
    );
  }
});
