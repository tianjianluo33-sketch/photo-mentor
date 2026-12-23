import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test, { type TestContext } from "node:test";
import { createPortraitServer } from "../server/portrait.mjs";
import { createUsage } from "../server/usage.mjs";
import { validPhoto } from "../server/photos.mjs";
import { jpeg, requestHeaders } from "./studioFixtures.ts";
import {
  defaults,
  learnShot,
  readProfile,
  savePreferences,
  undoLearning,
} from "../src/studio/vision.ts";
import { draft, editDraft, canAutoAnalyze } from "../src/studio/review.ts";
import { sceneContext } from "../src/studio/scene.ts";

const photo = await jpeg();
const payload = {
  photo,
  context: sceneContext(defaults, "environment", "自动", 16, 12),
};
const analysis = {
  subject: "风景",
  light: "晴",
  observation: "synthetic only",
  ideas: [{}, {}, {}],
};
async function localServer(t: TestContext, options = {}, extra = {}) {
  const logs: any[] = [];
  const env = { OPENAI_API_KEY: "dummy", ANTHROPIC_API_KEY: "dummy", ...extra };
  const server = createPortraitServer({
    env,
    log: (entry: unknown) => logs.push(entry),
    sceneProvider: async () => analysis,
    matchProvider: async () => [],
    chatProvider: async () => "ok",
    imageProvider: async () => photo,
    claudeProvider: async () => ({ reply: "ok" }),
    ...options,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const stop = async () => {
    if (!server.listening) return;
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  };
  t.after(stop);
  const base = "http://127.0.0.1:" + server.address().port + "/api/portrait/";
  const post = (
    route: string,
    body: unknown,
    headers: Record<string, string> = requestHeaders(),
  ) =>
    fetch(base + route, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  return { post, stop, logs, base };
}
async function tempStore(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "frame-usage-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return pathToFileURL(join(dir, "usage.db")).href;
}

test("only a granted creative shutter can trigger automatic upload", () => {
  for (const source of ["user", "environment", "album"] as const) {
    assert.equal(canAutoAnalyze(true, source, "creative"), source !== "album");
    for (const intent of ["quick", "follow", "creative", "edit"] as const) {
      for (let shot = 0; shot < 3; shot++)
        assert.equal(canAutoAnalyze(false, source, intent), false);
      if (intent !== "creative")
        assert.equal(canAutoAnalyze(true, source, intent), false);
      assert.equal(canAutoAnalyze(true, source, intent, true), false);
    }
  }
});
test("the previous draft keeps its exact source, exposure, look and per-shot choice", () => {
  const old = { ...draft("before", "album"), confirmed: true, skip: true };
  const previous = editDraft(old, { look: "mono", ev: 0.65 });
  const next = draft("after", "user");
  assert.equal(previous.confirmed, false);
  assert.equal(previous.source, "album");
  assert.equal(previous.src, "before");
  assert.equal(previous.look, "mono");
  assert.equal(previous.ev, 0.65);
  assert.equal(previous.skip, true);
  assert.equal(next.skip, false);
  assert.equal(old.look, "natural");
});
test("three guided landscapes, private shot, undo and reload never replace explicit subject", () => {
  let p = savePreferences({ ...defaults, subject: "静物", likes: ["film"] });
  for (let n = 0; n < 3; n++) p = learnShot(p, "sun", "风景", false);
  assert.equal(p.subject, "静物");
  assert.deepEqual(p.recentSubjects, ["风景", "风景", "风景"]);
  assert.equal(learnShot(p, "film", "人像", true), p);
  assert.deepEqual(undoLearning(p).history, ["sun", "sun"]);
  for (let n = 0; n < 20; n++) p = learnShot(p, "mono", null, false);
  assert.equal(p.history.length, 15);
  assert.equal(p.recentSubjects.length, 15);
  p = readProfile(JSON.stringify(savePreferences({ ...p, remember: false })));
  assert.equal(p.subject, "静物");
  assert.deepEqual(p.likes, ["film"]);
  assert.deepEqual(p.recentSubjects, []);
  assert.deepEqual(p.history, []);
  assert.equal(learnShot(p, "film", "人像", false), p);
});
test("legacy mixed profiles keep their value until manually reconfirmed", () => {
  const old = {
    ...defaults,
    subject: "风景",
    history: ["sun"],
    checkSubject: undefined,
    recentSubjects: undefined,
  };
  const p = readProfile(JSON.stringify(old));
  assert.equal(p.checkSubject, true);
  assert.equal(p.subject, "风景");
  assert.deepEqual(p.recentSubjects, [null]);
  assert.equal(
    readProfile(JSON.stringify(savePreferences({ ...p, subject: "静物" })))
      .checkSubject,
    false,
  );
});
test("decode and side limits apply to originals, inferred poses and thumbnails before charging", async (t) => {
  let calls = 0;
  const { post } = await localServer(t, {
    sceneProvider: async () => {
      calls++;
      return analysis;
    },
  });
  const broken =
    "data:image/jpeg;base64," +
    Buffer.concat([
      Buffer.from([255, 216, 255, 224]),
      Buffer.alloc(40),
      Buffer.from([255, 217]),
    ]).toString("base64");
  assert.equal(await validPhoto(broken), false);
  assert.equal(await validPhoto(photo), true);
  const wide = await jpeg("#334455", 1281, 8);
  for (const invalid of [broken, wide]) {
    assert.equal(
      (await post("scene", { ...payload, photo: invalid })).status,
      400,
    );
    assert.equal(
      (await post("pose", { photo: invalid, consent: true })).status,
      400,
    );
  }
  assert.equal(calls, 0);
  const { ticket } = await (await post("scene", payload)).json();
  const largeThumb = await jpeg("#fff", 257, 8);
  assert.equal(
    (await post("matches", { ticket, candidates: [largeThumb] })).status,
    400,
  );
  assert.equal(
    (await post("matches", { ticket, candidates: [photo] })).status,
    200,
  );
});
test("cross-origin preflight and request headers protect the updated client contract", async (t) => {
  const { base, post } = await localServer(t);
  const res = await fetch(base + "scene", {
    method: "OPTIONS",
    headers: { Origin: "http://localhost:5173" },
  });
  assert.match(
    res.headers.get("access-control-allow-headers")!,
    /X-Frame-Session/,
  );
  assert.match(
    res.headers.get("access-control-allow-headers")!,
    /Idempotency-Key/,
  );
  assert.equal(
    (await post("scene", payload, { "Content-Type": "application/json" }))
      .status,
    428,
  );
});
test("a second guest cannot operate on a ticket, and forgetting invalidates all first-guest actions", async (t) => {
  const { post, logs } = await localServer(t);
  const a = randomUUID(),
    b = randomUUID();
  const { ticket } = await (
    await post("scene", payload, requestHeaders(a))
  ).json();
  assert.ok(ticket);
  const actions = [
    ["reference", { ticket, idea: 0 }],
    ["matches", { ticket, candidates: [photo] }],
    ["claude", { ticket, task: "review", idea: 0 }],
  ] as const;
  for (const [route, body] of actions)
    assert.equal((await post(route, body, requestHeaders(b))).status, 410);
  assert.equal(
    (await post("forget", { ticket }, requestHeaders(b))).status,
    410,
  );
  assert.equal(
    (await post("matches", { ticket, candidates: [photo] }, requestHeaders(a)))
      .status,
    200,
  );
  assert.deepEqual(
    await (await post("forget", { ticket }, requestHeaders(a))).json(),
    { cleared: true },
  );
  for (const [route, body] of actions)
    assert.equal((await post(route, body, requestHeaders(a))).status, 410);
  const raw = JSON.stringify(logs);
  assert.ok(logs.length > 0);
  for (const item of [
    a,
    b,
    ticket,
    photo,
    "dummy",
    "synthetic only",
    "127.0.0.1",
  ])
    assert.ok(!raw.includes(item));
});
test("clear during matching aborts in-flight work and refuses stale results", async (t) => {
  const started = Promise.withResolvers<AbortSignal>();
  const { post } = await localServer(t, {
    matchProvider: async ({ signal }) => {
      started.resolve(signal);
      await once(signal, "abort");
      return [];
    },
  });
  const { ticket } = await (await post("scene", payload)).json();
  const matching = post("matches", { ticket, candidates: [photo] });
  const signal = await started.promise;
  await post("forget", { ticket });
  assert.ok(signal.aborted);
  assert.equal((await matching).status, 410);
});
test("deduplication and the rolling limit survive restart and coordinate two workers", async (t) => {
  let calls = 0,
    clock = 100;
  const config = {
    PORTRAIT_USAGE_URL: await tempStore(t),
    PORTRAIT_DAILY_CALLS: "2",
  };
  const opts = {
    now: () => clock,
    sceneProvider: async () => {
      calls++;
      return analysis;
    },
  };
  const [first, second] = await Promise.all([
    localServer(t, opts, config),
    localServer(t, opts, config),
  ]);
  const headers = requestHeaders();
  const results = await Promise.all([
    first.post("scene", payload, headers),
    second.post("scene", payload, headers),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(calls, 1);
  await first.stop();
  await second.stop();
  const next = await localServer(t, opts, config);
  assert.equal((await next.post("scene", payload, headers)).status, 409);
  assert.equal((await next.post("scene", payload)).status, 200);
  assert.equal((await next.post("scene", payload)).status, 429);
  clock += 86_400_000;
  assert.equal((await next.post("scene", payload)).status, 200);
  assert.equal(calls, 3);
});
test("budget events, emergency pause and resume work without provider credentials or content logs", async (t) => {
  const config = {
    PORTRAIT_USAGE_URL: await tempStore(t),
    PORTRAIT_DAILY_BUDGET_CENTS: "50",
    PORTRAIT_MAX_CALL_CENTS: "10",
  };
  const { post, logs, base } = await localServer(t, {}, config);
  const control = createUsage(
    config,
    (_, m) => new Error(m),
    () => {},
    Date.now,
  );
  t.after(() => control.close());
  const { ticket } = await (await post("scene", payload)).json();
  await control.setPaused(true);
  const chat = () => post("chat", { messages: ["private question"] });
  assert.equal((await chat()).status, 503);
  assert.equal((await (await fetch(base + "status")).json()).configured, false);
  assert.equal((await post("forget", { ticket })).status, 200);
  await control.setPaused(false);
  for (let i = 0; i < 4; i++) assert.equal((await chat()).status, 200);
  assert.equal((await chat()).status, 429);
  assert.ok(logs.some((x) => x.event === "usage_warning" && x.cents === 40));
  assert.ok(logs.some((x) => x.event === "usage_limit" && x.cents === 50));
  assert.ok(!JSON.stringify(logs).includes("private question"));
});
