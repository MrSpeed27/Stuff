// GrepoBot Pro - Module: Incoming Attack Alert (read-only: sends nothing to the game)
// Data used: the game's Attack models (incoming count per town) and MovementsUnits (isIncomingAttack, time left).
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
    const incomingMovements = () => {
        const out = [];
        try {
            const models = uw.MM.getModels().MovementsUnits || {};
            for (const m of Object.values(models)) {
                if (!m || typeof m.isIncomingAttack !== 'function' || !m.isIncomingAttack()) continue;
                out.push({ id: String(m.id), target: m.getTargetTownId ? m.getTargetTownId() : null, left: m.getTimeLeft ? m.getTimeLeft() : null });
            }
        } catch (e) {}
        return out.sort((a, b) => (a.left ?? 1e12) - (b.left ?? 1e12));
    };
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
        $('#gpb-alert-dot').attr('class', 'gpb-status-dot ' + (!on ? '' : total ? 'warn' : 'on'));
    };
    const check = () => {
        const per = countsPerTown(), moves = incomingMovements();
        let total = Object.values(per).reduce((a, b) => a + b, 0);
        if (!total && moves.length) total = moves.length;   // fallback if the count data is not loaded
        const ids = new Set(moves.map(m => m.id));
        const newMoves = moves.filter(m => !lastIds.has(m.id));
        if (total > lastTotal || (lastIds.size && newMoves.length)) {
            const first = newMoves[0] || moves[0];
            const text = `${total} incoming` + (first ? ` · ${townName(first.target)} in ${fmt(first.left)}` : '');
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
    const start = () => { clearInterval(interval); interval = setInterval(check, 5000); check(); };
    const stop = () => { clearInterval(interval); interval = null; setTitle(0); $('#gpb-alert-badge').hide(); $('#gpb-alert-dot').attr('class', 'gpb-status-dot'); };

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
