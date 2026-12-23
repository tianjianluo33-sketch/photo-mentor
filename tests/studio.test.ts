import test from "node:test";
import assert from "node:assert/strict";
import { guidanceStep, initialCamera } from "../src/studio/review.ts";
import {
  box,
  brightness,
  defaults,
  looks,
  metering,
  neutral,
  prefersLarge,
  priority,
  readProfile,
  steps,
  subjects,
  type Profile,
} from "../src/studio/vision.ts";
import {
  bearing,
  cities,
  dateAt,
  forecastHour,
  photoWindows,
  stations,
  sun,
  sunDay,
} from "../src/studio/sky.ts";

test("home entries and the legacy guide shortcut never start in follow mode", () => {
  assert.equal(initialCamera("guide"), "creative");
  assert.equal(initialCamera("creative"), "creative");
  assert.equal(initialCamera("quick"), "quick");
  for (const source of ["web", "file", "sample"] as const)
    assert.equal(initialCamera(source), null);
});

test("an imported reference or a lesson alone cannot activate live guidance", () => {
  for (const preview of [true, false]) {
    assert.equal(guidanceStep(null, preview), "capture");
    assert.equal(guidanceStep({ demo: true }, preview), "capture");
  }
  assert.equal(guidanceStep({ demo: false }, true), "preview");
  assert.equal(guidanceStep({ demo: false }, false), "follow");
});
test("image metering distinguishes a bright edge, uniform dark scene and clipped highlights", () => {
  const frame = new Uint8ClampedArray(4 * 64 * 64);
  assert.equal(brightness(metering(frame, 64, 64)), 0.5);
  for (let y = 0; y < 64; y++) frame.fill(255, y * 256, y * 256 + 128);
  const light = metering(frame, 64, 64);
  assert.equal(light.highlights, 0.5);
  assert.ok(light.side < 0 && brightness(light) < 0);
  assert.ok(Math.abs(light.cx - 0.5) < 0.02);
  frame.fill(127);
  assert.equal(brightness(metering(frame, 64, 64)), 0);
});
test("all shot crops stay inside the source, including portrait, landscape and tiny inputs", () => {
  for (const [w, h] of [
    [1600, 900],
    [900, 1600],
    [1, 1],
    [27, 13],
  ]) {
    for (const k of looks)
      for (const x of [0, 0.1, 0.55, 1]) {
        const crop = box(w, h, k, {
          ...neutral,
          cx: x,
          cy: 1 - x,
          side: x - 0.5,
        });
        assert.ok(
          crop.x >= 0 && crop.y >= 0 && crop.width > 0 && crop.height > 0,
        );
        assert.ok(crop.x + crop.width <= w && crop.y + crop.height <= h);
        if (k === "natural")
          assert.deepEqual(crop, { x: 0, y: 0, width: w, height: h });
        for (const sub of subjects) assert.ok(steps(sub, k, neutral).pose);
      }
  }
});
test("manual favourites outrank learned tastes, view mode is editable, history is bounded and can be disabled", () => {
  const profile: Profile = {
    ...defaults,
    history: ["mono", "sun", "mono", "mono"],
  };
  assert.equal(priority(profile)[0], "mono");
  assert.equal(prefersLarge(profile), true);
  assert.equal(prefersLarge({ ...profile, layout: "并排" }), false);
  assert.equal(priority({ ...profile, likes: ["film"] })[0], "film");
  assert.equal(
    readProfile(JSON.stringify({ ...profile, history: Array(20).fill("sun") }))
      .history.length,
    15,
  );
  const off = readProfile(
    JSON.stringify({
      ...profile,
      remember: false,
      likes: ["sun", "foo", "sun"],
      photo: "ignored",
    }),
  );
  assert.deepEqual(off.history, []);
  assert.deepEqual(off.likes, ["sun"]);
  assert.ok(!("photo" in off));
  assert.deepEqual(readProfile("{invalid"), defaults);
});
test("solar direction, day boundaries and multi-point grid follow the destination", () => {
  const t = Date.UTC(2026, 11, 22, 19);
  assert.equal(dateAt(t, cities[0]), "2026-12-22");
  assert.equal(dateAt(t, cities[1]), "2026-12-23");
  for (const place of cities) {
    const { rise, set } = sunDay(t, place);
    assert.ok(rise && set && set > rise);
    assert.equal(dateAt(set, place), dateAt(t, place));
    assert.ok(Math.abs(sun(set, place).alt + 0.833) < 0.05);
    assert.ok(sun(rise, place).az < 180 && sun(set, place).az > 180);
    const grid = stations(place);
    assert.equal(grid.length, 9);
    assert.ok(grid[0].lat > place.lat && grid[0].lon < place.lon);
    assert.ok(Math.abs(grid[4].lon - place.lon) < 1e-6);
  }
  assert.equal(bearing(359), "北");
  assert.equal(bearing(224), "西南");
  assert.deepEqual(sunDay(t, { ...cities[0], lat: 89 }), {
    rise: undefined,
    set: undefined,
  });
});

test("shooting windows stay in local daylight and omit missing polar events", () => {
  for (const place of cities) {
    const t = Date.UTC(2026, 11, 23, 3);
    const day = sunDay(t, place);
    const windows = photoWindows(day, place);
    assert.equal(windows.length, 2);
    assert.equal(windows[0].start, day.rise);
    assert.equal(windows[1].end, day.set);
    assert.ok(windows[0].end <= windows[1].start);
    for (const { start, end } of windows) {
      assert.equal(dateAt(start, place), dateAt(t, place));
      assert.equal(dateAt(end, place), dateAt(t, place));
      assert.ok(end > start && end - start <= 3600000);
      assert.ok(sun((start + end) / 2, place).alt < 6);
    }
  }
  const pole = { ...cities[0], lat: 89 };
  assert.deepEqual(
    photoWindows(sunDay(Date.UTC(2026, 11, 23), pole), pole),
    [],
  );
});

test("weather matches the nearest forecast hour and never extrapolates old data", () => {
  const times = [3600, 7200, 10800];
  assert.equal(forecastHour([], 0), -1);
  assert.equal(forecastHour(times, 0), -1);
  assert.equal(forecastHour(times, 3600000), 0);
  assert.equal(forecastHour(times, 7000000), 1);
  assert.equal(forecastHour(times, 11600000), 2);
  assert.equal(forecastHour(times, 15000000), -1);
});
