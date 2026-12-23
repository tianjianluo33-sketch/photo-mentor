import { useEffect, useRef, useState } from "react";
import { portraitEndpoint } from "../../portraitClient";
import { isModelFrame, type ModelFrame } from "./modelGuide";

type Room = { id: string; writer: string };
const idPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export const canPair = !!portraitEndpoint && location.protocol !== "file:";
function viewerLink(id: string) {
  const url = new URL("./studio.html", location.href);
  url.searchParams.set("v", "model1");
  url.hash = "model=" + id;
  return url.href;
}
class Ended extends Error {}
async function relay(data: object, parent?: AbortSignal, timeout = 6500) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeout);
  try {
    const res = await fetch(portraitEndpoint + "/model-screen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
      signal: controller.signal,
      keepalive: !parent,
      referrerPolicy: "no-referrer",
    });
    if (res.status === 410) throw new Ended();
    if (!res.ok) throw Error();
    return await res.json();
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", abort);
  }
}
function release(room: Room) {
  void relay({ action: "end", ...room }).catch(() => {});
}

// Closing the preview keeps the link alive. Only the phone taking the
// picture holds the writer capability; it never goes in the QR or storage.
export function useShare(frame: ModelFrame | undefined, enabled: boolean) {
  const [room, setRoom] = useState<Room>();
  const [state, set] = useState<
    "opening" | "waiting" | "connected" | "retrying" | "expired" | "failed"
  >("opening");
  const [round, retry] = useState(0);
  const latest = useRef(frame);
  latest.current = frame;
  const seq = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    let done = false,
      session: Room | undefined;
    set("opening");
    void relay({ action: "create", frame: latest.current }, undefined, 45000)
      .then((pair: Room) => {
        if (!idPattern.test(pair.id) || !idPattern.test(pair.writer))
          throw Error();
        if (done) {
          release(pair);
          return;
        }
        session = pair;
        setRoom(pair);
        set("waiting");
      })
      .catch(() => {
        if (!done) set("failed");
      });
    function end() {
      done = true;
      if (session) release(session);
      session = undefined;
    }
    window.addEventListener("pagehide", end);
    return () => {
      window.removeEventListener("pagehide", end);
      end();
      setRoom(undefined);
    };
  }, [enabled, round]);
  useEffect(() => {
    if (!enabled || !room || !frame) return;
    const controller = new AbortController();
    let timer: number;
    async function send() {
      const signal = controller.signal;
      let delay = 2300;
      try {
        const { connected } = await relay(
          { action: "update", ...room, seq: ++seq.current, frame },
          signal,
        );
        if (!signal.aborted) set(connected ? "connected" : "waiting");
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof Ended) {
          setRoom(undefined);
          set("expired");
          return;
        }
        set("retrying");
        delay = 3500;
      }
      if (!signal.aborted) timer = window.setTimeout(send, delay);
    }
    void send();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [room, frame, enabled]);
  return {
    link:
      room && enabled && state !== "expired" ? viewerLink(room.id) : undefined,
    state,
    retry: () => retry((v) => v + 1),
  };
}

export function useViewer(id: string) {
  const [frame, show] = useState<ModelFrame>();
  const [status, set] = useState("正在连接拍摄端…");
  useEffect(() => {
    if (!idPattern.test(id) || !canPair) {
      set("链接无效，请重新扫码");
      return;
    }
    let timer: number,
      seq = -1,
      ended = false,
      watching = false;
    const controller = new AbortController();
    const signal = controller.signal;
    async function watch() {
      if (watching || ended) return;
      watching = true;
      let delay = 1200;
      try {
        const update = await relay({ action: "watch", id }, signal);
        if (signal.aborted) return;
        if (!isModelFrame(update.frame)) throw Error();
        if (update.seq > seq) {
          seq = update.seq;
          show((prev) =>
            JSON.stringify(prev) === JSON.stringify(update.frame)
              ? prev
              : update.frame,
          );
        }
        set(update.paused ? "拍摄端已暂停" : "");
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof Ended) {
          ended = true;
          show(undefined);
          set("带拍已结束，请重新扫码");
          return;
        }
        set("网络不稳定，正在重连…");
        delay = 3300;
      } finally {
        watching = false;
      }
      if (!signal.aborted && !document.hidden)
        timer = window.setTimeout(watch, delay);
    }
    function refresh() {
      clearTimeout(timer);
      if (!document.hidden && !ended) void watch();
    }
    document.addEventListener("visibilitychange", refresh);
    void watch();
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [id]);
  return { frame, status };
}
