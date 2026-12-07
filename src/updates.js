'use strict';

const { EventEmitter } = require('node:events');

function updateError(error) {
  const detail = `${error?.code || ''} ${error?.message || error || ''}`;
  if (/404|ERR_UPDATER_LATEST_VERSION_NOT_FOUND|ERR_UPDATER_CHANNEL_FILE_NOT_FOUND/i.test(detail)) return 'No published update is available yet. Try again after the first release is ready.';
  if (/signature|codesign|signed|publisher|notariz|verification|checksum|sha512/i.test(detail)) return 'This update could not be verified. Keep using this version and ask the app owner to check the signed release.';
  if (/ENOTFOUND|ECONN|ETIMEDOUT|network|429|rate limit/i.test(detail)) return 'Couldn’t reach the update service. Check your internet connection and try again later.';
  return 'Couldn’t complete the update. Your current version is still installed. Please try again.';
}

class UpdateService extends EventEmitter {
  constructor({ isPackaged, feedConfigured, platform = process.platform, appImage = process.env.APPIMAGE, getUpdater, beforeInstall = () => {}, installFailed = () => {} }) {
    super();
    this.getUpdater = getUpdater;
    this.beforeInstall = beforeInstall;
    this.installFailed = installFailed;
    this.busy = null;
    const phase = !isPackaged ? 'development' : !feedConfigured ? 'unconfigured' : platform === 'linux' && !appImage ? 'unsupported' : 'idle';
    const messages = {
      development: 'Update checks are available in the installed app. Use your local source while developing.',
      unconfigured: 'This copy isn’t connected to update releases yet. Follow the update setup guide and install the connected build once.',
      unsupported: 'Use the AppImage edition of Nudge for in-app updates on Linux.',
      idle: 'Check for a newer version of Nudge.'
    };
    this.state = { phase, message: messages[phase], version: null, percent: 0 };
  }

  getState() { return { ...this.state }; }
  setState(patch) { this.state = { ...this.state, ...patch }; this.emit('change', this.getState()); }

  initialize() {
    if (this.updater) return this.updater;
    const updater = this.getUpdater();
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.on('checking-for-update', () => this.setState({ phase: 'checking', message: 'Looking for a newer version…', percent: 0 }));
    updater.on('update-available', info => this.setState({ phase: 'available', version: info.version, percent: 0, message: `Nudge ${info.version} is available. Download it when you’re ready.` }));
    updater.on('update-not-available', () => this.setState({ phase: 'idle', version: null, percent: 0, message: 'You’re up to date.' }));
    updater.on('download-progress', progress => {
      const percent = Number.isFinite(progress.percent) ? Math.max(0, Math.min(100, Math.floor(progress.percent))) : 0;
      this.setState({ phase: 'downloading', percent, message: `Downloading Nudge ${this.state.version || ''}… ${percent}%` });
    });
    updater.on('update-downloaded', info => this.setState({ phase: 'downloaded', version: info.version, percent: 100, message: 'Your update is ready. Restart Nudge to install it. Your name, household code, and saved notes stay in place.' }));
    updater.on('error', error => this.fail(error));
    this.updater = updater;
    return updater;
  }

  fail(error) {
    if (this.state.phase === 'installing') this.installFailed();
    this.setState({ phase: 'error', message: updateError(error), percent: 0 });
  }

  async run(operation) {
    if (this.busy) { await this.busy; return this.getState(); }
    // Set the promise before invoking the updater, including synchronously emitting implementations.
    this.busy = Promise.resolve().then(operation).catch(error => this.fail(error)).finally(() => { this.busy = null; });
    await this.busy;
    return this.getState();
  }

  async check() {
    if (!['idle', 'error'].includes(this.state.phase)) return this.getState();
    return this.run(async () => {
      const updater = this.initialize();
      this.setState({ phase: 'checking', message: 'Looking for a newer version…', percent: 0 });
      await updater.checkForUpdates();
      if (this.state.phase === 'checking') this.setState({ phase: 'idle', message: 'You’re up to date.', version: null });
    });
  }

  async action() {
    if (this.busy) { await this.busy; return this.getState(); }
    if (this.state.phase === 'available') return this.run(async () => {
      this.setState({ phase: 'downloading', message: 'Starting the download…', percent: 0 });
      await this.initialize().downloadUpdate();
      // The update-downloaded event is the only authority that makes installation available.
      if (this.state.phase === 'downloading') throw new Error('Download did not finish.');
    });
    if (this.state.phase === 'downloaded') return this.run(async () => {
      this.setState({ phase: 'installing', message: 'Restarting Nudge to install your update…' });
      this.beforeInstall();
      this.initialize().quitAndInstall(false, true);
    });
    return this.check();
  }
}

module.exports = { UpdateService, updateError };
