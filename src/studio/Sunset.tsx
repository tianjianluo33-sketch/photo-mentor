import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Aperture,
  ArrowUpRight,
  BookOpen,
  Camera,
  ChevronRight,
  CloudSun,
  Ellipsis,
  Image,
  MessageCircleMore,
  Moon,
  Scan,
  SlidersHorizontal,
  Sparkle,
  Sun,
  X,
} from "lucide-react";
import { clock, forecastHour, sunDay } from "./sky";
import type { WeatherState } from "./Weather";
import type { Nav } from "./main";

const displayKey = "frame.studio.display.v1";
const modes = ["system", "light", "dark"] as const;
type Mode = (typeof modes)[number];
type Display = { mode: Mode; flow: boolean };
function readDisplay(): Display {
  try {
    const saved = JSON.parse(localStorage.getItem(displayKey) || "{}");
    return {
      mode: modes.includes(saved.mode) ? saved.mode : "system",
      flow: saved.flow !== false,
    };
  } catch {
    return { mode: "system", flow: true };
  }
}

function useMedia(query: string) {
  const [media] = useState(() => matchMedia(query));
  const [matches, update] = useState(media.matches);
  useEffect(() => {
    const sync = () => update(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [media]);
  return matches;
}

export function useDisplay() {
  const [display, set] = useState(readDisplay);
  const night = useMedia("(prefers-color-scheme: dark)");
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const dark = display.mode === "system" ? night : display.mode === "dark";
  const [temporary, warn] = useState(false);
  useLayoutEffect(() => {
    document.documentElement.dataset.appearance = dark ? "dark" : "light";
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#1a1615" : "#fffdfc");
  }, [dark]);
  function change(next: Display) {
    set(next);
    try {
      localStorage.setItem(displayKey, JSON.stringify(next));
      warn(false);
    } catch {
      warn(true);
    }
  }
  return {
    moving: display.flow && !reduced,
    dark,
    controls: (
      <div className="sun-display">
        <b>外观</b>
        <div className="tabs" role="group" aria-label="外观">
          {modes.map((mode, i) => (
            <button
              key={mode}
              aria-pressed={mode === display.mode}
              onClick={() => change({ ...display, mode })}
            >
              {mode === "dark" ? (
                <Moon size={16} />
              ) : mode === "light" ? (
                <Sun size={16} />
              ) : null}
              {["跟随系统", "日间", "夜间"][i]}
            </button>
          ))}
        </div>
        <label>
          <input
            type="checkbox"
            checked={display.flow && !reduced}
            disabled={reduced}
            onChange={(e) => change({ ...display, flow: e.target.checked })}
          />
          首页流光
          {reduced && <small>系统已开启减少动态效果</small>}
        </label>
        {temporary && <small>本机存储不可用，外观仅在本次打开时生效。</small>}
      </div>
    ),
  };
}

// Sample the approved three-layer path once. The compositor interpolates the
// transforms instead of running a React or JavaScript loop on every frame.
function lightFrames(layer: number, dark: boolean) {
  const offset = [-0.88, -0.39, 0][layer];
  const weight = (dark ? [0.36, 0.35, 0.47] : [0.23, 0.29, 0.46])[layer];
  const corner = (a: number) =>
    (1.12 * Math.sin(a) + 0.12 * Math.sin(3 * a)) / 1.002;
  return Array.from({ length: 121 }, (_, i) => {
    const t = (0.105 + i / 120) * 2 * Math.PI;
    const a = t + offset + 0.1 * Math.sin(2 * t + layer * 0.85);
    const x =
      50 + [39, 43, 50][layer] * corner(a) + 3 * Math.sin(3 * a + layer * 0.55);
    const y =
      48 -
      [44, 45, 44][layer] * corner(a + Math.PI / 2) +
      3 * Math.sin(2 * a - 0.5);
    const w = 1 + 0.18 * Math.sin(2 * t + layer * 2) + 0.09 * Math.cos(3 * a);
    const h = 1 + 0.17 * Math.cos(2 * a + layer * 0.5);
    const angle = 28 * Math.sin(a * 2 + layer * 0.65) - 15 * Math.cos(a);
    return {
      transform: `translate3d(${x}%,${y}%,0) rotate(${angle}deg) scale(${w},${h})`,
      opacity:
        weight *
        (0.93 + 0.12 * Math.cos(2 * a - 1.25)) *
        (1 - (0.34 * y) / 100),
    };
  });
}

function SunsetLight({ moving, dark }: { moving: boolean; dark: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!moving || !ref.current?.animate) return;
    const lights = Array.from(ref.current.children, (el, i) =>
      el.animate(lightFrames(i, dark), {
        duration: 20000,
        iterations: Infinity,
      }),
    );
    const sync = () =>
      lights.forEach((l) => (document.hidden ? l.pause() : l.play()));
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      lights.forEach((l) => l.cancel());
    };
  }, [moving, dark]);
  return (
    <div className="sun-lights" aria-hidden="true" ref={ref}>
      <i />
      <i />
      <i />
    </div>
  );
}

