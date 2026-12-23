import { useEffect, useRef, useState } from "react";
import { requestCreativeTip, requestTasteOrder } from "../portraitClient";

// Only explicit clicks can spend a call. A changed ticket unmounts these controls.
function useClaudeAction() {
  const controller = useRef<AbortController | null>(null);
  const [pending, wait] = useState(false);
  const [error, report] = useState("");
  useEffect(() => () => controller.current?.abort(), []);
  async function run<T>(
    request: (s: AbortSignal) => Promise<T>,
    accept: (value: T) => void,
  ) {
    if (controller.current) return;
    const task = (controller.current = new AbortController());
    wait(true);
    report("");
    try {
      const value = await request(task.signal);
      if (!task.signal.aborted) accept(value);
    } catch (err) {
      if (!task.signal.aborted)
        report(
          err instanceof Error && !(err instanceof TypeError)
            ? err.message
            : "暂时连不上 Claude，原有结果仍可使用。",
        );
    } finally {
      controller.current = null;
      if (!task.signal.aborted) wait(false);
    }
  }
  return { run, pending, error };
}

export function ClaudeIdeas({
  ticket,
  selected,
}: {
  ticket: string;
  selected: number;
}) {
  const { run, pending, error } = useClaudeAction();
  const [answers, save] = useState<Record<string, string>>({});
  const tasks = [
    ["creative", "补充创意"],
    ["review", "复核方案"],
  ] as const;
  return (
    <div className="stack">
      <small>
        点击后将本方案的文字、现场描述和风格偏好发给 Claude，消耗 AI
        额度，不发送照片。
      </small>
      <div className="row chips">
        {tasks.map(([task, label]) => {
          const key = selected + task;
          return (
            <button
              key={task}
              disabled={pending || !!answers[key]}
              onClick={() =>
                run(
                  (signal) =>
                    requestCreativeTip(ticket, selected, task, signal),
                  (text) => save((current) => ({ ...current, [key]: text })),
                )
              }
            >
              {label}
            </button>
          );
        })}
      </div>
      {pending && <small role="status">Claude 正在思考…</small>}
      {error && <small role="alert">{error}</small>}
      {tasks.map(
        ([task, label]) =>
          answers[selected + task] && (
            <p key={task}>
              <b>{label} · </b>
              {answers[selected + task]}
            </p>
          ),
      )}
    </div>
  );
}

export function ClaudeRank({
  ticket,
  ids,
  onOrder,
}: {
  ticket: string;
  ids: number[];
  onOrder: (order: number[]) => void;
}) {
  const { run, pending, error } = useClaudeAction();
  return (
    <div>
      <button
        className="link"
        disabled={pending}
        onClick={() =>
          run((signal) => requestTasteOrder(ticket, ids, signal), onOrder)
        }
      >
        {pending ? "正在按偏好整理…" : "请 Claude 按偏好排序"}
      </button>
      <small> · 发送候选文字和风格偏好，消耗 AI 额度，不发送图片。</small>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
