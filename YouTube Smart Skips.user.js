// ==UserScript==
// @name         YouTube Smart Skips
// @namespace    https://gitlab.com/ltseverydayyou
// @version      1.0.0
// @description  Skip YouTube sponsors, intros, outros and more with SponsorBlock, manual controls and saved settings.
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @match        https://www.youtube-nocookie.com/embed/*
// @run-at       document-idle
// @connect      sponsor.ajay.app
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(() => {
    'use strict';

    const key = 'yt-smart-skips-v1';
    const cats = [
        { id: 'sponsor', label: 'Sponsors', color: '#00d4aa' },
        { id: 'selfpromo', label: 'Self-promotion', color: '#ffcf61' },
        { id: 'interaction', label: 'Like / Subscribe', color: '#f48abb' },
        { id: 'intro', label: 'Intros', color: '#69c4fa' },
        { id: 'outro', label: 'Outros / Credits', color: '#5c9eff' },
        { id: 'preview', label: 'Previews / Recaps', color: '#ff7b7b' },
        { id: 'hook', label: 'Hooks / Greetings', color: '#ea8dff' },
        { id: 'music_offtopic', label: 'Non-music sections', color: '#ffab72' },
        { id: 'filler', label: 'Filler / Tangents', color: '#a6abbb' }
    ];
    const modes = ['auto', 'manual', 'mute', 'off'];
    const defaults = {
        enabled: true,
        modes: {
            sponsor: 'auto', selfpromo: 'auto', interaction: 'auto',
            intro: 'auto', outro: 'auto', preview: 'auto',
            hook: 'manual', music_offtopic: 'manual', filler: 'off'
        },
        markers: true,
        once: true,
        adSkip: true,
        hideEnd: true,
        hideShorts: false,
        notices: true,
        highlight: true,
        chapters: false
    };

    let saved = {};
    try {
        saved = JSON.parse(GM_getValue(key, '{}')) || {};
    } catch {}
    const cfg = Object.assign({}, defaults, saved);
    cfg.modes = Object.assign({}, defaults.modes, saved.modes || {});
    for (const cat of cats) {
        if (!modes.includes(cfg.modes[cat.id])) cfg.modes[cat.id] = defaults.modes[cat.id];
    }

    let video = null;
    let id = '';
    let segs = [];
    let req = null;
    let seq = 0;
    let done = new Set();
    let ignored = new Set();
    let muted = false;
    let wasMuted = false;
    let muteSeg = '';
    let menu = null;
    let toggle = null;
    let manual = null;
    let host = null;
    let barRef = null;
    let barDur = -1;
    let barSig = '';
    let notify = null;
    let timer = null;
    let undoTimer = null;
    let alive = true;
    let lastSeg = '';
    let pending = false;
    let highlightBtn = null;

    const fmt = n => {
        const t = Math.max(0, Math.floor(n));
        return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
    };
    const nameOf = cat => cats.find(c => c.id === cat)?.label || cat;
    const save = () => {
        try { GM_setValue(key, JSON.stringify(cfg)); } catch {}
        applyPrefs();
        renderMarkers();
        tick();
    };
    const urlId = () => {
        const u = new URL(location.href);
        const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]{11})/);
        const v = u.pathname === '/watch' ? u.searchParams.get('v') : m?.[1];
        return /^[a-zA-Z0-9_-]{11}$/.test(v || '') ? v : '';
    };
    const isAd = () => !!document.querySelector('.html5-video-player.ad-showing, #movie_player.ad-showing');

    const css = document.createElement('style');
    css.id = 'yss-style';
    css.textContent = [
        '#yss-panel,#yss-float,#yss-manual,#yss-toast,#yss-player{font:13px Arial,sans-serif;box-sizing:border-box;color:#f6f1ff}',
        '#yss-panel *,#yss-toast *,#yss-manual *{box-sizing:border-box}',
        '#yss-panel{position:fixed;right:16px;bottom:70px;z-index:2147483646;width:min(345px,calc(100vw - 24px));max-height:min(650px,calc(100vh - 95px));overflow:auto;background:#171322;border:1px solid #4b3e65;border-radius:8px;box-shadow:0 12px 45px #000a;display:none;overscroll-behavior:contain}',
        '#yss-panel.yss-open{display:block}',
        '#yss-panel .yss-head{padding:14px 15px 12px;position:sticky;top:0;background:#20192f;display:flex;align-items:center;justify-content:space-between;z-index:1;border-bottom:1px solid #443657}',
        '#yss-panel .yss-head strong{font-size:15px;color:#e6d4ff}',
        '#yss-panel .yss-head button,#yss-panel button{cursor:pointer}',
        '#yss-panel .yss-close{border:0;background:transparent;color:#d9c7ee;font-size:19px}',
        '#yss-panel .yss-body{padding:12px 14px}',
        '#yss-panel .yss-group{color:#baa6d8;font-size:11px;font-weight:bold;margin:13px 0 7px;text-transform:uppercase;letter-spacing:.7px}',
        '#yss-panel .yss-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 0;border-bottom:1px solid #342b43;min-height:35px}',
        '#yss-panel .yss-row label{display:flex;align-items:center;gap:8px;flex:1;cursor:pointer}',
        '#yss-panel .yss-dot{width:8px;height:8px;border-radius:2px;flex:none}',
        '#yss-panel input[type=checkbox]{accent-color:#ad83ff;cursor:pointer;width:15px;height:15px}',
        '#yss-panel select{background:#302743;color:#fff;border:1px solid #625077;border-radius:5px;padding:5px;min-width:92px;cursor:pointer}',
        '#yss-panel .yss-sub{font-size:11px;color:#ada0c2;margin:7px 0 1px;line-height:1.4}',
        '#yss-panel .yss-link{display:block;color:#c9aaff;text-decoration:none;margin-top:9px;font-size:11px}',
        '#yss-panel .yss-highlight{background:#5e408c;border:0;border-radius:6px;color:white;padding:8px 10px;width:100%;margin-top:12px}',
        '#yss-player{background:transparent!important;border:0!important;margin:0 5px!important;padding:0 5px!important;min-width:36px!important;cursor:pointer!important;font-weight:700!important;color:#cdaaff!important}',
        '#yss-player.yss-disabled{opacity:.45}',
        '#yss-float{position:fixed;right:12px;bottom:16px;z-index:2147483645;background:#271c38;border:1px solid #6b528d;border-radius:6px;padding:8px 11px;cursor:pointer;font-weight:bold}',
        '#yss-manual{position:fixed;top:90px;right:20px;z-index:2147483644;background:#6c479c;border:1px solid #ba9ded;border-radius:6px;padding:9px 13px;box-shadow:0 5px 20px #0008;cursor:pointer;display:none}',
        '#yss-toast{position:fixed;right:15px;bottom:70px;z-index:2147483647;background:#201a2d;border:1px solid #755b9e;border-radius:6px;padding:10px 13px;box-shadow:0 6px 24px #0008;max-width:320px}',
        '#yss-toast button{background:transparent;border:0;color:#c29bff;font-weight:bold;margin-left:12px;cursor:pointer}',
        '.yss-marker{position:absolute;top:0;height:4px;opacity:.95;pointer-events:none}',
        'html.yss-hide-end .ytp-ce-element,html.yss-hide-end .ytp-endscreen-content,html.yss-hide-end .ytp-cards-teaser,html.yss-hide-end .ytp-cards-button{display:none!important}',
        'html.yss-hide-shorts ytd-reel-shelf-renderer,html.yss-hide-shorts ytd-rich-shelf-renderer[is-shorts],html.yss-hide-shorts ytd-guide-entry-renderer:has(a[href="/shorts"]),html.yss-hide-shorts ytd-mini-guide-entry-renderer:has(a[href="/shorts"]),html.yss-hide-shorts ytd-video-renderer:has(a[href^="/shorts/"]),html.yss-hide-shorts ytd-rich-item-renderer:has(a[href^="/shorts/"]){display:none!important}',
        '@media(max-width:550px){#yss-panel{bottom:65px;right:8px}#yss-manual{top:56px;right:10px}}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(css);

    const el = (tag, cls, label) => {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (label != null) node.textContent = label;
        return node;
    };
    const applyPrefs = () => {
        document.documentElement.classList.toggle('yss-hide-end', cfg.hideEnd);
        document.documentElement.classList.toggle('yss-hide-shorts', cfg.hideShorts);
        toggle?.classList.toggle('yss-disabled', !cfg.enabled);
        if (manual) manual.style.display = 'none';
    };
    const checkRow = (parent, label, prop) => {
        const row = el('div', 'yss-row');
        const wrap = el('label', '', label);
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!cfg[prop];
        wrap.prepend(input);
        row.append(wrap);
        parent.append(row);
        input.addEventListener('change', () => { cfg[prop] = input.checked; save(); });
    };
    const openMenu = () => {
        if (!menu) return;
        const open = !menu.classList.contains('yss-open');
        menu.classList.toggle('yss-open', open);
        if (open) highlightBtn?.focus({ preventScroll: true });
    };
    const buildMenu = () => {
        if (menu || !document.body) return;
        menu = el('section');
        menu.id = 'yss-panel';
        menu.setAttribute('aria-label', 'YouTube Smart Skips settings');
        const head = el('div', 'yss-head');
        head.append(el('strong', '', 'Smart Skips'));
        const close = el('button', 'yss-close', '×');
        close.type = 'button';
        close.setAttribute('aria-label', 'Close settings');
        close.addEventListener('click', () => menu.classList.remove('yss-open'));
        head.append(close);
        const body = el('div', 'yss-body');
        checkRow(body, 'Enable SponsorBlock skipping', 'enabled');
        body.append(el('div', 'yss-group', 'Skip categories'));
        for (const cat of cats) {
            const row = el('div', 'yss-row');
            const label = el('label');
            const dot = el('span', 'yss-dot');
            dot.style.background = cat.color;
            label.append(dot, document.createTextNode(cat.label));
            const select = el('select');
            select.setAttribute('aria-label', cat.label + ' action');
            for (const mode of modes) {
                const option = el('option', '', { auto: 'Auto skip', manual: 'Ask to skip', mute: 'Mute', off: 'Off' }[mode]);
                option.value = mode;
                option.selected = cfg.modes[cat.id] === mode;
                select.append(option);
            }
            select.addEventListener('change', () => {
                cfg.modes[cat.id] = select.value;
                done.clear();
                ignored.clear();
                save();
            });
            row.append(label, select);
            body.append(row);
        }
        body.append(el('div', 'yss-sub', 'Filler is off by default because its skips can be aggressive.'));
        body.append(el('div', 'yss-group', 'Other options'));
        for (const [label, prop] of [
            ['Show colored timeline markers', 'markers'],
            ['Skip each segment only once', 'once'],
            ['Click YouTube Skip Ad when available', 'adSkip'],
            ['Hide end screen overlays', 'hideEnd'],
            ['Hide Shorts in feeds', 'hideShorts'],
            ['Show skip notifications', 'notices'],
            ['Enable Jump to Highlight', 'highlight'],
            ['Show chapter markers', 'chapters']
        ]) checkRow(body, label, prop);
        highlightBtn = el('button', 'yss-highlight', 'Jump to highlight');
        highlightBtn.type = 'button';
        highlightBtn.hidden = true;
        highlightBtn.addEventListener('click', () => {
            const point = segs.find(s => s.category === 'poi_highlight' && s.actionType === 'poi');
            if (video && point) {
                video.currentTime = point.start;
                menu.classList.remove('yss-open');
            }
        });
        body.append(highlightBtn);
        const link = el('a', 'yss-link', 'Powered by the SponsorBlock community');
        link.href = 'https://sponsor.ajay.app/';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        body.append(link);
        menu.append(head, body);
        document.body.append(menu);
        manual = el('button', '', 'Skip section');
        manual.id = 'yss-manual';
        manual.type = 'button';
        manual.addEventListener('click', () => {
            const s = segs.find(x => segmentKey(x) === lastSeg);
            if (s) jump(s, true);
        });
        document.body.append(manual);
        document.addEventListener('pointerdown', e => {
            if (menu?.classList.contains('yss-open') && !menu.contains(e.target) &&
                !toggle?.contains(e.target)) menu.classList.remove('yss-open');
        });
        applyPrefs();
    };

    const updateButton = () => {
        if (!document.body) return;
        buildMenu();
        const controls = document.querySelector('#movie_player .ytp-right-controls, .html5-video-player .ytp-right-controls');
        const current = document.getElementById('yss-player');
        if (controls) {
            if (!current || current.parentElement !== controls) {
                current?.remove();
                const button = el('button', 'ytp-button', 'SB');
                button.id = 'yss-player';
                button.type = 'button';
                button.title = 'Smart Skips settings (Alt+S)';
                button.setAttribute('aria-label', 'Smart Skips settings');
                button.addEventListener('click', openMenu);
                controls.prepend(button);
                toggle = button;
            }
            document.getElementById('yss-float')?.remove();
        } else {
            current?.remove();
            if (!document.getElementById('yss-float')) {
                const button = el('button', '', 'SB');
                button.id = 'yss-float';
                button.type = 'button';
                button.title = 'Smart Skips settings (Alt+S)';
                button.addEventListener('click', openMenu);
                document.body.append(button);
            }
            toggle = document.getElementById('yss-float');
        }
        toggle?.classList.toggle('yss-disabled', !cfg.enabled);
    };

    const toast = (message, oldTime, skey) => {
        notify?.remove();
        clearTimeout(undoTimer);
        if (!cfg.notices || !document.body) return;
        notify = el('div', '', message);
        notify.id = 'yss-toast';
        if (Number.isFinite(oldTime) && video) {
            const currentVideo = video;
            const undo = el('button', '', 'Undo');
            undo.type = 'button';
            undo.addEventListener('click', () => {
                ignored.add(skey);
                if (video === currentVideo) video.currentTime = oldTime;
                notify?.remove();
                notify = null;
            });
            notify.append(undo);
        }
        document.body.append(notify);
        undoTimer = setTimeout(() => { notify?.remove(); notify = null; }, 4800);
    };

    const segmentKey = s => s.UUID || (s.category + ':' + s.start + ':' + s.end);
    const norm = raw => {
        if (!raw || !Array.isArray(raw.segment) || raw.segment.length !== 2) return null;
        const start = Number(raw.segment[0]);
        const end = Number(raw.segment[1]);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) return null;
        return {
            start, end, category: raw.category, actionType: raw.actionType || 'skip',
            UUID: String(raw.UUID || ''), description: String(raw.description || '')
        };
    };
    const fetchSegments = async (vid, token) => {
        if (!crypto?.subtle) return;
        try {
            const bytes = new TextEncoder().encode(vid);
            const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
                .map(n => n.toString(16).padStart(2, '0')).join('');
            if (token !== seq) return;
            const categories = cats.map(c => c.id).concat(['poi_highlight', 'chapter', 'exclusive_access']);
            const params = new URLSearchParams({
                categories: JSON.stringify(categories),
                actionTypes: JSON.stringify(['skip', 'mute', 'poi', 'full', 'chapter'])
            });
            const url = 'https://sponsor.ajay.app/api/skipSegments/' + hash.slice(0, 4) + '?' + params;
            req = GM_xmlhttpRequest({
                method: 'GET', url, timeout: 14000,
                onload: res => {
                    if (token !== seq) return;
                    req = null;
                    if (res.status !== 200) return;
                    try {
                        const rows = JSON.parse(res.responseText);
                        const match = rows.find(row => row.videoID === vid);
                        segs = (match?.segments || []).map(norm).filter(Boolean)
                            .sort((a, b) => a.start - b.start || a.end - b.end);
                        barSig = '';
                        updateHighlight();
                        renderMarkers();
                        tick();
                    } catch {}
                },
                onerror: () => { if (token === seq) req = null; },
                ontimeout: () => { if (token === seq) req = null; }
            });
        } catch {}
    };

    const updateHighlight = () => {
        if (!highlightBtn) return;
        highlightBtn.hidden = !cfg.highlight || !segs.some(s => s.category === 'poi_highlight' && s.actionType === 'poi');
    };
    const renderMarkers = () => {
        updateHighlight();
        const bar = document.querySelector('#movie_player .ytp-progress-bar-container, .html5-video-player .ytp-progress-bar-container');
        const dur = Number(video?.duration);
        if (!cfg.enabled || !cfg.markers || !bar || !Number.isFinite(dur) || dur <= 0) {
            host?.remove(); host = null; barRef = null; return;
        }
        const signature = segs.map(s => segmentKey(s) + s.category).join('|') +
            JSON.stringify(cfg.modes) + ':' + cfg.chapters + ':' + cfg.highlight;
        if (bar === barRef && barDur === dur && barSig === signature && host?.isConnected) return;
        host?.remove();
        barRef = bar;
        barDur = dur;
        barSig = signature;
        host = el('div');
        host.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:2';
        for (const s of segs) {
            if (s.category === 'chapter' && !cfg.chapters) continue;
            if (s.category === 'poi_highlight' && !cfg.highlight) continue;
            if (s.actionType === 'full') continue;
            if (cfg.modes[s.category] === 'off') continue;
            const mark = el('span', 'yss-marker');
            mark.style.background = cats.find(c => c.id === s.category)?.color ||
                (s.category === 'poi_highlight' ? '#ffdb63' : '#b395ef');
            mark.style.left = (Math.min(s.start, dur) / dur * 100) + '%';
            mark.style.width = (Math.max(s.end - s.start, 0.5) / dur * 100) + '%';
            mark.style.minWidth = '2px';
            host.append(mark);
        }
        bar.append(host);
    };

    const releaseMute = () => {
        if (muted && video && video.muted) video.muted = wasMuted;
        muted = false;
        muteSeg = '';
    };
    const jump = (s, manualClick = false) => {
        if (!video || !Number.isFinite(video.duration) || isAd()) return;
        const key = segmentKey(s);
        const time = video.currentTime;
        const dest = Math.min(s.end + 0.03, video.duration - 0.02);
        if (dest <= time + 0.05 || s.end - s.start < 0.1) return;
        done.add(key);
        releaseMute();
        video.currentTime = dest;
        lastSeg = '';
        if (manual) manual.style.display = 'none';
        toast((manualClick ? 'Skipped ' : 'Auto-skipped ') + nameOf(s.category), time, key);
    };
    const tick = () => {
        if (!video || !cfg.enabled || isAd()) {
            releaseMute();
            if (manual) manual.style.display = 'none';
            return;
        }
        const now = video.currentTime;
        if (!Number.isFinite(now)) return;
        let activeMute = '';
        let activeManual = null;
        for (const s of segs) {
            if (s.actionType !== 'skip' && s.actionType !== 'mute') continue;
            if (now < s.start - 0.05 || now >= s.end - 0.04) continue;
            const action = cfg.modes[s.category] || 'off';
            const skey = segmentKey(s);
            if (ignored.has(skey) || (cfg.once && done.has(skey))) continue;
            if (action === 'auto') {
                jump(s);
                return;
            }
            if (action === 'manual' && !activeManual) activeManual = s;
            if (action === 'mute' || s.actionType === 'mute' && action !== 'off' && action !== 'manual') {
                activeMute = skey;
            }
        }
        if (activeMute && !muted) {
            wasMuted = video.muted;
            muted = true;
            video.muted = true;
        }
        if (!activeMute) releaseMute();
        muteSeg = activeMute;
        if (manual) {
            lastSeg = activeManual ? segmentKey(activeManual) : '';
            manual.style.display = activeManual ? 'block' : 'none';
            if (activeManual) manual.textContent = 'Skip ' + nameOf(activeManual.category) + ' →';
        }
    };

    const adClick = () => {
        if (!cfg.adSkip || !isAd()) return;
        const button = document.querySelector(
            '.ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-slot button'
        );
        if (button && !button.disabled && button.getClientRects().length) button.click();
    };
    const reset = vid => {
        if (req && typeof req.abort === 'function') {
            try { req.abort(); } catch {}
        }
        req = null;
        seq++;
        id = vid;
        segs = [];
        done = new Set();
        ignored = new Set();
        lastSeg = '';
        releaseMute();
        host?.remove(); host = null; barRef = null; barDur = -1;
        notify?.remove(); notify = null;
        updateHighlight();
        if (vid) fetchSegments(vid, seq);
    };
    const onTime = () => { tick(); };
    const detach = () => {
        if (!video) return;
        video.removeEventListener('timeupdate', onTime);
        video.removeEventListener('seeked', onTime);
        video.removeEventListener('loadedmetadata', onTime);
        video.removeEventListener('durationchange', renderMarkers);
        releaseMute();
        video = null;
    };
    const sync = () => {
        if (!alive || !document.body) return;
        const vid = urlId();
        const next = document.querySelector('#movie_player video.html5-main-video, .html5-video-player video.html5-main-video, video.html5-main-video');
        if (vid !== id) reset(vid);
        if (next !== video) {
            detach();
            video = next;
            if (video) {
                video.addEventListener('timeupdate', onTime);
                video.addEventListener('seeked', onTime);
                video.addEventListener('loadedmetadata', onTime);
                video.addEventListener('durationchange', renderMarkers);
            }
            barSig = '';
        }
        if (vid) {
            updateButton();
            renderMarkers();
        } else {
            menu?.classList.remove('yss-open');
            document.getElementById('yss-player')?.remove();
            document.getElementById('yss-float')?.remove();
            toggle = null;
        }
        adClick();
        tick();
    };
    const queueSync = () => {
        if (pending) return;
        pending = true;
        setTimeout(() => { pending = false; sync(); }, 80);
    };
    document.addEventListener('yt-navigate-finish', queueSync);
    document.addEventListener('yt-page-data-updated', queueSync);
    window.addEventListener('popstate', queueSync);
    document.addEventListener('keydown', e => {
        if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyS' &&
            !e.repeat && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) {
            e.preventDefault();
            if (urlId()) { updateButton(); openMenu(); }
        }
    });
    timer = setInterval(sync, 850);
    sync();
    window.addEventListener('pagehide', () => {
        alive = false;
        clearInterval(timer);
        clearTimeout(undoTimer);
        seq++;
        if (req && typeof req.abort === 'function') req.abort();
        detach();
    }, { once: true });
})();
