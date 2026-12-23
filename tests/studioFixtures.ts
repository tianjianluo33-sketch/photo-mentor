import sharp from "sharp";
import { randomUUID } from "node:crypto";
export async function jpeg(background = "#704544", width = 16, height = 12) {
  const raw = await sharp({
    create: { width, height, channels: 3, background },
  })
    .jpeg()
    .toBuffer();
  return "data:image/jpeg;base64," + raw.toString("base64");
}
const visitor = randomUUID();
export function requestHeaders(session = visitor, key = randomUUID()) {
  return {
    "Content-Type": "application/json",
    "X-Frame-Session": session,
    "Idempotency-Key": key,
  };
}
