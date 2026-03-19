// ===========================
//  TransLens PWA — main.js
//  Voice realtime + Text+Grammar
// ===========================

'use strict';

// ── Register Service Worker ───────────────────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// ── Constants ────────────────────────────────────────
const LANGS = {
  en: { label: 'EN', name: 'English',   flag: '🇺🇸', speech: 'en-US' },
  th: { label: 'TH', name: 'ภาษาไทย', flag: '🇹🇭', speech: 'th-TH' }
};

// ── State ───────────────────────────────────────────────
let fromLang    = 'en';
let toLang      = 'th';
let isRecording = false;
let recognition = null;
let currentGroup = null;
let checkTimer   = null;   // grammar debounce
let transDebounce = null;  // text translation debounce
let currentErrors = [];    // grammar errors
let accumulatedFinal = ''; // accumulates text for single long bubble
let bubbleTranslatingTimer = null;

// ── DOM ─────────────────────────────────────────────────
const $ = id => document.getElementById(id);

const langPill      = $('lang-pill');
const lpFrom        = $('lp-from');
const lpTo          = $('lp-to');
const clearBtn      = $('clear-btn');

// Tabs
const tabVoice      = $('tab-voice');
const tabText       = $('tab-text');
const panelVoice    = $('panel-voice');
const panelText     = $('panel-text');

// Voice tab
const voiceFeed     = $('voice-feed');
const voiceEmpty    = $('voice-empty');
const voiceStatus   = $('voice-status');
const statusTxt     = $('status-txt');
const recLang       = $('rec-lang');
const micBtn        = $('mic-btn');
const micGlow       = $('mic-glow');
const iMic          = document.querySelector('.i-mic');
const iStop         = document.querySelector('.i-stop');
const micHint       = $('mic-hint');

// Text tab
const textEditor    = $('text-editor');
const charCounter   = $('char-counter');
const clearTextBtn  = $('clear-text-btn');
const grammarPanel  = $('grammar-panel');
const errorCount    = $('error-count');
const errorList     = $('error-list');
const fixAllBtn     = $('fix-all-btn');
const translateBtn  = $('translate-btn');
const resultArea    = $('result-area');
const textLoading   = $('text-loading');
const copyResultBtn = $('copy-result-btn');
const speakResultBtn= $('speak-result-btn');

// TB lang display
const tbFromFlag    = $('tb-from-flag');
const tbFromName    = $('tb-from-name');
const tbToFlag      = $('tb-to-flag');
const tbToName      = $('tb-to-name');

// Install banner
const installBanner = $('install-banner');
const installClose  = $('install-close');

// ── Update Language UI ──────────────────────────────────
function updateLangUI() {
  lpFrom.textContent    = LANGS[fromLang].label;
  lpTo.textContent      = LANGS[toLang].label;
  tbFromFlag.textContent = LANGS[fromLang].flag;
  tbFromName.textContent = LANGS[fromLang].name;
  tbToFlag.textContent   = LANGS[toLang].flag;
  tbToName.textContent   = LANGS[toLang].name;
  recLang.textContent    = LANGS[fromLang].name;
  textEditor.dataset.placeholder =
    fromLang === 'en'
      ? 'Type text... grammar auto-check (Enter = translate)'
      : 'พิมพ์ข้อความ... ตรวจคำผิดอัตโนมัติ (Enter = แปล)';
}

langPill.addEventListener('click', () => {
  [fromLang, toLang] = [toLang, fromLang];
  updateLangUI();
  // Re-trigger grammar check & clear result
  clearResult();
  if (isRecording) { stopRecording(); setTimeout(startRecording, 200); }
});

// ── Tab switching ───────────────────────────────────────
[tabVoice, tabText].forEach(tab => {
  tab.addEventListener('click', () => {
    const t = tab.dataset.tab;
    tabVoice.classList.toggle('active', t === 'voice');
    tabText.classList.toggle('active', t === 'text');
    panelVoice.classList.toggle('hidden', t !== 'voice');
    panelText.classList.toggle('hidden', t !== 'text');
    if (t === 'voice') textEditor.blur();
    if (t !== 'voice' && isRecording) stopRecording();
  });
});

// ── Clear ──────────────────────────────────────────────
clearBtn.addEventListener('click', () => {
  stopRecording();
  currentGroup = null;
  voiceFeed.innerHTML = '';
  voiceFeed.appendChild(voiceEmpty);
  voiceEmpty.classList.remove('hidden');
});

clearTextBtn.addEventListener('click', () => {
  textEditor.innerHTML = '';
  charCounter.textContent = '0/800';
  hideGrammar();
  clearResult();
  currentErrors = [];
});

