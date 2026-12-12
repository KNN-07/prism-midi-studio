import { DEFAULT_SETTINGS, PRESETS, sanitizeSettings } from './model.js';
import { createDemoSong, parseMidi, encodeMidi } from './midi.js';
import { PianoAudio } from './audio.js';
import { PianoRenderer } from './renderer.js';
import { LiveMidi } from './live-midi.js';
import { FrameLoop, FrameCadence } from './frame-loop.js';
import { previewProfile, previewSize } from './preview.js';
import { MidiEditor } from './midi-editor.js';

import { icon } from './icons.js';
import { studioUI } from './studio-ui.js';
import { drawPresetArt } from './preset-art.js';
import { buildTimeline, formatTimestamp, paintOverview, pitchBounds } from './timeline.js';

const $ = (selector) => document.querySelector(selector);
const storageKey = 'prism-midi-settings-v1';
let settings;
try { settings = sanitizeSettings(JSON.parse(localStorage.getItem(storageKey) || '{}')); } catch { settings = { ...DEFAULT_SETTINGS }; }
const audio = new PianoAudio();
let song = createDemoSong(), demo = true, pendingSong = null;
const formatTime = time => formatTimestamp(time, song.duration);
let lastVolume = 65;
// Open on a musical phrase so the static demo shows all effects before playback.
let time = Math.min(6.95, song.duration), playing = false, loop = false, speed = 1, volume = 0.65;
let background = null, backgroundUrl = null, backgroundOffset = 0, backgroundRevision = 0;
let liveMode = false, midiAccess = null, midiInput = null, liveStarted = 0;
const liveNotes = new Map(), computerHeld = new Map();
const liveSong = { notes: [] };
let liveSnapshot = [], liveSnapshotDirty = false;
const live = new LiveMidi(audio, { onStart: beginLive, getTime: () => performance.now()/1000-liveStarted, onChange: () => { liveSnapshotDirty = true; requestFrame(); }, onError: () => toast('Your browser could not start audio.',true) }, liveNotes);
let recording = null, preparingRecording = false, toastTimer, dragDepth = 0, settingsTimer;
let renderedVideo = null;
let activeWorkspace = 'visualizer';

