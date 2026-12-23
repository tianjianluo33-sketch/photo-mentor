export type Place = { name: string; lat: number; lon: number; zone: string };
export const cities: Place[] = [
  { name: "麦迪逊", lat: 43.073, lon: -89.401, zone: "America/Chicago" },
  { name: "上海", lat: 31.23, lon: 121.474, zone: "Asia/Shanghai" },
  { name: "北京", lat: 39.904, lon: 116.407, zone: "Asia/Shanghai" },
  { name: "香港", lat: 22.319, lon: 114.169, zone: "Asia/Hong_Kong" },
  { name: "东京", lat: 35.68, lon: 139.691, zone: "Asia/Tokyo" },
  { name: "纽约", lat: 40.71, lon: -74, zone: "America/New_York" },
];
const rad = Math.PI / 180;
const mod = (n: number, d: number) => ((n % d) + d) % d;
export const bearing = (az: number) =>
  ["北", "东北", "东", "东南", "南", "西南", "西", "西北"][
    Math.round(mod(az, 360) / 45) % 8
  ];
export const clock = (time: number, p: Place) =>
  new Intl.DateTimeFormat("zh-CN", {
    timeZone: p.zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(time);
export function dateAt(t: number, p: Place) {
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: p.zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(t);
  return date;
}
// Approximate solar coordinates from the mean longitude and anomaly.
// Input is a UTC instant; the selected city's timezone is for display only.
export function sun(t: number, p: Place) {
  const d = t / 86400000 - 10957.5;
  const M = (357.5291 + 0.98560028 * d) * rad;
  const L =
    (280.459 + 0.98564736 * d + 1.915 * Math.sin(M) + 0.02 * Math.sin(2 * M)) *
    rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const a = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ha = (280.46061837 + 360.98564736629 * d + p.lon) * rad - a;
  const phi = p.lat * rad;
  const alt =
    Math.asin(
      Math.sin(phi) * Math.sin(dec) +
        Math.cos(phi) * Math.cos(dec) * Math.cos(ha),
    ) / rad;
  const az = mod(
    Math.atan2(
      Math.sin(ha),
      Math.cos(ha) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi),
    ) /
      rad +
      180,
    360,
  );
  return { alt, az };
}
export function sunDay(t: number, p: Place) {
  const day = dateAt(t, p);
  // Scan a wide UTC window to handle other time zones and daylight saving.
  const mid = Date.parse(day + "T12:00Z");
  const start = mid - 27 * 3600000,
    step = 5 * 60000;
  let prev = sun(start, p).alt,
    rise: number | undefined,
    set: number | undefined;
  const formatter = new Intl.DateTimeFormat("sv-SE", {
    timeZone: p.zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  for (let i = 1; i <= 648; i++) {
    const stamp = start + i * step,
      alt = sun(stamp, p).alt;
    if (prev < -0.833 !== alt < -0.833) {
      const t = stamp - step + (step * (-0.833 - prev)) / (alt - prev);
      if (formatter.format(t) === day) {
        if (prev < alt) rise = t;
        else set = t;
      }
    }
    prev = alt;
  }
  return { rise, set };
}

// Suggest the low-angle light immediately after sunrise and before sunset.
// Stop once the sun reaches 6°, with a one-hour cap for high latitudes.
export function photoWindows(day: ReturnType<typeof sunDay>, place: Place) {
  const { rise, set } = day;
  const windows: { label: string; start: number; end: number }[] = [];
  const limit =
    rise && set && set > rise
      ? Math.min(60, Math.floor((set - rise) / 120000))
      : 60;
  for (const [edge, direction] of [
    [rise, 1],
    [set, -1],
  ] as const) {
    if (!edge || !limit) continue;
    let far = edge;
    for (let i = 0; i < limit && sun(far, place).alt < 6; i++)
      far += direction * 60000;
    windows.push({
      label: direction === 1 ? "晨光" : "夕照",
      start: Math.min(edge, far),
      end: Math.max(edge, far),
    });
  }
  return windows;
}
const fields = [
  "temperature_2m",
  "cloud_cover",
  "cloud_cover_low",
  "cloud_cover_mid",
  "cloud_cover_high",
  "precipitation_probability",
  "wind_speed_10m",
] as const;
export type Forecast = {
  hourly: Record<(typeof fields)[number] | "time", number[]>;
};

export function forecastHour(times: number[], t: number) {
  const i = times.reduce(
    (a, x, i) =>
      Math.abs(1000 * x - t) < Math.abs(1000 * times[a] - t) ? i : a,
    0,
  );
  return Math.abs(1000 * times[i] - t) <= 1800000 ? i : -1;
}
export async function findCity(
  q: string,
  signal: AbortSignal,
): Promise<Place[]> {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.search = new URLSearchParams({
    name: q,
    language: "zh",
    count: "6",
  }).toString();
  const res = await fetch(url, { signal, referrerPolicy: "no-referrer" });
  if (!res.ok) throw Error("地点搜索暂时不可用。");
  const data = await res.json();
  return (data.results ?? [])
    .filter((i: any) => i.timezone)
    .map((i: any) => ({
      name: [i.name, i.admin1, i.country].filter(Boolean).join(" · "),
      lat: i.latitude,
      lon: i.longitude,
      zone: i.timezone,
    }));
}
export function stations(p: Place) {
  return Array.from({ length: 9 }, (_, i) => ({
    lat: Math.min(
      89.99,
      Math.max(-89.99, p.lat + 0.18 * (1 - Math.floor(i / 3))),
    ),
    lon:
      mod(
        180 +
          p.lon +
          (0.18 * ((i % 3) - 1)) / Math.max(0.1, Math.cos(rad * p.lat)),
        360,
      ) - 180,
  }));
}
export async function forecast(
  p: Place,
  signal: AbortSignal,
): Promise<Forecast[]> {
  const grid = stations(p);
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: grid.map((i) => i.lat.toFixed(3)).join(","),
    longitude: grid.map((i) => i.lon.toFixed(3)).join(","),
    timeformat: "unixtime",
    hourly: fields.join(","),
    past_days: "1",
    forecast_days: "3",
  }).toString();
  const res = await fetch(url, { signal, referrerPolicy: "no-referrer" });
  if (!res.ok) throw Error("天气服务暂时不可用，请稍后重试。");
  const data = await res.json();
  if (
    !Array.isArray(data) ||
    data.length !== 9 ||
    data.some(
      (d) =>
        !d.hourly?.time?.length ||
        fields.some((f) => !Array.isArray(d.hourly[f])),
    )
  )
    throw Error("预报数据暂不完整。");
  return data;
}
