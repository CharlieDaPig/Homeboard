'use strict';
// First-run setup: Wi-Fi (with a pretend nmcli), the short address, and the screen staying on in the evening.
// Run with:  node tests/setup_test.js
const assert = require('assert');
const http = require('http');
const path = require('path');
const lib = (f) => require(path.join(__dirname, '..', 'homeboard', 'lib', f));
const { Wifi, parseNetworks } = lib('wifi.js');
const { FrontDoor } = lib('frontdoor.js');
const { HueLight } = lib('huelight.js');
const { Power } = lib('power.js');

let pass = 0;
let fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`ok - ${name}`);
  } catch (err) {
    fail++;
    console.log(`FAIL - ${name}\n  ${err.message}`);
  }
}
const get = (port, p) => new Promise((resolve, reject) => {
  http.get({ port, path: p, host: '127.0.0.1', agent: false, headers: { Host: 'homeboard.local' } }, (r) => { r.resume(); resolve([r.statusCode, r.headers.location]); }).on('error', reject);
});
function fakeWifi(answer, country = 'US') {
  const calls = [];
  const run = async (cmd, args) => {
    const line = [cmd, ...args].join(' ');
    calls.push(line);
    if (line.includes('get_wifi_country')) return country ? `${country}\n` : '\n';
    return answer(line) || '';
  };
  return { calls, wifi: new Wifi({ run, zoneinfo: '/nowhere', wait: 1 }) };
}
const nmcliError = (msg) => () => { throw new Error(msg); };

