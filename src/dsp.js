// dsp.js - small self-contained DSP kit used by the beat engine.
// Runs in the browser and in node (same code, no dependencies).

export const SR = 44100;

export const dbToGain = (db) => Math.pow(10, db / 20);
export const gainToDb = (g) => 20 * Math.log10(Math.max(g, 1e-9));

export function numChannels(chans) { return chans.length; }
export function numFrames(chans) { return chans[0].length; }

export function toMono(chans) {
  const n = numFrames(chans), ch = numChannels(chans);
  const out = new Float32Array(n);
  for (let c = 0; c < ch; c++) {
    const s = chans[c];
    for (let i = 0; i < n; i++) out[i] += s[i] / ch;
  }
  return out;
}

export function toStereo(chans) {
  if (chans.length === 2) return chans;
  const m = chans.length === 1 ? chans[0] : toMono(chans);
  return [m.slice(), m.slice()];
}

export function rms(chans, from = 0, to = null) {
  const n = numFrames(chans);
  const a = Math.max(0, from | 0);
  const b = to == null ? n : Math.min(n, to | 0);
  if (b <= a) return 0;
  let s = 0;
  for (let c = 0; c < chans.length; c++) {
    const d = chans[c];
    for (let i = a; i < b; i++) s += d[i] * d[i];
  }
  return Math.sqrt(s / ((b - a) * chans.length));
}

export function peak(chans) {
  let p = 0;
  for (const d of chans) for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > p) p = v; }
  return p;
}

export function scale(chans, g) {
  for (const d of chans) for (let i = 0; i < d.length; i++) d[i] *= g;
  return chans;
}

export function normalizePeak(chans, targetDb = -1) {
  const p = peak(chans);
  if (p > 1e-9) scale(chans, dbToGain(targetDb) / p);
  return chans;
}

export function trimSilence(chans, sr = SR, thresh = 0.004) {
  const m = toMono(chans);
  let start = 0, end = m.length - 1;
  while (start < m.length && Math.abs(m[start]) < thresh) start++;
  while (end > start && Math.abs(m[end]) < thresh) end--;
  const pad = Math.floor(sr * 0.01);
  start = Math.max(0, start - pad);
  end = Math.min(m.length, end + pad + 1);
  return chans.map((d) => d.slice(start, end));
}

export function copyChans(chans) { return chans.map((d) => d.slice()); }

// ---------------------------------------------------------------- FFT
export function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

// ---------------------------------------------------------------- biquads
export function biquadLowpass(freq, Q, sr = SR) {
  const w = 2 * Math.PI * Math.min(freq, sr * 0.49) / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * Q);
  const b0 = (1 - cs) / 2, b1 = 1 - cs, b2 = (1 - cs) / 2, a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
export function biquadHighpass(freq, Q, sr = SR) {
  const w = 2 * Math.PI * Math.min(freq, sr * 0.49) / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * Q);
  const b0 = (1 + cs) / 2, b1 = -(1 + cs), b2 = (1 + cs) / 2, a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
export function biquadPeaking(freq, Q, gainDb, sr = SR) {
  const A = Math.pow(10, gainDb / 40), w = 2 * Math.PI * Math.min(freq, sr * 0.49) / sr;
  const cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * Q);
  const b0 = 1 + al * A, b1 = -2 * cs, b2 = 1 - al * A, a0 = 1 + al / A, a1 = -2 * cs, a2 = 1 - al / A;
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
export function biquadHighShelf(freq, gainDb, sr = SR) {
  const A = Math.pow(10, gainDb / 40), w = 2 * Math.PI * Math.min(freq, sr * 0.49) / sr;
  const cs = Math.cos(w), sn = Math.sin(w), S = 1;
  const al = (sn / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
  const tsa = 2 * Math.sqrt(A) * al;
  const b0 = A * ((A + 1) + (A - 1) * cs + tsa), b1 = -2 * A * ((A - 1) + (A + 1) * cs), b2 = A * ((A + 1) + (A - 1) * cs - tsa);
  const a0 = (A + 1) - (A - 1) * cs + tsa, a1 = 2 * ((A - 1) - (A + 1) * cs), a2 = (A + 1) - (A - 1) * cs - tsa;
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

export function applyBiquad(chans, coef) {
  const [b0, b1, b2, a1, a2] = coef;
  for (const d of chans) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < d.length; i++) {
      const x = d[i];
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y; d[i] = y;
    }
  }
  return chans;
}

