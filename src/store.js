'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { createCode } = require('./protocol');

class Store {
  constructor(directory) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.file = path.join(directory, 'nudge.json');
    this.data = { settings: { id: crypto.randomUUID(), name: os.hostname().replace(/\.local$/, '').slice(0, 40) || 'My computer', code: createCode(), sound: true, launchAtLogin: false, enabled: true, onboarded: false }, history: [] };
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!saved.settings || !Array.isArray(saved.history)) throw new Error('Invalid saved data');
      this.data.settings = { ...this.data.settings, ...saved.settings };
      this.data.history = saved.history.slice(0, 80);
    } catch (err) {
      if (err.code !== 'ENOENT') throw new Error(`Nudge could not read its saved settings. Your existing data has been left intact. ${err.message}`);
    }
  }
  save() {
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(temp, this.file);
  }
  settings(patch) { this.data.settings = { ...this.data.settings, ...patch }; this.save(); return this.data.settings; }
  add(message) { this.data.history.unshift(message); this.data.history = this.data.history.slice(0, 80); this.save(); }
  updateMessage(id, patch, peerId) {
    const item = this.data.history.find(m => m.id === id && (!peerId || m.peerId === peerId));
    if (item) { Object.assign(item, patch); this.save(); }
  }
  clear() { this.data.history = []; this.save(); }
}

module.exports = { Store };
