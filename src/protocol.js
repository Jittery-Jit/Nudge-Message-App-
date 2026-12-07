'use strict';

const crypto = require('node:crypto');
const net = require('node:net');

const MAX_WORDS = 99;
const MAX_BYTES = 32 * 1024;
const MAX_AGE = 60_000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

function normalizeCode(code) {
  if (typeof code !== 'string') throw new Error('Enter a household code.');
  const normalized = code.trim().toUpperCase().replace(/[\s-]+/g, '');
  if (normalized.length < 8 || normalized.length > 128) {
    throw new Error('Use a household code with 8–128 letters or numbers.');
  }
  if (!/^[A-Z0-9]+$/.test(normalized)) throw new Error('Use letters and numbers in your household code.');
  return normalized;
}

function createCode() {
  return crypto.randomBytes(9).toString('hex').toUpperCase().match(/.{6}/g).join('-');
}

function deriveKey(code) {
  return crypto.scryptSync(normalizeCode(code), 'nudge-household-v1', 32);
}

function wordCount(text) {
  return typeof text === 'string' && text.trim() ? text.trim().split(/\s+/u).length : 0;
}

function validateMessage(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Write a little note first.');
  if (wordCount(text) > MAX_WORDS) throw new Error('Keep your note under 100 words.');
  if (text.length > 4000) throw new Error('Keep your note under 4,000 characters.');
  return text.trim();
}

function validId(id) { return typeof id === 'string' && UUID.test(id); }

function validateName(name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 40 || /[\u0000-\u001f]/.test(name)) {
    throw new Error('Give this computer a name between 1 and 40 characters.');
  }
  return name.trim();
}

function isLocalAddress(address) {
  if (typeof address !== 'string') return false;
  const ip = address.replace(/^::ffff:/, '');
  if (net.isIP(ip) !== 4) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 127 || (a === 169 && b === 254);
}

function seal(key, payload) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('nudge-v1'));
  const plaintext = JSON.stringify({ ...payload, timestamp: Date.now(), packetId: crypto.randomUUID() });
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') });
}

function open(key, raw, now = Date.now()) {
  if (Buffer.byteLength(raw) > MAX_BYTES) throw new Error('Packet too large.');
  const packet = JSON.parse(raw);
  if (packet.v !== 1 || typeof packet.iv !== 'string' || typeof packet.tag !== 'string' || typeof packet.data !== 'string') throw new Error('Invalid packet.');
  const iv = Buffer.from(packet.iv, 'base64');
  const tag = Buffer.from(packet.tag, 'base64');
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid packet.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from('nudge-v1'));
  decipher.setAuthTag(tag);
  const data = JSON.parse(Buffer.concat([decipher.update(Buffer.from(packet.data, 'base64')), decipher.final()]).toString('utf8'));
  if (!Number.isFinite(data.timestamp) || Math.abs(now - data.timestamp) > MAX_AGE || !validId(data.packetId)) throw new Error('Expired packet. Check both computers’ clocks.');
  return data;
}

module.exports = { MAX_WORDS, MAX_BYTES, MAX_AGE, normalizeCode, createCode, deriveKey, wordCount, validateMessage, validateName, validId, isLocalAddress, seal, open };