function clearResult() {
  resultArea.innerHTML = '<span class="result-placeholder">ผลการแปลจะปรากฏที่นี่...</span>';
  textLoading.classList.add('hidden');
}

// ════════════════════════════════════
//  VOICE TAB — Real-time recognition
// ════════════════════════════════════

function createBubbleGroup() {
  voiceEmpty.classList.add('hidden');

  const group = document.createElement('div');
  group.className = 'bubble-group';

  // Play btn
  const playBtn = document.createElement('button');
  playBtn.className = 'play-btn';
  playBtn.innerHTML = `<svg width="11" height="13" viewBox="0 0 12 14" fill="currentColor"><path d="M1 1l10 6L1 13V1z"/></svg>`;

  const stack = document.createElement('div');
  stack.className = 'bubble-stack';

  // Original bubble
  const bOrig = document.createElement('div');
  bOrig.className = 'bubble bubble-orig';
  const tOrig = document.createElement('p');
  tOrig.className = 'b-orig-text interim';
  bOrig.appendChild(tOrig);

  // Translation bubble
  const bTrans = document.createElement('div');
  bTrans.className = 'bubble bubble-trans';
  const tTrans = document.createElement('div');
  tTrans.innerHTML = `<div class="b-dots"><span></span><span></span><span></span></div>`;
  bTrans.appendChild(tTrans);

  stack.appendChild(bOrig);
  stack.appendChild(bTrans);
  group.appendChild(playBtn);
  group.appendChild(stack);
  voiceFeed.appendChild(group);
  voiceFeed.scrollTo({ top: voiceFeed.scrollHeight, behavior: 'smooth' });

  const obj = { group, bOrig, tOrig, bTrans, tTrans, playBtn, origText: '', transText: '' };
  playBtn.addEventListener('click', () => {
    speakText(obj.transText || obj.origText, obj.transText ? toLang : fromLang);
  });
  return obj;
}

async function finalizeGroup(obj, text) {
  if (!obj || !text.trim()) return;
  obj.origText = text.trim();
  obj.tOrig.textContent = text.trim();
  obj.tOrig.classList.remove('interim');

  obj.tTrans.innerHTML = `<div class="b-dots"><span></span><span></span><span></span></div>`;

  try {
    const trans = await translateAPI(text.trim(), fromLang, toLang);
    obj.transText = trans;
    const p = document.createElement('p');
    p.className = 'b-trans-text';
    p.textContent = trans;
    obj.tTrans.innerHTML = '';
    obj.tTrans.appendChild(p);
    voiceFeed.scrollTo({ top: voiceFeed.scrollHeight, behavior: 'smooth' });
  } catch {
    obj.tTrans.innerHTML = `<span style="color:#ff453a;font-size:0.78rem">⚠️ แปลไม่ได้</span>`;
  }
}

function startRecording() {
  if (isRecording) return;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    statusTxt.textContent = '⚠️ ใช้ Chrome / Safari iOS';
    voiceStatus.classList.remove('hidden');
    return;
  }

  recognition = new SR();
  recognition.lang           = LANGS[fromLang].speech;
  recognition.continuous     = true;
  recognition.interimResults = true;

  let lastFinal = '';

  recognition.onstart = () => {
    isRecording = true;
    if (!currentGroup) {
      currentGroup = createBubbleGroup();
      accumulatedFinal = '';
    }
    micBtn.classList.add('on');
    micGlow.classList.add('on');
    iMic.classList.add('hidden');
    iStop.classList.remove('hidden');
    voiceStatus.classList.remove('hidden');
    statusTxt.textContent = '🎙️ กำลังฟังอย่างต่อเนื่อง...';
    micHint.textContent = 'พูดจนจบแล้วกดหยุด';
  };

  recognition.onresult = (e) => {
    let interim = '', final = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) final += t;
      else interim += t;
    }

    if (final) {
      accumulatedFinal += final + ' ';
    }

    if (currentGroup) {
      const displayText = (accumulatedFinal + interim).trim();
      if (displayText) {
        currentGroup.tOrig.textContent = displayText;
        currentGroup.tOrig.classList.remove('interim');
        currentGroup.origText = displayText;

        // Auto-translate if user pauses for 1 second, without creating new bubbles
        clearTimeout(bubbleTranslatingTimer);
        currentGroup.tTrans.innerHTML = `<div class="b-dots"><span></span><span></span><span></span></div>`;
        bubbleTranslatingTimer = setTimeout(() => {
          finalizeGroup(currentGroup, displayText);
        }, 1100);
      }
    }
  };

  recognition.onerror = (e) => {
    if (e.error !== 'no-speech') {
      statusTxt.textContent = `⚠️ Error: ${e.error}`;
    }
    if (e.error === 'not-allowed') stopRecording();
  };

  recognition.onend = () => {
    // Auto-restart to keep it continuous UNTIL user presses STOP
    if (isRecording) {
      statusTxt.textContent = '🎙️ กำลังฟังต่อ...';
      try { recognition.start(); } catch {}
    }
  };

  try { recognition.start(); } catch { isRecording = false; }
}