(async () => {
  await test('networks: strongest first, one per name, odd characters, hidden ones left out', () => {
    assert.deepStrictEqual(parseNetworks('40:WPA2:Home\n80:WPA2:Home\n90::Cafe\\: free \\\\o/\n70:WPA2:\n'), [
      { ssid: 'Cafe: free \\o/', signal: 90, secure: false },
      { ssid: 'Home', signal: 80, secure: true },
    ]);
  });
  await test('networks: sets a country first if there is none, and looks again while the radio starts', async () => {
    let n = 0;
    const f = fakeWifi((l) => (l.includes('wifi list') && ++n === 3 ? '50:WPA2:Home\n' : ''), null);
    const r = await f.wifi.networks();
    assert.deepStrictEqual([r.country, r.networks.length, n], ['US', 1, 3]);
    assert.ok(f.calls.indexOf('sudo -n raspi-config nonint do_wifi_country US') < f.calls.indexOf('sudo -n nmcli radio wifi on'));
  });
  await test('networks: a country that is already right is not set again; a made-up one is refused', async () => {
    const f = fakeWifi((l) => (l.includes('wifi list') ? '50:WPA2:Home\n' : ''));
    await f.wifi.networks();
    assert.ok(!f.calls.some((c) => c.includes('do_wifi_country')));
    await assert.rejects(f.wifi.networks('XX'));
  });
  await test('connect: password and hidden network are passed on; an open network gets no password', async () => {
    const f = fakeWifi(() => '');
    await f.wifi.connect({ ssid: 'My Home', password: 'pass word', hidden: true });
    assert.strictEqual(f.calls.pop(), 'sudo -n nmcli --wait 45 device wifi connect My Home password pass word name Homeboard Wi-Fi hidden yes');
    await f.wifi.connect({ ssid: 'Cafe', password: '' });
    assert.strictEqual(f.calls.pop(), 'sudo -n nmcli --wait 45 device wifi connect Cafe name Homeboard Wi-Fi');
  });
  await test('connect: a wrong password is explained, forgotten, and can be tried again', async () => {
    const f = fakeWifi((l) => l.includes('wifi connect') && nmcliError('Error: Connection activation failed: (7) Secrets were required, but not provided.')());
    for (let i = 0; i < 2; i++) await assert.rejects(f.wifi.connect({ ssid: 'Home', password: 'wrongwrong' }), /password did not work/);
    assert.ok(f.calls.pop().includes('connection delete'));
  });
  await test('connect: a missing sudo rule says to run the installer', async () => {
    const f = fakeWifi((l) => l.includes('wifi connect') && nmcliError('sudo: a password is required')());
    await assert.rejects(f.wifi.connect({ ssid: 'Home', password: 'x' }), /installer/);
  });

  await test('short address: sends browsers to the dashboard, and shares port 80 with diyHue', async () => {
    const port = 38080;
    const door = new FrontDoor({ target: 3000, port, host: '127.0.0.1' });
    const hue = new HueLight({ power: { applied: 'on' }, door, port, host: '127.0.0.1', file: path.join(__dirname, 'no-such-file.json') });
    hue.mac = '02:00:00:00:00:01';
    const to = [302, 'http://homeboard.local:3000/admin/'];
    await hue.apply();
    assert.deepStrictEqual([door.listening, await get(port, '/')], [true, to]);
    hue.settings.enabled = true;
    await hue.apply();
    assert.deepStrictEqual([door.listening, hue.listening, await get(port, '/'), (await get(port, '/detect'))[0]], [false, true, to, 200]);
    hue.settings.enabled = false;
    await hue.apply();
    assert.deepStrictEqual([door.listening, hue.listening], [true, false]);
    await door.close();
  });

  await test('screen: stays on past 22:00 while being set up, until the next evening', () => {
    let setup = true;
    const p = new Power({ display: {}, settingUp: () => setup, file: path.join(__dirname, 'no-such-file.json') });
    assert.strictEqual(p.wanted(new Date(2027, 5, 1, 23, 0)), 'on');
    setup = false; // finished at 23:05: does not go dark at that moment
    assert.strictEqual(p.wanted(new Date(2027, 5, 1, 23, 5)), 'on');
    assert.strictEqual(p.wanted(new Date(2027, 5, 2, 12, 0)), 'on');
    assert.strictEqual(p.wanted(new Date(2027, 5, 2, 23, 0)), 'off');
  });
  await test('screen: "Turn off now" still works while being set up', async () => {
    const p = new Power({ display: { set: async () => ({ ok: true }) }, settingUp: () => true, now: () => new Date(2027, 5, 1, 23, 0), file: path.join(__dirname, 'no-such-file.json') });
    assert.strictEqual(p.wanted(), 'on');
    await p.manual('off');
    assert.strictEqual(p.wanted(), 'off');
  });

  await test('remote login: on, off, remembers the answer, and explains a missing permission', async () => {
    const { Ssh } = lib('ssh.js');
    const file = path.join(require('os').tmpdir(), `homeboard-ssh-${process.pid}.json`);
    let on = false;
    let allowed = false;
    const exec = async (cmd, args) => {
      if (cmd === 'systemctl') return { ok: on, out: on ? 'active' : 'inactive', err: '' };
      if (!allowed) return { ok: false, out: '', err: 'sudo: a password is required' };
      on = args.at(-1) === '0';
      return { ok: true, out: '', err: '' };
    };
    const s = new Ssh({ exec, file, supported: () => true, readyMade: () => false });
    assert.deepStrictEqual([(await s.status()).chosen, (await s.status()).password], [false, null]);
    await assert.rejects(s.set(true), /installer/);
    assert.strictEqual((await s.status()).chosen, false);
    allowed = true;
    assert.strictEqual((await s.set(true)).on, true);
    const off = await s.set(false);
    require('fs').rmSync(file);
    assert.deepStrictEqual([off.on, off.chosen], [false, true]);
    await assert.rejects(s.set('yes'));
  });

  await test('screen direction: turned, kept after a restart, and other screen settings left alone', async () => {
    const fs = require('fs');
    const { orientation, setOrientation, kanshiText } = lib('display.js');
    const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'homeboard-turn-'));
    const file = path.join(home, '.config', 'kanshi', 'config');
    let transform = 'normal';
    let enabled = 'yes';
    let mode = '1920x1080';
    const calls = [];
    const run = async (cmd, args) => {
      calls.push([cmd, ...args].join(' '));
      if (cmd === 'wlr-randr' && args.length) transform = args.at(-1);
      return { ok: true, err: '', out: `HDMI-A-1 "Some Monitor"\n  Enabled: ${enabled}\n  Modes:\n    800x1280 px, 60.000000 Hz\n    ${mode} px, 60.000000 Hz (preferred, current)\n  Transform: ${transform}` };
    };
    assert.deepStrictEqual((await orientation(run)).choices.map((c) => c[1]), ['Wide', 'Wide, the other way up', 'Tall', 'Tall, the other way up']);
    await setOrientation('90', { run, home });
    assert.strictEqual((await orientation(run)).current, '90');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'profile {\n\toutput HDMI-A-1 enable transform 90\n}\n');
    assert.ok(calls.includes('pkill -HUP -x kanshi'));
    fs.writeFileSync(file, 'profile {\n\toutput HDMI-A-1 enable mode 1920x1080@60.000 position 0,0 transform 90\n}\n');
    await setOrientation('normal', { run, home });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'profile {\n\toutput HDMI-A-1 enable mode 1920x1080@60.000 position 0,0 transform normal\n}\n');
    assert.strictEqual(kanshiText('profile { output HDMI-A-1 enable }', ['HDMI-A-1'], '270'), 'profile { output HDMI-A-1 enable transform 270 }');
    assert.strictEqual(kanshiText('profile {\n output HDMI-A-10 enable\n}', ['HDMI-A-1'], '90'), 'profile {\n\toutput HDMI-A-1 enable transform 90\n}\n');
    assert.strictEqual(kanshiText('output HDMI-A-1 {\n mode 1x1\n}', ['HDMI-A-1'], '90'), 'profile {\n\toutput HDMI-A-1 enable transform 90\n}\n');
    await assert.rejects(setOrientation('sideways', { run, home }));
    mode = '720x1280';
    assert.strictEqual((await orientation(run)).choices[0][1], 'Tall');
    enabled = 'no';
    assert.match((await orientation(run)).message, /switched off/);
    await assert.rejects(setOrientation('90', { run, home }));
    fs.rmSync(home, { recursive: true });
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
