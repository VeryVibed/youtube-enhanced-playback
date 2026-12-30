// Stub-based tests for youtube-enhanced-playback.user.js (no jsdom).
// Loads the real script into a vm sandbox with fake DOM/window.
'use strict';
const fs = require('fs');
const vm = require('vm');

const path = require('path');
const SCRIPT_PATH = path.join(__dirname, '..', 'youtube-enhanced-playback.user.js');
const src = fs.readFileSync(SCRIPT_PATH, 'utf8');

let passed = 0, failed = 0;
function assert(name, cond, extra) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}

// ---------------- Fake DOM ----------------
class El {
  constructor(tag, id) {
    this.tagName = (tag || 'DIV').toUpperCase();
    this.id = id || '';
    this.className = '';
    this.children = [];
    this.parentElement = null;
    this.dataset = {};
    this.textContent = '';
    this.title = '';
    this.type = '';
    this.autoplay = undefined;
    this.playbackRate = 1;
    this.defaultPlaybackRate = 1;
    this.currentTime = 0;
    this.duration = NaN;
    this.ended = false;
    this._attrs = {};
    this._listeners = {};
    this.blurCalled = false;
    this.paused = true;
  }
  get firstChild() { return this.children[0] || null; }
  appendChild(c) { c.parentElement = this; this.children.push(c); mutate(); return c; }
  insertBefore(c, ref) {
    if (c.parentElement) { const p = c.parentElement.children; p.splice(p.indexOf(c), 1); }
    c.parentElement = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
    mutate(); return c;
  }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentElement = null; mutate(); return c; }
  setAttribute(k, v) { this._attrs[k] = v; }
  getAttribute(k) { return this._attrs[k]; }
  addEventListener(type, fn, cap) {
    (this._listeners[type] = this._listeners[type] || []).push({ fn, cap });
  }
  dispatch(type, ev) {
    ev = ev || {};
    ev.target = ev.target || this;
    ev.currentTarget = this;
    ev.type = type;
    (this._listeners[type] || []).slice().forEach(l => l.fn(ev));
    return ev;
  }
  blur() { this.blurCalled = true; }
  pause() { this.paused = true; this.dispatch('pause'); }
  play() { this.paused = false; this.dispatch('play'); }
  _matches(sel) {
    sel = sel.trim();
    // descendant/child combinators: last compound must match this node,
    // earlier compounds must match some ancestor chain (right-to-left).
    if (sel.includes(' ') || sel.includes('>')) {
      const parts = sel.split(/\s*>\s*|\s+/).filter(Boolean);
      if (!this._matches(parts[parts.length - 1])) return false;
      let ancestor = this.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        let found = null;
        let cur = ancestor;
        while (cur) {
          if (cur._matches(parts[i])) { found = cur; break; }
          cur = cur.parentElement;
        }
        if (!found) return false;
        ancestor = found.parentElement;
      }
      return true;
    }
    if (sel.startsWith('.')) return (this.className || '').split(/\s+/).includes(sel.slice(1));
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    // compound selectors used by the script: tag#id, tag.class, [attr="v"]
    const attrMatch = sel.match(/\[([\w-]+)="([^"]*)"\]/);
    if (attrMatch) {
      const base = sel.slice(0, sel.indexOf('['));
      const attr = attrMatch[1];
      const val = attrMatch[2];
      const actual = attr === 'id' ? this.id : (this.getAttribute ? this.getAttribute(attr) : '');
      if (actual !== val) return false;
      return !base || this._matches(base);
    }
    const hashIdx = sel.indexOf('#');
    if (hashIdx > 0) {
      return this.tagName === sel.slice(0, hashIdx).toUpperCase() && this.id === sel.slice(hashIdx + 1);
    }
    const dotIdx = sel.indexOf('.');
    if (dotIdx > 0) {
      const tag = sel.slice(0, dotIdx).toUpperCase();
      const cls = sel.slice(dotIdx + 1).split('.')[0];
      return this.tagName === tag && (this.className || '').split(/\s+/).includes(cls);
    }
    if (sel === 'video') return this.tagName === 'VIDEO';
    return this.tagName === sel.toUpperCase();
  }
  closest(sel) {
    const sels = sel.split(',').map(s => s.trim());
    let el = this;
    while (el) {
      if (sels.some(s => el._matches(s))) return el;
      el = el.parentElement;
    }
    return null;
  }
  querySelector(sel) {
    const sels = sel.split(',');
    let found = null;
    const visit = (el) => {
      for (const c of el.children) {
        if (sels.some(s => c._matches(s.trim()))) { found = c; return true; }
        if (visit(c)) return true;
      }
      return false;
    };
    visit(this);
    return found;
  }
  querySelectorAll(sel) {
    const sels = sel.split(',').map(s => s.trim());
    const out = [];
    const visit = (el) => {
      for (const c of el.children) {
        if (sels.some(s => c._matches(s))) out.push(c);
        visit(c);
      }
    };
    visit(this);
    return out;
  }
  getAttribute(name) { return this._attrs[name] || ''; }
  get href() { return this._href || ''; }
  set href(v) { this._href = v; }
  get classList() {
    const self = this;
    return {
      contains(cls) { return (self.className || '').split(/\s+/).includes(cls); }
    };
  }
}

const observers = [];
let mutatePending = false;
function mutate() {
  if (mutatePending) return;
  mutatePending = true;
  queueMicrotask(() => {
    mutatePending = false;
    observers.slice().forEach(o => { if (o.active) o.cb(); });
  });
}
class MO {
  constructor(cb) { this.cb = cb; this.active = false; observers.push(this); }
  observe() { this.active = true; }
}