function stopRecording() {
  isRecording = false;
  if (recognition) try { recognition.stop(); } catch {}
  recognition = null;
  clearTimeout(bubbleTranslatingTimer);

  micBtn.classList.remove('on');
  micGlow.classList.remove('on');
  iMic.classList.remove('hidden');
  iStop.classList.add('hidden');
  voiceStatus.classList.add('hidden');
  micHint.textContent = 'กดเพื่อเริ่ม';

  // Clean empty group
  if (currentGroup) {
    const displayText = currentGroup.tOrig.textContent.trim();
    if (!displayText) {
      currentGroup.group.remove();
      if (!voiceFeed.querySelector('.bubble-group')) voiceEmpty.classList.remove('hidden');
    } else {
      finalizeGroup(currentGroup, displayText);
    }
    currentGroup = null;
    accumulatedFinal = '';
  }
}

micBtn.addEventListener('click', () => {
  if (isRecording) stopRecording();
  else startRecording();
});

// ════════════════════════════════════
//  TEXT + GRAMMAR TAB
// ════════════════════════════════════

// ── Character counter ──────────────
textEditor.addEventListener('input', () => {
  const len = textEditor.innerText.replace(/\n$/, '').length;
  charCounter.textContent = `${len}/800`;
  if (len > 800) {
    // Trim
    const text = textEditor.innerText.slice(0, 800);
    textEditor.innerText = text;
    placeCaretAtEnd(textEditor);
  }
  // Trigger grammar check (debounce 900ms)
  clearTimeout(checkTimer);
  if (len > 2 && fromLang === 'en') {
    checkTimer = setTimeout(() => checkGrammar(textEditor.innerText.trim()), 900);
  } else if (fromLang === 'th') {
    // Thai: only show char count, no grammar API
    hideGrammar();
  }
  // Auto-translate debounce
  clearTimeout(transDebounce);
  if (len > 0) {
    transDebounce = setTimeout(() => {
      const t = textEditor.innerText.trim();
      if (t) doTextTranslate(t);
    }, 1200);
  } else {
    clearResult();
  }
});

// Enter = translate immediately
textEditor.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const t = textEditor.innerText.trim();
    if (t) doTextTranslate(t);
  }
});

// ── Translate button ────────────────
translateBtn.addEventListener('click', () => {
  const t = textEditor.innerText.trim();
  if (t) doTextTranslate(t);
});

async function doTextTranslate(text) {
  resultArea.innerHTML = '';
  textLoading.classList.remove('hidden');
  try {
    const res = await translateAPI(text, fromLang, toLang);
    textLoading.classList.add('hidden');
    const p = document.createElement('p');
    p.className = 'result-text';
    p.textContent = res;
    resultArea.appendChild(p);
  } catch {
    textLoading.classList.add('hidden');
    resultArea.innerHTML = '<span style="color:#ff453a;font-size:0.85rem">⚠️ ไม่สามารถแปลได้</span>';
  }
}

// ── Grammar Check via LanguageTool ──
async function checkGrammar(text) {
  if (!text || fromLang !== 'en') { hideGrammar(); return; }
  try {
    const body = new URLSearchParams();
    body.append('text', text);
    body.append('language', 'en-US');

    const res  = await fetch('https://api.languagetool.org/v2/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
    const json = await res.json();
    const matches = json.matches || [];

    if (matches.length === 0) {
      hideGrammar();
      return;
    }

    // Save errors
    currentErrors = matches.map(m => ({
      message:  m.message,
      offset:   m.offset,
      length:   m.length,
      original: text.substring(m.offset, m.offset + m.length),
      fix:      m.replacements?.[0]?.value || '',
      type:     m.rule?.issueType || 'spelling',
      ruleId:   m.rule?.id || ''
    }));

    renderErrors(text);
  } catch {
    hideGrammar();
  }
}

function renderErrors(text) {
  if (!currentErrors.length) { hideGrammar(); return; }
  errorCount.textContent = currentErrors.length;
  errorList.innerHTML = '';

  currentErrors.forEach((err, i) => {
    const item = document.createElement('div');
    item.className = 'error-item';

    const typeLabel = err.type === 'misspelling' ? 'สะกดผิด'
                    : err.type === 'grammar'     ? 'ไวยากรณ์'
                    : 'สไตล์';
    const typeClass = err.type === 'misspelling' ? ''
                    : err.type === 'grammar'     ? 'grammar'
                    : 'style';

    item.innerHTML = `
      <span class="err-badge ${typeClass}">${typeLabel}</span>
      <div class="err-info">
        <div class="err-orig">"${err.original || '(ว่าง)'}"</div>
        ${err.fix ? `<div class="err-fix">→ "${err.fix}"</div>` : ''}
        <div class="err-msg">${err.message}</div>
      </div>
      ${err.fix ? `<button class="err-apply" data-i="${i}">แก้</button>` : ''}
    `;

    // Apply single fix
    const applyBtn = item.querySelector('.err-apply');
    if (applyBtn) {
      applyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        applySingleFix(i);
      });
    }

    errorList.appendChild(item);
  });

  grammarPanel.classList.remove('hidden');
}

