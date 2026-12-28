// youtube-enhanced-playback.user.js
// ==UserScript==
// @name         YouTube Enhanced Playback
// @namespace    YT_Ench_Play
// @version      1.0.18
// @description  Enhance YouTube with timecode URL, 2x speed, improved title, paused load, and optional original-title restoration
// @match        *://www.youtube.com/*
// @run-at       document-start
// @updateURL    https://raw.githubusercontent.com/VeryVibed/youtube-enhanced-playback/main/youtube-enhanced-playback.user.js
// @downloadURL  https://raw.githubusercontent.com/VeryVibed/youtube-enhanced-playback/main/youtube-enhanced-playback.user.js
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM.registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      www.googleapis.com
// NOTE: original-title requests use a PAGE XMLHttpRequest first
// (like the original YoutubeAutotranslateCanceler), with
// GM_xmlhttpRequest only as a fallback. A page XHR to
// googleapis.com sends the youtube.com Referer/Origin, which is
// exactly what a browser API key restricted to *.youtube.com
// expects; Tampermonkey's background XHR sends neither, so such a
// key is rejected with HTTP 403 "Permission denied on the
// service."
// ==/UserScript==

(function () {
// Prevent two installed copies fighting over document.title/speed.
    if (window.__YT_ENHANCED_PLAYBACK_LOADED__) return;
    window.__YT_ENHANCED_PLAYBACK_LOADED__ = true;

    'use strict';



    const SPEEDS = [1, 1.5, 2];
    const DEFAULT_SPEED_INDEX = 2; // 2x
    const BUTTON_ID = 'custom-speed-button';
    const STYLE_ID = 'yt-enhanced-playback-style';
    const NAVIGATE_DEBOUNCE_MS = 300;
    const MAX_ATTEMPTS = 20;
    const INIT_MAX_ATTEMPTS = 20;
    const INIT_RETRY_MS = 500;

    // Optional anti-translate feature (no key stored = completely inert,
    // no network requests). The key/enabled flag live in GM storage.
    const YT_API_KEY_STORAGE_KEY = 'ytEnhancedPlayback.youtubeDataApiKey';
    const ANTI_TRANSLATE_ENABLED_STORAGE_KEY = 'ytEnhancedPlayback.originalTitlesEnabled';
    const YOUTUBE_DATA_API_URL = 'https://www.googleapis.com/youtube/v3/videos';
    const ANTI_TRANSLATE_API_MAX_IDS = 50; // videos.list accepts at most 50 ids
    const ANTI_TRANSLATE_CACHE_MAX = 100;
    const ANTI_TRANSLATE_SCAN_DEBOUNCE_MS = 350;

    /* ---------------- Logging ----------------
     * Every console message from this script goes through yepLog /
     * yepWarn / yepError and starts with "[YEP] " — filter the
     * console by "[YEP]" to see only this script. No bare
     * console.* call may appear anywhere else in the file.
     *
     * alertError() is the single user-facing error popup: it always
     * shows the SAME generic text ("check the console"); all actual
     * detail lives in the [YEP] console line logged just before it.
     * It is throttled (once per ERROR_ALERT_COOLDOWN_MS) so a flapping
     * network cannot stack modal dialogs. */

    const LOG_PREFIX = '[YEP] ';
    const ERROR_ALERT_TEXT =
        'YouTube Enhanced Playback: an error occurred.\n\n' +
        'Please open the browser console (F12) and look for the [YEP] log messages ' +
        'for details.';
    const ERROR_ALERT_COOLDOWN_MS = 60_000;
    let lastErrorAlertAt = 0;

    function yepLog(...args) {
        try { console.log(LOG_PREFIX, ...args); } catch (_) { /* console unavailable */ }
    }

    function yepWarn(...args) {
        try { console.warn(LOG_PREFIX, ...args); } catch (_) { /* console unavailable */ }
    }

    function yepError(...args) {
        try { console.error(LOG_PREFIX, ...args); } catch (_) { /* console unavailable */ }
    }

    // Generic popup for ANY error; disabled – no UI alert shown.
    function alertError() {
        // previously showed a generic error popup; now a no‑op.
    }

    // One-line rendering of an unknown thrown value, for log lines.
    function describeError(error) {
        if (!error) return 'unknown error';
        if (error instanceof Error) return `${error.name}: ${error.message}`;
        return String(error);
    }

    // Explain an HTTP/API failure in plain terms (all without the key).
    // Google's body is e.g. {"error":{...,"message":"API key not valid...",
    // "status":"PERMISSION_DENIED"}} or errors[0].reason =
    // 'apiKeyInvalid' | 'quotaExceeded' | 'userRateLimitExceeded'.
    function explainApiError(status, bodyText) {
        let reason = '';
        let message = '';
        try {
            const data = JSON.parse(bodyText || '');
            const err = data?.error || {};
            reason = err.errors?.[0]?.reason || err.status || '';
            message = err.message || '';
        } catch (_) { /* non-JSON body: status + snippet below still help */ }
        const snippet = String(bodyText || '').trim().slice(0, 200);
        const hintByStatus = {
            400: 'Bad request — most likely an invalid API key (Google says "API key not valid"). Re-enter the key from the Tampermonkey/Violentmonkey menu.',
            401: 'Unauthorised — the API key was rejected. Re-enter it from the userscript-manager menu.',
            403: 'Forbidden — Google reports PERMISSION_DENIED / ACCESS_DENIED ("Permission denied on the service."). This usually means the key\'s HTTP-referrer restriction could not be validated from this request (e.g. a background GM_xmlhttpRequest without a youtube.com Referer), OR the YouTube Data API v3 is not enabled for the key\'s project, OR the key\'s restrictions/APIs changed. The same key may work from a page request — check which transport was used in the request line above. It does NOT by itself prove the key is invalid.',
            404: 'Not found — the videos endpoint or ids were not found.',
            429: 'Rate limited / quota exceeded — wait and retry later; fetching pauses with backoff.',
            500: 'Google server error — transient; fetching retries with backoff.',
            502: 'Google bad gateway — transient; fetching retries with backoff.',
            503: 'Google service unavailable — transient; fetching retries with backoff.',
        };
        const hint = hintByStatus[status] ||
            (/quota/i.test(`${reason} ${message}`) ? 'Quota exceeded — fetching pauses with backoff and retries later.' :
             'Unexpected status — see the response snippet; fetching retries with backoff.');
        return {
            summary: `HTTP ${status || 'error'}${reason ? ` (${reason})` : ''}${message ? `: ${message}` : ''}`,
            hint,
            snippet,
        };
    }

    // Log a failed original-titles request in full: what was requested
    // (key REDACTED), which transport, the status, Google's reason and
    // message, a plain-English hint, and a response snippet.
    function logApiRequestFailure({ url, transport, status, bodyText, error, context }) {
        const parts = [
            'Original-title request failed' + (context ? ` (${context})` : ''),
            `transport=${transport}`,
            `method=GET`,
            `url=${redactApiKey(url)}`,
            `videoIds=${extractApiIds(url)}`,
        ];
        if (error) {
            parts.push(`error=${describeError(error)}`);
        } else {
            const { summary, hint, snippet } = explainApiError(status, bodyText);
            parts.push(`response=${summary}`);
            if (snippet) parts.push(`responseSnippet=${JSON.stringify(snippet)}`);
            parts.push(`hint: ${hint}`);
        }
        yepError(parts.join(' | '));
    }

    // Video ids requested in an API URL, for log lines (ids are fine
    // to log; the API key never is — see redactApiKey).
    function extractApiIds(url) {
        try {
            const ids = new URL(url).searchParams.get('id') || '';
            return ids ? ids.split(',').length + ' id(s): ' + ids : '(none)';
        } catch (_) {
            return '(unparseable url)';
        }
    }

    function antiTranslateFetch(cb) {
        const now = Date.now();

        // 1️⃣  If another tab is currently fetching, queue this one.
        if (antiTranslateGlobalLock) {
            antiTranslateFetchQueue = antiTranslateFetchQueue || [];
            antiTranslateFetchQueue.push(cb);
            yepLog('[antiTranslate] request queued (another tab is fetching)');
            return;
        }

        // 2️⃣  Enforce minimum interval since the last request.
        const elapsed = now - antiTranslateLastTs;
        if (elapsed < ANTI_TRANSLATE_MIN_INTERVAL) {
            const wait = ANTI_TRANSLATE_MIN_INTERVAL - elapsed;
            yepLog('[antiTranslate] throttling: waiting ' + wait + ' ms');
            antiTranslateGlobalLock = true; // hold the lock while we wait
            setTimeout(() => {
                antiTranslateGlobalLock = false;
                // after the wait we fall through to the actual request
                antiTranslateLastTs = Date.now();
                cb();
            }, wait);
            return;
        }

        // 3️⃣  Normal path – claim the lock, run the callback, release it.
        antiTranslateGlobalLock = true;
        antiTranslateLastTs = Date.now();

        try {
            cb(); // the real request (GM_xmlhttpRequest or page XHR)
        } finally {
            antiTranslateGlobalLock = false;

            // 4️⃣  Process queued request (if any) immediately after we release.
            if (antiTranslateFetchQueue.length) {
                const next = antiTranslateFetchQueue.shift();
                antiTranslateGlobalLock = true; // lock for the next queued call
                antiTranslateLastTs = Date.now(); // keep timestamp consistent
                next();
            }
        }
    }

    let antiTranslateSettingsLoaded = false;
    let antiTranslateSettingsPromise = null;
    let antiTranslateEnabled = false;
    let antiTranslateApiKey = '';
    let antiTranslateUnavailable = false; // set after a FATAL request failure (this session)
    let antiTranslateErrorTimeout = 0; // timeout ID for the 10‑minute re‑enable
    let antiTranslateGlobalLock = false;
    let antiTranslateFetchQueue = [];
    let antiTranslateLastTs = 0;
    const ANTI_TRANSLATE_MIN_INTERVAL = 1000; // ms – minimum interval between any two API calls across all tabs
    let antiTranslateRetryAt = 0; // next allowed fetch after a transient failure
    let antiTranslateFailureCount = 0; // consecutive transient failures (backoff)
    let antiTranslateFailureNotified = false; // already told the user this session
    let antiTranslateScanInFlight = false;
    let antiTranslateScanQueued = false;
    let antiTranslateObserver = null; // installed once; boot may call setup twice
    let antiTranslateGeneration = 0; // bumped on disable/key change; stale scans bail out
    const originalSnippetCache = new Map(); // videoId -> {title, description, channelTitle} | null

    let speedIndex = DEFAULT_SPEED_INDEX;

    // Locked title state (per video)
    let lockedVideoId = null;
    let lockedTitle = '';
    let lockedChannelName = '';
    let lockedVideoTitle = '';
    let pendingTitle = '';
    let pendingChecks = 0;
    let titleRetryTimer = null;
    let titleLockGeneration = 0; // bumped to invalidate stale title retries
    let observingTitle = false;

    // Videos load paused until the user explicitly plays them.
    let pausedLoadVideoId = null;
    let userInteracted = false;
    // Video the user already pressed play on, so a delayed init()
    // does not re-pause playback they explicitly started.
    let interactedVideoId = null;

    // Bumped on every genuine init(); stale retry chains bail out.
    let initGeneration = 0;

    /* ---------------- Helpers ---------------- */

    function debounce(func, wait) {
        let timeout = null;
        return function debounced(...args) {
            clearTimeout(timeout);
            timeout = setTimeout(() => func.apply(this, args), wait);
        };
    }

    function cleanText(element) {
        return element?.textContent?.trim().replace(/\s+/g, ' ') || '';
    }

    // 'v' param of the current watch page, or '' when not on /watch.
    function getVideoId() {
        if (window.location.pathname !== '/watch') return '';
        return new URLSearchParams(window.location.search).get('v') || '';
    }

    function isWatchPage() {
        return window.location.pathname === '/watch' &&
            new URLSearchParams(window.location.search).has('v') &&
            Boolean(getVideoId());
    }

    // Nearest player element YouTube's internal API lives on, if any.
    function getPlayer() {
        return document.getElementById('movie_player');
    }

    function formatSpeed(speed) {
        return `${speed}x`; // 1 -> "1x", 1.5 -> "1.5x", 2 -> "2x"
    }

    // "MM:SS" / "HH:MM:SS" -> total minutes, rounding up a partial minute.
    function convertToMinutes(timeString) {
        if (typeof timeString !== 'string') return 0;

        const parts = timeString.trim().replace(/^-/, '').split(':');
        if (parts.length < 2 || parts.length > 3) return 0;
        if (parts.some((part) => !/^\d+$/.test(part))) return 0;
        // Reject out-of-range fields, e.g. "12:99" from a half-rendered player.
        const nums = parts.map(Number);
        if (nums.slice(-2).some((n) => n > 59)) return 0;

        const totalSeconds = parts.reduce(
            (total, part) => total * 60 + Number(part),
            0
        );
        return Math.ceil(totalSeconds / 60);
    }

    function formatDuration(totalSeconds) {
        if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '';

        const seconds = Math.floor(totalSeconds);
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const secs = seconds % 60;
        const mm = String(minutes).padStart(2, '0');
        const ss = String(secs).padStart(2, '0');
        return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
    }

    /* ---------------- Locked page title ---------------- */

    function getChannelName() {
        const selectors = [
            '#upload-info a',
            'ytd-video-owner-renderer a',
            '#channel-name a',
            '#channel-name'
        ];
        for (const selector of selectors) {
            const text = cleanText(document.querySelector(selector));
            if (text) return text;
        }
        return '';
    }

    function getVideoTitle() {
        const selectors = [
            'h1.ytd-watch-metadata yt-formatted-string',
            '#title h1 yt-formatted-string',
            '#title h1',
            'h1 yt-formatted-string',
            'h1'
        ];
        for (const selector of selectors) {
            const text = cleanText(document.querySelector(selector));
            if (text) return text;
        }
        return '';
    }

    function applyLockedTitle() {
        if (lockedTitle && document.title !== lockedTitle) {
            document.title = lockedTitle;
        }
    }

    function setupTitleObserver() {
        if (observingTitle || !document.head) return;
        observingTitle = true;

        const observer = new MutationObserver(() => {
            // Only restore for the video the title was locked for;
            // after SPA navigation the old lock must not fight YouTube.
            if (lockedVideoId && getVideoId() === lockedVideoId) {
                applyLockedTitle();
            }
        });

        observer.observe(document.head, {
            subtree: true,
            characterData: true,
            childList: true
        });
    }

    function clearTitleLock() {
        lockedVideoId = null;
        lockedTitle = '';
        lockedChannelName = '';
        lockedVideoTitle = '';
        pendingTitle = '';
        pendingChecks = 0;
        titleLockGeneration += 1; // invalidate any in-flight retry chain
        clearTimeout(titleRetryTimer);
    }

    function scheduleTitleRetry(videoId, attempt, generation) {
        titleRetryTimer = setTimeout(
            () => tryLockTitle(videoId, attempt + 1, generation),
            500
        );
    }

    function tryLockTitle(videoId, attempt = 0, generation = titleLockGeneration) {
        clearTimeout(titleRetryTimer);
        titleRetryTimer = null;
        // Stale retry from a previous navigation: bail out.
        if (generation !== titleLockGeneration || getVideoId() !== videoId) return;

        if (lockedVideoId === videoId && lockedTitle) {
            applyLockedTitle();
            return;
        }

        const channelName = getChannelName();
        // Prefer the API's original title once fetched; until then the
        // page text (possibly auto-translated) is used, and the title
        // is re-locked when the original arrives (see below).
        const originalTitle = getOriginalVideoTitle(videoId) || '';
        const videoTitle = originalTitle || getVideoTitle();

        let minutes = convertToMinutes(
            document.querySelector('.ytp-time-duration')?.textContent || ''
        );
        if (!minutes) {
            minutes = convertToMinutes(
                formatDuration(document.querySelector('video')?.duration)
            );
        }

        // Live streams have no finite duration ('LIVE' in the time
        // display, Infinity metadata): lock without the minutes
        // segment instead of retrying for 10 s and never locking.
        const isLive = !minutes && (
            /live/i.test(document.querySelector('.ytp-time-duration')?.textContent || '') ||
            document.querySelector('video')?.duration === Infinity
        );

        if (!channelName || !videoTitle || (!minutes && !isLive)) {
            if (attempt < MAX_ATTEMPTS) {
                scheduleTitleRetry(videoId, attempt, generation);
            }
            return;
        }

        const candidate = isLive
            ? `${channelName} — LIVE - ${videoTitle}`
            : `${channelName} — ${minutes}m - ${videoTitle}`;

        // Require two identical reads, 500ms apart, before locking.
        if (candidate !== pendingTitle) {
            pendingTitle = candidate;
            pendingChecks = 1;
        } else {
            pendingChecks += 1;
        }

        if (pendingChecks < 2) {
            if (attempt < MAX_ATTEMPTS) {
                scheduleTitleRetry(videoId, attempt, generation);
            }
            return;
        }

        lockedVideoId = videoId;
        lockedTitle = candidate;
        lockedChannelName = channelName;
        lockedVideoTitle = videoTitle;
        pendingTitle = '';
        pendingChecks = 0;
        applyLockedTitle();
    }

    /* ---------- Original titles (anti auto-translate, opt-in) ---------- */

    // Adapted from YoutubeAutotranslateCanceler (MIT, Pierre Couy /
    // adriaan1313): fetch each video's original snippet via the YouTube
    // Data API and put the original title/description back wherever
    // YouTube shows an auto-translated one. Unlike the original this
    // is opt-in (no key stored => no requests at all), has no polling
    // (observer/debounce driven), skips text we wrote ourselves, and
    // never touches the page title behind the title lock's back.

    function gmGetValue(key, fallback) {
        return new Promise((resolve) => {
            try {
                const getter = window.GM?.getValue || (typeof GM_getValue === 'function' ? GM_getValue : null);
                if (!getter) { resolve(fallback); return; }
                const result = getter.call(window.GM || null, key, fallback);
                if (result && typeof result.then === 'function') {
                    result.then((value) => resolve(value ?? fallback),
                        () => resolve(fallback));
                } else {
                    resolve(result ?? fallback);
                }
            } catch (_) {
                resolve(fallback);
            }
        });
    }

    function gmSetValue(key, value) {
        return new Promise((resolve) => {
            try {
                const setter = window.GM?.setValue || (typeof GM_setValue === 'function' ? GM_setValue : null);
                if (!setter) { resolve(false); return; }
                const result = setter.call(window.GM || null, key, value);
                if (result && typeof result.then === 'function') {
                    result.then(() => resolve(true), () => resolve(false));
                } else {
                    resolve(true);
                }
            } catch (_) {
                resolve(false);
            }
        });
    }

    function gmDeleteValue(key) {
        return new Promise((resolve) => {
            try {
                const deleter = window.GM?.deleteValue || (typeof GM_deleteValue === 'function' ? GM_deleteValue : null);
                if (!deleter) { resolve(false); return; }
                const result = deleter.call(window.GM || null, key);
                if (result && typeof result.then === 'function') {
                    result.then(() => resolve(true), () => resolve(false));
                } else {
                    resolve(true);
                }
            } catch (_) {
                resolve(false);
            }
        });
    }

    // Settings load lazily so the menu command is registered even when
    // GM storage is unavailable/empty; nothing fetches until a key exists.
    // In-flight waits share one promise: the loaded-flag is only set once
    // values are actually assigned, otherwise a concurrent caller that
    // flips the flag early would read stale (empty) settings.
    function loadAntiTranslateSettings() {
        if (antiTranslateSettingsLoaded) return Promise.resolve();
        if (!antiTranslateSettingsPromise) {
            antiTranslateSettingsPromise = (async () => {
                const [storedKey, storedEnabled] = await Promise.all([
                    gmGetValue(YT_API_KEY_STORAGE_KEY, ''),
                    gmGetValue(ANTI_TRANSLATE_ENABLED_STORAGE_KEY, false)
                ]);
                antiTranslateApiKey = typeof storedKey === 'string' ? storedKey.trim() : '';
                antiTranslateEnabled = storedEnabled === true && Boolean(antiTranslateApiKey);
                antiTranslateSettingsLoaded = true;
            })().catch(() => {
                antiTranslateSettingsLoaded = true;
            });
        }
        return antiTranslateSettingsPromise;
    }

    function isAntiTranslateActive() {
        return antiTranslateEnabled && Boolean(antiTranslateApiKey) && !antiTranslateUnavailable;
    }

    function getOriginalSnippet(videoId) {
        if (!videoId || !originalSnippetCache.has(videoId)) return null;
        return originalSnippetCache.get(videoId);
    }

    function getOriginalVideoTitle(videoId) {
        return getOriginalSnippet(videoId)?.title || '';
    }

    function rememberOriginalSnippet(videoId, snippet) {
        if (!videoId) return;
        originalSnippetCache.set(videoId, snippet);
        while (originalSnippetCache.size > ANTI_TRANSLATE_CACHE_MAX) {
            const oldest = originalSnippetCache.keys().next().value;
            if (oldest === undefined) break;
            originalSnippetCache.delete(oldest);
        }
    }

    function normalizeForComparison(text) {
        return String(text || '').trim().replace(/\s+/g, ' ');
    }

    function textsMatch(a, b) {
        return normalizeForComparison(a) === normalizeForComparison(b);
    }

    // ---- fetching (GM_xmlhttpRequest; no network without opt-in) ----

    // ---- API failure handling (users get feedback, fetches recover) ----

    // Short, loggable description of an API failure without the key:
    // Google's body is e.g. {"error":{...,"message":"API key not valid...",
    // "status":"PERMISSION_DENIED"}} or errors[0].reason =
    // 'apiKeyInvalid' | 'quotaExceeded' | 'userRateLimitExceeded'.
    // Backwards-compatible one-liner (used in log contexts that only
    // need the short form); full explanation is explainApiError above.
    function describeApiError(status, bodyText) {
        return explainApiError(status, bodyText).summary;
    }

    function isFatalApiFailure(status, bodyText) {
        // 400 with an API-key-invalid body, or 401: bad key — retrying
        // won't fix these until the key changes.
        // Everything else (429 quota, 5xx, network, timeout) is
        // transient and must NOT latch the feature off for the session.
        //
        // 403 PERMISSION_DENIED ("Permission denied on the service.",
        // reason=ACCESS_DENIED) is deliberately NOT fatal: Google
        // returns it when a browser-API-key restriction cannot be
        // validated from the request (no youtube.com Referer/Origin —
        // e.g. a background GM_xmlhttpRequest), which says nothing
        // about the key itself; the same key works from a page XHR.
        // Treating it as fatal also produced the misleading
        // "create an UNRESTRICTED key" alert for working keys.
        if (status === 400) return /api[_ ]key/i.test(bodyText || '');
        return status === 401;
    }

    function markAntiTranslateUnavailable(reason, { silent = false } = {}) {
        antiTranslateUnavailable = true;
        // Schedule re‑enable after 10 minutes (600 000 ms) unless a new error occurs sooner.
        clearTimeout(antiTranslateErrorTimeout);
        antiTranslateErrorTimeout = setTimeout(() => {
            antiTranslateUnavailable = false;
            antiTranslateErrorTimeout = 0;
            yepWarn('Original titles re‑enabled after 10‑minute timeout.');
        }, 600_000);
        yepError(
            'Original titles unavailable: ' + reason +
            ' The feature is disabled for this session. Check the key' +
            ' (YouTube Data API v3 enabled) via the userscript-manager' +
            ' menu, then reload the page.'
        );
        if (!silent && !antiTranslateFailureNotified) {
            antiTranslateFailureNotified = true;
            // // alertError(); // removed // popup removed – no UI alert shown
        }
    }

    function noteTransientFailure() {
        // Back off exponentially (30s, 60s, ...) so a quota/5xx blip
        // recovers on its own instead of disabling the feature.
        antiTranslateFailureCount += 1;
        const backoffMs = Math.min(30_000 * 2 ** (antiTranslateFailureCount - 1), 5 * 60_000);
        antiTranslateRetryAt = Date.now() + backoffMs;
        yepWarn(
            `Original-title request failed; retrying in ${Math.round(backoffMs / 1000)}s ` +
            `(consecutive failures: ${antiTranslateFailureCount}).`
        );
        // alertError(); // removed
    }

    // Page XHR first — exactly like the original
    // YoutubeAutotranslateCanceler (AntiTranslate.user.js), whose
    // `new XMLHttpRequest()` carries the youtube.com Referer/Origin
    // that a browser API key restricted to *.youtube.com requires.
    // A background GM_xmlhttpRequest sends neither header, so Google
    // rejects a referer-restricted (but perfectly working) key with
    // 403 "Permission denied on the service." (verified live: a
    // missing/unvalidated key yields precisely that body, while a
    // genuinely invalid key yields 400 "API key not valid."). Page
    // XHR is also why the request shows up in the Network tab.
    // googleapis.com allows CORS from youtube.com
    // (Access-Control-Allow-Origin: https://www.youtube.com), so this
    // is not blocked by the same-origin policy. GM_xmlhttpRequest is
    // only a fallback (with an explicit youtube.com Referer, which
    // managers pass through) if the page XHR throws synchronously.
    function pageXmlHttpRequest(url, timeoutMs) {
        return new Promise((resolve, reject) => {
            try {
                const xhr = new XMLHttpRequest();
                xhr.open('GET', url, true);
                xhr.timeout = timeoutMs || 15000;
                xhr.onload = () => resolve({ status: xhr.status, responseText: xhr.responseText });
                xhr.onerror = () => reject(new Error('XMLHttpRequest failed'));
                xhr.ontimeout = () => reject(new Error('XMLHttpRequest timed out'));
                xhr.send();
            } catch (error) {
                reject(error instanceof Error ? error : new Error(String(error)));
            }
        });
    }

    function gmXmlHttpRequest(details) {
        return new Promise((resolve, reject) => {
            try {
                if (typeof window.GM_xmlhttpRequest === 'function') {
                    window.GM_xmlhttpRequest({
                        ...details,
                        onload: (response) => resolve(response),
                        onerror: (error) => reject(error instanceof Error ? error : new Error('GM_xmlhttpRequest failed')),
                        ontimeout: () => reject(new Error('GM_xmlhttpRequest timed out'))
                    });
                    return;
                }
                if (typeof GM_xmlhttpRequest === 'function') {
                    GM_xmlhttpRequest({
                        ...details,
                        onload: (response) => resolve(response),
                        onerror: (error) => reject(error instanceof Error ? error : new Error('GM_xmlhttpRequest failed')),
                        ontimeout: () => reject(new Error('GM_xmlhttpRequest timed out'))
                    });
                    return;
                }
                reject(new Error('GM_xmlhttpRequest is not available'));
            } catch (error) {
                reject(error instanceof Error ? error : new Error(String(error)));
            }
        });
    }

    // Never embed the API key in a URL we might log: redact ?key=...
    function redactApiKey(url) {
        return String(url || '').replace(/([?&]key=)[^&]*/i, '$1***');
    }

    async function requestOriginalSnippets(url, timeoutMs) {
        try {
            return await pageXmlHttpRequest(url, timeoutMs);
        } catch (pageError) {
            // Page XHR unavailable/blocked: fall back to the background
            // request, explicitly carrying the page Referer a
            // youtube.com-restricted browser key requires.
            yepWarn(
                'Page XMLHttpRequest failed (' + describeError(pageError) + '); ' +
                'retrying via GM_xmlhttpRequest with a youtube.com Referer. ' +
                `url=${redactApiKey(url)} | videoIds=${extractApiIds(url)}`
            );
            try {
                return await gmXmlHttpRequest({
                    method: 'GET',
                    url,
                    timeout: timeoutMs || 15000,
                    headers: { Referer: 'https://www.youtube.com/' }
                });
            } catch (gmError) {
                // Surface the GM error: it is the most informative one.
                logApiRequestFailure({
                    url,
                    transport: 'page XHR then GM_xmlhttpRequest (both failed)',
                    error: gmError,
                    context: `page XHR also failed: ${describeError(pageError)}`,
                });
                // alertError(); // removed
                throw gmError;
            }
        }
    }

    async function fetchOriginalSnippets(ids) {
        const uniqueIds = [...new Set(ids.filter(Boolean))];
        if (!uniqueIds.length || !isAntiTranslateActive()) return { ok: false, transient: false };
        if (Date.now() < antiTranslateRetryAt) return { ok: false, transient: true };

        const generation = antiTranslateGeneration;
        const missing = uniqueIds.filter((id) => !originalSnippetCache.has(id));
        if (!missing.length) return { ok: true, transient: false };

        const batches = [];
        for (let i = 0; i < missing.length; i += ANTI_TRANSLATE_API_MAX_IDS) {
            batches.push(missing.slice(i, i + ANTI_TRANSLATE_API_MAX_IDS));
        }

        for (const batch of batches) {
            if (generation !== antiTranslateGeneration || !isAntiTranslateActive()) return { ok: false, transient: false };

            const url = `${YOUTUBE_DATA_API_URL}?part=snippet&id=${encodeURIComponent(batch.join(','))}&key=${encodeURIComponent(antiTranslateApiKey)}`;
            let responseText = '';
            let status = 0;
            try {
                const response = await requestOriginalSnippets(url, 15000);
                responseText = typeof response?.responseText === 'string' ? response.responseText : '';
                status = Number(response?.status) || 0;
                if (status < 200 || status >= 300) {
                    // Full request/response detail in the console
                    // (key redacted); the popup itself stays generic.
                    logApiRequestFailure({
                        url,
                        transport: 'page XHR',
                        status,
                        bodyText: responseText,
                    });
                    const fatal = isFatalApiFailure(status, responseText);
                    if (fatal) {
                        markAntiTranslateUnavailable(
                            `YouTube Data API rejected the key (${describeApiError(status, responseText)}).`
                        );
                    } else {
                        noteTransientFailure();
                    }
                    return { ok: false, transient: !fatal };
                }
            } catch (requestError) {
                // Network/timeout (already logged in full by
                // requestOriginalSnippets if both transports failed).
                if (!antiTranslateUnavailable) {
                    yepError(
                        'Original-title request failed (network/transport): ' +
                        describeError(requestError) +
                        ` | url=${redactApiKey(url)} | videoIds=${extractApiIds(url)}`
                    );
                }
                // Network/timeout/transient: back off and retry later
                // instead of latching the feature off for the session.
                noteTransientFailure();
                return { ok: false, transient: true };
            }

            if (generation !== antiTranslateGeneration) return { ok: false, transient: false };

            let data = null;
            try { data = JSON.parse(responseText); } catch (_) { data = null; }
            if (!data || data.kind !== 'youtube#videoListResponse' || !Array.isArray(data.items)) {
                yepError(
                    'Original-title request returned an unexpected response ' +
                    `(HTTP ${status}): expected kind "youtube#videoListResponse" with an items array. ` +
                    `url=${redactApiKey(url)} | videoIds=${extractApiIds(url)} | ` +
                    `responseSnippet=${JSON.stringify(String(responseText || '').trim().slice(0, 200))}`
                );
                // alertError(); // removed
                noteTransientFailure();
                return { ok: false, transient: true };
            }
            antiTranslateFailureCount = 0;
            antiTranslateRetryAt = 0;

            const found = new Set();
            for (const item of data.items) {
                const id = typeof item?.id === 'string' ? item.id : '';
                const snippet = item?.snippet || {};
                if (!id) continue;
                found.add(id);
                rememberOriginalSnippet(id, {
                    title: typeof snippet.title === 'string' ? snippet.title : '',
                    description: typeof snippet.description === 'string' ? snippet.description : '',
                    channelTitle: typeof snippet.channelTitle === 'string' ? snippet.channelTitle : ''
                });
            }
            // Videos the API did not return (deleted/private): cache the
            // miss so we never re-request them in this session.
            for (const id of batch) {
                if (!found.has(id)) rememberOriginalSnippet(id, null);
            }
        }
        return { ok: true, transient: false };
    }

    // ---- restoring text on the page ----

    function findTitleTextElement(link) {
        if (!link) return null;
        if (link.classList?.contains?.('ytd-playlist-panel-video-renderer')) {
            return link.querySelector?.('#video-title') || null;
        }
        return link.querySelector?.('yt-formatted-string, span') || link;
    }

    function restoreTitleElement(link) {
        const originalTitle = getOriginalVideoTitle(extractVideoIdFromHref(link?.href || link?.getAttribute?.('href') || ''));
        if (!originalTitle) return false;

        const target = findTitleTextElement(link);
        if (!target) return false;
        const current = target.textContent || '';
        // Marker check must not come first on its own: YouTube can
        // overwrite text in place, leaving a stale marker for the
        // original title that would otherwise skip re-restoring.
        if (target.dataset.ytEnhancedOriginalTitle === originalTitle &&
            textsMatch(current, originalTitle)) return false;
        if (!current.trim() || textsMatch(current, originalTitle)) {
            target.dataset.ytEnhancedOriginalTitle = originalTitle;
            return false;
        }
        target.textContent = originalTitle;
        target.dataset.ytEnhancedOriginalTitle = originalTitle;
        return true;
    }

    function extractVideoIdFromHref(href) {
        if (!href) return '';
        try {
            const url = new URL(href, window.location.href);
            const fromQuery = url.searchParams.get('v');
            if (fromQuery) return fromQuery;
            const shortsMatch = url.pathname.match(/^\/shorts\/([^/?#]+)/);
            if (shortsMatch) return shortsMatch[1];
        } catch (_) {
            const match = String(href).match(/[?&]v=([^&#]+)/) || String(href).match(/\/shorts\/([^/?&#]+)/);
            if (match) return match[1];
        }
        return '';
    }

    function collectAntiTranslateTitleLinks() {
        const links = [];
        const seen = new Set();
        const add = (el) => {
            if (el && !seen.has(el)) { seen.add(el); links.push(el); }
        };

        document.querySelectorAll?.(
            'a#video-title-link, a#video-title, a.yt-lockup-metadata-view-model-wiz__title, ' +
            'a.ytLockupMetadataViewModelTitle, a.yt-lockup-metadata-view-model__title'
        )?.forEach?.(add);
        document.querySelectorAll?.('a[id="video-title"], a[id="video-title-link"]')?.forEach?.(add);
        document.querySelectorAll?.('#video-title, .ytp-videowall-still-info-title, .ytp-modern-videowall-still-info-title')?.forEach?.(add);
        document.querySelectorAll?.('ytd-structured-description-video-lockup-renderer #title')?.forEach?.(add);

        return links.filter((link) => {
            const href = link?.href || link?.getAttribute?.('href') || '';
            if (!extractVideoIdFromHref(href) && !link?.closest?.('a')) return false;
            if (href.includes('/clip/')) return false;
            if (link.classList?.contains?.('ytd-video-preview')) return false;
            return true;
        });
    }

    function restoreMainVideoTitleOnPage() {
        if (!isWatchPage()) return;
        const videoId = getVideoId();
        const originalTitle = getOriginalVideoTitle(videoId);
        if (!originalTitle) return;

        const titleElement = document.querySelector(
            'h1.ytd-watch-metadata yt-formatted-string, #title h1 yt-formatted-string, #title h1, h1 yt-formatted-string'
        );
        if (titleElement && titleElement.textContent?.trim() &&
            !textsMatch(titleElement.textContent, originalTitle)) {
            titleElement.textContent = originalTitle;
            titleElement.dataset.ytEnhancedOriginalTitle = originalTitle;
        }

        const fullscreenTitle = document.querySelector('.ytp-title-link');
        if (fullscreenTitle && fullscreenTitle.textContent?.trim() &&
            !textsMatch(fullscreenTitle.textContent, originalTitle)) {
            fullscreenTitle.textContent = originalTitle;
        }
    }

    function relockTitleWithOriginal(videoId) {
        if (!videoId || !isWatchPage() || getVideoId() !== videoId) return;
        const originalTitle = getOriginalVideoTitle(videoId);
        if (!originalTitle) return;

        const channelName = lockedChannelName || getChannelName();
        if (!channelName) return;

        let minutes = convertToMinutes(
            document.querySelector('.ytp-time-duration')?.textContent || ''
        );
        if (!minutes) {
            minutes = convertToMinutes(
                formatDuration(document.querySelector('video')?.duration)
            );
        }
        // Live streams: minutes stay 0 here; mirror tryLockTitle.
        const isLive = !minutes && (
            /live/i.test(document.querySelector('.ytp-time-duration')?.textContent || '') ||
            document.querySelector('video')?.duration === Infinity
        );
        if (!minutes && !isLive) return;

        const candidate = isLive
            ? `${channelName} — LIVE - ${originalTitle}`
            : `${channelName} — ${minutes}m - ${originalTitle}`;
        if (lockedVideoId === videoId && textsMatch(lockedVideoTitle, originalTitle)) {
            if (lockedTitle !== candidate) {
                lockedTitle = candidate;
                applyLockedTitle();
            }
            applyLockedTitle();
            setupTitleObserver();
            return;
        }

        lockedVideoId = videoId;
        lockedChannelName = channelName;
        lockedVideoTitle = originalTitle;
        lockedTitle = candidate;
        applyLockedTitle();
        setupTitleObserver();
    }

    // Description restore. Deliberately text-only (no innerHTML/linkify):
    // writing API text as HTML would be an XSS footgun and may be
    // blocked by Trusted Types. Only the visible text is restored.
    function restoreDescriptionText(element, originalDescription) {
        if (!element || !originalDescription) return false;
        const current = element.textContent || '';
        if (!current.trim()) return false;
        // As with titles: a stale marker after an in-place overwrite
        // must not skip re-restoring.
        if (element.dataset.ytEnhancedOriginalDescription === originalDescription &&
            textsMatch(current, originalDescription)) return false;
        if (textsMatch(current, originalDescription)) {
            element.dataset.ytEnhancedOriginalDescription = originalDescription;
            return false;
        }
        element.textContent = originalDescription;
        element.dataset.ytEnhancedOriginalDescription = originalDescription;
        return true;
    }

    function restoreMainVideoDescription() {
        if (!isWatchPage()) return;
        const snippet = getOriginalSnippet(getVideoId());
        if (!snippet?.description) return;

        const selectors = [
            '#description-text',
            '#expanded yt-attributed-string > span',
            '#snippet yt-attributed-string > span',
            '#description yt-attributed-string > span'
        ];
        for (const selector of selectors) {
            const el = document.querySelector(selector);
            if (el) restoreDescriptionText(el, snippet.description);
        }
    }

    function restoreReferencedDescriptions() {
        document.querySelectorAll?.('#description-text')?.forEach?.((descriptionEl) => {
            const anchor = descriptionEl.parentElement?.querySelector?.('a');
            const videoId = extractVideoIdFromHref(anchor?.href || anchor?.getAttribute?.('href') || '');
            if (!videoId) return;
            restoreDescriptionText(descriptionEl, getOriginalSnippet(videoId)?.description || '');
        });
    }

    function applyOriginalTexts() {
        if (!isAntiTranslateActive()) return;
        for (const link of collectAntiTranslateTitleLinks()) restoreTitleElement(link);
        restoreMainVideoTitleOnPage();
        restoreMainVideoDescription();
        restoreReferencedDescriptions();
    }

    // Throttled (not debounced): YouTube mutates constantly, and a
    // trailing debounce reset by every mutation could starve the scan
    // indefinitely. One pending timer max; the scan reads current DOM.
    let antiTranslateScanTimer = null;

    function queueAntiTranslateScan() {
        if (antiTranslateScanTimer) return;
        if (antiTranslateSettingsLoaded && !isAntiTranslateActive()) return;
        antiTranslateScanTimer = setTimeout(() => {
            antiTranslateScanTimer = null;
            scanForOriginalTitles().catch((scanError) => {
                yepWarn('Original-title scan failed (continuing without it): ' + describeError(scanError));
            });
        }, ANTI_TRANSLATE_SCAN_DEBOUNCE_MS);
    }

    async function scanForOriginalTitles() {
        if (antiTranslateScanInFlight) {
            antiTranslateScanQueued = true;
            return;
        }
        antiTranslateScanInFlight = true;
        const generation = antiTranslateGeneration;
        try {
            await loadAntiTranslateSettings();
            if (!isAntiTranslateActive()) return;
            if (generation !== antiTranslateGeneration || !isAntiTranslateActive()) return;

            const ids = new Set();
            if (isWatchPage()) ids.add(getVideoId());

            for (const link of collectAntiTranslateTitleLinks()) {
                const anchor = link.tagName === 'A' ? link : link.closest?.('a');
                const href = anchor?.href || anchor?.getAttribute?.('href') || '';
                const id = extractVideoIdFromHref(href);
                if (id) ids.add(id);
            }

            const missing = [...ids].filter((id) => id && !originalSnippetCache.has(id));
            if (missing.length) await fetchOriginalSnippets(missing);
            if (generation !== antiTranslateGeneration || !isAntiTranslateActive()) return;

            applyOriginalTexts();

            if (isWatchPage()) {
                relockTitleWithOriginal(getVideoId());
                restoreMainVideoTitleOnPage();
                restoreMainVideoDescription();
            }
        } catch (scanError) {
            // Fail soft: anti-translate must never break playback features.
            yepWarn('Original-title scan failed (continuing without it): ' + describeError(scanError));
        } finally {
            antiTranslateScanInFlight = false;
            if (antiTranslateScanQueued) {
                antiTranslateScanQueued = false;
                queueAntiTranslateScan();
            }
        }
    }

    function setupAntiTranslateObserver() {
        if (antiTranslateObserver) return;
        const root = document.body || document.documentElement;
        if (!root || typeof MutationObserver !== 'function') return;
        antiTranslateObserver = new MutationObserver(() => queueAntiTranslateScan());
        antiTranslateObserver.observe(root, { childList: true, subtree: true, characterData: true });
    }

    function setAntiTranslateEnabled(enabled) {
        antiTranslateEnabled = Boolean(enabled && antiTranslateApiKey);
        antiTranslateUnavailable = false;
        if (antiTranslateEnabled) {
            // Enabling via the menu must install the observer too;
            // otherwise only links in the DOM at this instant restore
            // and later-rendered pages stay translated.
            setupAntiTranslateObserver();
            queueAntiTranslateScan();
        }
    }

    async function promptForApiKey() {
        const instructions = [
            'Optional: restore original (untranslated) video titles.',
            '',
            'Paste your own YouTube Data API v3 key and press OK, or leave empty / Cancel to disable.',
            'Get a key: https://developers.google.com/youtube/v3/getting-started',
            'Enable "YouTube Data API v3" for the project, then create an API key.',
            '',
            'The key is stored only in your userscript manager storage on this device.',
            'It is sent only to www.googleapis.com.'
        ].join('\n');
        let entered = '';
        try {
            entered = window.prompt(instructions, antiTranslateApiKey || '') || '';
        } catch (_) {
            entered = '';
        }
        entered = String(entered || '').trim();

        if (!entered) {
            bumpAntiTranslateGeneration();
            antiTranslateApiKey = '';
            antiTranslateEnabled = false;
            antiTranslateUnavailable = false;
            await gmDeleteValue(YT_API_KEY_STORAGE_KEY);
            await gmSetValue(ANTI_TRANSLATE_ENABLED_STORAGE_KEY, false);
            queueAntiTranslateScan();
            return;
        }

        antiTranslateApiKey = entered;
        antiTranslateEnabled = true;
        antiTranslateUnavailable = false;
        bumpAntiTranslateGeneration();
        await gmSetValue(YT_API_KEY_STORAGE_KEY, entered);
        await gmSetValue(ANTI_TRANSLATE_ENABLED_STORAGE_KEY, true);
        setupAntiTranslateObserver();
        queueAntiTranslateScan();
    }

    function bumpAntiTranslateGeneration() {
        antiTranslateGeneration += 1;
    }

    async function toggleAntiTranslate() {
        await loadAntiTranslateSettings();
        if (!antiTranslateEnabled && antiTranslateApiKey) {
            setAntiTranslateEnabled(true);
            await gmSetValue(ANTI_TRANSLATE_ENABLED_STORAGE_KEY, true);
            return;
        }
        // Enabled (turning off) or no key yet (collecting one): prompt.
        // An empty/cancelled prompt clears the stored key and disables.
        await promptForApiKey();
    }

    function registerAntiTranslateMenuCommand() {
        const register = window.GM?.registerMenuCommand ||
            (typeof GM_registerMenuCommand === 'function' ? GM_registerMenuCommand : null);
        if (!register) return;
        try {
            register.call(window.GM || null,
                'YouTube Enhanced Playback: toggle original (untranslated) titles',
                () => {
                    toggleAntiTranslate().catch((menuError) => {
                        yepError(
                            'Failed to toggle original titles from the menu: ' +
                            describeError(menuError)
                        );
                        // alertError(); // removed
                    });
                });
        } catch (menuError) {
            // Menu registration is best-effort only.
            yepWarn('Could not register the original-titles menu command: ' + describeError(menuError));
        }
    }

    /* ---------------- Speed button (vertically centered) ---------------- */

    function ensureButtonStyles() {
        if (document.getElementById(STYLE_ID)) return;

        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            #${BUTTON_ID} {
                display: inline-flex !important;
                align-items: center !important;
                justify-content: center !important;
                align-self: center !important;
                box-sizing: border-box !important;
                height: 100% !important;
                min-height: 40px !important;
                width: auto !important;
                min-width: 48px !important;
                margin: 0 4px 0 0 !important;
                padding: 0 8px !important;
                color: #fff !important;
                background: transparent !important;
                border: none !important;
                font-family: inherit !important;
                font-size: 13px !important;
                font-weight: 500 !important;
                line-height: 1 !important;
                vertical-align: middle !important;
                cursor: pointer !important;
                white-space: nowrap !important;
            }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    function applySpeed(video) {
        if (!video) return;
        video.playbackRate = SPEEDS[speedIndex];
        // Also set defaultPlaybackRate so a fresh <video> element or a
        // new source YouTube injects inherits the speed.
        video.defaultPlaybackRate = SPEEDS[speedIndex];
        // Drive the API a fresh element does not get from the property
        // set alone; YouTube lets the API win over the raw property.
        const player = getPlayer();
        if (player && player.setPlaybackRate) player.setPlaybackRate(SPEEDS[speedIndex]);
    }

    function syncButtonLabel(button) {
        const label = formatSpeed(SPEEDS[speedIndex]);
        button.textContent = label;
        button.title = `Playback speed: ${label}`;
        button.setAttribute('aria-label', `Playback speed: ${label}`);
    }

    function ensureSpeedButton() {
        const controls = document.querySelector('.ytp-right-controls');
        if (!controls) return false;

        ensureButtonStyles();

        let button = document.getElementById(BUTTON_ID);
        if (!button) {
            button = document.createElement('button');
            button.id = BUTTON_ID;
            button.className = 'ytp-button';
            button.type = 'button';
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                // Cycling speed is NOT a play press: like seek/settings
                // clicks (TEST 17), it must not release the paused-load
                // guard, or YouTube's next autoplay source-swap for this
                // video would play through unchecked. The speed is still
                // applied below, so the eventual user play runs at it.
                speedIndex = (speedIndex + 1) % SPEEDS.length;
                // Re-query: never capture a <video> node YouTube may replace.
                applySpeed(document.querySelector('video'));
                syncButtonLabel(button);
                // Drop focus so Space toggles play, not re-clicks us.
                button.blur();
            });
        }

        if (button.parentElement !== controls || controls.firstChild !== button) {
            controls.insertBefore(button, controls.firstChild);
        }
        syncButtonLabel(button);
        return true;
    }

    /* ---------------- Per-video listeners (added once) ---------------- */

    // Shared pause/seek timecode stamping. `video` is the element whose
    // position to stamp; all guards live here so onPause and the
    // paused-seek handler cannot drift apart.
    function stampTimecode(video) {
        if (!video || !Number.isFinite(video.currentTime)) return;
        // Don't stamp t=0 (pause fired while a fresh source loads);
        // that would clobber a shared ?t= deep link.
        if (video.currentTime < 1) return;
        // Don't stamp the ended state onto the URL either.
        if (video.ended) return;
        // This listener sits on a <video> YouTube reuses across SPA
        // navigations; after leaving /watch the old video's pause must
        // not stamp its time onto the new page's URL.
        if (!isWatchPage()) return;
        if (video.dataset.ytBoundVideoId &&
            video.dataset.ytBoundVideoId !== getVideoId()) return;

        const url = new URL(window.location.href); // preserves v, list, hash, etc.
        const duration = video.duration;
        const lower = Number.isFinite(duration) && duration > 0 ? duration * 0.1 : 0;
        const upper = Number.isFinite(duration) && duration > 0 ? duration * 0.9 : Infinity;
        // Exclude first 10% and last 10% of video from timecode stamping.
        if (duration > 0 && (video.currentTime <= lower || video.currentTime >= upper)) {
            url.searchParams.delete('t');
            window.history.replaceState(null, '', url.toString());
            return;
        }
        url.searchParams.set('t', String(Math.floor(video.currentTime)));
        window.history.replaceState(null, '', url.toString());
    }

    function onPause(event) {
        stampTimecode(event.currentTarget);
    }

    // Seeking while paused fires 'seeked' but no 'pause', so without
    // this the copied URL keeps the pre-seek position even though the
    // user is looking at the new frame. Only stamp when paused: while
    // playing, the following pause stamps the then-current position,
    // and stamping every seek would churn the URL mid-playback.
    function onSeeked(event) {
        const video = event.currentTarget;
        if (!video || !video.paused) return;
        stampTimecode(video);
    }

    function onAutoplayPlay(event) {
        yepLog('[onAutoplayPlay] entered', { userInteracted, interactedVideoId, getVideoId(), pausedLoadVideoId });
        // If the user has explicitly interacted (clicked play or pressed
        // Space/'K'), honour that and do NOT block/pause the video.
        if (userInteracted) {
            yepLog('[onAutoplayPlay] returning early: userInteracted=true');
            return;
        }
        const video = event.currentTarget;
        yepLog('[onAutoplayPlay] userInteracted=false, checking interactedVideoId');
        // Additionally, if the user just interacted with this specific
        // video ID, do not block – they may have clicked play during
        // the startup window and the delayed init must not re-pause.
        if (interactedVideoId && getVideoId() === interactedVideoId) {
            yepLog('[onAutoplayPlay] returning early: interactedVideoId matches');
            return;
        }
        // If pausedLoadVideoId is null or mismatched, there's nothing to pause
        if (!pausedLoadVideoId || getVideoId() !== pausedLoadVideoId) {
            yepLog('[onAutoplayPlay] returning early: pausedLoadVideoId null or mismatched');
            return;
        }
        yepLog('[onAutoplayPlay] proceeding to pause video');
        // Block YouTube's autoplay call. A real user click clears
        // this flag first (see listeners registered below), and
        // YouTube sometimes fires 'play' from its own
        // play-button handler behind such a click — so the pause
        // is deferred one tick and re-checked: if the user
        // interacted in between, the play is honoured.
        const guardFor = pausedLoadVideoId;
        setTimeout(() => {
            yepLog('[onAutoplayPlay setTimeout] guardFor=' + guardFor + ', pausedLoadVideoId=' + pausedLoadVideoId + ', getVideoId=' + getVideoId());
            if (guardFor === pausedLoadVideoId && getVideoId() === pausedLoadVideoId) {
                yepLog('[onAutoplayPlay setTimeout] pausing video');
                video.pause();
            } else {
                yepLog('[onAutoplayPlay setTimeout] NOT pausing: guards mismatched');
            }
        }, 0);
    }

    // The only pointer targets that mean "play": the play buttons
    // themselves, the video/large-play-button overlay, and the
    // miniplayer's play button. Deliberately NOT '.ytp-chrome-bottom':
    // that is the whole control bar, so a seek/settings/volume/speed
    // click released the paused-load guard and the next autoplay
    // source swap played through unchecked.
    const USER_PLAY_SELECTOR =
        '.ytp-play-button, .ytp-large-play-button, video, .ytp-miniplayer-button, .ytp-autonav-toggle-button';
    // Fallback matching for the play button's title attribute: its
    // localized label is e.g. 'Play (k)' / 'Abspielen (k)'. Matching
    // just 'play'/'k' would miss other locales, so this is only a
    // backstop if YouTube drops the class — class matching above is
    // the primary path.
    const USER_PLAY_TITLE_RE = /(?:^|\b)(play|abspielen|reproducir|lectura)(?:\b|[\s(])/i;

    function isPlayControlElement(el) {
        if (!el || typeof el.closest !== 'function') return false;
        // Primary: match known YouTube play control selectors
        if (el.closest(USER_PLAY_SELECTOR)) return true;
        // Secondary: match any button with a play-related label
        const button = el.closest('button');
        if (button) {
            const label = `${button.title || ''} ${button.getAttribute?.('aria-label') || ''}`;
            if (USER_PLAY_TITLE_RE.test(label)) return true;
        }
        // Tertiary: if the element is or is inside a video tag, treat as play
        if (el.tagName === 'VIDEO' || el.closest('video')) return true;
        return false;
    }

    function clearPausedLoadOnUserPlay(event) {
        const el = event.target;
        yepLog('[clearPausedLoadOnUserPlay] entered', { el, isPlayControlElement: el ? !!el.closest(USER_PLAY_SELECTOR) : false });
        // Duck-type instead of `instanceof Element`: at
        // document-start the sandbox/window may belong to a realm
        // where this test is false for real DOM nodes.
        if (!el || typeof el.closest !== 'function') return;
        // Only clicks/taps on the player or video mean "play". A click
        // elsewhere (e.g. a playlist item) must not release the guard
        // for the current video. document-start + capture-phase: the
        // new video's paused-load decision depends on this having run.
        if (isPlayControlElement(el)) {
            yepLog('[clearPausedLoadOnUserPlay] is play control, releasing guard');
            if (event && typeof event.preventDefault === "function") event.preventDefault();
            pausedLoadVideoId = null;
            interactedVideoId = getVideoId();
            userInteracted = true;
            yepLog('[clearPausedLoadOnUserPlay] set: pausedLoadVideoId=null, interactedVideoId=' + interactedVideoId + ', userInteracted=true');
            // After releasing the guard, try to play the video if ready.
            const video = document.querySelector('video');
            if (video) {
                yepLog('[clearPausedLoadOnUserPlay] attempting video.play()');
                video.autoplay = false;
                try { video.play().catch(() => {/* ignore */}); } catch (_) {/* ignore */};
                // Also attempt to play via the YouTube player API.
                const player = document.getElementById('movie_player');
                if (player) {
                    yepLog('[clearPausedLoadOnUserPlay] attempting movie_player postMessage');
                    try {
                        player.contentWindow.postMessage('{"event":"command","func":"playVideo","args":""}', '*');
                    } catch (_) {/* ignore */}
                }
            }
        } else {
            yepLog('[clearPausedLoadOnUserPlay] NOT a play control element, skipping');
        }
    }

    function clearPausedLoadOnUserKey(event) {
        if (!event.key) return;
        if (event.key !== ' ' && event.key.toLowerCase() !== 'k') return;
        // Ctrl/Cmd/Alt+K are browser shortcuts, not a play press.
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        // Shift+K (capital 'K', e.g. a stray Shift key) is not the
        // play shortcut either. Space has no shifted variant, so this
        // only filters the 'K' key.
        if (event.key === 'K') return;

        const target = event.target;
        // Duck-typed (not `instanceof`): at document-start the target
        // may come from a realm where the check is false.
        const tagName = typeof target?.tagName === 'string' ? target.tagName : '';
        if (
            target &&
            (target.isContentEditable ||
                ['INPUT', 'TEXTAREA', 'SELECT'].includes(tagName))
        ) {
            return;
        }
        // Space on the speed button activates the button, not play.
        if (target && typeof target.closest === 'function' &&
            target.closest('#' + BUTTON_ID)) return;
        // Space/Enter-style activation on any focused control (seek
        // slider, settings, fullscreen, ...) operates that control,
        // not play. The speed button is already excluded above; this
        // covers the rest of the control bar. Only Space is affected:
        // 'K' is a global play shortcut even with a control focused,
        // which is how YouTube itself treats it.
        if (event.key === ' ' && target &&
            typeof target.closest === 'function' &&
            target.closest('.ytp-chrome-bottom, .ytp-right-controls')) return;

        yepLog('[clearPausedLoadOnUserKey] releasing guard');
        pausedLoadVideoId = null;
        interactedVideoId = getVideoId();
        userInteracted = true;
    }

    function clearPausedLoadOnUserClick(event) {
        const el = event.target;
        yepLog('[clearPausedLoadOnUserClick] entered, el=' + el);
        if (!el || typeof el.closest !== 'function') return;
        // Handle click on video or play controls - release guard and allow play
        if (el.closest('video') || el.closest('.ytp-play-button, .ytp-large-play-button')) {
            yepLog('[clearPausedLoadOnUserClick] matching play control, releasing guard');
            pausedLoadVideoId = null;
            interactedVideoId = getVideoId();
            userInteracted = true;
            // After releasing the guard, try to play the video if ready.
            const video = document.querySelector('video');
            if (video) {
                video.autoplay = false;
                try { video.play().catch(() => {/* ignore */}); } catch (_) {/* ignore */};
                // Also attempt to play via the YouTube player API.
                const player = document.getElementById('movie_player');
                if (player) {
                    try {
                        player.contentWindow.postMessage('{"event":"command","func":"playVideo","args":""}', '*');
                    } catch (_) {/* ignore */}
                }
            }
        }
    }

    function ensureVideoListeners(video) {
        if (!video || video.dataset.ytEnhancedBound) return;

        video.autoplay = false;
        video.dataset.ytBoundVideoId = getVideoId();
        video.addEventListener('pause', onPause);
        video.addEventListener('seeked', onSeeked);
        video.addEventListener('play', onAutoplayPlay);

        // YouTube resets playbackRate to 1 when a new source loads
        // during SPA navigation, possibly after init() already ran.
        // Re-apply speed here, and re-assert the paused-load state.
        video.addEventListener('loadedmetadata', (event) => {
            const currentVideo = event.currentTarget;
            // SPA navigation reuses this element with a new source:
            // re-tag so onPause validates against the new video id.
            currentVideo.dataset.ytBoundVideoId = getVideoId();

            // Unless the user has explicitly interacted, do not pause after
            // loadedmetadata (e.g. after SPA source swap). Respect the
            // user's play intention.
            if (userInteracted) return;
            if (pausedLoadVideoId && getVideoId() === pausedLoadVideoId) {
                currentVideo.autoplay = false;
                currentVideo.pause();
            }

            applySpeed(currentVideo);
        });

        video.dataset.ytEnhancedBound = 'true';
    }

    /* ---------------- Init / SPA handling ---------------- */

    function scheduleInitRetry(resetSpeed, attempt, generation) {
        setTimeout(() => {
            if (generation !== initGeneration) return; // superseded
            init(resetSpeed, attempt + 1, generation);
        }, INIT_RETRY_MS);
    }

    function init(resetSpeed = true, attempt = 0, generation = initGeneration) {
        // Genuine entry points (attempt 0) bump the generation so any
        // retry chain from a previous navigation dies immediately.
        if (attempt === 0) {
            generation = ++initGeneration;
        } else if (generation !== initGeneration) {
            return;
        }

        const videoId = getVideoId();

        // SPA navigation away from /watch (Shorts, home, ...): drop all
        // per-video state so nothing stamps or locks onto the new page.
        if (!isWatchPage()) {
            clearTitleLock();
            pausedLoadVideoId = null;
            interactedVideoId = null;
            return;
        }

        if (lockedVideoId && lockedVideoId !== videoId) {
            clearTitleLock();
        }
        setupTitleObserver();

        const video = document.querySelector('video');
        if (!video) {
            if (attempt < INIT_MAX_ATTEMPTS) {
                // scheduleInitRetry advances the attempt itself.
                scheduleInitRetry(resetSpeed, attempt, generation);
            }
            return;
        }

        // Only a genuine navigation / first load resets speed and
        // requests a paused load. Retries pass false so they don't
        // clobber a speed the user already picked. The first init()
        // must also not re-pause a video the user already pressed
        // play on during the startup window.
        if (resetSpeed) {
            speedIndex = DEFAULT_SPEED_INDEX;
            pausedLoadVideoId = interactedVideoId === videoId ? null : videoId;
        }

        applySpeed(video);
        ensureVideoListeners(video);

        if (pausedLoadVideoId === videoId) {
            video.autoplay = false;
            video.pause();
        }

        if (!ensureSpeedButton()) {
            if (attempt < INIT_MAX_ATTEMPTS) {
                // scheduleInitRetry advances the attempt itself.
                scheduleInitRetry(false, attempt, generation);
            }
            return;
        }

        tryLockTitle(videoId, 0);
        queueAntiTranslateScan();
    }

    // SPA navigation: reset speed, load paused, clear old title lock, relock.
    // Invalidate any title-retry chain for a different video up front, so
    // the *old* chain cannot cancel the new video's (single timer slot).
    const debouncedInit = debounce(() => {
        bumpAntiTranslateGeneration();
        if (lockedVideoId && lockedVideoId !== getVideoId()) clearTitleLock();
        else if (titleRetryTimer) {
            titleLockGeneration += 1;
            clearTimeout(titleRetryTimer);
            titleRetryTimer = null;
        }
        init(true, 0);
    }, NAVIGATE_DEBOUNCE_MS);
    document.addEventListener('yt-navigate-finish', debouncedInit);
    window.addEventListener('yt-navigate-finish', debouncedInit);

    // YouTube re-renders .ytp-right-controls (e.g. entering fullscreen)
    // and drops the speed button; put it back without a full re-init.
    // Debounced because the controls subtree mutates constantly.
    const debouncedEnsureButton = debounce(() => {
        if (!isWatchPage()) return;
        if (document.getElementById(BUTTON_ID)) return;
        ensureSpeedButton();
    }, NAVIGATE_DEBOUNCE_MS);
    const controlsObserver = new MutationObserver(debouncedEnsureButton);
    document.addEventListener('DOMContentLoaded', () => {
        if (document.body) {
            controlsObserver.observe(document.body, { childList: true, subtree: true });
        }
    });

    // Capture listeners run before YouTube handles the click/key,
    // so an explicit user play always wins over the autoplay block.
    document.addEventListener('pointerdown', clearPausedLoadOnUserPlay, true);
    document.addEventListener('keydown', clearPausedLoadOnUserKey, true);
    document.addEventListener('click', clearPausedLoadOnUserClick, true);

    // Opt-in original-title restoration: inert until the user stores a
    // YouTube Data API key via the userscript-manager menu command.
    registerAntiTranslateMenuCommand();
    loadAntiTranslateSettings().then(() => {
        if (isAntiTranslateActive()) {
            setupAntiTranslateObserver();
            queueAntiTranslateScan();
        }
    }).catch((settingsError) => {
        yepWarn('Could not load original-title settings: ' + describeError(settingsError));
    });
    document.addEventListener('DOMContentLoaded', () => {
        loadAntiTranslateSettings().then(() => {
            if (isAntiTranslateActive()) {
                setupAntiTranslateObserver();
                queueAntiTranslateScan();
            }
        }).catch((settingsError) => {
            yepWarn('Could not load original-title settings: ' + describeError(settingsError));
        });
    });

    // No setInterval(title) anymore — that polling caused the flicker.

    // Boot now: with @run-at document-start the first init() runs before
    // the player exists and simply retries (same machinery init() already
    // uses for late SPA players). A 1.5s post-load delay both raced
    // against autoplay and fought a user who had already pressed play.
    let booted = false;
    function boot() {
        if (booted) return;
        booted = true;
        init(true, 0);
    }
    if (document.readyState === 'complete') {
        boot();
    } else {
        // document-start: 'load' is far away; start now and let the
        // retries (and the player safety net below) do their job.
        window.addEventListener('load', boot, { once: true });
        boot();
    }

    // Safety net: a <video> that appears after init()'s retries are
    // exhausted (or never passes through yt-navigate-finish, e.g. a
    // slow first paint) still gets speed + listeners + paused load.
    // Debounced: the subtree mutates constantly.
    const debouncedPlayerCheck = debounce(() => {
        if (!isWatchPage()) return;
        const video = document.querySelector('video');
        if (!video) return;

        const wasBound = Boolean(video.dataset.ytEnhancedBound);
        if (!wasBound) {
            // init() already tried for this navigation; don't let its
            // retries fight this direct binding.
            initGeneration += 1;
            if (lockedVideoId && lockedVideoId !== getVideoId()) clearTitleLock();
        }

        applySpeed(video);
        ensureVideoListeners(video);

        video.autoplay = false;
        if (!userInteracted && pausedLoadVideoId === getVideoId()) {
            video.autoplay = false;
            video.pause();
        }
        queueAntiTranslateScan();

        if (!wasBound && (!lockedVideoId || lockedVideoId !== getVideoId())) {
            tryLockTitle(getVideoId(), 0);
        }
        if (!document.getElementById(BUTTON_ID)) ensureSpeedButton();
    }, NAVIGATE_DEBOUNCE_MS);
    const playerObserver = new MutationObserver(debouncedPlayerCheck);
    playerObserver.observe(document.documentElement, { childList: true, subtree: true });
})();
