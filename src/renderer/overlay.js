'use strict';
let readyAt = Date.now() + 450;
let dismissed = false;
let audio;

function chime() {
  try {
    audio = new AudioContext();
    for (const [index, frequency] of [659.25, 880].entries()) {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const time = audio.currentTime + index * .13;
      oscillator.type = 'sine'; oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(.055, time + .025);
      gain.gain.exponentialRampToValueAtTime(.001, time + .6);
      oscillator.connect(gain); gain.connect(audio.destination);
      oscillator.start(time); oscillator.stop(time + .65);
    }
    setTimeout(() => audio?.close().catch(() => {}), 1100);
  } catch { /* A muted device should never prevent a note from appearing. */ }
}

function dismiss() {
  if (dismissed || Date.now() < readyAt) return;
  dismissed = true;
  window.note.dismiss();
}

window.note.onNote(note => {
  readyAt = Date.now() + 450;
  document.getElementById('note-text').textContent = note.text;
  document.getElementById('note-text').classList.toggle('long-note', note.text.length > 180);
  document.getElementById('sender-name').textContent = `From ${note.peerName}`;
  document.getElementById('preview-label').hidden = !note.preview;
  document.body.classList.add(note.platform);
  if (note.sound && note.playSound) chime();
  document.getElementById('dismiss').focus();
});
document.addEventListener('click', dismiss);
document.addEventListener('keydown', event => { if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') { event.preventDefault(); dismiss(); } });
