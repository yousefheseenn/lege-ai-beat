// analyze.js - loop analysis: tempo, key, and what kind of loop it is.
import { SR, toMono, fftInPlace, biquadHighpass, applyBiquad } from './dsp.js?v=1797355298';

const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const KRUMHANSL_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KRUMHANSL_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export function noteName(tonic, mode) { return PITCH_NAMES[((tonic % 12) + 12) % 12]; }

// --- onset strength envelope (spectral flux) ---
export function onsetEnvelope(mono, sr = SR, win = 1024, hop = 512) {
  const frames = Math.max(1, Math.floor((mono.length - win) / hop) + 1);
  const env = new Float32Array(frames);
  const re = new Float32Array(win), im = new Float32Array(win);
  let prev = new Float32Array(win / 2);
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < win; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win);
      re[i] = (mono[off + i] || 0) * w; im[i] = 0;
    }
    fftInPlace(re, im);
    let flux = 0;
    for (let k = 1; k < win / 2; k++) {
      const mag = Math.log1p(10 * Math.hypot(re[k], im[k]));
      const d = mag - prev[k];
      if (d > 0) flux += d;
      prev[k] = mag;
    }
    env[f] = flux;
  }
  // remove DC and normalise
  const mean = env.reduce((a, b) => a + b, 0) / Math.max(1, env.length);
  for (let i = 0; i < env.length; i++) env[i] = Math.max(0, env[i] - mean);
  const mx = Math.max(...env, 1e-9);
  for (let i = 0; i < env.length; i++) env[i] /= mx;
  return { env, hop };
}

export function detectBPM(chans, sr = SR) {
  const mono = toMono(chans);
  const { env, hop } = onsetEnvelope(mono, sr);
  const fps = sr / hop;
  const dur = mono.length / sr;
  const maxLag = Math.min(env.length - 2, Math.round(fps * 1.2));
  const acf = new Float32Array(maxLag + 2);
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < env.length; i++) s += env[i] * env[i + lag];
    acf[lag] = s / Math.max(1, env.length - lag);
  }
  let mx = 0;
  for (let i = 1; i < acf.length; i++) if (acf[i] > mx) mx = acf[i];
  if (mx <= 0) return { bpm: 88, confidence: 0 };
  for (let i = 0; i < acf.length; i++) acf[i] /= mx;
  const at = (lag) => {
    if (lag < 1) return 0;
    const l = Math.floor(lag), f = lag - l;
    const a = acf[l] || 0, b = acf[Math.min(l + 1, acf.length - 1)] || 0;
    return a * (1 - f) + b * f;
  };
  const weights = [1, 0.6, 0.4, 0.25];
  const scoreAt = (bpm) => {
    const beatLag = (60 / bpm) * fps;
    let score = 0, wsum = 0;
    for (let k = 1; k <= 4; k++) {
      const lag = beatLag * k;
      if (lag > maxLag) break;
      score += at(lag) * weights[k - 1];
      wsum += weights[k - 1];
    }
    score = wsum > 0 ? score / wsum : 0;
    const bars = (dur * bpm) / 240;
    const near = Math.abs(bars - Math.round(bars));
    const nice = [1, 2, 3, 4, 6, 8, 12, 16].includes(Math.round(bars)) ? 1 : 0.9;
    const prior = nice * (1 - Math.min(0.5, near) * 1.1);
    const pref = bpm >= 72 && bpm <= 148 ? 1 : 0.94;
    return score * (0.6 + 0.4 * prior) * pref;
  };
  let best = { bpm: 88, score: -1 };
  for (let bpm = 60; bpm <= 180; bpm += 0.5) {
    const sc = scoreAt(bpm);
    if (sc > best.score) best = { bpm, score: sc };
  }
  return { bpm: Math.round(best.bpm * 10) / 10, confidence: Math.min(1, best.score) };
}

