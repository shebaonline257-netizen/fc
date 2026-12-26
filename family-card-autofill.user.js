// ==UserScript==
// @name         Family Card Auto Fill
// @namespace    shayed.local
// @version      1.0
// @match        https://fc.bhata.gov.bd/*
// @grant        none
// ==/UserScript==
(function () {
  'use strict';
  if (document.getElementById('fcaf')) { document.getElementById('fcaf').remove(); clearInterval(window.fcafTimer); return; }
  const KEY = 'fcaf_defaults_v2';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const clean = s => (s || '').normalize('NFC').replace(/[*:：]/g, '').replace(/\s+/g, ' ').trim();
  // সাইট localStorage মুছে দিলেও যাতে থাকে, তাই IndexedDB-তেও রাখা হয়
  const mem = { d: {} }, ready = { v: false };
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('fcaf', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const idbGet = async () => { try { const db = await idb(); return await new Promise(res => { const q = db.transaction('k').objectStore('k').get(KEY); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); } catch { return null; } };
  const idbSet = async v => { try { (await idb()).transaction('k', 'readwrite').objectStore('k').put(v, KEY); } catch { /* ignore */ } };
  const mig = o => { const r = {}; for (const [k, v] of Object.entries(o || {})) r[k.includes('§') ? k.slice(k.indexOf('§') + 1) : k] = v; return r; };
  const load = () => mem.d;
  const store = d => { mem.d = d; try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* ignore */ } idbSet(d); };

  const VAL = '.v-select__selection,.ng-value-label,.mat-select-value-text,.p-dropdown-label,.ant-select-selection-item';
  const CUSTOM = '.v-select,ng-select,mat-select,.p-dropdown,.ant-select,.select2-selection,[role="combobox"]:not(input)';
  const ALL = 'input,select,textarea,' + CUSTOM;
  // কখনো ধরবে না: ক্যাপচা, ঘোষণা, ফাইল, পাসওয়ার্ড
  const SKIP = /ক্যাপচা|captcha|ঘোষণা|অঙ্গীকার|সম্মতি/i;
  // ব্যক্তিভেদে আলাদা, তাই ডিফল্টে সেভ হবে না
  const PERSONAL = /নাম|পরিচয়|এনআইডি|জন্ম|মোবাইল নম্বর|হিসাব নম্বর|বয়স/;

  const isChoice = el => /radio|checkbox/.test(el.type);
  const optionLabel = el => clean((el.closest('label') || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.parentElement).textContent);
  const stepName = () => clean(document.querySelector('.v-list-item--active,.v-stepper__step--active,.v-tab--active')?.textContent || '').slice(0, 40);

  function firstText(root, skip) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      const t = clean(n.nodeValue);
      if (!t || /^(style|script)$/i.test(n.parentElement.tagName) || skip(n)) continue;
      return t;
    }
    return '';
  }
  // ঘরের লেবেল: শুধু ঐ একটা ঘরকে ঘিরে থাকা সবচেয়ে বড় বক্সের প্রথম লেখা
  function labelOf(el, all) {
    if (el.id && !isChoice(el)) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l && clean(l.textContent)) return clean(l.textContent);
    }
    if (el.matches(CUSTOM)) {
      const o = el.querySelector('label,.v-label');
      if (o && clean(o.textContent)) return clean(o.textContent);
    }
    let best = el;
    while (best.parentElement && best.parentElement !== document.body) {
      const q = best.parentElement, inside = all.filter(c => q.contains(c));
      if (!(isChoice(el) ? inside.every(isChoice) : inside.length === 1)) break;
      best = q;
    }
    const inOption = n => {
      for (let a = n.parentElement; a && a !== best; a = a.parentElement)
        if (a.querySelector('input[type=radio],input[type=checkbox]')) return true;
      return false;
    };
    return firstText(best, n => el.contains(n) || (isChoice(el) && inOption(n))) || clean(el.getAttribute('placeholder'));
  }

  function fields() {
    const all = [...document.querySelectorAll(ALL)].filter(el =>
      !el.closest('#fcaf') && !el.parentElement.closest(CUSTOM) && el.getClientRects().length && !el.disabled &&
      !/file|password|hidden|submit|button/.test(el.type || ''));
    const seen = {};
    return all.map(el => {
      const label = labelOf(el, all);
      const base = isChoice(el) ? label + '|' + optionLabel(el) : label;
      seen[base] = (seen[base] || 0) + 1;
      return { el, label, key: base + '#' + seen[base] };
    }).filter(f => f.label && !SKIP.test(f.label));
  }

  function read(el) {
    if (/radio|checkbox/.test(el.type)) return el.checked;
    if (el.tagName === 'SELECT') return clean(el.selectedOptions[0]?.textContent);
    if (el.matches(CUSTOM)) return clean([...el.querySelectorAll(VAL)].map(x => x.textContent).join(' ')).replace(/,$/, '');
    return el.value;
  }

  function setText(el, v) {
    if (el.type === 'date') v = v.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, '$3-$2-$1');
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, v);
    ['input', 'change', 'blur'].forEach(t => el.dispatchEvent(new Event(t, { bubbles: true })));
  }

  async function write(el, v) {
    if (/radio|checkbox/.test(el.type)) { if (el.checked !== v && (v || el.type === 'checkbox')) el.click(); return true; }
    if (el.tagName === 'SELECT') {
      const o = [...el.options].find(o => clean(o.textContent) === v);
      if (!o) return false;
      el.value = o.value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    if (el.matches(CUSTOM)) {
      if (read(el) === v) return true;
      const t = el.querySelector('.v-input__slot,.ng-select-container,.mat-select-trigger,.ant-select-selector') || el;
      ['mousedown', 'mouseup', 'click'].forEach(n => t.dispatchEvent(new MouseEvent(n, { bubbles: true, cancelable: true })));
      await sleep(450);
      const own = document.getElementById(t.getAttribute('aria-owns') || '');
      const pool = own ? own.querySelectorAll('[role="option"],.v-list-item') : document.querySelectorAll('.menuable__content__active [role="option"],[role="option"],.ng-option,mat-option,.p-dropdown-item,.ant-select-item-option,.select2-results__option');
      const o = [...pool].find(o => clean(o.textContent) === v);
      if (o) { o.click(); await sleep(250); } else { document.body.click(); }
      return !!o;
    }
    setText(el, v);
    return true;
  }

  function parseNID(t) {
    const get = re => (t.match(re)?.[1] || '').trim();
    const d = {
      bn: get(/^\s*নাম\s*[:：]?\s*(.+)$/m),
      en: get(/^\s*Name\s*[:：]?\s*(.+)$/mi),
      father: get(/^\s*(?:পিতা|পিতার নাম)\s*[:：]?\s*(.+)$/m),
      mother: get(/^\s*(?:মাতা|মাতার নাম)\s*[:：]?\s*(.+)$/m),
      dob: get(/(?:Date of Birth|জন্ম তারিখ)\s*[:：]?\s*(.+)$/mi),
      nid: get(/(?:ID\s*NO|NID(?:\s*No)?|আইডি নং)\s*\.?\s*[:：]?\s*([\d ]{10,22})/i).replace(/ /g, '')
    };
    if (!d.bn) {
      const skip = /^(পিতা|মাতা|স্বামী|স্ত্রী|নাম|Name|Date|NID|ID|Pin|জন্ম)/i;
      d.bn = t.split('\n').map(x => x.trim()).find(x => /[\u0980-\u09FF]/.test(x) && !skip.test(x)) || '';
    }
    const m = d.dob.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/);
    if (m) {
      const n = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()) / 3 + 1;
      d.dob = `${m[1].padStart(2, '0')}/${String(n).padStart(2, '0')}/${m[3]}`;
    }
    return d;
  }

  async function fillNID() {
    const d = parseNID(box.value);
    const rules = [
      [/সম্পূর্ণ নাম.*বাংলা/, d.bn], [/সম্পূর্ণ নাম.*ইংরেজি/, d.en],
      [/পিতার নাম.*বাংলা/, d.father], [/মাতার নাম.*বাংলা/, d.mother],
      [/জন্ম তারিখ/, d.dob], [/পরিচ.*নম্বর|এনআইডি|NID/i, d.nid]
    ].map(([re, v]) => [new RegExp(re.source.normalize('NFC')), v]);
    let n = 0;
    const used = new Set(), other = /পিতা|মাতা|স্বামী|স্ত্রী|সদস্য/;
    for (const f of fields()) {
      if (/radio|checkbox/.test(f.el.type)) continue;
      const r = rules.find(([re, v]) => v && !used.has(re.source) && re.test(f.label) && !(/NID|নম্বর/.test(re.source) && other.test(f.label)));
      if (r && await write(f.el, r[1])) { n++; used.add(r[0].source); }
    }
    nidUsed = box.value;
    say(`পেয়েছি: ${d.bn} | ${d.en} | ${d.nid} | ${d.dob}। ${n}টি ঘর পূরণ হয়েছে।`);
  }

  function saveStep() {
    const d = load();
    let n = 0;
    const personal = new RegExp(PERSONAL.source.normalize('NFC'));
    for (const f of fields()) {
      if (personal.test(f.label)) continue;
      const v = read(f.el);
      if (v === '' || v === false) { delete d[f.key]; continue; }
      d[f.key] = v; n++;
    }
    store(d);
    say(`${n}টি মান সেভ হয়েছে`);
  }

  async function fillDefaults() {
    const d = load(), done = new Set();
    let n = 0, miss = [];
    // কয়েক দফা, কারণ একটা বাছলে নতুন ঘর খোলে
    for (let pass = 0; pass < 3; pass++) {
      miss = [];
      for (const f of fields()) {
        if (!(f.key in d) || done.has(f.key)) continue;
        if (await write(f.el, d[f.key])) { done.add(f.key); n++; await sleep(120); }
        else miss.push(f.label);
      }
      await sleep(500);
    }
    say(`${n}টি পূরণ হয়েছে` + (miss.length ? `। পাওয়া যায়নি: ${miss.join(', ')}` : ''));
  }

  function dump() {
    const out = fields().map(f => {
      const t = f.el.matches(CUSTOM) ? 'dropdown' : (f.el.type || f.el.tagName.toLowerCase());
      const v = /radio|checkbox/.test(f.el.type) ? (f.el.checked ? 'টিক' : 'ফাঁকা') : read(f.el);
      return `${t} | ${f.key} | ${v}`;
    }).join('\n');
    const d = ui.querySelector('.dump');
    d.hidden = false; d.value = out; d.select();
    try { navigator.clipboard.writeText(out); say('কপি হয়েছে। এখানে পেস্ট করে পাঠান'); } catch { say('লেখাটি সিলেক্ট করে কপি করুন'); }
  }

  const ui = document.createElement('div');
  ui.id = 'fcaf';
  ui.innerHTML = `
  <style>
    #fcaf{position:fixed;right:8px;bottom:8px;z-index:2147483647;width:calc(250px*var(--s,1));max-width:96vw;background:#12233f;color:#fff;border-radius:12px;padding:8px;font:calc(13px*var(--s,1)) sans-serif;box-shadow:0 4px 18px #0006}
    #fcaf button{width:100%;margin-top:6px;padding:calc(9px*var(--s,1));border:0;border-radius:8px;background:#1d6fe0;color:#fff;font-size:inherit;touch-action:manipulation}
    #fcaf textarea{width:100%;height:calc(80px*var(--s,1));box-sizing:border-box;border-radius:8px;border:0;padding:6px;color:#000;background:#fff}
    #fcaf .h{display:flex;justify-content:space-between;align-items:center;cursor:move;font-weight:bold;touch-action:none}
    #fcaf .h b{padding:4px 9px;background:#2b4a7a;border-radius:6px;margin-left:4px;cursor:pointer}
    #fcaf .b{max-height:70vh;overflow:auto}
  </style>
  <div class="h"><span>⚡ অটো ফিল ✥</span><span><b class="mn">A−</b><b class="pl">A+</b><b class="tg">—</b></span></div>
  <div class="b">
    <textarea placeholder="NID-এর লেখা এখানে পেস্ট করুন"></textarea>
    <label><input type="checkbox" class="auto" checked> নতুন ধাপে নিজে থেকে পূরণ</label><br>
    <label><input type="checkbox" class="next"> পূরণ শেষে নিজে "পরবর্তী ধাপ"</label>
    <button data-a="nid">NID থেকে পূরণ</button>
    <button data-a="fill">এই ধাপে ডিফল্ট বসান</button>
    <button data-a="save">এই ধাপ ডিফল্ট হিসেবে সেভ</button>
    <button data-a="dump" style="background:#555">এই ধাপের ঘর দেখান (কপি)</button>
    <textarea class="dump" readonly hidden style="height:90px;margin-top:6px"></textarea>
    <button data-a="bk" style="background:#555">ডিফল্টের ব্যাকআপ কপি</button>
    <button data-a="rs" style="background:#555">উপরের ঘরের ব্যাকআপ ফেরত আনুন</button>
    <button data-a="reset">সব ডিফল্ট মুছুন (২ বার চাপুন)</button>
    <div class="s" style="margin-top:6px"></div>
  </div>`;
  document.body.appendChild(ui);
  const box = ui.querySelector('textarea');
  const say = m => (ui.querySelector('.s').textContent = m);
  let pos = {};
  try { pos = JSON.parse(localStorage.getItem('fcaf_ui')) || {}; } catch { pos = {}; }
  const applyUI = () => {
    ui.style.setProperty('--s', pos.s || 1);
    if (pos.x != null) { ui.style.left = pos.x + 'px'; ui.style.top = pos.y + 'px'; ui.style.right = 'auto'; ui.style.bottom = 'auto'; }
  };
  const saveUI = () => { try { localStorage.setItem('fcaf_ui', JSON.stringify(pos)); } catch { /* ignore */ } };
  applyUI();
  const hd = ui.querySelector('.h');
  let drag = null;
  hd.addEventListener('pointerdown', e => {
    if (e.target.closest('b')) return;
    const r = ui.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    hd.setPointerCapture(e.pointerId);
  });
  hd.addEventListener('pointermove', e => {
    if (!drag) return;
    pos.x = Math.max(0, Math.min(innerWidth - 60, e.clientX - drag.dx));
    pos.y = Math.max(0, Math.min(innerHeight - 40, e.clientY - drag.dy));
    applyUI();
  });
  hd.addEventListener('pointerup', () => { if (drag) { drag = null; saveUI(); } });
  hd.addEventListener('click', e => {
    const b = e.target.closest('b');
    if (!b) return;
    if (b.className === 'mn') pos.s = Math.max(0.6, (pos.s || 1) - 0.15);
    if (b.className === 'pl') pos.s = Math.min(2, (pos.s || 1) + 0.15);
    if (b.className === 'tg') { const bd = ui.querySelector('.b'); bd.hidden = !bd.hidden; }
    applyUI(); saveUI();
  });
  (async () => {
    let d = await idbGet();
    if (!d || !Object.keys(d).length) { try { d = JSON.parse(localStorage.getItem(KEY)); } catch { d = null; } }
    mem.d = mig(d);
    ready.v = true;
    say(`সেভ করা ডিফল্ট: ${Object.keys(mem.d).length}টি`);
  })();
  let armed = 0, busy = false, nidUsed = '';
  ui.addEventListener('click', async e => {
    const a = e.target.dataset.a;
    if (!a || !ready.v) return;
    if (busy) { say('একটু অপেক্ষা করুন, কাজ চলছে...'); return; }
    busy = true;
    try {
      if (a === 'nid') await fillNID();
      if (a === 'fill') await fillDefaults();
      if (a === 'save') saveStep();
      if (a === 'dump') dump();
      if (a === 'bk') {
        const t = JSON.stringify(load()), d = ui.querySelector('.dump');
        d.hidden = false; d.value = t; d.select();
        try { navigator.clipboard.writeText(t); say('ব্যাকআপ কপি হয়েছে। কোথাও সেভ করে রাখুন'); } catch { say('লেখাটি কপি করে রাখুন'); }
      }
      if (a === 'rs') {
        try { const d = JSON.parse(box.value); if (typeof d !== 'object' || !d) throw 0; store(mig(d)); say(`${Object.keys(d).length}টি ডিফল্ট ফেরত এসেছে`); } catch { say('উপরের ঘরে ব্যাকআপের লেখা পেস্ট করুন'); }
      }
      if (a === 'reset') {
        if (Date.now() - armed < 3000) { store({}); say('সব ডিফল্ট মুছে গেছে'); }
        else { armed = Date.now(); say('মুছতে আবার চাপুন'); }
      }
    } catch (err) { say('সমস্যা: ' + err.message); }
    busy = false;
  });

  const done = new WeakSet(), tries = new WeakMap();
  const isEmpty = el => el.matches(CUSTOM)
    ? !el.querySelector(VAL)
    : !el.value;
  function complete(list) {
    // ক্যাপচা, ছবি বা ঘোষণার ধাপে কখনো নিজে এগোবে না
    const stop = new RegExp(SKIP.source.normalize('NFC'));
    if (document.querySelector('input[type="file"]') || stop.test([...document.querySelectorAll('label')].map(l => clean(l.textContent)).join(' '))) return false;
    return list.every(f => f.el.type === 'checkbox' ? true
      : f.el.type === 'radio' ? list.some(g => g.label === f.label && g.el.checked)
      : !isEmpty(f.el));
  }
  let last = '', filledStep = '';
  window.fcafTimer = setInterval(async () => {
    if (busy || !ready.v || !ui.querySelector('.auto').checked) return;
    const sig = fields().map(f => f.key).join();
    if (sig !== last) { last = sig; return; } // পেজ স্থির হওয়া পর্যন্ত অপেক্ষা
    const d0 = load();
    const pend = fields().some(f => f.key in d0 && !done.has(f.el));
    if (!pend && !(box.value && box.value !== nidUsed)) return; // কাজ না থাকলে বোতাম আটকাবে না
    busy = true;
    try {
      const d = load(), nid = box.value ? parseNID(box.value) : null;
      let n = 0;
      if (nid && box.value !== nidUsed) await fillNID();
      for (const f of fields()) {
        if (!(f.key in d) || done.has(f.el)) continue;
        if (await write(f.el, d[f.key])) { done.add(f.el); n++; await sleep(150); }
        else { tries.set(f.el, (tries.get(f.el) || 0) + 1); if (tries.get(f.el) >= 3) done.add(f.el); }
      }
      if (n) say(`এই ধাপে ${n}টি পূরণ হয়েছে`);
      await sleep(800);
      const list = fields(), now = list.map(f => f.key).join();
      if (ui.querySelector('.next').checked && n && now !== filledStep && complete(list)) {
        const btn = [...document.querySelectorAll('button')].find(b => clean(b.textContent).includes(clean('পরবর্তী ধাপ')));
        if (btn && !btn.disabled) { filledStep = now; btn.click(); }
      }
    } catch (err) { say('সমস্যা: ' + err.message); }
    busy = false;
  }, 1200);
})();