$('#app').innerHTML = studioUI();
const settingInputs = new Map(Array.from(document.querySelectorAll('[data-setting]'), input => [input.dataset.setting, input]));
const presetButtons = document.querySelectorAll('[data-preset]');
const featuredPresets = document.querySelector('.presets .preset-grid');
const canvas = $('#visualizer'), renderer = new PianoRenderer(canvas);
const frameLoop = new FrameLoop(frame), transportCadence = new FrameCadence(30);
let previewCadence = new FrameCadence(previewProfile(settings.previewQuality).fps);
let previewQuality = settings.previewQuality, previewDirty = true, previewVisible = true;
const transport = { play: $('#play'), time: $('#current-time'), seek: $('#seek'), playhead: $('#playhead'), played: $('#played'), progress: $('#recording-progress') };
let transportPlaying, transportTime = -1, transportPosition = -1, timelineWidth = 0;
let timelineDirty = true, timelineHeight = 0, overview;
const timeline = $('#timeline');
const midiEditor = new MidiEditor($('#workspace-panel-midi'), {
  onChange(nextSong) {
    if (recording || preparingRecording) return;
    playing = false; audio.stop(); stopLive(); song = nextSong;
    time = Math.min(time, song.duration); renderer.clearParticles();
    updateSongUI(); syncVideo(true);
  },
  onSeek: seek,
  onDownload(editedSong) {
    try {
      download(new Blob([encodeMidi(editedSong)], { type: 'audio/midi' }), `${safeName(editedSong.name)}-edited.mid`);
      midiEditor.markSaved();
      updateBadge();
      toast('Downloaded the edited MIDI.');
    } catch (error) { toast(`Could not save MIDI: ${error.message}`, true); }
  },
  onError: message => toast(message, true),
});
midiEditor.setSong(song, { resetHistory: true });
midiEditor.setTime(time);
midiEditor.setActive(false);
function requestFrame() { previewDirty = true; if (!document.hidden) frameLoop.invalidate(); }
function resizePreview() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const size = previewSize(rect.width, rect.height, devicePixelRatio || 1, settings.previewQuality);
  renderer.resize(size.width, size.height);
  requestFrame();
}
function currentLiveNotes() {
  if (liveSnapshotDirty) { liveSnapshot = [...liveNotes.values()]; liveSnapshotDirty = false; }
  return liveSnapshot;
}
function toast(message, error = false) {
  clearTimeout(toastTimer); const node = $('#toast'); node.textContent = message;
  node.className = `toast visible${error ? ' error' : ''}`;
  node.showPopover?.();
  toastTimer = setTimeout(() => { node.hidePopover?.(); node.classList.remove('visible'); }, 3500);
}
function saveSettings() {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(persistSettings, 150);
}
function persistSettings() {
  settingsTimer = null;
  try { localStorage.setItem(storageKey, JSON.stringify(settings)); }
  catch { $('#saved-status').textContent = 'Use Save look to keep your settings'; }
}
function fillRange(input) { const pct = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100; input.style.setProperty('--fill', `${pct}%`); }
function updatePresets() {
  const active = PRESETS.find(p => p.id === settings.preset);
  // Keep the currently selected preset available in the four shortcuts.
  const last = featuredPresets.lastElementChild;
  const shortcut = active && PRESETS.indexOf(active) >= 4 ? active : PRESETS[3];
  if (last.dataset.preset !== shortcut.id) {
    last.dataset.preset = shortcut.id;
    last.title = shortcut.subtitle;
    last.setAttribute('aria-label', `${shortcut.name} preset`);
    last.querySelector('.preset-name').textContent = shortcut.name;
  }
  for (const button of presetButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.preset === settings.preset));
    if (button.parentElement === featuredPresets) drawPresetArt(button);
  }
}
function updateSettingsUI(key) {
  const changed = name => !key || key === name;
  for (const [name,input] of settingInputs) {
    if (!changed(name)) continue;
    const value = settings[name];
    if (input.type === 'checkbox') input.checked = value;
    else if (input.value !== String(value)) input.value = value;
    if (input.type === 'range') {
      fillRange(input);
      const label = `${value}${input.dataset.unit}`;
      $(`#value-${name}`).textContent = label;
      input.setAttribute('aria-valuetext', label);
    }
  }
  if (changed('particles')) $('#particle-controls').disabled = !settings.particles;
  if (changed('keyboard')) $('#setting-keyboardHeight').disabled = !settings.keyboard;
  if (changed('colorMode')) {
    const mode = settings.colorMode;
    settingInputs.get('colorA').disabled = mode === 'rainbow';
    settingInputs.get('colorB').disabled = mode === 'rainbow' || mode === 'single';
    $('#color-hint').textContent = {
      gradient: 'Colors blend from the low keys to the high keys.',
      track: 'Tracks alternate between Color A and Color B.',
      single: 'Color A applies to all notes.',
      rainbow: 'Pitch determines the note color.',
    }[mode];
  }
  if (!key) updatePresets();
  if (changed('minNote') || changed('maxNote')) {
    $('#key-count').textContent = `${settings.maxNote - settings.minNote + 1} keys`;
    const fitted = settings.minNote !== 21 || settings.maxNote !== 108;
    $('#fit-keys').title = fitted ? 'Restore 88 keys' : 'Fit keyboard to this performance';
    $('#fit-keys').setAttribute('aria-label', fitted ? 'Restore full keyboard' : 'Fit keyboard to performance');
  }
  if (previewQuality !== settings.previewQuality) {
    previewQuality = settings.previewQuality;
    previewCadence = new FrameCadence(previewProfile(previewQuality).fps);
    resizePreview();
  }
  if (!key || ['colorA','colorB','colorMode','extendPedalNotes'].includes(key)) timelineDirty = true;
  requestFrame();
}
function drawTimeline() {
  timelineDirty = true;
  requestFrame();
}
function paintTimeline() {
  timelineDirty = false;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(timelineWidth * dpr));
  const height = Math.max(1, Math.round(timelineHeight * dpr));
  if (timeline.width !== width) timeline.width = width;
  if (timeline.height !== height) timeline.height = height;
  if (!overview || overview.song !== song || overview.width !== width || overview.extend !== settings.extendPedalNotes) {
    overview = buildTimeline(song, width, settings.extendPedalNotes);
  }
  paintOverview(timeline.getContext('2d'), overview, height, renderer, settings);
}
function updateBadge() {
  const badge = $('#song-badge');
  badge.textContent = midiEditor.hasChanges ? 'Edited' : demo && song === midiEditor.initialSong ? 'Demo' : 'MIDI';
}
function updateSongUI() {
  const trackCount = song.tracks.length;
  const tracks = `${trackCount} track${trackCount === 1 ? '' : 's'}`;
  const notes = `${song.notes.length.toLocaleString()} note${song.notes.length === 1 ? '' : 's'}`;
  const tempo = `${Math.round(song.bpm)} BPM`;
  $('#song-name').textContent = song.name;
  $('#song-card-name').textContent = song.name;
  $('#song-card-meta').textContent = `${tempo} · ${tracks} · ${notes} · ${formatTime(song.duration)}`;
  updateBadge();
  $('#track-count').textContent = tracks;
  $('#note-count').textContent = notes;
  $('#bpm-info').textContent = tempo;
  if (Number(transport.seek.max) !== song.duration) {
    $('#total-time').textContent = formatTime(song.duration);
    transport.seek.max = song.duration;
    transport.seek.step = song.duration < 6 ? '0.001' : '0.01';
    transportTime = -1;
    $('#timeline-ruler').innerHTML = Array.from({length:7}, (_,i) => `<span>${formatTime(song.duration*i/6)}</span>`).join('');
  }
  transportPosition = -1;
  updateTransport(); drawTimeline();
}
function updateTransport(invalidate = true) {
  if (transportPlaying !== playing) {
    transportPlaying = playing;
    transport.play.innerHTML = icon(playing ? 'pause' : 'play');
    transport.play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    transport.play.title = `${playing ? 'Pause' : 'Play'} (Space)`;
  }
  const timeTick = song.duration < 6 ? time : Math.floor(time);
  if (transportTime !== timeTick) {
    const current = formatTime(time), total = formatTime(song.duration);
    transportTime = timeTick;
    transport.time.textContent = current;
    transport.seek.setAttribute('aria-valuetext', `${current} of ${total}`);
    if (recording) transport.progress.textContent = `Recording · ${current} / ${total}`;
  }
  if (transportPosition !== time) {
    transportPosition = time; transport.seek.value = time;
    const fraction = time / song.duration;
    transport.playhead.style.transform = `translateX(${fraction * timelineWidth}px)`;
    transport.played.style.transform = `scaleX(${fraction})`;
    midiEditor.setTime(time);
  }
  if (invalidate) requestFrame();
}
function stopLive() { live.reset(); computerHeld.clear(); liveMode = false; $('#live-indicator').hidden = true; }
async function setPlaying(value) {
  if (recording || preparingRecording) return;
  if (value) { try { await audio.unlock(); } catch { toast('Your browser could not start audio.',true); return; } stopLive(); if (time >= song.duration) time = 0; }
  playing = value; if (!value) audio.stop(); frameLoop.resetTime(); updateTransport();
}
function seek(value) {
  if (recording || preparingRecording) return; if (liveMode) stopLive(); time = Math.max(0,Math.min(song.duration,Number(value))); audio.stop(); renderer.clearParticles(); updateTransport(); syncVideo(true);
}
function loadSong(nextSong, isDemo = false, confirmed = false) {
  if (!confirmed && midiEditor.hasChanges) {
    pendingSong = { nextSong, isDemo };
    openDialog('replace-dialog');
    return;
  }
  if (recording || preparingRecording) return toast('Finish the recording before changing the performance.',true);
  playing = false; audio.stop(); stopLive(); song = nextSong; time = 0;
  midiEditor.setSong(song, { resetHistory: true });
  demo = isDemo;
  renderer.clearParticles(); updateSongUI(); syncVideo(true);
  toast(`Loaded ${nextSong.name} · ${nextSong.notes.length.toLocaleString()} notes`);
}
async function importMidi(file) {
  if (!file) return;
  if (recording || preparingRecording) return toast('Finish the recording before importing a performance.',true);
  if (file.size > 20*1024*1024) return toast('Please choose a MIDI file smaller than 20 MB.',true);
  try { const next = parseMidi(await file.arrayBuffer(), file.name.replace(/\.midi?$/i,'')); if (!next.notes.length) throw new Error('This MIDI file has no playable notes.'); loadSong(next); }
  catch (error) { toast(`Could not open MIDI: ${error.message}`,true); }
}
function download(blob,name) { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(()=>URL.revokeObjectURL(url),30000); }
function safeName(name) { return name.replace(/[^a-z\d_-]+/gi,'-').replace(/^-|-$/g,'').slice(0,70) || 'prism'; }
function saveLook() { download(new Blob([JSON.stringify({app:'PRISM',version:1,settings},null,2)],{type:'application/json'}), `prism-${safeName(settings.preset)}.json`); toast('Look downloaded. Use Load look to open it again.'); }
async function loadLook(file) {
  if (!file) return;
  try { if (file.size>100000) throw new Error('File too large'); const data = JSON.parse(await file.text()); if (data.app !== 'PRISM' || !data.settings || data.version !== 1) throw new Error('Choose a PRISM look file'); settings = sanitizeSettings(data.settings); updateSettingsUI(); saveSettings(); drawTimeline(); toast('Your saved look is ready.'); }
  catch (error) { toast(`Could not load this look: ${error.message}`,true); }
}
function openDialog(id) { const dialog = $(`#${id}`); if (!dialog.open) dialog.showModal(); }
function syncVideo(force = false) {
  // Browser-recorded WebM files can report Infinity until the last frame
  // has been decoded. Only NaN means timing information isn't ready yet.
  if (!(background instanceof HTMLVideoElement) || Number.isNaN(background.duration)) return;
  if (!previewVisible && !recording) { if (!background.paused) background.pause(); return; }
  const desired = Math.max(0, Math.min(background.duration - .01, time - backgroundOffset));
  if (background.playbackRate !== speed) background.playbackRate = speed;
  const drift = Math.abs(background.currentTime - desired);
  if (force ? drift > .01 : !background.seeking && drift > .3) background.currentTime = desired;
  if (playing && time >= backgroundOffset && desired < background.duration - .03) {
    if (background.paused && !background.ended) background.play().catch(() => {});
  } else if (!background.paused) background.pause();
}
function replaceBackground(media = null, url = null, name = '') {
  backgroundRevision++;
  if (background instanceof HTMLVideoElement) {
    background.pause();
    background.removeEventListener('seeked', requestFrame);
  }
  if (backgroundUrl) URL.revokeObjectURL(backgroundUrl);
  background = media;
  backgroundUrl = url;
  backgroundOffset = 0;
  $('#video-offset').value = '0';
  const isVideo = media instanceof HTMLVideoElement;
  if (isVideo) media.addEventListener('seeked', requestFrame);
  $('#offset-row').hidden = !isVideo;
  $('#media-controls').disabled = !media;
  for (const label of document.querySelectorAll('[data-media-name]')) {
    label.textContent = name;
    label.hidden = !media;
  }
  for (const label of document.querySelectorAll('[data-browse-media] span')) {
    label.textContent = media ? 'Replace background' : 'Add image or video';
  }
  for (const button of document.querySelectorAll('[data-remove-media]')) button.hidden = !media;
  syncVideo(true);
  requestFrame();
}
async function setBackground(file) {
  if (!file) return;
  if (recording || preparingRecording) return toast('Finish the recording before changing footage.',true);
  const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file.name);
  const isImage = file.type.startsWith('image/');
  if (!isVideo && !isImage) return toast('Choose an image or a video file.',true);
  const revision = ++backgroundRevision;
  const url = URL.createObjectURL(file);
  const media = isVideo ? document.createElement('video') : new Image();
  if (isVideo) { media.muted = true; media.playsInline = true; media.preload = 'auto'; }
  try {
    await new Promise((resolve, reject) => {
      media.addEventListener(isVideo ? 'loadeddata' : 'load', resolve, { once: true });
      media.addEventListener('error', () => reject(new Error('This media format is not supported by your browser.')), { once: true });
      media.src = url;
    });
    // A large video may finish decoding after a newer choice or removal.
    if (revision !== backgroundRevision) return URL.revokeObjectURL(url);
    if (recording || preparingRecording) throw new Error('Finish the recording before changing footage.');
    replaceBackground(media, url, file.name);
    toast(isVideo ? 'Video added. Adjust its start time in Scene.' : 'Background image added.');
  } catch (error) {
    URL.revokeObjectURL(url);
    if (revision === backgroundRevision) toast(error.message, true);
  }
}
function screenshot() {
  const output = document.createElement('canvas'), painter = new PianoRenderer(output); painter.resize(1920,1080);
  painter.render({song:liveMode?liveSong:song,time:liveMode?performance.now()/1000-liveStarted:time,dt:0,settings,liveNotes:currentLiveNotes(),background,playing});
  output.toBlob(blob=>{ if(blob) { download(blob,`${safeName(song.name)}-prism.png`); toast('Saved a Full HD snapshot.'); } else toast('Screenshot could not be saved.',true); },'image/png');
}
async function startRecording() {
  if (recording || preparingRecording) return;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return toast('Video recording is not supported in this browser. Try Chrome or Edge.',true);
  if (liveMode) return toast('Press Play to return to your MIDI performance before exporting.',true);
  const mimeType = ['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm','video/mp4'].find(type=>MediaRecorder.isTypeSupported(type));
  if (!mimeType) return toast('No supported video recording format was found.',true);
  selectWorkspace('visualizer');
  preparingRecording = true; setRecordingControls(true); $('#export-start').disabled = true; $('#export-start').textContent = 'Preparing…';
  let stream;
  try {
    await audio.unlock(); audio.stop(); playing = false; time = 0; speed = 1; $('#speed').value = '1';
    // Let the synth's release and delay tails settle before capturing a new take.
    await new Promise(resolve => setTimeout(resolve, 500));
    if (background instanceof HTMLVideoElement && !Number.isNaN(background.duration)) {
      background.pause();
      const target = Math.max(0, Math.min(background.duration - .01, -backgroundOffset));
      if (Math.abs(background.currentTime - target) > .01) {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => { background.removeEventListener('seeked', done); reject(new Error('Background video seek timed out. Try a different video.')); }, 8000);
          function done() { clearTimeout(timeout); resolve(); }
          background.addEventListener('seeked', done, { once: true }); background.currentTime = target;
        });
      }
    }
    const output = document.createElement('canvas'), painter = new PianoRenderer(output);
    const width = Number($('#export-resolution').value), fps = Number($('#export-fps').value); painter.resize(width,Math.round(width*9/16));
    painter.render({song,time,dt:0,settings,background,playing:false});
    stream = output.captureStream(0);
    let captureTrack = stream.getVideoTracks()[0];
    // Explicit capture keeps drawing and encoding on the same frame clock.
    // Older browsers retain their native automatic capture cadence.
    if (typeof captureTrack.requestFrame !== 'function') {
      for (const track of stream.getTracks()) track.stop();
      stream = output.captureStream(fps); captureTrack = null;
    }
    const audioStream = audio.getStream(); for (const track of audioStream.getAudioTracks()) stream.addTrack(track.clone());
    const recorder = new MediaRecorder(stream,{mimeType,videoBitsPerSecond:width>=1920?12000000:7000000});
    const chunks=[]; recording = {recorder,stream,painter,output,chunks,mimeType,error:false,cadence:new FrameCadence(fps),captureTrack,frameVersion:0,previewVersion:-1};
    recorder.ondataavailable = event => { if(event.data.size) chunks.push(event.data); };
    recorder.onerror = event => { if(recording) recording.error=true; toast(`Recording failed: ${event.error?.message || 'browser encoder error'}`,true); finishRecording(); };
    recorder.onstop = () => {
      const failed=recording?.error; for(const track of stream.getTracks()) track.stop();
      if(chunks.length && !failed) {
        if(renderedVideo) URL.revokeObjectURL(renderedVideo.url);
        const blob = new Blob(chunks,{type:mimeType});
        renderedVideo = { blob, url: URL.createObjectURL(blob), filename: `${safeName(song.name)}-prism.${mimeType.includes('mp4')?'mp4':'webm'}` };
        $('#result-video').src = renderedVideo.url;
        const sound = volume ? 'piano audio included' : 'piano muted';
        $('#result-details').textContent = `${width} × ${Math.round(width*9/16)} · ${fps} fps · ${(blob.size/1024/1024).toFixed(1)} MB · ${sound}`;
        openDialog('result-dialog');
      }
      recording=null; playing=false; audio.stop(); $('#recording-banner').classList.remove('visible'); $('#rec-indicator').style.display='none'; setRecordingControls(false); updateTransport();
      if(!failed && !chunks.length) toast('The recording was empty. Please try again.',true);
    };
    if (document.hidden) throw new Error('Keep this tab visible to start a recording.');
    if (!$('#export-dialog').open) throw new Error('Recording cancelled.');
    recorder.start(1000); preparingRecording = false; playing = true; frameLoop.resetTime(); transportTime = -1; syncVideo(true);
    $('#export-dialog').close(); $('#recording-banner').classList.add('visible'); $('#rec-indicator').style.display='block'; setRecordingControls(true); updateTransport(); toast('Recording started. Keep this tab visible.');
  } catch(error) { if(stream) for(const track of stream.getTracks()) track.stop(); recording=null; setRecordingControls(false); updateTransport(); toast(`Could not start recording: ${error.message}`,true); }
  finally { preparingRecording = false; $('#export-start').disabled = false; $('#export-start').innerHTML = `${icon('video')} Record video`; }
}
function setRecordingControls(disabled) {
  for (const id of [
    'play', 'restart', 'seek', 'speed', 'loop', 'rewind', 'forward', 'mute', 'volume',
    'import-top', 'import-side', 'demo-button', 'export-open', 'connect-midi', 'workspace-midi',
    'video-offset',
  ]) $(`#${id}`).disabled = disabled;
  for (const button of document.querySelectorAll('[data-browse-media], [data-remove-media]')) button.disabled = disabled;
  midiEditor.setDisabled(disabled);
}
function finishRecording() { if(recording && recording.recorder.state !== 'inactive') { playing=false; audio.stop(); recording.recorder.stop(); } }