// lowpass whose cutoff moves from f0 to f1 across the buffer (block-wise coefficient update)
export function sweepLowpass(chans, f0, f1, sr = SR, block = 128, Q = 0.707) {
  const n = numFrames(chans);
  const states = chans.map(() => [0, 0, 0, 0]);
  let coef = biquadLowpass(f0, Q, sr);
  for (let i = 0; i < n; i++) {
    if (i % block === 0) {
      const t = i / Math.max(1, n - 1);
      const f = f0 * Math.pow(f1 / f0, t);
      coef = biquadLowpass(f, Q, sr);
    }
    const [b0, b1, b2, a1, a2] = coef;
    for (let c = 0; c < chans.length; c++) {
      const st = states[c], x = chans[c][i];
      const y = b0 * x + b1 * st[0] + b2 * st[1] - a1 * st[2] - a2 * st[3];
      st[1] = st[0]; st[0] = x; st[3] = st[2]; st[2] = y; chans[c][i] = y;
    }
  }
  return chans;
}

// ---------------------------------------------------------------- stretch / pitch
export function resample(chans, factor) {
  const inLen = numFrames(chans);
  const outLen = Math.max(1, Math.round(inLen * factor));
  const out = chans.map(() => new Float32Array(outLen));
  const step = inLen / outLen;
  for (let c = 0; c < chans.length; c++) {
    const src = chans[c], dst = out[c];
    for (let i = 0; i < outLen; i++) {
      const p = i * step, i0 = Math.floor(p), i1 = Math.min(inLen - 1, i0 + 1), f = p - i0;
      dst[i] = src[i0] * (1 - f) + src[i1] * f;
    }
  }
  return out;
}

// WSOLA time stretch. ratio > 1 => longer (slower), pitch unchanged.
export function timeStretch(chans, ratio) {
  if (Math.abs(ratio - 1) < 0.002) return copyChans(chans);
  const nch = chans.length, inLen = numFrames(chans);
  const outLen = Math.max(1, Math.round(inLen * ratio));
  const N = 2048, Hs = 512, ov = N - Hs, seek = 200, step = 8;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const mono = toMono(chans);
  const out = chans.map(() => new Float32Array(outLen));
  const norm = new Float32Array(outLen);
  let prevStart = 0, first = true;
  for (let outPos = 0; outPos < outLen; outPos += Hs) {
    const ideal = Math.round(outPos / ratio);
    let start = Math.max(0, Math.min(inLen - N, ideal));
    if (!first && inLen > N) {
      let best = -Infinity, bestOff = 0;
      for (let d = -seek; d <= seek; d += step) {
        const s = ideal + d;
        if (s < 0 || s + N > inLen) continue;
        let sum = 0;
        for (let i = 0; i < ov; i += 2) sum += mono[prevStart + Hs + i] * mono[s + i];
        if (sum > best) { best = sum; bestOff = d; }
      }
      start = Math.max(0, Math.min(inLen - N, ideal + bestOff));
    }
    first = false;
    const avail = Math.min(N, inLen - start);
    for (let i = 0; i < avail && outPos + i < outLen; i++) {
      const w = win[i];
      for (let c = 0; c < nch; c++) out[c][outPos + i] += chans[c][start + i] * w;
      norm[outPos + i] += w;
    }
    prevStart = start;
  }
  for (let i = 0; i < outLen; i++) {
    if (norm[i] > 1e-4) { const g = 1 / norm[i]; for (let c = 0; c < nch; c++) out[c][i] *= g; }
  }
  return out;
}

// pitch shift (semitones) + tempo fit (tempoRatio = targetBPM / sourceBPM)
export function pitchShiftToTempo(chans, semitones, tempoRatio) {
  let out = chans;
  const p = Math.pow(2, semitones / 12);
  if (Math.abs(p - 1) > 0.002) out = resample(out, 1 / p);
  const r = p / tempoRatio;
  return timeStretch(out, r);
}

// ---------------------------------------------------------------- mixing / fades
export function mixInto(dest, src, destOffset, gain = 1, srcFrom = 0, srcLen = null) {
  const n = srcLen == null ? numFrames(src) - srcFrom : srcLen;
  const dLen = numFrames(dest);
  for (let c = 0; c < dest.length; c++) {
    const s = src[Math.min(c, src.length - 1)], d = dest[c];
    for (let i = 0; i < n; i++) {
      const di = destOffset + i;
      if (di < 0 || di >= dLen) continue;
      d[di] += s[srcFrom + i] * gain;
    }
  }
  return dest;
}

