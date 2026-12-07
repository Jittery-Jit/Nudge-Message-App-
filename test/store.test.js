'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Store } = require('../src/store');

function temp(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nudge-test-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
test('settings, device identity and bounded note history survive a restart', t => {
  const dir = temp(t); const first = new Store(dir);
  first.settings({ name: 'Home laptop', enabled: false });
  for (let n = 0; n < 85; n++) first.add({ id: String(n), status: 'delivered', peerId: 'abc' });
  const second = new Store(dir);
  assert.equal(second.data.settings.id, first.data.settings.id);
  assert.equal(second.data.settings.name, 'Home laptop');
  assert.equal(second.data.settings.enabled, false);
  assert.equal(second.data.history.length, 80);
  assert.equal(second.data.history[0].id, '84');
  second.updateMessage('84', { status: 'dismissed' }, 'wrong-peer');
  assert.equal(second.data.history[0].status, 'delivered');
  second.updateMessage('84', { status: 'dismissed' }, 'abc');
  assert.equal(new Store(dir).data.history[0].status, 'dismissed');
  second.clear(); assert.equal(new Store(dir).data.history.length, 0);
});
test('corrupted saved data is preserved instead of silently overwritten', t => {
  const dir = temp(t); const file = path.join(dir, 'nudge.json');
  fs.writeFileSync(file, '{ broken');
  assert.throws(() => new Store(dir), /left intact/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ broken');
});