function beginLive() {
  if(recording || preparingRecording) return false;
  if(!liveMode) { playing=false; audio.stop(); liveMode=true; liveStarted=performance.now()/1000; $('#live-indicator').hidden=false; updateTransport(); }
  return true;
}
async function liveOn(midi,velocity=0.75,channel=0) {
  return live.noteOn(midi,velocity,channel);
}
function liveOff(midi,channel=0) { live.noteOff(midi,channel); }
function disconnectMidi() { if(midiInput) midiInput.onmidimessage=null; midiInput=null; stopLive(); audio.stop(); $('#midi-dot').classList.remove('connected'); $('#midi-label').textContent='MIDI input'; $('#midi-devices').value=''; }
function selectMidi(id) {
  disconnectMidi(); if(!id) return;
  midiInput=midiAccess?.inputs.get(id); if(!midiInput) return;
  midiInput.onmidimessage = ({data}) => { const type=data[0]&0xf0, channel=data[0]&0x0f; if(type===0x90&&data[2]>0) void liveOn(data[1],data[2]/127,channel); else if(type===0x80||(type===0x90&&data[2]===0)) liveOff(data[1],channel); else if(type===0xb0) live.controlChange(data[1],data[2],channel); };
  $('#midi-devices').value=id; $('#midi-dot').classList.add('connected'); $('#midi-label').textContent='Connected'; toast(`Connected to ${midiInput.name || 'MIDI keyboard'}`);
}
function refreshMidiDevices() {
  const id=midiInput?.id, select=$('#midi-devices'); select.replaceChildren(new Option('Choose a keyboard…',''));
  for(const input of midiAccess.inputs.values()) if(input.state==='connected') select.add(new Option(input.name||'MIDI input',input.id));
  if(id && midiAccess.inputs.get(id)?.state==='connected') select.value=id; else if(id) disconnectMidi();
  $('#midi-message').textContent=select.options.length>1?'Choose your keyboard below. Play any note to start the live visualization.':'No MIDI input found. Connect a USB keyboard; it will appear here automatically. You can also use your computer keys.';
}
async function connectMidi() {
  openDialog('midi-dialog');
  if(!navigator.requestMIDIAccess) { $('#midi-message').textContent='Web MIDI is unavailable here. Use Chrome or Edge on localhost or HTTPS, or play using your computer keyboard.'; return; }
  try { midiAccess ||= await navigator.requestMIDIAccess({sysex:false}); refreshMidiDevices(); midiAccess.onstatechange=refreshMidiDevices; if(!midiInput&&midiAccess.inputs.size===1) selectMidi([...midiAccess.inputs.keys()][0]); }
  catch(error) { $('#midi-message').textContent=`MIDI access was not granted. Check browser permissions and try again. ${error.message || ''}`; }
}

