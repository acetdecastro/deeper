import { AudioEngine, manifest, type SoundId } from '../../src/audio';

const element = (id: string) => document.getElementById(id)!;
const button = (id: string) => element(id) as HTMLButtonElement;
const input = (id: string) => element(id) as HTMLInputElement;
const pressed = (id: string, value: boolean) => button(id).setAttribute('aria-pressed', String(value));
function write(id: string, value: string | number) {
  const target = element(id);
  if (target.textContent !== String(value)) target.textContent = String(value);
}

let engine = new AudioEngine();
let unlocked = false;
let busy = false;
let owned = true;
let foreground = true;
let corrupt = false;

button('unlock').onclick = async () => {
  busy = true;
  const ready = engine.unlock();
  update();
  unlocked = await ready;
  busy = false;
  update();
};

for (const mode of ['drill', 'sync', 'lifecycle']) {
  button('show-' + mode).onclick = () => {
    for (const id of ['drill', 'sync', 'lifecycle']) {
      element(id).hidden = id !== mode;
      pressed('show-' + id, id === mode);
    }
  };
}

// Only this page generates dig events. Keep the schedule anchored to wall time
// and skip missed ticks instead of sending a burst after a stalled main thread.
const runs = {
  hold: { label: 'Hold to dig', seconds: Infinity },
  repeat: { label: 'Repeated taps', seconds: 6 },
  thirty: { label: '30 s drilling', seconds: 30 },
  long: { label: '120 s fatigue test', seconds: 120 },
  recover: { label: 'Drill → Auto-Rig', seconds: 4 },
  rapid: { label: 'Rapid restart', seconds: 4 },
};
type Run = keyof typeof runs;
let current: Run | undefined;
let timer: number | undefined;
let started = 0;
let digs = 0;
let holder: number | string | undefined;

function stopRun(coast = true) {
  clearTimeout(timer);
  if (current) {
    if (current !== 'repeat') engine.endHold(coast);
    pressed(current, false);
    current = undefined;
  }
  holder = undefined;
}

function stopAll() {
  stopRun(false);
  engine.stopAll();
  update();
}

function dig() {
  engine.acceptedDig();
  write('digs', ++digs);
}

function startRun(mode: Run) {
  const toggleOff = current === mode;
  stopRun();
  if (toggleOff) return;
  current = mode;
  pressed(mode, true);
  digs = 0;
  started = performance.now();
  if (engine.diagnostics().loops.includes('drill_loop')) engine.audition('drill_loop');
  if (mode === 'recover') engine.setPassive(true);
  if (mode !== 'repeat' && mode !== 'rapid') engine.startHold();
  const rate = mode === 'repeat' ? 3 : 6;
  const interval = 1000 / rate;
  let index = 0;
  function tick() {
    const elapsed = performance.now() - started;
    index = Math.max(index, Math.floor(elapsed / interval));
    if (index >= runs[mode].seconds * rate) {
      stopRun();
      return;
    }
    if (mode === 'rapid') {
      if (index % 4 === 3) engine.endHold();
      else engine.startHold();
    }
    if (mode !== 'rapid' || index % 4 !== 3) dig();
    timer = window.setTimeout(tick, Math.ceil(++index * interval - elapsed));
  }
  tick();
  update();
}

button('dig').onclick = () => { stopRun(); dig(); update(); };
for (const mode of ['repeat', 'thirty', 'long', 'recover', 'rapid'] as const) {
  button(mode).onclick = () => startRun(mode);
}
button('passive').onclick = () => {
  engine.setPassive(!engine.diagnostics().loops.includes('passive_rig'));
  update();
};
button('stop').onclick = stopAll;
window.addEventListener('keydown', event => { if (event.key === 'Escape') stopAll(); });

const hold = button('hold');
hold.oncontextmenu = event => event.preventDefault();
hold.onpointerdown = event => {
  if (!event.isPrimary || event.button !== 0 || holder !== undefined || hold.matches(':disabled')) return;
  hold.setPointerCapture(event.pointerId);
  startRun('hold');
  holder = event.pointerId;
};
hold.onpointerup = hold.onpointercancel = hold.onlostpointercapture = (event: PointerEvent) => {
  if (holder === event.pointerId) stopRun();
};
hold.onkeydown = event => {
  if (event.key !== ' ' && event.key !== 'Enter') return;
  event.preventDefault();
  if (!event.repeat && holder === undefined) {
    startRun('hold');
    holder = event.key;
  }
};
hold.onkeyup = event => { if (holder === event.key) stopRun(); };
hold.onblur = () => { if (holder !== undefined) stopRun(); };
// An assistive device can activate the button without a pointer or key pair.
hold.onclick = event => { if (event.detail === 0) startRun('hold'); };

