'use strict';
// Remote login (SSH) on or off, from the dashboard. Uses raspi-config, through the sudo rule the installer adds.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { DATA_DIR } = require('./config');

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 30000 }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || '').trim().split('\n')[0] }));
  });
}

class Ssh {
  constructor({ exec = run, file = path.join(DATA_DIR, 'ssh.json'), supported = () => fs.existsSync('/usr/bin/raspi-config'), readyMade = () => fs.existsSync('/etc/homeboard-image') } = {}) {
    this.exec = exec;
    this.file = file; // only remembers that the question was answered; whether it is on is always asked of the Pi
    this.supported = supported;
    this.readyMade = readyMade; // a ready-made SD card (image/build.sh), where the password is known
  }

  async status() {
    if (!this.supported()) return { supported: false, on: false, chosen: true };
    const on = (await this.exec('systemctl', ['is-active', 'ssh'])).out === 'active';
    return { supported: true, on, chosen: on || fs.existsSync(this.file), login: `ssh ${os.userInfo().username}@${os.hostname().split('.')[0]}.local`, password: this.readyMade() ? 'homeboard' : null };
  }

  async set(on) {
    if (typeof on !== 'boolean') throw new Error('Choose on or off.');
    if (!this.supported()) throw new Error('This only works on a Raspberry Pi.');
    const before = await this.status();
    if (before.on !== on) {
      const r = await this.exec('sudo', ['-n', 'raspi-config', 'nonint', 'do_ssh', on ? '0' : '1']); // raspi-config: 0 means on
      if (!r.ok) throw new Error(/password is required|not allowed/i.test(r.err) ? 'Homeboard is not allowed to change this yet. Run the installer once more: bash ~/homeboard/deploy/install.sh' : `Could not switch remote login ${on ? 'on' : 'off'}${r.err ? `: ${r.err}` : '.'}`);
      if ((await this.status()).on !== on) throw new Error(`Remote login did not switch ${on ? 'on' : 'off'}.`);
      console.log(`Remote login (SSH) switched ${on ? 'on' : 'off'}.`);
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.file, JSON.stringify({ chosen: true }));
    return this.status();
  }
}

module.exports = { Ssh };