const moreItems = [
  ["learn", BookOpen, "摄影练习"],
  ["buddy", MessageCircleMore, "拍摄伙伴"],
  ["profile", SlidersHorizontal, "拍摄偏好"],
] as const;

function MoreMenu({ goto }: { goto: Nav }) {
  const menu = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        className="sun-more"
        aria-haspopup="dialog"
        onClick={() => menu.current?.showModal()}
      >
        <Ellipsis size={19} />
        更多
      </button>
      <dialog
        className="sun-menu"
        ref={menu}
        aria-label="更多"
        onClick={(e) => {
          if (e.target === menu.current) menu.current?.close();
        }}
      >
        <div>
          <div className="row between">
            <b>更多</b>
            <button aria-label="关闭菜单" onClick={() => menu.current?.close()}>
              <X size={20} />
            </button>
          </div>
          {moreItems.map(([page, Icon, name]) => (
            <button
              key={page}
              onClick={() => {
                menu.current?.close();
                goto(page);
              }}
            >
              <Icon size={21} />
              {name}
              <ChevronRight size={17} />
            </button>
          ))}
        </div>
      </dialog>
    </>
  );
}

function LightCard({ weather, goto }: { weather: WeatherState; goto: Nav }) {
  const { place, grid } = weather;
  const [now, time] = useState(Date.now);
  useEffect(() => {
    const update = () => time(Date.now());
    const timer = window.setInterval(update, 60000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const { rise, set: sunset } = useMemo(() => sunDay(now, place), [now, place]);
  const hour = grid?.[4]?.hourly;
  const index = forecastHour(hour?.time ?? [], now);
  const center = sunset ?? now;
  const minutes = Number(clock(center, place).split(":")[1]);
  const wholeHour = center - minutes * 60000;
  const mark = 50 + (minutes / 144) * 100;
  return (
    <div className="sun-weather">
      <button className="sun-forecast" onClick={() => goto("weather")}>
        <span className="sun-location">
          <CloudSun size={25} />
          <b>查看天气</b>
          <span>{place.name.split(" · ")[0]}</span>
          <ChevronRight size={18} />
        </span>
        <span className="sun-times">
          <span>日出 {rise ? clock(rise, place) : "—"}</span>
          {hour && index >= 0 && hour.temperature_2m[index] != null && (
            <b>{hour.temperature_2m[index]}°C</b>
          )}
          <span>日落 {sunset ? clock(sunset, place) : "—"}</span>
        </span>
        {sunset && (
          <span className="sun-scale" aria-hidden="true">
            <span className="sun-ticks">
              {Array.from({ length: 25 }, (_, i) => (
                <i
                  className={
                    i >= mark * 0.24 - 5 && i <= mark * 0.24 + 2 ? "lit" : ""
                  }
                  key={i}
                />
              ))}
              <em style={{ left: mark + "%" }} />
            </span>
            <span className="sun-hours">
              {[-1, 0, 1].map((delta) => (
                <span key={delta}>
                  {clock(wholeHour + delta * 3600000, place)}
                </span>
              ))}
            </span>
          </span>
        )}
      </button>
    </div>
  );
}

export function SunsetHome({
  goto,
  weather,
  tip,
  moving,
  dark,
}: {
  goto: Nav;
  weather: WeatherState;
  tip?: string;
  moving: boolean;
  dark: boolean;
}) {
  return (
    <div className="sun-home">
      <SunsetLight moving={moving} dark={dark} />
      <div className="sun-content">
        <header>
          <strong>
            <Aperture size={29} strokeWidth={2.6} />
            FRAME
          </strong>
          <MoreMenu goto={goto} />
        </header>
        <div className="sun-intro">
          <h1>今天想拍什么？</h1>
          <p>拍下眼前的场景，试试三种拍法。</p>
        </div>
        <div className="sun-actions">
          <button onClick={() => goto("creative")}>
            <span className="sun-symbol">
              <Scan />
              <Sparkle fill="currentColor" />
            </span>
            创意拍摄
          </button>
          <button onClick={() => goto("quick")}>
            <Camera />
            快速拍照
          </button>
        </div>
        <LightCard weather={weather} goto={goto} />
        <button className="sun-album" onClick={() => goto("file")}>
          <Image size={21} />
          从相册导入
          <ArrowUpRight size={18} />
        </button>
        {tip && (
          <p className="sun-tip">
            <Sparkle size={17} />
            {tip}
          </p>
        )}
      </div>
    </div>
  );
}