export function fade(chans, from, to, mode = 'out') {
  const n = numFrames(chans);
  const a = Math.max(0, Math.min(n, from | 0)), b = Math.max(a, Math.min(n, to | 0));
  const len = b - a;
  if (len <= 0) return chans;
  for (const d of chans) {
    for (let i = 0; i < len; i++) {
      const t = i / len;
      d[a + i] *= mode === 'out' ? 1 - t : t;
    }
  }
  return chans;
}

// ---------------------------------------------------------------- dynamics
export function compress(chans, { threshold = -18, ratio = 3, attack = 0.01, release = 0.15, makeup = 0, sr = SR } = {}) {
  const n = numFrames(chans);
  const aCoef = Math.exp(-1 / (attack * sr)), rCoef = Math.exp(-1 / (release * sr));
  let env = 0;
  const mk = dbToGain(makeup);
  for (let i = 0; i < n; i++) {
    let x = 0;
    for (let c = 0; c < chans.length; c++) { const v = Math.abs(chans[c][i]); if (v > x) x = v; }
    env = x > env ? aCoef * env + (1 - aCoef) * x : rCoef * env + (1 - rCoef) * x;
    const lvl = gainToDb(env);
    let gDb = 0;
    if (lvl > threshold) gDb = -(lvl - threshold) * (1 - 1 / ratio);
    const g = dbToGain(gDb) * mk;
    for (let c = 0; c < chans.length; c++) chans[c][i] *= g;
  }
  return chans;
}

export function saturate(chans, drive = 1.6, mix = 1) {
  const t = Math.tanh(drive);
  for (const d of chans) {
    for (let i = 0; i < d.length; i++) {
      const s = Math.tanh(d[i] * drive) / t;
      d[i] = d[i] * (1 - mix) + s * mix;
    }
  }
  return chans;
}

export function softLimit(chans, ceilingDb = -1) {
  const ceil = dbToGain(ceilingDb);
  for (const d of chans) {
    for (let i = 0; i < d.length; i++) {
      const x = d[i];
      if (Math.abs(x) > ceil * 0.7) {
        const s = Math.sign(x);
        d[i] = s * ceil * Math.tanh((Math.abs(x) / ceil) * 0.9) / Math.tanh(0.9);
      }
    }
  }
  return chans;
}

// look-ahead limiter: raises loudness while holding peaks under the ceiling
export function limit(chans, ceilingDb = -1, lookaheadMs = 5, releaseMs = 90, sr = SR) {
  const ceil = dbToGain(ceilingDb);
  const n = numFrames(chans);
  const la = Math.max(1, Math.round((lookaheadMs / 1000) * sr));
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let c = 0; c < chans.length; c++) { const v = Math.abs(chans[c][i]); if (v > m) m = v; }
    need[i] = m > ceil ? ceil / m : 1;
  }
  // trailing sliding minimum, then shifted by the lookahead
  const trail = new Float32Array(n);
  const dq = [];
  let head = 0;
  for (let i = 0; i < n; i++) {
    while (dq.length > head && need[dq[dq.length - 1]] >= need[i]) dq.pop();
    dq.push(i);
    while (dq[head] < i - la) head++;
    trail[i] = need[dq[head]];
  }
  const rel = Math.exp(-1 / ((releaseMs / 1000) * sr));
  let g = 1;
  for (let i = 0; i < n; i++) {
    const t = trail[Math.min(n - 1, i + la)];
    g = t < g ? t : t + (g - t) * rel;
    for (let c = 0; c < chans.length; c++) chans[c][i] *= g;
  }
  return chans;
}

// ---------------------------------------------------------------- reverb (freeverb-lite)
const COMB = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLP = [556, 441, 341, 225];

