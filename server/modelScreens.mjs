import { randomUUID } from "node:crypto";
import { isModelFrame } from "../src/studio/poses/modelGuide.ts";

// Single-instance, in-memory relay. Read and write capabilities are independent.
// The viewer can only receive an abstract rig and allowlisted cue codes.
export function modelScreens(now, fail) {
  const rooms = new Map();
  const rate = new Map();
  function clean() {
    const time = now();
    for (const [id, r] of rooms)
      if (time >= r.until || time - r.updated >= 75000) rooms.delete(id);
    for (const [ip, r] of rate) if (time >= r.until) rate.delete(ip);
  }
  function handle(data, ip) {
    clean();
    const time = now();
    const { action, id, writer, seq, frame } = data ?? {};
    const busy = () => fail(429, "模特屏连接较多，请稍后再试。");
    if (rate.size >= 1000 && !rate.has(ip)) throw busy();
    const limit = rate.get(ip) ?? { until: time + 60000, calls: 0, creates: 0 };
    rate.set(ip, limit);
    if (++limit.calls > 300) throw busy();
    if (action === "create") {
      if (++limit.creates > 12 || rooms.size >= 200) throw busy();
      if (!isModelFrame(frame)) throw fail(400, "动作数据无效。");
      const id = randomUUID(),
        writer = randomUUID();
      rooms.set(id, {
        writer,
        frame,
        seq: 0,
        until: time + 1200000,
        updated: time,
      });
      return { id, writer };
    }
    const room = rooms.get(id);
    if (!room) throw fail(410, "这次带拍已结束，请重新扫码。");
    if (action === "watch") {
      room.seen = time;
      return {
        frame: room.frame,
        seq: room.seq,
        paused: time - room.updated > 16000,
      };
    }
    if (writer !== room.writer) throw fail(403, "只能由拍摄端操作。");
    if (action === "end") {
      rooms.delete(id);
      return { ended: true };
    }
    if (
      action !== "update" ||
      !Number.isSafeInteger(seq) ||
      seq < 1 ||
      !isModelFrame(frame)
    )
      throw fail(400, "动作数据无效。");
    if (seq > room.seq) Object.assign(room, { frame, seq, updated: time });
    return { connected: room.seen !== undefined && time - room.seen < 9000 };
  }
  return { clean, handle };
}
