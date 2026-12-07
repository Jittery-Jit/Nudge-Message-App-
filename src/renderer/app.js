'use strict';

const $ = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
let current;
let selected = null;
let filter = 'all';
let sending = false;
let expanded = false;
let toastTimer;
const api = window.nudge;
const snippets = {
  bedtime: 'Time to wrap up.\nPlease turn off your computer and get ready for bed.',
  dinner: 'Dinner is ready. Please come to the table.',
  checkin: 'Please take a break and come check in with me when you can.'
};

function showView(view) {
  const activity = view === 'activity';
  $('compose-view').hidden = activity;
  $('activity-view').hidden = !activity;
  $('page-title').textContent = activity ? 'Recent activity.' : 'Send a reminder.';
  $('page-subtitle').textContent = activity ? 'Review your messages and see their delivery status.' : 'Choose a computer, write your message, and get it across.';
  $('view-caption').textContent = activity ? 'Activity' : 'New message';
  document.querySelectorAll('[data-view]').forEach(button => {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  window.scrollTo({ top: 0 });
}

function toast(message, error = false) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, error ? 6500 : 4000);
}

function words(text) { return text.trim() ? text.trim().split(/\s+/u).length : 0; }
function draftState() {
  const count = words($('message').value);
  $('word-count').replaceChildren(document.createTextNode(`${count} `));
  const limit = document.createElement('span'); limit.textContent = '/ 99 words'; $('word-count').append(limit);
  $('word-count').classList.toggle('over-limit', count > 99);
  $('message').setAttribute('aria-invalid', String(count > 99));
  const peer = current?.peers.find(p => p.id === selected);
  $('send-button').disabled = sending || !peer || !peer.enabled || count === 0 || count > 99;
  $('send-button').querySelector('span').textContent = sending ? 'Sending…' : 'Send message';
  $('send-hint').textContent = count > 99 ? 'Message too long. Use 99 words or fewer.' : peer ? `To ${peer.name}. ${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Enter to send.` : 'Choose a computer and write a message to send.';
  $('clear-draft').hidden = !$('message').value;
}

function renderPeers() {
  const peers = [...current.peers].sort((a, b) => a.name.localeCompare(b.name));
  if (!peers.some(p => p.id === selected && p.enabled)) selected = peers.find(p => p.enabled)?.id || null;
  $('recipients').replaceChildren();
  $('no-peers').hidden = peers.length > 0;
  $('online-count').textContent = `${peers.length} online`;
  $('network-count').textContent = peers.length ? `${peers.length} computer${peers.length === 1 ? '' : 's'} connected` : 'No other computers connected';
  for (const peer of peers) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = `recipient${peer.id === selected ? ' selected' : ''}`;
    button.setAttribute('aria-pressed', String(peer.id === selected));
    button.disabled = !peer.enabled;
    button.innerHTML = `<span class="device-avatar">${icon('monitor')}</span><span><strong></strong><small><span class="status-dot"></span><span></span></small></span>`;
    button.querySelector('strong').textContent = peer.name;
    button.querySelector('small>span:last-child').textContent = peer.enabled ? 'Ready to receive' : 'Receiving paused';
    button.querySelector('.status-dot').classList.toggle('paused', !peer.enabled);
    button.addEventListener('click', () => { selected = peer.id; renderPeers(); draftState(); });
    $('recipients').append(button);
  }
}

