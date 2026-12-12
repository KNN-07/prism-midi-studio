import { visualNoteDuration } from './model.js';
import { EMPTY_NOTES, getNoteIndex } from './note-index.js';
import { NoteShadowCache } from './note-sprites.js';
export { NoteWindowIndex } from './note-index.js';

const BLACK = new Set([1, 3, 6, 8, 10]);
const PITCHES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const hash = (value) => { const n = Math.sin(value * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };
const rgb = (hex) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
const rgba = (color, alpha) => `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
const mix = (a, b, amount) => a.map((channel, i) => Math.round(channel + (b[i] - channel) * amount));

function rainbow(hue) {
  const channel = (n) => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (0.7 - 0.27 * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [channel(0), channel(8), channel(4)];
}

function rounded(context, x, y, width, height, radius) {
  if (width <= 0 || height <= 0) return;
  context.beginPath();
  context.roundRect(x, y, width, height, Math.min(radius, width / 2, height / 2));
}

/** A deterministic, resolution-independent Canvas2D piano and effects renderer.
 * The same render path powers the preview, screenshots and video recordings.
 * No user media leaves the browser. */
export class PianoRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.keys = new Map();
    this.layoutKey = '';
    this.colors = new Map();
    this.notePaints = new Map();
    this.noteRuns = Array.from({ length: 128 }, () => ({ top: 0, bottom: 0, paint: 0, count: 0 }));
    this.notePaintKey = '';
    this.noteShadows = new NoteShadowCache((width, height) => this.createLayer(width, height));
    this.particleSeeds = new Map();
    this.backgroundLayer = null;
    this.radianceLayer = null;
    this.keyboardLayer = null;
    this.saberProfile = null;
    this.effectEpoch = -Infinity;
    this.noteIndex = null;
    this.visibleNotes = [];
    this.reactiveNotes = [];
    this.reactiveRing = [];
    this.activeNotes = new Map();
    this.liveColumns = new WeakMap();
    this.liveColumnNotes = new WeakSet();
  }

  resize(width, height) {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.layoutKey = '';
    }
  }

  clearParticles() {
    // Effects are evaluated from the current song time, so seeking cannot leave
    // particles from another moment. There is no persistent particle buffer.
    this.effectEpoch = -Infinity;
  }

  noteColor(midi, track, settings) {
    if (this.colorMode !== settings.colorMode || this.colorA !== settings.colorA || this.colorB !== settings.colorB) {
      this.colorMode = settings.colorMode;
      this.colorA = settings.colorA;
      this.colorB = settings.colorB;
      this.colors.clear();
      this.paletteA = rgb(settings.colorA); this.paletteB = rgb(settings.colorB);
    }
    // Track colors only depend on parity; the other modes ignore the track.
    const key = midi * 2 + (settings.colorMode === 'track' && track % 2 ? 1 : 0);
    let color = this.colors.get(key);
    if (!color) {
      const a = this.paletteA;
      const b = this.paletteB;
      if (settings.colorMode === 'rainbow') color = rainbow((midi - 36) * 7 + 160);
      else if (settings.colorMode === 'track') color = track % 2 ? b : a;
      else if (settings.colorMode === 'single') color = a;
      else color = mix(a, b, clamp((midi - 42) / 44, 0, 1));
      this.colors.set(key, color);
    }
    return color;
  }

  createLayer(width, height, opaque = false) {
    const canvas = this.canvas.ownerDocument?.createElement('canvas')
      || (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : null);
    if (!canvas) return null;
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: !opaque });
    return ctx ? { canvas, ctx, key: '', opaque } : null;
  }

  layout(settings, width) {
    const signature = `${width}:${settings.minNote}:${settings.maxNote}`;
    if (signature === this.layoutKey) return;
    this.layoutKey = signature;
    this.keys.clear();
    let whiteCount = 0;
    for (let midi = settings.minNote; midi <= settings.maxNote; midi++) if (!BLACK.has(midi % 12)) whiteCount++;
    // A partial range beginning/ending with a black key still gets usable edges.
    const leftInset = BLACK.has(settings.minNote % 12) ? 0.5 : 0;
    const rightInset = BLACK.has(settings.maxNote % 12) ? 0.5 : 0;
    const unit = width / (whiteCount + leftInset + rightInset);
    let whites = leftInset;
    for (let midi = settings.minNote; midi <= settings.maxNote; midi++) {
      const black = BLACK.has(midi % 12);
      const w = black ? unit * 0.64 : unit;
      const x = black ? whites * unit - w / 2 : whites * unit;
      this.keys.set(midi, { x, w, center: x + w / 2, black });
      if (!black) whites++;
    }
    this.keyWidth = unit;
  }

  _collectNote(note) {
    const settings = this.querySettings;
    if (!this.keys.has(note.midi)) return;
    const end = note.time + visualNoteDuration(note, settings);
    if (end >= this.queryVisibleFrom) this.visibleNotes.push(note);
    if (note.time <= this.queryTime) {
      if (this.queryEffects && end > this.queryTime - 2) this.reactiveRing[this.reactiveCount++ % 36] = note;
      if (end > this.queryTime) this.activeNotes.set(note.midi, note);
    }
  }

  render({ song, time, dt = 0, settings, liveNotes = EMPTY_NOTES, background = null, playing = false }) {
    const c = this.ctx;
    if (!c) return;
    const width = this.canvas.width;
    const height = this.canvas.height;
    if (!width || !height) return;
    const scale = width / 1440;
    const keyHeight = settings.keyboard ? height * settings.keyboardHeight / 100 : height * 0.025;
    const strike = height - keyHeight;
    const speed = strike / settings.fallTime;
    this.layout(settings, width);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.shadowBlur = 0;
    this.drawBackground(background, settings, width, height, strike, scale);

    const notes = song?.notes || EMPTY_NOTES;
    const visible = this.visibleNotes, reactive = this.reactiveNotes, active = this.activeNotes;
    visible.length = 0; reactive.length = 0; active.clear();
    this.reactiveCount = 0;
    this.queryTime = time;
    this.querySettings = settings;
    this.queryEffects = settings.trails || (settings.particles && settings.particleAmount > 0);
    const rising = settings.noteDirection === 'up';
    this.queryVisibleFrom = rising ? time - settings.fallTime : time;
    this.noteIndex = getNoteIndex(notes);
    this.noteIndex.forEach(Math.min(this.queryVisibleFrom, time - (this.queryEffects ? 2 : 0)), rising ? time : time + settings.fallTime, this._collectNote, this);
    for (const note of liveNotes) {
      if (!this.keys.has(note.midi)) continue;
      const end = note.time + visualNoteDuration(note, settings);
      if (this.queryEffects && end > time - 2) this.reactiveRing[this.reactiveCount++ % 36] = note;
      if (end > time) {
        active.set(note.midi, note);
        // Live keys leave a growing column above the strike line.
        let column = this.liveColumns.get(note);
        if (!column) { column = { ...note }; this.liveColumns.set(note, column); this.liveColumnNotes.add(column); }
        column.time = time - 0.02;
        column.duration = Math.min(2.5, Math.max(0.12, time - note.time));
        visible.push(column);
      }
    }
    // Both effects use only the newest sources (30 ribbons / 36 particles).
    // Keep a small ring while querying, then restore their original draw order.
    const sourceCount = Math.min(36, this.reactiveCount);
    const sourceStart = this.reactiveCount > 36 ? this.reactiveCount % 36 : 0;
    for (let i = 0; i < sourceCount; i++) reactive.push(this.reactiveRing[(sourceStart + i) % 36]);
    if (this.reactiveCount < 36) this.reactiveRing.length = this.reactiveCount;

    c.save();
    c.beginPath(); c.rect(0, 0, width, strike); c.clip();
    this.drawNotes(visible, time, speed, strike, scale, settings);
    this.drawRadiance(active, strike, height, scale, settings);
    if (settings.trails) this.drawRibbons(reactive, time, strike, height, scale, settings);
    if (settings.particles && settings.particleAmount > 0) this.drawParticles(reactive, time, strike, height, scale, settings);
    c.restore();
    if (settings.keyboard) this.drawKeyboard(active, strike, keyHeight, width, scale, settings);
    if (settings.saber) this.drawSaber(active, time, strike, width, scale, settings);
    c.shadowBlur = 0;
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }

  drawBackground(background, settings, width, height, strike, scale) {
    const c = this.ctx;
    // The opaque keyboard completely covers pixels below its first raster row.
    // Keep that one boundary row for fractional strike coordinates.
    const paintHeight = settings.keyboard ? Math.ceil(strike) : height;
    const sourceWidth = background && (background.videoWidth || background.naturalWidth || background.width);
    const sourceHeight = background && (background.videoHeight || background.naturalHeight || background.height);
    const hasMedia = sourceWidth > 0 && sourceHeight > 0;
    const opacity = (settings.backgroundOpacity ?? 100) / 100;
    const dynamic = !!background && !(background.naturalWidth > 0 && background.naturalHeight > 0);
    const opaque = !dynamic;
    const signature = `${width}:${height}:${strike}:${this.layoutKey}:${settings.grid}:${!!background}:${hasMedia}:${settings.background}:${settings.backgroundDim}:${opacity}:${settings.colorA}:${settings.colorB}:${opaque ? `${sourceWidth}:${sourceHeight}:${background?.currentSrc || background?.src || ''}` : ''}`;
    let layer = this.backgroundLayer;
    if (!layer || layer.canvas.width !== width || layer.canvas.height !== paintHeight || layer.opaque !== opaque) {
      layer = this.backgroundLayer = this.createLayer(width, paintHeight, opaque);
    }
    if (dynamic || !layer) {
      c.fillStyle = settings.background; c.fillRect(0, 0, width, paintHeight);
      if (hasMedia) this.paintMedia(c, background, sourceWidth, sourceHeight, width, height, paintHeight, opacity);
    }
    if (!layer) {
      if (hasMedia) { c.fillStyle = `rgba(0,0,0,${settings.backgroundDim / 100 * opacity})`; c.fillRect(0, 0, width, paintHeight); }
      this.paintBackground(c, !!background, settings, width, height, strike, scale);
      return;
    }
    if (layer.key !== signature || (opaque && layer.background !== background)) {
      const target = layer.ctx;
      if (opaque) {
        target.fillStyle = settings.background; target.fillRect(0, 0, width, paintHeight);
        if (hasMedia) this.paintMedia(target, background, sourceWidth, sourceHeight, width, height, paintHeight, opacity);
      } else target.clearRect(0, 0, width, paintHeight);
      if (hasMedia) { target.fillStyle = `rgba(0,0,0,${settings.backgroundDim / 100 * opacity})`; target.fillRect(0, 0, width, paintHeight); }
      this.paintBackground(target, !!background, settings, width, height, strike, scale);
      layer.key = signature;
      layer.background = opaque ? background : null;
    }
    c.drawImage(layer.canvas, 0, 0);
  }

  paintMedia(c, background, sourceWidth, sourceHeight, width, height, paintHeight, opacity = 1) {
    if (opacity <= 0) return;
    const previousAlpha = c.globalAlpha ?? 1;
    const ratio = Math.max(width / sourceWidth, height / sourceHeight);
    const sourceX = (sourceWidth - width / ratio) / 2;
    const sourceY = (sourceHeight - height / ratio) / 2;
    try {
      c.globalAlpha = previousAlpha * opacity;
      c.drawImage(background, sourceX, sourceY, width / ratio, paintHeight / ratio, 0, 0, width, paintHeight);
    } catch { /* Video may be between decoded frames. */ }
    finally { c.globalAlpha = previousAlpha; }
  }

  paintBackground(c, hasBackground, settings, width, height, strike, scale) {
    if (!hasBackground) {
      const left = rgb(settings.colorA), right = rgb(settings.colorB);
      // Bake the colored horizon and fixed points of light into the static
      // background. They never cover a user's photo or video.
      for (const [position, color] of [[.24, left], [.75, right]]) {
        const x = position * width;
        const aura = c.createRadialGradient(x, strike, 0, x, strike, width * .5);
        aura.addColorStop(0, rgba(color, .14));
        aura.addColorStop(.45, rgba(color, .044));
        aura.addColorStop(1, rgba(color, 0));
        c.fillStyle = aura; c.fillRect(0, 0, width, height);
      }
      for (let i = 0; i < 240; i++) {
        const x = hash(i + 4) * width, y = hash(i + 73) * strike;
        const color = mix(x < width / 2 ? left : right, [255,255,255], .38);
        const size = (.55 + hash(i * 7.1) * 1.55) * Math.max(scale, .5);
        c.fillStyle = rgba(color, .12 + hash(i * 3.9) * .58);
        c.fillRect(x, y, size, size);
        if (i % 9 === 0) {
          const radius = size * 6;
          const halo = c.createRadialGradient(x, y, 0, x, y, radius);
          halo.addColorStop(0, rgba(color, .28)); halo.addColorStop(1, rgba(color, 0));
          c.fillStyle = halo; c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
        }
      }
    }
    if (settings.grid) {
      c.strokeStyle = 'rgba(180,198,229,0.065)'; c.lineWidth = Math.max(0.5, scale * 0.75);
      for (const [midi, key] of this.keys) {
        if (midi % 12 !== 0) continue;
        c.beginPath(); c.moveTo(key.x, 0); c.lineTo(key.x, strike); c.stroke();
      }
      for (let i = 1; i < 4; i++) {
        c.strokeStyle = 'rgba(180,198,229,0.022)';
        c.beginPath(); c.moveTo(0, strike * i / 4); c.lineTo(width, strike * i / 4); c.stroke();
      }
    }
    const vignette = c.createLinearGradient(0, 0, 0, strike);
    vignette.addColorStop(0, 'rgba(0,0,0,0.23)'); vignette.addColorStop(0.4, 'rgba(0,0,0,0)');
    c.fillStyle = vignette; c.fillRect(0, 0, width, strike);
  }

  drawNotes(notes, time, speed, strike, scale, settings) {
    const c = this.ctx;
    const glow = settings.glow / 100;
    const signature = `${this.layoutKey}:${settings.colorMode}:${settings.colorA}:${settings.colorB}:${settings.noteStyle}:${glow}`;
    if (signature !== this.notePaintKey) {
      this.notePaintKey = signature; this.notePaints.clear(); this.noteShadows.clear();
    }
    const bloom = glow > 0 && notes.length && 'filter' in c ? this.noteBloom(strike, scale) : null;
    const mask = bloom?.source.ctx;
    if (mask) mask.clearRect(0, 0, bloom.source.canvas.width, bloom.source.canvas.height);
    const dense = notes.length > 512;
    if (dense) for (const run of this.noteRuns) run.count = 0;
    const wideStroke = Math.max(1.5, 4 * scale), edgeStroke = Math.max(1, 1.7 * scale);
    for (const note of notes) {
      const rising = settings.noteDirection === 'up' && !this.liveColumnNotes.has(note);
      const duration = visualNoteDuration(note, settings);
      // Rising file notes grow from note-on, then leave the keyboard at note-off.
      // Live columns retain their existing shape regardless of file direction.
      if (rising && note.time > time) continue;
      const naturalHeight = rising ? duration * speed : Math.max(7 * scale, duration * speed);
      const bottom = rising ? strike - Math.max(0, time - note.time - duration) * speed : strike - (note.time - time) * speed;
      const top = rising ? strike - (time - note.time) * speed : bottom - naturalHeight;
      const y = Math.max(-15 * scale, top);
      const h = Math.min(strike + 3 * scale, bottom) - y;
      if (h <= 0) continue;
      const paintKey = note.midi * 2 + (settings.colorMode === 'track' && note.track % 2 ? 1 : 0);
      // Large unison stacks can otherwise repaint the same pixels thousands
      // of times. Keep several translucent layers and preserve each change
      // in visible endpoints or color. The song itself is untouched.
      if (dense) {
        const run = this.noteRuns[note.midi];
        const first = Math.round(y), last = Math.round(y + h);
        if (run.top === first && run.bottom === last && run.paint === paintKey) {
          if (run.count >= 8) continue;
        } else {
          run.top = first; run.bottom = last; run.paint = paintKey; run.count = 0;
        }
        run.count++;
      }
      const key = this.keys.get(note.midi);
      const w = key.w * (key.black ? 0.9 : 0.77);
      const x = key.center - w / 2;
      const radius = Math.min(6 * scale, w * 0.28);
      const nearTop = clamp((bottom + 30 * scale) / (strike * 0.26), 0.22, 1);
      c.globalAlpha = nearTop;
      let paint = this.notePaints.get(paintKey);
      if (!paint) {
        const color = this.noteColor(note.midi, note.track || 0, settings);
        // The fill is horizontal, so its coordinates do not change as notes move.
        const fill = c.createLinearGradient(x, 0, x + w, 0);
        let stops;
        if (settings.noteStyle === 'solid') {
          stops = [[0, rgba(color, 0.8)], [0.45, rgba(mix(color, [255,255,255], 0.32), 0.94)], [1, rgba(color, 0.7)]];
        } else {
          stops = [[0, rgba(color, .5)], [.2, rgba(color, settings.noteStyle === 'outline' ? .025 : .30)], [.75, rgba(color, settings.noteStyle === 'outline' ? .02 : .42)], [1, rgba(color, .58)]];
        }
        for (const [offset, stop] of stops) fill.addColorStop(offset, stop);
        paint = { fill, stops, shadow: rgba(color, 0.95), glow: rgba(color, 0.38 * glow), edge: rgba(mix(color, [255,255,255], 0.3), 0.98), sheen: rgba(color, 0.05) };
        this.notePaints.set(paintKey, paint);
      }
      // Blurring all the note silhouettes at once also handles clipped and
      // growing bars. Browsers without filters reuse individual shadow tiles.
      if (mask) {
        mask.fillStyle = paint.shadow;
        mask.globalAlpha = nearTop;
        mask.fillRect(x / bloom.ratio, y / bloom.ratio, w / bloom.ratio, h / bloom.ratio);
      }
      const sprite = !mask && glow > 0 && y === top && (rising ? note.time + duration <= time : note.time >= time)
        ? this.noteShadows.get(`${paintKey}:${Math.round(naturalHeight * 1e6)}`, {
          x, width: w, height: naturalHeight, radius, blur: glow * 23 * scale,
          shadow: paint.shadow, stops: paint.stops,
          strokes: [{ color: paint.glow, width: wideStroke }, { color: paint.edge, width: edgeStroke }],
        }) : null;
      if (!mask) { c.shadowColor = paint.shadow; c.shadowBlur = sprite ? 0 : glow * 23 * scale; }
      if (sprite) this.noteShadows.draw(c, sprite, 0, x, y);
      rounded(c, x, y, w, h, radius); c.fillStyle = paint.fill; c.fill();
      if (sprite) this.noteShadows.draw(c, sprite, 1, x, y);
      c.strokeStyle = paint.glow; c.lineWidth = wideStroke; c.stroke();
      if (sprite) this.noteShadows.draw(c, sprite, 2, x, y);
      c.strokeStyle = paint.edge; c.lineWidth = edgeStroke; c.stroke();
      c.shadowBlur = 0;
      if (settings.noteStyle === 'glass' && h > 9 * scale) {
        rounded(c, x + 2 * scale, y + 2 * scale, w - 4 * scale, h - 4 * scale, radius * 0.7);
        c.strokeStyle = 'rgba(238,255,255,0.34)'; c.lineWidth = 0.8 * scale; c.stroke();
        const shine = c.createLinearGradient(x, y, x + w * 0.85, y + Math.min(h, 50 * scale));
        shine.addColorStop(0, 'rgba(255,255,255,0.32)'); shine.addColorStop(0.48, 'rgba(255,255,255,0)'); shine.addColorStop(1, paint.sheen);
        c.fillStyle = shine; c.fill();
        c.beginPath();
        c.moveTo(x + w * 0.2, y + Math.min(h * 0.25, 9 * scale));
        c.lineTo(x + w * 0.2, y + Math.min(h * 0.7, 34 * scale));
        c.strokeStyle = 'rgba(241,255,255,0.32)'; c.stroke();
      }
      if (settings.labels && h > 20 * scale && w > 11 * scale) {
        c.fillStyle = 'rgba(240,250,255,0.85)'; c.font = `${Math.max(7, Math.min(11 * scale, w * 0.62))}px system-ui`;
        c.textAlign = 'center'; c.textBaseline = 'bottom';
        c.fillText(PITCHES[note.midi % 12], key.center, Math.min(strike - 4 * scale, bottom - 5 * scale));
      }
    }
    if (mask) {
      const { source, blurred, ratio } = bloom;
      const width = source.canvas.width, height = source.canvas.height;
      blurred.ctx.clearRect(0, 0, width, height);
      blurred.ctx.filter = `blur(${12 * scale / ratio}px)`;
      blurred.ctx.drawImage(source.canvas, 0, 0);
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = glow * (settings.noteStyle === 'outline' ? .65 : 1);
      c.drawImage(blurred.canvas, 0, 0, width * ratio, height * ratio);
      c.globalCompositeOperation = 'source-over';
    }
    c.globalAlpha = 1; c.shadowBlur = 0;
  }

  noteBloom(strike, scale) {
    // Keep the mask small even at native resolution. Only the blurred
    // light uses these surfaces, never the bars, labels or key edges.
    const ratio = Math.max(2, 4 * scale);
    const width = Math.ceil(this.canvas.width / ratio);
    const height = Math.ceil(strike / ratio);
    const layer = this.resizeBloom(this.noteLayer, width, height);
    if (layer) { this.noteLayer = layer; layer.ratio = ratio; }
    return layer;
  }

  resizeBloom(layer, width, height) {
    if (!layer) {
      const source = this.createLayer(width, height), blurred = this.createLayer(width, height);
      if (!source || !blurred || !('filter' in blurred.ctx)) return null;
      layer = { source, blurred };
    }
    for (const surface of [layer.source, layer.blurred]) {
      if (surface.canvas.width !== width) surface.canvas.width = width;
      if (surface.canvas.height !== height) surface.canvas.height = height;
    }
    return layer;
  }

  drawRadiance(active, strike, height, scale, settings) {
    if (settings.glow <= 0 || !active.size) return;
    const width = this.canvas.width;
    const top = Math.max(0, Math.floor(strike - Math.max(height * 0.3, 30 * scale, this.keyWidth * 2.6)));
    const layerHeight = Math.ceil(strike) - top;
    let signature = `${this.layoutKey}:${strike}:${height}:${settings.glow}:${settings.colorMode}:${settings.colorA}:${settings.colorB}`;
    let left = width, right = 0;
    for (const [midi, note] of active) {
      signature += `:${midi},${settings.colorMode === 'track' && note.track % 2 ? 1 : 0}`;
      const key = this.keys.get(midi), radius = Math.max(30 * scale, key.w * 2.6);
      left = Math.min(left, Math.floor(key.center - radius));
      right = Math.max(right, Math.ceil(key.center + radius));
    }
    left = Math.max(0, left); right = Math.min(width, right);
    let layer = this.radianceLayer;
    if (!layer || layer.canvas.width !== width || layer.canvas.height !== layerHeight) {
      layer = this.radianceLayer = this.createLayer(width, layerHeight);
    }
    if (!layer) { this.paintRadiance(this.ctx, active, strike, height, scale, settings); return; }
    if (layer.key !== signature) {
      const c = layer.ctx;
      c.clearRect(0, 0, width, layerHeight);
      c.save(); c.translate(0, -top);
      this.paintRadiance(c, active, strike, height, scale, settings);
      c.restore();
      layer.key = signature;
    }
    this.ctx.globalCompositeOperation = 'lighter';
    this.ctx.drawImage(layer.canvas, left, 0, right - left, layerHeight, left, top, right - left, layerHeight);
    this.ctx.globalCompositeOperation = 'source-over';
  }

  paintRadiance(c, active, strike, height, scale, settings) {
    c.globalCompositeOperation = 'lighter';
    for (const [midi, note] of active) {
      const key = this.keys.get(midi);
      const color = this.noteColor(midi, note.track || 0, settings);
      const radius = Math.max(30 * scale, key.w * 2.6);
      const halo = c.createRadialGradient(key.center, strike, 0, key.center, strike, radius);
      halo.addColorStop(0, rgba(color, 0.85 * settings.glow / 100));
      halo.addColorStop(0.25, rgba(color, .48 * settings.glow / 100)); halo.addColorStop(1, rgba(color, 0));
      c.fillStyle = halo; c.fillRect(key.center - radius, strike - radius, radius * 2, radius * 2);
      const beam = c.createLinearGradient(0, strike, 0, strike - height * 0.3);
      beam.addColorStop(0, rgba(color, .14 * settings.glow / 100)); beam.addColorStop(1, rgba(color, 0));
      c.fillStyle = beam; c.fillRect(key.center - key.w * 0.8, strike - height * 0.3, key.w * 1.6, height * 0.3);
    }
    c.globalCompositeOperation = 'source-over';
  }

  drawRibbons(notes, time, strike, height, scale, settings) {
    if (!notes.length) return;
    const c = this.ctx;
    c.globalCompositeOperation = 'lighter';
    const turbulence = settings.turbulence / 100;
    const glow = settings.glow / 100;
    // Blur the combined glow once at half resolution. The crisp ribbons still
    // use the full-resolution paths; broad shadows do not need full-size masks.
    const bloom = glow > 0 && 'filter' in c ? this.ribbonBloom(strike, height, scale, glow) : null;
    const g = bloom?.source.ctx;
    if (g) {
      g.clearRect(0, 0, bloom.source.canvas.width, bloom.source.canvas.height);
      g.save(); g.scale(.5, .5); g.translate(bloom.padding, -bloom.top);
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = .8 * glow;
    }
    let strokes = 0;
    for (let i = Math.max(0, notes.length - 30); i < notes.length; i++) {
      const note = notes[i];
      const end = note.time + visualNoteDuration(note, settings);
      const fade = clamp(1 - Math.max(0, time - end) / 0.9, 0, 1);
      if (!fade || time < note.time) continue;
      const key = this.keys.get(note.midi);
      const color = this.noteColor(note.midi, note.track || 0, settings);
      const extent = Math.min(height * 0.53, (time - note.time) * height * 0.5 + height * 0.11);
      const gradient = c.createLinearGradient(0, strike, 0, strike - extent);
      gradient.addColorStop(0, rgba(color, 0.16 * fade)); gradient.addColorStop(0.2, rgba(color, 0.65 * fade));
      gradient.addColorStop(0.7, rgba(color, 0.38 * fade)); gradient.addColorStop(1, rgba(color, 0));
      c.strokeStyle = gradient;
      if (g) g.strokeStyle = gradient;
      else { c.shadowColor = rgba(color, .8 * glow); c.shadowBlur = 12 * scale * glow; }
      // Build each strand once for both the sharp and glow passes.
      const sharePath = g && typeof Path2D !== 'undefined';
      for (let strand = 0; strand < 3; strand++) {
        const path = sharePath ? new Path2D() : c;
        if (!sharePath) { c.beginPath(); if (g) g.beginPath(); }
        for (let j = 0; j <= 45; j++) {
          const progress = j / 45;
          const curl = Math.sin(progress * 10.5 - time * 1.7 + note.midi * 0.7 + strand * 1.7);
          const bend = Math.sin(progress * 5 + time * 0.5 + note.midi) * progress;
          const x = key.center + (curl * (0.2 + progress) + bend * 1.4) * this.keyWidth * (0.5 + turbulence * 2) * progress;
          const y = strike - progress * extent;
          if (!j) path.moveTo(x, y); else path.lineTo(x, y);
          if (g && !sharePath) { if (!j) g.moveTo(x, y); else g.lineTo(x, y); }
        }
        c.lineWidth = (strand ? 1.25 : 3.5) * scale;
        if (g) g.lineWidth = c.lineWidth;
        if (sharePath) { c.stroke(path); g.stroke(path); }
        else { c.stroke(); if (g) g.stroke(); }
        strokes++;
      }
    }
    if (g) {
      g.restore();
      if (strokes) {
        const blurred = bloom.blurred.ctx;
        blurred.clearRect(0, 0, bloom.blurred.canvas.width, bloom.blurred.canvas.height);
        blurred.filter = `blur(${3 * scale * glow}px)`;
        blurred.drawImage(bloom.source.canvas, 0, 0);
        blurred.filter = 'none';
        c.drawImage(bloom.blurred.canvas, -bloom.padding, bloom.top, bloom.blurred.canvas.width * 2, bloom.blurred.canvas.height * 2);
      }
    }
    c.shadowBlur = 0; c.globalCompositeOperation = 'source-over';
  }

  ribbonBloom(strike, height, scale, glow) {
    const padding = Math.ceil(18 * scale * glow + 4 * scale);
    const top = Math.floor(strike - height * .53 - padding);
    const width = Math.ceil((this.canvas.width + padding * 2) / 2);
    const layerHeight = Math.ceil((strike - top + padding) / 2);
    const layer = this.resizeBloom(this.ribbonLayer, width, layerHeight);
    if (!layer) return null;
    this.ribbonLayer = layer;
    layer.padding = padding; layer.top = top;
    return layer;
  }

  drawParticles(notes, time, strike, height, scale, settings) {
    const c = this.ctx;
    const style = settings.particleStyle || 'sparks';
    const sourceCount = Math.min(36, notes.length);
    const perNote = Math.min(Math.floor(1800 / Math.max(1, sourceCount)), Math.round(25 + settings.particleAmount * 2.7));
    const turbulence = settings.turbulence / 100;
    const rise = height * (0.2 + settings.particleSpeed * 0.004);
    const sizeScale = Math.max(0.8, scale);
    c.globalCompositeOperation = 'lighter';
    for (let source = notes.length - sourceCount; source < notes.length; source++) {
      const note = notes[source];
      const end = note.time + visualNoteDuration(note, settings);
      if (time < note.time || time - end >= 1.95) continue;
      const key = this.keys.get(note.midi);
      const color = this.noteColor(note.midi, note.track || 0, settings);
      const particles = this.particleParameters(note, perNote);
      const normal = rgba(color, 1);
      const bright = rgba(mix(color, [255,255,255], 0.6), 1);
      c.strokeStyle = normal;
      for (let i = 0; i < perNote; i++) {
        const offset = i * 7;
        const life = particles[offset];
        const age = (time - note.time + particles[offset + 1]) % life;
        const emittedAt = time - age;
        if (emittedAt < note.time || emittedAt > end) continue;
        const progress = age / life;
        const spread = particles[offset + 2] * this.keyWidth * 0.75;
        const drift = particles[offset + 3] * this.keyWidth * age * (1 + turbulence * 3.5);
        const curl = Math.sin(age * 6.5 - time * 1.6 + note.midi * 0.7) * this.keyWidth * turbulence * age * 1.1;
        let x = key.center + spread + drift + curl;
        let y = strike - age * rise * particles[offset + 4];
        const alpha = Math.pow(1 - progress, 1.2) * particles[offset + 5] * Math.min(1, age * 12 + 0.6);
        const size = particles[offset + 6] * sizeScale * (style === 'sparks' ? 1.24 : 1);
        c.globalAlpha = alpha;
        c.fillStyle = i % 9 === 0 ? bright : normal;
        if (style === 'stars') {
          const radius = size * (1.5 + 0.6 * Math.sin(age * 9 + i));
          c.globalAlpha = alpha * (0.55 + 0.45 * Math.pow(Math.sin(age * 5 + i), 2));
          c.beginPath();
          for (let point = 0; point < 8; point++) {
            const angle = point * Math.PI / 4;
            const r = point % 2 ? radius * 0.3 : radius;
            const px = x + Math.cos(angle) * r, py = y + Math.sin(angle) * r;
            if (point === 0) c.moveTo(px, py); else c.lineTo(px, py);
          }
          c.closePath(); c.fill();
        } else if (style === 'bubbles') {
          const radius = size * (1.5 + progress * 2);
          c.globalAlpha = alpha * 0.65; c.lineWidth = Math.max(0.6, scale * 0.7);
          c.beginPath(); c.arc(x, y, radius, 0, Math.PI * 2); c.stroke();
          c.fillStyle = bright;
          c.fillRect(x - radius * 0.4, y - radius * 0.5, size * 0.6, size * 0.6);
        } else if (style === 'fireflies') {
          x += Math.sin(age * 4 + i) * this.keyWidth * age;
          y += Math.cos(age * 3 + i) * this.keyWidth * age;
          c.globalAlpha = alpha * (0.35 + 0.65 * Math.pow(Math.sin(age * 4 + i), 2));
          c.beginPath(); c.arc(x, y, size, 0, Math.PI * 2); c.fill();
          c.globalAlpha *= 0.15;
          c.beginPath(); c.arc(x, y, size * 3, 0, Math.PI * 2); c.fill();
        } else if (style === 'confetti') {
          const angle = age * 5 + i;
          const dx = Math.cos(angle) * size * 2, dy = Math.sin(angle) * size * 2;
          const flutter = Math.cos(age * 8 + i) * 0.5;
          c.beginPath(); c.moveTo(x - dx - dy * flutter, y - dy + dx * flutter);
          c.lineTo(x + dx - dy * flutter, y + dy + dx * flutter);
          c.lineTo(x + dx + dy * flutter, y + dy - dx * flutter);
          c.lineTo(x - dx + dy * flutter, y - dy - dx * flutter);
          c.closePath(); c.fill();
        } else if (style === 'comets') {
          c.lineWidth = size * 0.75;
          c.globalAlpha = alpha * 0.5;
          c.beginPath(); c.moveTo(x - drift * 0.12, y + (12 + age * 16) * scale); c.lineTo(x, y); c.stroke();
          c.globalAlpha = alpha; c.fillStyle = bright;
          c.fillRect(x - size / 2, y - size / 2, size, size);
        } else if (i % 11 === 0) {
          c.globalAlpha = alpha * 0.65; c.lineWidth = size * 0.6;
          c.beginPath(); c.moveTo(x, y); c.lineTo(x - drift * 0.04, y + (3 + age * 4) * scale); c.stroke();
        } else {
          c.fillRect(x, y, size, size);
        }
      }
    }
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }

  particleParameters(note, count) {
    const seed = note.midi * 31 + note.time * 17;
    let entry = this.particleSeeds.get(note);
    if (!entry || entry.seed !== seed || entry.values.length < count * 7) {
      // Source counts fluctuate as notes end. Spare capacity avoids rebuilding
      // every surviving source each time its particle allowance grows by one.
      const capacity = Math.max(count, Math.min(295, entry ? entry.values.length / 7 * 2 : 64));
      const values = new Float64Array(capacity * 7);
      for (let i = 0; i < capacity; i++) {
        const n = seed + i * 2.37, offset = i * 7;
        const life = 0.7 + hash(n + 6) * 1.25;
        values[offset] = life; values[offset + 1] = hash(n) * life;
        values[offset + 2] = hash(n + 2) - 0.5; values[offset + 3] = hash(n + 3) - 0.5;
        values[offset + 4] = 0.55 + hash(n + 4) * 0.45;
        values[offset + 5] = 0.4 + hash(n + 5) * 0.6;
        values[offset + 6] = 0.8 + hash(n + 7) * 1.7;
      }
      entry = { seed, values };
      this.particleSeeds.set(note, entry);
      // Retain only a small recent window, including when seeking a long song.
      if (this.particleSeeds.size > 72) this.particleSeeds.delete(this.particleSeeds.keys().next().value);
    }
    return entry.values;
  }

  drawKeyboard(active, strike, keyHeight, width, scale, settings) {
    const top = Math.max(0, Math.floor(strike - 8 * scale - 1));
    const height = this.canvas.height - top;
    let signature = `${width}:${strike}:${keyHeight}:${this.layoutKey}:${settings.labels}:${settings.colorMode}:${settings.colorA}:${settings.colorB}`;
    for (const [midi, note] of active) signature += `:${midi},${settings.colorMode === 'track' && note.track % 2 ? 1 : 0}`;
    let layer = this.keyboardLayer;
    if (!layer || layer.canvas.width !== width || layer.canvas.height !== height) {
      layer = this.keyboardLayer = this.createLayer(width, height);
    }
    if (!layer) { this.paintKeyboard(this.ctx, active, strike, keyHeight, width, scale, settings); return; }
    if (layer.key !== signature) {
      const c = layer.ctx;
      c.clearRect(0, 0, width, height);
      c.save(); c.translate(0, -top);
      this.paintKeyboard(c, active, strike, keyHeight, width, scale, settings);
      c.restore();
      layer.key = signature;
    }
    this.ctx.drawImage(layer.canvas, 0, top);
  }

  paintKeyboard(c, active, strike, keyHeight, width, scale, settings) {
    c.fillStyle = '#080a0e'; c.fillRect(0, strike, width, keyHeight);
    const ivory = c.createLinearGradient(0, strike, 0, strike + keyHeight);
    ivory.addColorStop(0, '#939ca9'); ivory.addColorStop(0.1, '#d6dbe3');
    ivory.addColorStop(0.75, '#e6e8ee'); ivory.addColorStop(1, '#b6bdc9');
    for (const [midi, key] of this.keys) {
      if (key.black) continue;
      const note = active.get(midi);
      const color = note ? this.noteColor(midi, note.track || 0, settings) : null;
      const gradient = color ? c.createLinearGradient(0, strike, 0, strike + keyHeight) : ivory;
      if (color) {
        gradient.addColorStop(0, rgba(mix(color, [255,255,255], .72), 1));
        gradient.addColorStop(.35, rgba(color, 1));
        gradient.addColorStop(1, rgba(mix(color, [165,178,197], .38), 1));
      }
      c.fillStyle = gradient;
      rounded(c, key.x + Math.max(0.45, scale * 0.75), strike + 1, key.w - Math.max(0.9, scale * 1.5), keyHeight - 5 * scale, 2.8 * scale); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.3)'; c.fillRect(key.x + key.w - 2 * scale, strike + keyHeight * 0.64, Math.max(0.5, scale * 0.65), keyHeight * 0.29);
      if (settings.labels && midi % 12 === 0) {
        c.fillStyle = 'rgba(32,41,56,0.55)'; c.font = `${Math.max(6, 9 * scale)}px system-ui`;
        c.textAlign = 'center'; c.textBaseline = 'bottom'; c.fillText(`C${Math.floor(midi / 12) - 1}`, key.center, strike + keyHeight - 13 * scale);
      }
    }
    for (const [midi, key] of this.keys) {
      if (!key.black) continue;
      const note = active.get(midi);
      const color = note ? this.noteColor(midi, note.track || 0, settings) : null;
      const blackHeight = keyHeight * 0.63;
      c.shadowColor = 'rgba(0,0,0,0.5)'; c.shadowBlur = 3 * scale; c.shadowOffsetX = 1.5 * scale; c.shadowOffsetY = 3 * scale;
      const gradient = c.createLinearGradient(key.x, strike, key.x + key.w, strike + blackHeight);
      gradient.addColorStop(0, color ? rgba(mix(color, [15,20,30], 0.4), 1) : '#303745');
      gradient.addColorStop(0.25, color ? rgba(mix(color, [15,20,30], 0.75), 1) : '#10141c');
      gradient.addColorStop(0.8, '#090c12'); gradient.addColorStop(1, '#242a35');
      c.fillStyle = gradient; rounded(c, key.x, strike, key.w, blackHeight, 2 * scale); c.fill();
      c.shadowBlur = 0; c.shadowOffsetX = 0; c.shadowOffsetY = 0;
      c.strokeStyle = color ? rgba(color, 0.45) : 'rgba(150,164,186,0.15)'; c.lineWidth = Math.max(0.5, scale * 0.7);
      c.beginPath(); c.moveTo(key.x + 1.5 * scale, strike + 2 * scale); c.lineTo(key.x + 1.5 * scale, strike + blackHeight - 5 * scale); c.lineTo(key.x + key.w - 1.5 * scale, strike + blackHeight - 5 * scale); c.stroke();
    }
    c.fillStyle = 'rgba(5,8,14,0.65)'; c.fillRect(0, strike, width, Math.max(1, scale * 2));
    const rail = c.createLinearGradient(0, strike + keyHeight - 5 * scale, 0, strike + keyHeight);
    rail.addColorStop(0, '#424854'); rail.addColorStop(0.4, '#191d27'); rail.addColorStop(1, '#080a0f');
    c.fillStyle = rail; c.fillRect(0, strike + keyHeight - 5 * scale, width, 5 * scale);
  }

  drawSaber(active, time, strike, width, scale, settings) {
    const c = this.ctx;
    const colorKey = `${width}:${settings.colorMode}:${settings.colorA}:${settings.colorB}`;
    if (this.saberColorKey !== colorKey) {
      this.saberColorKey = colorKey;
      const gradient = c.createLinearGradient(0, 0, width, 0);
      if (settings.colorMode === 'rainbow') {
        for (let i = 0; i <= 6; i++) gradient.addColorStop(i / 6, rgba(rainbow(160 + i * 40), 0.7));
      } else {
        gradient.addColorStop(0, rgba(rgb(settings.colorA), 0.55)); gradient.addColorStop(1, rgba(rgb(settings.colorMode === 'single' ? settings.colorA : settings.colorB), 0.55));
      }
      this.saberGradient = gradient;
    }
    let profileKey = this.layoutKey;
    for (const midi of active.keys()) profileKey += `:${midi}`;
    if (this.saberProfile?.key !== profileKey) {
      const points = [];
      const step = Math.max(3, 5 * scale);
      for (let x = 0; x <= width + step; x += step) {
        let amp = 0.55;
        for (const midi of active.keys()) amp += 2.4 * Math.exp(-Math.pow((x - this.keys.get(midi).center) / (26 * scale), 2));
        points.push(x, amp);
      }
      this.saberProfile = { key: profileKey, points };
    }
    c.save(); c.globalCompositeOperation = 'lighter';
    c.shadowBlur = settings.glow * 0.28 * scale; c.shadowColor = settings.colorA;
    c.strokeStyle = this.saberGradient; c.lineWidth = Math.max(1, 2 * scale);
    c.beginPath();
    const points = this.saberProfile.points;
    for (let i = 0; i < points.length; i += 2) {
      const x = points[i], amp = points[i + 1];
      const y = strike - 1 * scale - (Math.sin(x / (17 * scale) + time * 3) + Math.sin(x / (7 * scale) - time * 4) * 0.3) * amp * scale;
      if (x === 0) c.moveTo(x, y); else c.lineTo(x, y);
    }
    c.stroke();
    c.shadowBlur = 0; c.lineWidth = Math.max(0.5, scale * 0.65); c.strokeStyle = 'rgba(234,255,255,0.45)'; c.stroke();
    for (const [midi, note] of active) {
      const key = this.keys.get(midi);
      const color = this.noteColor(midi, note.track || 0, settings);
      c.shadowBlur = 14 * scale * settings.glow / 100; c.shadowColor = rgba(color, 1);
      c.fillStyle = 'rgba(241,255,255,0.9)'; c.fillRect(key.center - key.w * 0.45, strike - 1.5 * scale, key.w * 0.9, 2.5 * scale);
    }
    c.restore();
  }
}