function applySingleFix(idx) {
  const err = currentErrors[idx];
  if (!err || !err.fix) return;
  let text = textEditor.innerText;
  text = text.substring(0, err.offset) + err.fix + text.substring(err.offset + err.length);
  textEditor.innerText = text;
  placeCaretAtEnd(textEditor);
  // Re-check
  clearTimeout(checkTimer);
  checkTimer = setTimeout(() => checkGrammar(textEditor.innerText.trim()), 600);
}

fixAllBtn.addEventListener('click', () => {
  let text = textEditor.innerText;
  // Apply fixes in reverse order (so offsets don't shift)
  const sorted = [...currentErrors].sort((a, b) => b.offset - a.offset);
  sorted.forEach(err => {
    if (err.fix) {
      text = text.substring(0, err.offset) + err.fix + text.substring(err.offset + err.length);
    }
  });
  textEditor.innerText = text;
  placeCaretAtEnd(textEditor);
  hideGrammar();
  currentErrors = [];
  // Translate corrected text
  clearTimeout(transDebounce);
  transDebounce = setTimeout(() => {
    const t = textEditor.innerText.trim();
    if (t) doTextTranslate(t);
  }, 400);
});

function hideGrammar() {
  grammarPanel.classList.add('hidden');
  errorList.innerHTML = '';
  currentErrors = [];
}

// ── Copy & Speak result ─────────────
copyResultBtn.addEventListener('click', () => {
  const t = resultArea.querySelector('.result-text')?.textContent;
  if (!t) return;
  navigator.clipboard.writeText(t).then(() => showToast('✅ คัดลอกแล้ว!'));
});

speakResultBtn.addEventListener('click', () => {
  const t = resultArea.querySelector('.result-text')?.textContent;
  if (t) speakText(t, toLang);
});

// ════════════════════════════════════
//  SHARED UTILITIES
// ════════════════════════════════════

async function translateAPI(text, from, to) {
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${from}|${to}`;
  const res  = await fetch(url);
  const json = await res.json();
  if (json.responseStatus === 200) return json.responseData.translatedText;
  throw new Error(json.responseDetails);
}

function speakText(text, lang) {
  if (!('speechSynthesis' in window) || !text) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = LANGS[lang]?.speech || 'en-US';
  u.rate = 0.92;
  window.speechSynthesis.speak(u);
}

function placeCaretAtEnd(el) {
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

// ── Toast ─────────────────────────
let toastEl = null;
function showToast(msg) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.style.cssText = `
      position:fixed; bottom:80px; left:50%; transform:translateX(-50%) translateY(20px);
      background:rgba(30,30,40,0.95); border:1px solid rgba(255,255,255,0.1);
      color:#f2f2f7; padding:9px 18px; border-radius:20px; font-size:0.82rem;
      white-space:nowrap; z-index:9999; backdrop-filter:blur(12px);
      opacity:0; transition:all 0.25s ease; pointer-events:none;
    `;
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = msg;
  toastEl.style.opacity = '1';
  toastEl.style.transform = 'translateX(-50%) translateY(0)';
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => {
    toastEl.style.opacity = '0';
    toastEl.style.transform = 'translateX(-50%) translateY(20px)';
  }, 2200);
}

// ── iOS Install Banner ──────────────
function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
}
function isStandalone() {
  return window.navigator.standalone === true ||
         window.matchMedia('(display-mode: standalone)').matches;
}

if (isIOS() && !isStandalone()) {
  const dismissed = sessionStorage.getItem('install_dismissed');
  if (!dismissed) {
    setTimeout(() => installBanner.classList.remove('hidden'), 2000);
  }
}

installClose.addEventListener('click', () => {
  installBanner.classList.add('hidden');
  sessionStorage.setItem('install_dismissed', '1');
});

// ── Init ─────────────────────────────
updateLangUI();
console.log('✅ TransLens PWA ready. SW registered.');
