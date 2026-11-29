// GrepoBot Pro - Module: Attack Scheduler (v3: unit picker, automatic travel time, automatic transport ships)
// Game calls used (from the game's own attack window):
//   read  : town_info/attack     { id: target }                              -> json.distance, json.same_island
//   send  : town_info/send_units { <unit>: n, ..., id: target, type: 'attack' | 'support' }
// Travel time uses the game's own helper (helpers/runtime), transports use data/units.calculateCapacity.
window.GPB.register('attack', function (ctx) {
    const { uw, $, Storage, Logger, esc, sleep, addModule } = ctx;

    addModule({ tab: 'attack', tabLabel: '🗓 Attack', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-atk-dot"></div>Attack Scheduler</div>
            </div>
            <div class="gpb-module-body open">
                <div id="gpb-atk-clock" style="font-size:9px;color:#6e7681;margin-bottom:6px;">Clock: syncing…</div>
                <div class="gpb-row"><span class="gpb-label">From town</span><select class="gpb-select" id="gpb-atk-from" style="width:130px;font-size:10px;"></select></div>
                <div class="gpb-row"><span class="gpb-label">Target town ID</span><input class="gpb-input" id="gpb-atk-target" type="number" placeholder="12345" style="width:80px"></div>
                <div class="gpb-row"><span class="gpb-label">Mission</span><div class="gpb-btn-group"><div class="gpb-btn" id="gpb-atk-mis-attack">Attack</div><div class="gpb-btn" id="gpb-atk-mis-support">Support</div></div></div>
                <div class="gpb-row"><span class="gpb-label">Land (server time)</span><input class="gpb-input" id="gpb-atk-time" type="text" placeholder="14:30:00" style="width:80px"></div>
                <div style="font-size:10px;color:#8b949e;margin:4px 0;display:flex;justify-content:space-between;align-items:center;">
                    <span>Units to send</span>
                    <span><span class="gpb-btn" id="gpb-atk-all" style="font-size:9px;padding:2px 6px;">All</span> <span class="gpb-btn" id="gpb-atk-none" style="font-size:9px;padding:2px 6px;">None</span></span>
                </div>
                <div id="gpb-atk-units" style="display:grid;grid-template-columns:repeat(2,1fr);gap:3px;margin-bottom:6px;"></div>
                <div class="gpb-row"><span class="gpb-label">Add transport ships automatically</span><div class="gpb-btn-group"><div class="gpb-btn" id="gpb-atk-tr-on">ON</div><div class="gpb-btn" id="gpb-atk-tr-off">OFF</div></div></div>
                <div class="gpb-btn" id="gpb-atk-calc" style="width:100%;text-align:center;margin:2px 0;">Calculate travel time</div>
                <div id="gpb-atk-preview" style="font-size:10px;color:#8b949e;margin:4px 0;min-height:14px;"></div>
                <div class="gpb-row"><span class="gpb-label">Travel time override</span><input class="gpb-input" id="gpb-atk-travel" type="text" placeholder="auto" style="width:80px"></div>
                <div class="gpb-row"><span class="gpb-label" title="The server adds a random ±10 s to every trip. With this on, the bot sends, reads the arrival, and cancels and resends until it lands within your tolerance, or the window closes.">Exact landing (retry)</span><div class="gpb-btn-group"><div class="gpb-btn gpb-atk-ex" data-ex="off">Off</div><div class="gpb-btn gpb-atk-ex" data-ex="0">±0</div><div class="gpb-btn gpb-atk-ex" data-ex="1">±1</div><div class="gpb-btn gpb-atk-ex" data-ex="2">±2</div></div></div>
                <div class="gpb-row"><span class="gpb-label" title="Around: within ±N of your time. At or before: never later than your time. At or after: never earlier.">Landing side</span><div class="gpb-btn-group"><div class="gpb-btn gpb-atk-side" data-side="around">±</div><div class="gpb-btn gpb-atk-side" data-side="before">at or before</div><div class="gpb-btn gpb-atk-side" data-side="after">at or after</div></div></div>
                <div class="gpb-row"><span class="gpb-label" title="Each cancelled try shows the target an incoming that disappears. Fewer tries = less visible, lower hit rate.">Max tries</span><input class="gpb-input" id="gpb-atk-maxtries" type="number" min="1" max="20" step="1" style="width:50px"></div>
                <div id="gpb-atk-spread" style="font-size:9px;color:#6e7681;margin:-2px 0 6px;"></div>
                <div class="gpb-row"><span class="gpb-label" title="Add one entry per town with the same target and landing time. Together: all aim at the same second. In order: each next entry lands the gap later. When one entry keeps a try, the others that have not landed yet aim at where it really landed.">Wave</span><div class="gpb-btn-group"><div class="gpb-btn gpb-atk-wave" data-wave="off">Off</div><div class="gpb-btn gpb-atk-wave" data-wave="together">Together</div><div class="gpb-btn gpb-atk-wave" data-wave="order">In order</div></div></div>
                <div class="gpb-row" id="gpb-atk-gap-row"><span class="gpb-label" title="Seconds between entries in an In order wave">Gap between landings (s)</span><input class="gpb-input" id="gpb-atk-gap" type="number" min="1" max="60" step="1" style="width:50px"></div>
                <div id="gpb-atk-wave-info" style="font-size:9px;color:#6e7681;margin:-2px 0 6px;"></div>
                <div class="gpb-row"><span class="gpb-label">Send early (ms)</span><input class="gpb-input" id="gpb-atk-adjust" type="number" step="50" value="0" style="width:80px"></div>
                <div class="gpb-btn success" id="gpb-atk-add" style="width:100%;text-align:center;margin:4px 0;">+ Add to schedule</div>
                <hr class="gpb-divider">
                <div id="gpb-atk-list"></div>
            </div>
        </div>` });

    // ─── game helpers ─────────────────────────────────────────────────────────
    const req = (name) => { try { return uw.require(name); } catch (e) { return null; } };
    const Runtime = () => req('helpers/runtime');
    const UnitsData = () => req('data/units');
    const gdUnit = (u) => (uw.GameData.units || {})[u];
    const isNaval = (u) => !!(gdUnit(u) && gdUnit(u).is_naval);
    const isFlying = (u) => !!(gdUnit(u) && gdUnit(u).flying);
    const townUnits = (tid) => { const t = uw.ITowns.towns[tid]; if (!t) return {}; const u = { ...t.units() }; delete u.militia; for (const k in u) if (!(u[k] > 0) || !gdUnit(k)) delete u[k]; return u; };

    // ─── clock (aligned with the game's own clock, which the game refreshes from every server reply) ───
    const hasServerClock = () => !!(uw.Timestamp && typeof uw.Timestamp.server === 'function');
    const OFFSET = () => {
        try { if (uw.Timestamp && typeof uw.Timestamp.serverGMTOffset === 'function') return uw.Timestamp.serverGMTOffset(); } catch (e) {}
        return (uw.Game && typeof uw.Game.server_gmt_offset === 'number') ? uw.Game.server_gmt_offset : 0;
    };
    const nowS = () => hasServerClock() ? uw.Timestamp.server() : Math.floor(Date.now() / 1000);
    let clockOffsetMs = null;
    const serverNowMs = () => clockOffsetMs !== null ? Date.now() + clockOffsetMs : nowS() * 1000;
    const syncClock = () => {
        if (!hasServerClock()) { $('#gpb-atk-clock').text('Clock: game clock not found, using your PC clock'); return; }
        const started = Date.now(), last = uw.Timestamp.server();
        const poll = setInterval(() => {
            const s = uw.Timestamp.server();
            if (s !== last) { clearInterval(poll); clockOffsetMs = s * 1000 - Date.now(); $('#gpb-atk-clock').text('Clock: aligned with the game clock (calibrate with "Send early")'); }
            else if (Date.now() - started > 3000) { clearInterval(poll); $('#gpb-atk-clock').text('Clock: whole-second precision only'); }
        }, 10);
    };
    setInterval(syncClock, 10 * 60 * 1000);   // re-align every 10 minutes

    const wallClock = (ts) => hasServerClock() ? new Date((ts + OFFSET()) * 1000).toISOString().substr(11, 8) : new Date(ts * 1000).toLocaleTimeString();
    const stamp = (ms) => hasServerClock() ? new Date(ms + OFFSET() * 1000).toISOString().substr(11, 12) : new Date(ms).toLocaleTimeString();
    const parseHMS = (str) => {
        const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec((str || '').trim());
        if (!m) return null;
        const h = +m[1], mi = +m[2], s = +(m[3] || 0);
        if (mi > 59 || s > 59) return null;
        return h * 3600 + mi * 60 + s;
    };
    const fmt = (s) => s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m ${s % 60}s` : s > 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
    const unitLabel = (u) => { try { const d = UnitsData(); if (d && d.getTranslatedUnitNamePlural) return d.getTranslatedUnitNamePlural(u) || u; } catch (e) {} return (gdUnit(u) && gdUnit(u).name) || u; };
    const unitsText = (units) => Object.entries(units).map(([u, n]) => `${n} ${unitLabel(u)}`).join(', ');
    const sameUnits = (a, b) => { const ka = Object.keys(a).sort(), kb = Object.keys(b).sort(); return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]); };

    // ─── state ────────────────────────────────────────────────────────────────
    let scheduled = Storage.load('as_list', []);
    let adjustMs = Storage.load('as_adjust', 0);
    let autoTransport = Storage.load('as_autotr', true);
    const autoFix = false;                                  // replaced by the retry mode (the server's travel time is random)
    let exact = (() => { const v = Storage.load('as_exact', 1); return v === null || v === 'off' ? null : [0, 1, 2].includes(v) ? v : 1; })();
    const MAX_TRIES = 20, DEFAULT_TRIES = 10, SPREAD_DEFAULT = 10, ROUTE_MIN_SAMPLES = 6;
    let side = ['around', 'before', 'after'].includes(Storage.load('as_side', 'around')) ? Storage.load('as_side', 'around') : 'around';
    let maxTries = Math.max(1, Math.min(MAX_TRIES, parseInt(Storage.load('as_maxtries', DEFAULT_TRIES)) || DEFAULT_TRIES));
    // acceptable landing band around the planned second, by side
    const band = (sd, n) => sd === 'before' ? [-n, 0] : sd === 'after' ? [0, n] : [-n, n];
    const outside = (err, b) => err < b[0] ? b[0] - err : err > b[1] ? err - b[1] : 0;
    const bandText = (sd, n) => sd === 'before' ? `at or before, up to ${n} s early` : sd === 'after' ? `at or after, up to ${n} s late` : `within ±${n} s`;
    let mission = Storage.load('as_mission', 'attack') === 'support' ? 'support' : 'attack';
    let waveMode = ['off', 'together', 'order'].includes(Storage.load('as_wave', 'off')) ? Storage.load('as_wave', 'off') : 'off';
    let waveGap = Math.max(1, Math.min(60, parseInt(Storage.load('as_wave_gap', 1)) || 1));
    const WAVE_FOLLOW_MAX = 12;   // a member follows a landing at most this many seconds away from its own plan
    let lastCalc = null;   // { from, target, chosen, units, travelSec, distance, same_island }
    $('#gpb-atk-adjust').val(adjustMs);

    const _before = scheduled.length;
    for (const a of scheduled) if (a.phase === 'trying') {
        Logger.log('Attack', `${a.fromName} → ${a.target}: the page reloaded while the bot was retrying. One try may still be travelling: check the movements list in the game.`, 'warn');
        a.sent = true;
    }
    scheduled = scheduled.filter(a => !a.sent && a.launchTs && a.units && (a.launchTs > nowS() + 1 || (a.exact != null && a.winEnd > nowS() + 1)));
    if (scheduled.length < _before) Logger.log('Attack', (_before - scheduled.length) + ' saved attack(s) expired or were from an older version and were removed.', 'warn');

    const paintTransport = () => { $('#gpb-atk-tr-on').toggleClass('active', autoTransport); $('#gpb-atk-tr-off').toggleClass('active', !autoTransport); $('.gpb-atk-ex').each(function () { const v = $(this).attr('data-ex'); $(this).toggleClass('active', v === 'off' ? exact === null : +v === exact); }); $('.gpb-atk-side').each(function () { $(this).toggleClass('active', $(this).attr('data-side') === side); }); $('#gpb-atk-maxtries').val(maxTries); paintSpread(); $('#gpb-atk-mis-attack').toggleClass('active', mission === 'attack'); $('#gpb-atk-mis-support').toggleClass('active', mission === 'support'); paintWave(); };
    // the open (not yet sent) wave a new entry would join: same target, mission and planned landing
    const openWave = (target, base) => scheduled.filter(a => a.wave && !a.sent && a.target === target && a.mission === mission && a.wave.mode === waveMode && a.wave.base === base);
    const paintWave = () => {
        $('.gpb-atk-wave').each(function () { $(this).toggleClass('active', $(this).attr('data-wave') === waveMode); });
        $('#gpb-atk-gap').val(waveGap); $('#gpb-atk-gap-row').toggle(waveMode === 'order');
        let info = '';
        if (waveMode !== 'off') {
            info = waveMode === 'together' ? 'Each entry you add with the same target and landing time joins the wave and aims at the same second.' : `Each entry you add with the same target and landing time joins the wave and lands ${waveGap} s after the one before.`;
            if (exact === null) info += ' Turn on Exact landing so members can follow each other.';
            else if (waveMode === 'order' && side === 'around' && waveGap <= 2 * exact) info += ` With ±${exact} the gap of ${waveGap} s can swap the order: use a bigger gap, or "at or after".`;
        }
        $('#gpb-atk-wave-info').text(info);
    };
    const clearCalc = () => { lastCalc = null; $('#gpb-atk-preview').text(''); };

    // ─── unit picker ──────────────────────────────────────────────────────────
    const renderUnitPicker = () => {
        const from = parseInt($('#gpb-atk-from').val()); const units = townUnits(from);
        const ids = Object.keys(units).sort((a, b) => (isNaval(a) - isNaval(b)) || a.localeCompare(b));
        clearCalc();
        if (!ids.length) { $('#gpb-atk-units').html('<div style="font-size:9px;color:#555;font-style:italic;grid-column:1/3;">No units in this town</div>'); return; }
        $('#gpb-atk-units').html(ids.map(u => `
            <div style="background:#0d1117;border:1px solid #21262d;border-radius:4px;padding:3px 5px;display:flex;align-items:center;justify-content:space-between;gap:4px;">
                <span style="font-size:9px;color:${isNaval(u) ? '#58a6ff' : '#8b949e'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(unitLabel(u))}">${esc(unitLabel(u))} <span style="color:#555">/${units[u]}</span></span>
                <input class="gpb-input gpb-atk-u" data-u="${esc(u)}" data-max="${units[u]}" type="number" min="0" max="${units[u]}" value="0" style="width:46px;padding:2px 4px;font-size:10px;">
            </div>`).join(''));
    };
    const chosenUnits = () => {
        const out = {};
        $('.gpb-atk-u').each(function () { const n = Math.min(parseInt($(this).val()) || 0, parseInt($(this).attr('data-max')) || 0); if (n > 0) out[$(this).attr('data-u')] = n; });
        return out;
    };

    // ─── distance from the server (the same data the game's attack window loads) ───
    const fetchAttackInfo = (from, target) => new Promise((resolve, reject) => {
        let done = false;
        const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('the game did not answer')); } }, 8000);
        try {
            uw.gpAjax.ajaxGet('town_info', 'attack', { id: target, town_id: from }, false, function (d) {
                if (done) return; done = true; clearTimeout(timer);
                const j = d && d.json;
                if (!j || j.distance === undefined) reject(new Error('no distance in the answer (is the target ID right?)'));
                else resolve({ distance: parseFloat(j.distance), same_island: !!j.same_island });
            });
        } catch (e) { clearTimeout(timer); reject(e); }
    });

    // Adds transport ships when ground units must cross water, using the game's own rule
    const withTransports = (from, units, same_island) => {
        const ids = Object.keys(units);
        const flyingOnly = ids.length > 0 && ids.every(isFlying);
        const hasGround = ids.some(u => !isNaval(u) && !isFlying(u));
        const anyNaval = ids.some(isNaval);
        if (flyingOnly || !hasGround || (!anyNaval && same_island)) return { units, note: '' };
        const D = UnitsData(); if (!D || !D.calculateCapacity) throw new Error('game ship-capacity helper not available');
        let cap = D.calculateCapacity(from, units);
        if (cap.total_capacity >= cap.needed_capacity) return { units, note: '' };
        if (!autoTransport) throw new Error(`transport ships needed: room for ${cap.needed_capacity}, ships hold ${cap.total_capacity}`);
        const avail = townUnits(from), out = { ...units }, added = {};
        for (const ship of ['big_transporter', 'small_transporter']) {
            if (!gdUnit(ship)) continue;
            while (cap.total_capacity < cap.needed_capacity && (avail[ship] || 0) > (out[ship] || 0)) {
                out[ship] = (out[ship] || 0) + 1; added[ship] = (added[ship] || 0) + 1;
                cap = D.calculateCapacity(from, out);
            }
        }
        if (cap.total_capacity < cap.needed_capacity) throw new Error(`not enough transport ships in this town (room ${cap.total_capacity} of ${cap.needed_capacity} needed)`);
        return { units: out, note: Object.keys(added).length ? ' + ' + unitsText(added) + ' (added)' : '' };
    };

    const calculate = async () => {
        const from = parseInt($('#gpb-atk-from').val()), target = parseInt($('#gpb-atk-target').val());
        const chosen = chosenUnits();
        if (!from || !target) throw new Error('choose the origin town and the target town ID');
        if (!Object.keys(chosen).length) throw new Error('choose at least one unit');
        const info = await fetchAttackInfo(from, target);
        const plan = withTransports(from, chosen, info.same_island);
        const R = Runtime(); if (!R || !R.getSlowestRuntimeByDistance) throw new Error('game travel-time helper not available');
        const rawTravel = Math.round(R.getSlowestRuntimeByDistance({ ...plan.units }, info.distance));
        if (!(rawTravel > 0)) throw new Error('travel time could not be calculated');
        const corr = autoFix ? learned() : 0, travelSec = rawTravel + corr;
        lastCalc = { from, target, chosen, units: plan.units, travelSec, rawTravel, distance: info.distance, same_island: info.same_island };
        paintSpread(routeKey(from, target, plan.units));
        $('#gpb-atk-preview').html(`Travel <b style="color:#ffd93d">${fmt(travelSec)}</b>${corr ? ` <span style="color:#6e7681">(game ${fmt(rawTravel)} ${signed(corr)} learned)</span>` : ''} · distance ${esc(info.distance)}${info.same_island ? ' · same island' : ''}<br>${esc(unitsText(chosen) + plan.note)}`);
        return lastCalc;
    };

    // ─── list ─────────────────────────────────────────────────────────────────
    const populateTowns = () => {
        const $sel = $('#gpb-atk-from'), cur = $sel.val(); $sel.html('');
        for (const [id, town] of Object.entries(uw.ITowns.towns)) $sel.append(`<option value="${id}">${esc(town.getName())}</option>`);
        $sel.val(cur && uw.ITowns.towns[cur] ? cur : String(uw.Game.townId));
        renderUnitPicker();
    };
    const renderList = () => {
        const $list = $('#gpb-atk-list');
        if (!scheduled.length) { $list.html('<div style="font-size:9px;color:#555;font-style:italic;">No attacks scheduled</div>'); return; }
        $list.html(scheduled.map((atk) => `
            <div class="gpb-schedule-item">
                <div style="min-width:0;">
                    <div style="font-weight:600;color:#c9d1d9;">${atk.mission === 'support' ? '🛡' : '⚔'} ${esc(atk.fromName)} → #${atk.target}${atk.wave ? ` <span style="background:#1f2a44;color:#79c0ff;padding:0 4px;border-radius:3px;font-weight:400;">Wave ${esc(atk.wave.id)} · ${atk.wave.idx + 1}${atk.wave.mode === 'order' ? ' (in order)' : ''}</span>` : ''}</div>
                    <div style="color:#8b949e;">Launch ${wallClock(atk.launchTs)} · Land ${wallClock(atk.landTs)} · travel ${fmt(atk.travelSec)}</div>
                    <div style="color:#8b949e;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(unitsText(atk.units))}">${esc(unitsText(atk.units))}</div>
                    <div><span id="gpb-atk-cd-${atk.id}" style="background:#21262d;padding:1px 4px;border-radius:3px;">--</span></div>
                </div>
                <span class="gpb-del" data-id="${atk.id}">✕</span>
            </div>`).join(''));
    };

    // ─── send ─────────────────────────────────────────────────────────────────
    // Movement ids before/after a launch, so the new movement can be found and read
    const movementIds = () => { try { return new Set(Object.keys(uw.MM.getModels().MovementsUnits || {})); } catch (e) { return null; } };
    const movementModel = (id) => { try { return (uw.MM.getModels().MovementsUnits || {})[id]; } catch (e) { return null; } };
    const signed = (s) => (s > 0 ? '+' : s < 0 ? '−' : '±') + Math.abs(s) + ' s';

    // Reads a time field from a movement whichever way the game exposes it
    const readTime = (m, key, getter) => {
        try { if (m.attributes && parseInt(m.attributes[key]) > 0) return parseInt(m.attributes[key]); } catch (e) {}
        try { if (typeof m.get === 'function' && parseInt(m.get(key)) > 0) return parseInt(m.get(key)); } catch (e) {}
        try { if (typeof m[getter] === 'function' && parseInt(m[getter]()) > 0) return parseInt(m[getter]()); } catch (e) {}
        return 0;
    };
    const arrivalOf = (m) => {
        const direct = readTime(m, 'arrival_at', 'getArrivalAt');
        if (direct) return { at: direct, exact: true };
        try { if (typeof m.getTimeLeft === 'function') { const left = parseInt(m.getTimeLeft()); if (left >= 0) return { at: nowS() + left, exact: false }; } } catch (e) {}
        return null;
    };
    const attr = (m, k) => { try { return (m.attributes && m.attributes[k] !== undefined) ? m.attributes[k] : (typeof m.get === 'function' ? m.get(k) : undefined); } catch (e) { return undefined; } };

    // Learned travel-time correction: the median of the last differences the game reported
    const learned = () => { const h = Storage.load('as_travel_hist', []); if (h.length < 1) return 0; const s = [...h].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    const remember = (off) => { const h = Storage.load('as_travel_hist', []); h.push(off); while (h.length > 5) h.shift(); Storage.save('as_travel_hist', h); };

    // Reads the game's own record of the new command and explains any timing difference
    const diagnose = (atk, beforeIds, attempt = 1) => {
        const after = movementIds();
        if (!after || !beforeIds) { Logger.log('Attack', 'Could not confirm the command. Check the movements list in the game.', 'warn'); return; }
        const fresh = [...after].filter(id => !beforeIds.has(id)).map(movementModel).filter(Boolean);
        const toTarget = fresh.filter(m => String(attr(m, 'target_town_id')) === String(atk.target));
        const pool = toTarget.length ? toTarget : fresh;
        const found = pool.map(m => ({ m, arr: arrivalOf(m), started: readTime(m, 'started_at', 'getStartedAt') })).filter(x => x.arr);
        const best = found.find(x => x.arr.exact && x.started) || found.find(x => x.arr.exact) || found[0];
        if (!best) {
            if (fresh.length && !atk.confirmed) { atk.confirmed = true; Logger.log('Attack', 'Command confirmed: a new movement appeared. Checking its arrival time…', 'success'); }
            if (attempt < 4) { setTimeout(() => diagnose(atk, beforeIds, attempt + 1), 3000); return; }
            Logger.log('Attack', fresh.length ? 'The game gave no arrival time to check for this command.' : 'Could not confirm the command. Check the movements list in the game.', 'warn');
            return;
        }
        const arrival = best.arr.at, landOff = arrival - atk.landTs;
        const launchAt = best.started || atk.launchTs;   // the launch itself is measured to the millisecond in the "Launched" line
        const travelReal = arrival - launchAt, travelOff = travelReal - atk.travelSec;
        Logger.log('Attack', `Command confirmed. Game says it lands ${wallClock(arrival)}${best.arr.exact ? '' : ' (±1 s)'} · planned ${wallClock(atk.landTs)} · ${signed(landOff)}`
            + ` · travel ${fmt(travelReal)} vs calculated ${fmt(atk.travelSec)} (${signed(travelOff)})` + (best.started ? ` · launch ${signed(best.started - atk.launchTs)}` : ''), landOff === 0 ? 'success' : 'warn');
        if (atk.rawTravel && best.arr.exact) { rememberOffset(travelReal - atk.rawTravel, atk.routeKey); paintSpread(atk.routeKey); }
        if (best.started && atk.sentSec) rememberSkew(best.started - atk.sentSec);
        Storage.save('as_last_diag', { at: Date.now(), landOff, travelOff, exact: best.arr.exact });
        if (landOff !== 0) Logger.log('Attack', 'The server adds a random amount to every trip. For an exact second, turn on "Exact landing (retry)".', 'info');
    };

    const sendAttack = (atk, nowMs) => {
        const have = townUnits(atk.from), units = {}, short = [];
        for (const [u, n] of Object.entries(atk.units)) { const k = Math.min(n, have[u] || 0); if (k > 0) units[u] = k; if (k < n) short.push(`${unitLabel(u)} ${k}/${n}`); }
        if (!Object.keys(units).length) { Logger.log('Attack', `${atk.fromName}: none of the planned units are in town, nothing sent`, 'error'); return; }
        if (short.length && atk.needsTransport) {
            try { const c = UnitsData().calculateCapacity(atk.from, units); if (c.total_capacity < c.needed_capacity) { Logger.log('Attack', `${atk.fromName}: units missing (${short.join(', ')}) and not enough ship room, nothing sent`, 'error'); return; } } catch (e) {}
        }
        if (short.length) Logger.log('Attack', `${atk.fromName}: some units are missing (${short.join(', ')}), sending the rest`, 'warn');
        const beforeIds = movementIds();
        atk.sentSec = Math.floor(nowMs / 1000);
        uw.gpAjax.ajaxPost('town_info', 'send_units', Object.assign({}, units, { id: atk.target, type: atk.mission || 'attack', town_id: atk.from }));
        Logger.log('Attack', `Launched (${atk.mission || 'attack'}): ${atk.fromName} → ${atk.target} at ${stamp(nowMs)} (planned ${wallClock(atk.launchTs)}${skewNow() ? `, clock correction ${signed(-skewNow())}` : ''}${adjustMs ? `, early by ${adjustMs} ms` : ''})`, 'success');
        setTimeout(() => diagnose(atk, beforeIds), 3000);
        waitFor(() => findMine(atk, beforeIds), 10000, 300).then(m => { if (m) track(atk, m.commandId, m.arrival); });
    };

    // ─── shared helpers for reading and cancelling commands ───────────────────
    const cancelCommand = (commandId, townId) => uw.gpAjax.ajaxPost('frontend_bridge', 'execute', { model_url: 'Commands', action_name: 'cancelCommand', arguments: { id: commandId }, town_id: townId });
    const waitFor = (fn, timeoutMs, stepMs = 150) => new Promise(resolve => {
        const t0 = Date.now();
        const loop = () => { let v = null; try { v = fn(); } catch (e) {} if (v) return resolve(v); if (Date.now() - t0 > timeoutMs) return resolve(null); setTimeout(loop, stepMs); };
        loop();
    });
    // the movement this bot just created: new id, same origin and target, the chosen mission
    const findMine = (atk, beforeIds) => {
        const after = movementIds(); if (!after) return null;
        for (const id of after) {
            if (beforeIds && beforeIds.has(id)) continue;
            const m = movementModel(id); if (!m) continue;
            if (String(attr(m, 'target_town_id')) !== String(atk.target)) continue;
            if (attr(m, 'home_town_id') !== undefined && String(attr(m, 'home_town_id')) !== String(atk.from)) continue;
            const type = String(attr(m, 'type') || '');
            if (type && type.indexOf(atk.mission || 'attack') !== 0) continue;
            const started = readTime(m, 'started_at', 'getStartedAt'), arrival = readTime(m, 'arrival_at', 'getArrivalAt'), commandId = attr(m, 'command_id');
            if (started && arrival && commandId) return { id, started, arrival, commandId, cancelableUntil: parseInt(attr(m, 'cancelable_until')) || (started + 600) };
        }
        return null;
    };
    const unitsBack = (atk) => { const have = townUnits(atk.from); return Object.entries(atk.units).every(([u, n]) => (have[u] || 0) >= n); };
    const sendAndRead = async (atk) => {
        const have = townUnits(atk.from), units = {};
        for (const [u, n] of Object.entries(atk.units)) { const k = Math.min(n, have[u] || 0); if (k > 0) units[u] = k; }
        if (!Object.keys(units).length) throw new Error('none of the planned units are in town');
        const beforeIds = movementIds(), sendMs = serverNowMs();
        uw.gpAjax.ajaxPost('town_info', 'send_units', Object.assign({}, units, { id: atk.target, type: atk.mission || 'attack', town_id: atk.from }));
        const mine = await waitFor(() => findMine(atk, beforeIds), 6000, 100);
        if (mine) rememberSkew(mine.started - Math.floor(sendMs / 1000));
        return { sendMs, mine, units };
    };
    // Reads one command by command id (movement ids can change)
    const readCommand = (commandId) => {
        let ids; try { ids = Object.keys(uw.MM.getModels().MovementsUnits || {}); } catch (e) { return null; }
        for (const id of ids) {
            const m = movementModel(id); if (!m || String(attr(m, 'command_id')) !== String(commandId)) continue;
            return { id, arrival: readTime(m, 'arrival_at', 'getArrivalAt'), started: readTime(m, 'started_at', 'getStartedAt'), target: attr(m, 'target_town_id') };
        }
        return null;
    };
    const stillGoing = (atk, commandId) => { const r = readCommand(commandId); return !!(r && String(r.target) === String(atk.target)); };
    const cancelAndConfirm = async (atk, mine) => {
        cancelCommand(mine.commandId, atk.from);
        return !!(await waitFor(() => !stillGoing(atk, mine.commandId), 6000, 100));   // cancelled = no longer heading to the target
    };
    // a second look shortly after the send, in case the game corrects its first value
    const settledArrival = async (atk, mine) => {
        await sleep(700);
        const r = readCommand(mine.commandId);
        return (r && r.arrival && String(r.target) === String(atk.target)) ? r.arrival : mine.arrival;
    };

    // Follows a kept command until it lands; a cancel shows as "cancelled", not as a landing
    const tracked = {};
    const track = (atk, commandId, firstArrival) => {
        if (tracked[commandId]) return;
        const t = tracked[commandId] = { arrival: firstArrival, timer: null };
        t.timer = setInterval(() => {
            const r = readCommand(commandId), now = nowS();
            if (r && String(r.target) !== String(atk.target)) {
                clearInterval(t.timer); delete tracked[commandId];
                Logger.log('Attack', `Track #${commandId}: cancelled at ${wallClock(now)}, troops returning${r.arrival ? ', home at ' + wallClock(r.arrival) : ''}.`, 'info');
                return;
            }
            if (r && r.arrival) {
                if (r.arrival !== t.arrival) { Logger.log('Attack', `Track #${commandId}: arrival reading changed ${wallClock(t.arrival)} → ${wallClock(r.arrival)} (planned ${wallClock(atk.landTs)}, now ${signed(r.arrival - atk.landTs)})`, 'warn'); t.arrival = r.arrival; }
                return;
            }
            clearInterval(t.timer); delete tracked[commandId];
            if (now >= t.arrival - 3) Logger.log('Attack', `Track #${commandId}: landed. Game reading ${wallClock(t.arrival)}, gone from the list at ${wallClock(now)}, planned ${wallClock(atk.landTs)} (${signed(t.arrival - atk.landTs)})`, Math.abs(t.arrival - atk.landTs) <= (atk.exact ?? 0) ? 'success' : 'warn');
            else Logger.log('Attack', `Track #${commandId}: no longer in the movement list at ${wallClock(now)} (cancelled in the game, or the list was not loaded)`, 'info');
        }, 1000);
    };

    // ─── the server's random spread, learned from every send ───────────────────
    // the server stamps a send this many seconds after the bot's clock (learned from every send)
    const rememberSkew = (v) => { if (!(Math.abs(v) <= 5)) return; const h = Storage.load('as_skew_hist', []); h.push(v); while (h.length > 10) h.shift(); Storage.save('as_skew_hist', h); };
    const skewNow = () => { const h = Storage.load('as_skew_hist', []); if (h.length < 2) return 0; const q = [...h].sort((x, y) => x - y); return q[Math.floor(q.length / 2)]; };
    const spreadHist = () => Storage.load('as_spread_hist', []);
    const routeHist = () => Storage.load('as_spread_routes', {});
    // a route = origin, target and the unit that sets the pace (naval if any ship goes, else the slowest land unit)
    const routeKey = (from, target, units) => {
        const ids = Object.keys(units || {}).filter(u => units[u] > 0 && gdUnit(u));
        const pool = ids.some(isNaval) ? ids.filter(isNaval) : ids;
        const slow = pool.reduce((a, u) => (a === null || (gdUnit(u).speed || 99) < (gdUnit(a).speed || 99)) ? u : a, null);
        return `${from}>${target}|${slow || '?'}`;
    };
    const rememberOffset = (off, key) => {
        const h = spreadHist(); h.push(off); while (h.length > 40) h.shift(); Storage.save('as_spread_hist', h);
        if (!key) return;
        const r = routeHist(); r[key] = (r[key] || []).concat([off]).slice(-20);
        const keys = Object.keys(r); if (keys.length > 50) delete r[keys[0]];
        Storage.save('as_spread_routes', r);
    };
    const spreadNow = (key) => {
        const r = key ? (routeHist()[key] || []) : [];
        if (r.length >= ROUTE_MIN_SAMPLES) return Math.max(3, Math.min(30, Math.max(...r.map(x => Math.abs(x))) + 1));
        const h = spreadHist(); const m = h.length ? Math.max(...h.map(x => Math.abs(x))) : 0; return Math.max(SPREAD_DEFAULT, Math.min(30, m));
    };
    function paintSpread(key) {
        const h = spreadHist(), r = key ? (routeHist()[key] || []) : [];
        const all = h.length ? `Server spread seen on ${h.length} sends: ${signed(Math.min(...h))} to ${signed(Math.max(...h))}.` : `The server adds up to ±${SPREAD_DEFAULT} s to every trip.`;
        const here = !key ? '' : r.length >= ROUTE_MIN_SAMPLES ? ` This route: ${signed(Math.min(...r))} to ${signed(Math.max(...r))} on ${r.length} sends (window ±${spreadNow(key)} s).` : ` This route: ${r.length} of ${ROUTE_MIN_SAMPLES} sends seen, using ±${spreadNow(key)} s.`;
        let odds = '';
        if (exact !== null) {
            const sp = spreadNow(key), total = 2 * sp + 1, width = side === 'around' ? 2 * exact + 1 : exact + 1;
            const p = 1 - Math.pow(1 - Math.min(1, width / total), maxTries);
            odds = ` Chance to land in your band: about ${Math.round(p * 100)}% with ${maxTries} tries.`;
        }
        const sk = skewNow();
        $('#gpb-atk-spread').text(all + here + odds + (sk ? ` Clock correction learned: ${signed(-sk)}.` : ''));
    }

    // ─── waves: members that have not landed aim at where the nearest kept member really lands ───
    const followWave = (leader) => {
        if (!leader.wave) return;
        const kept = scheduled.filter(a => a.wave && a.wave.id === leader.wave.id && a.keptArrival);
        for (const m of scheduled) {
            if (!m.wave || m.wave.id !== leader.wave.id || m.sent || m === leader) continue;
            const ref = kept.reduce((best, k) => !best || Math.abs(k.wave.idx - m.wave.idx) < Math.abs(best.wave.idx - m.wave.idx) ? k : best, null);
            if (!ref) continue;
            const want = ref.keptArrival + (m.wave.mode === 'order' ? (m.wave.idx - ref.wave.idx) * m.wave.gap : 0);
            const delta = want - m.landTs;
            if (!delta) continue;
            if (Math.abs(want - m.wave.planned) > WAVE_FOLLOW_MAX) { Logger.log('Attack', `Wave ${m.wave.id}: ${m.fromName} #${m.wave.idx + 1} keeps its own time ${wallClock(m.landTs)} (${ref.fromName} landed too far from the plan to follow)`, 'warn'); continue; }
            if (m.exact == null) {
                if ((m.launchTs + delta - skewNow()) * 1000 - adjustMs <= serverNowMs() + 500) continue;   // too late to move a single launch
                m.launchTs += delta;
            } else { m.winStart += delta; m.winEnd += delta; m.launchTs += delta; }
            m.landTs = want;
            if (m.wave.mode === 'order' && m.exact != null) m.side = m.wave.idx > ref.wave.idx ? 'after' : 'before';   // never swap places with the one it follows
            Logger.log('Attack', `Wave ${m.wave.id}: ${m.fromName} #${m.wave.idx + 1} now aims at ${wallClock(want)} (${signed(delta)}), following ${ref.fromName} #${ref.wave.idx + 1} which lands ${wallClock(ref.keptArrival)}`, 'info');
        }
        Storage.save('as_list', scheduled); renderList();
    };
    // two retry runs from the same town to the same target would read each other's commands: one at a time
    const who = (atk) => atk.wave ? `${atk.fromName} #${atk.wave.idx + 1}: ` : '';   // names the town on wave lines
    const siblingTrying = (atk) => scheduled.some(o => o !== atk && o.phase === 'trying' && o.from === atk.from && o.target === atk.target);

    // ─── exact landing: send, read, keep or cancel and resend inside the window ───
    const runRetry = async (atk) => {
        atk.phase = 'trying'; atk.tries = 0; Storage.save('as_list', scheduled); renderList();
        const center = atk.center, tol = atk.exact, limit = atk.maxTries || DEFAULT_TRIES;
        let sd = atk.side || 'around', b = band(sd, tol);                 // a wave can change the side
        let L = atk.landTs;                                             // a wave can move it
        const sNow = () => nowS() + skewNow();                          // server seconds
        const keep = (mine, arrival, why) => {
            atk.sent = true; atk.sentAt = nowS(); atk.phase = 'kept'; atk.keptArrival = arrival;
            Logger.log('Attack', `${who(atk)}Kept try ${atk.tries}: lands ${wallClock(arrival)} · planned ${wallClock(L)} · ${signed(arrival - L)}${why ? ' · ' + why : ''}`, outside(arrival - L, b) === 0 ? 'success' : 'warn');
            track(atk, mine.commandId, arrival);
            followWave(atk);
        };
        try {
            while (true) {
                L = atk.landTs;
                if (!unitsBack(atk)) {
                    const ok = await waitFor(() => unitsBack(atk), Math.max(1000, (atk.winEnd - nowS()) * 1000), 200);
                    if (!ok && nowS() > atk.winEnd) { atk.sent = true; atk.sentAt = nowS(); atk.phase = 'kept'; Logger.log('Attack', `${atk.fromName}: troops were not back before the window closed. Nothing is travelling, nothing was sent.`, 'error'); return; }
                }
                if (nowS() > atk.winEnd + 1) { atk.sent = true; atk.sentAt = nowS(); atk.phase = 'kept'; Logger.log('Attack', 'The launch window closed before a try could be sent.', 'error'); return; }
                atk.tries++;
                const { mine, units } = await sendAndRead(atk);
                if (!mine) { atk.sent = true; atk.sentAt = nowS(); atk.phase = 'kept'; Logger.log('Attack', `Try ${atk.tries}: sent, but the command could not be read back. Check the movements list in the game.`, 'warn'); return; }
                const arrival = await settledArrival(atk, mine), travel = arrival - mine.started;
                L = atk.landTs; sd = atk.side || 'around'; b = band(sd, tol);   // the wave may have moved the target meanwhile
                const err = arrival - L;
                if (atk.rawTravel) { rememberOffset(travel - atk.rawTravel, atk.routeKey); paintSpread(atk.routeKey); }
                Logger.log('Attack', `${who(atk)}Try ${atk.tries} (${atk.mission || 'attack'}, ${unitsText(units)}): lands ${wallClock(arrival)} · ${signed(err)} · travel ${fmt(travel)}`, 'info');
                if (outside(err, b) === 0) { keep(mine, arrival, bandText(sd, tol)); return; }
                // can another try still be sent inside the window, with the troops home first?
                const elapsed = Math.max(0, sNow() - mine.started);
                const nextSend = sNow() + 1 + elapsed + 1;                  // cancel, walk back, margin
                const lateness = nextSend - (L - center);                   // >0: future tries lean late
                if (atk.tries >= limit) { keep(mine, arrival, `max tries (${limit}) reached` + (sd === 'before' && err > 0 ? ' · lands AFTER your time' : sd === 'after' && err < 0 ? ' · lands BEFORE your time' : '')); return; }
                const lastChance = atk.tries + (limit >= 4 ? 2 : 1) >= limit || nextSend + 4 > atk.winEnd;   // the last two tries
                const safeSide = sd === 'before' ? err <= 0 : sd === 'after' ? err >= 0 : Math.abs(err) <= Math.max(2, Math.ceil(spreadNow(atk.routeKey) / 2));
                if (lastChance && safeSide) { keep(mine, arrival, 'safe fallback: the last try would be a gamble'); return; }
                if (nextSend > atk.winEnd || sNow() >= mine.cancelableUntil) { keep(mine, arrival, 'no time for another try' + (sd === 'before' && err > 0 ? ' · lands AFTER your time' : '')); return; }
                if (lateness > 0 && outside(err, b) <= lateness && !(sd === 'before' && err > 0) && !(sd === 'after' && err < 0)) { keep(mine, arrival, 'later tries could only be worse'); return; }
                const cancelled = await cancelAndConfirm(atk, mine);
                if (!cancelled) { keep(mine, arrival, 'it could not be cancelled'); return; }
                Logger.log('Attack', `${who(atk)}Try ${atk.tries} cancelled. Troops walking back (${elapsed + 1} s).`, 'info');
            }
        } catch (e) {
            atk.sent = true; atk.sentAt = nowS(); atk.phase = 'kept';
            Logger.log('Attack', 'Retry stopped: ' + e.message + '. Check the movements list in the game.', 'error');
        } finally { Storage.save('as_list', scheduled); renderList(); }
    };

    const tick = () => {
        let changed = false;
        const nowMs = serverNowMs();
        for (const atk of scheduled) {
            if (atk.sent) continue;
            if (atk.exact != null) {
                if (!atk.phase && nowMs >= (atk.winStart - skewNow()) * 1000) {
                    if (siblingTrying(atk)) { if (!atk.waitLogged) { atk.waitLogged = true; Logger.log('Attack', `${atk.fromName}: waiting for the other try from this town to finish first`, 'info'); } }
                    else if (nowMs > (atk.winEnd - 1) * 1000) { atk.sent = true; atk.sentAt = Math.floor(nowMs / 1000); atk.phase = 'kept'; changed = true; Logger.log('Attack', `${atk.fromName}: its window closed while another try from this town was running. Nothing was sent.`, 'error'); }
                    else runRetry(atk);
                }
                continue;
            }
            const remainingMs = (atk.launchTs - skewNow()) * 1000 - adjustMs - nowMs;
            if (remainingMs <= 0) {
                atk.sent = true; atk.sentAt = Math.floor(nowMs / 1000);   // marked first, so it can never fire twice
                if (remainingMs < -5000) Logger.log('Attack', 'Missed launch window, not sent', 'error');
                else { try { sendAttack(atk, nowMs); } catch (e) { Logger.log('Attack', 'Send failed: ' + e.message, 'error'); } }
                changed = true;
            }
        }
        const nowSec = Math.floor(nowMs / 1000), before = scheduled.length;
        scheduled = scheduled.filter(atk => !(atk.sent && atk.sentAt && nowSec - atk.sentAt > 10 && atk.phase !== 'trying'));
        if (scheduled.length !== before) changed = true;
        for (const atk of scheduled) {
            const $cd = $(`#gpb-atk-cd-${atk.id}`); if (!$cd.length) continue;
            if (atk.sent) $cd.text('Sent ✓').css('background', '#0f2d1a').css('color', '#3fb950');
            else if (atk.exact != null && atk.phase === 'trying') $cd.text(`trying (${atk.tries || 1})…`).css('color', '#ffd93d');
            else {
                const target = atk.exact != null ? (atk.winStart - skewNow()) * 1000 : (atk.launchTs - skewNow()) * 1000 - adjustMs;
                const s = Math.max(0, (target - nowMs) / 1000), label = atk.exact != null ? 'first try in ' : 'launch in ';
                $cd.text(label + (s < 10 ? s.toFixed(1) + 's' : fmt(Math.round(s)))).css('color', '');
            }
        }
        if (changed) { Storage.save('as_list', scheduled); renderList(); }
        $('#gpb-atk-dot').attr('class', 'gpb-status-dot ' + (scheduled.some(a => !a.sent) ? 'warn' : ''));
    };

    const addAttack = async () => {
        const landSec = parseHMS($('#gpb-atk-time').val());
        if (landSec === null || landSec >= 86400) { Logger.log('Attack', 'Enter the landing time as HH:MM:SS', 'error'); return; }
        const from = parseInt($('#gpb-atk-from').val()), target = parseInt($('#gpb-atk-target').val()), chosen = chosenUnits();
        const override = parseHMS($('#gpb-atk-travel').val());
        let plan;
        try {
            plan = (lastCalc && lastCalc.from === from && lastCalc.target === target && sameUnits(lastCalc.chosen, chosen)) ? lastCalc : await calculate();
        } catch (e) {
            if (override === null || !from || !target || !Object.keys(chosen).length) { Logger.log('Attack', 'Could not calculate: ' + e.message, 'error'); return; }
            Logger.log('Attack', 'Automatic calculation failed (' + e.message + '), using your travel time override', 'warn');
            plan = { from, target, units: chosen, travelSec: override, same_island: true };
        }
        const travelSec = override !== null ? override : plan.travelSec;
        const now = nowS();
        let dayStart;
        if (hasServerClock()) { const w = now + OFFSET(); dayStart = w - (((w % 86400) + 86400) % 86400) - OFFSET(); }
        else { const d = new Date(); d.setHours(0, 0, 0, 0); dayStart = Math.floor(d.getTime() / 1000); }
        let landTs = dayStart + landSec;
        if (landTs <= now) landTs += 86400;
        let wave = null;
        if (waveMode !== 'off') {
            const members = openWave(plan.target, landTs);
            const id = members.length ? members[0].wave.id : 'W' + ((Storage.load('as_wave_n', 0) % 99) + 1);
            if (!members.length) Storage.save('as_wave_n', (Storage.load('as_wave_n', 0) % 99) + 1);
            const idx = members.length ? Math.max(...members.map(a => a.wave.idx)) + 1 : 0;
            const planned = landTs + (waveMode === 'order' ? idx * waveGap : 0);
            wave = { id, idx, mode: waveMode, gap: waveGap, base: landTs, planned };
            landTs = planned;
        }
        const launchTs = landTs - travelSec;
        if (launchTs <= now + 2) { Logger.log('Attack', `Too late: with ${fmt(travelSec)} of travel the launch would have been at ${wallClock(launchTs)}`, 'error'); return; }
        const fromTown = uw.ITowns.towns[plan.from];
        const ids = Object.keys(plan.units);
        const needsTransport = ids.some(u => !isNaval(u) && !isFlying(u)) && (!plan.same_island || ids.some(isNaval));
        scheduled.push({ id: Date.now() + '_' + Math.random().toString(36).slice(2, 6), from: plan.from, fromName: fromTown ? fromTown.getName() : plan.from, target: plan.target, units: plan.units, needsTransport, landTs, launchTs, travelSec, rawTravel: override === null ? (plan.rawTravel || null) : null, exact: null, mission, wave, sent: false, sentAt: 0 });
        {   // exact landing: tries are spread over the server's random window around the expected travel time
            const e = scheduled[scheduled.length - 1], center = e.rawTravel || travelSec;
            e.routeKey = routeKey(e.from, e.target, e.units);
            const spread = spreadNow(e.routeKey);
            // tries come about 1.1 s apart: centre them on the expected landing (a little earlier for "at or before")
            const half = Math.min(spread, Math.ceil(maxTries * 1.1 / 2) + 1);
            const lean = side === 'before' ? -(Math.ceil((exact || 0) / 2) + 1) : side === 'after' ? Math.ceil((exact || 0) / 2) + 1 : 0;
            const winStart = Math.max(landTs - center - spread, landTs - center - half + lean), winEnd = landTs - center + spread;
            if (exact !== null && winStart > nowS() + 3) Object.assign(e, { exact, side, maxTries, center, winStart, winEnd });
        }

        Storage.save('as_list', scheduled); renderList();
        const last = scheduled[scheduled.length - 1];
        if (wave) { const keptRef = scheduled.find(a => a.wave && a.wave.id === wave.id && a.keptArrival); if (keptRef) followWave(keptRef); }
        Logger.log('Attack', `Scheduled (${mission}): ${fromTown ? fromTown.getName() : plan.from} → ${plan.target}, land ${wallClock(landTs)}` + (wave ? ` · wave ${wave.id} member ${wave.idx + 1}` : '') + (last && last.exact != null ? ` · exact landing ${bandText(last.side, last.exact)}, max ${last.maxTries} tries, between ${wallClock(last.winStart)} and ${wallClock(last.winEnd)}` : (exact !== null ? ` · too soon for exact landing, single launch at ${wallClock(launchTs)}` : ` · launch ${wallClock(launchTs)}`)), 'success');
    };

    // ─── events ───────────────────────────────────────────────────────────────
    $('#gpb-atk-from').on('change', renderUnitPicker);
    $('#gpb-atk-target').on('change input', clearCalc);
    $(document).on('input change', '.gpb-atk-u', clearCalc);
    $('#gpb-atk-all').on('click', () => { $('.gpb-atk-u').each(function () { $(this).val($(this).attr('data-max')); }); clearCalc(); });
    $('#gpb-atk-none').on('click', () => { $('.gpb-atk-u').val(0); clearCalc(); });
    $('#gpb-atk-tr-on').on('click', () => { autoTransport = true; Storage.save('as_autotr', true); paintTransport(); clearCalc(); });
    $('#gpb-atk-tr-off').on('click', () => { autoTransport = false; Storage.save('as_autotr', false); paintTransport(); clearCalc(); });
    $('#gpb-atk-mis-attack').on('click', () => { mission = 'attack'; Storage.save('as_mission', 'attack'); paintTransport(); });
    $('#gpb-atk-mis-support').on('click', () => { mission = 'support'; Storage.save('as_mission', 'support'); paintTransport(); });
    $(document).on('click', '.gpb-atk-side', function () { side = $(this).attr('data-side'); Storage.save('as_side', side); paintTransport(); });
    $('#gpb-atk-maxtries').on('change', function () { maxTries = Math.max(1, Math.min(MAX_TRIES, parseInt($(this).val()) || DEFAULT_TRIES)); Storage.save('as_maxtries', maxTries); paintTransport(); });
    $(document).on('click', '.gpb-atk-ex', function () { const v = $(this).attr('data-ex'); exact = v === 'off' ? null : +v; Storage.save('as_exact', v === 'off' ? 'off' : +v); paintTransport(); });
    $('#gpb-atk-calc').on('click', async () => { try { await calculate(); } catch (e) { $('#gpb-atk-preview').html(`<span style="color:#ff6b6b">${esc(e.message)}</span>`); } });
    $('#gpb-atk-add').on('click', addAttack);
    $(document).on('click', '.gpb-atk-wave', function () { waveMode = $(this).attr('data-wave'); Storage.save('as_wave', waveMode); paintWave(); });
    $('#gpb-atk-gap').on('change', function () { waveGap = Math.max(1, Math.min(60, parseInt($(this).val()) || 1)); Storage.save('as_wave_gap', waveGap); paintWave(); });
    $('#gpb-atk-adjust').on('input change', function () { adjustMs = Math.max(-30000, Math.min(30000, parseInt($(this).val()) || 0)); Storage.save('as_adjust', adjustMs); });
    $(document).on('click', '.gpb-del[data-id]', function () { const id = $(this).attr('data-id'); scheduled = scheduled.filter(a => String(a.id) !== String(id)); Storage.save('as_list', scheduled); renderList(); });

    paintTransport();
    syncClock();
    setInterval(tick, 100);
    setTimeout(populateTowns, 3000);
    uw.$.Observer(uw.GameEvents.town.town_switch).subscribe(() => { if (!parseInt($('#gpb-atk-from').val())) populateTowns(); });
    renderList();
});
