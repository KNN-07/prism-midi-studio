import { PARTICLE_STYLES, PRESETS } from './model.js';
import { icon } from './icons.js';

function tool(id, glyph, label, title = label) {
  return `<button class="tool-icon" id="${id}" title="${title}" aria-label="${label}">${icon(glyph)}</button>`;
}

function slider(key, label, min = 0, max = 100, step = 1, suffix = '%') {
  return `<div class="slider-row">
    <label for="setting-${key}">${label}</label><span id="value-${key}" aria-hidden="true"></span>
    <input type="range" id="setting-${key}" data-setting="${key}" data-unit="${suffix}" min="${min}" max="${max}" step="${step}">
  </div>`;
}

function toggle(key, label, glyph = '') {
  return `<label class="toggle-row ${glyph ? 'control-title' : ''}">
    <span>${glyph ? icon(glyph) : ''}${label}</span>
    <input class="toggle" type="checkbox" role="switch" id="setting-${key}" data-setting="${key}">
  </label>`;
}

function choice(key, label, options, accessibleName = label) {
  return `<label class="choice">${label}
    <select class="select" data-setting="${key}" id="setting-${key}" aria-label="${accessibleName}">
      ${options.map(([value, name]) => `<option value="${value}">${name}</option>`).join('')}
    </select>
  </label>`;
}

function presets(items) {
  return items.map(p => `<button class="preset-card" data-preset="${p.id}" aria-label="${p.name} preset" title="${p.subtitle}">
    <canvas class="preset-art" width="320" height="160" aria-hidden="true"></canvas>
    <span class="preset-name">${p.name}</span><span class="preset-check">${icon('check')}</span>
  </button>`).join('');
}

function header() {
  return `<header class="topbar">
    <div class="brand">${icon('prism','brand-mark')}<span>PRISM</span><span class="brand-caption">MIDI Studio</span></div>
    <nav class="workspace-tabs" role="tablist" aria-label="Performance workspace">
      <button id="workspace-visualizer" role="tab" data-workspace="visualizer" aria-controls="workspace-panel-visualizer" aria-selected="true">${icon('wave')} Visualizer</button>
      <button id="workspace-midi" role="tab" data-workspace="midi" aria-controls="workspace-panel-midi" aria-selected="false" tabindex="-1">${icon('roll')} MIDI editor</button>
    </nav>
    <div class="top-actions">
      ${tool('help-nav','help','Help and keyboard shortcuts')}
      <button class="btn subtle" id="connect-midi" title="Connect a MIDI keyboard"><span class="status-dot" id="midi-dot"></span>${icon('piano')}<span id="midi-label">MIDI input</span></button>
      <span class="divider"></span>
      <button class="btn" id="import-top" aria-label="Import MIDI">${icon('upload')}<span>Import<span class="long-label"> MIDI</span></span></button>
      <button class="btn primary" id="export-open" aria-label="Export video">${icon('video')}<span>Export<span class="long-label"> video</span></span></button>
    </div>
  </header>`;
}

function performanceBar() {
  return `<div class="performance-bar">
    <h1><button id="song-info" title="Performance details and demo">
      <span class="song-icon">${icon('music')}</span><span id="song-name"></span><span id="song-badge" class="badge">Demo</span>${icon('down')}
    </button></h1>
    <div class="song-meta"><span class="divider"></span><span>${icon('gauge')}<span id="bpm-info"></span></span><span>${icon('layers')}<span id="track-count"></span></span><span>${icon('music')}<span id="note-count"></span></span></div>
    <div class="stage-options">
      <button class="btn subtle" id="fit-keys" title="Fit keyboard to this performance" aria-label="Fit keyboard to performance">${icon('fit')}<span id="key-count"></span></button>
      <span class="divider"></span>
      ${tool('screenshot','camera','Save PNG screenshot','Save a Full HD image')}
      ${tool('fullscreen','expand','Fullscreen preview')}
    </div>
  </div>`;
}

