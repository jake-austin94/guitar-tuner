const SHARP = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const PC = {C:0,D:2,E:4,F:5,G:7,A:9,B:11};
const $ = id => document.getElementById(id);
const store = {
  get(k, d){ try{ const v = localStorage.getItem('tuner.'+k); return v == null ? d : JSON.parse(v) }catch(e){ return d } },
  set(k, v){ try{ localStorage.setItem('tuner.'+k, JSON.stringify(v)) }catch(e){} },
};

function parseNote(s){
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(s);
  const pc = (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  const oct = +m[3];
  const midi = PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (oct + 1) * 12;
  const acc = m[2] === '#' ? '♯' : m[2] === 'b' ? '♭' : '';
  return { midi, pc, letter: m[1], acc, oct };
}

let inst = store.get('inst', 'guitar');
if (!TUNINGS[inst]) inst = 'guitar';
const chosen = store.get('chosen', { guitar: 'Standard', uke: 'Standard (high G)' });
let a4 = store.get('a4', 440);
let lock = null;
let tuning = null;
const done = new Set();

function findTuning(name){
  for (const [, list] of TUNINGS[inst]) for (const [n, notes] of list) if (n === name) return { name: n, notes };
  const [n, notes] = TUNINGS[inst][0][1][0];
  return { name: n, notes };
}
const freqOf = midi => a4 * Math.pow(2, (midi - 69) / 12);

function setTuning(name){
  const t = findTuning(name);
  const strings = t.notes ? t.notes.split(' ').map(parseNote) : [];
  const mids = strings.map(s => s.midi);
  tuning = {
    name: t.name, strings, chromatic: !strings.length,
    min: strings.length ? freqOf(Math.min(...mids)) : 55,
    max: strings.length ? freqOf(Math.max(...mids)) : 1320,
  };
  chosen[inst] = t.name; store.set('chosen', chosen);
  lock = null; done.clear(); autoIdx = null; silence(true);
  $('tuning').value = t.name;
  renderStrings();
  renderIdleNote();
}

function fillSelect(){
  $('tuning').innerHTML = TUNINGS[inst].map(([g, list]) =>
    `<optgroup label="${g}">` + list.map(([n, notes]) =>
      `<option value="${n}">${n}${notes ? ' — ' + notes.split(' ').map(x => x.replace(/\d/, '').replace('#','♯').replace('b','♭')).join(' ') : ''}</option>`
    ).join('') + '</optgroup>').join('');
}

function setInst(i){
  inst = i; store.set('inst', i);
  for (const b of document.querySelectorAll('.seg button')) b.setAttribute('aria-selected', b.dataset.inst === i);
  fillSelect();
  setTuning(chosen[i]);
}

function renderStrings(){
  const el = $('strs');
  if (tuning.chromatic){
    el.style.gridTemplateColumns = '1fr';
    el.innerHTML = '<div class="chroma">Chromatic mode — play any note and the meter shows how close it is to the nearest semitone</div>';
    $('hint').textContent = 'Switch tuning above to tune string by string';
    $('play').disabled = true;
    return;
  }
  const n = tuning.strings.length;
  el.style.gridTemplateColumns = `repeat(${n},minmax(0,1fr))`;
  el.innerHTML = tuning.strings.map((s, i) =>
    `<button class="str" data-i="${i}" aria-label="String ${n - i}, ${s.letter}${s.acc}${s.oct}"><i>${n - i}</i><b>${s.letter}${s.acc}<small>${s.oct}</small></b></button>`
  ).join('');
  updateHint();
}

function updateHint(){
  if (tuning.chromatic) return;
  if (lock == null){
    $('hint').textContent = 'Auto — tap a string to lock onto it';
    $('play').disabled = true;
    $('play').textContent = 'Play reference';
  } else {
    const s = tuning.strings[lock];
    $('hint').textContent = `Locked to string ${tuning.strings.length - lock} (${s.letter}${s.acc}${s.oct}) — tap it again for auto`;
    $('play').disabled = false;
    $('play').textContent = `Play ${s.letter}${s.acc}${s.oct}`;
  }
  paintStrings();
}

let tgtMidi = null;
function paintStrings(){
  for (const b of document.querySelectorAll('.str')){
    const i = +b.dataset.i, s = tuning.strings[i];
    b.classList.toggle('lock', lock === i);
    b.classList.toggle('tgt', lock == null && tgtMidi != null && s.midi === tgtMidi);
    b.classList.toggle('done', done.has(i));
  }
}

function renderIdleNote(){
  const s = lock != null ? tuning.strings[lock] : null;
  $('nn').textContent = s ? s.letter : '–';
  $('na').textContent = s ? s.acc : '';
  $('no').textContent = s ? s.oct : '';
  $('note').classList.add('idle');
}

