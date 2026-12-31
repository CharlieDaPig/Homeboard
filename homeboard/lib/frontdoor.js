'use strict';
// Lets people type just "homeboard.local": answers on port 80, where browsers look when no port is given, and sends
// them on to the dashboard. The optional diyHue link (huelight.js) needs port 80 too, so it closes this first.
const http = require('http');

class FrontDoor {
  constructor({ target, port = Number(process.env.HOMEBOARD_HUELIGHT_PORT) || 80, host = '0.0.0.0' }) {
    this.target = target; // the port the dashboard is really on
    this.port = port;
    this.host = host;
    this.server = null;
    this.listening = false;
  }

  redirect(req, res) {
    let name = 'localhost';
    try {
      name = new URL(`http://${req.headers.host}`).hostname;
    } catch {
      /* no usable Host header */
    }
    res.writeHead(302, { Location: `http://${name}:${this.target}/admin/`, 'Cache-Control': 'no-store' });
    res.end();
  }

  // Never fails: without port 80 the dashboard still works at its longer address.
  open() {
    if (this.server || this.port === this.target) return Promise.resolve();
    return new Promise((resolve) => {
      const server = http.createServer((req, res) => this.redirect(req, res));
      this.server = server;
      server.on('error', (err) => {
        if (this.server === server) this.server = null;
        this.listening = false;
        console.warn(`The short dashboard address is not available (port ${this.port}: ${err.code}). The address with :${this.target}/admin still works.`);
        resolve();
      });
      server.listen(this.port, this.host, () => {
        this.listening = true;
        resolve();
      });
    });
  }

  close() {
    const server = this.server;
    this.server = null;
    this.listening = false;
    if (!server) return Promise.resolve();
    return new Promise((resolve) => {
      server.close(() => resolve());
      if (server.closeAllConnections) server.closeAllConnections();
    });
  }
}

module.exports = { FrontDoor };
