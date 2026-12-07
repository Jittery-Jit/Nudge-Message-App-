'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { UpdateService } = require('../src/updates');
const { parseRepository } = require('../scripts/update-config');
const { releaseVersion } = require('../scripts/release-version');

function harness(options = {}) {
  const engine = new EventEmitter();
  const calls = { checks: 0, downloads: 0, installs: 0, prepare: 0, rollback: 0 };
  engine.checkForUpdates = async () => { calls.checks++; engine.emit('update-available', { version: '1.1.2' }); };
  engine.downloadUpdate = async () => { calls.downloads++; engine.emit('download-progress', { percent: 48.9 }); engine.emit('update-downloaded', { version: '1.1.2' }); };
  engine.quitAndInstall = (silent, restart) => { assert.equal(silent, false); assert.equal(restart, true); calls.installs++; };
  const service = new UpdateService({ isPackaged: true, feedConfigured: true, platform: 'darwin', getUpdater: () => engine, beforeInstall: () => calls.prepare++, installFailed: () => calls.rollback++, ...options });
  return { engine, calls, service };
}

test('one button checks, downloads on request, and only then installs on request', async () => {
  const { engine, calls, service } = harness();
  assert.equal((await service.action()).phase, 'available');
  assert.equal(calls.downloads, 0); assert.equal(calls.installs, 0);
  assert.equal(engine.autoDownload, false); assert.equal(engine.autoInstallOnAppQuit, false);
  assert.equal(engine.allowPrerelease, false); assert.equal(engine.allowDowngrade, false);
  assert.equal((await service.action()).phase, 'downloaded');
  assert.equal(calls.installs, 0);
  assert.equal((await service.action()).phase, 'installing');
  assert.deepEqual(calls, { checks: 1, downloads: 1, installs: 1, prepare: 1, rollback: 0 });
});
test('development, unconfigured, and non-AppImage Linux copies never contact the feed', async () => {
  for (const [options, phase] of [[{ isPackaged: false }, 'development'], [{ feedConfigured: false }, 'unconfigured'], [{ platform: 'linux', appImage: '' }, 'unsupported']]) {
    const { service, calls } = harness(options);
    assert.equal((await service.action()).phase, phase); assert.equal(calls.checks, 0);
  }
});
test('background checks leave an already downloaded update ready', async () => {
  const { service, calls } = harness(); await service.action(); await service.action();
  assert.equal((await service.check()).phase, 'downloaded'); assert.equal(calls.checks, 1);
});
test('concurrent clicks cannot start duplicate checks or downloads', async () => {
  const { service, engine, calls } = harness();
  let finish;
  engine.checkForUpdates = () => { calls.checks++; return new Promise(resolve => { finish = () => { engine.emit('update-available', { version: '1.1.2' }); resolve(); }; }); };
  const first = service.action(); const second = service.action(); await Promise.resolve(); finish();
  await Promise.all([first, second]); assert.equal(calls.checks, 1); assert.equal(calls.downloads, 0);
});
test('failed checks can be retried without permitting install', async () => {
  const { service, engine, calls } = harness();
  engine.checkForUpdates = async () => { throw Object.assign(new Error('Offline'), { code: 'ENOTFOUND' }); };
  assert.match((await service.action()).message, /internet connection/); assert.equal(service.getState().phase, 'error');
  engine.checkForUpdates = async () => engine.emit('update-not-available');
  assert.equal((await service.action()).phase, 'idle'); assert.equal(calls.installs, 0);
});
test('an incomplete or invalid download never enables restart and install', async () => {
  const { service, engine, calls } = harness(); await service.action();
  engine.downloadUpdate = async () => { engine.emit('download-progress', { percent: 100 }); throw new Error('sha512 checksum mismatch'); };
  assert.match((await service.action()).message, /could not be verified/);
  assert.equal(calls.installs, 0); assert.equal(service.getState().phase, 'error');
});
test('an installer error restores ordinary app quitting behavior', async () => {
  const { service, engine, calls } = harness(); await service.action(); await service.action(); await service.action();
  engine.emit('error', new Error('codesign verification failed'));
  assert.equal(service.getState().phase, 'error'); assert.equal(calls.rollback, 1);
});
test('saving settings must succeed before the updater is allowed to quit', async () => {
  const { service, calls } = harness({ beforeInstall: () => { throw new Error('Disk full'); } });
  await service.action(); await service.action();
  assert.equal((await service.action()).phase, 'error'); assert.equal(calls.installs, 0);
});
test('first-release errors do not claim the app is already up to date', async () => {
  const { service, engine } = harness();
  engine.checkForUpdates = async () => { throw new Error('404 latest-mac.yml not found'); };
  assert.match((await service.action()).message, /No published update/);
  assert.equal(service.getState().phase, 'error');
});
test('repository configuration accepts only GitHub repository identities', () => {
  assert.deepEqual(parseRepository('https://github.com/example/nudge.git'), { owner: 'example', repo: 'nudge' });
  assert.deepEqual(parseRepository('example/nudge'), { owner: 'example', repo: 'nudge' });
  for (const value of ['http://github.com/example/nudge', 'https://evil.example/example/nudge', 'https://github.com/example/nudge?token=secret', 'example/..', 'example/nudge/releases', '', null]) assert.throws(() => parseRepository(value));
});
test('release versions increase automatically and reject invalid run numbers', () => {
  assert.equal(releaseVersion('1.1.0', '1'), '1.1.1'); assert.equal(releaseVersion('1.1.0', '20'), '1.1.20');
  assert.equal(releaseVersion('1.2.3', '4'), '1.2.7');
  for (const run of ['0', '-1', 'abc', '1.2']) assert.throws(() => releaseVersion('1.1.0', run));
});
