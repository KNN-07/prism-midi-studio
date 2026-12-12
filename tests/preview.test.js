import test from 'node:test';
import assert from 'node:assert/strict';
import { previewSize, previewProfile } from '../src/preview.js';
import { FrameCadence } from '../src/frame-loop.js';
import { PianoRenderer } from '../src/renderer.js';
import { DEFAULT_SETTINGS } from '../src/model.js';

test('balanced preview keeps small retina canvases sharp and caps 4K at Full HD', () => {
  assert.deepEqual(previewSize(800, 450, 2), { width: 1600, height: 900 });
  assert.deepEqual(previewSize(3840, 2160, 1), { width: 1920, height: 1080 });
  assert.deepEqual(previewSize(1920, 1080, 2), { width: 1920, height: 1080 });
});

test('native and low-power modes have independent preview budgets', () => {
  assert.deepEqual(previewSize(1920, 1080, 2, 'native'), { width: 3840, height: 2160 });
  assert.deepEqual(previewSize(1920, 1080, 2, 'economy'), { width: 1280, height: 720 });
  assert.equal(previewProfile('economy').fps, 30);
  assert.equal(previewProfile('invalid').fps, 60);
});

test('pixel budget preserves non-widescreen aspect ratios and handles collapsed stages', () => {
  for (const [width, height] of [[1600, 1600], [3000, 500], [500, 3000]]) {
    const actual = previewSize(width, height, 2);
    assert.ok(actual.width * actual.height <= 1920 * 1080);
    assert.ok(Math.abs(actual.width / actual.height - width / height) < .01);
  }
  assert.deepEqual(previewSize(0, 0, 2), { width: 1, height: 1 });
});

test('preview cadence limits GPU drawing on high refresh rate displays', () => {
  for (const quality of ['balanced', 'economy', 'native']) for (const hz of [60, 120, 144, 240]) {
    const { fps } = previewProfile(quality), cadence = new FrameCadence(fps);
    let draws = 0;
    for (let tick = 0; tick < hz * 5; tick++) if (cadence.due(tick * 1000 / hz)) draws++;
    assert.equal(draws, fps * 5);
  }
});

test('filtered browsers composite a single bounded note glow and reuse both surfaces', () => {
  const create = () => {
    const ctx = {
      filter: 'none', images: 0, rects: 0,
      createLinearGradient: () => ({ addColorStop() {} }),
      drawImage() { this.images++; },
      fillRect() { this.rects++; },
      clearRect() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {},
    };
    return { width: 3840, height: 2160, getContext: () => ctx, ownerDocument: { createElement: create } };
  };
  const r = new PianoRenderer(create());
  const settings = { ...DEFAULT_SETTINGS, noteStyle: 'solid' };
  r.layout(settings, 3840);
  const notes = Array.from({length: 500}, (_, i) => ({ midi: 40 + i % 40, time: 1, duration: .5 }));
  const draw = (time = 0) => r.drawNotes(notes, time, 500, 1800, 3840/1440, settings);
  draw();
  const { source, blurred } = r.noteLayer;
  assert.ok(source.canvas.width <= 360 && source.canvas.height <= 170);
  assert.equal(source.ctx.rects, 500);
  assert.equal(blurred.ctx.images, 1);
  assert.equal(r.ctx.images, 1);
  assert.equal(r.noteShadows.entries.size, 0);
  draw(1.2);
  assert.equal(r.noteLayer.source, source);
  assert.equal(r.noteLayer.blurred, blurred);
  assert.equal(r.ctx.images, 2);
  assert.equal(r.ctx.globalAlpha, 1);
  assert.equal(r.ctx.globalCompositeOperation, 'source-over');
  settings.glow = 0;
  draw();
  assert.equal(r.ctx.images, 2, 'disabled glow skips compositing');
  assert.equal(source.ctx.rects, 1000);
});
