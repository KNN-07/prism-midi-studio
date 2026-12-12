import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, formatTimestamp, paintOverview, pitchBounds } from '../src/timeline.js';

const one = { midi: 64, time: 1, duration: 3, keyDuration: .5, velocity: .5, track: 0 };

test('timeline labels distinguish short clips and keep the clock format for longer pieces', () => {
  for (const duration of [.001, .02, .06, .4, 3, 5.99, 6, 60, 6200]) {
    const stamps = Array.from({ length: 7 }, (_, i) => formatTimestamp(duration * i / 6, duration));
    assert.equal(new Set(stamps).size, 7);
  }
  assert.equal(formatTimestamp(1.5, 3), '1.50s');
  assert.equal(formatTimestamp(65.8, 70), '01:05');
});

test('timeline fits the pitch range, preserves very short notes, and handles empty edits', () => {
  const empty = { notes: [], duration: 1 };
  assert.deepEqual(pitchBounds(empty.notes), [21, 108]);
  assert.deepEqual(buildTimeline(empty, 500, false).marks, []);
  const song = { notes: [one, { ...one, midi: 50, time: 2, keyDuration: .001 }], duration: 10 };
  assert.deepEqual(pitchBounds(song.notes), [50,64]);
  const { marks } = buildTimeline(song, 100, false);
  assert.deepEqual(marks.map(m => [m.x,m.y,m.end]), [[10,0,15],[20,1,21]]);
  assert.equal(buildTimeline(song, 100, true).marks[0].end, 40);
});

test('overdraw is bounded by width, pitch and track color while retaining long tails', () => {
  const notes = Array.from({length: 100000}, (_, i) => ({
    ...one, track: i % 32, time: 1 + i * 1e-7, velocity: i % 3 ? .8 : .2,
  }));
  notes[0].duration = 7;
  const song = { notes, duration: 10 };
  const { marks } = buildTimeline(song, 100, true);
  assert.equal(marks.length, 2);
  assert.equal(marks[0].y, .5);
  assert.equal(marks[0].end, 80);
  assert.equal(marks[0].velocity, .8);
  assert.equal(marks[1].end, 40);
  assert.equal(notes[0].velocity, .2);
  assert.equal(notes.length, 100000);
});

test('palette changes reuse positions and resolve each pitch color just once per paint', () => {
  const song = { duration: 10, notes: [one, { ...one, time: 3 }, { ...one, time: 5, track: 1 }] };
  const overview = buildTimeline(song, 100, false);
  const calls = [], rects = [];
  const renderer = { noteColor(...args) { calls.push(args); return [1, 2, 3]; } };
  const context = { clearRect() {}, fillRect(...args) { rects.push(args); } };
  paintOverview(context, overview, 50, renderer, 'first');
  paintOverview(context, overview, 50, renderer, 'second');
  assert.equal(rects.length, 6);
  assert.deepEqual(rects.slice(0,3), rects.slice(3));
  assert.deepEqual(calls, [[64,0,'first'],[64,1,'first'],[64,0,'second'],[64,1,'second']]);
  assert.equal(context.globalAlpha, 1);
});
