import type { Direction } from "./directions.ts";

export type SpeechState = {
  cue: Direction;
  index: number;
  total: number;
  status: "loading" | "speaking" | "rest" | "paused" | "error";
  system: boolean;
};

// One time-indexed track of AI-synthesized Mandarin cues. No camera, mic,
// user text or API credentials are involved in playing the selected sequence.
export function narrate(
  lines: Direction[],
  url: string,
  update: (state?: SpeechState) => void,
) {
  let position = 0;
  let generation = 0;
  let closed = false;
  let system = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let source: AudioBufferSourceNode | undefined;
  let utterance: SpeechSynthesisUtterance | undefined;
  let context: AudioContext | undefined;
  let track: Promise<AudioBuffer> | undefined;
  const controller = new AbortController();

  function report(status: SpeechState["status"]) {
    update({
      cue: lines[position],
      index: position,
      total: lines.length,
      status,
      system,
    });
  }

  function clear() {
    // Invalidate old fetches, end events, timers and speech errors first.
    ++generation;
    clearTimeout(timer);
    if (source) {
      source.onended = null;
      source.stop();
      source.disconnect();
      source = undefined;
    }
    if (utterance) {
      utterance.onend = utterance.onerror = null;
      utterance = undefined;
      window.speechSynthesis.cancel();
    }
  }
  function stop() {
    if (closed) return;
    closed = true;
    clear();
    controller.abort();
    if (context) void context.close().catch(() => {});
    update();
  }
  function pause() {
    if (closed) return;
    clear();
    report("paused");
  }

  function play(index: number) {
    if (closed) return;
    if (index >= lines.length) return stop();
    clear();
    position = index;
    const current = generation;
    const cue = lines[index];
    const active = () => current === generation;
    function finish() {
      if (!active()) return;
      source?.disconnect();
      source = undefined;
      utterance = undefined;
      clearTimeout(timer);
      report("rest");
      timer = setTimeout(
        () => {
          if (active()) play(index + 1);
        },
        cue.id === "intro" ? 400 : cue.id === "hold" ? 2200 : 1450,
      );
    }
    function error() {
      if (!active()) return;
      clear();
      report("error");
    }
    function fallback() {
      if (!active()) return;
      system = true;
      clearTimeout(timer);
      try {
        const synth = window.speechSynthesis;
        if (!synth || !window.SpeechSynthesisUtterance) return error();
        const speech = new SpeechSynthesisUtterance(cue.text);
        speech.lang = "zh-CN";
        const voices = synth
          .getVoices()
          .filter(
            (v) =>
              /^(zh[-_]?(CN|Hans)?|cmn)(-|$)/i.test(v.lang) &&
              !/HK|TW|yue/i.test(v.lang),
          );
        speech.voice = voices.find((v) => v.localService) ?? voices[0] ?? null;
        speech.rate = 0.94;
        speech.onend = finish;
        speech.onerror = error;
        utterance = speech;
        report("speaking");
        timer = setTimeout(error, 10500);
        synth.speak(speech);
      } catch {
        error();
      }
    }
    if (system || !window.AudioContext) return fallback();
    report("loading");
    // Resume synchronously from the button gesture, before fetching the track.
    try {
      const ctx = (context ??= new AudioContext());
      track ??= fetch(url, { signal: controller.signal })
        .then((r) => {
          if (!r.ok) throw Error("voice");
          return r.arrayBuffer();
        })
        .then((bytes) => ctx.decodeAudioData(bytes));
      timer = setTimeout(fallback, 7000);
      void Promise.all([ctx.resume(), track])
        .then(([, buffer]) => {
          if (!active() || system) return;
          if (
            ctx.state !== "running" ||
            buffer.duration < cue.start + cue.duration - 0.05
          )
            return fallback();
          clearTimeout(timer);
          const node = ctx.createBufferSource();
          node.buffer = buffer;
          node.connect(ctx.destination);
          node.onended = finish;
          node.start(0, cue.start, cue.duration);
          source = node;
          report("speaking");
          timer = setTimeout(error, cue.duration * 1000 + 2500);
        })
        .catch(() => {
          if (!system) fallback();
        });
    } catch {
      fallback();
    }
  }
  play(0);
  return {
    stop,
    pause,
    repeat: () => play(position),
    next: () => play(position + 1),
  };
}

export type Narrator = ReturnType<typeof narrate>;