button('upgrade').onclick = () => engine.cue('upgrade_success');
button('ore').onclick = () => engine.orePickup();
button('offline').onclick = () => engine.cue('offline_collect');
button('burst').onclick = () => {
  for (const id of ['debris_01', 'debris_02', 'rock_crunch_01', 'rock_crunch_02',
    'rock_crunch_03', 'rock_crunch_04', 'ui_secondary', 'ui_tab', 'ui_primary',
    'upgrade_success', 'offline_collect', 'sync_success'] as const) engine.audition(id);
};

let receiptId = 0;
for (const mode of ['manual', 'auto', 'failed', 'multi', 'duplicate', 'breakthrough']) {
  button(mode).onclick = () => {
    const operation = engine.beginSync(mode === 'auto' ? 'auto' : 'manual');
    const replay = mode === 'duplicate';
    const count = mode === 'failed' ? 0 : mode === 'multi' ? 3 : 1;
    const receipts = Array.from({ length: count }, () => ({
      submissionId: 'lab-' + (replay ? receiptId : ++receiptId),
      acceptedDeltaMeters: 1, acceptedRawPower: 1, alreadyApplied: replay,
    }));
    const before = engine.diagnostics().played;
    engine.finishSync(operation, { receipts, failed: mode === 'failed', breakthrough: mode === 'breakthrough' });
    const result = engine.diagnostics().played > before ? 'One cue scheduled' : 'No cue scheduled';
    write('sync-result', result + ' · ' + (receipts.map(r => r.submissionId).join(', ') || 'manual failure'));
    update();
  };
}
button('restore').onclick = () => engine.connectionRestored();

button('ownership').onclick = () => {
  owned = !owned;
  engine.setOwned(owned);
  if (!owned) stopRun();
  update();
};
button('visibility').onclick = () => {
  foreground = !foreground;
  engine.setVisible(foreground);
  if (!foreground) stopRun();
  update();
};
button('failure').onclick = async () => {
  if (corrupt) {
    corrupt = false;
    update();
    return;
  }
  busy = true;
  stopAll();
  await engine.dispose();
  corrupt = true;
  engine = new AudioEngine({
    fetchAsset: async (id, url, signal) => {
      if (corrupt && id === 'ui_primary') return new ArrayBuffer(8);
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(response.statusText);
      return response.arrayBuffer();
    },
  });
  engine.setOwned(owned);
  engine.setVisible(foreground);
  busy = unlocked = false;
  lastEvent = '';
  update();
};

for (const bus of ['master', 'sfx'] as const) {
  const mute = `${bus}Muted` as const;
  const volume = `${bus}Volume` as const;
  button(mute).onclick = () => {
    engine.setPreferences({ [mute]: !engine.preferences[mute] });
    if (engine.preferences[mute]) stopRun();
    update();
  };
  input(volume).oninput = () => {
    engine.setPreferences({ [volume]: Number(input(volume).value) / 100 });
    if (!engine.preferences[volume]) stopRun();
    update();
  };
}

const ids = Object.keys(manifest) as SoundId[];
const rows = new Map<SoundId, HTMLButtonElement>();
const table = document.querySelector('table')!;
for (const category of new Set(ids.map(id => manifest[id].category))) {
  const group = table.createTBody();
  const title = document.createElement('th');
  title.scope = 'rowgroup';
  title.colSpan = 4;
  title.textContent = category;
  group.insertRow().append(title);
  for (const id of ids.filter(id => manifest[id].category === category)) {
    const asset = manifest[id];
    const row = group.insertRow();
    const play = document.createElement('button');
    rows.set(id, play);
    play.textContent = id;
    play.dataset.sound = id;
    play.onclick = () => {
      if (id === 'drill_loop' && current && engine.diagnostics().loops.includes(id)) stopRun(false);
      else engine.audition(id);
      update();
    };
    row.insertCell().append(play);
    row.insertCell().textContent = String(Math.round(asset.duration * 1000));
    row.insertCell().textContent = asset.gainDb.toFixed(2);
    row.insertCell().textContent = String(asset.priority);
  }
}

function filterBank() {
  const term = input('search').value.toLowerCase().trim().replaceAll(' ', '_');
  let count = 0;
  for (const [id, control] of rows) {
    const match = id.includes(term) && (!input('only-loops').checked || manifest[id].loop);
    control.closest('tr')!.hidden = !match;
    if (match) count++;
  }
  for (const group of table.tBodies) group.hidden = !group.querySelector('tr:not([hidden]) td');
  write('matches', count + ' / ' + ids.length);
}
input('search').oninput = input('only-loops').onchange = filterBank;
filterBank();

