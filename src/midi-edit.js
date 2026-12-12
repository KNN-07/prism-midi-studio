const PITCH_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const NUMERIC_FIELDS = ['midi', 'time', 'duration', 'velocity', 'track', 'channel'];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const MAX_EDIT_TIME = 86400;

/** MIDI 60 is middle C (C4). Invalid pitches have no display name. */
export function noteName(midi) {
  if (!Number.isFinite(midi)) return '—';
  const pitch = clamp(Math.round(midi), 0, 127);
  return `${PITCH_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
}

/** Snap a time in seconds. A zero/invalid step disables snapping. */
export function snapTime(seconds, stepSeconds) {
  const time = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  if (!Number.isFinite(stepSeconds) || stepSeconds <= 0) return time;
  // Avoid decimal noise when a snapped value is displayed in a number input.
  return Number((Math.round(time / stepSeconds) * stepSeconds).toFixed(9));
}

function normalizeNote(base, patch, adding = false) {
  if (!patch || typeof patch !== 'object') return null;
  for (const key of NUMERIC_FIELDS) {
    if (Object.hasOwn(patch, key) && !Number.isFinite(patch[key])) return null;
  }
  for (const key of ['time', 'duration']) {
    if (Object.hasOwn(patch, key) && patch[key] > MAX_EDIT_TIME) return null;
  }
  const note = { ...base };
  for (const key of NUMERIC_FIELDS) if (Object.hasOwn(patch, key)) note[key] = patch[key];
  note.midi = clamp(Math.round(note.midi), 0, 127);
  note.time = Math.max(0, note.time);
  if (adding || Object.hasOwn(patch, 'duration')) note.duration = Math.max(.001, note.duration);
  if (adding || Object.hasOwn(patch, 'time') || Object.hasOwn(patch, 'duration')) {
    const end = note.time + note.duration;
    if (!Number.isFinite(end) || end > MAX_EDIT_TIME) return null;
  }
  note.velocity = clamp(note.velocity, 1 / 127, 1);
  note.track = clamp(Math.round(note.track ?? 0), 0, 4095);
  note.channel = clamp(Math.round(note.channel ?? note.track % 16), 0, 15);
  // Imported notes can have a shorter key-down time because of sustain. Keep
  // it on pitch/time/velocity changes; explicitly resizing sets a new release.
  if (adding || Object.hasOwn(patch, 'duration')) note.keyDuration = note.duration;
  return note;
}

// Imported notes and the demo are already sorted. Preserve the original order
// among ties, including when a velocity edit leaves the sort key unchanged.
function insertionIndex(notes, note, original) {
  let low = 0, high = notes.length;
  while (low < high) {
    const middle = (low + high) >>> 1, other = notes[middle];
    const order = other.time - note.time || other.midi - note.midi ||
      (other.track ?? 0) - note.track || middle - original;
    if (order < 0) low = middle + 1;
    else high = middle;
  }
  return low > original ? low - 1 : low;
}

function withNotes(song, notes, previous, next) {
  const from = previous ? previous.track ?? 0 : -1;
  const to = next ? next.track : -1;
  let tracks = song.tracks;
  let duration = Math.max(1, Number.isFinite(song.duration) ? song.duration : 0, next ? next.time + next.duration : 0);
  if (!tracks?.length || !Number.isFinite(song.duration) || (from >= 0 && !Number.isInteger(tracks[from]?.count)) ||
      (to >= 0 && to < tracks.length && !Number.isInteger(tracks[to]?.count))) {
    // Also accept callers that provide notes without track metadata.
    tracks = (tracks || []).map(track => ({ ...track, count: 0 }));
    for (const note of notes) {
      const track = note.track ?? 0;
      while (tracks.length <= track) tracks.push({ name: `Track ${tracks.length + 1}`, count: 0 });
      tracks[track].count++;
      duration = Math.max(duration, note.time + note.duration);
    }
  } else if (from !== to) {
    tracks = tracks.slice();
    while (tracks.length <= to) tracks.push({ name: `Track ${tracks.length + 1}`, count: 0 });
    if (from >= 0) tracks[from] = { ...tracks[from], count: tracks[from].count - 1 };
    if (to >= 0) tracks[to] = { ...tracks[to], count: (tracks[to].count ?? 0) + 1 };
  }
  // Retain trailing silence, even on deletion of the final note.
  return { ...song, notes, tracks, duration };
}

/** Return the new selection together with the snapshot. A null index inserts. */
export function applyNoteChange(song, index, patch) {
  const adding = index === null;
  if (!adding && (!Number.isInteger(index) || index < 0 || index >= song.notes.length)) return null;
  const base = adding ? { midi: 60, time: 0, duration: .5, velocity: .75, track: 0 } : song.notes[index];
  const note = normalizeNote(base, patch, adding);
  if (!note) return null;
  const target = insertionIndex(song.notes, note, adding ? song.notes.length : index);
  const notes = song.notes.slice();
  if (target === index) notes[index] = note;
  else {
    if (!adding) notes.splice(index, 1);
    notes.splice(target, 0, note);
  }
  return { song: withNotes(song, notes, adding ? null : base, note), index: target };
}

export function editNote(song, index, patch) {
  return index === null ? song : applyNoteChange(song, index, patch)?.song ?? song;
}

export function addNote(song, note = {}) {
  return applyNoteChange(song, null, note)?.song ?? song;
}

export function deleteNote(song, index) {
  if (!Number.isInteger(index) || index < 0 || index >= song.notes.length) return song;
  const notes = song.notes.slice();
  notes.splice(index, 1);
  return withNotes(song, notes, song.notes[index], null);
}