function makeEnv(url, opts) {
  opts = opts || {};
  const loc = new URL(url);
  const registry = { bySel: {}, byId: {} };
  const head = new El('head');
  const body = new El('body');
  const documentElement = new El('html');
  documentElement.appendChild(head); documentElement.appendChild(body);

  const document = {
    head, body, documentElement,
    readyState: 'complete',
    title: 'Original Title - YouTube',
    _listeners: {},
    addEventListener(type, fn, cap) { (document._listeners[type] = document._listeners[type] || []).push({ fn, cap }); },
    querySelector(sel) {
      if (registry.bySel[sel]) return registry.bySel[sel];
      return documentElement.querySelector(sel);
    },
    querySelectorAll(sel) {
      const registered = Object.keys(registry.bySel)
        .filter(k => sel.split(',').map(s => s.trim()).includes(k))
        .map(k => registry.bySel[k])
        .filter(Boolean);
      const found = documentElement.querySelectorAll(sel);
      const merged = registered.concat(found.filter(el => !registered.includes(el)));
      return merged;
    },
    getElementById(id) {
      if (registry.byId[id]) return registry.byId[id];
      // Real DOM searches the tree; otherwise dynamically created
      // elements (e.g. the speed button) would look missing on re-query.
      let found = null;
      const visit = (el) => {
        if (el.id === id) { found = el; return true; }
        for (const c of el.children) { if (visit(c)) return true; }
        return false;
      };
      visit(documentElement);
      return found;
    },
    createElement(tag) { return new El(tag); },
  };

  const location = { href: loc.href, search: loc.search, pathname: loc.pathname };
  const replaced = [];
  const windowListeners = {};
  const gmStore = Object.assign({}, opts.gmStore || {});
  const gmRequests = [];
  const pageRequests = [];
  const allRequests = () => pageRequests.concat(gmRequests);
  // Captured script console calls for assertions.
  const consoleCalls = []; // { level, args } — args[0] should be '[YEP] '
  const fakeConsole = {
    log: (...a) => consoleCalls.push({ level: 'log', args: a }),
    warn: (...a) => consoleCalls.push({ level: 'warn', args: a }),
    error: (...a) => consoleCalls.push({ level: 'error', args: a }),
  };
  const menuCommands = [];
  const promptAnswers = (opts.prompts || []).slice();
  const apiHandler = opts.apiHandler || null;

  const window = {
    location,
    history: {
      replaceState(s, t, u) { replaced.push(u); const nu = new URL(u); location.href = nu.href; location.search = nu.search; location.pathname = nu.pathname; },
    },
    addEventListener(type, fn) { (windowListeners[type] = windowListeners[type] || []).push(fn); },
    prompt(message, def) {
      window._lastPrompt = { message, def };
      return promptAnswers.length ? promptAnswers.shift() : '';
    },
    GM: {
      async getValue(key, fallback) {
        return Object.prototype.hasOwnProperty.call(gmStore, key) ? gmStore[key] : fallback;
      },
      async setValue(key, value) { gmStore[key] = value; },
      async deleteValue(key) { delete gmStore[key]; },
      registerMenuCommand(label, fn) { menuCommands.push({ label, fn }); return menuCommands.length; }
    },
    GM_xmlhttpRequest(details) {
      gmRequests.push(details);
      queueMicrotask(() => {
        if (!apiHandler) {
          details.onerror && details.onerror(new Error('no apiHandler in test'));
          return;
        }
        let out;
        try { out = apiHandler(details.url); } catch (e) { console.log('[HARNESS apiHandler error]', e && e.stack || e); details.onerror && details.onerror(e); return; }
        Promise.resolve(out).then((res) => {
          details.onload && details.onload({
            status: res && res.status !== undefined ? res.status : 200,
            responseText: res && res.body !== undefined ? res.body : JSON.stringify(res && res.json !== undefined ? res.json : res)
          });
        }, (e) => details.onerror && details.onerror(e));
      });
    }
  };

  // Fake page XMLHttpRequest (the primary transport since 1.0.13, like
  // the original YoutubeAutotranslateCanceler). Records into
  // pageRequests; opts.pageXhrMode === 'throw' makes open() throw so
  // the GM_xmlhttpRequest fallback path is exercised.
  const pageXhrMode = opts.pageXhrMode || 'ok';
  class FakeXHR {
    open(method, url) {
      this._method = method; this._url = url;
      if (pageXhrMode === 'throw') throw new Error('page XHR blocked in test');
    }
    send() {
      pageRequests.push({ method: this._method, url: this._url });
      queueMicrotask(() => {
        if (pageXhrMode === 'network-error') { this.onerror && this.onerror(new Error('network error in test')); return; }
        if (!apiHandler) { this.onerror && this.onerror(new Error('no apiHandler in test')); return; }
        let out;
        try { out = apiHandler(this._url); } catch (e) { console.log('[HARNESS apiHandler error]', e && e.stack || e); this.onerror && this.onerror(e); return; }
        Promise.resolve(out).then((res) => {
          this.status = res && res.status !== undefined ? res.status : 200;
          this.responseText = res && res.body !== undefined ? res.body : JSON.stringify(res && res.json !== undefined ? res.json : res);
          this.onload && this.onload();
        }, (e) => this.onerror && this.onerror(e));
      });
    }
  }

  const env = { document, window, location, replaced, registry, documentElement, head, body, gmStore, gmRequests, pageRequests, allRequests, consoleCalls, menuCommands,
    fireDocument(type, ev) {
      (document._listeners[type] || []).slice().forEach(l => l.fn(ev || {}));
    },
    fireWindow(type) { (windowListeners[type] || []).slice().forEach(fn => fn({})); },
  };
  const DateObj = opts.nowFn
    ? Object.assign(function DateShim(...args) { return args.length ? new Date(...args) : new Date(opts.nowFn()); }, { now: opts.nowFn, parse: Date.parse, UTC: Date.UTC, prototype: Date.prototype })
    : Date;
  env.sandbox = {
    window, document, Element: El, HTMLElement: El, MutationObserver: MO,
    URL, URLSearchParams, console: fakeConsole,
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, XMLHttpRequest: FakeXHR,
    Date: DateObj,
    GM: window.GM, GM_xmlhttpRequest: window.GM_xmlhttpRequest,
    GM_getValue: (k, f) => window.GM.getValue(k, f),
    GM_setValue: (k, v) => window.GM.setValue(k, v),
    GM_deleteValue: (k) => window.GM.deleteValue(k),
    GM_registerMenuCommand: (label, fn) => window.GM.registerMenuCommand(label, fn),
  };
  vm.createContext(env.sandbox);
  env.load = () => vm.runInContext(src, env.sandbox, { filename: SCRIPT_PATH });
  return env;
}

// Fake YouTube Data API: videos.list?part=snippet&id=...&key=...
// snippetsById maps videoId -> snippet object, or null for "not returned".
function apiResponseFor(url, snippetsById) {
  const u = new URL(url);
  const ids = (u.searchParams.get('id') || '').split(',').filter(Boolean);
  const items = ids
    .filter(id => Object.prototype.hasOwnProperty.call(snippetsById, id) && snippetsById[id])
    .map(id => ({ id, kind: 'youtube#video', snippet: snippetsById[id] }));
  return { status: 200, json: { kind: 'youtube#videoListResponse', items } };
}