let lastEvent = '';
function update() {
  const d = engine.diagnostics();
  const prefs = engine.preferences;
  const ready = unlocked && d.state === 'running';
  const complete = ready && !d.failed.length;
  const muted = prefs.masterMuted || prefs.sfxMuted || !prefs.masterVolume || !prefs.sfxVolume;
  const disabled = busy || !ready || !foreground || !owned || muted;
  for (const id of ['drill', 'sync']) {
    const fieldset = element(id) as HTMLFieldSetElement;
    if (fieldset.disabled !== disabled) fieldset.disabled = disabled;
  }
  for (const [id, control] of rows) {
    if (control.disabled !== disabled) control.disabled = disabled;
    if (manifest[id].loop) control.setAttribute('aria-pressed', String(d.loops.includes(id)));
  }
  button('failure').disabled = busy;
  button('unlock').disabled = busy || complete || !owned || !foreground;
  button('unlock').dataset.ready = String(complete);
  write('unlock', busy ? 'Loading…' : d.failed.length ? 'Retry audio' : ready ? 'Audio ready' : 'Unlock audio');
  write('ownership', owned ? 'Lose ownership' : 'Restore ownership');
  write('visibility', foreground ? 'Background' : 'Foreground');
  write('failure', corrupt ? 'Repair ui_primary' : 'Fail ui_primary');
  pressed('ownership', !owned);
  pressed('visibility', !foreground);
  pressed('failure', corrupt);
  const issue = !owned ? 'Restore ownership in Lifecycle.' : !foreground ? 'Return to foreground in Lifecycle.'
    : busy ? 'Preparing audio…' : d.failed.length ? 'Unavailable · ' + d.failed.join(', ')
    : !ready ? 'Unlock audio to enable playback.' : muted ? 'Output is muted.'
    : 'Local simulation · Escape stops playback.';
  write('notice', issue);
  for (const bus of ['master', 'sfx'] as const) {
    const mute = `${bus}Muted` as const;
    const volume = `${bus}Volume` as const;
    pressed(mute, prefs[mute]);
    write(mute, prefs[mute] ? 'Unmute' : 'Mute');
    input(volume).value = String(Math.round(prefs[volume] * 100));
    write(bus + 'Level', input(volume).value + '%');
  }

  const passive = d.loops.includes('passive_rig');
  const motor = d.loops.includes('drill_loop');
  pressed('passive', passive);
  for (const [id, on] of [['rig', passive], ['motor', motor]] as const) {
    element(id).dataset.on = String(on);
    element(id).setAttribute('aria-label', element(id).textContent + (on ? ' on' : ' off'));
  }
  write('session', current ? runs[current].label : motor ? 'Drill loop' : passive ? 'Auto-Rig' : 'Standby');
  const tenths = current ? Math.floor((performance.now() - started) / 100) : 0;
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
  write('clock', two(tenths / 600) + ':' + two(tenths / 10 % 60) + '.' + tenths % 10);
  write('blend', Math.round(d.fatigue.softening * 100) + '%');
  write('offset', d.fatigue.offsetDb.toFixed(1) + ' dB');
  write('state', d.state);
  write('rate', d.sampleRate ? d.sampleRate + ' Hz' : '—');
  write('voices', d.voices + ' / 10');
  write('cached', d.cached + ' / ' + ids.length);
  write('memory', (d.bytes / 1048576).toFixed(2) + ' MiB');
  write('dropped', d.dropped);
  write('played', d.played + ' played');
  const key = [d.played, d.dropped, d.events.length, d.events.at(-1)?.time].join('/');
  if (lastEvent === key) return;
  lastEvent = key;
  const events = element('events');
  events.replaceChildren();
  if (!d.events.length) events.textContent = 'Waiting for a cue…';
  for (const event of d.events.slice(-8).reverse()) {
    const row = document.createElement('div');
    const time = document.createElement('span');
    const action = document.createElement('b');
    time.textContent = event.time.toFixed(2) + 's';
    action.textContent = event.gainDb == null ? event.action : event.gainDb.toFixed(2) + ' dB';
    row.append(time, event.id, action);
    events.append(row);
  }
}

window.addEventListener('blur', () => stopRun(false));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopRun(false);
  // A real foreground transition supersedes the simulated background.
  else foreground = true;
});
let monitor: number;
window.addEventListener('pageshow', () => { monitor = window.setInterval(update, 125); });
window.addEventListener('pagehide', event => {
  window.clearInterval(monitor);
  stopRun(false);
  if (!event.persisted) void engine.dispose();
});
update();
