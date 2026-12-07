'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const http = require('node:http');
const { once } = require('node:events');
const { LanService, broadcastAddress } = require('../src/network');
const p = require('../src/protocol');

const settings = name => ({ id: crypto.randomUUID(), name, code: 'TEST-HOUSEHOLD', httpPort: 0, discovery: false });
async function pair(t) {
  const a = new LanService(settings('Parent’s laptop'));
  const b = new LanService(settings('Alex’s computer'));
  t.after(async () => { await a.stop(); await b.stop(); });
  await a.start(); await b.start();
  await a.connect(`127.0.0.1:${b.port}`);
  return { a, b };
}

test('two computers connect, send both ways, and receive dismissal receipts', async t => {
  const { a, b } = await pair(t);
  assert.equal(a.getPeers()[0].name, 'Alex’s computer');
  assert.equal(b.getPeers()[0].name, 'Parent’s laptop');
  let received;
  b.once('message', m => { received = m; });
  const sent = await a.send(b.id, 'Time for bed! 🌙');
  assert.equal(received.text, 'Time for bed! 🌙');
  assert.equal(received.id, sent.id);
  assert.equal(received.peerId, a.id);
  let receipt;
  a.once('receipt', data => { receipt = data; });
  await b.receipt(a.id, sent.id);
  assert.deepEqual(receipt, { id: sent.id, peerId: b.id });
  let reverse;
  a.once('message', m => { reverse = m; });
  await b.send(a.id, 'Goodnight!');
  assert.equal(reverse.text, 'Goodnight!');
});
test('identical message IDs are delivered once even if the sender retries', async t => {
  const { a, b } = await pair(t);
  let count = 0; b.on('message', () => count++);
  const id = crypto.randomUUID();
  await a.send(b.id, 'Hello', id); await a.send(b.id, 'Hello', id);
  assert.equal(count, 1);
});
test('pausing incoming notes rejects delivery and persists across construction', async t => {
  const { a, b } = await pair(t);
  b.update({ enabled: false });
  await assert.rejects(a.send(b.id, 'Hello'), /paused/);
  assert.equal(new LanService({ ...settings('Paused'), enabled: false }).enabled, false);
});
test('wrong household codes do not pair or deliver', async t => {
  const { a, b } = await pair(t);
  a.update({ code: 'WRONG-HOUSEHOLD' });
  assert.equal(a.getPeers().length, 0);
  await assert.rejects(a.connect(`127.0.0.1:${b.port}`), /household code/);
  assert.equal(a.getPeers().length, 0);
});
test('manual connections reject public hosts, URLs and invalid ports', async t => {
  const { a } = await pair(t);
  for (const address of ['8.8.8.8', 'https://192.168.1.1', 'localhost', '192.168.999.1', '192.168.1.1:0', '10.0.0.1:99999']) await assert.rejects(a.connect(address), /local IPv4/);
});
test('replayed encrypted packets are rejected', async t => {
  const { a } = await pair(t);
  const raw = p.seal(a.key, { type: 'hello' });
  assert.equal(a.decode(raw).type, 'hello');
  assert.throws(() => a.decode(raw), /Repeated/);
});
test('a persistence or queue error prevents a false delivery acknowledgement', async t => {
  const { a, b } = await pair(t);
  b.on('message', () => { throw new Error('Storage full'); });
  await assert.rejects(a.send(b.id, 'Hello'), /could not connect/i);
  assert.equal(b.messages.size, 0);
});
test('message validation is also enforced at the receiving boundary', async t => {
  const { a, b } = await pair(t);
  let count = 0; b.on('message', () => count++);
  await assert.rejects(a.request(a.peers.get(b.id), '/v1/messages', { type: 'message', id: crypto.randomUUID(), text: Array(100).fill('word').join(' ') }));
  assert.equal(count, 0);
});
test('HTTP listener falls back to an available port if the default is busy', async t => {
  const a = new LanService(settings('One')); await a.start();
  const b = new LanService({ ...settings('Two'), httpPort: a.port });
  t.after(async () => { await a.stop(); await b.stop(); });
  await b.start(); assert.notEqual(a.port, b.port);
});
test('encrypted UDP discovery finds computers and ignores other households', { timeout: 5000 }, async t => {
  const socket = dgram.createSocket('udp4'); socket.bind(0, '127.0.0.1'); await once(socket, 'listening');
  const discoveryPort = socket.address().port; socket.close();
  const a = new LanService({ ...settings('Receiver'), discovery: true, discoveryPort });
  t.after(() => a.stop()); await a.start();
  const sender = dgram.createSocket('udp4'); t.after(() => sender.close());
  const peer = { id: crypto.randomUUID(), name: 'Discovered computer', port: 43762, platform: 'win32' };
  const wrong = p.seal(p.deriveKey('ANOTHER-HOUSEHOLD'), { type: 'hello', peer });
  await new Promise(resolve => sender.send(wrong, discoveryPort, '127.0.0.1', resolve));
  const discovered = once(a, 'peers');
  sender.send(p.seal(a.key, { type: 'hello', peer }), discoveryPort, '127.0.0.1');
  const [peers] = await discovered;
  assert.equal(peers.length, 1); assert.equal(peers[0].name, peer.name);
});
test('unrecognized HTTP paths are closed without revealing state', async t => {
  const { a } = await pair(t);
  const status = await new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${a.port}/`, res => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
  assert.equal(status, 404);
});
test('subnet broadcast addresses are calculated from the netmask', () => {
  assert.equal(broadcastAddress('192.168.1.7', '255.255.255.0'), '192.168.1.255');
  assert.equal(broadcastAddress('10.4.2.9', '255.255.0.0'), '10.4.255.255');
});
