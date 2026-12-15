// app.js - the page: add loops, press a button, hear and download a full beat.
import { analyzeLoop } from './analyze.js?v=1797355298';
import { encodeWav, SR } from './dsp.js?v=1797355298';

const LIBRARY = [
  { file: 'loops/drums-main.wav', name: 'درامز أساسي' },
  { file: 'loops/hats.wav', name: 'هاي هات' },
  { file: 'loops/bass-sub.wav', name: 'باص' },
  { file: 'loops/keys-melody.wav', name: 'ميلودي بيانو' },
  { file: 'loops/pluck-melody.wav', name: 'ميلودي بلوك' },
  { file: 'loops/pad-chords.wav', name: 'باد كوردات' },
];

const TYPE_LABEL = { drums: 'درامز', bass: 'باص', melody: 'ميلودي' };

const state = { loops: [], targetBPM: 88, result: null, source: null, raf: 0 };
window.__state = state;

const $ = (id) => document.getElementById(id);
const statusEl = $('status');

function setStatus(t) { statusEl.textContent = t; }

let ctx = null;
function audioCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SR });
  return ctx;
}

function fmtTime(s) {
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

function uid() { return Math.random().toString(36).slice(2, 9); }

async function decodeToChannels(arrayBuffer) {
  const buf = await audioCtx().decodeAudioData(arrayBuffer);
  const chans = [];
  for (let i = 0; i < buf.numberOfChannels; i++) chans.push(new Float32Array(buf.getChannelData(i)));
  return { channels: chans, sampleRate: buf.sampleRate };
}

async function addLoopFromBuffer(name, channels, sampleRate) {
  setStatus('بيقيس اللوب...');
  await new Promise((r) => setTimeout(r, 20));
  const analysis = analyzeLoop(channels, sampleRate);
  const loop = { id: uid(), name, channels, sampleRate, analysis };
  state.loops.push(loop);
  renderList();
  setStatus(`${name}: ${TYPE_LABEL[analysis.type]} · ${analysis.bpm} BPM · ${analysis.key.name}`);
}

async function addFiles(files) {
  for (const f of files) {
    try {
      const buf = await f.arrayBuffer();
      const { channels, sampleRate } = await decodeToChannels(buf);
      await addLoopFromBuffer(f.name.replace(/\.(wav|mp3|m4a|ogg)$/i, ''), channels, sampleRate);
    } catch (err) {
      setStatus(`مقدرتش أقرا ${f.name} — جرّب WAV أو MP3`);
      console.error(err);
    }
  }
}

async function addLibraryFile(entry, btn) {
  if (btn.classList.contains('on')) return;
  btn.classList.add('on');
  try {
    const res = await fetch(entry.file);
    if (!res.ok) throw new Error('fetch ' + res.status);
    const { channels, sampleRate } = await decodeToChannels(await res.arrayBuffer());
    await addLoopFromBuffer(entry.name, channels, sampleRate);
  } catch (err) {
    btn.classList.remove('on');
    setStatus('مكتبة اللوبات مش متاحة دلوقتي');
    console.error(err);
  }
}

function renderList() {
  const list = $('list');
  list.innerHTML = '';
  for (const loop of state.loops) {
    const el = document.createElement('div');
    el.className = 'item';
    const a = loop.analysis;
    el.innerHTML = `
      <div>
        <div class="name">${loop.name}</div>
        <div class="meta">${a.bpm} BPM · ${a.key.name} · ${a.bars} بار · ${Math.round(a.duration)} ثانية</div>
      </div>
      <div class="ctl">
        <select data-id="${loop.id}">
          ${['drums', 'bass', 'melody'].map((t) => `<option value="${t}" ${a.type === t ? 'selected' : ''}>${TYPE_LABEL[t]}</option>`).join('')}
        </select>
        <button class="x" data-del="${loop.id}" title="شيل">✕</button>
      </div>`;
    list.appendChild(el);
  }
  list.querySelectorAll('select').forEach((sel) => {
    sel.addEventListener('change', () => {
      const loop = state.loops.find((l) => l.id === sel.dataset.id);
      if (loop) loop.analysis.type = sel.value;
    });
  });
  list.querySelectorAll('button.x').forEach((b) => {
    b.addEventListener('click', () => {
      state.loops = state.loops.filter((l) => l.id !== b.dataset.del);
      renderList();
    });
  });
}

function setProgress(p, text) {
  const bar = $('progress');
  bar.classList.remove('hidden');
  $('barfill').style.width = `${Math.round(p * 100)}%`;
  $('progresstext').textContent = text || '';
}

function showError(msg) {
  $('progress').classList.add('hidden');
  setStatus(msg);
  let e = document.querySelector('.err');
  if (!e) { e = document.createElement('p'); e.className = 'err'; $('progress').after(e); }
  e.textContent = msg;
}

function clearError() { const e = document.querySelector('.err'); if (e) e.remove(); }

// ---- build ----
async function makeBeat() {
  clearError();
  if (!state.loops.length) { showError('حط لوب واحد على الأقل الأول'); return; }
  const drums = state.loops.some((l) => l.analysis.type === 'drums');
  $('make').disabled = true;
  setStatus('بيشتغل...');
  setProgress(0.02, 'بيبدأ');
  console.log('makeBeat loops', state.loops.map((l) => l.name + ':' + l.analysis.type + ':' + l.analysis.bpm));
  const payload = {
    targetBPM: state.targetBPM,
    loops: state.loops.map((l) => ({
      id: l.id, name: l.name,
      channels: l.channels.map((c) => c.slice()),
      sampleRate: l.sampleRate,
      analysis: l.analysis,
    })),
  };
  try {
    const worker = new Worker('src/worker.js?v=1797355298', { type: 'module' });
    const out = await new Promise((resolve, reject) => {
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') setProgress(0.05 + m.p * 0.95, m.msg);
        else if (m.type === 'done') resolve(m);
        else if (m.type === 'error') reject(new Error(m.message));
      };
      worker.onerror = (e) => reject(new Error(e.message || 'worker error'));
      worker.postMessage(payload);
    });
    worker.terminate();
    finishBuild(out);
  } catch (err) {
    // fallback: do the work on the main thread if the worker cannot run
    try {
      const { buildBeat } = await import('./arrange.js?v=1797355298');
      const res = buildBeat({ loops: payload.loops, targetBPM: state.targetBPM, onProgress: (p, msg) => setProgress(0.05 + p * 0.95, msg) });
      finishBuild({
        channels: res.channels.map((c) => c.buffer),
        loop8: res.loop8.map((c) => c.buffer),
        meta: { bpm: res.bpm, key: res.key, duration: res.duration, sections: res.sections, roles: res.roles, bars: res.bars, semitones: res.semitones },
      });
    } catch (err2) {
      console.error(err, err2);
      showError('حصلت مشكلة في التوليد: ' + (err2.message || err2));
    }
  } finally {
    $('make').disabled = false;
  }
  if (!drums) setStatus('خلص — بس مفيش لوب درامز، البيت طلع من غير درامز');
}

