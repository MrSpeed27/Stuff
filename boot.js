// GrepoBot Pro - Core v3.1 (modular)
// Loaded dynamically by the GrepoBot Pro bridge userscript.
// Provides the panel, shared helpers and the module loader.
// The modules themselves live in /gpb/modules/ and are listed in /gpb/manifest.json.

(function () {
    'use strict';

    var uw = window;

    if (window._GPB_STARTED) return;
    window._GPB_STARTED = true;

    const gameReady = () => !!(uw.$ && uw.MM && uw.ITowns && uw.GameEvents && uw.GameData && uw.gpAjax && uw.Game && uw.Game.townId && uw.ITowns.getCurrentTown && uw.ITowns.getCurrentTown());
    let _tries = 0;
    const _wait = setInterval(() => {
        if (gameReady()) { clearInterval(_wait); startBot(); }
        else if (++_tries > 240) { clearInterval(_wait); console.warn('[GrepoBot] Game not ready after 2 minutes, not starting.'); }
    }, 500);

    function startBot() {
        const $ = uw.$;

        // ─── Bridge (cross-origin requests through the userscript) ──────────────────
        const bridgeRequest = (method, url, data, headers) => new Promise((resolve, reject) => {
            if (!window._GPB_BRIDGE_ID) { reject(new Error('Bridge not available')); return; }
            const id = Math.random().toString(36).slice(2);
            const EVT_REQ = window._GPB_BRIDGE_ID + '_req';
            const EVT_RES = window._GPB_BRIDGE_ID + '_res';
            let timer = null;
            const handler = (e) => {
                const res = (typeof e.detail === 'object') ? e.detail : JSON.parse(e.detail);
                if (res.id !== id) return;
                document.removeEventListener(EVT_RES, handler);
                clearTimeout(timer);
                if (res.status > 0) resolve(res);
                else reject(new Error('Request failed'));
            };
            document.addEventListener(EVT_RES, handler);
            timer = setTimeout(() => { document.removeEventListener(EVT_RES, handler); reject(new Error('Request timed out')); }, 20000);
            document.dispatchEvent(new CustomEvent(EVT_REQ, {
                detail: { id, method, url, data, headers: headers || {} }
            }));
        });

        // ─── Storage ────────────────────────────────────────────────────────────────
        const Storage = {
            save: (key, value) => { try { localStorage.setItem('grepobot_' + key, JSON.stringify(value)); } catch (e) {} },
            load: (key, fallback) => {
                try {
                    const v = localStorage.getItem('grepobot_' + key);
                    return v !== null ? JSON.parse(v) : fallback;
                } catch (e) { return fallback; }
            }
        };

        // ─── Helpers ────────────────────────────────────────────────────────────────
        const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
        const isCaptchaActive = () => !!(document.querySelector('.botcheck') || document.querySelector('#recaptcha_window'));
        const gpPost = (model_url, action_name, args, town_id) => {
            const data = { model_url, action_name, arguments: args };
            if (town_id) data.town_id = town_id;
            uw.gpAjax.ajaxPost('frontend_bridge', 'execute', data);
        };
        // One town id per island (towns on small islands are skipped) - used by Farm and Rural
        const islandTownIds = () => {
            const seen = new Set(), list = [];
            for (const town of uw.MM.getOnlyCollectionByName('Town').models) {
                const { on_small_island, island_id, id } = town.attributes;
                if (on_small_island || seen.has(island_id)) continue;
                seen.add(island_id); list.push(id);
            }
            return list;
        };

        // ─── Logger ─────────────────────────────────────────────────────────────────
        const Logger = {
            entries: [],
            max: 200,
            log(module, msg, type = 'info') {
                // Log times use the game server's clock, so they line up with game times
                let time;
                try {
                    const T = uw.Timestamp, off = (T && typeof T.serverGMTOffset === 'function') ? T.serverGMTOffset() : ((uw.Game && uw.Game.server_gmt_offset) || 0);
                    time = (T && typeof T.server === 'function') ? new Date((T.server() + off) * 1000).toISOString().substr(11, 8) : new Date().toLocaleTimeString();
                } catch (e) { time = new Date().toLocaleTimeString(); }
                const entry = { time, module, msg, type };
                this.entries.unshift(entry);
                if (this.entries.length > this.max) this.entries.pop();
                this.render();
            },
            render() {
                const $log = $('#gpb-log-entries');
                if (!$log.length) return;
                $log.html(this.entries.slice(0, 60).map(e => {
                    const color = e.type === 'error' ? '#ff6b6b' : e.type === 'warn' ? '#ffd93d' : e.type === 'success' ? '#6bcb77' : '#c9d1d9';
                    return `<div style="color:${color};padding:1px 0;font-size:11px;border-bottom:1px solid #1e1e1e">
                        <span style="color:#555">[${esc(e.time)}]</span>
                        <span style="color:#58a6ff">[${esc(e.module)}]</span>
                        ${esc(e.msg)}
                    </div>`;
                }).join(''));
            }
        };

        const safeModule = (name, fn) => {
            try { fn(); return true; }
            catch (e) { Logger.log(name, 'Module failed to start: ' + e.message, 'error'); console.error('[GrepoBot] ' + name, e); return false; }
        };

        // ─── Safety rails: dry run, request budget, circuit breaker, captcha backoff ───
        // Every module gets its own view of the game's request functions; all of them pass through here.
        const Safety = (() => {
            const PRIORITY = new Set(['attack', 'stash', 'spy']);   // timing-critical: never queued, not held by the captcha backoff or activity hours
            const NO_BREAKER = new Set(['attack', 'alert', 'stash', 'spy', 'selfcheck']);  // attack errors are mostly your inputs; alert only reads
            const BACKOFF_MIN = [2, 4, 8, 15, 30];
            const st = {
                dry: !!Storage.load('safe_dry', false),
                budget: Math.max(5, Math.min(120, parseInt(Storage.load('safe_budget', 30)) || 30)),
                stamps: [], queue: [], paused: {}, fails: {}, lastFail: {}, said: {},
                captcha: false, until: 0, level: Storage.load('safe_cap_level', 0), lastCap: Storage.load('safe_cap_last', 0),
                hours: Object.assign({ on: false, from: '08:00', to: '01:00', breaks: true }, Storage.load('safe_hours', {})),
                brk: { next: 0, until: 0 }, rest: null
            };
            // ── decision memory: actions the game refused, per world, for up to 7 days ──
            const world = () => { try { return (uw.Game && (uw.Game.world_id || uw.Game.world)) || 'world'; } catch (e) { return 'world'; } };
            const memKey = () => 'safe_refused_' + world();
            const DAY = 86400000, WAITS = [10 * 60000, 40 * 60000, 160 * 60000, 640 * 60000, 7 * DAY];
            const loadMem = () => { const m = Storage.load(memKey(), {}), t = Date.now(); for (const k in m) if (t - m[k].last > 7 * DAY) delete m[k]; return m; };
            let mem = null, memFor = null; const memory = () => { const k = memKey(); if (!mem || memFor !== k) { mem = loadMem(); memFor = k; } return mem; };   // reloads once the world is known
            const saveMem = () => Storage.save(memKey(), memory());
            const VOLATILE = new Set(['nl_init', 'no_sysmsg', 'h', 'json']);
            const signature = (id, ctrl, act, params) => {
                let p = '';
                try { p = JSON.stringify(params, (k, v) => VOLATILE.has(k) ? undefined : v); } catch (e) {}
                return `${id}|${ctrl}/${act}|${p}`;
            };
            const refusedWait = (sig) => { const r = memory()[sig]; if (!r) return 0; const left = r.last + WAITS[Math.min(r.count, WAITS.length) - 1] - Date.now(); return left > 0 ? left : 0; };
            const noteRefused = (id, sig, msg) => {
                const m = memory(), r = m[sig] || { count: 0, first: Date.now() };
                r.count++; r.last = Date.now(); r.msg = String(msg || 'refused').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120); r.id = id; m[sig] = r; saveMem();
                Logger.log(label(id), `The game refused this (${r.msg}). The same action is skipped for ${fmtWait(WAITS[Math.min(r.count, WAITS.length) - 1])}.`, 'warn');
                paint();
            };
            const noteDone = (sig) => { if (memory()[sig]) { delete memory()[sig]; saveMem(); paint(); } };
            const fmtWait = (ms) => ms >= DAY ? Math.round(ms / DAY) + ' days' : ms >= 3600000 ? (ms / 3600000).toFixed(ms >= 36000000 ? 0 : 1) + ' h' : Math.round(ms / 60000) + ' min';
            // wraps the module's callback so the game's answer (done or refused) reaches the memory
            const watch = (id, args) => {
                if (PRIORITY.has(id)) return args;
                const sig = signature(id, args[0], args[1], args[2]), cb = args[4];
                const fn = typeof cb === 'function', success = fn ? cb : (cb && cb.success) || null, error = (cb && typeof cb === 'object' && cb.error) || null;
                const a = args.slice(); while (a.length < 4) a.push(undefined);
                // the game calls an object's success with (layout, data, flags, token) but a plain function with (data, token): keep what the module expects
                a[4] = {
                    success: function (layout, data, flags, token) { noteDone(sig); if (!success) return; return fn ? success.call(this, data, token) : success.apply(this, arguments); },
                    error: function (layout, ret) { noteRefused(id, sig, ret && ret.error); if (error) return error.apply(this, arguments); }
                };
                return a;
            };
            // ── activity hours (your PC's clock) and random short breaks ──
            const minutesOf = (hhmm) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim()); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
            const inHours = (d = new Date()) => {
                const f = minutesOf(st.hours.from), t = minutesOf(st.hours.to), n = d.getHours() * 60 + d.getMinutes();
                if (f === null || t === null || f === t) return true;
                return f < t ? n >= f && n < t : n >= f || n < t;
            };
            const restReason = () => {
                if (!st.hours.on) return null;
                if (!inHours()) return 'outside your activity hours';
                if (st.hours.breaks && Date.now() < st.brk.until) return 'short break';
                return null;
            };
            setInterval(() => {   // plans the breaks and logs each change once
                const t = Date.now();
                if (st.hours.on && st.hours.breaks && inHours()) {
                    if (!st.brk.next) st.brk.next = t + rand(45, 120) * 60000;
                    if (t >= st.brk.next && t >= st.brk.until) { st.brk.until = t + rand(5, 20) * 60000; st.brk.next = st.brk.until + rand(45, 120) * 60000; }
                }
                const why = restReason();
                if (why !== st.rest) {
                    if (why === 'short break') Logger.log('System', `Short break until ${new Date(st.brk.until).toTimeString().substr(0, 5)}: modules pause (scheduled attacks still go)`, 'info');
                    else if (why) Logger.log('System', `Outside your activity hours: modules rest until ${st.hours.from} (scheduled attacks still go)`, 'info');
                    else if (st.rest) Logger.log('System', 'Modules active again', 'success');
                    st.rest = why; paint();
                }
            }, 5000);
            const label = (id) => id.charAt(0).toUpperCase() + id.slice(1);
            const once = (key, ms, fn) => { const t = Date.now(); if (!st.said[key] || t - st.said[key] > ms) { st.said[key] = t; fn(); } };
            const recent = () => { const t = Date.now() - 60000; while (st.stamps.length && st.stamps[0] < t) st.stamps.shift(); return st.stamps.length; };
            const brief = (ctrl, act, params) => {
                let p = ''; try { p = JSON.stringify(params, (k, v) => (k === 'towns' && Array.isArray(v)) ? `[${v.length} towns]` : v); } catch (e) {}
                if (p.length > 120) p = p.slice(0, 117) + '…';
                return (ctrl === 'frontend_bridge' && params && params.model_url) ? `${params.model_url}.${params.action_name} ${JSON.stringify(params.arguments || {}).slice(0, 90)}` : `${ctrl}/${act} ${p}`;
            };
            // why a module may not send a game action right now (null = it may)
            const blocked = (id) => {
                if (st.dry) return 'dry run';
                if (st.captcha) return 'captcha on screen';
                if (Date.now() < st.until && !PRIORITY.has(id)) return 'captcha backoff';
                if (st.paused[id]) return 'paused';
                if (!PRIORITY.has(id) && id !== 'alert') { const r = restReason(); if (r) return r; }
                return null;
            };
            const realPost = (args) => { st.stamps.push(Date.now()); uw.gpAjax.ajaxPost(...args); };
            const post = (id, args) => {
                const why = blocked(id);
                if (why === 'dry run') { Logger.log(label(id), 'Dry run, not sent: ' + brief(args[0], args[1], args[2]), 'info'); return; }
                if (why) { const rest = why === 'short break' || why === 'outside your activity hours'; once(rest ? id + 'rest' : id + why, rest ? 30 * 60000 : 60000, () => Logger.log(label(id), `Not sent (${why}): ${brief(args[0], args[1], args[2])}`, rest ? 'info' : 'warn')); return; }
                if (!PRIORITY.has(id)) {
                    const sig = signature(id, args[0], args[1], args[2]), wait = refusedWait(sig);
                    if (wait) { const r = memory()[sig]; once('mem' + sig, 10 * 60000, () => Logger.log(label(id), `Skipped: the game refused this ${r.count} time${r.count > 1 ? 's' : ''} (${r.msg}). Next try in ${fmtWait(wait)}.`, 'info')); return; }
                    args = watch(id, args);
                }
                if (!PRIORITY.has(id) && (recent() >= st.budget || st.queue.length)) {
                    st.queue.push({ id, args, at: Date.now() });
                    once('budget', 60000, () => Logger.log('System', `Request budget reached (${st.budget} game actions a minute): queuing the rest`, 'warn'));
                    paint(); return;
                }
                realPost(args); paint();
            };
            const get = (id, args) => {
                if (st.captcha) { once(id + 'capget', 60000, () => Logger.log(label(id), 'Not read (captcha on screen)', 'warn')); return; }
                uw.gpAjax.ajaxGet(...args);
            };
            setInterval(() => {   // queue: oldest first, dropped after 2 minutes
                while (st.queue.length && (Date.now() - st.queue[0].at > 120000 || blocked(st.queue[0].id))) {
                    const q = st.queue.shift(); Logger.log(label(q.id), `Dropped from the queue (${blocked(q.id) || 'waited over 2 minutes'}): ${brief(q.args[0], q.args[1], q.args[2])}`, 'warn');
                }
                while (st.queue.length && recent() < st.budget) realPost(st.queue.shift().args);
                paint();
            }, 500);
            setInterval(() => {   // captcha watch
                const on = isCaptchaActive();
                if (on && !st.captcha) { st.captcha = true; st.queue.length = 0; Logger.log('System', 'Captcha on screen: all sending stopped until it is solved', 'warn'); }
                else if (!on && st.captcha) {
                    st.captcha = false;
                    if (Date.now() - st.lastCap > 6 * 3600000) st.level = 0;
                    const mins = BACKOFF_MIN[Math.min(st.level, BACKOFF_MIN.length - 1)];
                    st.until = Date.now() + mins * 60000; st.level++; st.lastCap = Date.now();
                    Storage.save('safe_cap_level', st.level); Storage.save('safe_cap_last', st.lastCap);
                    Logger.log('System', `Captcha solved. Modules wait ${mins} min before sending again (scheduled attacks still go)`, 'warn');
                }
                paint();
            }, 1000);
            // circuit breaker: three errors in a row (within 30 minutes) pause a module
            const health = {};   // per module: last error / last success, for the dots on the tabs
            const noteLog = (id, msg, type) => {
                const h = health[id] = health[id] || {};
                if (type === 'error') { h.err = Date.now(); h.errMsg = msg; } else if (type === 'success') { h.ok = Date.now(); h.okMsg = msg; }
                if (NO_BREAKER.has(id) || st.dry || st.captcha) return;
                if (type === 'success') { st.fails[id] = 0; return; }
                if (type !== 'error') return;
                if (Date.now() - (st.lastFail[id] || 0) > 30 * 60000) st.fails[id] = 0;
                st.lastFail[id] = Date.now(); st.fails[id] = (st.fails[id] || 0) + 1;
                if (st.fails[id] >= 3 && !st.paused[id]) {
                    st.paused[id] = { at: Date.now(), why: msg };
                    Logger.log('System', `${label(id)} paused after 3 errors in a row (last: ${msg}). It resumes by itself in 30 min, or press Resume.`, 'error');
                    paint();
                }
            };
            setInterval(() => { for (const id of Object.keys(st.paused)) if (Date.now() - st.paused[id].at > 30 * 60000) resume(id, 'after 30 min'); }, 30000);
            const resume = (id, how) => { delete st.paused[id]; st.fails[id] = 0; Logger.log('System', `${label(id)} resumed ${how}`, 'success'); paint(); };
            const wallMs = (ms) => { try { const off = uw.Timestamp && uw.Timestamp.serverGMTOffset ? uw.Timestamp.serverGMTOffset() : 0; const skew = uw.Timestamp && uw.Timestamp.server ? uw.Timestamp.server() * 1000 - Date.now() : 0; return new Date(ms + skew + off * 1000).toISOString().substr(11, 5); } catch (e) { return new Date(ms).toLocaleTimeString(); } };
            const paint = () => {
                $('#gpb-safe-dry').attr('class', 'gpb-toggle ' + (st.dry ? 'on' : ''));
                $('#gpb-dry-badge').toggle(st.dry);
                const parts = [`${recent()}/${st.budget} game actions in the last minute`];
                if (st.queue.length) parts.push(`${st.queue.length} queued`);
                if (st.captcha) parts.push('captcha on screen: nothing is sent');
                else if (Date.now() < st.until) parts.push(`captcha backoff until ${wallMs(st.until)}`);
                if (st.rest === 'short break') parts.push(`short break until ${new Date(st.brk.until).toTimeString().substr(0, 5)}`);
                else if (st.rest) parts.push(`resting until ${st.hours.from}`);
                $('#gpb-safe-hours').attr('class', 'gpb-toggle ' + (st.hours.on ? 'on' : '')); $('#gpb-safe-breaks').attr('class', 'gpb-toggle ' + (st.hours.breaks ? 'on' : ''));
                if (!$('#gpb-safe-from').is(':focus')) $('#gpb-safe-from').val(st.hours.from); if (!$('#gpb-safe-to').is(':focus')) $('#gpb-safe-to').val(st.hours.to);
                $('#gpb-safe-hours-row2').toggle(st.hours.on);
                const refs = Object.entries(memory());
                $('#gpb-safe-mem').text(refs.length ? `${refs.length} refused action${refs.length > 1 ? 's' : ''} remembered` : 'No refused actions remembered');
                $('#gpb-safe-mem-forget').toggle(refs.length > 0);
                $('#gpb-safe-mem-list').html(refs.sort((x, y) => y[1].last - x[1].last).map(([k, r]) => `<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(k)}">${esc(label(r.id || k.split('|')[0]))} ×${r.count}: ${esc(r.msg)} · ${refusedWait(k) ? 'next try in ' + esc(fmtWait(refusedWait(k))) : 'may try again'}</div>`).join(''));
                $('#gpb-safe-status').text(parts.join(' · '));
                const ids = Object.keys(st.paused);
                $('#gpb-safe-paused').html(ids.map(id => `<div style="display:flex;justify-content:space-between;align-items:center;margin-top:3px;"><span style="color:#ff6b6b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px;" title="${esc(st.paused[id].why)}">⏸ ${esc(label(id))}: ${esc(st.paused[id].why)}</span><span class="gpb-btn gpb-safe-resume" data-id="${esc(id)}">Resume</span></div>`).join(''));
            };
            const setDry = (on) => { st.dry = on; Storage.save('safe_dry', on); if (on) st.queue.length = 0; Logger.log('System', on ? 'Dry run ON: modules only log what they would send' : 'Dry run OFF: modules send for real', on ? 'warn' : 'success'); paint(); };
            const setBudget = (n) => { st.budget = Math.max(5, Math.min(120, parseInt(n) || 30)); Storage.save('safe_budget', st.budget); paint(); };
            const setHours = (patch) => {
                const h = Object.assign({}, st.hours, patch);
                if (minutesOf(h.from) === null) h.from = st.hours.from; if (minutesOf(h.to) === null) h.to = st.hours.to;
                h.from = h.from.padStart(5, '0'); h.to = h.to.padStart(5, '0');
                st.hours = h; Storage.save('safe_hours', h); st.brk = { next: 0, until: 0 };
                if ('on' in patch) Logger.log('System', h.on ? `Activity hours ON: modules act ${h.from}–${h.to} (your PC time)${h.breaks ? ', with random short breaks' : ''}` : 'Activity hours OFF: modules act around the clock', 'info');
                paint();
            };
            const forget = () => { mem = {}; saveMem(); Logger.log('System', 'Refused actions forgotten: modules may try them again', 'info'); paint(); };
            return { post, get, blocked, noteLog, resume, paint, setDry, setBudget, setHours, forget, state: st, memory, inHours, health };
        })();

        // the view of the game a module gets: same window, gated requests, a logger that feeds the circuit breaker
        const tabModules = {};   // tab -> module ids, for the health dots
        const moduleCtx = (id) => {
            const gpAjax = { ajaxPost: (...a) => Safety.post(id, a), ajaxGet: (...a) => Safety.get(id, a) };
            const uwView = new Proxy(uw, { get: (t, k) => k === 'gpAjax' ? gpAjax : t[k] });
            const log = { log: (m, msg, type = 'info') => { Logger.log(m, msg, type); Safety.noteLog(id, msg, type); } };
            const post = (model_url, action_name, args, town_id) => { const data = { model_url, action_name, arguments: args }; if (town_id) data.town_id = town_id; Safety.post(id, ['frontend_bridge', 'execute', data]); };
            const add = (opts) => { if (opts && opts.tab) (tabModules[opts.tab] = tabModules[opts.tab] || new Set()).add(id); return ctx.addModule(opts); };
            return Object.assign({}, ctx, { uw: uwView, gpPost: post, Logger: log, blocked: () => Safety.blocked(id), addModule: add });
        };

        // ─── CSS ────────────────────────────────────────────────────────────────────
        const css = `
            #gpb-panel {
                position: fixed; top: 60px; right: 10px; width: 440px; max-width: calc(100vw - 20px);
                background: rgba(13,17,23,0.97); border: 1px solid #30363d; border-radius: 10px;
                z-index: 99999; font-family: 'Segoe UI', system-ui, sans-serif; color: #c9d1d9;
                box-shadow: 0 8px 32px rgba(0,0,0,0.7), 0 0 0 1px rgba(88,166,255,0.1);
                user-select: none; min-width: 340px; backdrop-filter: blur(10px);
                resize: horizontal; overflow: hidden;   /* drag the right edge to change the width */
            }
            #gpb-header {
                display: flex; align-items: center; justify-content: space-between;
                padding: 10px 14px;
                background: linear-gradient(135deg, rgba(88,166,255,0.15), rgba(63,185,80,0.08));
                border-radius: 10px 10px 0 0; border-bottom: 1px solid #21262d; cursor: move;
            }
            #gpb-header .gpb-title { font-size: 14px; font-weight: 700; color: #58a6ff; letter-spacing: 1px; }
            #gpb-header .gpb-version { font-size: 10px; color: #6e7681; }
            #gpb-minimize { cursor: pointer; color: #6e7681; font-size: 16px; line-height: 1; padding: 2px 6px; border-radius: 4px; transition: all 0.15s; }
            #gpb-minimize:hover { background: #21262d; color: #c9d1d9; }
            #gpb-panel *, #gpb-panel *::before, #gpb-panel *::after { box-sizing: border-box; }
            #gpb-body { padding: 8px; max-height: calc(100vh - 140px); overflow-y: auto; }
            #gpb-body::-webkit-scrollbar { width: 5px; } #gpb-body::-webkit-scrollbar-thumb { background: #30363d; border-radius: 3px; }
            #gpb-tabs { display: flex; flex-wrap: wrap; gap: 3px; margin-bottom: 8px; background: #161b22; border-radius: 6px; padding: 3px; }
            .gpb-tab-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-left: 4px; vertical-align: middle; background: transparent; }
            .gpb-tab { flex: 1 1 68px; white-space: nowrap; text-align: center; padding: 6px 6px; font-size: 11px; font-weight: 600; border-radius: 4px; cursor: pointer; color: #6e7681; transition: all 0.15s; letter-spacing: 0.3px; }
            .gpb-tab:hover { color: #c9d1d9; }
            .gpb-tab.active { background: #21262d; color: #58a6ff; box-shadow: 0 1px 3px rgba(0,0,0,0.4); }
            .gpb-section { display: none; }
            .gpb-section.active { display: block; }
            .gpb-module { background: #161b22; border: 1px solid #21262d; border-radius: 8px; margin-bottom: 6px; overflow: hidden; }
            .gpb-module-header { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; cursor: pointer; }
            .gpb-module-header:hover { background: rgba(255,255,255,0.03); }
            .gpb-module-name { font-size: 12px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
            .gpb-status-dot { width: 7px; height: 7px; border-radius: 50%; background: #3a3a3a; transition: background 0.3s; }
            .gpb-status-dot.on { background: #3fb950; box-shadow: 0 0 6px #3fb950; }
            .gpb-status-dot.warn { background: #ffd93d; box-shadow: 0 0 6px #ffd93d; }
            .gpb-toggle { width: 36px; height: 18px; background: #21262d; border-radius: 9px; position: relative; cursor: pointer; transition: background 0.2s; border: 1px solid #30363d; }
            .gpb-toggle.on { background: #196c2e; border-color: #3fb950; }
            .gpb-toggle::after { content: ''; position: absolute; width: 14px; height: 14px; border-radius: 50%; background: #6e7681; top: 1px; left: 1px; transition: all 0.2s; }
            .gpb-toggle.on::after { background: #3fb950; left: 19px; }
            .gpb-module-body { padding: 8px 12px 10px; border-top: 1px solid #21262d; display: none; }
            .gpb-module-body.open { display: block; }
            .gpb-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; font-size: 11px; }
            .gpb-label { color: #8b949e; }
            .gpb-btn-group { display: flex; gap: 3px; }
            .gpb-btn { padding: 3px 8px; font-size: 10px; font-weight: 600; border-radius: 4px; cursor: pointer; background: #21262d; border: 1px solid #30363d; color: #8b949e; transition: all 0.15s; }
            .gpb-btn:hover { border-color: #58a6ff; color: #58a6ff; }
            .gpb-btn.active { background: #0d419d; border-color: #58a6ff; color: #58a6ff; }
            .gpb-btn.danger { background: #3d0000; border-color: #f85149; color: #f85149; }
            .gpb-btn.success { background: #0f2d1a; border-color: #3fb950; color: #3fb950; }
            .gpb-input { background: #0d1117; border: 1px solid #30363d; border-radius: 4px; padding: 3px 7px; font-size: 11px; color: #c9d1d9; width: 70px; outline: none; }
            .gpb-input:focus { border-color: #58a6ff; }
            .gpb-select { background: #0d1117; border: 1px solid #30363d; border-radius: 4px; padding: 3px 6px; font-size: 11px; color: #c9d1d9; outline: none; }
            .gpb-stat { font-size: 10px; color: #3fb950; font-weight: 600; }
            #gpb-log-entries { user-select: text; cursor: text; height: 280px; resize: vertical; min-height: 120px; overflow-y: auto; background: #0d1117; border: 1px solid #21262d; border-radius: 6px; padding: 6px; font-size: 11px; font-family: 'Consolas', monospace; }
            #gpb-log-entries::-webkit-scrollbar { width: 4px; }
            #gpb-log-entries::-webkit-scrollbar-track { background: #0d1117; }
            #gpb-log-entries::-webkit-scrollbar-thumb { background: #30363d; border-radius: 2px; }
            .gpb-divider { border: none; border-top: 1px solid #21262d; margin: 6px 0; }
            .gpb-schedule-item { background: #0d1117; border: 1px solid #21262d; border-radius: 6px; padding: 6px 8px; margin-bottom: 4px; font-size: 10px; display: flex; align-items: center; justify-content: space-between; }
            .gpb-schedule-item .gpb-del { cursor: pointer; color: #f85149; font-size: 13px; line-height: 1; }
            .gpb-progress { height: 3px; background: #21262d; border-radius: 2px; margin-top: 4px; overflow: hidden; }
            .gpb-progress-bar { height: 100%; background: linear-gradient(90deg, #58a6ff, #3fb950); border-radius: 2px; transition: width 0.5s; }
            #gpb-panel.collapsed #gpb-body { display: none; }
            #gpb-panel.collapsed { border-radius: 10px; }
        `;
        $('head').append($('<style>').text(css));

        // ─── Panel shell (tabs are added by the modules) ────────────────────────────
        $('body').append(`
        <div id="gpb-panel">
            <div id="gpb-header">
                <div>
                    <div class="gpb-title">⚡ GrepoBot Pro</div>
                    <div class="gpb-version"><span id="gpb-version">v3.1.0</span> <span id="gpb-dry-badge" style="display:none;background:#5a4a00;color:#ffd93d;padding:0 4px;border-radius:3px;font-weight:700;">DRY RUN</span></div>
                </div>
                <span id="gpb-minimize">▼</span>
            </div>
            <div id="gpb-body">
                <div id="gpb-tabs">
                    <div class="gpb-tab" id="gpb-tab-log" data-tab="log">📋 Log</div>
                </div>
                <div id="gpb-sections">
                    <div class="gpb-section" data-section="log">
                        <div class="gpb-module" style="padding:6px 10px;">
                            <div class="gpb-row" style="margin-bottom:4px;"><span class="gpb-label" title="Every module logs what it would send and sends nothing. Reading the game still works.">Dry run (send nothing)</span><div class="gpb-toggle" id="gpb-safe-dry"></div></div>
                            <div class="gpb-row" style="margin-bottom:2px;"><span class="gpb-label" title="Above this, modules wait in a queue. Scheduled attacks are never held back.">Max game actions a minute</span><input class="gpb-input" id="gpb-safe-budget" type="number" min="5" max="120" style="width:50px"></div>
                            <div class="gpb-row" style="margin-bottom:2px;"><span class="gpb-label" title="Modules only act in these hours (your PC's clock). Scheduled attacks always go.">Activity hours</span><div class="gpb-toggle" id="gpb-safe-hours"></div></div>
                            <div id="gpb-safe-hours-row2">
                                <div class="gpb-row" style="margin-bottom:2px;"><span class="gpb-label">From / to (your PC time)</span><span><input class="gpb-input" id="gpb-safe-from" type="text" placeholder="08:00" style="width:46px"> – <input class="gpb-input" id="gpb-safe-to" type="text" placeholder="01:00" style="width:46px"></span></div>
                                <div class="gpb-row" style="margin-bottom:2px;"><span class="gpb-label" title="Every 45–120 minutes the modules pause for 5–20 minutes, like a person stepping away.">Random short breaks</span><div class="gpb-toggle" id="gpb-safe-breaks"></div></div>
                            </div>
                            <div class="gpb-row" style="margin:2px 0;"><span class="gpb-label" id="gpb-safe-mem" style="cursor:pointer;" title="Click to show or hide the list. Each refusal makes the bot wait longer before the same action: 10 min, 40 min, 3 h, 11 h, then 7 days. A success clears it."></span><span class="gpb-btn" id="gpb-safe-mem-forget" style="font-size:9px;padding:1px 6px;">Forget</span></div>
                            <div id="gpb-safe-mem-list" style="display:none;font-size:9px;color:#8b949e;max-height:80px;overflow-y:auto;"></div>
                            <div id="gpb-safe-status" style="font-size:9px;color:#6e7681;"></div>
                            <div class="gpb-row" style="margin:6px 0 0;"><span class="gpb-label" title="Saves templates, build orders, research queues, schedules and every setting to a file, to load on another PC or browser.">Settings file</span>
                                <span class="gpb-btn-group"><span class="gpb-btn" id="gpb-set-export">Export</span><span class="gpb-btn" id="gpb-set-import">Import</span></span></div>
                            <input type="file" id="gpb-set-file" accept=".json,application/json" style="display:none">
                            <div id="gpb-set-msg" style="font-size:9px;"></div>
                            <div id="gpb-safe-paused" style="font-size:10px;"></div>
                        </div>
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                            <span style="font-size:11px;font-weight:600;color:#8b949e;">Activity Log</span>
                            <div style="display:flex;gap:4px;"><div class="gpb-btn" id="gpb-log-copy">Copy</div><div class="gpb-btn" id="gpb-log-clear">Clear</div></div>
                        </div>
                        <div id="gpb-log-entries"></div>
                    </div>
                </div>
            </div>
        </div>`);

        // the panel remembers the width you drag it to
        (function () {
            const w = parseInt(Storage.load('panel_w', 0));
            if (w >= 340) $('#gpb-panel').css('width', Math.min(w, window.innerWidth - 20) + 'px');
            let t = null;
            try { new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => { const now = Math.round($('#gpb-panel').outerWidth()); if (now >= 340 && !$('#gpb-panel').hasClass('collapsed')) Storage.save('panel_w', now); }, 400); }).observe(document.getElementById('gpb-panel')); } catch (e) {}
        })();

        $('#gpb-minimize').on('click', function () {
            const collapsed = $('#gpb-panel').toggleClass('collapsed').hasClass('collapsed');
            $(this).text(collapsed ? '▲' : '▼');
        });

        $(document).on('click', '.gpb-tab', function () {
            const tab = $(this).attr('data-tab');
            $('.gpb-tab').removeClass('active');
            $(this).addClass('active');
            $('.gpb-section').removeClass('active');
            $(`.gpb-section[data-section="${tab}"]`).addClass('active');
        });

        $(document).on('click', '.gpb-module-header', function (e) {
            if ($(e.target).hasClass('gpb-toggle') || $(e.target).closest('.gpb-toggle').length) return;
            $(this).next('.gpb-module-body').toggleClass('open');
        });

        (function () {
            let isDragging = false, startX, startY, origX, origY;
            $('#gpb-header').on('mousedown', function (e) {
                isDragging = true; startX = e.clientX; startY = e.clientY;
                const pos = $('#gpb-panel').position(); origX = pos.left; origY = pos.top; e.preventDefault();
            });
            $(document).on('mousemove', function (e) {
                if (!isDragging) return;
                $('#gpb-panel').css({ left: origX + e.clientX - startX, top: origY + e.clientY - startY, right: 'auto' });
            }).on('mouseup', () => isDragging = false);
        })();

        $('#gpb-safe-dry').on('click', () => Safety.setDry(!Safety.state.dry));
        $('#gpb-safe-budget').val(Safety.state.budget).on('change', function () { Safety.setBudget($(this).val()); $(this).val(Safety.state.budget); });
        $('#gpb-safe-hours').on('click', () => Safety.setHours({ on: !Safety.state.hours.on }));
        $('#gpb-safe-breaks').on('click', () => Safety.setHours({ breaks: !Safety.state.hours.breaks }));
        $('#gpb-safe-from').on('change', function () { Safety.setHours({ from: $(this).val() }); });
        $('#gpb-safe-to').on('change', function () { Safety.setHours({ to: $(this).val() }); });
        $('#gpb-safe-mem').on('click', () => $('#gpb-safe-mem-list').toggle());
        $('#gpb-safe-mem-forget').on('click', () => Safety.forget());
        $(document).on('click', '.gpb-safe-resume', function () { Safety.resume($(this).attr('data-id'), 'by you'); });
        Safety.paint();

        // ─── module health: a dot on each tab ──────────────────────────────────
        // red: paused by the circuit breaker · yellow: an error in the last 10 min · green: worked in the last 30 min · none: quiet
        const paintHealth = () => {
            const now = Date.now();
            for (const [tab, ids] of Object.entries(tabModules)) {
                let worst = 0; const lines = [];
                for (const id of ids) {
                    const h = Safety.health[id] || {}, paused = Safety.state.paused[id];
                    const lvl = paused ? 3 : h.err && now - h.err < 600000 && !(h.ok > h.err) ? 2 : h.ok && now - h.ok < 1800000 ? 1 : 0;
                    worst = Math.max(worst, lvl);
                    lines.push(`${id}: ${paused ? 'paused (' + paused.why + ')' : lvl === 2 ? 'error: ' + h.errMsg : lvl === 1 ? 'working' : 'quiet'}`);
                }
                const $t = $(`.gpb-tab[data-tab="${tab}"]`); if (!$t.length) continue;
                let $d = $t.find('.gpb-tab-dot'); if (!$d.length) $d = $('<span class="gpb-tab-dot"></span>').appendTo($t);
                $d.css({ background: ['transparent', '#3fb950', '#ffd93d', '#f85149'][worst], 'box-shadow': worst ? '0 0 4px ' + ['', '#3fb950', '#ffd93d', '#f85149'][worst] : 'none' });
                $t.attr('title', lines.join('\n'));
            }
        };
        setInterval(paintHealth, 3000);

        // ─── settings file: export / import every grepobot_ key ────────────────
        const SKIP = /^grepobot_(safe_cap_|safe_refused_|panel_w$)/;   // per-browser things: captcha history, refusals, panel width
        const setMsg = (t, c) => { $('#gpb-set-msg').css('color', c || '#8b949e').text(t); };
        $('#gpb-set-export').on('click', () => {
            const data = {};
            for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('grepobot_') && !SKIP.test(k)) data[k] = localStorage.getItem(k); }
            const file = { app: 'GrepoBot Pro', version: ($('#gpb-version').text() || '').replace(/^v/, ''), exported: new Date().toISOString(), world: (uw.Game && (uw.Game.world_id || uw.Game.world)) || null, keys: data };
            const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }));
            const a = document.createElement('a'); a.href = url; a.download = `grepobot-settings-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
            setMsg(`Exported ${Object.keys(data).length} settings.`, '#3fb950'); Logger.log('System', `Settings exported (${Object.keys(data).length} entries)`, 'success');
        });
        let pendingImport = null;
        $('#gpb-set-import').on('click', () => { $('#gpb-set-file').val('').trigger('click'); });
        $('#gpb-set-file').on('change', function () {
            const f = this.files && this.files[0]; if (!f) return;
            const r = new FileReader();
            r.onload = () => {
                try {
                    const file = JSON.parse(r.result);
                    if (!file || file.app !== 'GrepoBot Pro' || typeof file.keys !== 'object') throw new Error('not a GrepoBot settings file');
                    const keys = Object.keys(file.keys).filter(k => k.startsWith('grepobot_') && !SKIP.test(k) && typeof file.keys[k] === 'string');
                    for (const k of keys) JSON.parse(file.keys[k]);   // every value must be valid
                    pendingImport = { keys, file };
                    $('#gpb-set-msg').html(`<span style="color:#ffd93d;">Replace your settings with ${keys.length} from ${esc(f.name)} (v${esc(file.version || '?')}, ${esc((file.exported || '').slice(0, 10))})?</span> <span class="gpb-btn success" id="gpb-set-yes" style="font-size:9px;padding:1px 6px;">Yes, import</span> <span class="gpb-btn" id="gpb-set-no" style="font-size:9px;padding:1px 6px;">Cancel</span>`);
                } catch (e) { pendingImport = null; setMsg('Import failed: ' + e.message, '#ff6b6b'); }
            };
            r.readAsText(f);
        });
        $(document).on('click', '#gpb-set-no', () => { pendingImport = null; setMsg(''); });
        $(document).on('click', '#gpb-set-yes', () => {
            if (!pendingImport) return;
            for (const k of pendingImport.keys) localStorage.setItem(k, pendingImport.file.keys[k]);
            Logger.log('System', `Settings imported (${pendingImport.keys.length} entries). Reload Grepolis to use them.`, 'success');
            $('#gpb-set-msg').html('<span style="color:#3fb950;">Imported. Reload Grepolis (F5) so every module picks them up.</span>');
            pendingImport = null;
        });

        $('#gpb-log-clear').on('click', () => { Logger.entries = []; Logger.render(); });
        // Copies the whole log as plain text, oldest line first
        $('#gpb-log-copy').on('click', function () {
            const text = Logger.entries.slice().reverse().map(e => `[${e.time}] [${e.module}] ${e.msg}`).join('\n');
            const done = () => { const $b = $('#gpb-log-copy'); $b.text('Copied ✓'); setTimeout(() => $b.text('Copy'), 1500); };
            const fallback = () => {
                const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
                document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) {} ta.remove();
            };
            try { navigator.clipboard.writeText(text).then(done, fallback); } catch (e) { fallback(); }
        });
        $('#gpb-log-entries').on('mousedown', e => e.stopPropagation());   // selecting text never drags the panel

        // Adds a card to a tab. The tab is created (before the Log tab) if it does not exist yet.
        const addModule = ({ tab, tabLabel, html }) => {
            let $sec = $(`.gpb-section[data-section="${tab}"]`);
            if (!$sec.length) {
                $sec = $(`<div class="gpb-section" data-section="${tab}"></div>`);
                $('#gpb-sections').append($sec);
                const $tab = $(`<div class="gpb-tab" data-tab="${tab}"></div>`).text(tabLabel || tab);
                $('#gpb-tab-log').before($tab);
                if (!$('.gpb-tab.active').length) { $tab.addClass('active'); $sec.addClass('active'); }
            }
            const $card = $(html.trim());
            $sec.append($card);
            return $card;
        };

        // ─── Module loader ──────────────────────────────────────────────────────────
        const ctx = { uw, $, Storage, Logger, sleep, rand, isCaptchaActive, gpPost, esc, islandTownIds, addModule };
        const pending = [];
        uw.GPB = { register: (name, fn) => { pending.push({ name, fn }); } };
        if (uw._GPB_TEST) uw.GPB._test = { moduleCtx, Safety };   // simulator only

        const BASE = uw._GPB_APP_BASE || 'https://grepolismanager.base44.app';

        const fetchText = async (path) => {
            // Local mode: a single-file userscript ships every file inside itself, no server needed
            if (uw._GPB_LOCAL && uw._GPB_LOCAL.files && typeof uw._GPB_LOCAL.files[path] === 'string') return uw._GPB_LOCAL.files[path];
            if (uw._GPB_LOCAL) throw new Error('file missing from the local build');
            const res = await bridgeRequest('GET', BASE + path + '?v=' + Date.now());
            if (res.status !== 200) throw new Error('HTTP ' + res.status);
            const text = res.text || '';
            if (/^\s*</.test(text)) throw new Error('file not found (server returned a web page)');
            return text;
        };

        const injectScript = (id, code) => new Promise((resolve, reject) => {
            const url = URL.createObjectURL(new Blob([code + '\n//# sourceURL=gpb-module-' + id + '.js'], { type: 'application/javascript' }));
            const s = document.createElement('script');
            s.src = url;
            s.onload = () => { URL.revokeObjectURL(url); resolve(); };
            s.onerror = () => { URL.revokeObjectURL(url); reject(new Error('script was blocked or failed to run')); };
            (document.head || document.documentElement).appendChild(s);
        });

        const loadModules = async () => {
            let manifest;
            try { manifest = JSON.parse(await fetchText('/gpb/manifest.json')); }
            catch (e) { Logger.log('System', 'Could not load the module list: ' + e.message, 'error'); return; }
            if (manifest.version) $('#gpb-version').text('v' + manifest.version);
            const list = (manifest.modules || []).filter(m => m && /^[a-z0-9_-]+$/.test(m.id || '') && m.enabled !== false);

            // download everything in parallel, then start the modules one by one in manifest order
            const downloads = await Promise.all(list.map(m =>
                fetchText('/gpb/modules/' + m.id + '.js').then(code => ({ m, code }), err => ({ m, err }))
            ));

            let ok = 0; const failed = [];
            for (const d of downloads) {
                const id = d.m.id;
                try {
                    if (d.err) throw d.err;
                    pending.length = 0;
                    await injectScript(id, d.code);
                    if (!pending.length) throw new Error('module did not register itself');
                    let started = true;
                    for (const entry of pending.splice(0)) { if (!safeModule(entry.name, () => entry.fn(moduleCtx(entry.name)))) started = false; }
                    if (!started) throw new Error('see error above');
                    ok++;
                } catch (e) {
                    failed.push(id);
                    Logger.log('System', `Module "${id}" failed: ${e.message}`, 'error');
                }
            }
            Logger.log('System', `${ok}/${list.length} modules loaded` + (failed.length ? ` (failed: ${failed.join(', ')})` : ''), failed.length ? 'warn' : 'success');
        };

        Logger.log('System', '⚡ GrepoBot Pro core started, loading modules...', 'info');
        loadModules();
    }

})();