export function chroma(chans, sr = SR, win = 8192, hop = 4096) {
  const mono = toMono(chans);
  const acc = new Float64Array(12);
  const re = new Float32Array(win), im = new Float32Array(win);
  const frames = Math.max(1, Math.floor((mono.length - win) / hop) + 1);
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < win; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win);
      re[i] = (mono[off + i] || 0) * w; im[i] = 0;
    }
    fftInPlace(re, im);
    for (let k = 1; k < win / 2; k++) {
      const freq = (k * sr) / win;
      if (freq < 80 || freq > 4000) continue;
      const mag = Math.pow(Math.hypot(re[k], im[k]), 2);
      if (mag < 1e-6) continue;
      const midi = 69 + 12 * Math.log2(freq / 440);
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      const cents = Math.abs(midi - Math.round(midi));
      const wgt = mag * Math.max(0, 1 - cents);
      acc[pc] += wgt;
    }
  }
  const total = acc.reduce((a, b) => a + b, 0) || 1;
  return Array.from(acc, (v) => v / total);
}

export function bassRoot(chans, sr = SR) {
  const mono = toMono(chans);
  const hist = new Float64Array(12);
  const win = 8192, hop = 4096;
  const re = new Float32Array(win), im = new Float32Array(win);
  const frames = Math.max(1, Math.floor((mono.length - win) / hop) + 1);
  for (let f = 0; f < frames; f++) {
    const off = f * hop;
    for (let i = 0; i < win; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win); re[i] = (mono[off + i] || 0) * w; im[i] = 0; }
    fftInPlace(re, im);
    let bestK = -1, bestM = 0;
    for (let k = 1; k < win / 2; k++) {
      const freq = (k * sr) / win;
      if (freq < 60 || freq > 170) continue;
      const m = Math.hypot(re[k], im[k]);
      if (m > bestM) { bestM = m; bestK = k; }
    }
    if (bestK > 0 && bestM > 0) {
      const midi = 69 + 12 * Math.log2(((bestK * sr) / win) / 440);
      hist[((Math.round(midi) % 12) + 12) % 12] += bestM;
    }
  }
  const tot = hist.reduce((a, b) => a + b, 0) || 1;
  return Array.from(hist, (v) => v / tot);
}

export function detectKey(chans, sr = SR, chromaIn = null) {
  const c = chromaIn || chroma(chans, sr);
  const root = bassRoot(chans, sr);
  const all = [];
  for (let t = 0; t < 12; t++) {
    for (const [mode, prof] of [['major', KRUMHANSL_MAJOR], ['minor', KRUMHANSL_MINOR]]) {
      let s = 0;
      for (let i = 0; i < 12; i++) s += c[(t + i) % 12] * prof[i];
      s += 0.3 * root[t] + 0.6 * c[t];
      all.push({ score: s, tonic: t, mode });
    }
  }
  all.sort((a, b) => b.score - a.score);
  const best = all[0];
  const margin = best.score - (all[1]?.score || 0);
  return { tonic: best.tonic, mode: best.mode, name: noteName(best.tonic, best.mode), margin };
}

let chansRef = null;
function peakOf(chans) { let p = 0; for (const d of chans) for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > p) p = v; } return p; }
function rmsOf(chans) { let s = 0, n = 0; for (const d of chans) { for (let i = 0; i < d.length; i++) s += d[i] * d[i]; n += d.length; } return Math.sqrt(s / Math.max(1, n)); }
function gapRatio(mono, sr) {
  const win = Math.round(sr * 0.02);
  const frames = Math.floor(mono.length / win);
  const e = new Float32Array(frames);
  for (let f = 0; f < frames; f++) { let s = 0; for (let i = 0; i < win; i++) s += mono[f * win + i] ** 2; e[f] = Math.sqrt(s / win); }
  const sorted = Array.from(e).sort((a, b) => a - b);
  const ref = sorted[Math.floor(frames * 0.9)] || 1e-9;
  let gaps = 0;
  for (let f = 0; f < frames; f++) if (e[f] < ref * 0.12) gaps++;
  return gaps / Math.max(1, frames);
}
function spectralFeatures(mono, sr = SR, win = 4096) {
  const re = new Float32Array(win), im = new Float32Array(win);
  let lowE = 0, midE = 0, highE = 0, tot = 0, cNum = 0, cDen = 0, logSum = 0, linSum = 0, nBins = 0;
  const frames = Math.max(1, Math.floor(mono.length / win));
  for (let f = 0; f < frames; f++) {
    const off = f * win;
    for (let i = 0; i < win; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win);
      re[i] = (mono[off + i] || 0) * w; im[i] = 0;
    }
    fftInPlace(re, im);
    for (let k = 1; k < win / 2; k++) {
      const freq = (k * sr) / win;
      const mag = Math.hypot(re[k], im[k]);
      const e = mag * mag;
      tot += e;
      cNum += freq * e; cDen += e;
      if (freq < 160) lowE += e; else if (freq < 2000) midE += e; else highE += e;
      logSum += Math.log(mag + 1e-9); linSum += mag; nBins++;
    }
  }
  const flat = Math.exp(logSum / Math.max(1, nBins)) / Math.max(1e-9, linSum / Math.max(1, nBins));
  const crest = peakOf(chansRef) / Math.max(1e-9, rmsOf(chansRef));
  const gaps = gapRatio(mono, sr);
  return { lowRatio: lowE / Math.max(tot, 1e-9), midRatio: midE / Math.max(tot, 1e-9), highRatio: highE / Math.max(tot, 1e-9), centroid: cNum / Math.max(cDen, 1e-9), flat, crest, gaps };
}