function finishBuild(out) {
  const chans = out.channels.map((b) => new Float32Array(b));
  const loop = out.loop8.map((b) => new Float32Array(b));
  state.result = { channels: chans, loop8: loop, meta: out.meta };
  setProgress(1, 'خلص');
  setTimeout(() => $('progress').classList.add('hidden'), 900);
  $('result').classList.remove('hidden');
  renderSections(out.meta.sections);
  const m = out.meta;
  const secs = m.duration;
  $('specs').textContent = `${m.bars} بار · ${fmtTime(secs)} · ${m.bpm} BPM · مقام ${m.key.name} · الدرامز: ${m.roles.drums || '—'} · الباص: ${m.roles.bass || '—'} · الميلودي: ${m.roles.melody1 || '—'}`;
  setStatus('البيت جاهز — دوس شغّل');
  $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderSections(sections) {
  const wrap = $('sections');
  wrap.innerHTML = '';
  for (const s of sections) {
    const el = document.createElement('div');
    const cls = s.id === 'intro' || s.id === 'outro' ? 'intro' : s.id.startsWith('hook') ? 'hook' : '';
    el.className = 'sec ' + cls;
    el.innerHTML = `<b>${s.name}</b><small>${s.bars} بار · ${s.hint}</small>`;
    wrap.appendChild(el);
  }
}

// ---- playback ----
function stopPlayback() {
  if (state.source) { try { state.source.stop(); } catch (e) {} state.source = null; }
  cancelAnimationFrame(state.raf);
  $('play').textContent = 'شغّل';
  $('pfill').style.width = '0%';
}

function play() {
  if (!state.result) return;
  if (state.source) { stopPlayback(); return; }
  const c = audioCtx();
  if (c.state === 'suspended') c.resume();
  const { channels } = state.result;
  const buf = c.createBuffer(2, channels[0].length, SR);
  buf.copyToChannel(channels[0], 0);
  buf.copyToChannel(channels[1], 1);
  const src = c.createBufferSource();
  src.buffer = buf;
  src.connect(c.destination);
  const startedAt = c.currentTime;
  src.start();
  state.source = src;
  $('play').textContent = 'إيقاف مؤقت';
  const tick = () => {
    const t = c.currentTime - startedAt;
    const total = channels[0].length / SR;
    $('pfill').style.width = `${Math.min(100, (t / total) * 100)}%`;
    $('ptime').textContent = fmtTime(Math.min(t, total));
    if (t < total) state.raf = requestAnimationFrame(tick);
    else stopPlayback();
  };
  tick();
  src.onended = () => { if (state.source === src) stopPlayback(); };
}

// ---- download ----
function download(chans, name) {
  const wav = encodeWav(chans, SR);
  const blob = new Blob([wav], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ---- wiring ----
function wire() {
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('audio') || /\.(wav|mp3|m4a|ogg)$/i.test(f.name));
    if (files.length) addFiles(files);
  });
  $('pick').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', (e) => { if (e.target.files.length) addFiles([...e.target.files]); });

  const lib = $('lib');
  for (const entry of LIBRARY) {
    const b = document.createElement('button');
    b.textContent = entry.name;
    b.addEventListener('click', () => addLibraryFile(entry, b));
    lib.appendChild(b);
  }
  $('libbtn').addEventListener('click', () => lib.classList.toggle('hidden'));

  $('bpmUp').addEventListener('click', () => { state.targetBPM = Math.min(160, state.targetBPM + 2); $('bpm').textContent = state.targetBPM; });
  $('bpmDown').addEventListener('click', () => { state.targetBPM = Math.max(60, state.targetBPM - 2); $('bpm').textContent = state.targetBPM; });

  $('make').addEventListener('click', makeBeat);
  $('play').addEventListener('click', play);
  $('stop').addEventListener('click', stopPlayback);
  $('dl').addEventListener('click', () => {
    if (!state.result) return;
    download(state.result.channels, `Prod by lege - ${state.result.meta.bpm} BPM - ${state.result.meta.key.name}.wav`);
    setStatus('البيت اتنزّل');
  });
  $('dlLoop').addEventListener('click', () => {
    if (!state.result) return;
    download(state.result.loop8, `Prod by lege - ${state.result.meta.bpm} BPM - ${state.result.meta.key.name} loop 8 bars.wav`);
    setStatus('اللوب اتنزّل');
  });
}

wire();
setStatus('جاهز — ابدأ بلوب');
