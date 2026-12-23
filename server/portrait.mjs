import { createServer } from "node:http";
import { validPhoto } from "./photos.mjs";
import { createUsage } from "./usage.mjs";
import { modelScreens } from "./modelScreens.mjs";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  askClaude,
  claudeConfig,
  profileSummary,
  sceneBrief,
} from "./claude.mjs";
import {
  analyze,
  analyzeScene,
  estimatePose,
  askCoach,
  matchPhotos,
  editPhoto,
  IncompleteSceneError,
  ServiceError,
} from "./provider.mjs";
import {
  isSceneContext,
  isMatchList,
  maxCandidates,
} from "../src/studio/scene.ts";

const base = "/api/portrait";
const astra = "gpt-6.3-astra";
const sunburst = "gpt-image-2.6-sunburst";
const minute = 60_000;
const validId = (value) =>
  typeof value === "string" &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const fail = (status, message) => new ServiceError(status, message);

async function readJson(req, limit) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    throw fail(415, "请发送 JSON 格式的照片请求。");
  if (Number(req.headers["content-length"]) > limit)
    throw fail(413, "照片过大，请缩小后重试。");
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > limit) throw fail(413, "照片过大，请缩小后重试。");
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw fail(400, "照片请求格式错误。");
  }
}

function chatLines(messages) {
  if (
    !Array.isArray(messages) ||
    ![1, 3, 5].includes(messages.length) ||
    !messages.every(
      (line, i) =>
        typeof line === "string" &&
        line.trim() &&
        line.length <= (i % 2 ? 900 : 180),
    )
  )
    throw fail(400, "请发送简短的拍摄问题，最多保留前两轮对话。");
  return messages.map((line) => line.trim());
}

