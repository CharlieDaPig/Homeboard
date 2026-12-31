'use strict';
// Daylight saving time in the schedules, and the automatic restart. Pretend clock, pretend reboot.
// Run with:  node tests/schedule_test.js
delete process.env.TZ;
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const lib = (f) => require(path.join(__dirname, '..', 'homeboard', 'lib', f));
const { Power } = lib('power.js');
const { AutoRestart } = lib('autorestart.js');
const { nextClockChange, syncTimezone } = lib('system.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homeboard-test-'));
let pass = 0;
let fail = 0;
let n = 0;
async function test(name, fn) {
  process.env.TZ = 'America/Chicago';
  try {
    await fn();
    pass++;
    console.log(`ok - ${name}`);
  } catch (err) {
    fail++;
    console.log(`FAIL - ${name}\n  ${err.message}`);
  }
}
const MIN = 60000;
const iso = (t) => new Date(t).toISOString().slice(0, 16);

function switches(settings, from, to) {
  const p = new Power({ display: {}, file: path.join(dir, 'none.json') });
  Object.assign(p.settings, settings);
  const out = [];
  let prev = null;
  for (let t = Date.parse(from); t < Date.parse(to); t += MIN) {
    const s = p.scheduledState(new Date(t));
    if (prev && s !== prev) out.push(`${s} ${iso(t)}`);
    prev = s;
  }
  return out;
}

function restarter(settings, start, extra = {}) {
  const file = extra.file || path.join(dir, `r${n++}.json`);
  const w = { t: Date.parse(start), reboots: [], up: 99999, file };
  w.make = () => new AutoRestart({ file, now: () => new Date(w.t), uptime: () => w.up, reboot: extra.reboot || (async () => { w.reboots.push(iso(w.t)); }) });
  w.a = w.make();
  if (settings) w.a.update(settings);
  w.run = async (to) => { for (; w.t < Date.parse(to); w.t += 20000) await w.a.tick(); };
  return w;
}