function relativeTime(iso) {
  const date = new Date(iso);
  const age = Date.now() - date.getTime();
  if (!Number.isFinite(age)) return '';
  if (age < 60_000) return 'Just now';
  if (age < 3_600_000) return `${Math.floor(age / 60_000)} min ago`;
  if (date.toDateString() === new Date().toDateString()) return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function renderHistory() {
  $('activity-total').textContent = current.history.length;
  $('history-count').textContent = current.history.length;
  $('clear-history').hidden = current.history.length === 0;
  const matching = current.history.filter(m => filter === 'all' || m.direction === filter);
  $('history-list').replaceChildren();
  $('more-history').hidden = matching.length <= 5;
  $('more-history').textContent = expanded ? 'Show fewer messages' : `Show all ${matching.length} messages`;
  if (!matching.length) {
    const empty = document.createElement('div'); empty.className = 'empty-history';
    empty.innerHTML = `${icon('note')}<div><strong></strong><p></p></div>`;
    empty.querySelector('strong').textContent = filter === 'all' ? 'No messages yet.' : `No ${filter === 'outgoing' ? 'sent' : 'received'} messages yet.`;
    empty.querySelector('p').textContent = filter === 'incoming' ? 'Incoming messages will appear here with their delivery status.' : 'Send a reminder to start your message history.';
    $('history-list').append(empty);
  }
  for (const message of matching.slice(0, expanded ? 80 : 5)) {
    const incoming = message.direction === 'incoming';
    const row = document.createElement('article'); row.className = 'history-item';
    row.innerHTML = `<span class="history-symbol${incoming ? ' incoming' : ''}">${icon(incoming ? 'note' : 'send')}</span><div class="history-body"><div class="history-item-head"><strong></strong><time></time></div><p></p><span class="history-status">${icon(message.status === 'failed' ? 'close' : 'check')}<span></span></span></div>`;
    row.querySelector('strong').textContent = `${incoming ? 'From' : 'To'} ${message.peerName}`;
    const time = row.querySelector('time'); time.dateTime = message.createdAt; time.textContent = relativeTime(message.createdAt); time.title = new Date(message.createdAt).toLocaleString();
    row.querySelector('p').textContent = message.text;
    row.querySelector('.history-status>span').textContent = ({ sending: 'Sending…', delivered: incoming ? 'Received' : 'Delivered', failed: 'Could not deliver — send again when they’re online', dismissed: incoming ? 'Dismissed' : 'Opened & dismissed' })[message.status] || 'Received';
    row.querySelector('.history-status').classList.toggle('failed', message.status === 'failed');
    $('history-list').append(row);
  }
}

function render(state) {
  current = state;
  $('version').textContent = state.version;
  renderUpdates(state.updates);
  $('this-device-name').textContent = state.settings.name;
  $('listening-label').textContent = state.settings.enabled ? 'Ready to receive' : 'Receiving paused';
  $('device-dot').classList.toggle('paused', !state.settings.enabled);
  renderPeers(); renderHistory(); draftState();
  if (!$('settings-dialog').open) fillSettings();
}

function renderUpdates(update) {
  const phase = update?.phase || 'unconfigured';
  const labels = { checking: 'Checking…', available: `Download v${update?.version || ''}`, downloading: `Downloading… ${update?.percent || 0}%`, downloaded: 'Restart & update', installing: 'Restarting…', error: 'Retry update', development: 'Updates in installed app', unconfigured: 'Update setup needed', unsupported: 'Updates unavailable' };
  for (const button of [$('update-button'), $('settings-update-button')]) {
    const text = button.querySelector('span') || button;
    text.textContent = labels[phase] || 'Check for updates';
    button.disabled = ['checking', 'downloading', 'installing', 'development', 'unsupported'].includes(phase);
    button.title = update?.message || 'This copy isn’t connected to updates yet.';
    button.classList.toggle('update-ready', ['available', 'downloaded'].includes(phase));
  }
  $('update-status').textContent = update?.message || 'This copy isn’t connected to updates yet.';
}

async function updateAction() {
  if (current?.updates?.phase === 'unconfigured') { openSettings(); return; }
  try {
    const state = await api.update();
    if (current) current.updates = state;
    renderUpdates(state);
    if (['idle', 'error'].includes(state.phase)) toast(state.message, state.phase === 'error');
  } catch (err) { toast(err.message, true); }
}

$('update-button').addEventListener('click', updateAction);
$('settings-update-button').addEventListener('click', updateAction);

function fillSettings() {
  if (!current) return;
  const s = current.settings;
  $('computer-name').value = s.name; $('household-code').value = s.code;
  $('sound-toggle').checked = s.sound; $('receive-toggle').checked = s.enabled; $('login-toggle').checked = s.launchAtLogin;
  $('login-toggle').disabled = !current.launchSupported;
  $('login-help').textContent = current.launchSupported ? 'Start in the menu bar or system tray.' : 'Use your desktop’s Startup Applications settings.';
  $('local-addresses').textContent = current.addresses.join('\n') || 'Connect to a private Wi-Fi network to see your address.';
  $('network-warning').textContent = current.warning; $('network-warning').hidden = !current.warning;
}

function openSettings(connection = false) {
  if (!current) return;
  fillSettings();
  $('settings-error').hidden = true;
  $('connection-result').textContent = '';
  $('household-code').type = 'password';
  $('reveal-code').setAttribute('aria-label', 'Show household code');
  $('settings-title').textContent = current.settings.onboarded ? 'Settings.' : 'Set up your household.';
  $('save-settings').firstChild.textContent = current.settings.onboarded ? 'Save changes ' : 'Save settings ';
  $('connection-details').open = connection;
  if (!$('settings-dialog').open) $('settings-dialog').showModal();
}

document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
document.querySelector('.brand').addEventListener('click', event => { event.preventDefault(); showView('compose'); });
$('message').addEventListener('input', draftState);
$('clear-draft').addEventListener('click', () => { $('message').value = ''; draftState(); $('message').focus(); });
document.querySelectorAll('[data-quick]').forEach(button => button.addEventListener('click', () => { $('message').value = snippets[button.dataset.quick]; draftState(); $('message').focus(); }));
document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => {
  filter = button.dataset.filter; expanded = false;
  document.querySelectorAll('[data-filter]').forEach(b => { b.classList.toggle('active', b === button); b.setAttribute('aria-pressed', String(b === button)); });
  renderHistory();
}));
$('more-history').addEventListener('click', () => { expanded = !expanded; renderHistory(); });
$('compose-form').addEventListener('submit', async event => {
  event.preventDefault(); if ($('send-button').disabled) return;
  const text = $('message').value; const peerId = selected;
  sending = true; draftState();
  try { await api.send({ peerId, text }); if ($('message').value === text) $('message').value = ''; toast('Message delivered. Check Activity for status.'); }
  catch (err) { toast(err.message, true); }
  finally { sending = false; draftState(); }
});
$('message').addEventListener('keydown', event => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); $('compose-form').requestSubmit(); } });
$('settings-button').addEventListener('click', () => openSettings());
$('setup-button').addEventListener('click', () => openSettings(true));
$('pair-button').addEventListener('click', () => openSettings());
$('close-settings').addEventListener('click', () => $('settings-dialog').close());
$('settings-dialog').addEventListener('click', event => { if (event.target === $('settings-dialog')) { const rect = event.target.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) event.target.close(); } });
$('settings-form').addEventListener('submit', async event => {
  event.preventDefault(); $('settings-error').hidden = true; $('save-settings').disabled = true;
  try {
    const state = await api.saveSettings({ name: $('computer-name').value, code: $('household-code').value, sound: $('sound-toggle').checked, enabled: $('receive-toggle').checked, launchAtLogin: $('login-toggle').checked, onboarded: true });
    $('settings-dialog').close(); render(state); toast('Settings saved. Use the same household code on your other computers.');
  } catch (err) { $('settings-error').textContent = err.message; $('settings-error').hidden = false; }
  finally { $('save-settings').disabled = false; }
});
$('reveal-code').addEventListener('click', () => { const show = $('household-code').type === 'password'; $('household-code').type = show ? 'text' : 'password'; $('reveal-code').setAttribute('aria-label', show ? 'Hide household code' : 'Show household code'); });
$('copy-code').addEventListener('click', async () => { try { await api.copyCode($('household-code').value); $('connection-result').textContent = 'Household code copied. Paste it into Nudge on your other computer.'; } catch (err) { $('settings-error').textContent = err.message; $('settings-error').hidden = false; } });
$('manual-connect').addEventListener('click', async () => {
  const button = $('manual-connect'); button.disabled = true; $('connection-result').textContent = 'Looking for that computer…';
  try { const peer = await api.connect($('manual-address').value); $('connection-result').textContent = `Connected to ${peer.name}. Ready to send a message.`; }
  catch (err) { $('connection-result').textContent = err.message; }
  finally { button.disabled = false; }
});
$('manual-address').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); $('manual-connect').click(); } });
$('preview-button').addEventListener('click', async () => { try { await api.preview($('message').value); } catch (err) { toast(err.message, true); } });
$('hide-button').addEventListener('click', () => api.hide().catch(err => toast(err.message, true)));
$('refresh-button').addEventListener('click', async () => {
  $('refresh-button').classList.add('busy');
  try { render(await api.refresh()); toast('Scanning for household computers…'); }
  catch (err) { toast(err.message, true); }
  setTimeout(() => $('refresh-button').classList.remove('busy'), 1200);
});
$('clear-history').addEventListener('click', async () => {
  if (!window.confirm('Clear this computer’s message history? This won’t clear messages on other computers.')) return;
  try { await api.clearHistory(); toast('Message history cleared.'); }
  catch (err) { toast(err.message, true); }
});

if (api) {
  api.onState(render);
  api.getState().then(state => { render(state); if (!state.settings.onboarded) openSettings(); }).catch(err => toast(err.message, true));
  setInterval(() => { if (current) renderHistory(); }, 60_000);
} else {
  $('send-hint').textContent = 'Run npm start to use the desktop app.';
  toast('Open Nudge as a desktop app with npm start.', true);
}