function playback() {
  return `<div class="transport">
    <div class="timecode"><b id="current-time"></b><span>/</span><span id="total-time"></span></div>
    <div class="playback-controls">
      ${tool('restart','back','Back to start')}
      ${tool('rewind','rewind','Back 5 seconds','Back 5 seconds (←)')}
      <button class="play-button" id="play" title="Play (Space)" aria-label="Play">${icon('play')}</button>
      ${tool('forward','forward','Forward 5 seconds','Forward 5 seconds (→)')}
      <button class="tool-icon" id="loop" aria-label="Toggle loop" aria-pressed="false" title="Loop (L)">${icon('loop')}</button>
    </div>
    <div class="volume-controls">
      <select class="speed" id="speed" aria-label="Playback speed">
        ${[.5, .75, 1, 1.25, 1.5, 2].map(rate => `<option value="${rate}" ${rate === 1 ? 'selected' : ''}>${rate}×</option>`).join('')}
      </select>
      ${tool('mute','volume','Mute','Mute (M)')}
      <input type="range" id="volume" min="0" max="100" value="65" aria-label="Volume">
    </div>
  </div>
  <section class="timeline-section" aria-label="Performance timeline">
    <div class="timeline-ruler" id="timeline-ruler" aria-hidden="true"></div>
    <div class="timeline-track">
      <canvas id="timeline" aria-hidden="true"></canvas>
      <div class="played" id="played"></div><div class="playhead" id="playhead"></div>
      <span id="seek-hint" aria-hidden="true"></span>
      <input id="seek" type="range" min="0" step="0.01" aria-label="Seek performance">
    </div>
  </section>`;
}

function backgroundControls() {
  return `<div class="media-actions">
    <button class="btn" data-browse-media>${icon('upload')}<span>Add image or video</span></button>
    <button class="tool-icon" title="Remove background" aria-label="Remove background" data-remove-media hidden>${icon('trash')}</button>
  </div>
  <p class="inline-note" data-media-name hidden></p>`;
}