function percussiveness(chans, sr = SR) {
  const mono = toMono(chans);
  const { env } = onsetEnvelope(mono, sr);
  let peaks = 0, flux = 0;
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] > 0.35 && env[i] >= env[i - 1] && env[i] >= env[i + 1]) peaks++;
    flux += Math.abs(env[i] - env[i - 1]);
  }
  const dur = mono.length / sr;
  return { density: peaks / dur, flux: flux / env.length };
}

function tonality(chans, sr = SR) {
  const c = chroma(chans, sr).slice().sort((a, b) => b - a);
  return c[0] + c[1] + c[2];
}

export function classify(chans, sr = SR) {
  chansRef = chans;
  const mono = toMono(chans);
  const sp = spectralFeatures(mono, sr);
  const perc = percussiveness(chans, sr);
  const tonal = tonality(chans, sr);
  const densityNorm = Math.min(1, perc.density / 5);
  const gapNorm = Math.min(1, sp.gaps / 0.35);
  const crestNorm = Math.min(1, Math.max(0, (sp.crest - 1.5) / 4));
  const scores = {
    drums: 1.3 * densityNorm + 1.1 * Math.min(1, sp.highRatio * 10) + 1.5 * gapNorm + 0.7 * crestNorm + 0.4 * Math.min(1, sp.flat * 8),
    bass: 1.7 * sp.lowRatio + 1.3 * Math.max(0, 1 - sp.centroid / 350) + 0.8 * (1 - crestNorm) + 0.6 * (1 - gapNorm),
    melody: 1.5 * sp.midRatio + 1.0 * tonal + 0.7 * (1 - gapNorm) * 0.5 + 0.5 * Math.max(0, Math.min(1, (sp.centroid - 150) / 700)),
  };
  let type = 'melody';
  if (scores.drums >= scores.bass && scores.drums >= scores.melody) type = 'drums';
  else if (scores.bass >= scores.melody) type = 'bass';
  // a loop with no lows and no highs is a plucked/keys part, not drums
  if (type === 'drums' && sp.highRatio < 0.012 && sp.lowRatio < 0.35) {
    type = scores.melody >= scores.bass ? 'melody' : 'bass';
  }
  return { type, features: { ...sp, ...perc, tonal, scores } };
}

export function analyzeLoop(chans, sr = SR) {
  const mono = toMono(chans);
  const duration = mono.length / sr;
  const tempo = detectBPM(chans, sr);
  const chromaVec = chroma(chans, sr);
  const key = detectKey(chans, sr, chromaVec);
  const cls = classify(chans, sr);
  const bars = Math.max(0.25, (duration * tempo.bpm) / (60 * 4));
  return {
    duration,
    bpm: tempo.bpm,
    bpmConfidence: tempo.confidence,
    key,
    chroma: chromaVec,
    type: cls.type,
    features: cls.features,
    bars: Math.round(bars * 4) / 4,
  };
}