function buildWatchPage(env, opts) {
  opts = opts || {};
  const r = env.registry;
  const video = new El('video'); video.id = 'video-1';
  video.duration = opts.duration !== undefined ? opts.duration : 731;
  env.body.appendChild(video);
  r.bySel['video'] = video;

  const controls = new El('div'); controls.className = 'ytp-right-controls';
  env.body.appendChild(controls);

  if (opts.withPlayer !== false) {
    const player = new El('div', 'movie_player');
    player._rateCalls = [];
    player.setPlaybackRate = (r2) => { player._rateCalls.push(r2); };
    env.body.appendChild(player);
    r.byId['movie_player'] = player;
  }

  const ch = new El('a'); ch.textContent = opts.channel || 'Chill Channel';
  r.bySel['#upload-info a'] = ch;
  const ti = new El('yt-formatted-string'); ti.textContent = opts.title || 'Lo-fi beats to code to';
  const h1Wrap = new El('h1'); h1Wrap.className = 'ytd-watch-metadata';
  h1Wrap.appendChild(ti);
  env.body.appendChild(h1Wrap);
  r.bySel['h1.ytd-watch-metadata yt-formatted-string'] = ti;
  const dur = new El('span'); dur.className = 'ytp-time-duration';
  dur.textContent = opts.durText !== undefined ? opts.durText : '12:11';
  r.bySel['.ytp-time-duration'] = dur;
  env.body.appendChild(ch); env.body.appendChild(dur);
  return { video, controls, dur };
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Capture 10-minute (600_000 ms) timers without real waiting or dangling handles.
function installFatalTimerCapture(env) {
  const records = new Map();
  let nextId = 1;
  const origSetTimeout = env.sandbox.setTimeout;
  const origClearTimeout = env.sandbox.clearTimeout;
  env.sandbox.setTimeout = (fn, ms, ...rest) => {
    if (ms === 600000) {
      const handle = { fatalTimerId: nextId++ };
      records.set(handle, { fn: () => fn(...rest), done: false });
      return handle;
    }
    return origSetTimeout(fn, ms, ...rest);
  };
  env.sandbox.clearTimeout = (handle) => {
    if (records.has(handle)) { records.get(handle).done = true; return; }
    return origClearTimeout(handle);
  };
  return {
    pending: () => [...records.values()].filter(r => !r.done),
    fireLatest() {
      const pending = [...records.values()].filter(r => !r.done);
      const rec = pending[pending.length - 1];
      rec.done = true; // one-shot timer has now fired
      rec.fn();
    }
  };
}

(async () => {
  console.log('TEST 1: boot applies 2x, pauses, inserts button, locks title');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=abc123');
    const { video, controls } = buildWatchPage(env);
    env.load();
    await sleep(1200);
    const btnEl = controls.children.find(c => c.id === 'custom-speed-button');
    assert('button inserted into right controls', !!btnEl, JSON.stringify(controls.children.map(c => c.id)));
    assert('button label is 2x', btnEl && btnEl.textContent === '2x', btnEl && btnEl.textContent);
    assert('video.playbackRate === 2', video.playbackRate === 2, String(video.playbackRate));
    assert('video.defaultPlaybackRate === 2', video.defaultPlaybackRate === 2);
    assert('player.setPlaybackRate(2) called', env.registry.byId['movie_player']._rateCalls.includes(2), JSON.stringify(env.registry.byId['movie_player']._rateCalls));
    assert('video.autoplay === false', video.autoplay === false);
    assert('title locked: Channel — 13m - Title', env.document.title === 'Chill Channel — 13m - Lo-fi beats to code to', env.document.title);
    btnEl.dispatch('click', { stopPropagation() {} });
    assert('after click: 1x', video.playbackRate === 1 && btnEl.textContent === '1x', btnEl.textContent + ' ' + video.playbackRate);
    btnEl.dispatch('click', { stopPropagation() {} });
    assert('after click: 1.5x', video.playbackRate === 1.5 && btnEl.textContent === '1.5x');
    btnEl.dispatch('click', { stopPropagation() {} });
    assert('after click: back to 2x', video.playbackRate === 2 && btnEl.textContent === '2x');
    assert('button blurred after click', btnEl.blurCalled === true);
    env.document.title = 'YouTube overwrote it';
    mutate();
    await sleep(50);
    assert('title restored by head observer', env.document.title === 'Chill Channel — 13m - Lo-fi beats to code to', env.document.title);
    video.currentTime = 123.7;
    video.dispatch('pause');
    assert('pause stamps ?t=123', env.replaced.some(u => u.includes('t=123')), JSON.stringify(env.replaced));
    const n = env.replaced.length;
    video.currentTime = 0.2;
    video.dispatch('pause');
    assert('pause at t<1 does not stamp', env.replaced.length === n);
    video.currentTime = 700; video.ended = true;
    video.dispatch('pause');
    assert('pause when ended does not stamp', env.replaced.length === n);
    video.ended = false;
  }

  console.log('TEST 2: paused-load guard blocks autoplay play, user click releases');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=vid2');
    const { video } = buildWatchPage(env);
    env.load();
    await sleep(80);
    video.play();
    await sleep(30);
    assert('autoplay play was paused by guard', video.paused === true);
    const pb = new El('button'); pb.className = 'ytp-play-button'; env.body.appendChild(pb);
    env.fireDocument('pointerdown', { target: pb });
    video.play();
    await sleep(30);
    assert('user play honoured after pointerdown', video.paused === false);

    const env2 = makeEnv('https://www.youtube.com/watch?v=vid2b');
    const p2 = buildWatchPage(env2);
    env2.load(); await sleep(80);
    env2.fireDocument('keydown', { key: 'k', target: env2.body });
    p2.video.play(); await sleep(30);
    assert('K key releases guard', p2.video.paused === false);

    const env3 = makeEnv('https://www.youtube.com/watch?v=vid2c');
    const p3 = buildWatchPage(env3);
    env3.load(); await sleep(80);
    env3.fireDocument('keydown', { key: 'k', ctrlKey: true, target: env3.body });
    p3.video.play(); await sleep(30);
    assert('Ctrl+K does not release guard', p3.video.paused === true);
  }

  console.log('TEST 3: SPA navigation resets speed, re-locks title; non-watch clears state');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=one');
    const { video, controls } = buildWatchPage(env, { channel: 'Chan One', title: 'First', durText: '10:00' });
    env.load();
    await sleep(1150);
    assert('first title locked (10m)', env.document.title === 'Chan One — 10m - First', env.document.title);
    const btn = controls.children.find(c => c.id === 'custom-speed-button');
    btn.dispatch('click', { stopPropagation() {} });
    assert('speed 1x before nav', video.playbackRate === 1);
    env.location.pathname = '/watch'; env.location.search = '?v=two'; env.location.href = 'https://www.youtube.com/watch?v=two';
    env.registry.bySel['#upload-info a'].textContent = 'Chan Two';
    env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent = 'Second';
    env.registry.bySel['.ytp-time-duration'].textContent = '3:05';
    env.document.title = 'Second - YouTube';
    video.duration = 185;
    env.fireDocument('yt-navigate-finish');
    await sleep(1700);
    assert('speed reset to 2x after nav', video.playbackRate === 2, String(video.playbackRate));
    assert('new title locked (4m)', env.document.title === 'Chan Two — 4m - Second', env.document.title);
    video.dispatch('loadedmetadata');
    video.currentTime = 42;
    video.dispatch('pause');
    assert('pause after nav stamps t=42', env.replaced.some(u => u.indexOf('t=42') >= 0), JSON.stringify(env.replaced));
    env.location.pathname = '/shorts/xyz'; env.location.search = ''; env.location.href = 'https://www.youtube.com/shorts/xyz';
    env.fireDocument('yt-navigate-finish');
    await sleep(400);
    const n = env.replaced.length;
    video.currentTime = 99;
    video.dispatch('pause');
    assert('pause on Shorts does not stamp', env.replaced.length === n);
    env.document.title = 'Some Short';
    mutate(); await sleep(60);
    assert('title not restored on Shorts', env.document.title === 'Some Short', env.document.title);
  }

  console.log('TEST 4: late-appearing <video> bound by safety net');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=late');
    const ch = new El('a'); ch.textContent = 'Late Chan'; env.registry.bySel['#upload-info a'] = ch;
    const ti = new El('yt-formatted-string'); ti.textContent = 'Late Title'; env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'] = ti;
    const dur = new El('span'); dur.textContent = '5:30'; env.registry.bySel['.ytp-time-duration'] = dur;
    env.load();
    await sleep(300);
    const video = new El('video'); video.duration = 330;
    const controls = new El('div'); controls.className = 'ytp-right-controls';
    env.body.appendChild(video); env.body.appendChild(controls);
    env.registry.bySel['video'] = video;
    await sleep(1400);
    assert('late video bound (listeners)', video.dataset.ytEnhancedBound === 'true', JSON.stringify(video.dataset));
    assert('late video speed 2x', video.playbackRate === 2, String(video.playbackRate));
    assert('late title locked (6m)', env.document.title === 'Late Chan — 6m - Late Title', env.document.title);
  }

  console.log('TEST 5: duplicate script copy is ignored');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=dup');
    const { controls } = buildWatchPage(env);
    env.load();
    await sleep(60);
    env.load();
    await sleep(60);
    const btns = controls.children.filter(c => c.id === 'custom-speed-button');
    assert('only one speed button', btns.length === 1, String(btns.length));
  }

  console.log('TEST 6: no movie_player element (applySpeed must not throw)');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=noapi');
    const { video } = buildWatchPage(env, { withPlayer: false });
    env.load();
    await sleep(80);
    assert('speed applied without player API', video.playbackRate === 2);
  }

  console.log('TEST 7: user click racing the deferred autoplay-block tick is honoured');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=race');
    const { video } = buildWatchPage(env);
    env.load();
    await sleep(80);
    // YouTube fires 'play' from its own handler; the block is deferred
    // one tick. A user pointerdown landing in between must win.
    video.play(); // schedules deferred pause (macrotask)
    const pb = new El('button'); pb.className = 'ytp-large-play-button'; env.body.appendChild(pb);
    env.fireDocument('pointerdown', { target: pb }); // clears guard synchronously
    await sleep(40); // deferred tick fires here
    assert('deferred block respects the click', video.paused === false);
    // and a plain autoplay WITHOUT any click still gets blocked
    const env2 = makeEnv('https://www.youtube.com/watch?v=race2');
    const p2 = buildWatchPage(env2);
    env2.load(); await sleep(80);
    p2.video.play(); await sleep(40);
    assert('deferred block still blocks bare autoplay', p2.video.paused === true);
  }

  console.log('TEST 8: non-watch boot does nothing (Shorts first paint)');
  {
    const env = makeEnv('https://www.youtube.com/shorts/abc');
    env.load();
    await sleep(150);
    assert('guard flag set', env.window.__YT_ENHANCED_PLAYBACK_LOADED__ === true);
    // even if a <video> exists on Shorts, nothing is bound
    const video = new El('video');
    env.body.appendChild(video);
    env.registry.bySel['video'] = video;
    await sleep(500);
    assert('shorts video untouched', !video.dataset.ytEnhancedBound && video.autoplay !== false && video.playbackRate === 1);
  }

  console.log('TEST 9: anti-translate inert without key/disabled (no requests, no rewrite)');
  {
    const snippets = {
      abc123: { title: 'Original ABC', description: 'Original desc', channelTitle: 'Chill Channel' },
      rel1: { title: 'Original Related', description: '', channelTitle: 'Other' }
    };
    const env = makeEnv('https://www.youtube.com/watch?v=abc123', {
      gmStore: { 'ytEnhancedPlayback.youtubeDataApiKey': 'TESTKEY' }, // stored but NOT enabled
      apiHandler: (url) => apiResponseFor(url, snippets)
    });
    const page = buildWatchPage(env, { title: 'Translated ABC (h1)', durText: '12:11' });
    const rel = new El('a', 'video-title'); rel.href = 'https://www.youtube.com/watch?v=rel1';
    rel.textContent = 'Translated Related';
    const relSpan = new El('span'); relSpan.textContent = 'Translated Related';
    rel.appendChild(relSpan);
    env.body.appendChild(rel);
    const desc = new El('span'); desc.id = 'description-text'; desc.textContent = 'Translated description';
    env.body.appendChild(desc);
    env.registry.bySel['#description-text'] = desc;
    env.load();
    await sleep(1200);
    assert('disabled: no API requests', env.allRequests().length === 0, JSON.stringify(env.allRequests().map(r => r.url)));
    assert('disabled: h1 untouched', page && env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent === 'Translated ABC (h1)');
    assert('disabled: related title untouched', relSpan.textContent === 'Translated Related');
    assert('disabled: description untouched', desc.textContent === 'Translated description');
    assert('menu command registered', env.menuCommands.some(c => /original/.test(c.label)), JSON.stringify(env.menuCommands.map(c => c.label)));
  }

  console.log('TEST 10: anti-translate enabled restores main + related titles, description, tab title');
  {
    const snippets = {
      main10: { title: 'Original Main Title', description: 'Original main description text', channelTitle: 'Chill Channel' },
      rel10: { title: 'Original Related Title', description: '', channelTitle: 'Other' },
      gone10: null
    };
    const env = makeEnv('https://www.youtube.com/watch?v=main10', {
      gmStore: {
        'ytEnhancedPlayback.youtubeDataApiKey': 'TESTKEY10',
        'ytEnhancedPlayback.originalTitlesEnabled': true
      },
      apiHandler: (url) => apiResponseFor(url, snippets)
    });
    const page = buildWatchPage(env, { title: 'Translated Main Title', durText: '12:11' });
    const rel = new El('a', 'video-title'); rel.href = 'https://www.youtube.com/watch?v=rel10';
    const relSpan = new El('span'); relSpan.textContent = 'Translated Related Title';
    rel.appendChild(relSpan); env.body.appendChild(rel);
    const gone = new El('a', 'video-title'); gone.href = 'https://www.youtube.com/watch?v=gone10';
    const goneSpan = new El('span'); goneSpan.textContent = 'Gone Video';
    gone.appendChild(goneSpan); env.body.appendChild(gone);
    const desc = new El('span'); desc.id = 'description-text'; desc.textContent = 'Translated description';
    env.body.appendChild(desc);
    env.registry.bySel['#description-text'] = desc;
    env.load();
    await sleep(1600);
    assert('enabled: API requested once-ish with key', env.allRequests().length >= 1 && env.allRequests()[0].url.includes('key=TESTKEY10'), JSON.stringify(env.allRequests().map(r => r.url)));
    assert('enabled: API url targets googleapis videos', env.allRequests().length > 0 && env.allRequests()[0].url.startsWith('https://www.googleapis.com/youtube/v3/videos?part=snippet&id='));
    assert('enabled: h1 restored to original', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent === 'Original Main Title', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent);
    assert('enabled: tab title uses original', env.document.title === 'Chill Channel — 13m - Original Main Title', env.document.title);
    assert('enabled: related title restored', relSpan.textContent === 'Original Related Title', relSpan.textContent);
    assert('enabled: missing video title left alone', goneSpan.textContent === 'Gone Video', goneSpan.textContent);
    assert('enabled: description restored (text only)', desc.textContent === 'Original main description text', desc.textContent);
    assert('enabled: request batch includes main+related+gone', env.allRequests().length > 0 && /main10/.test(env.allRequests()[0].url) && /rel10/.test(env.allRequests()[0].url), env.allRequests()[0] && env.allRequests()[0].url);
    // caching: another mutation should not refetch already-cached ids
    const before = env.allRequests().length;
    mutate();
    await sleep(700);
    assert('enabled: cached ids not refetched', env.allRequests().length === before, `${before} -> ${env.allRequests().length}`);
  }

  console.log('TEST 11: menu command prompts for key, stores it, enables; empty prompt disables');
  {
    const snippets = {
      menu11: { title: 'Original Menu Title', description: '', channelTitle: 'Chill Channel' }
    };
    const env = makeEnv('https://www.youtube.com/watch?v=menu11', {
      prompts: ['MENUKEY11'],
      apiHandler: (url) => apiResponseFor(url, snippets)
    });
    buildWatchPage(env, { title: 'Translated Menu Title' });
    env.load();
    await sleep(200);
    assert('menu: no requests before key set', env.allRequests().length === 0);
    const cmd = env.menuCommands.find(c => /original/.test(c.label));
    assert('menu: command exists', !!cmd);
    cmd.fn();
    await sleep(1200);
    assert('menu: key stored in GM', env.gmStore['ytEnhancedPlayback.youtubeDataApiKey'] === 'MENUKEY11', JSON.stringify(env.gmStore));
    assert('menu: enabled flag stored', env.gmStore['ytEnhancedPlayback.originalTitlesEnabled'] === true);
    assert('menu: request sent with entered key', env.allRequests().some(r => r.url.includes('key=MENUKEY11')), JSON.stringify(env.allRequests().map(r => r.url)));
    assert('menu: h1 restored after prompt', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent === 'Original Menu Title', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent);
    // second invocation with empty prompt disables + deletes key
    env.window.prompt = () => '';
    cmd.fn();
    await sleep(400);
    assert('menu empty prompt: key deleted', env.gmStore['ytEnhancedPlayback.youtubeDataApiKey'] === undefined, JSON.stringify(env.gmStore));
    assert('menu empty prompt: disabled', env.gmStore['ytEnhancedPlayback.originalTitlesEnabled'] === false);
  }

  console.log('TEST 12: API failure marks unavailable (no retry storm) and page features keep working');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=fail12', {
      gmStore: {
        'ytEnhancedPlayback.youtubeDataApiKey': 'BADKEY',
        'ytEnhancedPlayback.originalTitlesEnabled': true
      },
      apiHandler: () => ({ status: 400, json: { error: { message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', errors: [{ reason: 'badRequest', message: 'API key not valid. Please pass a valid API key.' }] } } })
    });
    const { video, controls } = buildWatchPage(env, { title: 'Translated Fail Title' });
    env.load();
    await sleep(1500);
    const afterFirst = env.allRequests().length;
    mutate();
    await sleep(800);
    assert('failure: exactly one attempt, no retry storm', afterFirst >= 1 && env.allRequests().length === afterFirst, `${afterFirst} -> ${env.allRequests().length}`);
    assert('failure: speed still applied', video.playbackRate === 2);
    assert('failure: button still present', controls.children.some(c => c.id === 'custom-speed-button'));
    assert('failure: page title falls back to page text', env.document.title === 'Chill Channel — 13m - Translated Fail Title', env.document.title);
  }

  console.log('TEST 13: menu-enable installs the observer (later-rendered related titles restore)');
  {
    const snippets = {
      menu13: { title: 'Original Menu13', description: '', channelTitle: 'Chill Channel' },
      rel13: { title: 'Original Rel13', description: '', channelTitle: 'Other' }
    };
    const env = makeEnv('https://www.youtube.com/watch?v=menu13', {
      prompts: ['MENUKEY13'],
      apiHandler: (url) => apiResponseFor(url, snippets)
    });
    buildWatchPage(env, { title: 'Translated Menu13' });
    env.load();
    await sleep(200);
    const cmd = env.menuCommands.find(c => /original/.test(c.label));
    cmd.fn();
    await sleep(900);
    assert('menu-enable installed observer (main restored)', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent === 'Original Menu13', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent);
    const before = env.allRequests().length;
    const rel = new El('a', 'video-title'); rel.href = 'https://www.youtube.com/watch?v=rel13';
    const relSpan = new El('span'); relSpan.textContent = 'Translated Rel13';
    rel.appendChild(relSpan); env.body.appendChild(rel);
    mutate();
    await sleep(1400);
    assert('later mutation triggers API request for new video', env.allRequests().length > before && env.allRequests().some(r => r.url.includes('rel13')), JSON.stringify(env.allRequests().map(r => r.url)));
    assert('later-rendered related title restored', relSpan.textContent === 'Original Rel13', relSpan.textContent);
  }

  console.log('TEST 14: YouTube overwriting a restored title in place is re-restored');
  {
    const snippets = {
      main14: { title: 'Original Main14', description: 'Original desc14', channelTitle: 'Chill Channel' }
    };
    const env = makeEnv('https://www.youtube.com/watch?v=main14', {
      gmStore: {
        'ytEnhancedPlayback.youtubeDataApiKey': 'KEY14',
        'ytEnhancedPlayback.originalTitlesEnabled': true
      },
      apiHandler: (url) => apiResponseFor(url, snippets)
    });
    buildWatchPage(env, { title: 'Translated Main14' });
    const desc = new El('span'); desc.id = 'description-text'; desc.textContent = 'Translated desc14';
    env.body.appendChild(desc);
    env.registry.bySel['#description-text'] = desc;
    env.load();
    await sleep(1600);
    const h1 = env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'];
    assert('prep: h1 originally restored', h1.textContent === 'Original Main14', h1.textContent);
    assert('prep: description originally restored', desc.textContent === 'Original desc14', desc.textContent);
    h1.textContent = 'Translated again by YouTube';
    desc.textContent = 'Translated desc again';
    mutate();
    await sleep(1200);
    await sleep(700); // give a second mutation cycle a chance
    mutate();
    await sleep(1200);
    assert('h1 re-restored after in-place overwrite', h1.textContent === 'Original Main14', h1.textContent);
    assert('description re-restored after in-place overwrite', desc.textContent === 'Original desc14', desc.textContent);
  }

  console.log('TEST 15: SPA nav cannot inherit stale channel name via relock (failed-fetch cache kept)');
  {
    const snippets = {
      bad15: null,
      good15: { title: 'Original Good15', description: '', channelTitle: 'Chan Two' }
    };
    const env = makeEnv('https://www.youtube.com/watch?v=bad15', {
      gmStore: {
        'ytEnhancedPlayback.youtubeDataApiKey': 'KEY15',
        'ytEnhancedPlayback.originalTitlesEnabled': true
      },
      apiHandler: (url) => apiResponseFor(url, snippets)
    });
    const page = buildWatchPage(env, { channel: 'Chan One', title: 'Translated Bad15', durText: '10:00' });
    env.load();
    await sleep(1600);
    assert('first title locked with own channel', env.document.title === 'Chan One — 10m - Translated Bad15', env.document.title);
    env.location.pathname = '/watch'; env.location.search = '?v=good15'; env.location.href = 'https://www.youtube.com/watch?v=good15';
    env.registry.bySel['#upload-info a'].textContent = 'Chan Two';
    env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent = 'Translated Good15';
    env.registry.bySel['.ytp-time-duration'].textContent = '4:00';
    env.document.title = 'Translated Good15 - YouTube';
    env.fireDocument('yt-navigate-finish');
    await sleep(1800);
    assert('second title uses new channel + original', env.document.title === 'Chan Two — 4m - Original Good15', env.document.title);
    assert('h1 restored for second video', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent === 'Original Good15', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent);
  }

  console.log('TEST 16: init retries terminate when the video never appears (bounded attempts)');
  {
    // No <video> ever: init() must exhaust its INIT_MAX_ATTEMPTS retries
    // and stop scheduling -- proven by counting setTimeout calls made by
    // the sandbox (retry timers are 500 ms). With the attempt counter
    // not advancing, this would schedule unbounded 500 ms timers.
    const env = makeEnv('https://www.youtube.com/watch?v=never16');
    let retryTimers = 0;
    const origSetTimeout = env.sandbox.setTimeout;
    env.sandbox.setTimeout = (fn, ms, ...rest) => {
      if (ms === 500) retryTimers++;
      return origSetTimeout(fn, ms, ...rest);
    };
    env.load();
    await sleep(300);
    // 20 attempts x 500 ms = 10 s of retries; wait just past that.
    await sleep(10500);
    const afterExhaustion = retryTimers;
    await sleep(1500);
    assert('init retries terminated (no new 500ms timers after exhaustion)', retryTimers === afterExhaustion && afterExhaustion > 0 && afterExhaustion <= 25, `timers=${retryTimers} afterExhaustion=${afterExhaustion}`);
    assert('page with no video ever: title untouched', env.document.title === 'Original Title - YouTube', env.document.title);
  }

  console.log('TEST 17: control-bar clicks (seek/settings/speed) do NOT release the paused-load guard');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=guard17');
    const { video } = buildWatchPage(env);
    env.load();
    await sleep(80);
    // A click on the seek bar / chrome bottom must not count as play.
    const chrome = new El('div'); chrome.className = 'ytp-chrome-bottom';
    const seek = new El('div'); seek.className = 'ytp-progress-bar';
    chrome.appendChild(seek); env.body.appendChild(chrome);
    env.fireDocument('pointerdown', { target: seek });
    video.play();
    await sleep(30);
    assert('seek-bar click did not release guard (still paused)', video.paused === true);
    // Nor a click on the speed button area inside the controls.
    const controls = env.body.querySelector('.ytp-right-controls');
    const btn = controls && controls.children.find(c => c.id === 'custom-speed-button');
    assert('prep: speed button present', !!btn);
    if (btn) env.fireDocument('pointerdown', { target: btn });
    video.play();
    await sleep(30);
    assert('speed-button click did not release guard', video.paused === true);
    // A real play click (button with a Play aria-label, no class) releases.
    const pb = new El('button'); pb.setAttribute('aria-label', 'Play (k)');
    env.body.appendChild(pb);
    env.fireDocument('pointerdown', { target: pb });
    video.play();
    await sleep(30);
    assert('play-button aria-label click releases guard', video.paused === false);
  }

  console.log('TEST 18: live stream locks title as Channel — LIVE - Title');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=live18');
    const { video } = buildWatchPage(env, { channel: 'Live Chan', title: 'Live Show', duration: Infinity, durText: 'LIVE' });
    env.load();
    await sleep(1200);
    assert('live title locked with LIVE segment', env.document.title === 'Live Chan — LIVE - Live Show', env.document.title);
  }

  console.log('TEST 19: clicking the speed button does NOT release the paused-load guard (1.0.12)');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=guard19');
    const { video, controls } = buildWatchPage(env);
    env.load();
    await sleep(80);
    const btn = controls.children.find(c => c.id === 'custom-speed-button');
    assert('prep: speed button present', !!btn);
    assert('prep: video loads paused', video.paused === true);
    // Cycle the speed (dispatches the script's own click handler).
    btn.dispatch('click', { stopPropagation() {} });
    assert('click cycled speed to 1x', video.playbackRate === 1 && btn.textContent === '1x', btn.textContent + ' ' + video.playbackRate);
    // YouTube's autoplay now calls play(): the guard must still block it,
    // even though the user "interacted" with the speed button.
    video.play();
    await sleep(30);
    assert('speed-button click did not release guard (still paused)', video.paused === true);
    // ...but the chosen speed sticks for the eventual real play.
    const pb = new El('button'); pb.className = 'ytp-play-button';
    env.body.appendChild(pb);
    env.fireDocument('pointerdown', { target: pb });
    video.play();
    await sleep(30);
    assert('real play still releases guard', video.paused === false);
    assert('chosen speed kept after real play', video.playbackRate === 1, String(video.playbackRate));
  }

  console.log('TEST 20: seeking while paused stamps ?t=; seeking while playing does not (1.0.12)');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=seek20');
    const { video } = buildWatchPage(env);
    env.load();
    await sleep(80);
    video.currentTime = 200;
    video.paused = true;
    video.dispatch('seeked');
    assert('paused seek stamps ?t=200', env.replaced.includes('https://www.youtube.com/watch?t=200&v=seek20') || env.location.search.includes('t=200'), env.location.search);
    // While playing, a seek must not churn the URL; the later pause does.
    const stampsBefore = env.replaced.length;
    video.currentTime = 300;
    video.paused = false;
    video.dispatch('seeked');
    assert('playing seek does not stamp', env.replaced.length === stampsBefore, env.location.search);
    video.paused = true;
    video.dispatch('pause');
    assert('pause after playing-seek stamps ?t=300', env.location.search.includes('t=300'), env.location.search);
    // Paused seek to t=0 / near-end keeps the existing guards.
    video.currentTime = 0;
    video.paused = true;
    const stampsAtZero = env.replaced.length;
    video.dispatch('seeked');
    assert('paused seek to t<1 does not stamp', env.replaced.length === stampsAtZero, env.location.search);
    video.currentTime = 700;
    video.ended = true;
    const stampsEnded = env.replaced.length;
    video.dispatch('seeked');
    assert('paused seek when ended does not stamp', env.replaced.length === stampsEnded, env.location.search);
  }

  console.log('TEST 21: Shift+K and Space-on-a-control do NOT release the paused-load guard (1.0.12)');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=keys21');
    const { video } = buildWatchPage(env);
    env.load();
    await sleep(80);
    // Shift+K is not the play shortcut.
    env.fireDocument('keydown', { key: 'K', target: env.body });
    video.play();
    await sleep(30);
    assert('Shift+K did not release guard (still paused)', video.paused === true);
    // Lowercase k still releases.
    env.fireDocument('keydown', { key: 'k', target: env.body });
    video.play();
    await sleep(30);
    assert('lowercase k releases guard', video.paused === false);
  }
  {
    const env = makeEnv('https://www.youtube.com/watch?v=keys21b');
    const { video } = buildWatchPage(env);
    env.load();
    await sleep(80);
    // Space with focus inside the control bar operates that control.
    const chrome = new El('div'); chrome.className = 'ytp-chrome-bottom';
    const seekBtn = new El('button'); seekBtn.className = 'ytp-progress-bar';
    chrome.appendChild(seekBtn); env.body.appendChild(chrome);
    env.fireDocument('keydown', { key: ' ', target: seekBtn });
    video.play();
    await sleep(30);
    assert('Space on control-bar control did not release guard', video.paused === true);
    // 'k' with the same focus still releases (global play shortcut).
    env.fireDocument('keydown', { key: 'k', target: seekBtn });
    video.play();
    await sleep(30);
    assert('k on control-bar control still releases guard', video.paused === false);
  }

  console.log('TEST 22: title-lock retries budget is the documented 20 x 500ms (1.0.12)');
  {
    // No channel/title ever appears: tryLockTitle must keep retrying for
    // the full MAX_ATTEMPTS budget (previously double-incremented, so it
    // only retried ~10 times / 5 s). Count the 500 ms timers the sandbox
    // schedules during the first 6 s: the old code stopped at ~10.
    const env = makeEnv('https://www.youtube.com/watch?v=title22');
    const { video } = buildWatchPage(env, { channel: '', title: '' });
    env.registry.bySel['#upload-info a'].textContent = '';
    env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent = '';
    let timers500 = 0;
    const origSetTimeout = env.sandbox.setTimeout;
    env.sandbox.setTimeout = (fn, ms, ...rest) => {
      if (ms === 500) timers500++;
      return origSetTimeout(fn, ms, ...rest);
    };
    env.load();
    await sleep(6000);
    // init succeeds immediately (video+controls exist), so 500 ms timers
    // here are title retries: ~12 by 6 s with correct +1 stepping. The
    // double-increment bug produced at most ~10 and then stopped for good.
    assert('title retries still running past 5s (budget not halved)', timers500 >= 11, `timers500=${timers500}`);
    assert('title never locked without channel/title', env.document.title === 'Original Title - YouTube', env.document.title);
  }

  console.log('TEST 23: reported 403 PERMISSION_DENIED is transient, not "invalid key" (1.0.13+)');
  {
    // Exact body Google returns when a referer-restricted key cannot be
    // validated from the request (the user's bug report).
    const env = makeEnv('https://www.youtube.com/watch?v=perm23', {
      gmStore: {
        'ytEnhancedPlayback.youtubeDataApiKey': 'WORKINGKEY23',
        'ytEnhancedPlayback.originalTitlesEnabled': true
      },
      apiHandler: () => ({ status: 403, body: JSON.stringify({ error: { code: 403, message: 'Permission denied on the service.', status: 'PERMISSION_DENIED', errors: [{ domain: 'global', reason: 'forbidden', message: 'Permission denied on the service.' }] } }) })
    });
    const { video } = buildWatchPage(env, { title: 'Translated Perm23' });
    env.load();
    await sleep(1500);
    assert('403: page-XHR request was made (visible in Network tab)', env.pageRequests.length >= 1, JSON.stringify(env.pageRequests));
    assert('403: GM fallback NOT used on HTTP error', env.gmRequests.length === 0);
    const joined = env.consoleCalls.map(c => c.args.map(String).join(' ')).join('\n');
    assert('403: [YEP] error log explains it', /\[YEP\]/.test(joined) && /Permission denied on the service/.test(joined) && /403/.test(joined), joined.slice(0, 600));
    assert('403: log does NOT claim key invalid / UNRESTRICTED', !/UNRESTRICTED/.test(joined) && !/rejected the key/.test(joined), joined.slice(0, 600));
    assert('403: API key never logged (redacted)', !joined.includes('WORKINGKEY23') && /key=\*\*\*/.test(joined), joined.slice(0, 600));
    assert('403: speed/title still work', video.playbackRate === 2 && env.document.title === 'Chill Channel — 13m - Translated Perm23', env.document.title);
    const reqsAfter403 = env.allRequests().length;
    mutate(); await sleep(700);
    assert('403: transient (backoff, no retry storm, not latched as fatal-with-alert-loop)', env.allRequests().length === reqsAfter403, `${reqsAfter403} -> ${env.allRequests().length}`);
  }

  console.log('TEST 24: timecode excludes first/last 10% bands and removes existing t there');
  {
    const env = makeEnv('https://www.youtube.com/watch?v=band24&list=PL24#frag');
    const { video } = buildWatchPage(env, { duration: 1000 });
    env.load();
    await sleep(120);

    video.currentTime = 500;
    video.dispatch('pause');
    let u = new URL(env.location.href);
    assert('middle pause stamps t=500', u.searchParams.get('t') === '500', env.location.href);

    video.currentTime = 50;
    video.dispatch('pause');
    u = new URL(env.location.href);
    assert('first 10% removes existing t and keeps other params/hash', !u.searchParams.has('t') && u.searchParams.get('v') === 'band24' && u.searchParams.get('list') === 'PL24' && u.hash === '#frag', env.location.href);

    video.currentTime = 500;
    video.dispatch('pause');
    video.currentTime = 950;
    video.paused = true;
    video.dispatch('seeked');
    u = new URL(env.location.href);
    assert('paused seek in last 10% removes existing t', !u.searchParams.has('t'), env.location.href);

    video.currentTime = 100;
    video.dispatch('pause');
    u = new URL(env.location.href);
    assert('lower boundary (10%) removes t', !u.searchParams.has('t'), env.location.href);

    video.currentTime = 200;
    video.dispatch('pause');
    const hrefWithT = env.location.href;
    const replacedAtMiddle = env.replaced.length;
    video.currentTime = 0.5;
    video.dispatch('pause');
    assert('t<1 guard still wins over band (existing t untouched)', env.location.href === hrefWithT && env.replaced.length === replacedAtMiddle && new URL(env.location.href).searchParams.get('t') === '200', env.location.href);

    video.duration = Infinity;
    video.currentTime = 20;
    video.dispatch('pause');
    u = new URL(env.location.href);
    assert('live/non-finite duration has no 10% band', u.searchParams.get('t') === '20', env.location.href);
  }

  console.log('TEST 25: fatal API failure re-enables after 10 minutes; manual reset cancels timer');
  {
    const snippets = {
      fatal25: { title: 'Original Fatal25', description: 'Desc25', channelTitle: 'Chill Channel' }
    };
    let failFatal = true;
    let fatalCalls = 0;
    const env = makeEnv('https://www.youtube.com/watch?v=fatal25', {
      gmStore: {
        'ytEnhancedPlayback.youtubeDataApiKey': 'BADKEY25',
        'ytEnhancedPlayback.originalTitlesEnabled': true
      },
      apiHandler: (url) => {
        if (failFatal) {
          fatalCalls++;
          return { status: 400, json: { error: { message: 'API key not valid. Please pass a valid API key.' } } };
        }
        return apiResponseFor(url, snippets);
      }
    });
    const timers = installFatalTimerCapture(env);
    const page = buildWatchPage(env, { title: 'Translated Fatal25' });
    env.load();
    await sleep(1500);
    assert('fatal: exactly one failed request (no immediate retry storm)', fatalCalls === 1, `fatalCalls=${fatalCalls}`);
    assert('fatal: one 10-minute re-enable timer scheduled', timers.pending().length === 1, `pending=${timers.pending().length}`);

    const requestsAtFatal = env.allRequests().length;
    mutate();
    await sleep(700);
    assert('fatal: no requests while paused during 10-minute window', env.allRequests().length === requestsAtFatal, `${requestsAtFatal} -> ${env.allRequests().length}`);
    assert('fatal: h1 still page text during window', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent === 'Translated Fatal25');

    failFatal = false;
    timers.fireLatest();
    await sleep(1200);
    assert('after 10 min: no stale timer left pending', timers.pending().length === 0, `pending=${timers.pending().length}`);
    assert('after 10 min: feature automatically retried API', env.allRequests().length > requestsAtFatal, `${requestsAtFatal} -> ${env.allRequests().length}`);
    assert('after 10 min: original title restored', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent === 'Original Fatal25', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent);
    assert('after 10 min: playback features unaffected', page.video.playbackRate === 2);
  }
  {
    const env2 = makeEnv('https://www.youtube.com/watch?v=fatal25b', {
      gmStore: {
        'ytEnhancedPlayback.youtubeDataApiKey': 'BADKEY25B',
        'ytEnhancedPlayback.originalTitlesEnabled': true
      },
      apiHandler: () => ({ status: 401, body: JSON.stringify({ error: { message: 'Unauthorized' } }) })
    });
    const timers2 = installFatalTimerCapture(env2);
    buildWatchPage(env2, { title: 'Translated Fatal25B' });
    env2.load();
    await sleep(1200);
    assert('401 fatal: 10-minute timer scheduled', timers2.pending().length === 1, `pending=${timers2.pending().length}`);

    const cmd = env2.menuCommands.find(c => /original/.test(c.label));
    env2.window.prompt = () => ''; // user disables/clears key from menu before 10 min
    cmd.fn();
    await sleep(500);
    assert('manual disable before 10 min cancels pending timer', timers2.pending().length === 0, `pending=${timers2.pending().length}`);
    assert('manual disable still clears stored key', env2.gmStore['ytEnhancedPlayback.youtubeDataApiKey'] === undefined && env2.gmStore['ytEnhancedPlayback.originalTitlesEnabled'] === false);
  }

  console.log('TEST 26: fatal API failure schedules 10-min timer; retry after timer works');
  {
    const snippets = {
      fatal26: { title: 'Original Fatal26', description: 'Desc', channelTitle: 'Chill Channel' }
    };
    let apiCalls = 0;
    const env = makeEnv('https://www.youtube.com/watch?v=fatal26', {
      gmStore: {
        'ytEnhancedPlayback.youtubeDataApiKey': 'BADKEY26',
        'ytEnhancedPlayback.originalTitlesEnabled': true
      },
      apiHandler: (url) => {
        apiCalls++;
        if (apiCalls === 1) {
          // First call: fatal 400 with API key error
          return { status: 400, json: { error: { message: 'API key not valid. Please pass a valid API key.' } } };
        } else {
          // Second call (after 10 min): success
          return apiResponseFor(url, snippets);
        }
      }
    });
    const timers = installFatalTimerCapture(env);
    buildWatchPage(env, { title: 'Translated Fatal26' });
    env.load();
    await sleep(1500);

    assert('fatal: first call 400', apiCalls === 1, `apiCalls=${apiCalls}`);
    assert('fatal: 10-minute timer scheduled', timers.pending().length === 1);

    // Fire 10-min timer; retry should work
    timers.fireLatest();
    await sleep(1200);

    assert('after 10 min: no stale timer left', timers.pending().length === 0);
    assert('after 10 min: real retry happened (second call)', apiCalls === 2, `apiCalls=${apiCalls}`);
    assert('after 10 min: original title restored', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent === 'Original Fatal26', env.registry.bySel['h1.ytd-watch-metadata yt-formatted-string'].textContent);
  }




console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
})().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
