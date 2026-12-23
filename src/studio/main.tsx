import { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Aperture,
  ChevronLeft,
  ArrowRight,
  ChevronDown,
  Send,
  RotateCcw,
  Check,
} from "lucide-react";
import { Taking } from "./Taking";
import type { Entry } from "./review";
import { framingKey } from "./framing/live";
import { ModelViewer } from "./poses/ModelScreen";
import {
  claudeReady,
  portraitEndpoint,
  requestCoach,
  requestTasteTip,
} from "../portraitClient";
import { Buddy } from "./buddy";
import { Weather, type WeatherState } from "./Weather";
import { Privacy } from "./Privacy";
import { cities } from "./sky";
import { SunsetHome, useDisplay } from "./Sunset";
import {
  readProfile,
  savePreferences,
  undoLearning,
  groups,
  defaults,
  subjects,
  recipes,
  priority,
  looks,
  type Profile,
} from "./vision";
import "./studio.css";
import "./sunset.css";

type Screen = Entry | "home" | "profile" | "weather" | "learn" | "buddy";
type Tone = "iris" | "rose" | "aqua";
export type Nav = (s: Screen) => void;
const key = "frame.studio.v1";
const choices: Tone[] = ["iris", "rose", "aqua"];
function read() {
  try {
    const raw = localStorage.getItem(key);
    const tone: Tone = JSON.parse(raw || "{}")?.tone;
    return {
      profile: readProfile(raw),
      tone: choices.includes(tone) ? tone : ("iris" as Tone),
    };
  } catch {
    return { profile: defaults, tone: "iris" as Tone };
  }
}
const topics = [
  {
    title: "避开抢镜的背景",
    action: "向旁边挪一步",
    text: "先沿着人物轮廓看一圈。头顶有树枝或立柱？手机横移一点，等它和人物错开再按快门。",
    why: "改变机位能改变近处人物和远处背景的相对位置。站在原地放大，重叠的地方通常还在。",
  },
  {
    title: "窗边的自然光",
    action: "让肩膀转向窗户",
    text: "站在窗户侧面，让她的脸稍微转向亮处。眼睛看向你，肩膀放松。",
    why: "侧面的柔光能给面部留下明暗层次。光太硬时，往室内退一点或用薄帘柔化直射光。",
  },
  {
    title: "给视线留出空间",
    action: "给前方多留一点空",
    text: "把人物放在一侧的三分线上，让她看向更空的一边。试试电影留白。",
    why: "视线会带着看照片的人移动。给视线前方留白，环境也会成为故事的一部分。",
  },
  {
    title: "稳住夜景",
    action: "找个支点",
    text: "让手肘靠在桌上，点亮处对焦。先拍一张，再轻轻降低曝光，对比灯牌的细节。",
    why: "画面偏暗时，手机可能延长曝光。减少晃动能缓解拖影，压低亮部可以保留灯光边缘。",
  },
];
function PortraitKit({ goto }: { goto: Nav }) {
  const [i, open] = useState(0);
  return (
    <div className="stack">
      <div className="lessonHero">
        <img src="./portrait-example/window-position.webp" alt="拍摄机位示例" />
        <img
          src="./portrait-example/window-pose.webp"
          alt="人物转肩与捧杯示例"
        />
      </div>
      <small>窗边人像 · 教学示例</small>
      {topics.map((it, j) => (
        <section key={it.title} className="lesson">
          <button
            aria-expanded={i === j}
            onClick={() => open(i === j ? -1 : j)}
          >
            <b>{it.title}</b>
            <ChevronDown size={17} />
          </button>
          {i === j && (
            <>
              <p>{it.text}</p>
              <p>{it.why}</p>
            </>
          )}
        </section>
      ))}
      <button className="primary" onClick={() => goto("sample")}>
        用样片试一次 <ArrowRight size={17} />
      </button>
    </div>
  );
}
function assistantTip(p: Profile) {
  const fav = recipes[priority(p)[0]].name;
  if (p.history.length || p.likes.length)
    return (
      "你喜欢「" +
      fav +
      "」。" +
      (p.subject === "人像"
        ? "先看远处，等转头那一瞬间再拍。"
        : "再试试低一点的机位，让前景多留一层。")
    );
  if (p.subject === "风景" || p.group === "旅行游客")
    return "出发前，先看看太阳从哪边落下。可以在光线里预览目的地的日落方向。";
  if (p.subject === "静物")
    return "把桌上的小主角挪到窗边，关掉头顶灯，看看它的影子。";
  return "窗边拍人像，先看向窗外。等对方转头看你，刚好按下快门。";
}
function Talk({ p, tone, goto }: { p: Profile; tone: Tone; goto: Nav }) {
  const [lines, set] = useState<string[]>([]);
  const [available, offerClaude] = useState(false);
  const [provider, choose] = useState<"openai" | "claude" | null>(null);
  const claude = provider ? provider === "claude" : available;
  const hasTaste =
    p.ready || p.likes.length > 0 || (p.remember && p.history.length > 0);
  const [msg, type] = useState("");
  const [sending, showQuestion] = useState("");
  const [error, report] = useState("");
  const pending = useRef<AbortController | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const check = new AbortController();
    claudeReady(check.signal)
      .then((ready) => {
        if (!check.signal.aborted) offerClaude(ready);
      })
      .catch(() => {
        /* An older or offline server still supports the original flow. */
      });
    return () => {
      check.abort();
      pending.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, sending]);
  function localTip(s: string) {
    return /自然|表情|摆|动作|紧张|笑/.test(s)
      ? "让她朝你走两步，低头理一下袖口，再抬眼看你。别急着喊笑，抬眼那一下就挺好。"
      : /构图|树|背景|乱|路灯/.test(s)
        ? "先看头顶有没有东西来抢镜。你往旁边挪一点，等背景的线条离开头顶再拍。"
        : /夜|暗|糊/.test(s)
          ? topics[3].text
          : /日落|天气|方向|风景/.test(s)
            ? "在「天气与光线」选城市，拖到日落前。找一处面向太阳落下方向、前景开阔的位置。"
            : /光|窗/.test(s)
              ? topics[1].text
              : /滤镜|喜欢|偏好|风格/.test(s)
                ? assistantTip(p)
                : "我现在能聊窗边光线、构图、表情和夜景。在创意拍摄中选一张现场照，还能分析机位、找参考图。";
  }
  async function reply(q: string, taste = false) {
    const s = q.trim();
    if (!s || pending.current) return;
    if (!taste) type("");
    if (!portraitEndpoint) {
      set([...lines, s, localTip(s)].slice(-10));
      return;
    }
    // Pin the recipient so that a late status response cannot transfer a conversation.
    choose(claude ? "claude" : "openai");
    const controller = new AbortController();
    pending.current = controller;
    showQuestion(s);
    report("");
    try {
      const answer = taste
        ? await requestTasteTip(p, controller.signal)
        : await requestCoach(
            [...lines.slice(-4), s],
            controller.signal,
            claude,
          );
      if (!controller.signal.aborted) set([...lines, s, answer].slice(-10));
    } catch (err) {
      if (controller.signal.aborted) return;
      if (!taste) type(s);
      report(
        err instanceof TypeError
          ? "暂时连不上拍摄伙伴，请检查网络后重试。"
          : err instanceof Error
            ? err.message
            : "暂时无法回复，请重试。",
      );
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) showQuestion("");
    }
  }
  return (
    <div className="stack">
      <div className="tip">
        <Buddy tone={tone} mood="wink" />
        <p>{assistantTip(p)}</p>
      </div>
      <div ref={box} className="talk" aria-live="polite">
        {lines.map((s, i) => (
          <p key={i}>{s}</p>
        ))}
        {sending && (
          <>
            <p>{sending}</p>
            <p role="status">正在想拍法…</p>
          </>
        )}
      </div>
      {error && <small role="alert">{error}</small>}
      {available && (
        <div className="row between">
          <strong>{claude ? "Claude" : "OpenAI"}</strong>
          <button
            className="link"
            disabled={!!sending}
            onClick={() => {
              set([]);
              report("");
              choose(claude ? "openai" : "claude");
            }}
          >
            {lines.length > 0 ? "清空对话并切换到 " : "切换到 "}
            {claude ? "OpenAI" : "Claude"}
          </button>
        </div>
      )}
      <div className="chips row">
        {["她不爱摆姿势", "背景很乱", "夜景拍糊了", "拍日落"].map((v) => (
          <button
            key={v}
            disabled={!!sending}
            onClick={() => (portraitEndpoint ? type(v) : reply(v))}
          >
            {v}
          </button>
        ))}
      </div>
      {claude && hasTaste && (
        <div>
          <button
            className="link"
            disabled={!!sending}
            onClick={() => reply("按我的偏好推荐拍法", true)}
          >
            按我的偏好推荐拍法
          </button>
          <small>
            {" "}
            · 仅点此项时向 Claude 发送用户类型、题材、喜欢的风格和近期风格次数。
          </small>
        </div>
      )}
      <Privacy />
      <small id="talkNotice">
        {portraitEndpoint
          ? `点击发送会把问题和最近两轮文字发给 ${claude ? "Claude（Anthropic）" : "OpenAI"}，消耗 AI 额度。不发送照片，离开此页清空对话。`
          : "本机提示库 · 按关键词给建议，对话离开后清空。"}
      </small>
      <form
        className="row field"
        onSubmit={(e) => {
          e.preventDefault();
          reply(msg);
        }}
      >
        <input
          aria-label="拍摄问题"
          aria-describedby="talkNotice"
          disabled={!!sending}
          placeholder="告诉我拍摄难题"
          value={msg}
          maxLength={180}
          onChange={(e) => type(e.target.value)}
        />
        <button aria-label="发送" disabled={!!sending || !msg.trim()}>
          <Send size={18} />
        </button>
      </form>
      <div className="row actions">
        <button className="soft" onClick={() => goto("weather")}>
          天气与光线
        </button>
        <button className="primary" onClick={() => goto("creative")}>
          带我拍 <ArrowRight size={16} />
        </button>
      </div>
    </div>
  );
}
function Preferences({
  p,
  tone,
  appearance,
  save,
  clear,
}: {
  p: Profile;
  tone: Tone;
  appearance: React.ReactNode;
  save: (p: Profile, t: Tone) => void;
  clear: () => void;
}) {
  const [x, set] = useState(p),
    [t, tint] = useState(tone),
    [confirm, ask] = useState(false);
  return (
    <div className="stack prefs">
      {appearance}
      <div className="tip">
        <Buddy tone={t} mood="happy" />
        <p>你负责挑喜欢的。下次拍照，我会把常用的风格往前排。</p>
      </div>
      <b>平时怎么拍？</b>
      <div className="chips row">
        {groups.map((g) => (
          <button
            key={g}
            aria-pressed={x.group === g}
            onClick={() => set({ ...x, group: g })}
          >
            {g}
          </button>
        ))}
      </div>
      <b>最常拍什么？</b>
      {x.checkSubject && (
        <small role="status">
          旧版可能把一次跟拍当成了你的常拍题材。请核对后保存偏好。
        </small>
      )}
      <div className="chips row">
        {subjects.map((s) => (
          <button
            key={s}
            aria-pressed={x.subject === s}
            onClick={() => set({ ...x, subject: s })}
          >
            {s}
          </button>
        ))}
      </div>
      <b>喜欢的风格 · 可多选</b>
      <div className="chips row">
        {looks.map((k) => (
          <button
            key={k}
            aria-pressed={x.likes.includes(k)}
            onClick={() =>
              set({
                ...x,
                likes: x.likes.includes(k)
                  ? x.likes.filter((i) => i !== k)
                  : [...x.likes, k],
              })
            }
          >
            {recipes[k].name}
          </button>
        ))}
      </div>
      <b>参考图怎么展示？</b>
      <div className="chips row">
        {(["智能", "并排", "大图"] as const).map((v) => (
          <button
            key={v}
            aria-pressed={v === x.layout}
            onClick={() => set({ ...x, layout: v })}
          >
            {v}
          </button>
        ))}
      </div>
      <small>
        AI
        会参考你喜欢和常用的风格。智能模式下，最近四次有三次选了首选风格，就优先展示大图。
      </small>
      <div className="row between">
        <b>伙伴配色</b>
        <div className="row">
          {choices.map((c, i) => (
            <button
              className={"dot " + c}
              key={c}
              aria-pressed={t === c}
              aria-label={["鸢尾紫", "樱花粉", "海洋蓝"][i]}
              onClick={() => tint(c)}
            >
              {t === c && <Check size={16} />}
            </button>
          ))}
        </div>
      </div>
      <label>
        <input
          type="checkbox"
          checked={x.remember}
          onChange={(e) => set({ ...x, remember: e.target.checked })}
        />
        学习拍摄偏好
      </label>
      <small>
        只在本机保留最近 15
        次确认保存的风格与跟拍题材。手选题材不会被学习记录改写。关闭并保存将删除学习记录。
      </small>
      {x.remember && x.history.length > 0 && (
        <details className="historyNote">
          <summary>查看学习记录（{x.history.length} 次）</summary>
          <ol>
            {x.history.map((look, i) => (
              <li key={i}>
                {recipes[look].name} · {x.recentSubjects[i] ?? "未标记题材"}
              </li>
            ))}
          </ol>
          <button className="link" onClick={() => set(undoLearning(x))}>
            撤回最近一次学习
          </button>
          <small>保存偏好后生效</small>
        </details>
      )}
      <label>
        <input
          type="checkbox"
          checked={x.quiet}
          onChange={(e) => set({ ...x, quiet: e.target.checked })}
        />
        安静模式，收起主动建议
      </label>
      <button className="primary" onClick={() => save(savePreferences(x), t)}>
        保存偏好
      </button>
      <button
        className="link"
        onClick={() => {
          if (confirm) clear();
          else ask(true);
        }}
      >
        <RotateCcw size={15} />
        {confirm ? "再点一次重置拍摄偏好、学习记录和智能取景" : "重置偏好"}
      </button>
      <small>重置将保留明暗外观和首页动效设置。</small>
      <Privacy />
    </div>
  );
}
function Studio() {
  const { dark, moving, controls } = useDisplay();
  const [weather, changeWeather] = useState<WeatherState>({ place: cities[0] });
  const [now, set] = useState<Screen>(() =>
    new URLSearchParams(location.search).get("camera") === "outline"
      ? "guide"
      : "home",
  );
  const [{ profile: p, tone }, replace] = useState(read);
  const [warning, warn] = useState("");
  const [rev, change] = useState(0);
  function goto(page: Screen) {
    set(page);
    window.scrollTo(0, 0);
  }
  function store(profile: Profile, c = tone) {
    replace({ profile, tone: c });
    try {
      localStorage.setItem(key, JSON.stringify({ ...profile, tone: c }));
      warn("");
    } catch {
      warn("本机存储不可用，偏好仅在当前页面生效。");
    }
  }
  function clear() {
    try {
      localStorage.removeItem(key);
      localStorage.removeItem(framingKey);
    } catch {
      warn("浏览器阻止清理存储，请检查权限。");
      return;
    }
    replace({ profile: defaults, tone: "iris" });
    change((v) => v + 1);
    goto("home");
  }
  useEffect(() => {
    function esc(e: KeyboardEvent) {
      if (
        e.key === "Escape" &&
        now !== "home" &&
        ["weather", "profile", "buddy", "learn"].includes(now)
      )
        goto("home");
    }
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [now]);
  const title =
    now === "profile"
      ? "拍摄偏好"
      : now === "weather"
        ? "天气与光线"
        : now === "buddy"
          ? "拍摄伙伴"
          : now === "learn"
            ? "摄影练习"
            : "";
  return (
    <main data-tone={tone} className={now === "home" ? "sun-main" : undefined}>
      {warning && <p role="alert">{warning}</p>}
      {now === "home" ? (
        <SunsetHome
          goto={goto}
          dark={dark}
          moving={moving}
          weather={weather}
          tip={
            p.quiet
              ? undefined
              : p.ready || p.history.length
                ? assistantTip(p)
                : "试试侧逆光，让发丝透出暖光。"
          }
        />
      ) : title ? (
        <section className="inner">
          <div className="row between bar">
            <button
              className="icon"
              aria-label="回首页"
              onClick={() => goto("home")}
            >
              <ChevronLeft />
            </button>
            <strong>{title}</strong>
            <Aperture className="stamp" />
          </div>
          {now === "profile" ? (
            <Preferences
              key={rev}
              appearance={controls}
              p={p}
              tone={tone}
              save={(x, c) => {
                store(x, c);
                goto("home");
              }}
              clear={clear}
            />
          ) : now === "weather" ? (
            <Weather weather={weather} changeWeather={changeWeather} />
          ) : now === "learn" ? (
            <PortraitKit goto={goto} />
          ) : (
            <Talk p={p} tone={tone} goto={goto} />
          )}
        </section>
      ) : (
        <Taking
          how={now as Entry}
          weather={weather}
          changeWeather={changeWeather}
          profile={p}
          tone={tone}
          update={store}
          exit={() => goto("home")}
        />
      )}
    </main>
  );
}
const root = createRoot(document.getElementById("studio")!);
function renderScreen() {
  const viewerId = new URLSearchParams(location.hash.slice(1)).get("model");
  root.render(
    viewerId === null ? (
      <Studio />
    ) : (
      <ModelViewer key={viewerId} id={viewerId} />
    ),
  );
}
window.addEventListener("hashchange", renderScreen);
renderScreen();