(async () => {
  await test('screen: 7:00 and 22:00 stay the same local time across spring forward', () => {
    assert.deepStrictEqual(switches({}, '2027-03-13T06:00Z', '2027-03-15T06:00Z'), ['on 2027-03-13T13:00', 'off 2027-03-14T04:00', 'on 2027-03-14T12:00', 'off 2027-03-15T03:00']);
  });
  await test('screen: 7:00 and 22:00 stay the same local time across fall back', () => {
    assert.deepStrictEqual(switches({}, '2027-11-06T05:00Z', '2027-11-08T06:00Z'), ['on 2027-11-06T12:00', 'off 2027-11-07T03:00', 'on 2027-11-07T13:00', 'off 2027-11-08T04:00']);
  });
  await test('screen: off at 1:30 does not come back on in the repeated hour', () => {
    assert.deepStrictEqual(switches({ offTime: '01:30' }, '2027-11-07T05:00Z', '2027-11-07T14:00Z'), ['off 2027-11-07T06:30', 'on 2027-11-07T13:00']);
  });
  await test('screen: on at 2:30 on the day 2:30 is skipped comes on at 3:00', () => {
    assert.deepStrictEqual(switches({ onTime: '02:30' }, '2027-03-14T06:00Z', '2027-03-14T14:00Z'), ['on 2027-03-14T08:00']);
  });
  await test('next clock change: date, direction, and none', () => {
    const f = nextClockChange(new Date('2026-12-31T12:00Z'));
    assert.deepStrictEqual([iso(f.at), f.direction], ['2027-03-14T08:00', 'forward']);
    const b = nextClockChange(new Date('2027-06-01T12:00Z'));
    assert.deepStrictEqual([iso(b.at), b.direction], ['2027-11-07T07:00', 'back']);
    for (const z of ['America/Phoenix', 'UTC']) {
      process.env.TZ = z;
      assert.strictEqual(nextClockChange(new Date('2027-01-01T00:00Z')), null);
    }
  });
  await test('a time zone changed on the Pi is picked up while running', () => {
    const zone = path.join(dir, 'zoneinfo', 'America', 'New_York');
    fs.mkdirSync(path.dirname(zone), { recursive: true });
    fs.writeFileSync(zone, '');
    syncTimezone(zone);
    assert.strictEqual(new Date('2027-07-01T12:00Z').getHours(), 8);
    syncTimezone(path.join(dir, 'missing'));
    assert.strictEqual(process.env.TZ, 'America/New_York');
  });

  await test('restart: off by default', async () => {
    const w = restarter(null, '2027-06-01T05:00Z');
    await w.run('2027-06-03T05:00Z');
    assert.deepStrictEqual([w.reboots, w.a.next()], [[], null]);
  });
  await test('restart: once a day, same local time across both clock changes', async () => {
    let w = restarter({ enabled: true }, '2027-03-13T06:00Z');
    await w.run('2027-03-15T06:00Z');
    assert.deepStrictEqual(w.reboots, ['2027-03-13T10:00', '2027-03-14T09:00']);
    w = restarter({ enabled: true, time: '01:30' }, '2027-11-07T05:00Z');
    await w.run('2027-11-08T08:00Z');
    assert.deepStrictEqual(w.reboots, ['2027-11-07T06:30', '2027-11-08T07:30']);
  });
  await test('restart: a time skipped in spring still happens once', async () => {
    const w = restarter({ enabled: true, time: '02:30' }, '2027-03-14T06:00Z');
    await w.run('2027-03-15T05:00Z');
    assert.deepStrictEqual(w.reboots, ['2027-03-14T08:30']);
  });
  await test('restart: weekly only on the chosen day', async () => {
    const w = restarter({ enabled: true, day: '3' }, '2027-06-01T05:00Z');
    assert.strictEqual(iso(w.a.next()), '2027-06-02T09:00');
    await w.run('2027-06-15T05:00Z');
    assert.deepStrictEqual(w.reboots, ['2027-06-02T09:00', '2027-06-09T09:00']);
  });
  await test('restart: never twice for the same time, even if the clock is behind after starting', async () => {
    const w = restarter({ enabled: true }, '2027-06-01T08:59Z');
    await w.run('2027-06-01T09:01Z');
    w.t = Date.parse('2027-06-01T08:58Z');
    w.a = w.make(); // the server after the restart, reading the same saved file
    await w.run('2027-06-01T10:00Z');
    assert.deepStrictEqual(w.reboots, ['2027-06-01T09:00']);
  });
  await test('restart: waits until the Pi has been on for five minutes', async () => {
    const w = restarter({ enabled: true }, '2027-06-01T08:59Z');
    w.up = 60;
    await w.run('2027-06-01T09:03Z');
    assert.deepStrictEqual(w.reboots, []);
    w.up = 301;
    await w.run('2027-06-01T09:10Z');
    assert.deepStrictEqual(w.reboots, ['2027-06-01T09:03']);
  });
  await test('restart: saving a time that just passed waits for the next day', async () => {
    const w = restarter({ enabled: true }, '2027-06-01T09:00:30Z');
    await w.run('2027-06-01T10:00Z');
    assert.deepStrictEqual([w.reboots, iso(w.a.next())], [[], '2027-06-02T09:00']);
  });
  await test('restart: a failure is reported and not repeated until the next day', async () => {
    let tries = 0;
    const w = restarter({ enabled: true }, '2027-06-01T08:59Z', { reboot: async () => { tries++; throw new Error('not allowed'); } });
    await w.run('2027-06-01T10:00Z');
    assert.deepStrictEqual([tries, w.a.status().error.message], [1, 'not allowed']);
  });
  await test('restart: bad values are refused, nothing changes', () => {
    const w = restarter(null, '2027-06-01T09:00Z');
    for (const bad of [{ time: '25:00' }, { day: '7' }, { enabled: 'yes' }, { other: 1 }, { toString: 1 }]) assert.throws(() => w.a.update(bad));
    assert.deepStrictEqual(w.a.settings, { enabled: false, time: '04:00', day: 'daily' });
  });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