export function createPortraitServer({
  env = process.env,
  planProvider = analyze,
  sceneProvider = analyzeScene,
  poseProvider = estimatePose,
  chatProvider = askCoach,
  claudeProvider = askClaude,
  matchProvider = matchPhotos,
  imageProvider = editPhoto,
  now = Date.now,
  log = env === process.env
    ? (event) => console.log(JSON.stringify(event))
    : () => {},
} = {}) {
  const revision = /^[0-9a-f]{7,64}$/i.test(env.RENDER_GIT_COMMIT || "")
    ? env.RENDER_GIT_COMMIT.slice(0, 12)
    : "local";
  const claude = claudeConfig(env);
  const models = {
    vision: env.OPENAI_VISION_MODEL || astra,
    matches: env.OPENAI_MATCH_MODEL || astra,
    chat: env.OPENAI_CHAT_MODEL || astra,
    image: env.OPENAI_IMAGE_MODEL || sunburst,
  };
  const origins = new Set(
    (env.PORTRAIT_ORIGINS ?? "http://127.0.0.1:5173,http://localhost:5173")
      .split(",")
      .map((v) => v.trim()),
  );
  const usage = createUsage(env, fail, log, now, env !== process.env);
  const tickets = new Map();
  const screens = modelScreens(now, fail);
  const callers = new Map();
  let decoding = 0;
  async function validImages(images, side) {
    if (decoding >= 3) throw fail(429, "正在处理照片，请稍后再试。");
    decoding++;
    try {
      for (const image of images)
        if (!(await validPhoto(image, side))) return false;
      return true;
    } finally {
      decoding--;
    }
  }
  function forget(id) {
    const entry = tickets.get(id);
    if (!entry) return;
    tickets.delete(id);
    entry.lifetime.abort();
    entry.photo = null;
  }
  function clean() {
    screens.clean();
    const t = now();
    for (const [id, entry] of tickets) if (entry.expires <= t) forget(id);
    for (const [id, entry] of callers) if (t >= entry.until) callers.delete(id);
  }
  const timer = setInterval(clean, minute).unref();
  const purge = setInterval(
    () => void usage.cleanup().catch(() => {}),
    60 * minute,
  ).unref();
  const server = createServer(async (req, res) => {
    const started = now();
    let lease,
      linked,
      kind = "other";
    const origin = req.headers.origin;
    const session = req.headers["x-frame-session"];
    const operation = req.headers["idempotency-key"];
    function getTicket(ticket) {
      clean();
      const entry = tickets.get(ticket);
      if (!entry || entry.session !== session)
        throw fail(410, "本次拍摄会话已结束，请重新分析。");
      linked = entry;
      return entry;
    }
    async function reserve(ip, slots = 1, retry = false) {
      clean();
      if (aborted.signal.aborted || linked?.lifetime.signal.aborted)
        throw fail(410, "拍摄会话已结束。");
      const rate = callers.get(ip) ?? { count: 0, until: now() + 10 * minute };
      if (rate.count + slots > 8) throw fail(429, "当前请求较多，请稍后再试。");
      callers.set(ip, rate);
      rate.count += slots;
      try {
        const id = await usage.reserve(operation, kind, slots, retry);
        if (!retry) lease = id;
      } catch (e) {
        rate.count -= slots;
        throw e;
      }
      if (aborted.signal.aborted || linked?.lifetime.signal.aborted)
        throw fail(410, "拍摄会话已结束。");
    }
    let finalStatus;
    res.once("close", () => {
      if (kind !== "other")
        log({
          event: "request",
          revision,
          kind,
          status: res.writableEnded ? (finalStatus ?? res.statusCode) : 499,
          ms: Math.max(0, now() - started),
        });
    });
    const path = req.url?.split("?")[0];
    const send = (status, data) => {
      if (status === 200 && linked?.lifetime.signal.aborted) {
        status = 410;
        data = { error: "拍摄会话已结束。" };
      }
      if (res.destroyed) return;
      finalStatus = status;
      if (res.headersSent) {
        res.end(JSON.stringify({ status, ...data }) + "\n");
      } else
        res
          .writeHead(status, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          })
          .end(JSON.stringify(data));
    };
    const aborted = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) aborted.abort();
    });
    try {
      if (req.method === "GET" && path === "/health")
        return send(200, { status: "ok" });
      if (origin && !origins.has(origin))
        throw fail(403, "当前网站无权调用此接口。");
      if (origin) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
      }
      if (req.method === "OPTIONS") {
        res
          .writeHead(204, {
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers":
              "Content-Type, X-Frame-Session, Idempotency-Key",
            "Access-Control-Max-Age": "600",
          })
          .end();
        return;
      }
      if (req.method === "GET" && path === base + "/claude/status")
        return send(
          200,
          (await usage.paused()) ? { configured: false } : claude.status,
        );
      if (req.method === "GET" && path === base + "/status") {
        if (!env.OPENAI_API_KEY || (await usage.paused()))
          return send(200, { configured: false });
        // Never echo arbitrary environment values in a public response.
        const names = Object.entries(models).map(([task, id]) => [
          task,
          id === astra || id === sunburst ? id : "custom",
        ]);
        return send(200, {
          configured: true,
          models: Object.fromEntries(names),
        });
      }
      if (
        req.method !== "POST" ||
        ![
          base + "/plan",
          base + "/scene",
          base + "/pose",
          base + "/model-screen",
          base + "/forget",
          base + "/chat",
          base + "/claude",
          base + "/matches",
          base + "/reference",
        ].includes(path)
      )
        throw fail(404, "找不到接口。");
      const ip =
        (env.RENDER && typeof req.headers["x-forwarded-for"] === "string"
          ? req.headers["x-forwarded-for"].split(",").at(-1).trim()
          : req.socket.remoteAddress) || "local";
      if (path === base + "/model-screen")
        return send(200, screens.handle(await readJson(req, 2048), ip));
      kind = path.slice(base.length + 1);
      if (!validId(session) || !validId(operation))
        throw fail(428, "请刷新拍摄页面后再试。");
      if (path === base + "/forget") {
        const data = await readJson(req, 256);
        if (!validId(data?.ticket)) throw fail(400, "无效的拍摄会话。");
        // A missing ticket and an unrelated visitor look the same. Never
        // confirm removal unless this process actually held the session.
        if (tickets.get(data.ticket)?.session !== session)
          throw fail(410, "本次拍摄会话已结束或不可用。");
        forget(data.ticket);
        return send(200, { cleared: true });
      }
      if (path === base + "/claude") {
        if (!claude.key) throw fail(503, "Claude 尚未启用。");
        const data = await readJson(req, 18_000);
        const task = data?.task;
        if (typeof task !== "string" || !Object.hasOwn(claude.models, task))
          throw fail(400, "不支持这项摄影任务。");
        let messages, brief;
        if (task === "chat") messages = chatLines(data.messages);
        else if (task === "profile") brief = profileSummary(data.profile);
        else {
          clean();
          const entry = getTicket(data.ticket);
          if (!entry?.analysis || entry.expires <= now())
            throw fail(410, "本次拍摄方案已过期，请重新分析。");
          brief = sceneBrief(entry, task, data.idea);
        }
        await reserve(ip);
        const result = await claudeProvider({
          key: claude.key,
          model: claude.models[task],
          task,
          messages,
          brief,
          signal: AbortSignal.any([
            aborted.signal,
            ...(linked ? [linked.lifetime.signal] : []),
            AbortSignal.timeout(90_000),
          ]),
        });
        send(200, result);
        return;
      }
      const key = env.OPENAI_API_KEY;
      if (!key) throw fail(503, "此站点尚未配置 AI 服务，可先手动找参考图。");
      if (path === base + "/chat") {
        const messages = chatLines((await readJson(req, 18_000))?.messages);
        await reserve(ip);
        const reply = await chatProvider({
          key,
          model: models.chat,
          messages,
          signal: AbortSignal.any([
            aborted.signal,
            AbortSignal.timeout(90_000),
          ]),
        });
        send(200, { reply });
        return;
      }
      if (path === base + "/pose") {
        const data = await readJson(req, 1_650_000);
        if (data?.consent !== true || !(await validImages([data.photo], 1024)))
          throw fail(400, "请先确认使用这张参考图来推测姿势。");
        await reserve(ip);
        const estimate = await poseProvider({
          key,
          visionModel: models.vision,
          photo: data.photo,
          signal: AbortSignal.any([
            aborted.signal,
            AbortSignal.timeout(60_000),
          ]),
        });
        send(200, { estimate });
        return;
      }
      if (path === base + "/scene") {
        const data = await readJson(req, 2_550_000);
        if (
          !isSceneContext(data?.context) ||
          !(await validImages([data.photo], 1280))
        )
          throw fail(400, "照片或拍摄偏好无效，请重新选择照片。");
        // One vision call covers all three ideas. A reference is charged only on demand.
        await reserve(ip);
        const { source, focus, orientation, group, tastes } = data.context;
        const input = {
          key,
          visionModel: models.vision,
          photo: data.photo,
          detailed: data.detailed === true,
          // JSON remains the default for old clients and for errors before
          // the preview. Only a completed analysis gets a ticket.
          onPreview:
            data.progressive === true
              ? (preview) => {
                  if (res.destroyed || aborted.signal.aborted) return;
                  if (!res.headersSent)
                    res.writeHead(200, {
                      "Content-Type": "application/x-ndjson; charset=utf-8",
                      "Cache-Control": "no-store, no-transform",
                      "X-Content-Type-Options": "nosniff",
                      "X-Accel-Buffering": "no",
                    });
                  res.write(JSON.stringify({ preview }) + "\n");
                }
              : undefined,
          context: { source, focus, orientation, group, tastes },
          signal: AbortSignal.any([
            aborted.signal,
            AbortSignal.timeout(90_000),
          ]),
        };
        let analysis;
        try {
          analysis = await sceneProvider(input);
        } catch (error) {
          // Only retry an incomplete set of ideas. Keep the same deadline and charge the
          // second call against both quotas without starting another concurrent operation.
          if (!(error instanceof IncompleteSceneError) || input.signal.aborted)
            throw error;
          await reserve(ip, 1, true);
          analysis = await sceneProvider({ ...input, retry: true });
        }
        if (aborted.signal.aborted) return;
        const ticket = randomUUID();
        tickets.set(ticket, {
          session,
          lifetime: new AbortController(),
          analysis,
          tastes: data.context.tastes,
          source: data.context.source,
          photo: data.photo,
          orientation: data.context.orientation,
          expires: now() + 10 * minute,
          remaining: analysis.ideas.map(() => 2),
          matchAttempts: 0,
          busy: false,
        });
        send(200, {
          analysis,
          ticket,
          ...(claude.key && { claudeAvailable: true }),
        });
        return;
      }
      if (path === base + "/plan") {
        const data = await readJson(req, 2_550_000);
        if (
          !(await validImages([data?.photo], 1440)) ||
          !["phone", "camera"].includes(data.device) ||
          typeof data.equipment !== "string" ||
          data.equipment.length > 160
        )
          throw fail(400, "照片或器材设置无效，请重新选择照片。");
        await reserve(ip, 2);
        const plan = await planProvider({
          key,
          visionModel: models.vision,
          photo: data.photo,
          device: data.device,
          equipment: data.equipment,
          signal: AbortSignal.any([
            aborted.signal,
            AbortSignal.timeout(90_000),
          ]),
        });
        if (aborted.signal.aborted) return;
        const ticket = randomUUID();
        tickets.set(ticket, {
          session,
          lifetime: new AbortController(),
          plan,
          photo: data.photo,
          expires: now() + 10 * minute,
          attempts: 0,
          busy: false,
        });
        send(200, { plan, ticket });
        return;
      }
      const matching = path === base + "/matches";
      const data = await readJson(req, matching ? 1_200_000 : 256);
      clean();
      const entry = getTicket(data?.ticket);
      if (matching) {
        // The original comes only from this short-lived analysis ticket. Never fetch user URLs.
        if (
          !entry.analysis ||
          !Array.isArray(data.candidates) ||
          data.candidates.length < 1 ||
          data.candidates.length > maxCandidates ||
          !data.candidates.every(
            (image) => typeof image === "string" && image.length <= 95_000,
          ) ||
          !(await validImages(data.candidates, 256))
        )
          throw fail(400, "参考图信息无效，请重新搜索。");
        if (entry.matching) throw fail(409, "正在比对实拍，请稍后再试。");
        if (entry.matchAttempts >= 2)
          throw fail(410, "本次比对已结束，可手动搜索实拍。");
        entry.matching = true;
        try {
          await reserve(ip);
          entry.matchAttempts++;
          const matches = await matchProvider({
            key,
            visionModel: models.matches,
            photo: entry.photo,
            analysis: entry.analysis,
            candidates: data.candidates,
            signal: AbortSignal.any([
              entry.lifetime.signal,
              aborted.signal,
              AbortSignal.timeout(90_000),
            ]),
          });
          if (!isMatchList(matches, data.candidates.length))
            throw fail(502, "比对结果无效，请重试。");
          if (claude.key) entry.matches = matches;
          send(200, { matches });
        } finally {
          entry.matching = false;
        }
        return;
      }
      if (entry.busy) throw fail(409, "这张参考成片正在生成。");
      const index = data.idea;
      if (entry.analysis) {
        if (
          !Number.isInteger(index) ||
          index < 0 ||
          index >= entry.remaining.length
        )
          throw fail(400, "请先选择一个拍摄方案。");
        if (!entry.remaining[index])
          throw fail(410, "这个方案的生图次数已用完。");
      }
      entry.busy = true;
      try {
        await reserve(ip, !entry.analysis && entry.attempts === 0 ? 0 : 1);
        if (entry.analysis) entry.remaining[index]--;
        else entry.attempts++;
        const image = await imageProvider({
          key,
          imageModel: models.image,
          photo: entry.photo,
          plan: entry.analysis
            ? { ...entry.analysis.ideas[index], light: entry.analysis.light }
            : entry.plan,
          orientation: entry.orientation,
          signal: AbortSignal.any([
            entry.lifetime.signal,
            aborted.signal,
            AbortSignal.timeout(240_000),
          ]),
        });
        if (entry.analysis) entry.remaining[index] = 0;
        else tickets.delete(data.ticket);
        send(200, { image });
      } finally {
        entry.busy = false;
        if (
          entry.analysis ? !entry.remaining.some(Boolean) : entry.attempts >= 2
        )
          tickets.delete(data.ticket);
      }
    } catch (err) {
      send(err instanceof ServiceError ? err.status : 500, {
        error:
          err instanceof ServiceError
            ? err.message
            : "服务暂时不可用，请稍后重试。",
      });
    } finally {
      if (lease) await usage.release(lease);
    }
  });
  server.on("close", () => {
    clearInterval(timer);
    clearInterval(purge);
    for (const id of tickets.keys()) forget(id);
    usage.close();
  });
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const port = Number(process.env.PORT ?? 8787);
  createPortraitServer().listen(
    port,
    process.env.RENDER ? "0.0.0.0" : process.env.HOST || "127.0.0.1",
    () => console.log("Portrait API listening on port", port),
  );
}
