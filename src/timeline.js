import { visualNoteDuration } from './model.js';

// Keep adjacent ruler marks distinct, even for short imported phrases.
export function formatTimestamp(time, duration) {
  const value = Math.max(0, time);
  if (duration < .06) return `${(value * 1000).toFixed(1)}ms`;
  if (duration < 6) return `${value.toFixed(2)}s`;
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function pitchBounds(notes) {
  let min = 127, max = 0;
  for (const note of notes) { min = Math.min(min, note.midi); max = Math.max(max, note.midi); }
  return notes.length ? [min, max] : [21, 108];
}

/** Keep an overview at timeline resolution. Consecutive attacks in one pixel
 * on the same pitch and track color share a mark, including the longest tail.
 * The original song and the piano roll always retain every individual note. */
export function buildTimeline(song, width, extend) {
  const [lo, hi] = pitchBounds(song.notes);
  const scale = width / song.duration;
  const marks = [], last = new Array(256);
  const timing = { extendPedalNotes: extend };
  for (const note of song.notes) {
    const x = Math.floor(note.time * scale);
    const end = Math.max(x + 1, Math.round((note.time + visualNoteDuration(note, timing)) * scale));
    const key = note.midi * 2 + (note.track & 1);
    const previous = last[key];
    if (previous && (previous.x === x || (previous.end === x && previous.velocity === note.velocity))) {
      previous.end = Math.max(previous.end, end);
      previous.velocity = Math.max(previous.velocity, note.velocity);
    } else {
      const y = lo === hi ? .5 : (hi - note.midi) / (hi - lo);
      const mark = { x, y, end, key, velocity: note.velocity };
      last[key] = mark;
      marks.push(mark);
    }
  }
  return { song, width, extend, marks };
}

export function paintOverview(ctx, overview, height, renderer, settings) {
  ctx.clearRect(0, 0, overview.width, height);
  const colors = [];
  const thickness = Math.max(1.6, height / 28);
  const pad = height * .1;
  for (const { x, y, end, key, velocity } of overview.marks) {
    colors[key] ??= `rgb(${renderer.noteColor(key >> 1, key & 1, settings).join(',')})`;
    ctx.fillStyle = colors[key];
    ctx.globalAlpha = .48 + velocity * .5;
    ctx.fillRect(x, Math.round(pad + y * (height - pad * 2 - thickness)), end - x, thickness);
  }
  ctx.globalAlpha = 1;
}
