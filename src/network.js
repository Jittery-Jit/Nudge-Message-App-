'use strict';

const { EventEmitter } = require('node:events');
const http = require('node:http');
const dgram = require('node:dgram');
const os = require('node:os');
const crypto = require('node:crypto');
const p = require('./protocol');

const DISCOVERY_PORT = 43761;
const HTTP_PORT = 43762;
const PEER_TIMEOUT = 22_000;

function localInterfaces() {
  return Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal && p.isLocalAddress(i.address));
}

function broadcastAddress(address, mask) {
  const a = address.split('.').map(Number);
  const m = mask.split('.').map(Number);
  return a.map((v, i) => (v | (~m[i] & 255))).join('.');
}

class LanService extends EventEmitter {
  constructor({ id, name, code, enabled = true, discoveryPort = DISCOVERY_PORT, httpPort = HTTP_PORT, discovery = true }) {
    super();
    if (!p.validId(id)) throw new Error('Invalid computer ID.');
    this.id = id;
    this.name = p.validateName(name);
    this.key = p.deriveKey(code);
    this.discoveryPort = discoveryPort;
    this.httpPort = httpPort;
    this.discovery = discovery;
    this.peers = new Map();
    this.packets = new Map();
    this.messages = new Map();
    this.manual = new Map();
    this.enabled = enabled !== false;
  }

  getPeers() { return [...this.peers.values()].map(peer => ({ ...peer })); }
  getAddresses() { return localInterfaces().map(i => `${i.address}:${this.port}`); }
  identity() { return { id: this.id, name: this.name, port: this.port, platform: process.platform, enabled: this.enabled }; }

  async start() {
    this.server = http.createServer((req, res) => this.handleRequest(req, res));
    this.server.requestTimeout = 6000;
    this.server.headersTimeout = 7000;
    this.server.maxConnections = 30;
    await new Promise((resolve, reject) => {
      const onError = err => {
        if (err.code === 'EADDRINUSE' && this.httpPort !== 0) {
          this.httpPort = 0;
          this.server.listen(0, '0.0.0.0');
        } else reject(err);
      };
      this.server.on('error', onError);
      this.server.once('listening', () => { this.server.removeListener('error', onError); resolve(); });
      this.server.listen(this.httpPort, '0.0.0.0');
    });
    this.server.on('error', err => this.emit('warning', `Connection issue: ${err.message}`));
    this.port = this.server.address().port;
    if (this.discovery) await this.startDiscovery();
    this.timer = setInterval(() => {
      this.announce();
      const now = Date.now();
      let changed = false;
      for (const [id, peer] of this.peers) if (now - peer.lastSeen > PEER_TIMEOUT) { this.peers.delete(id); changed = true; }
      for (const [id, time] of this.packets) if (now - time > p.MAX_AGE * 2) this.packets.delete(id);
      for (const [id, time] of this.messages) if (now - time > 24 * 60 * 60 * 1000) this.messages.delete(id);
      if (changed) this.emit('peers', this.getPeers());
      for (const target of this.manual.values()) this.connect(target).catch(() => {});
    }, 6000);
    this.timer.unref();
    this.announce();
    return this;
  }

  async startDiscovery() {
    this.socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket.on('message', (raw, remote) => {
      if (!p.isLocalAddress(remote.address)) return;
      try {
        const packet = this.decode(raw);
        if (packet.type !== 'hello' && packet.type !== 'probe') return;
        if (packet.peer.id === this.id) return;
        this.rememberPeer(packet.peer, remote.address);
        if (packet.type === 'probe') this.announce('hello', remote.address, remote.port);
      } catch { /* Other households and malformed broadcasts are ignored. */ }
    });
    await new Promise(resolve => {
      let settled = false;
      const finish = () => { if (!settled) { settled = true; resolve(); } };
      this.socket.on('error', err => { this.emit('warning', `Automatic discovery is unavailable (${err.code}). You can still connect by address.`); finish(); });
      this.socket.bind(this.discoveryPort, '0.0.0.0', () => { this.socket.setBroadcast(true); this.udpReady = true; finish(); });
    });
  }

  announce(type = 'probe', target, port = this.discoveryPort) {
    if (!this.udpReady) return;
    const raw = Buffer.from(p.seal(this.key, { type, peer: this.identity() }));
    const addresses = target ? [target] : [...new Set(['255.255.255.255', ...localInterfaces().map(i => broadcastAddress(i.address, i.netmask))])];
    for (const address of addresses) this.socket.send(raw, port, address, () => {});
  }

  decode(raw) {
    const packet = p.open(this.key, raw);
    if (this.packets.has(packet.packetId)) throw new Error('Repeated packet.');
    if (this.packets.size > 10000) throw new Error('Too many packets.');
    this.packets.set(packet.packetId, Date.now());
    return packet;
  }

  rememberPeer(peer, address) {
    if (!peer || !p.validId(peer.id) || peer.id === this.id || !Number.isInteger(peer.port) || peer.port < 1 || peer.port > 65535 || !p.isLocalAddress(address)) throw new Error('Invalid computer.');
    const entry = { id: peer.id, name: p.validateName(peer.name), port: peer.port, address: address.replace(/^::ffff:/, ''), platform: ['darwin', 'win32', 'linux'].includes(peer.platform) ? peer.platform : 'computer', enabled: peer.enabled !== false, lastSeen: Date.now() };
    const previous = this.peers.get(peer.id);
    if (!previous && this.peers.size >= 100) throw new Error('Too many computers.');
    this.peers.set(peer.id, entry);
    if (!previous || previous.name !== entry.name || previous.enabled !== entry.enabled || previous.address !== entry.address || previous.port !== entry.port) this.emit('peers', this.getPeers());
    return entry;
  }

