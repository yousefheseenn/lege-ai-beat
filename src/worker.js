// worker.js - runs the arrangement + mix off the main thread
import { buildBeat } from './arrange.js?v=1797355298';

self.onmessage = (e) => {
  const { loops, targetBPM } = e.data;
  try {
    const res = buildBeat({
      loops,
      targetBPM,
      onProgress: (p, msg) => self.postMessage({ type: 'progress', p, msg }),
    });
    const out = {
      type: 'done',
      channels: res.channels.map((c) => c.buffer),
      loop8: res.loop8.map((c) => c.buffer),
      meta: {
        bpm: res.bpm, key: res.key, duration: res.duration, bars: res.bars,
        sections: res.sections, roles: res.roles, semitones: res.semitones,
      },
    };
    const transfer = [...out.channels, ...out.loop8];
    self.postMessage(out, transfer);
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
