// GrepoBot Pro - Module: Favor use (casts your chosen spell before a god's favor is full, so none is wasted)
// Game call (from your capture): frontend_bridge execute { model_url: 'CastedPowers', action_name: 'cast', arguments: { power_id, target_id }, town_id }
// Data used: MM PlayerGods (getCurrentFavorForGod, getMaxFavor, hasGod), GameData.powers (god_id, favor, negative),
// MM CastedPowers (power_id, town_id, end_at) so a spell is not cast where it is still active.
window.GPB.register('gods', function (ctx) {
    const { uw, $, Storage, Logger, rand, isCaptchaActive, gpPost, esc, addModule } = ctx;

    addModule({ tab: 'gods', tabLabel: '⚡ Gods', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-gods-dot"></div>Favor use</div>
                <div class="gpb-toggle" id="gpb-gods-toggle"></div>
            </div>
            <div class="gpb-module-body open">
                <div style="font-size:9px;color:#6e7681;margin-bottom:6px;">Pick one spell per god. When that god's favor is nearly full, the spell is cast on your towns in turn, skipping towns where it is still active.</div>
                <div class="gpb-row"><span class="gpb-label" title="Cast once favor reaches this share of the maximum">Cast when favor reaches (% of max)</span><input class="gpb-input" id="gpb-gods-pct" type="number" min="30" max="100" step="5" style="width:50px"></div>
                <div id="gpb-gods-list" style="font-size:10px;"></div>
                <div class="gpb-btn" id="gpb-gods-now" style="width:100%;text-align:center;margin:4px 0 2px;">Check now</div>
            </div>
        </div>` });

    const cfg = Object.assign({ on: false, pct: 90, pick: {}, turn: {} }, Storage.load('gods_cfg', {}));
    const save = () => Storage.save('gods_cfg', cfg);
    let timer = null;

    // ─── reading the game ───────────────────────────────────────────────
    const PG = () => { try { return uw.MM.getModelByNameAndPlayerId('PlayerGods'); } catch (e) { return null; } };
    const powers = () => (uw.GameData && uw.GameData.powers) || {};
    const godsOwned = () => {
        const pg = PG(), out = [];
        const all = (uw.GameDataGods && uw.GameDataGods.getAllGods) ? uw.GameDataGods.getAllGods() : ['zeus', 'poseidon', 'hera', 'athena', 'hades', 'artemis', 'aphrodite', 'ares'];
        for (const g of all) { try { if (pg && pg.hasGod(g)) out.push(g); } catch (e) {} }
        return out;
    };
    const favorOf = (g) => { try { return Math.floor(PG().getCurrentFavorForGod(g)) || 0; } catch (e) { return 0; } };
    const maxFavor = () => { try { return parseInt(PG().getMaxFavor()) || 500; } catch (e) { return 500; } };
    // spells of a god that help (not the negative ones meant for enemies), cheapest first
    const spellsOf = (g) => Object.entries(powers()).filter(([, p]) => p && p.god_id === g && p.favor > 0 && !p.negative).sort((a, b) => a[1].favor - b[1].favor);
    const spellName = (id) => { const p = powers()[id]; return (p && (p.name || p.title)) || id.replace(/_/g, ' '); };
    const activeOn = (powerId, townId) => {
        try {
            const now = uw.Timestamp.now ? uw.Timestamp.now() : uw.Timestamp.server();
            const list = uw.MM.getModels().CastedPowers || {};
            return Object.values(list).some(m => { const a = m.attributes || {}; return a.power_id === powerId && String(a.town_id) === String(townId) && (!a.end_at || a.end_at > now); });
        } catch (e) { return false; }
    };
    const towns = () => Object.keys(uw.ITowns.towns || {});
    const townName = (id) => { try { return uw.ITowns.towns[id].getName(); } catch (e) { return '#' + id; } };

    // ─── casting ────────────────────────────────────────────────────────
    const check = (manual) => {
        if (isCaptchaActive()) return;
        const max = maxFavor(), need = Math.floor(max * cfg.pct / 100);
        let cast = 0;
        for (const g of godsOwned()) {
            const pid = cfg.pick[g]; if (!pid || !powers()[pid]) continue;
            const cost = powers()[pid].favor, favor = favorOf(g);
            if (favor < need || favor < cost) continue;
            // next town in turn where the spell is not active
            const list = towns(); if (!list.length) continue;
            const start = (cfg.turn[g] || 0) % list.length;
            let target = null;
            for (let i = 0; i < list.length; i++) { const id = list[(start + i) % list.length]; if (!activeOn(pid, id)) { target = id; cfg.turn[g] = (start + i + 1) % list.length; break; } }
            if (!target) { if (manual) Logger.log('Gods', `${cap(g)}: ${spellName(pid)} is active in every town, favor kept`, 'info'); continue; }
            gpPost('CastedPowers', 'cast', { power_id: pid, target_id: parseInt(target) }, parseInt(target));
            Logger.log('Gods', `${cap(g)} (${favor}/${max} favor): cast ${spellName(pid)} on ${townName(target)}`, 'success');
            cast++; save();
        }
        if (manual && !cast) Logger.log('Gods', `Nothing to cast: no chosen god has ${cfg.pct}% of the maximum favor (${need}) yet`, 'info');
        setTimeout(paint, 1500);
    };
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

    // ─── panel ──────────────────────────────────────────────────────────
    const paint = () => {
        $('#gpb-gods-toggle').attr('class', 'gpb-toggle ' + (cfg.on ? 'on' : ''));
        $('#gpb-gods-dot').attr('class', 'gpb-status-dot ' + (cfg.on ? 'on' : ''));
        if (!$('#gpb-gods-pct').is(':focus')) $('#gpb-gods-pct').val(cfg.pct);
        if ($('#gpb-gods-list select:focus').length) return;   // do not redraw while you choose
        const max = maxFavor(), gods = godsOwned();
        $('#gpb-gods-list').html(gods.map(g => {
            const opts = spellsOf(g).map(([id, p]) => `<option value="${esc(id)}" ${cfg.pick[g] === id ? 'selected' : ''}>${esc(spellName(id))} (${p.favor})</option>`).join('');
            return `<div class="gpb-row" style="margin-bottom:4px;"><span class="gpb-label">${esc(cap(g))} <span style="color:${favorOf(g) >= max * cfg.pct / 100 ? '#3fb950' : '#6e7681'};">${favorOf(g)}/${max}</span></span>
                <select class="gpb-select gpb-gods-pick" data-god="${esc(g)}" style="width:190px;font-size:10px;"><option value="">— don't cast —</option>${opts}</select></div>`;
        }).join('') || '<div style="font-style:italic;color:#555;">No god in any of your towns yet (build a temple)</div>');
    };

    const loop = () => { clearTimeout(timer); if (!cfg.on) return; timer = setTimeout(() => { try { check(false); } catch (e) { Logger.log('Gods', 'Check failed: ' + e.message, 'warn'); } loop(); }, rand(2, 4) * 60000); };
    $('#gpb-gods-toggle').on('click', () => { cfg.on = !cfg.on; save(); paint(); Logger.log('Gods', cfg.on ? `Favor use on: casts your chosen spells at ${cfg.pct}% favor` : 'Favor use off', cfg.on ? 'success' : 'warn'); if (cfg.on) { check(false); loop(); } else clearTimeout(timer); });
    $('#gpb-gods-pct').on('change', function () { cfg.pct = Math.max(30, Math.min(100, parseInt($(this).val()) || 90)); save(); paint(); });
    $(document).on('change', '.gpb-gods-pick', function () { const g = $(this).attr('data-god'), v = $(this).val(); if (v) cfg.pick[g] = v; else delete cfg.pick[g]; save(); });
    $('#gpb-gods-now').on('click', () => check(true));
    setInterval(paint, 10000);
    setTimeout(paint, 3000);
    if (cfg.on) setTimeout(() => { check(false); loop(); }, rand(10000, 20000));
});