  async handleRequest(req, res) {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const fail = (status = 400) => { if (!res.writableEnded) { res.writeHead(status); res.end('{"error":"Request rejected"}'); } };
    if (!p.isLocalAddress(req.socket.remoteAddress) || req.method !== 'POST' || !['/v1/hello', '/v1/messages', '/v1/receipts'].includes(req.url)) return fail(404);
    let size = 0;
    const chunks = [];
    req.on('error', () => fail());
    req.on('data', chunk => {
      size += chunk.length;
      if (size > p.MAX_BYTES) { fail(413); req.destroy(); } else chunks.push(chunk);
    });
    req.on('end', () => {
      if (res.writableEnded) return;
      try {
        const packet = this.decode(Buffer.concat(chunks));
        if (req.url !== '/v1/hello' && packet.to !== this.id) return fail();
        const peer = this.rememberPeer(packet.peer, req.socket.remoteAddress);
        let result = { ok: true, peer: this.identity(), requestId: packet.packetId };
        if (req.url === '/v1/hello' && packet.type !== 'hello') return fail();
        if (req.url === '/v1/messages') {
          if (packet.type !== 'message' || !p.validId(packet.id)) return fail();
          const text = p.validateMessage(packet.text);
          if (!this.enabled) { res.writeHead(409); return res.end(p.seal(this.key, { ...result, ok: false, error: 'This computer has paused incoming notes.' })); }
          const messageKey = `${peer.id}:${packet.id}`;
          if (!this.messages.has(messageKey)) {
            if (this.messages.size > 10000) return fail(429);
            // The synchronous listener must persist and queue successfully before we acknowledge delivery.
            this.emit('message', { id: packet.id, text, peerId: peer.id, peerName: peer.name, createdAt: new Date().toISOString(), direction: 'incoming', status: 'delivered' });
            this.messages.set(messageKey, Date.now());
          }
        }
        if (req.url === '/v1/receipts') {
          if (packet.type !== 'receipt' || !p.validId(packet.id)) return fail();
          this.emit('receipt', { id: packet.id, peerId: peer.id });
        }
        res.end(p.seal(this.key, result));
      } catch { fail(); }
    });
  }

  async request(peer, endpoint, payload) {
    const key = this.key;
    const body = p.seal(key, { ...payload, peer: this.identity(), to: peer.id });
    const requestId = p.open(key, body).packetId;
    return new Promise((resolve, reject) => {
      const req = http.request({ hostname: peer.address, port: peer.port, path: endpoint, method: 'POST', timeout: 4500, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => {
        let size = 0;
        const chunks = [];
        res.on('error', reject);
        res.on('data', chunk => { size += chunk.length; if (size > p.MAX_BYTES) res.destroy(new Error('Invalid response.')); else chunks.push(chunk); });
        res.on('end', () => {
          try {
            const result = p.open(key, Buffer.concat(chunks));
            if (key !== this.key) throw new Error('Household code changed.');
            if (result.requestId !== requestId || (peer.id && result.peer?.id !== peer.id)) throw new Error('Unexpected computer response.');
            if (res.statusCode !== 200 || !result.ok) throw new Error(result.error || 'The other computer could not accept this note.');
            this.rememberPeer(result.peer, peer.address);
            resolve(result);
          } catch (err) { reject(new Error(err.message.startsWith('This computer') ? err.message : 'Could not connect. Check the household code, Wi-Fi, and firewall on both computers.')); }
        });
      });
      req.on('timeout', () => req.destroy(new Error('That computer did not respond. Make sure it is awake and Nudge is running.')));
      req.on('error', err => reject(new Error(err.code ? 'Could not reach that computer. Make sure it is awake and Nudge is running.' : err.message)));
      req.end(body);
    });
  }

  async connect(target) {
    if (typeof target !== 'string') throw new Error('Enter a local address, like 192.168.1.20:43762.');
    const match = /^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/.exec(target.trim());
    if (!match || !p.isLocalAddress(match[1]) || (match[2] && (+match[2] < 1 || +match[2] > 65535))) throw new Error('Enter a local IPv4 address, like 192.168.1.20:43762.');
    const result = await this.request({ address: match[1], port: +(match[2] || HTTP_PORT) }, '/v1/hello', { type: 'hello' });
    this.manual.set(result.peer.id, target.trim());
    return result.peer;
  }

  async send(peerId, text, id = crypto.randomUUID()) {
    const peer = this.peers.get(peerId);
    if (!peer) throw new Error('That computer is offline. Wait for it to reconnect.');
    if (!peer.enabled) throw new Error('That computer has paused incoming notes.');
    await this.request(peer, '/v1/messages', { type: 'message', id, text: p.validateMessage(text) });
    return { id, peerName: peer.name };
  }

  async receipt(peerId, id) {
    const peer = this.peers.get(peerId);
    if (peer) await this.request(peer, '/v1/receipts', { type: 'receipt', id });
  }

  update({ name, code, enabled }) {
    if (name !== undefined) this.name = p.validateName(name);
    if (enabled !== undefined) this.enabled = !!enabled;
    if (code !== undefined) {
      this.key = p.deriveKey(code);
      this.peers.clear(); this.packets.clear(); this.manual.clear();
      this.emit('peers', []);
    }
    this.announce();
  }

  async stop() {
    clearInterval(this.timer);
    this.udpReady = false;
    if (this.socket) { try { this.socket.close(); } catch {} }
    if (this.server?.listening) await new Promise(resolve => { this.server.close(resolve); this.server.closeAllConnections(); });
  }
}

module.exports = { LanService, DISCOVERY_PORT, HTTP_PORT, PEER_TIMEOUT, broadcastAddress };