export function reverb(chans, { wet = 0.3, room = 0.82, damp = 0.35, sr = SR, width = 1 } = {}) {
  const stereo = toStereo(chans);
  const n = numFrames(stereo);
  const wetL = new Float32Array(n), wetR = new Float32Array(n);
  const scaleSr = sr / 44100;
  const spread = Math.round(23 * scaleSr);
  const combs = [0, 1].map((side) =>
    COMB.map((d) => ({ buf: new Float32Array(Math.round(d * scaleSr) + (side ? spread : 0)), idx: 0, store: 0 }))
  );
  const alls = [0, 1].map((side) =>
    ALLP.map((d) => ({ buf: new Float32Array(Math.round(d * scaleSr) + (side ? spread : 0)), idx: 0 }))
  );
  const input = new Float32Array(n);
  for (let i = 0; i < n; i++) input[i] = (stereo[0][i] + stereo[1][i]) * 0.5;
  for (let side = 0; side < 2; side++) {
    const out = side ? wetR : wetL;
    for (let i = 0; i < n; i++) {
      const x = input[i] * 0.015;
      let acc = 0;
      for (const c of combs[side]) {
        const y = c.buf[c.idx];
        c.store = y * (1 - damp) + c.store * damp;
        c.buf[c.idx] = x + c.store * room;
        if (++c.idx >= c.buf.length) c.idx = 0;
        acc += y;
      }
      for (const a of alls[side]) {
        const bufOut = a.buf[a.idx];
        a.buf[a.idx] = acc + bufOut * 0.5;
        if (++a.idx >= a.buf.length) a.idx = 0;
        acc = bufOut - acc;
      }
      out[i] = acc;
    }
  }
  // normalize wet roughly
  const wp = Math.max(peak([wetL, wetR]), 1e-9);
  const g = wet / Math.max(1, wp * 3);
  for (let i = 0; i < n; i++) {
    stereo[0][i] = stereo[0][i] * (1 - wet * 0.5) + wetL[i] * g * (1 + (width - 1) * 0.5);
    stereo[1][i] = stereo[1][i] * (1 - wet * 0.5) + wetR[i] * g * (1 + (width - 1) * 0.5);
  }
  return stereo;
}

export function vinylNoise(len, sr = SR, seed = 3) {
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff * 2 - 1; };
  const out = new Float32Array(len);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    lp = lp * 0.6 + rnd() * 0.4;
    out[i] = lp * 0.06;
    if (Math.random() < 0.00035) {
      const amp = 0.25 + Math.random() * 0.5;
      for (let k = 0; k < 40 && i + k < len; k++) out[i + k] += amp * Math.exp(-k / 6) * (Math.random() * 2 - 1);
    }
  }
  return [out, out.slice()];
}

// ---------------------------------------------------------------- wav io
export function encodeWav(chans, sr = SR) {
  const nch = chans.length, n = numFrames(chans);
  const bytes = 44 + n * nch * 2;
  const buf = new ArrayBuffer(bytes);
  const v = new DataView(buf);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); v.setUint32(4, bytes - 8, true); ws(8, 'WAVE'); ws(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nch, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * nch * 2, true); v.setUint16(32, nch * 2, true); v.setUint16(34, 16, true);
  ws(36, 'data'); v.setUint32(40, n * nch * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      let s = chans[c][i];
      s = s > 1 ? 1 : s < -1 ? -1 : s;
      v.setInt16(o, Math.round(s * 32767), true); o += 2;
    }
  }
  return new Uint8Array(buf);
}

export function decodeWav(arrayBuffer) {
  const v = new DataView(arrayBuffer);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a wav');
  let p = 12, fmt = null, dataOff = -1, dataLen = 0;
  while (p + 8 <= v.byteLength) {
    const id = tag(p), size = v.getUint32(p + 4, true);
    if (id === 'fmt ') {
      fmt = { format: v.getUint16(p + 8, true), channels: v.getUint16(p + 10, true), sr: v.getUint32(p + 12, true), bits: v.getUint16(p + 22, true) };
    } else if (id === 'data') { dataOff = p + 8; dataLen = Math.min(size, v.byteLength - dataOff); }
    p += 8 + size + (size % 2);
  }
  if (!fmt || dataOff < 0) throw new Error('bad wav');
  const { channels, sr, bits, format } = fmt;
  const bytesPer = bits / 8;
  const frames = Math.floor(dataLen / (bytesPer * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const o = dataOff + (i * channels + c) * bytesPer;
      let s = 0;
      if (format === 3 && bits === 32) s = v.getFloat32(o, true);
      else if (bits === 16) s = v.getInt16(o, true) / 32768;
      else if (bits === 24) {
        const b0 = v.getUint8(o), b1 = v.getUint8(o + 1), b2 = v.getInt8(o + 2);
        s = ((b2 << 16) | (b1 << 8) | b0) / 8388608;
      } else if (bits === 32) s = v.getInt32(o, true) / 2147483648;
      out[c][i] = s;
    }
  }
  return { channels: out, sampleRate: sr };
}
