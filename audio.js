/* ---------- pitch detection (YIN) ---------- */
let dBuf = new Float32Array(2048);
function yin(buf, sr, minF, maxF){
  const tauMin = Math.max(2, Math.floor(sr / maxF));
  const tauMax = Math.min(Math.ceil(sr / minF), (buf.length >> 1) + (buf.length >> 2));
  const W = buf.length - tauMax;
  if (W < tauMax * 0.6 || tauMax <= tauMin + 2) return null;
  if (dBuf.length < tauMax + 2) dBuf = new Float32Array(tauMax + 2);
  const d = dBuf;
  d[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= tauMax; tau++){
    let s = 0;
    for (let i = 0; i < W; i++){ const x = buf[i] - buf[i + tau]; s += x * x; }
    run += s;
    d[tau] = run > 0 ? s * tau / run : 1;
  }
  let best = -1;
  for (let tau = tauMin; tau <= tauMax; tau++){
    if (d[tau] < 0.15){
      while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++;
      best = tau; break;
    }
  }
  if (best < 0){
    let mv = 1;
    for (let tau = tauMin; tau <= tauMax; tau++) if (d[tau] < mv){ mv = d[tau]; best = tau; }
    if (mv > 0.35) return null;
  }
  let t = best;
  if (best > 1 && best < tauMax){
    const a = d[best - 1], b = d[best], c = d[best + 1];
    const den = a - 2 * b + c;
    if (den) t = best + 0.5 * (a - c) / den;
  }
  return { f: sr / t, p: 1 - d[best] };
}

/* ---------- audio ---------- */
let ctx = null, an = null, stream = null, buf = null, running = false, lastT = 0, playingUntil = 0, wake = null;
const hist = [];
let sm = null, lastHeard = 0, autoIdx = null, inTuneSince = 0;

function resetSignal(){ hist.length = 0; sm = null; tgtMidi = null; inTuneSince = 0; }

function ensureCtx(){
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state !== 'running') ctx.resume();
  return ctx;
}

async function start(){
  const err = $('err');
  err.hidden = true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    err.textContent = location.protocol === 'https:' || location.hostname === 'localhost'
      ? 'This browser can’t use the microphone. Open the page in Safari.'
      : 'The microphone only works when this page is opened from an https:// address.';
    err.hidden = false; return;
  }
  try {
    ensureCtx();
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    await ctx.resume();
    const src = ctx.createMediaStreamSource(stream);
    an = ctx.createAnalyser();
    an.fftSize = 8192;
    an.smoothingTimeConstant = 0;
    src.connect(an);
    buf = new Float32Array(an.fftSize);
    running = true;
    $('start').hidden = true;
    try { if (navigator.wakeLock) wake = await navigator.wakeLock.request('screen'); } catch(e){}
    requestAnimationFrame(loop);
  } catch(e){
    err.textContent = (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError'))
      ? 'Microphone access was blocked. On iPhone go to Settings › Apps › Safari › Microphone (or tap “aA” in the address bar › Website Settings) and allow it, then try again.'
      : 'Couldn’t start the microphone: ' + (e && e.message ? e.message : e);
    err.hidden = false;
  }
}

function stop(){
  running = false;
  if (stream) for (const t of stream.getTracks()) t.stop();
  stream = null; an = null;
  if (wake){ try{ wake.release() }catch(e){} wake = null; }
  $('goTxt').textContent = 'Resume tuner';
  $('start').hidden = false;
  silence(true);
}

function median(a){ const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }

function loop(t){
  if (!running) return;
  requestAnimationFrame(loop);
  const low = tuning.chromatic ? 50 : tuning.min * 0.7;
  const big = low < 50;
  if (t - lastT < (big ? 90 : 45)) return;
  lastT = t;
  if (ctx.currentTime < playingUntil) return;
  an.getFloatTimeDomainData(buf);
  const n = big ? 8192 : 4096;
  const b = buf.subarray(buf.length - n);
  let rms = 0;
  for (let i = 0; i < n; i++) rms += b[i] * b[i];
  rms = Math.sqrt(rms / n);
  if (rms < 0.006){ silence(); return; }
  const high = tuning.chromatic ? 1400 : Math.min(1600, tuning.max * 1.6);
  const r = yin(b, ctx.sampleRate, low, high);
  if (!r || r.p < 0.75){ silence(); return; }
  heard(r.f);
}

function silence(force){
  if (!force && performance.now() - lastHeard < 900) return;
  if (sm == null && !force) return;
  resetSignal();
  $('needle').classList.remove('on');
  document.documentElement.style.setProperty('--c', 'var(--dim)');
  $('status').textContent = 'Pluck a string';
  $('cents').textContent = '0¢';
  $('hz').textContent = 'Pluck a string';
  renderIdleNote();
  paintStrings();
}