function inspector() {
  return `<aside class="inspector" aria-label="Visual customization">
    <div class="inspector-scroll">
      <section class="presets">
        <div class="presets-heading">
          <h2>${icon('grid')}Presets</h2>
          <button class="text-button" id="show-presets">View all ${icon('chevron')}</button>
        </div>
        <div class="preset-grid">${presets(PRESETS.slice(0,4))}</div>
      </section>
      <div class="inspector-tabs" role="tablist" aria-label="Visual settings">
        ${[['effects','sparkles','Effects'],['color','palette','Color'],['scene','image','Scene']].map(([id,glyph,name]) =>
          `<button role="tab" id="tab-${id}" data-tab="${id}" aria-controls="panel-${id}" aria-selected="${id==='effects'}">${icon(glyph)}${name}</button>`).join('')}
      </div>
      <div class="tab-panel" id="panel-effects" role="tabpanel" aria-labelledby="tab-effects">
        <section class="control-group">
          ${toggle('particles','Particles','sparkles')}
          <fieldset id="particle-controls" aria-label="Particle settings">
            ${choice('particleStyle','Style', PARTICLE_STYLES.map(style=>[style.id, style.name]), 'Particle style')}
            ${slider('particleAmount','Density')}
            ${slider('particleSpeed','Rise speed')}
            ${slider('turbulence','Turbulence')}
          </fieldset>
        </section>
        <section class="control-group">
          <h3 class="control-title">${icon('glow')} Light & motion</h3>
          ${slider('glow','Bloom intensity')}
          ${toggle('trails','Flowing ribbons')}
          ${toggle('saber','Saber line')}
          ${choice('noteStyle','Note material',[['glass','Luminous glass'],['solid','Soft solid'],['outline','Neon outline']])}
        </section>
      </div>
      <div class="tab-panel" id="panel-color" role="tabpanel" aria-labelledby="tab-color" hidden>
        <section class="control-group">
          <h3 class="control-title">${icon('palette')} Note colors</h3>
          ${choice('colorMode','Mapping',[['gradient','Across the keyboard'],['track','By MIDI track'],['rainbow','Rainbow spectrum'],['single','Single color']], 'Color mapping')}
          <div class="color-fields">
            <label class="color-field"><input type="color" data-setting="colorA" aria-label="First note color">Color A</label>
            <label class="color-field"><input type="color" data-setting="colorB" aria-label="Second note color">Color B</label>
          </div>
          <p class="inline-note" id="color-hint"></p>
        </section>
        <section class="control-group">
          <h3 class="control-title">${icon('image')} Background</h3>
          <label class="color-field"><input type="color" data-setting="background" aria-label="Background color">Canvas color</label>
          ${backgroundControls()}
          <fieldset id="media-controls" aria-label="Background media settings" disabled>
            ${slider('backgroundOpacity','Media opacity')}
            ${slider('backgroundDim','Media dimming')}
          </fieldset>
        </section>
      </div>
      <div class="tab-panel" id="panel-scene" role="tabpanel" aria-labelledby="tab-scene" hidden>
        <section class="control-group">
          <h3 class="control-title">${icon('sliders')} Preview</h3>
          ${choice('previewQuality','Quality',[['balanced','Balanced · 60 fps'],['economy','Low power · 30 fps'],['native','Native · 60 fps']], 'Preview quality')}
          <p class="inline-note">Low power limits the preview to 720p. Export resolution stays the same.</p>
        </section>
        <section class="control-group">
          <h3 class="control-title">${icon('piano')} Keyboard & notes</h3>
          ${choice('noteDirection','Direction',[['down','Down to keyboard'],['up','Up from keyboard']], 'Note direction')}
          ${slider('fallTime','Travel time',1,8,0.1,'s')}
          ${toggle('keyboard','Show keyboard')}
          ${slider('keyboardHeight','Keyboard height',10,30)}
          ${toggle('labels','Note names')}
          ${toggle('grid','Octave guides')}
          ${toggle('extendPedalNotes','Extend notes with pedal')}
          <div class="range-values">
            <label>Lowest MIDI note<input type="number" id="setting-minNote" data-setting="minNote" min="0" max="126"></label>
            <label>Highest MIDI note<input type="number" id="setting-maxNote" data-setting="maxNote" min="1" max="127"></label>
          </div>
          <button class="text-button" id="reset-range">Restore 88 keys</button>
        </section>
        <section class="control-group">
          <h3 class="control-title">${icon('image')} Background media</h3>
          ${backgroundControls()}
          <p class="inline-note">Video plays silently. Adjust opacity and dimming in Color.</p>
          <label id="offset-row" hidden>Video starts at song time (seconds)<input type="number" id="video-offset" value="0" step="0.1" min="-600" max="600"></label>
        </section>
      </div>
    </div>
    <div class="inspector-bottom">
      ${tool('reset-settings','reset','Reset visual settings','Restore the original Aurora look')}
      <button class="btn" id="load-look">${icon('folder')} Load look</button>
      <button class="btn" id="save-look">${icon('save')} Save look</button>
    </div>
    <span class="sr-only" id="saved-status" role="status"></span>
  </aside>`;
}

function dialog(id, title, body) {
  return `<dialog id="${id}-dialog" aria-labelledby="${id}-title">
    <div class="dialog-heading"><h2 id="${id}-title">${title}</h2>
    <button class="tool-icon" data-close="${id}-dialog" aria-label="Close ${title.toLowerCase()}">${icon('close')}</button></div>
    ${body}
  </dialog>`;
}

