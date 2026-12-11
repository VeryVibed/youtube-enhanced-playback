// youtube-enhanced-playback.user.js
// ==UserScript==
// @name         YouTube Enhanced Playback
// @namespace    YT_Ench_Play
// @version      1.0.6
// @description  Enhance YouTube with timecode URL, 2x speed, improved title, and paused load
// @match        https://www.youtube.com/watch*
// @updateURL    https://raw.githubusercontent.com/VeryVibed/youtube-enhanced-playback/main/youtube-enhanced-playback.user.js
// @downloadURL  https://raw.githubusercontent.com/VeryVibed/youtube-enhanced-playback/main/youtube-enhanced-playback.user.js
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    // Prevent two installed copies fighting over document.title/speed.
    if (window.__YT_ENHANCED_PLAYBACK_LOADED__) return;
    window.__YT_ENHANCED_PLAYBACK_LOADED__ = true;

    const SPEEDS = [1, 1.5, 2];
    const DEFAULT_SPEED_INDEX = 2; // 2x
    const BUTTON_ID = 'custom-speed-button';
    const STYLE_ID = 'yt-enhanced-playback-style';
    const NAVIGATE_DEBOUNCE_MS = 300;
    const MAX_ATTEMPTS = 20;
    const INIT_MAX_ATTEMPTS = 20;
    const INIT_RETRY_MS = 500;

    let speedIndex = DEFAULT_SPEED_INDEX;

    // Locked title state (per video)
    let lockedVideoId = null;
    let lockedTitle = '';
    let pendingTitle = '';
    let pendingChecks = 0;
    let titleRetryTimer = null;
    let titleLockGeneration = 0; // bumped to invalidate stale title retries
    let observingTitle = false;

    // Videos load paused until the user explicitly plays them.
    let pausedLoadVideoId = null;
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

    function getVideoId() {
        return new URLSearchParams(window.location.search).get('v') || window.location.pathname;
    }

    function isWatchPage() {
        return window.location.pathname === '/watch' &&
            new URLSearchParams(window.location.search).has('v');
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
        // Stale retry from a previous navigation: bail out.
        if (generation !== titleLockGeneration || getVideoId() !== videoId) return;

        if (lockedVideoId === videoId && lockedTitle) {
            applyLockedTitle();
            return;
        }

        const channelName = getChannelName();
        const videoTitle = getVideoTitle();

        let minutes = convertToMinutes(
            document.querySelector('.ytp-time-duration')?.textContent || ''
        );
        if (!minutes) {
            minutes = convertToMinutes(
                formatDuration(document.querySelector('video')?.duration)
            );
        }

        if (!channelName || !videoTitle || !minutes) {
            if (attempt < MAX_ATTEMPTS) {
                scheduleTitleRetry(videoId, attempt, generation);
            }
            return;
        }

        const candidate = `${channelName} — ${minutes}m - ${videoTitle}`;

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
        pendingTitle = '';
        pendingChecks = 0;
        applyLockedTitle();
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
                // Clicking here is explicit interaction too; don't leave
                // the paused-load guard armed against this video.
                if (pausedLoadVideoId === getVideoId()) pausedLoadVideoId = null;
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

    function onPause(event) {
        const video = event.currentTarget;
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
        url.searchParams.set('t', String(Math.floor(video.currentTime)));
        window.history.replaceState(null, '', url.toString());
    }

    function onAutoplayPlay(event) {
        const video = event.currentTarget;
        if (pausedLoadVideoId && getVideoId() === pausedLoadVideoId) {
            // Block YouTube's autoplay call; a real user click clears
            // this flag first (see listeners registered below).
            video.pause();
        }
    }

    function clearPausedLoadOnUserPlay(event) {
        if (!(event.target instanceof Element)) return;
        const el = event.target;
        if (el.closest('.ytp-play-button, .ytp-large-play-button, video')) {
            pausedLoadVideoId = null;
            interactedVideoId = getVideoId();
        }
    }

    function clearPausedLoadOnUserKey(event) {
        if (!event.key) return;
        if (event.key !== ' ' && event.key.toLowerCase() !== 'k') return;
        // Ctrl/Cmd/Alt+K are browser shortcuts, not a play press.
        if (event.ctrlKey || event.metaKey || event.altKey) return;

        const target = event.target;
        if (
            target instanceof HTMLElement &&
            (target.isContentEditable ||
                ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
        ) {
            return;
        }
        // Space on the speed button activates the button, not play.
        if (target instanceof Element && target.closest('#' + BUTTON_ID)) return;

        pausedLoadVideoId = null;
        interactedVideoId = getVideoId();
    }

    function ensureVideoListeners(video) {
        if (!video || video.dataset.ytEnhancedBound) return;

        video.autoplay = false;
        video.dataset.ytBoundVideoId = getVideoId();
        video.addEventListener('pause', onPause);
        video.addEventListener('play', onAutoplayPlay);

        // YouTube resets playbackRate to 1 when a new source loads
        // during SPA navigation, possibly after init() already ran.
        // Re-apply speed here, and re-assert the paused-load state.
        video.addEventListener('loadedmetadata', (event) => {
            const currentVideo = event.currentTarget;
            // SPA navigation reuses this element with a new source:
            // re-tag so onPause validates against the new video id.
            currentVideo.dataset.ytBoundVideoId = getVideoId();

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
                scheduleInitRetry(resetSpeed, attempt, generation);
            }
            return;
        }

        // Only a genuine navigation / first load resets speed and
        // requests a paused load. Retries pass false so they don't
        // clobber a speed the user already picked. A delayed first
        // init() must also not re-pause a video the user already
        // pressed play on during the 1.5s startup window.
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
                scheduleInitRetry(false, attempt, generation);
            }
            return;
        }

        tryLockTitle(videoId, 0);
    }

    // SPA navigation: reset speed, load paused, clear old title lock, relock.
    const debouncedInit = debounce(() => {
        if (lockedVideoId && lockedVideoId !== getVideoId()) clearTitleLock();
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

    // No setInterval(title) anymore — that polling caused the flicker.
    if (document.readyState === 'complete') {
        setTimeout(() => init(true, 0), 1500);
    } else {
        window.addEventListener(
            'load',
            () => setTimeout(() => init(true, 0), 1500),
            { once: true }
        );
    }
})();
