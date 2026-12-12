import { PRESETS } from './model.js';

// Small, static palette studies. Only paint the gallery when it opens.
export function drawPresetArt(button) {
  const canvas = button.querySelector('canvas');
  const id = button.dataset.preset;
  if (canvas.dataset.art === id) return;
  const { colors: [a,b], settings } = PRESETS.find(p => p.id === id);
  const c = canvas.getContext('2d', { alpha: false });
  const { width, height } = canvas;
  c.fillStyle = settings.background;
  c.fillRect(0, 0, width, height);
  const phase = PRESETS.findIndex(p => p.id === id) * 1.21;
  const spectrum = settings.colorMode === 'rainbow';
  const colors = spectrum ? ['#12ceff','#32ffbe','#fcff61','#ff7636','#ff28af','#9e5cff'] : [a, b];
  const ink = c.createLinearGradient(0, 0, width, 0);
  colors.forEach((color, i) => ink.addColorStop(i / (colors.length - 1), color));
  function light(x, y, radius, color, opacity) {
    const halo = c.createRadialGradient(x, y, 0, x, y, radius);
    halo.addColorStop(0, color); halo.addColorStop(1, color + '00');
    c.fillStyle = halo; c.globalAlpha = opacity;
    c.fillRect(x-radius, y-radius, radius*2, radius*2);
  }
  c.save();
  c.globalCompositeOperation = 'lighter';
  light(82, 63, 148, colors[0], .25);
  light(243, 48, 128, b, .3);
  const night = id === 'nocturne';
  const ember = id === 'ember';
  if (night) {
    light(212, 54, 70, '#7a8bff', .65);
    light(212, 54, 29, '#bcbcff', .75);
    c.globalAlpha = .97; c.fillStyle = '#c6dcff';
    c.beginPath(); c.arc(212, 54, 16, 0, Math.PI * 2); c.fill();
  }
  c.strokeStyle = ink;
  for (let i = 0; i < 74; i++) {
    const f = i / 74;
    c.globalAlpha = i % 13 === 0 ? .5 : .03 + f * .05;
    c.lineWidth = i % 13 === 0 ? 1.2 : 2;
    c.beginPath();
    for (let x = 0; x <= width; x += 4) {
      const t = x / width;
      const y = night
        ? 102 + f * 34 + 14 * Math.sin(t * 8 + f * 5) + 4 * Math.cos(t * 20 + f * 2)
        : 59 + f * 39 + 24 * Math.sin(t * 6 + phase + f * 2.8) + 18 * Math.sin(t * 11 + phase - f * 1.9) - t * 24;
      c.lineTo(x, y);
    }
    c.stroke();
  }
  c.fillStyle = ink;
  for (let i = 0; i < (ember ? 460 : 160); i++) {
    const x = ((i * 131.3) % width), y = 65 + Math.sin(i * 13.25) * 66;
    const r = (i % 9 === 0 ? 2.3 : 1.2);
    c.globalAlpha = .4 + (i % 7) * .09;
    c.fillRect(x, y, r, ember ? r * 2 : r);
  }
  c.restore();
  canvas.dataset.art = id;
}
