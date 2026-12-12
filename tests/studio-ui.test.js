import test from 'node:test';
import assert from 'node:assert/strict';
import { studioUI } from '../src/studio-ui.js';
import { DEFAULT_SETTINGS, PRESETS } from '../src/model.js';

const markup = studioUI();

test('every saved visual setting has one control and every look is in the gallery', () => {
  const controls = Array.from(markup.matchAll(/data-setting="([^"]+)"/g), m => m[1]);
  assert.deepEqual(controls.sort(), Object.keys(DEFAULT_SETTINGS).filter(key => key !== 'preset').sort());
  const gallery = markup.match(/<dialog id="presets-dialog".*?<\/dialog>/s)[0];
  const looks = Array.from(gallery.matchAll(/data-preset="([^"]+)"/g), m => m[1]);
  assert.deepEqual(looks.sort(), PRESETS.map(preset => preset.id).sort());
});

test('studio labels, tabs, and dialog buttons reference unique elements', () => {
  const ids = Array.from(markup.matchAll(/\bid="([^"]+)"/g), m => m[1]);
  const unique = new Set(ids);
  assert.equal(unique.size, ids.length);
  for (const [, target] of markup.matchAll(/(?:aria-controls|aria-labelledby|for|data-close)="([^"]+)"/g)) {
    assert.ok(unique.has(target), `Missing target: ${target}`);
  }
  for (const [, attributes, body] of markup.matchAll(/<button\b([^>]*)>(.*?)<\/button>/gs)) {
    const text = body.replace(/<[^>]+>/g, '').trim();
    if (!text) assert.match(attributes, /aria-label="[^"]+"/);
  }
});
