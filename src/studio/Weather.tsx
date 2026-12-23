import { useEffect, useMemo, useRef, useState } from "react";
import { Privacy } from "./Privacy";
import {
  CloudSun,
  Sun,
  Sunrise,
  Sunset,
  Search,
  Navigation,
  RefreshCw,
} from "lucide-react";
import {
  sun,
  sunDay,
  bearing,
  clock,
  dateAt,
  cities,
  findCity,
  forecast,
  type Forecast,
  type Place,
} from "./sky";
const layers = {
  cloud_cover: "总云量",
  cloud_cover_low: "低云",
  cloud_cover_mid: "中云",
  cloud_cover_high: "高云",
  precipitation_probability: "降水概率",
};
export function Weather({
  place,
  placeAt,
}: {
  place: Place;
  placeAt: (p: Place) => void;
}) {
  const [origin, update] = useState(() => Date.now());
  const [offset, seek] = useState(0);
  const [q, query] = useState("");
  const [items, found] = useState<Place[]>([]);
  const [grid, setGrid] = useState<Forecast[]>([]);
  const [layer, switchLayer] = useState<keyof typeof layers>("cloud_cover_low");
  const [status, report] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  function select(p: Place) {
    pending.current?.abort();
    placeAt(p);
    found([]);
    query("");
    setGrid([]);
    seek(0);
    update(Date.now());
    report("");
  }
  async function fetchSky(search: boolean) {
    pending.current?.abort();
    const abort = new AbortController();
    pending.current = abort;
    const timer = setTimeout(() => abort.abort("timeout"), 14000);
    report("正在查询…");
    try {
      if (search) {
        const data = await findCity(q.trim(), abort.signal);
        if (abort.signal.aborted) return;
        found(data);
        report(data.length ? "" : "没有找到地点，试试城市的全名。");
      } else {
        const data = await forecast(place, abort.signal);
        if (abort.signal.aborted) return;
        setGrid(data);
        report("");
        update(Date.now());
      }
    } catch {
      if (!abort.signal.aborted || abort.signal.reason === "timeout")
        report("联网失败。仍可查看本机估算的太阳轨迹。");
    } finally {
      clearTimeout(timer);
    }
  }
  const t = origin + offset * 60000,
    pos = sun(t, place);
  const day = useMemo(() => sunDay(t, place), [t, place]);
  const core = grid[4]?.hourly;
  const index = core?.time.reduce(
    (a, x, i) =>
      Math.abs(1000 * x - t) < Math.abs(1000 * core.time[a] - t) ? i : a,
    0,
  );
  const low =
    grid[[1, 2, 5, 8, 7, 6, 3, 0][Math.round(pos.az / 45) % 8]]?.hourly
      .cloud_cover_low[index];
  const tip =
    pos.alt < -6
      ? "太阳已落到地平线下，试着把灯光和水面的倒影一起收进来。"
      : pos.alt < 0
        ? "天边还留着颜色。保留一条天空，让灯光先亮起来。"
        : low != null && low > 65
          ? "太阳方向的低云偏多，直射光可能被遮住，适合尝试柔光人像。"
          : pos.alt < 8
            ? "太阳贴近地平线。面向" +
              bearing(pos.az) +
              "，让人物的侧脸挡住一点亮光。"
            : "太阳在" + bearing(pos.az) + "侧。找阴影边缘，让脸转向开阔天空。";
  return (
    <div className="weather stack">
      <form
        className="row field"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) fetchSky(true);
        }}
      >
        <Search size={18} />
        <input
          placeholder="搜索目的地"
          aria-label="城市"
          value={q}
          onChange={(e) => query(e.target.value)}
        />
        <button disabled={!q.trim()}>搜索</button>
      </form>
      <div className="row chips">
        {(items.length ? items : cities).map((p) => (
          <button
            key={p.name + p.lat}
            className={p === place ? "on" : ""}
            onClick={() => select(p)}
          >
            {p.name}
          </button>
        ))}
      </div>
      <div className="skySheet">
        <div className="row between">
          <div>
            <h2>{place.name}</h2>
            <small>{dateAt(t, place)} · 当地时间</small>
          </div>
          <strong className="big">{clock(t, place)}</strong>
        </div>
        <div className="skyContent">
          <div className="compass">
            <span>北</span>
            <span>东</span>
            <span>南</span>
            <span>西</span>
            <div className="cells">
              {grid.length ? (
                grid.map((d, i) => {
                  const n = d.hourly[layer][index];
                  return (
                    <div
                      key={i}
                      style={{
                        background:
                          "rgba(97,88,206," +
                          (n == null ? 0 : 0.09 + n * 0.0065) +
                          ")",
                        color: n > 74 ? "#fff" : undefined,
                      }}
                    >
                      {n == null ? "—" : n + "%"}
                    </div>
                  );
                })
              ) : (
                <Navigation className="north" size={36} />
              )}
            </div>
            <div
              className="needle"
              style={{ transform: "rotate(" + pos.az + "deg)" }}
            >
              <i />
              <Sun size={27} />
            </div>
          </div>
          <div className="skySide">
            <b>
              太阳方位 · {bearing(pos.az)} {Math.round(pos.az)}°
            </b>
            <span>
              高度 {pos.alt.toFixed(1)}° {pos.alt < 0 ? " · 地平线下" : ""}
            </span>
            <span>
              <Sunrise size={19} /> 日出{" "}
              {day.rise ? clock(day.rise, place) : "—"}
            </span>
            <span>
              <Sunset size={19} /> 日落 {day.set ? clock(day.set, place) : "—"}
            </span>
            {core && (
              <span>
                <CloudSun size={19} /> {core.temperature_2m[index]}°C · 风速{" "}
                {core.wind_speed_10m[index]} km/h
              </span>
            )}
          </div>
        </div>
        <input
          aria-label="预览未来24小时的太阳位置"
          className="seek"
          type="range"
          min="0"
          max="1440"
          step="15"
          value={offset}
          onChange={(e) => seek(Number(e.target.value))}
        />
        <div className="row between">
          <button
            className="link"
            onClick={() => {
              seek(0);
              update(Date.now());
            }}
          >
            现在
          </button>
          <small>拖动预览未来 24 小时</small>
          <button className="link" onClick={() => seek(1440)}>
            +24 h
          </button>
        </div>
      </div>
      <p className="message">{tip}</p>
      {core && (
        <>
          <div className="chips row">
            {Object.entries(layers).map(([k, v]) => (
              <button
                key={k}
                className={layer === k ? "on" : ""}
                onClick={() => switchLayer(k as typeof layer)}
              >
                {v}
              </button>
            ))}
          </div>
          <small>
            中心为目的地，周围八个方向约 20 km 采样。{layers[layer]} ·{" "}
            {clock(core.time[index] * 1000, place)}{" "}
            逐小时预报，颜色越深数值越高。
          </small>
        </>
      )}
      <button className="soft" onClick={() => fetchSky(false)}>
        <RefreshCw size={16} />
        {core ? "更新预报" : "联网查看周边云层与降雨"}
      </button>
      {status && <small role="status">{status}</small>}
      <small>
        默认展示预设城市。太阳方位和日出日落在本机估算，未考虑地形遮挡。搜索和预报会把城市名或所选地坐标发给{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo
        </a>
        。方位图为预报采样，非实况雷达。
      </small>
      <Privacy />
    </div>
  );
}
