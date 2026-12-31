'use strict';
// Wi-Fi for the first-run setup on the Pi's own screen: list the networks nearby and join one.
// Uses NetworkManager (nmcli), which Raspberry Pi OS has had since Bookworm, through the sudo rule the installer adds.
const fs = require('fs');
const { execFile } = require('child_process');
const { currentTimezone } = require('./system');

const PROFILE = 'Homeboard Wi-Fi'; // the name our saved connection gets, so a failed try can be cleaned up
const ZONEINFO = '/usr/share/zoneinfo';
const FEW_COUNTRIES = [['AU', 'Australia'], ['CA', 'Canada'], ['GB', 'United Kingdom'], ['US', 'United States']];

function runCommand(cmd, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, env: { ...process.env, LC_ALL: 'C' } }, (err, stdout, stderr) => {
      if (!err) return resolve(String(stdout));
      // Never err.message: it repeats the whole command, Wi-Fi password included, and this ends up in the log.
      reject(Object.assign(new Error(String(stderr || stdout || (err.killed ? 'took too long' : `failed (${err.code})`)).trim()), { code: err.code }));
    });
  });
}

// nmcli -t separates fields with ":" and writes a real ":" or "\" inside a name as "\:" or "\\".
function splitTerse(line) {
  const out = [''];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && i + 1 < line.length) out[out.length - 1] += line[++i];
    else if (line[i] === ':') out.push('');
    else out[out.length - 1] += line[i];
  }
  return out;
}

// One entry per network name (a router with several bands shows up several times), strongest first.
function parseNetworks(text) {
  const best = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const [signal, security, ssid] = splitTerse(line);
    if (!ssid) continue; // hidden network
    const n = { ssid, signal: Number(signal) || 0, secure: Boolean(security && security !== '--') };
    if (!best.has(ssid) || best.get(ssid).signal < n.signal) best.set(ssid, n);
  }
  return [...best.values()].sort((a, b) => b.signal - a.signal);
}

// What went wrong, in words for the person standing at the screen.
function explain(err) {
  const m = err.message;
  if (err.code === 'ENOENT' || /command not found/i.test(m)) return 'This Pi cannot set up Wi-Fi from here. Use a network cable, or press Alt+F4 and use the Wi-Fi symbol at the top of the desktop.';
  if (/password is required|not allowed to execute|not in the sudoers/i.test(m)) return 'Homeboard is not allowed to change the Wi-Fi yet. Run the installer once more: bash ~/homeboard/deploy/install.sh';
  if (/no network with ssid/i.test(m)) return 'That network was not found. Check the name, or move the Pi closer to the router.';
  if (/no wi-?fi device/i.test(m)) return 'No Wi-Fi was found on this Pi. Use a network cable instead.';
  if (/secrets were required|\bpsk\b|wireless-security|key-mgmt/i.test(m)) return 'That password did not work. Check it and try again (capital letters matter).';
  return 'Could not connect. Check the password, and that the router is on and close enough, then try again.';
}

class Wifi {
  constructor({ run = runCommand, zoneinfo = ZONEINFO, wait = 2000 } = {}) {
    this.run = run;
    this.zoneinfo = zoneinfo;
    this.wait = wait;
    this.busy = false;
  }

  sudo(args, timeout = 30000) {
    return this.run('sudo', ['-n', ...args], timeout);
  }

  table(file) {
    try {
      return fs.readFileSync(`${this.zoneinfo}/${file}`, 'utf8').split('\n').filter((l) => l && l[0] !== '#').map((l) => l.split('\t'));
    } catch {
      return [];
    }
  }

  countries() {
    const all = this.table('iso3166.tab');
    return (all.length ? all : FEW_COUNTRIES).map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));
  }

  // The Pi's time zone says which country it is in, which saves asking.
  guessCountry() {
    const row = this.table('zone.tab').find((r) => r[2] === currentTimezone());
    return row ? row[0] : 'US';
  }

  async country() {
    try {
      const c = (await this.run('raspi-config', ['nonint', 'get_wifi_country'], 8000)).trim();
      return /^[A-Z]{2}$/.test(c) ? c : null;
    } catch {
      return null;
    }
  }

  // Raspberry Pi OS keeps the Wi-Fi radio switched off until it knows the country.
  async setCountry(code) {
    if (!this.countries().some((c) => c.code === code)) throw new Error('Unknown country.');
    if ((await this.country()) !== code) await this.sudo(['raspi-config', 'nonint', 'do_wifi_country', code]);
  }

  // Only one scan or connection at a time.
  async exclusive(fn) {
    if (this.busy) throw Object.assign(new Error('Still busy. Try again in a few seconds.'), { status: 409 });
    this.busy = true;
    try {
      return await fn();
    } catch (err) {
      console.warn(`Wi-Fi setup: ${err.message}`); // nmcli never repeats the password in its messages
      throw Object.assign(new Error(explain(err)), { status: 400 });
    } finally {
      this.busy = false;
    }
  }

  networks(chosenCountry) {
    return this.exclusive(async () => {
      const country = chosenCountry || (await this.country()) || this.guessCountry();
      await this.setCountry(country);
      await this.sudo(['nmcli', 'radio', 'wifi', 'on']);
      let networks = [];
      for (let i = 0; i < 4 && !networks.length; i++) {
        if (i) await new Promise((r) => setTimeout(r, this.wait)); // the radio needs a moment after it is switched on
        networks = parseNetworks(await this.sudo(['nmcli', '-t', '-f', 'SIGNAL,SECURITY,SSID', 'device', 'wifi', 'list', '--rescan', 'yes']));
      }
      return { networks, country, countries: this.countries() };
    });
  }

  connect({ ssid, password, hidden }) {
    return this.exclusive(async () => {
      const forget = () => this.sudo(['nmcli', 'connection', 'delete', 'id', PROFILE]).catch(() => {});
      await forget();
      const args = ['nmcli', '--wait', '45', 'device', 'wifi', 'connect', ssid];
      if (password) args.push('password', password);
      args.push('name', PROFILE);
      if (hidden) args.push('hidden', 'yes');
      try {
        await this.sudo(args, 75000);
      } catch (err) {
        await forget(); // otherwise the Pi keeps trying the wrong password
        throw err;
      }
      console.log('Wi-Fi connected.');
    });
  }
}

module.exports = { Wifi, parseNetworks };
