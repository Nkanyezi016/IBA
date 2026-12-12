'use strict';
/* Voice input. Records on the phone, turns the sound into a small WAV file that every speech service can read, and puts the
 * words in the message box for checking. Nothing is sent before the owner agreed once, and nothing is sent by itself. */
const Voice = (() => {
  const MAX_SECONDS = 55, RATE = 16000, MIN_SECONDS = 0.6, SILENCE = 0.012;
  // phase: idle, starting, recording, working
  const v = { phase: 'idle', seconds: 0, saved: [] };
  let stream = null, recorder = null, recognizer = null, chunks = [], ticker = null, request = null, cancelled = false;
  let changed = () => {}, deliver = () => {};

  const browserSpeech = () => window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecord = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  const serverReady = () => !!(ui.ai && ui.ai.transcribe);
  const say = text => { ui.voiceNote = text; changed(); };
  function set(phase) { v.phase = phase; changed(); }
  function release() {
    clearInterval(ticker);
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = recorder = recognizer = null;
  }
  function tick() {
    v.seconds = 0;
    ticker = setInterval(() => {
      v.seconds++;
      const el = $('#voicetime');
      if (el) el.textContent = clock();
      if (v.seconds >= MAX_SECONDS) stop();
    }, 1000);
  }
  const clock = () => `0:${String(v.seconds).padStart(2, '0')} / 0:${MAX_SECONDS}`;

  async function start() {
    if (v.phase !== 'idle') return; // a second tap while the microphone opens must not start a second recording
    ui.voiceNote = ''; cancelled = false;
    if (Store.net.online && !serverReady()) return browserSpeech() ? listenInBrowser() : say(T('Voice input is not set up here. Type your message instead.'));
    if (!canRecord()) return say(T('This browser cannot record sound. Type your message instead, or use Chrome, Edge or a newer Safari.'));
    if (Store.net.online && readLocal('iba.voiceOk') !== 'yes') {
      if (!confirm(T('To write out your words, your recording is sent to an online speech service. IBA does not keep it. Is that okay?'))) return say(T('Nothing was recorded. You can type your message instead.'));
      saveLocal('iba.voiceOk', 'yes');
    }
    set('starting');
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
    catch (err) {
      release(); set('idle');
      return say(err.name === 'NotAllowedError' || err.name === 'SecurityError' ? T('The microphone is blocked. Allow it in your browser settings for this site, or type your message.')
        : err.name === 'NotFoundError' ? T('No microphone was found. Type your message instead.') : T('The microphone could not be opened. Another app may be using it.'));
    }
    if (cancelled) { release(); return set('idle'); }
    chunks = [];
    try { recorder = new MediaRecorder(stream); recorder.start(); }
    catch { release(); set('idle'); return say(T('This browser cannot record sound. Type your message instead, or use Chrome, Edge or a newer Safari.')); }
    recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onerror = () => { cancelled = true; release(); set('idle'); say(T('The recording stopped because of a problem. Try again.')); };
    recorder.onstop = () => { const type = recorder ? recorder.mimeType : 'audio/webm'; release(); finished(new Blob(chunks, { type })); };
    set('recording'); tick();
    return undefined;
  }
  function stop() {
    if (recognizer) recognizer.stop();
    else if (recorder && recorder.state !== 'inactive') recorder.stop();
  }
  function cancel() {
    cancelled = true;
    if (request) request.abort();
    if (recognizer) recognizer.abort();
    else if (recorder && recorder.state !== 'inactive') recorder.stop();
    else if (v.phase === 'working') set('idle');
  }

  /* ---------- sound -> WAV, 16 000 samples a second, one channel ---------- */
  async function toWav(blob) {
    const Ctx = window.AudioContext || window.webkitAudioContext, ctx = new Ctx();
    try {
      const sound = await ctx.decodeAudioData(await blob.arrayBuffer());
      const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(sound.duration * RATE)), RATE), src = off.createBufferSource();
      src.buffer = sound; src.connect(off.destination); src.start();
      const pcm = (await off.startRendering()).getChannelData(0), out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
      const text = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
      text(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); text(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
      out.setUint32(24, RATE, true); out.setUint32(28, RATE * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); text(36, 'data'); out.setUint32(40, pcm.length * 2, true);
      let loud = 0;
      for (let i = 0; i < pcm.length; i++) { const x = Math.max(-1, Math.min(1, pcm[i])); if (Math.abs(x) > loud) loud = Math.abs(x); out.setInt16(44 + i * 2, x * 32767, true); }
      return { blob: new Blob([out.buffer], { type: 'audio/wav' }), seconds: sound.duration, loud };
    } finally { ctx.close(); }
  }
  async function finished(raw) {
    if (cancelled) { chunks = []; return set('idle'); }
    set('working');
    let wav;
    try { wav = await toWav(raw); } catch { wav = { blob: raw, seconds: v.seconds, loud: 1 }; } // the server says whether it can read it
    chunks = [];
    if (cancelled) return set('idle');
    if (wav.seconds < MIN_SECONDS || wav.loud < SILENCE || !wav.blob.size) { set('idle'); return say(T('Nothing was heard. Hold the phone closer and try again, or type your message.')); }
    if (Store.net.online) return transcribe(wav.blob);
    set('idle');
    if (confirm(T('You are offline, so your words cannot be written out yet. Keep this recording on this device until you are online? You can delete it at any time.'))) {
      await Store.keepRecording({ blob: wav.blob, lang: ui.chatLang, seconds: Math.round(wav.seconds) });
      await loadSaved();
      return say(T('The recording is kept on this device only. Open this page again when you are online.'));
    }
    return say(T('The recording was deleted. You can type your message now and it will work offline.'));
  }
  const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
  async function transcribe(blob, spoken = ui.chatLang, savedId = null) {
    set('working'); ui.voiceNote = ''; cancelled = false;
    request = new AbortController();
    try {
      const r = await Store.call('POST', '/api/ai/transcribe', { audio: await base64(blob), mime: blob.type, lang: spoken }, { timeout: 90000, signal: request.signal });
      if (savedId) { await Store.dropRecording(savedId); await loadSaved(); }
      if (!r.text) say(T('Nothing was heard. Hold the phone closer and try again, or type your message.'));
      else deliver(r);
    } catch (err) {
      if (!err.cancelled) {
        say(`${errorText(err)} ${T('You can type your message instead.')}`);
        if (err.net && !savedId && confirm(T('Your words could not be written out. Keep this recording on this device and try again later?'))) { await Store.keepRecording({ blob, lang: spoken, seconds: v.seconds }); await loadSaved(); }
      }
    } finally { request = null; set('idle'); }
  }

  /* ---------- the browser's own speech recognition, when the server has no speech service ---------- */
  function listenInBrowser() {
    const rec = new (browserSpeech())();
    rec.lang = ui.chatLang === 'st' ? 'st-ZA' : 'en-ZA';
    rec.interimResults = false; rec.continuous = false;
    let heard = '', problem = '';
    rec.onresult = e => { heard = [...e.results].map(r => r[0].transcript).join(' ').trim(); };
    rec.onerror = e => {
      problem = e.error === 'language-not-supported' ? T('This browser does not understand spoken Sesotho. Type in Sesotho, or choose English for voice.')
        : e.error === 'not-allowed' || e.error === 'service-not-allowed' ? T('The microphone is blocked. Allow it in your browser settings for this site, or type your message.')
          : e.error === 'network' ? T('Browser voice input needs an internet connection. Type your message instead.')
            : e.error === 'aborted' ? '' : T('Nothing was heard. Hold the phone closer and try again, or type your message.');
    };
    rec.onend = () => {
      release(); set('idle');
      if (cancelled) return;
      if (heard) deliver({ text: heard, note: ui.chatLang === 'en' ? null : T('This browser may not understand Sesotho well. Check every word before you send it.') });
      else say(problem || T('Nothing was heard. Hold the phone closer and try again, or type your message.'));
    };
    recognizer = rec;
    try { rec.start(); set('recording'); tick(); } catch { release(); set('idle'); say(T('The microphone could not be opened. Another app may be using it.')); }
  }
  async function loadSaved() { v.saved = await Store.recordings(); changed(); }
  return {
    get phase() { return v.phase; }, get saved() { return v.saved; }, clock, start, stop, cancel, loadSaved, serverReady,
    browserSpeech: () => !!browserSpeech(),
    sendSaved: id => { const a = v.saved.find(x => x.id === id); return a && v.phase === 'idle' ? transcribe(a.blob, a.lang, id) : null; },
    dropSaved: async id => { await Store.dropRecording(id); await loadSaved(); },
    connect(onChange, onWords) { changed = onChange; deliver = onWords; }
  };
})();
