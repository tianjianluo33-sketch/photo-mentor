import { createClient } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const day = 86_400_000;
const positive = (value, name) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1)
    throw new Error(name + " must be a positive integer");
  return n;
};

// One write batch, so two instances cannot both spend the last slot.
// Only operation digests and counters go to this store. No image, IP,
// session token, conversation, ticket, or user profile belongs here.
export function createUsage(env, fail, log, now, ephemeral = false) {
  const limit = positive(
    env.PORTRAIT_DAILY_CALLS ?? 24,
    "PORTRAIT_DAILY_CALLS",
  );
  const enabled = env.PORTRAIT_AI_ENABLED !== "false";
  const useCosts = !!(
    env.PORTRAIT_DAILY_BUDGET_CENTS || env.PORTRAIT_MAX_CALL_CENTS
  );
  const budget = useCosts
    ? positive(env.PORTRAIT_DAILY_BUDGET_CENTS, "PORTRAIT_DAILY_BUDGET_CENTS")
    : Number.MAX_SAFE_INTEGER;
  const unit = useCosts
    ? positive(env.PORTRAIT_MAX_CALL_CENTS, "PORTRAIT_MAX_CALL_CENTS")
    : 0;
  if (!Number.isSafeInteger(limit * unit)) throw Error("Invalid budget");
  const url =
    env.PORTRAIT_USAGE_URL ||
    (ephemeral ? "file::memory:" : "file:.local/frame-usage.db");
  if (!env.PORTRAIT_USAGE_URL && !ephemeral)
    mkdirSync(".local", { recursive: true });
  if (env.RENDER && url.startsWith("file:"))
    log({ event: "usage_store_ephemeral" });
  if (!useCosts && !ephemeral) log({ event: "usage_count_only" });
  const db = createClient({
    url,
    authToken: env.PORTRAIT_USAGE_TOKEN || undefined,
  });
  const init = [
    "CREATE TABLE IF NOT EXISTS frame_usage (op TEXT PRIMARY KEY, stamp INTEGER NOT NULL, kind TEXT NOT NULL, slots INTEGER NOT NULL, cents INTEGER NOT NULL, lease INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS frame_controls (id INTEGER PRIMARY KEY, paused INTEGER NOT NULL)",
  ];
  let ready;
  async function write(statements) {
    try {
      ready ??= db.batch(init, "write");
      await ready;
      return await db.batch(statements, "write");
    } catch {
      ready = undefined;
      log({ event: "usage_store_unavailable" });
      throw fail(503, "暂时无法确认 AI 额度，仍可使用本机拍摄。");
    }
  }
  const pauseQuery =
    "SELECT COALESCE((SELECT paused FROM frame_controls WHERE id=1),0) AS paused";
  const totals =
    "SELECT coalesce(sum(slots),0) AS slots, coalesce(sum(cents),0) AS cents FROM frame_usage";
  const pausedError = () =>
    fail(503, "云端 AI 已暂停，可继续本机拍照、调色或使用样片。");
  const purge = (t) => ({
    sql: "DELETE FROM frame_usage WHERE stamp<=?",
    args: [t - day],
  });
  return {
    async paused() {
      return !enabled || !!(await write([pauseQuery]))[0].rows[0].paused;
    },
    async setPaused(value) {
      await write([
        {
          sql: "INSERT OR REPLACE INTO frame_controls(id,paused) VALUES(1,?)",
          args: [Number(value)],
        },
      ]);
    },
    async cleanup() {
      if (ready) await write([purge(now())]);
    },
    async reserve(operation, kind, slots = 1, retry = false) {
      if (!enabled) throw pausedError();
      const op = createHash("sha256")
        .update(operation + (retry ? "/retry" : ""))
        .digest("hex");
      const t = now();
      const cents = slots * unit;
      const [_, control, seen, active, insert, summary] = await write([
        purge(t),
        pauseQuery,
        { sql: "SELECT 1 FROM frame_usage WHERE op=?", args: [op] },
        {
          sql: "SELECT count(*) AS active FROM frame_usage WHERE lease>?",
          args: [t],
        },
        {
          sql: `INSERT INTO frame_usage (op,stamp,kind,slots,cents,lease)
                SELECT ?,?,?,?,?,? FROM (${totals})
                WHERE slots+?<=? AND cents+?<=?
                  AND NOT EXISTS(SELECT 1 FROM frame_controls WHERE paused=1)
                  AND (?=1 OR (SELECT count(*) FROM frame_usage WHERE lease>?)<3)
                ON CONFLICT(op) DO NOTHING`,
          args: [
            op,
            t,
            kind,
            slots,
            cents,
            retry ? 0 : t + 300000,
            slots,
            limit,
            cents,
            budget,
            Number(retry),
            t,
          ],
        },
        totals,
      ]);
      if (control.rows[0].paused) throw pausedError();
      if (seen.rows.length) throw fail(409, "该操作已提交，请勿重复发送。");
      if (!retry && active.rows[0].active >= 3)
        throw fail(429, "当前请求较多，请稍后再试。");
      const usage = summary.rows[0];
      if (!insert.rowsAffected) {
        log({ event: "usage_blocked", ...usage });
        throw fail(429, "今日 AI 体验额度已用完，仍可本机拍照或使用样片。");
      }
      const ratio = Math.max(usage.slots / limit, usage.cents / budget);
      if (ratio >= 0.8)
        log({ event: ratio >= 1 ? "usage_limit" : "usage_warning", ...usage });
      return op;
    },
    async release(op) {
      if (!op) return;
      try {
        await write([
          { sql: "UPDATE frame_usage SET lease=0 WHERE op=?", args: [op] },
        ]);
      } catch {
        /* The lease expires without refunding any potentially billed work. */
      }
    },
    close() {
      db.close();
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const action = process.argv[2];
  if (!["pause", "resume", "status"].includes(action))
    throw Error("Use pause, resume or status");
  const usage = createUsage(
    process.env,
    (_, msg) => Error(msg),
    (x) => console.warn(x.event),
    Date.now,
  );
  try {
    if (action !== "status") await usage.setPaused(action === "pause");
    console.log(
      (await usage.paused()) ? "Cloud AI paused" : "Cloud AI enabled",
    );
  } finally {
    usage.close();
  }
}
