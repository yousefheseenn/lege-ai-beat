// arrange.js - turns a pile of loops into a full beat: arrangement, mix, master.
import * as dsp from './dsp.js?v=1797355298';

export const SR = 44100;

export const SECTIONS = [
  { id: 'intro', name: 'إنترو', bars: 8, hint: 'الميلودي لوحده بفلتر وفينيل' },
  { id: 'verse1', name: 'فيرس', bars: 16, hint: 'الدرامز من أول بار، الباص بعد ٤ بار' },
  { id: 'hook1', name: 'هوك', bars: 8, hint: 'ميلودي أوكتاف أعلى وباص أنشط' },
  { id: 'break', name: 'بريك', bars: 4, hint: 'الدرامز والباص يقفوا، ميلودي بريفيرب' },
  { id: 'verse2', name: 'فيرس ٢', bars: 16, hint: 'الدرامز ترجع والميلودي chop' },
  { id: 'hook2', name: 'هوك ٢', bars: 8, hint: 'نفس الهوك' },
  { id: 'outro', name: 'أوتو', bars: 8, hint: 'الدرامز والباص يخرجوا تدريجي' },
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function semitonesBetween(fromKey, toKey) {
  let s = toKey.tonic - fromKey.tonic;
  s = ((((s % 12) + 12) % 12) + 6) % 12 - 6; // nearest interval in [-6..5]
  if (fromKey.mode !== toKey.mode) s += toKey.mode === 'major' ? 3 : -3;
  if (s > 6) s -= 12; if (s < -6) s += 12;
  return s;
}

// pick the transposition that puts the loop's pitch content on the target key's scale
export function bestShift(loopChroma, targetKey) {
  if (!loopChroma || !loopChroma.length) return 0;
  const scale = targetKey.mode === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  let best = { shift: 0, score: -1 };
  for (let sh = -6; sh <= 6; sh++) {
    let sc = 0;
    for (const d of scale) sc += loopChroma[(((targetKey.tonic + d - sh) % 12) + 12) % 12];
    sc += 0.2 * loopChroma[(((targetKey.tonic - sh) % 12) + 12) % 12];
    sc -= 0.03 * Math.abs(sh);
    if (sc > best.score + 1e-6 || (Math.abs(sc - best.score) <= 1e-6 && Math.abs(sh) < Math.abs(best.shift))) best = { shift: sh, score: sc };
  }
  return best.shift;
}

// stretch a loop so it lands on the target tempo/key and ends exactly on a bar line
function prepareLoop(loop, targetBPM, targetKey, sr) {
  // if the loop already sits on whole bars at the target tempo, leave its tempo alone
  const barsAt = (loop.analysis.duration * targetBPM) / 240;
  const nearInt = Math.abs(barsAt - Math.round(barsAt)) / Math.max(1, Math.round(barsAt)) < 0.06 && Math.round(barsAt) >= 1;
  const srcBPM = nearInt ? targetBPM : (loop.analysis.bpm > 0 ? loop.analysis.bpm : targetBPM);
  const semis = loop.analysis.type === 'drums' ? 0 : (loop.analysis.chroma && loop.analysis.chroma.length
    ? bestShift(loop.analysis.chroma, targetKey)
    : semitonesBetween(loop.analysis.key, targetKey));
  const tempoRatio = targetBPM / srcBPM;
  let chans = dsp.toStereo(loop.channels);
  chans = dsp.pitchShiftToTempo(chans, semis, tempoRatio);
  const barSamples = (4 * 60 * sr) / targetBPM;
  const bars = Math.max(1, Math.round((chans[0].length / sr) * (targetBPM / (4 * 60))));
  const want = Math.round(bars * barSamples);
  const out = chans.map((d) => {
    const b = new Float32Array(want);
    b.set(d.subarray(0, Math.min(d.length, want)));
    return b;
  });
  // tiny fade at the very end so a tiled repeat doesn't click
  dsp.fade(out, want - Math.min(256, want), want, 'out');
  return { chans: out, bars, semitones: semis, srcBPM };
}

function tileInto(dest, src, destStart, bars, barSamples, gain = 1) {
  const loopLen = src[0].length;
  const total = Math.round(bars * barSamples);
  for (let p = 0; p < total; p += loopLen) {
    dsp.mixInto(dest, src, destStart + p, gain, 0, Math.min(loopLen, total - p));
  }
}

// chop a loop into eighth notes and replay them in a new order
function chopLoop(src, barSamples, pattern, gain = 1) {
  const bars = Math.max(1, Math.round(src[0].length / barSamples));
  const out = src.map(() => new Float32Array(src[0].length));
  const eighth = Math.round(barSamples / 8);
  for (let bar = 0; bar < bars; bar++) {
    for (let slot = 0; slot < 8; slot++) {
      const pick = pattern[(bar * 8 + slot) % pattern.length];
      if (pick < 0) continue;
      const destPos = Math.round(bar * barSamples + slot * eighth);
      const srcPos = Math.round((pick % 8) * eighth);
      const len = Math.min(eighth, src[0].length - srcPos, out[0].length - destPos);
      if (len <= 0) continue;
      for (let c = 0; c < out.length; c++) {
        for (let i = 0; i < len; i++) {
          const env = Math.min(1, i / 60) * Math.min(1, (len - i) / 120);
          out[c][destPos + i] += src[c][srcPos + i] * env * gain;
        }
      }
    }
  }
  return out;
}

function subBassLayer(bars, barSamples, sr, rootHz, gain = 0.5) {
  const n = Math.round(bars * barSamples);
  const out = [new Float32Array(n), new Float32Array(n)];
  const beat = barSamples / 4;
  for (let bar = 0; bar < bars; bar++) {
    for (let b = 0; b < 4; b++) {
      if (b % 2 === 1 && bar % 2 === 1) continue;
      const start = Math.round(bar * barSamples + b * beat);
      const dur = Math.round(beat * 0.9);
      for (let i = 0; i < dur && start + i < n; i++) {
        const t = i / sr;
        const env = (1 - Math.exp(-t * 400)) * Math.exp(-t * 2.6);
        const v = Math.sin(2 * Math.PI * rootHz * t) * env * gain;
        out[0][start + i] += v; out[1][start + i] += v;
      }
    }
  }
  return out;
}

function pickRoles(loops) {
  const drums = loops.filter((l) => l.analysis.type === 'drums');
  const bass = loops.filter((l) => l.analysis.type === 'bass');
  const mel = loops.filter((l) => l.analysis.type === 'melody');
  const byPerc = (a, b) => (a.analysis.features?.density ?? 0) - (b.analysis.features?.density ?? 0);
  const melodies = mel.slice().sort(byPerc);
  return {
    drums: drums[0] || null,
    hats: drums[1] || null,
    bass: bass[0] || null,
    pad: melodies.length > 2 ? melodies[0] : null,
    melody1: melodies.length > 2 ? melodies[1] : melodies[0] || null,
    melody2: melodies.length > 2 ? melodies[2] : melodies[1] || null,
  };
}

function keyOfLoop(loop) { return loop.analysis.key; }

export function chooseTargetKey(loops) {
  const harmonic = loops.filter((l) => l.analysis.type !== 'drums');
  const pool = harmonic.length ? harmonic : loops;
  let best = pool[0].analysis.key;
  let bestMargin = -Infinity;
  for (const l of pool) {
    const m = l.analysis.key.margin ?? 0;
    if (m > bestMargin) { bestMargin = m; best = l.analysis.key; }
  }
  return best;
}

export function chooseTargetBPM(loops) {
  const drums = loops.filter((l) => l.analysis.type === 'drums' && l.analysis.bpmConfidence > 0.3);
  const pool = drums.length ? drums : loops;
  const vals = pool.map((l) => l.analysis.bpm).sort((a, b) => a - b);
  const mid = vals[Math.floor(vals.length / 2)] || 88;
  return Math.round(mid);
}

// main entry
export function buildBeat({ loops, targetBPM, sr = SR, onProgress = () => {} }) {
  if (!loops.length) throw new Error('مفيش لوبات');
  const bpm = targetBPM || chooseTargetBPM(loops);
  const key = chooseTargetKey(loops);
  const barSamples = (4 * 60 * sr) / bpm;
  const roles = pickRoles(loops);
  const totalBars = SECTIONS.reduce((a, s) => a + s.bars, 0);
  const total = Math.round(totalBars * barSamples);

  onProgress(0.05, 'بيقرا اللوبات ويظبط السرعة');
  const prep = {};
  for (const l of loops) {
    prep[l.id] = prepareLoop(l, bpm, key, sr);
  }
  const stem = (loop) => (loop && prep[loop.id] ? prep[loop.id].chans : null);
  const octaveUp = new Map();
  const octaveUpOf = (loop) => {
    if (!loop) return null;
    if (!octaveUp.has(loop.id)) {
      const src = stem(loop);
      octaveUp.set(loop.id, src ? dsp.pitchShiftToTempo(src, 12, 1) : null);
    }
    return octaveUp.get(loop.id);
  };

  const drumsBus = [new Float32Array(total), new Float32Array(total)];
  const bassBus = [new Float32Array(total), new Float32Array(total)];
  const melBus = [new Float32Array(total), new Float32Array(total)];
  const padBus = [new Float32Array(total), new Float32Array(total)];
  const fxBus = [new Float32Array(total + Math.round(sr * 2)), new Float32Array(total + Math.round(sr * 2))];

  let pos = 0;
  const plan = [];
  for (const section of SECTIONS) {
    const start = Math.round(pos * barSamples);
    const len = Math.round(section.bars * barSamples);
    plan.push({ ...section, startSample: start, startBar: pos });
    const d = [new Float32Array(len), new Float32Array(len)];
    const b = [new Float32Array(len), new Float32Array(len)];
    const m = [new Float32Array(len), new Float32Array(len)];
    const p = [new Float32Array(len), new Float32Array(len)];
    let wet = 0;
    const melGain = section.id === 'verse1' || section.id === 'verse2' ? 0.62 : 0.8;

    if (section.id === 'intro') {
      const mel = stem(roles.melody1) || stem(roles.melody2);
      if (mel) tileInto(m, mel, 0, section.bars, barSamples, melGain);
      const pd = stem(roles.pad);
      if (pd) tileInto(p, pd, 0, section.bars, barSamples, 0.5);
      wet = 0.28;
    } else if (section.id === 'verse1') {
      const dr = stem(roles.drums);
      if (dr) tileInto(d, dr, 0, section.bars, barSamples, 0.95);
      const bs = stem(roles.bass);
      if (bs) tileInto(b, bs, Math.round(4 * barSamples), section.bars - 4, barSamples, 0.9);
      const mel = stem(roles.melody1);
      if (mel) tileInto(m, mel, 0, section.bars, barSamples, melGain);
      const pd = stem(roles.pad);
      if (pd) tileInto(p, pd, 0, section.bars, barSamples, 0.42);
      wet = 0.1;
    } else if (section.id === 'hook1' || section.id === 'hook2') {
      const dr = stem(roles.drums);
      if (dr) tileInto(d, dr, 0, section.bars, barSamples, 1.0);
      const ht = stem(roles.hats);
      if (ht) tileInto(d, ht, 0, section.bars, barSamples, 0.4);
      const bs = stem(roles.bass);
      if (bs) tileInto(b, bs, 0, section.bars, barSamples, 1.0);
      const lead = roles.melody2 || roles.melody1;
      const up = octaveUpOf(lead);
      if (up) tileInto(m, up, 0, section.bars, barSamples, 0.62);
      const base = stem(roles.melody1);
      if (base && roles.melody2) tileInto(m, base, 0, section.bars, barSamples, 0.35);
      const pd = stem(roles.pad);
      if (pd) tileInto(p, pd, 0, section.bars, barSamples, 0.5);
      wet = 0.16;
    } else if (section.id === 'break') {
      const mel = stem(roles.melody1);
      if (mel) tileInto(m, mel, 0, section.bars, barSamples, 0.7);
      const pd = stem(roles.pad);
      if (pd) tileInto(p, pd, 0, section.bars, barSamples, 0.6);
      wet = 0.55;
    } else if (section.id === 'verse2') {
      const dr = stem(roles.drums);
      if (dr) tileInto(d, dr, 0, section.bars, barSamples, 0.92);
      const bs = stem(roles.bass);
      if (bs) tileInto(b, bs, 0, section.bars, barSamples, 0.85);
      const mel = stem(roles.melody1);
      if (mel) {
        const chopped = chopLoop(mel, barSamples, [0, 1, -1, 2, 3, -1, 1, 4], 0.95);
        tileInto(m, chopped, 0, section.bars, barSamples, melGain);
      }
      const pd = stem(roles.pad);
      if (pd) tileInto(p, pd, 0, section.bars, barSamples, 0.35);
      wet = 0.12;
    } else if (section.id === 'outro') {
      const dr = stem(roles.drums);
      if (dr) { tileInto(d, dr, 0, section.bars, barSamples, 0.95); dsp.fade(d, 0, len, 'out'); }
      const bs = stem(roles.bass);
      if (bs) { tileInto(b, bs, 0, section.bars, barSamples, 0.9); dsp.fade(b, 0, len, 'out'); }
      const mel = stem(roles.melody1);
      if (mel) tileInto(m, mel, 0, section.bars, barSamples, melGain);
      const pd = stem(roles.pad);
      if (pd) tileInto(p, pd, 0, section.bars, barSamples, 0.45);
      wet = 0.3;
    }

    // per-section colouring
    if (section.id === 'intro') {
      if (m[0].some((v) => v !== 0)) dsp.sweepLowpass(m, 500, 9000, sr);
      if (p[0].some((v) => v !== 0)) dsp.sweepLowpass(p, 400, 5000, sr);
    }
    if (section.id === 'verse1' || section.id === 'verse2') {
      if (d[0].some((v) => v !== 0)) dsp.applyBiquad(d, dsp.biquadHighShelf(3500, -2.5, sr));
      if (m[0].some((v) => v !== 0)) dsp.applyBiquad(m, dsp.biquadPeaking(2400, 1.0, -2.2, sr));
    }
    if (section.id === 'hook1' || section.id === 'hook2') {
      if (d[0].some((v) => v !== 0)) dsp.applyBiquad(d, dsp.biquadHighShelf(4000, 1.5, sr));
    }
    if (section.id === 'break') {
      if (m[0].some((v) => v !== 0)) dsp.sweepLowpass(m, 9000, 5200, sr);
    }
    if (section.id === 'outro') {
      if (m[0].some((v) => v !== 0)) dsp.sweepLowpass(m, 9000, 1400, sr);
    }

    // hook sub-bass under the bass loop
    if ((section.id === 'hook1' || section.id === 'hook2') && !roles.bass) {
      const sub = subBassLayer(section.bars, barSamples, sr, 55, 0.35);
      for (let c = 0; c < 2; c++) for (let i = 0; i < len; i++) b[c][i] += sub[c][i];
    }

    // vinyl texture on the intro
    if (section.id === 'intro') {
      const vn = dsp.vinylNoise(len, sr);
      for (let c = 0; c < 2; c++) for (let i = 0; i < len; i++) p[c][i] += vn[c][i] * 0.5;
    }

    // reverb send (kept per section so tails spill over the next section)
    if (wet > 0 && (m[0].some((v) => v !== 0) || p[0].some((v) => v !== 0))) {
      const send = [new Float32Array(len), new Float32Array(len)];
      for (let c = 0; c < 2; c++) for (let i = 0; i < len; i++) send[c][i] = m[c][i] * 0.8 + p[c][i] * 0.5;
      const wetted = dsp.reverb(send, { wet: 1, room: 0.84, damp: 0.4, sr });
      for (let c = 0; c < 2; c++) for (let i = 0; i < len; i++) fxBus[c][start + i] += wetted[c][i] * wet * 0.6;
    }

    for (let c = 0; c < 2; c++) {
      for (let i = 0; i < len; i++) {
        drumsBus[c][start + i] += d[c][i];
        bassBus[c][start + i] += b[c][i];
        melBus[c][start + i] += m[c][i];
        padBus[c][start + i] += p[c][i];
      }
    }
    pos += section.bars;
    onProgress(0.05 + 0.5 * (pos / totalBars), `بيبني ${section.name}`);
  }

  onProgress(0.62, 'بيخلط الدرامز والباص');
  dsp.applyBiquad(drumsBus, dsp.biquadHighpass(28, 0.7, sr));
  dsp.compress(drumsBus, { threshold: -20, ratio: 3, attack: 0.008, release: 0.12, makeup: 1.5, sr });
  dsp.saturate(drumsBus, 1.25, 0.3);

  dsp.applyBiquad(bassBus, dsp.biquadHighpass(32, 0.7, sr));
  dsp.applyBiquad(bassBus, dsp.biquadLowpass(9000, 0.7, sr));
  dsp.compress(bassBus, { threshold: -22, ratio: 2.5, attack: 0.012, release: 0.18, makeup: 1.0, sr });
  dsp.saturate(bassBus, 1.4, 0.35);

  onProgress(0.72, 'بينضف الميلودي');
  dsp.applyBiquad(melBus, dsp.biquadHighpass(160, 0.7, sr));
  dsp.applyBiquad(melBus, dsp.biquadPeaking(420, 1.0, -1.8, sr));
  dsp.applyBiquad(padBus, dsp.biquadHighpass(220, 0.7, sr));
  dsp.applyBiquad(fxBus, dsp.biquadHighpass(320, 0.7, sr));
  dsp.applyBiquad(fxBus, dsp.biquadLowpass(9000, 0.7, sr));

  onProgress(0.8, 'بيجمع الميكس');
  const mix = [new Float32Array(total), new Float32Array(total)];
  const gains = { drums: 0.95, bass: 0.85, mel: 0.8, pad: 0.42, fx: 0.5 };
  for (let c = 0; c < 2; c++) {
    for (let i = 0; i < total; i++) {
      mix[c][i] = drumsBus[c][i] * gains.drums + bassBus[c][i] * gains.bass +
        melBus[c][i] * gains.mel + padBus[c][i] * gains.pad + fxBus[c][i] * gains.fx;
    }
  }

  onProgress(0.88, 'ماستر');
  dsp.compress(mix, { threshold: -20, ratio: 2.4, attack: 0.02, release: 0.22, makeup: 4, sr });
  const r0 = dsp.rms(mix);
  if (r0 > 1e-6) {
    const g = Math.min(dsp.dbToGain(14), dsp.dbToGain(-11.5) / r0);
    if (g > 1) dsp.scale(mix, g);
  }
  dsp.limit(mix, -2.6, 6, 110, sr);
  dsp.normalizePeak(mix, -2.6);

  // 8-bar loop = the second hook, which is the fullest section
  const hook = plan.find((s) => s.id === 'hook2') || plan[2];
  const loopLen = Math.round(8 * barSamples);
  const loop = mix.map((d) => d.slice(hook.startSample, hook.startSample + loopLen));
  dsp.normalizePeak(loop, -2.6);

  onProgress(1, 'خلص');
  return {
    channels: mix,
    sampleRate: sr,
    loop8: loop,
    bpm,
    key,
    bars: totalBars,
    duration: total / sr,
    sections: plan,
    roles: {
      drums: roles.drums?.name || null,
      hats: roles.hats?.name || null,
      bass: roles.bass?.name || null,
      melody1: roles.melody1?.name || null,
      melody2: roles.melody2?.name || null,
      pad: roles.pad?.name || null,
    },
    semitones: Object.fromEntries(loops.map((l) => [l.name, prep[l.id].semitones])),
  };
}
