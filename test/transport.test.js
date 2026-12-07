'use strict';

// Exercise the actual encrypted request/response handlers in memory. The separate
// network.test.js suite also tests real HTTP listeners and UDP discovery.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const http = require('node:http');
const crypto = require('node:crypto');
const { LanService } = require('../src/network');
const p = require('../src/protocol');

async function wirePair(t) {
  const a = new LanService({ id: crypto.randomUUID(), name: 'Parent', code: 'TEST-HOUSEHOLD', discovery: false });
  const b = new LanService({ id: crypto.randomUUID(), name: 'Child', code: 'TEST-HOUSEHOLD', discovery: false });
  a.port = 43762; b.port = 43763;
  const endpoints = new Map([[a.port, a], [b.port, b]]);
  t.mock.method(http, 'request', (options, callback) => {
    const outgoing = new EventEmitter();
    outgoing.destroy = error => { if (error) outgoing.emit('error', error); };
    outgoing.end = body => queueMicrotask(() => {
      const target = endpoints.get(options.port);
      if (!target) return outgoing.emit('error', Object.assign(new Error('Offline'), { code: 'ECONNREFUSED' }));
      const request = new EventEmitter();
      Object.assign(request, { method: options.method, url: options.path, socket: { remoteAddress: '127.0.0.1' }, destroy() {} });
      const response = {
        statusCode: 200, writableEnded: false,
        setHeader() {}, writeHead(status) { this.statusCode = status; },
        end(raw) {
          this.writableEnded = true;
          const incoming = new EventEmitter(); incoming.statusCode = this.statusCode;
          incoming.destroy = error => incoming.emit('error', error);
          callback(incoming); incoming.emit('data', Buffer.from(raw)); incoming.emit('end');
        }
      };
      target.handleRequest(request, response);
      request.emit('data', Buffer.from(body)); request.emit('end');
    });
    return outgoing;
  });
  await a.connect(`127.0.0.1:${b.port}`);
  return { a, b };
}

test('encrypted requests pair, deliver both ways, and carry a dismissal receipt', async t => {
  const { a, b } = await wirePair(t);
  assert.equal(a.getPeers()[0].name, 'Child'); assert.equal(b.getPeers()[0].name, 'Parent');
  const received = [];
  b.on('message', message => received.push(message));
  const sent = await a.send(b.id, 'Goodnight! 🌙');
  assert.equal(received.length, 1); assert.equal(received[0].text, 'Goodnight! 🌙');
  assert.equal(received[0].peerId, a.id); assert.equal(received[0].id, sent.id);
  let receipt;
  a.on('receipt', data => { receipt = data; }); await b.receipt(a.id, sent.id);
  assert.deepEqual(receipt, { id: sent.id, peerId: b.id });
  let reverse;
  a.on('message', data => { reverse = data; }); await b.send(a.id, 'See you tomorrow!');
  assert.equal(reverse.text, 'See you tomorrow!');
});
test('retrying a message does not show it twice', async t => {
  const { a, b } = await wirePair(t); let count = 0; b.on('message', () => count++);
  const id = crypto.randomUUID(); await a.send(b.id, 'Hello', id); await a.send(b.id, 'Hello', id);
  assert.equal(count, 1);
});
test('the receiver rejects messages while paused', async t => {
  const { a, b } = await wirePair(t); b.update({ enabled: false });
  await assert.rejects(a.send(b.id, 'Hello'), /paused/);
});
test('a queue failure does not report a successful delivery', async t => {
  const { a, b } = await wirePair(t);
  b.on('message', () => { throw new Error('Disk full'); });
  await assert.rejects(a.send(b.id, 'Hello'), /Could not connect/);
  assert.equal(b.messages.size, 0);
});
test('a changed household code prevents pairing and clears previous peers', async t => {
  const { a, b } = await wirePair(t); a.update({ code: 'DIFFERENT-CODE' });
  assert.equal(a.getPeers().length, 0);
  await assert.rejects(a.connect(`127.0.0.1:${b.port}`), /household code/);
});
test('the receiving boundary independently rejects too-long and misaddressed notes', async t => {
  const { a, b } = await wirePair(t); let count = 0; b.on('message', () => count++);
  await assert.rejects(a.request(a.peers.get(b.id), '/v1/messages', { type: 'message', id: crypto.randomUUID(), text: Array(100).fill('hello').join(' ') }));
  await assert.rejects(a.request({ ...a.peers.get(b.id), id: crypto.randomUUID() }, '/v1/messages', { type: 'message', id: crypto.randomUUID(), text: 'Hello' }));
  assert.equal(count, 0);
});
test('packets cannot be replayed and invalid destinations are rejected before requests', async t => {
  const { a } = await wirePair(t);
  const packet = p.seal(a.key, { type: 'hello' }); a.decode(packet);
  assert.throws(() => a.decode(packet), /Repeated/);
  for (const address of ['8.8.8.8', 'localhost', 'https://10.0.0.1', '192.168.1.1:0']) await assert.rejects(a.connect(address), /local IPv4/);
});
