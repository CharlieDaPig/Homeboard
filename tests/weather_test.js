'use strict';
// Sample weather on the screen and in the dashboard. Run with: node tests/weather_test.js
const assert = require('assert');
const { createData } = require('../homeboard/lib/data');

async function main() {
  const weather = { units: 'imperial' };
  const data = createData({ settings: { effective: () => ({ mock: true, weather }) } });
  async function check(temp, wind, unit, highs, lows) {
    for (const w of [await data.weather(), data.lastWeather()]) {
      assert.deepStrictEqual([w.current.temp, w.current.wind, w.windUnit], [temp, wind, unit]);
      assert.deepStrictEqual(w.days.map((d) => d.high), highs);
      assert.deepStrictEqual(w.days.map((d) => d.low), lows);
    }
  }

  await check(81, 10, 'mph', [96, 93, 90, 87, 84], [75, 74, 73, 72, 71]);
  weather.units = 'metric';
  await check(27, 16, 'km/h', [36, 34, 32, 31, 29], [24, 23, 23, 22, 22]);
  weather.units = 'imperial';
  await check(81, 10, 'mph', [96, 93, 90, 87, 84], [75, 74, 73, 72, 71]);
  console.log('ok - sample weather follows unit changes on the screen and dashboard');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