for (const [key, input] of settingInputs) {
  // Allow a temporarily empty or partial number while typing a key range.
  input.addEventListener(input.type === 'number' ? 'change' : 'input', () => {
    if (input.type === 'number') {
      const low = $('#setting-minNote').valueAsNumber;
      const high = $('#setting-maxNote').valueAsNumber;
      if (!input.validity.valid || !Number.isFinite(input.valueAsNumber) || low >= high) {
        input.value = settings[key];
        toast('Use MIDI notes from 0 to 127, with the lowest note first.', true);
        return;
      }
    }
    const value = input.type === 'checkbox' ? input.checked :
      ['range','number'].includes(input.type) ? input.valueAsNumber : input.value;
    const previous = settings.preset;
    const active = PRESETS.find(preset => preset.id === previous);
    const preset = active && Object.hasOwn(active.settings, key) ? 'custom' : previous;
    settings = sanitizeSettings({ ...settings, [key]: value, preset });
    if (previous !== preset) updatePresets();
    updateSettingsUI(key);
    saveSettings();
  });
}
$('#show-presets').onclick = () => {
  for (const button of document.querySelectorAll('#presets-dialog [data-preset]')) drawPresetArt(button);
  openDialog('presets-dialog');
};
for (const button of presetButtons) button.addEventListener('click', () => {
  const preset = PRESETS.find(p => p.id === button.dataset.preset);
  settings = sanitizeSettings({ ...settings, ...preset.settings, preset: preset.id });
  updateSettingsUI(); saveSettings();
  $('#presets-dialog').close();
});
function selectWorkspace(name) {
  if (recording || preparingRecording) return;
  activeWorkspace = name;
  const editing = name === 'midi';
  activateTab($(`#workspace-${name}`));
  $('.workspace').classList.toggle('midi-editing', editing);
  if (editing && liveMode) { stopLive(); audio.stop(); }
  midiEditor.setActive(editing);
  previewVisible = !editing;
  if (!editing) resizePreview();
  syncVideo(true);
  requestFrame();
}
function activateTab(button) {
  for (const tab of button.parentElement.querySelectorAll('[role="tab"]')) {
    const active = tab === button;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
  }
}

