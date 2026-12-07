'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const p = require('../src/protocol');

test('short notes allow exactly 99 words, including line breaks and emoji', () => {
  const text = Array(99).fill('🌙').join('\n');
  assert.equal(p.wordCount(text), 99);
  assert.equal(p.validateMessage(`  ${text}  `), text);
  assert.throws(() => p.validateMessage(Array(100).fill('hello').join(' ')), /under 100 words/);
});
test('empty messages and excessive characters are rejected', () => {
  for (const text of ['', ' \n ', null, {}, 123]) assert.throws(() => p.validateMessage(text));
  assert.throws(() => p.validateMessage('x'.repeat(4001)), /4,000/);
});
test('code formatting does not change the household key', () => {
  assert.deepEqual(p.deriveKey('abcd-1234-efgh'), p.deriveKey(' ABCD 1234 EFGH '));
  assert.throws(() => p.deriveKey('1234'), /8–128/);
  assert.throws(() => p.deriveKey('1234567!'), /letters and numbers/);
  assert.equal(p.normalizeCode(p.createCode()).length, 18);
});
test('messages are encrypted and authenticated', () => {
  const key = p.deriveKey('TEST-HOUSEHOLD');
  const packet = p.seal(key, { text: 'Bedtime!', id: crypto.randomUUID() });
  assert.ok(!packet.includes('Bedtime'));
  assert.equal(p.open(key, packet).text, 'Bedtime!');
  assert.throws(() => p.open(p.deriveKey('DIFFERENT-HOUSEHOLD'), packet));
  const tampered = JSON.parse(packet); tampered.data = Buffer.alloc(25).toString('base64');
  assert.throws(() => p.open(key, JSON.stringify(tampered)));
});
test('old, future and oversized packets are rejected', () => {
  const key = p.deriveKey('TEST-HOUSEHOLD');
  const packet = p.seal(key, { text: 'hello' });
  assert.throws(() => p.open(key, packet, Date.now() + 120_000), /Expired/);
  assert.throws(() => p.open(key, packet, Date.now() - 120_000), /Expired/);
  assert.throws(() => p.open(key, 'x'.repeat(p.MAX_BYTES + 1)), /large/);
});
test('only private, loopback and link-local IPv4 addresses are accepted', () => {
  for (const ip of ['10.5.4.3', '172.16.1.1', '172.31.2.3', '192.168.2.3', '127.0.0.1', '169.254.1.2', '::ffff:192.168.1.20']) assert.equal(p.isLocalAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.1.1', '192.168.999.1', '0.0.0.0', 'example.com', '::1', null]) assert.equal(p.isLocalAddress(ip), false, String(ip));
});
test('device names are bounded and IDs must be UUIDs', () => {
  assert.equal(p.validateName('  Alex’s computer  '), 'Alex’s computer');
  for (const name of ['', 'x'.repeat(41), 'name\nnewline']) assert.throws(() => p.validateName(name));
  assert.ok(p.validId(crypto.randomUUID()));
  assert.ok(!p.validId('not-an-id'));
});
