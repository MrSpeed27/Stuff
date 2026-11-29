// GrepoBot Pro - Module: Incoming Attack Alert (read-only: sends nothing to the game)
// Data used: the game's Attack models (incoming count per town) and MovementsUnits (isIncomingAttack, time left,
// arrival_at, started_at, command_name, link_origin / town_name for where it comes from). The game does not reveal the units.
window.GPB.register('alert', function (ctx) {
    const { uw, $, Storage, Logger, esc, addModule } = ctx;

    addModule({ tab: 'attack', tabLabel: '🗓 Attack', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-alert-dot"></div>Incoming Attack Alert</div>
                <div class="gpb-toggle" id="gpb-alert-toggle"></div>
            </div>
            <div class="gpb-module-body open">
                <div class="gpb-row"><span class="gpb-label">Incoming now</span><span class="gpb-stat" id="gpb-alert-count">0</span></div>
                <div id="gpb-alert-list" style="font-size:10px;margin-bottom:6px;"></div>
                <div id="gpb-alert-details" style="font-size:10px;margin-bottom:6px;max-height:220px;overflow-y:auto;"></div>
                <div class="gpb-row"><span class="gpb-label">Sound</span><div class="gpb-btn-group"><div class="gpb-btn" id="gpb-alert-snd-on">ON</div><div class="gpb-btn" id="gpb-alert-snd-off">OFF</div></div></div>
                <div class="gpb-row"><span class="gpb-label">Desktop notification</span><div class="gpb-btn-group"><div class="gpb-btn" id="gpb-alert-ntf-on">ON</div><div class="gpb-btn" id="gpb-alert-ntf-off">OFF</div></div></div>
                <div class="gpb-btn" id="gpb-alert-test" style="width:100%;text-align:center;margin-top:2px;">Test alert</div>
            </div>
        </div>` });

    // A badge in the panel header, visible even when another tab is open
    $('#gpb-header .gpb-title').append(' <span id="gpb-alert-badge" style="display:none;background:#da3633;color:#fff;border-radius:8px;padding:0 6px;font-size:10px;font-weight:700;letter-spacing:0;"></span>');

    let on = Storage.load('al_active', true), sound = Storage.load('al_sound', true), notify = Storage.load('al_notify', false);
    let interval = null, lastTotal = 0, lastIds = new Set(), flashTimer = null;
    const baseTitle = () => document.title.replace(/^\(⚔ \d+\)\s*/, '');

    // ─── reading the game's data ───────────────────────────────────────────────
    const townName = (id) => { try { const t = uw.ITowns.towns[id]; return t ? t.getName() : ('#' + id); } catch (e) { return '#' + id; } };
    const countsPerTown = () => {
        const out = {};
        try {
            const models = uw.MM.getModels().Attack || {};
            for (const m of Object.values(models)) {
                const a = m.attributes || {}, n = parseInt(a.incoming) || 0;
                if (n > 0 && a.town_id) out[a.town_id] = (out[a.town_id] || 0) + n;
            }
        } catch (e) {}
        return out;
    };
    // the game's town links carry a base64 JSON with the town's id and name: <a href="#eyJpZCI6...">
    const decodeLink = (html) => {
        try {
            const m = /href="#([A-Za-z0-9+/=_-]+)"/.exec(String(html || ''));
            if (m) { const j = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))))); if (j && (j.name || j.id)) return { id: j.id, name: j.name || ('#' + j.id) }; }
            const t = /title="([^"]+)"/.exec(String(html || '')); if (t) return { id: null, name: t[1] };
            const plain = String(html || '').replace(/<[^>]+>/g, '').trim(); if (plain) return { id: null, name: plain };
        } catch (e) {}
        return null;
    };
    const originOf = (m) => {
        const get = (k) => { try { return m.get ? m.get(k) : (m.attributes || {})[k]; } catch (e) { return undefined; } };
        const fromLink = decodeLink(get('link_origin'));
        if (fromLink) return fromLink;
        const town = get('town'); if (town && town.name) return { id: null, name: town.name };
        const name = get('town_name'); if (name) return { id: null, name };
        const home = get('home_town_id'); return home ? { id: home, name: '#' + home } : { id: null, name: 'unknown town' };
    };
    const incomingMovements = () => {
        const out = [];
        try {
            const models = uw.MM.getModels().MovementsUnits || {};
            for (const m of Object.values(models)) {
                if (!m || typeof m.isIncomingAttack !== 'function' || !m.isIncomingAttack()) continue;
                const a = m.attributes || {}, arrival = parseInt(a.arrival_at) || null, started = parseInt(a.started_at) || null;
                out.push({
                    id: String(m.id), target: m.getTargetTownId ? m.getTargetTownId() : null, left: m.getTimeLeft ? m.getTimeLeft() : null,
                    arrival, travel: arrival && started ? arrival - started : null, origin: originOf(m),
                    command: a.command_name || null, attackSpot: !!a.origin_is_attack_spot
                });
            }
        } catch (e) {}
        return out.sort((a, b) => (a.left ?? 1e12) - (b.left ?? 1e12));
    };
    const serverNow = () => { try { return uw.Timestamp.server(); } catch (e) { return Math.floor(Date.now() / 1000); } };
    const clock = (ts) => { try { const off = uw.Timestamp.serverGMTOffset ? uw.Timestamp.serverGMTOffset() : 0; return new Date((ts + off) * 1000).toISOString().substr(11, 8); } catch (e) { return new Date(ts * 1000).toLocaleTimeString(); } };
    const WAVE_GAP = 3;   // attacks on one town landing this close together are shown as a wave
    const fmt = (s) => s == null ? '?' : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;

    // ─── signals ───────────────────────────────────────────────────────────────
    let audio = null;
    const beep = () => {
        if (!sound) return;
        try {
            audio = audio || new (window.AudioContext || window.webkitAudioContext)();
            if (audio.state === 'suspended') audio.resume();
            [0, 0.35, 0.7].forEach(t => {
                const o = audio.createOscillator(), g = audio.createGain();
                o.type = 'square'; o.frequency.value = 880;
                g.gain.setValueAtTime(0.12, audio.currentTime + t); g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + t + 0.25);
                o.connect(g); g.connect(audio.destination); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.26);
            });
        } catch (e) {}
    };
    const desktopNotify = (text) => {
        if (!notify || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
        try { new Notification('Grepolis: incoming attack', { body: text, tag: 'gpb-incoming', renotify: true }); } catch (e) {}
    };
    const setTitle = (n) => {
        clearInterval(flashTimer); flashTimer = null;
        const base = baseTitle();
        if (!n) { document.title = base; return; }
        let show = true;
        document.title = `(⚔ ${n}) ${base}`;
        flashTimer = setInterval(() => { show = !show; document.title = show ? `(⚔ ${n}) ${baseTitle()}` : baseTitle(); }, 1000);
    };

    // ─── main loop ─────────────────────────────────────────────────────────────
    const render = (per, total, moves) => {
        $('#gpb-alert-count').text(total).css('color', total ? '#ff6b6b' : '#3fb950');
        $('#gpb-alert-badge').text('⚔ ' + total).toggle(total > 0);
        const rows = Object.entries(per).map(([tid, n]) => {
            const soon = moves.filter(m => String(m.target) === String(tid) && m.left != null).map(m => m.left);
            const next = soon.length ? Math.min(...soon) : null;
            return `<div style="display:flex;justify-content:space-between;color:#ff6b6b;padding:1px 0;"><span>${esc(townName(tid))}: ${n}</span><span>${next != null ? 'first in ' + fmt(next) : ''}</span></div>`;
        });
        $('#gpb-alert-list').html(rows.join('') || '<div style="color:#555;font-style:italic;">No incoming attacks</div>');
        // one line per attack: when it lands, where from, how long it travels; close landings on one town form a wave
        const withArr = moves.filter(m => m.arrival);
        const waveOf = (m) => withArr.filter(o => String(o.target) === String(m.target) && Math.abs(o.arrival - m.arrival) <= WAVE_GAP).length;
        $('#gpb-alert-details').html(withArr.map(m => {
            const w = waveOf(m), cmd = m.command && !/^attack$/i.test(m.command) ? ` · ${esc(m.command)}` : '';
            return `<div style="background:#0d1117;border:1px solid #3d1f1f;border-radius:5px;padding:3px 6px;margin-top:3px;">
                <div style="display:flex;justify-content:space-between;"><span style="color:#ff6b6b;font-weight:600;">${esc(townName(m.target))} · lands ${clock(m.arrival)}</span><span class="gpb-al-cd" data-arr="${m.arrival}" style="color:#ffd93d;">${fmt(Math.max(0, m.arrival - serverNow()))}</span></div>
                <div style="color:#8b949e;">from ${esc(m.attackSpot ? 'bandit camp' : m.origin.name)}${cmd}${m.travel ? ' · travel ' + fmt(m.travel) : ''}${w > 1 ? ` · <span style="color:#ff9f43;">wave: ${w} land within ${WAVE_GAP} s</span>` : ''}</div>
            </div>`;
        }).join(''));
        $('#gpb-alert-dot').attr('class', 'gpb-status-dot ' + (!on ? '' : total ? 'warn' : 'on'));
    };
    const check = () => {
        const moves = incomingMovements(); let per = countsPerTown();
        if (!Object.keys(per).length && moves.length) { per = {}; for (const m of moves) if (m.target) per[m.target] = (per[m.target] || 0) + 1; }   // count data not loaded yet
        let total = Object.values(per).reduce((a, b) => a + b, 0);
        if (!total && moves.length) total = moves.length;   // fallback if the count data is not loaded
        const ids = new Set(moves.map(m => m.id));
        const newMoves = moves.filter(m => !lastIds.has(m.id));
        if (total > lastTotal || (lastIds.size && newMoves.length)) {
            const first = newMoves[0] || moves[0];
            const text = `${total} incoming` + (first ? ` · ${townName(first.target)}${first.origin && first.origin.name !== 'unknown town' ? ' from ' + first.origin.name : ''}${first.arrival ? ', lands ' + clock(first.arrival) : ''} (in ${fmt(first.left)})` : '');
            Logger.log('Alert', '⚔ Incoming attack! ' + text, 'error');
            beep(); desktopNotify(text);
        }
        if (total < lastTotal) Logger.log('Alert', `Incoming attacks now: ${total}`, 'info');
        lastTotal = total; lastIds = ids;
        setTitle(total);
        render(per, total, moves);
    };

    const paint = () => {
        $('#gpb-alert-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
        $('#gpb-alert-snd-on').toggleClass('active', sound); $('#gpb-alert-snd-off').toggleClass('active', !sound);
        $('#gpb-alert-ntf-on').toggleClass('active', notify); $('#gpb-alert-ntf-off').toggleClass('active', !notify);
    };
    setInterval(() => { const now = serverNow(); $('.gpb-al-cd').each(function () { $(this).text(fmt(Math.max(0, +$(this).attr('data-arr') - now))); }); }, 1000);   // live countdowns
    const start = () => { clearInterval(interval); interval = setInterval(check, 5000); check(); };
    const stop = () => { clearInterval(interval); interval = null; setTitle(0); $('#gpb-alert-badge').hide(); $('#gpb-alert-details').html(''); $('#gpb-alert-dot').attr('class', 'gpb-status-dot'); };

    $('#gpb-alert-toggle').on('click', () => {
        on = !on; Storage.save('al_active', on); paint();
        if (on) { lastTotal = 0; lastIds = new Set(); start(); Logger.log('Alert', 'Incoming attack alert on', 'success'); }
        else { stop(); Logger.log('Alert', 'Incoming attack alert off', 'warn'); }
    });
    $('#gpb-alert-snd-on').on('click', () => { sound = true; Storage.save('al_sound', true); paint(); });
    $('#gpb-alert-snd-off').on('click', () => { sound = false; Storage.save('al_sound', false); paint(); });
    $('#gpb-alert-ntf-on').on('click', () => {
        if (typeof Notification === 'undefined') { Logger.log('Alert', 'This browser has no desktop notifications', 'warn'); return; }
        Notification.requestPermission().then(p => {
            notify = p === 'granted'; Storage.save('al_notify', notify); paint();
            if (!notify) Logger.log('Alert', 'Desktop notifications were blocked by the browser', 'warn');
        });
    });
    $('#gpb-alert-ntf-off').on('click', () => { notify = false; Storage.save('al_notify', false); paint(); });
    $('#gpb-alert-test').on('click', () => { beep(); desktopNotify('This is a test alert'); Logger.log('Alert', 'Test alert', 'info'); });

    paint();
    if (on) setTimeout(start, 4000);   // first look after the game data is loaded
});
