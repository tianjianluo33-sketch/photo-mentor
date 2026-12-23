import { createServer } from "node:http";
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
const day = 24 * 60 * minute;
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

function validPhoto(photo) {
  if (
    typeof photo !== "string" ||
    !photo.startsWith("data:image/jpeg;base64,/9j/")
  )
    return false;
  const data = photo.slice("data:image/jpeg;base64,".length);
  if (
    data.length < 24 ||
    data.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
  )
    return false;
  const bytes = Buffer.from(data, "base64");
  return bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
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
} = {}) {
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
  const parsedLimit = Number(env.PORTRAIT_DAILY_CALLS ?? 24);
  if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1)
    throw new Error("PORTRAIT_DAILY_CALLS must be a positive integer");
  const tickets = new Map();
  const screens = modelScreens(now, fail);
  const callers = new Map();
  const starts = [];
  let active = 0;
  function clean() {
    screens.clean();
    const t = now();
    for (const [id, entry] of tickets)
      if (entry.expires <= t && !entry.busy) tickets.delete(id);
    for (const [id, entry] of callers) if (t >= entry.until) callers.delete(id);
    while (starts.length && t - starts[0] >= day) starts.shift();
  }
  const timer = setInterval(clean, minute).unref();
  function countCalls(ip, slots = 1) {
    clean();
    const rate = callers.get(ip) ?? { count: 0, until: now() + 10 * minute };
    if (starts.length + slots > parsedLimit)
      throw fail(429, "今日 AI 体验额度已用完，请稍后再来。");
    if (rate.count + slots > 8) throw fail(429, "当前请求较多，请稍后再试。");
    for (let i = 0; i < slots; i++) starts.push(now());
    rate.count += slots;
    callers.set(ip, rate);
  }
  function reserve(ip, slots = 1) {
    if (active >= 3) throw fail(429, "当前请求较多，请稍后再试。");
    countCalls(ip, slots);
    active++;
  }
  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const path = req.url?.split("?")[0];
    const send = (status, data) => {
      if (!res.destroyed)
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
            "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Max-Age": "600",
          })
          .end();
        return;
      }
      if (req.method === "GET" && path === base + "/claude/status")
        return send(200, claude.status);
      if (req.method === "GET" && path === base + "/status") {
        if (!env.OPENAI_API_KEY) return send(200, { configured: false });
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
          const entry = tickets.get(data.ticket);
          if (!entry?.analysis || entry.expires <= now())
            throw fail(410, "本次拍摄方案已过期，请重新分析。");
          brief = sceneBrief(entry, task, data.idea);
        }
        reserve(ip);
        try {
          const result = await claudeProvider({
            key: claude.key,
            model: claude.models[task],
            task,
            messages,
            brief,
            signal: AbortSignal.any([
              aborted.signal,
              AbortSignal.timeout(90_000),
            ]),
          });
          send(200, result);
        } finally {
          active--;
        }
        return;
      }
      const key = env.OPENAI_API_KEY;
      if (!key) throw fail(503, "此站点尚未配置 AI 服务，可先手动找参考图。");
      if (path === base + "/chat") {
        const messages = chatLines((await readJson(req, 18_000))?.messages);
        reserve(ip);
        try {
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
        } finally {
          active--;
        }
        return;
      }
      if (path === base + "/pose") {
        const data = await readJson(req, 1_650_000);
        if (data?.consent !== true || !validPhoto(data.photo))
          throw fail(400, "请先确认使用这张参考图来推测姿势。");
        reserve(ip);
        try {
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
        } finally {
          active--;
        }
        return;
      }
      if (path === base + "/scene") {
        const data = await readJson(req, 2_550_000);
        if (!validPhoto(data?.photo) || !isSceneContext(data.context))
          throw fail(400, "照片或拍摄偏好无效，请重新选择照片。");
        // One vision call covers all three ideas. A reference is charged only on demand.
        reserve(ip);
        try {
          const input = {
            key,
            visionModel: models.vision,
            photo: data.photo,
            context: data.context,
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
            if (
              !(error instanceof IncompleteSceneError) ||
              input.signal.aborted
            )
              throw error;
            countCalls(ip);
            analysis = await sceneProvider({ ...input, retry: true });
          }
          if (aborted.signal.aborted) return;
          const ticket = randomUUID();
          tickets.set(ticket, {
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
        } finally {
          active--;
        }
        return;
      }
      if (path === base + "/plan") {
        const data = await readJson(req, 2_550_000);
        if (
          !validPhoto(data?.photo) ||
          !["phone", "camera"].includes(data.device) ||
          typeof data.equipment !== "string" ||
          data.equipment.length > 160
        )
          throw fail(400, "照片或器材设置无效，请重新选择照片。");
        reserve(ip, 2);
        try {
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
            plan,
            photo: data.photo,
            expires: now() + 10 * minute,
            attempts: 0,
            busy: false,
          });
          send(200, { plan, ticket });
        } finally {
          active--;
        }
        return;
      }
      const matching = path === base + "/matches";
      const data = await readJson(req, matching ? 1_200_000 : 256);
      clean();
      const entry = tickets.get(data?.ticket);
      if (!entry || entry.expires <= now())
        throw fail(410, "这次生成会话已结束，请重新分析现场照。");
      if (matching) {
        // The original comes only from this short-lived analysis ticket. Never fetch user URLs.
        if (
          !entry.analysis ||
          !Array.isArray(data.candidates) ||
          data.candidates.length < 1 ||
          data.candidates.length > maxCandidates ||
          !data.candidates.every(
            (image) => validPhoto(image) && image.length <= 95_000,
          )
        )
          throw fail(400, "参考图信息无效，请重新搜索。");
        if (entry.matching) throw fail(409, "正在比对实拍，请稍后再试。");
        if (entry.matchAttempts >= 2)
          throw fail(410, "本次比对已结束，可手动搜索实拍。");
        reserve(ip);
        entry.matching = true;
        entry.matchAttempts++;
        try {
          const matches = await matchProvider({
            key,
            visionModel: models.matches,
            photo: entry.photo,
            analysis: entry.analysis,
            candidates: data.candidates,
            signal: AbortSignal.any([
              aborted.signal,
              AbortSignal.timeout(90_000),
            ]),
          });
          if (!isMatchList(matches, data.candidates.length))
            throw fail(502, "比对结果无效，请重试。");
          if (claude.key) entry.matches = matches;
          send(200, { matches });
        } finally {
          active--;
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
      reserve(ip, !entry.analysis && entry.attempts === 0 ? 0 : 1);
      entry.busy = true;
      if (entry.analysis) entry.remaining[index]--;
      else entry.attempts++;
      try {
        const image = await imageProvider({
          key,
          imageModel: models.image,
          photo: entry.photo,
          plan: entry.analysis
            ? { ...entry.analysis.ideas[index], light: entry.analysis.light }
            : entry.plan,
          orientation: entry.orientation,
          signal: AbortSignal.any([
            aborted.signal,
            AbortSignal.timeout(240_000),
          ]),
        });
        if (entry.analysis) entry.remaining[index] = 0;
        else tickets.delete(data.ticket);
        send(200, { image });
      } finally {
        active--;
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
    }
  });
  server.on("close", () => clearInterval(timer));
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