function dialogs() {
  return [
    dialog('presets','Visual presets', `<div class="preset-grid">${presets(PRESETS)}</div>`),
    dialog('song','Performance', `
      <h3 id="song-card-name"></h3><p id="song-card-meta"></p>
      <p>Drop a MIDI file anywhere in the studio to open it. Music and background media stay on this device.</p>
      <div class="dialog-actions">
        <button class="btn" id="demo-button">${icon('music')} Load demo</button>
        <button class="btn primary" id="import-side">${icon('upload')} Import MIDI</button>
      </div>`),
    dialog('replace','Replace edited MIDI?', `
      <p>Your MIDI edits are still in this session. Download the edited MIDI before replacing it if you want to keep your changes.</p>
      <div class="dialog-actions">
        <button class="btn" data-close="replace-dialog" autofocus>Keep editing</button>
        <button class="btn primary" id="replace-song">Replace MIDI</button>
      </div>`),
    dialog('export','Export video', `
      <p>Recording starts at the beginning and runs in real time at 1×. Keep this tab visible until it finishes.</p>
      <div class="field-grid">
        <label>Resolution<select class="select" id="export-resolution"><option value="1280">HD · 1280 × 720</option><option value="1920">Full HD · 1920 × 1080</option></select></label>
        <label>Frame rate<select class="select" id="export-fps"><option value="30">30 fps</option><option value="60">60 fps</option></select></label>
      </div>
      <p id="export-details"></p><p class="inline-note">Only the visualization and synthesized piano are recorded. Save image captures the current frame as a Full HD PNG.</p>
      <div class="dialog-actions"><button class="btn" id="export-png">${icon('camera')} Save image</button><button class="btn primary" id="export-start">${icon('video')} Record video</button></div>`),
    dialog('help','Studio shortcuts', `
      <div class="shortcut-list">
        <kbd>Space</kbd><span>Play or pause</span><kbd>← &nbsp; →</kbd><span>Seek back or forward 5 seconds</span>
        <kbd>L / M</kbd><span>Loop / mute</span><kbd>A W S E D F T G Y H U J K</kbd><span>Play from C4 in Visualizer</span>
      </div>
      <p>Drop a .mid or .midi file anywhere to open it. Use MIDI input to connect a keyboard. Press Play to return to the file.</p>
      <p>In MIDI editor, double-click to add notes. Drag to move, drag a right edge to resize, or use the arrow keys to change pitch and timing. On a touchscreen, turn on Draw to edit by dragging. Turn it off to scroll.</p>
      <p class="inline-note">Visual settings are saved in this browser. Use Save look to keep a settings file and Download MIDI to keep note edits. Your music and media stay on this device.</p>
      <div class="dialog-actions"><button class="btn" id="download-demo">${icon('download')} Demo MIDI</button><button class="btn primary" data-close="help-dialog">Done</button></div>`),
    dialog('midi','MIDI input', `
      <p id="midi-message">Connect a USB MIDI keyboard and choose it below.</p>
      <select class="select" id="midi-devices" aria-label="MIDI input device"><option value="">No keyboard connected</option></select>
      <p>In Visualizer, play an octave with your computer keyboard.</p><kbd>A W S E D F T G Y H U J K</kbd>
      <p class="inline-note">Live notes are temporary. Press Play to return to your MIDI performance.</p>
      <div class="dialog-actions"><button class="btn" id="disconnect-midi">Disconnect</button><button class="btn primary" data-close="midi-dialog">Done</button></div>`),
    dialog('result','Video preview', `
      <video id="result-video" controls playsinline aria-label="Rendered video preview"></video>
      <p class="inline-note" id="result-details"></p>
      <div class="dialog-actions"><button class="btn" data-close="result-dialog">Close</button><button class="btn primary" id="save-video">${icon('download')} Download video</button></div>`),
  ].join('');
}

export function studioUI() {
  return `${header()}
    <div class="workspace">
      <main class="editor">
        ${performanceBar()}
        <div class="stage-wrapper" id="workspace-panel-visualizer" role="tabpanel" aria-labelledby="workspace-visualizer">
          <div class="stage" id="stage">
            <canvas id="visualizer" aria-label="Piano visualization preview"></canvas>
            <span class="recording-indicator" id="rec-indicator">● REC</span>
            <span class="live-indicator" id="live-indicator" hidden>● Live input</span>
          </div>
        </div>
        <section id="workspace-panel-midi" role="tabpanel" aria-labelledby="workspace-midi" hidden></section>
        <div class="recording-banner" id="recording-banner"><span id="recording-progress">Recording…</span><button class="btn" id="recording-stop">Stop & preview</button></div>
        ${playback()}
      </main>
      ${inspector()}
    </div>
    <input type="file" id="midi-file" hidden accept=".mid,.midi,audio/midi,audio/x-midi">
    <input type="file" id="background-file" hidden accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime">
    <input type="file" id="look-file" hidden accept=".json,application/json">
    <div class="toast" id="toast" role="status" aria-live="polite" popover="manual"></div>
    <div class="drop-overlay" id="drop-overlay">${icon('upload')} Drop a MIDI file to open it</div>
    ${dialogs()}`;
}
