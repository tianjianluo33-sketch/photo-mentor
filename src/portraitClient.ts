import { validEstimate } from "./studio/poses/plan";
import { isPortraitPlan, type PortraitPlan } from "./portrait";
import { looks, type Profile } from "./studio/vision";
import { readSceneStream } from "./studio/sceneStream";
import {
  isMatchList,
  isSceneAnalysis,
  type SceneContext,
  type ScenePreview,
} from "./studio/scene";

const origin = import.meta.env.VITE_PORTRAIT_API_ORIGIN?.trim().replace(
  /\/+$/,
  "",
);
export const portraitEndpoint = origin
  ? origin + "/api/portrait"
  : import.meta.env.DEV
    ? "/api/portrait"
    : "";

export class PortraitRequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function preparePortrait(file: File) {
  if (file.size > 25 * 1024 * 1024)
    throw new Error("照片超过 25 MB，请选择较小的版本。");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new Error("无法读取照片，请选择 JPEG、PNG 或 WebP 格式。");
    });
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    if (!longest || img.naturalWidth * img.naturalHeight > 70_000_000)
      throw new Error("照片分辨率过大或无效，请缩小后重试。");
    const factor = Math.min(1, 1440 / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * factor));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * factor));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("浏览器无法处理照片。");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.78);
    if (!data.startsWith("data:image/jpeg;base64,") || data.length > 2_450_000)
      throw new Error("照片处理失败，请缩小后重试。");
    return data;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// The secret is scoped to this page's JS lifetime. Never put it in URLs,
// storage, analytics or the model payload.
let session = "";
async function request(
  path: string,
  data: unknown,
  signal: AbortSignal,
  operation = crypto.randomUUID(),
  onPreview?: (preview: ScenePreview) => void,
) {
  if (!portraitEndpoint) throw new Error("此站点尚未连接 AI 服务。");
  session ||= crypto.randomUUID();
  const res = await fetch(portraitEndpoint + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Frame-Session": session,
      "Idempotency-Key": operation,
    },
    keepalive: path === "/forget",
    body: JSON.stringify(data),
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  const streaming =
    onPreview &&
    res.headers.get("content-type")?.includes("application/x-ndjson");
  const result = streaming
    ? await readSceneStream(res, onPreview)
    : await res.json().catch(() => ({}));
  const status = streaming ? result.status : res.status;
  if (!res.ok || status >= 400)
    throw new PortraitRequestError(
      typeof result?.error === "string"
        ? result.error
        : "服务暂时不可用，请稍后重试。",
      status,
    );
  return result;
}

export async function claudeReady(signal: AbortSignal) {
  if (!portraitEndpoint) return false;
  const res = await fetch(portraitEndpoint + "/claude/status", {
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  });
  return res.ok && (await res.json())?.configured === true;
}

function readReply(data: { reply?: unknown } | null) {
  if (
    typeof data?.reply !== "string" ||
    !data.reply.trim() ||
    data.reply.length > 900
  )
    throw new Error("未收到拍摄建议，请重试。");
  return data.reply;
}

export async function requestCoach(
  messages: string[],
  signal: AbortSignal,
  claude = false,
) {
  return readReply(
    await (claude
      ? request("/claude", { task: "chat", messages }, signal)
      : request("/chat", { messages }, signal)),
  );
}

export async function requestTasteTip(p: Profile, signal: AbortSignal) {
  const profile = {
    group: p.group,
    subject: p.subject,
    likes: p.likes,
    counts: looks.map((look) =>
      p.remember ? p.history.filter((x) => x === look).length : 0,
    ),
  };
  return readReply(
    await request("/claude", { task: "profile", profile }, signal),
  );
}

export async function requestCreativeTip(
  ticket: string,
  idea: number,
  task: "creative" | "review",
  signal: AbortSignal,
) {
  return readReply(await request("/claude", { task, ticket, idea }, signal));
}

export async function requestTasteOrder(
  ticket: string,
  ids: number[],
  signal: AbortSignal,
): Promise<number[]> {
  const order = (await request("/claude", { task: "rank", ticket }, signal))
    ?.order;
  if (
    !Array.isArray(order) ||
    order.length !== ids.length ||
    !ids.every((id) => order.includes(id))
  )
    throw new Error("排序未完成，已保留原有顺序。");
  return order;
}

export async function requestScene(
  photo: string,
  context: SceneContext,
  signal: AbortSignal,
  operation?: ReturnType<typeof crypto.randomUUID>,
  detailed = false,
  onPreview?: (preview: ScenePreview) => void,
) {
  const data = await request(
    "/scene",
    { photo, context, detailed, progressive: !!onPreview },
    signal,
    operation,
    onPreview,
  );
  if (!isSceneAnalysis(data?.analysis) || typeof data.ticket !== "string")
    throw new Error("现场分析不完整，请重试。");
  return {
    analysis: data.analysis,
    ticket: data.ticket as string,
    claudeAvailable: data.claudeAvailable === true,
  };
}

export async function forgetScene(ticket: string) {
  if (!ticket || !portraitEndpoint) return false;
  try {
    const data = await request(
      "/forget",
      { ticket },
      AbortSignal.timeout(8000),
    );
    return data?.cleared === true;
  } catch {
    return false;
  }
}

export async function requestMatches(
  ticket: string,
  candidates: string[],
  signal: AbortSignal,
) {
  const data = await request("/matches", { ticket, candidates }, signal);
  const matches: unknown = data?.matches;
  if (!isMatchList(matches, candidates.length))
    throw new Error("实拍比对没有完成，请重试。");
  return matches;
}

export async function requestPlan(
  photo: string,
  device: "phone" | "camera",
  equipment: string,
  signal: AbortSignal,
): Promise<{ plan: PortraitPlan; ticket: string }> {
  const data = await request("/plan", { photo, device, equipment }, signal);
  if (!isPortraitPlan(data?.plan) || typeof data.ticket !== "string")
    throw new Error("拍摄方案不完整，请重新生成。");
  return { plan: data.plan, ticket: data.ticket };
}

export async function requestReference(
  ticket: string,
  signal: AbortSignal,
  idea?: number,
): Promise<string> {
  const data = await request("/reference", { ticket, idea }, signal);
  if (
    typeof data?.image !== "string" ||
    !data.image.startsWith("data:image/jpeg;base64,/9j/")
  )
    throw new Error("参考成片格式无效，请重试。");
  return data.image;
}

export async function requestPose(photo: string, signal: AbortSignal) {
  const { estimate } = await request("/pose", { photo, consent: true }, signal);
  if (!validEstimate(estimate))
    throw Error("无法确认参考图动作，请手选相近姿势。");
  return estimate as {
    motion: import("./studio/poses/plan").Motion;
    x: number;
    y: number;
    size: number;
  };
}