function heard(f){
  lastHeard = performance.now();
  if (hist.length && Math.abs(12 * Math.log2(f / median(hist))) > 0.8) { hist.length = 0; sm = null; }
  hist.push(f);
  if (hist.length > 5) hist.shift();
  const fm = median(hist);
  const m = 69 + 12 * Math.log2(fm / a4);

  let target, label;
  if (tuning.chromatic){
    target = Math.round(m);
  } else if (lock != null){
    target = tuning.strings[lock].midi;
  } else {
    let bi = 0, bd = Infinity;
    tuning.strings.forEach((s, i) => { const d = Math.abs(m - s.midi); if (d < bd){ bd = d; bi = i; } });
    if (autoIdx != null && autoIdx !== bi && Math.abs(m - tuning.strings[autoIdx].midi) < bd + 0.3) bi = autoIdx;
    autoIdx = bi;
    target = tuning.strings[bi].midi;
  }
  if (tgtMidi !== target){ tgtMidi = target; sm = null; inTuneSince = 0; }

  const cents = (m - target) * 100;
  sm = sm == null ? cents : sm + 0.35 * (cents - sm);

  // the note being heard, spelled like the tuning when it matches a string
  const heardMidi = Math.round(m);
  const match = tuning.strings.find(s => s.midi === heardMidi);
  const oct = Math.floor(heardMidi / 12) - 1;
  let letter, acc;
  if (match){ letter = match.letter; acc = match.acc; }
  else { const nm = SHARP[((heardMidi % 12) + 12) % 12]; letter = nm[0]; acc = nm.slice(1); }
  $('nn').textContent = letter; $('na').textContent = acc; $('no').textContent = oct;
  $('note').classList.remove('idle');

  const tgtName = tuning.chromatic ? '' : (() => { const s = tuning.strings.find(s => s.midi === target); return `${s.letter}${s.acc}${s.oct}`; })();
  $('hz').innerHTML = `<b>${fm.toFixed(1)} Hz</b>` + (tuning.chromatic ? '' : ` · target ${tgtName} (${freqOf(target).toFixed(1)} Hz)`);

  const c = sm, ac = Math.abs(c);
  const col = ac < 3 ? 'var(--ok)' : ac < 15 ? 'var(--warn)' : 'var(--off)';
  document.documentElement.style.setProperty('--c', col);
  const x = Math.max(-50, Math.min(50, c));
  const nd = $('needle');
  nd.style.left = (50 + x) + '%';
  nd.classList.add('on');
  $('bar').setAttribute('aria-valuenow', Math.round(x));
  $('cents').textContent = (c > 0 ? '+' : c < 0 ? '−' : '') + Math.abs(Math.round(c)) + '¢';

  let st;
  if (ac < 3) st = 'In tune ✓';
  else if (c < 0) st = ac > 50 ? 'Way flat — tune up ↑' : 'Flat — tune up ↑';
  else st = ac > 50 ? 'Way sharp — tune down ↓' : 'Sharp — tune down ↓';
  $('status').textContent = st;

  if (!tuning.chromatic && ac < 3){
    if (!inTuneSince) inTuneSince = performance.now();
    else if (performance.now() - inTuneSince > 500){
      tuning.strings.forEach((s, i) => { if (s.midi === target) done.add(i); });
    }
  } else inTuneSince = 0;
  paintStrings();
}

/* ---------- reference tone ---------- */
function playRef(){
  if (lock == null || tuning.chromatic) return;
  const c = ensureCtx();
  const f = freqOf(tuning.strings[lock].midi);
  const t0 = c.currentTime + 0.02;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 2.2);
  g.connect(c.destination);
  for (const [mul, amp] of [[1, 1], [2, 0.35], [3, 0.15]]){
    const o = c.createOscillator(), og = c.createGain();
    o.type = 'triangle'; o.frequency.value = f * mul; og.gain.value = amp;
    o.connect(og); og.connect(g); o.start(t0); o.stop(t0 + 2.3);
  }
  playingUntil = t0 + 2.5;
  silence(true);
}

/* ---------- events ---------- */
document.querySelector('.seg').addEventListener('click', e => {
  const b = e.target.closest('button[data-inst]');
  if (b && b.dataset.inst !== inst) setInst(b.dataset.inst);
});
$('tuning').addEventListener('change', e => setTuning(e.target.value));
$('strs').addEventListener('click', e => {
  const b = e.target.closest('.str');
  if (!b) return;
  const i = +b.dataset.i;
  lock = lock === i ? null : i;
  autoIdx = null; silence(true);
  updateHint();
  renderIdleNote();
});
$('play').addEventListener('click', playRef);
function setA4(v){
  a4 = Math.max(415, Math.min(466, v)); store.set('a4', a4);
  $('aVal').textContent = a4;
  const keep = lock;
  setTuning(tuning.name);
  if (keep != null){ lock = keep; updateHint(); renderIdleNote(); }
}
$('aDown').addEventListener('click', () => setA4(a4 - 1));
$('aUp').addEventListener('click', () => setA4(a4 + 1));
$('go').addEventListener('click', start);
document.addEventListener('visibilitychange', () => { if (document.hidden && running) stop(); });

$('aVal').textContent = a4;
setInst(inst);

/* ---------- ticks ---------- */
$('bar').insertAdjacentHTML('beforeend', Array.from({ length: 21 }, (_, k) => {
  const p = k * 5;
  return p === 50 ? '' : `<div class="tk${p % 25 === 0 ? ' big' : ''}" style="left:${p}%"></div>`;
}).join(''));

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