function selectSettingsTab(button) {
  const scroller = $('.inspector-scroll');
  const presets = $('.presets');
  // Once the tabs stick, reveal the start of the next panel. On phones
  // the document scrolls, while the desktop inspector scrolls on its own.
  const offset = presets.getBoundingClientRect().bottom - button.parentElement.getBoundingClientRect().top;
  if (offset < 0) {
    if (scroller.scrollTop) scroller.scrollTop = presets.offsetHeight;
    else window.scrollBy(0, offset);
  }
  activateTab(button);
}

function wireTabs(selector, select) {
  const tabs = [...document.querySelectorAll(selector)];
  tabs.forEach((button, index) => {
    button.addEventListener('click', () => select(button));
    button.addEventListener('keydown', event => {
      if (!['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
        (index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
      if (tabs[next].disabled) return;
      select(tabs[next]);
      tabs[next].focus();
    });
  });
}
wireTabs('[data-workspace]', button => selectWorkspace(button.dataset.workspace));
wireTabs('[data-tab]', selectSettingsTab);
activateTab($('#tab-effects'));
$('#song-info').onclick = () => openDialog('song-dialog');
for (const id of ['import-top','import-side']) $(`#${id}`).onclick = () => {
  $('#song-dialog').close();
  $('#midi-file').click();
};
$('#midi-file').onchange=event=>{void importMidi(event.target.files[0]);event.target.value='';};
$('#background-file').onchange=event=>{void setBackground(event.target.files[0]);event.target.value='';};
$('#look-file').onchange=event=>{void loadLook(event.target.files[0]);event.target.value='';};
for (const button of document.querySelectorAll('[data-browse-media]')) {
  button.onclick = () => $('#background-file').click();
}
for (const button of document.querySelectorAll('[data-remove-media]')) {
  button.onclick = () => {
    replaceBackground();
    button.parentElement.querySelector('[data-browse-media]').focus();
  };
}
$('#load-look').onclick=()=>$('#look-file').click(); $('#save-look').onclick=saveLook;
$('#demo-button').onclick = () => { $('#song-dialog').close(); loadSong(createDemoSong(), true); };
$('#replace-song').onclick = () => {
  if (pendingSong) loadSong(pendingSong.nextSong, pendingSong.isDemo, true);
  $('#replace-dialog').close();
};
$('#replace-dialog').onclose = () => { pendingSong = null; };
$('#rewind').onclick = () => seek(time - 5);
$('#forward').onclick = () => seek(time + 5);
const seekHint = $('#seek-hint');
transport.seek.addEventListener('pointermove', event => {
  if (!timelineWidth || event.pointerType === 'touch') return;
  const x = Math.max(0, Math.min(timelineWidth, event.offsetX));
  seekHint.textContent = formatTime(x / timelineWidth * song.duration);
  seekHint.style.left = `${Math.max(24, Math.min(timelineWidth - 24, x))}px`;
});
transport.seek.addEventListener('pointerleave', () => { seekHint.textContent = ''; });
$('#play').onclick=()=>void setPlaying(!playing); $('#restart').onclick=()=>seek(0); $('#seek').oninput=event=>seek(event.target.value);
$('#loop').onclick=()=>{ if(recording||preparingRecording)return; loop=!loop;$('#loop').classList.toggle('active',loop);$('#loop').setAttribute('aria-pressed',String(loop));};
$('#speed').onchange=event=>{speed=Number(event.target.value);audio.stop();};
function setVolume(value) {
  const slider = $('#volume');
  const mute = $('#mute');
  const changed = Boolean(volume) !== Boolean(value);
  if (value) lastVolume = value;
  volume = value / 100;
  audio.setVolume(volume);
  slider.value = value;
  fillRange(slider);
  slider.setAttribute('aria-valuetext', `${value}%`);
  if (changed) {
    mute.innerHTML = icon(volume ? 'volume' : 'mute');
    const label = volume ? 'Mute' : 'Unmute';
    mute.setAttribute('aria-label', label);
    mute.title = `${label} (M)`;
  }
}
$('#volume').oninput = event => setVolume(event.target.valueAsNumber);
$('#mute').onclick = () => setVolume(volume ? 0 : lastVolume);
function setKeyRange(low, high) {
  settings.minNote = low;
  settings.maxNote = high;
  updateSettingsUI('minNote');
  updateSettingsUI('maxNote');
  saveSettings();
}
$('#fit-keys').onclick = () => {
  if (settings.minNote !== 21 || settings.maxNote !== 108) return setKeyRange(21, 108);
  const [min, max] = pitchBounds(song.notes);
  setKeyRange(Math.max(0, min - 3), Math.min(127, max + 3));
};
$('#reset-range').onclick = () => setKeyRange(21, 108);
$('#fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await $('#stage').requestFullscreen();}catch{toast('Fullscreen is unavailable in this browser.',true);}};
$('#screenshot').onclick=screenshot; $('#export-png').onclick=screenshot;
$('#export-open').onclick = () => {
  $('#export-details').textContent = liveMode ? 'Press Play to return to your MIDI performance before recording.' :
    `${formatTime(song.duration)} · ${volume ? 'Piano volume ' + Math.round(volume * 100) + '%' : 'Muted. Unmute before recording to include piano audio.'}`;
  $('#export-start').disabled = liveMode;
  openDialog('export-dialog');
};
$('#export-start').onclick = () => void startRecording();
$('#recording-stop').onclick = finishRecording;
$('#save-video').onclick=()=>{if(renderedVideo)download(renderedVideo.blob,renderedVideo.filename);};
$('#result-dialog').addEventListener('close',()=>$('#result-video').pause());
$('#help-nav').onclick = () => openDialog('help-dialog');
document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=> $(`#${button.dataset.close}`).close());
$('#download-demo').onclick=()=>download(new Blob([encodeMidi(createDemoSong())],{type:'audio/midi'}),'prism-first-light.mid');
$('#reset-settings').onclick=()=>{settings={...DEFAULT_SETTINGS};updateSettingsUI();saveSettings();drawTimeline();toast('The original Aurora look is restored.');};
$('#video-offset').onchange=event=>{backgroundOffset=Math.max(-600,Math.min(600,Number(event.target.value)||0));event.target.value=backgroundOffset;syncVideo(true);};
$('#connect-midi').onclick = () => void connectMidi();
$('#disconnect-midi').onclick=()=>{disconnectMidi();toast('MIDI keyboard disconnected.');}; $('#midi-devices').onchange=event=>selectMidi(event.target.value);

const computerKeys={KeyA:60,KeyW:61,KeyS:62,KeyE:63,KeyD:64,KeyF:65,KeyT:66,KeyG:67,KeyY:68,KeyH:69,KeyU:70,KeyJ:71,KeyK:72};
document.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||event.repeat||event.target.matches('input,select,textarea,[contenteditable]')||$('dialog[open]'))return;
  if (event.code === 'Space' && event.target.closest('button')) return;
  if(event.code==='Space'){event.preventDefault();void setPlaying(!playing);} else if(event.code==='ArrowLeft'){event.preventDefault();seek(time-5);} else if(event.code==='ArrowRight'){event.preventDefault();seek(time+5);} else if(event.code==='KeyL')$('#loop').click(); else if(event.code==='KeyM')$('#mute').click();
  else if(activeWorkspace !== 'midi' && computerKeys[event.code]!==undefined){event.preventDefault();computerHeld.set(event.code,computerKeys[event.code]);void liveOn(computerKeys[event.code]);}
});
document.addEventListener('keyup',event=>{if(computerHeld.has(event.code)){liveOff(computerHeld.get(event.code));computerHeld.delete(event.code);}});
window.addEventListener('blur',()=>{for(const midi of computerHeld.values())liveOff(midi);computerHeld.clear();});
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(recording){finishRecording();toast('Recording ended early because the tab was hidden.');}else if(playing){playing=false;audio.stop();updateTransport();}stopLive();syncVideo();frameLoop.stop();}else requestFrame();});
window.addEventListener('pagehide',()=>{if(settingsTimer !== null && settingsTimer !== undefined){clearTimeout(settingsTimer);persistSettings();}});
window.addEventListener('dragenter',event=>{if(event.dataTransfer?.types.includes('Files')){event.preventDefault();dragDepth++;$('#drop-overlay').classList.add('visible');}});
window.addEventListener('dragover',event=>{if(event.dataTransfer?.types.includes('Files'))event.preventDefault();});
window.addEventListener('dragleave',event=>{event.preventDefault();if(--dragDepth<=0){dragDepth=0;$('#drop-overlay').classList.remove('visible');}});
window.addEventListener('drop',event=>{event.preventDefault();dragDepth=0;$('#drop-overlay').classList.remove('visible');const file=event.dataTransfer?.files[0];if(file)void importMidi(file);});

