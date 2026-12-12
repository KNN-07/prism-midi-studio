import test from 'node:test';
import assert from 'node:assert/strict';
import { MidiEditor } from '../src/midi-editor.js';

function fixture() {
  return Object.assign(Object.create(MidiEditor.prototype), {
    active: true, time: 0, viewWidth: 554, viewLeft: 0, scale: 100,
    playhead: { hidden: false, style: {} },
    requestDraw() { assert.fail('moving the playhead should not repaint notes'); },
    showTime(time) { this.followed = time; },
  });
}

test('playback only moves the overlay until crossing the visible roll', () => {
  const editor = fixture();
  for (let i = 1; i < 150; i++) editor.setTime(i / 30);
  assert.equal(editor.playhead.style.transform, 'translateX(551px)');
  assert.equal(editor.followed, undefined);
  editor.setTime(5);
  assert.equal(editor.followed, 5);
  assert.equal(editor.playhead.hidden, true);
  editor.viewLeft = 450;
  editor.setTime(5.1);
  assert.equal(editor.playhead.hidden, false);
  assert.equal(editor.playhead.style.transform, 'translateX(114px)');
});

test('seeking follows jumps but playback respects scrolling, dragging and inactive views', () => {
  const editor = fixture();
  editor.setTime(20);
  assert.equal(editor.followed, 20);
  editor.setTime(20.03);
  assert.equal(editor.followed, 20);
  editor.drag = {};
  editor.setTime(10);
  assert.equal(editor.followed, 20);
  editor.active = false;
  editor.drag = null;
  editor.setTime(40);
  assert.equal(editor.followed, 20);
  assert.equal(editor.time, 40);
});

test('overlapping notes keep the top note clickable without repainting every duplicate', () => {
  const editor = fixture();
  let shapes = 0;
  const noop = () => {};
  Object.assign(editor, {
    ctx: { setTransform: noop, clearRect: noop, fillRect: noop, save: noop, restore: noop,
      beginPath: noop, rect: noop, clip: noop, roundRect() { shapes++; }, fill: noop,
      stroke: noop, fillText: noop },
    viewport: { clientWidth: 554, clientHeight: 200, scrollLeft: 0, scrollTop: 1300 },
    canvas: { width: 554, height: 200 }, snapSelect: { value: '0' },
    song: { notes: Array.from({ length: 75_000 }, () => ({
      midi: 60, time: 1, duration: .5, track: 0, velocity: .5,
    })) },
    visibleNotes: [], selected: -1, filter: -1,
  });
  editor.draw();
  assert.equal(shapes, 8);
  assert.equal(editor.hitNote({ x: 165, y: 74 }).index, 74_999);
  editor.selected = 123;
  editor.draw();
  assert.equal(editor.hitNote({ x: 165, y: 74 }).index, 123);
  assert.equal(editor.song.notes.length, 75_000);
});
