'use strict';
// Restarts the whole Pi on a schedule (every day, or one day a week). Off by default.
// Saved in data/restart.json.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DATA_DIR } = require('./config');
const { ValidationError } = require('./settings');

const DEFAULTS = { enabled: false, time: '04:00', day: 'daily' }; // day: 'daily', or '0' (Sunday) to '6' (Saturday)
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const CHECKS = {
  enabled: (v) => typeof v === 'boolean' || 'Automatic restart: must be on or off',
  time: (v) => (typeof v === 'string' && TIME_RE.test(v)) || 'Restart at: must be a time like 04:00',
  day: (v) => v === 'daily' || (typeof v === 'string' && /^[0-6]$/.test(v)) || 'How often: must be every day or one day of the week',
};
const WINDOW = 15 * 60000; // a restart that could not happen on the minute may still happen this much later
const MIN_UPTIME = 5 * 60; // seconds. A Pi has no battery clock, so right after starting its time may still be wrong

class AutoRestart {
  constructor({ reboot, file = path.join(DATA_DIR, 'restart.json'), now = () => new Date(), uptime = () => os.uptime() }) {
    this.reboot = reboot;
    this.file = file;
    this.now = now;
    this.uptime = uptime;
    this.settings = { ...DEFAULTS };
    this.done = null; // the restart time already dealt with, kept on disk so the Pi never restarts twice for the same one
    this.error = null; // why the latest automatic restart failed
    this.timer = null;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const k of Object.keys(DEFAULTS)) if (CHECKS[k](saved[k]) === true) this.settings[k] = saved[k];
      if (typeof saved.done === 'string') this.done = saved.done;
    } catch {
      /* nothing saved yet: defaults */
    }
  }

  save(settings, done) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...settings, done }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this.settings = settings;
    this.done = done;
  }

  // The restart time `days` after today, or null if the schedule skips that day. Built from the calendar date and the
  // clock time, so it follows daylight saving time (a time the clocks skip in spring happens an hour later that day).
  occurrence(date, days = 0, s = this.settings) {
    const [h, m] = s.time.split(':').map(Number);
    const at = new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, h, m);
    if (s.day !== 'daily' && at.getDay() !== Number(s.day)) return null;
    return { at: at.getTime(), key: `${at.getFullYear()}-${at.getMonth() + 1}-${at.getDate()} ${s.time}` };
  }

  update(patch) {
    const problems = [];
    for (const [key, value] of Object.entries(patch || {})) {
      const ok = Object.hasOwn(CHECKS, key) ? CHECKS[key](value) : 'unknown setting';
      if (ok !== true) problems.push({ key, message: ok });
    }
    if (problems.length) throw new ValidationError(problems);
    const settings = { ...this.settings, ...patch };
    const now = this.now();
    const today = this.occurrence(now, 0, settings);
    // Saving a time that has just passed means "from the next one on", not "restart right now".
    this.save(settings, today && today.at <= now.getTime() ? today.key : this.done);
    this.error = null;
    return Object.keys(patch || {});
  }

  next(date = this.now()) {
    if (!this.settings.enabled) return null;
    for (let i = 0; i <= 7; i++) {
      const o = this.occurrence(date, i);
      if (o && o.at > date.getTime()) return o.at;
    }
    return null;
  }

  async tick() {
    if (!this.settings.enabled || this.uptime() < MIN_UPTIME) return;
    const now = this.now();
    const o = this.occurrence(now);
    if (!o || o.key === this.done || now.getTime() < o.at || now.getTime() - o.at > WINDOW) return;
    try {
      this.save(this.settings, o.key); // first, so a Pi that comes back within the same minute does not restart again
      console.warn('Automatic restart: restarting the Pi now.');
      await this.reboot();
      this.error = null;
    } catch (err) {
      this.done = o.key;
      this.error = { at: now.getTime(), message: err.message };
      console.error(`Automatic restart did not work: ${err.message}`);
    }
  }

  start() {
    if (!this.timer) this.timer = setInterval(() => this.tick(), 20000);
  }

  status() {
    return { settings: { ...this.settings }, next: this.next(), error: this.error, now: this.now().getTime(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  }
}

module.exports = { AutoRestart };