const resizeObserver = new ResizeObserver(entries => {
  for (const { target, contentRect } of entries) {
    if (target === canvas) resizePreview();
    else {
      timelineWidth = contentRect.width;
      timelineHeight = contentRect.height;
      transportPosition = -1;
      updateTransport(false);
      drawTimeline();
    }
  }
});
resizeObserver.observe(canvas);
resizeObserver.observe(timeline);
if (typeof IntersectionObserver !== 'undefined') {
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    const visible = activeWorkspace === 'visualizer' && entry.isIntersecting;
    if (visible === previewVisible) return;
    previewVisible = visible;
    if (previewVisible) { syncVideo(true); requestFrame(); } else syncVideo();
  });
  visibilityObserver.observe(canvas);
}
function frame(now, dt) {
  if (document.hidden) return false;
  if(playing){time=Math.min(song.duration,time+dt*speed);if(time>=song.duration){if(recording)finishRecording();else if(loop){time=0;audio.stop();renderer.clearParticles();syncVideo(true);}else{playing=false;audio.stop();updateTransport();}}}
  audio.tick(song,time,playing,speed);syncVideo();
  if (timelineDirty) paintTimeline();
  const previewDue = previewVisible && (previewDirty || previewCadence.due(now));
  // Audio and transport keep their own clock even when the stage is offscreen
  // or a high-refresh display does not need another preview frame yet.
  if (!recording && !previewDue) {
    if(playing && transportCadence.due(now))updateTransport(false);
    return playing || (liveMode && liveNotes.size > 0 && previewVisible);
  }
  const renderTime=liveMode?now/1000-liveStarted:time;
  const data={song:liveMode?liveSong:song,time:renderTime,dt,settings,liveNotes:currentLiveNotes(),background,playing:playing||liveMode};
  if (recording) {
    if (recording.cadence.due(now) || !playing) {
      recording.painter.render(data);
      recording.captureTrack?.requestFrame();
      recording.frameVersion++;
    }
    // Preview and capture have independent cadences. Copy the latest output
    // when the preview is due, even if capture did not render on this tick.
    if (previewDue && (previewDirty || recording.previewVersion !== recording.frameVersion)) {
      renderer.ctx.drawImage(recording.output,0,0,canvas.width,canvas.height);
      recording.previewVersion = recording.frameVersion; previewDirty = false;
    }
  } else { renderer.render(data); previewDirty = false; }
  if(playing && transportCadence.due(now))updateTransport(false);
  return playing || (liveMode && liveNotes.size > 0 && previewVisible);
}
updateSettingsUI();updateSongUI();setVolume(lastVolume);requestFrame();
