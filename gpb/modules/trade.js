// GrepoBot Pro - Module: Auto Trade (own towns)
window.GPB.register('trade', function (ctx) {
    const { uw, $, Storage, Logger, sleep, rand, esc, addModule } = ctx;

    addModule({ tab: 'trade', tabLabel: '💎 Trade', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-trade-dot"></div>Auto Trade (own towns)</div>
                <div class="gpb-toggle" id="gpb-trade-toggle"></div>
            </div>
            <div class="gpb-module-body open">
                <div class="gpb-row">
                    <span class="gpb-label">Interval</span>
                    <div class="gpb-btn-group">
                        <div class="gpb-btn" id="gpb-trade-15">15min</div>
                        <div class="gpb-btn" id="gpb-trade-30">30min</div>
                        <div class="gpb-btn" id="gpb-trade-60">60min</div>
                    </div>
                </div>
                <div class="gpb-row"><span class="gpb-label">Next run in</span><span class="gpb-stat" id="gpb-trade-timer">--</span></div>
                <div class="gpb-progress"><div class="gpb-progress-bar" id="gpb-trade-progress" style="width:0%"></div></div>
                <hr class="gpb-divider">
                <div style="font-size:10px;color:#8b949e;margin-bottom:5px;">Town roles (click to toggle):</div>
                <div id="gpb-trade-roles" style="display:flex;flex-direction:column;gap:3px;margin-bottom:6px;"></div>
                <hr class="gpb-divider">
                <div style="font-size:10px;color:#8b949e;margin-bottom:3px;">Last trade summary:</div>
                <div id="gpb-trade-log" style="font-size:10px;color:#3fb950;"></div>
            </div>
        </div>` });

    let timerInterval = null, running = false, timerMs = 0, lastTick = Date.now();
    let timing = Storage.load('at_timing', 1800000), roles = Storage.load('at_roles', {});
    const ROLE_CYCLE = ['none', 'giver', 'receiver'];
    const ROLE_LABEL = { none: '—', giver: '🟢 Giver', receiver: '🔵 Receiver' };
    const ROLE_COLOR = { none: '#555', giver: '#3fb950', receiver: '#58a6ff' };

    const renderRoles = () => {
        const towns = uw.ITowns ? Object.values(uw.ITowns.towns) : [];
        if (!towns.length) { $('#gpb-trade-roles').html('<div style="font-size:9px;color:#555;font-style:italic;">No towns loaded yet</div>'); return; }
        $('#gpb-trade-roles').html(towns.map(t => {
            const role = roles[t.id] || 'none';
            return `<div class="gpb-role-row" data-tid="${t.id}" style="display:flex;align-items:center;justify-content:space-between;background:#0d1117;border:1px solid #21262d;border-radius:4px;padding:4px 8px;cursor:pointer;">
                <span style="font-size:10px;color:#c9d1d9;">${esc(t.getName())}</span>
                <span style="font-size:10px;color:${ROLE_COLOR[role]};">${ROLE_LABEL[role]}</span>
            </div>`;
        }).join(''));
    };
    $(document).on('click', '.gpb-role-row', function () {
        const tid = $(this).attr('data-tid'), cur = roles[tid] || 'none';
        roles[tid] = ROLE_CYCLE[(ROLE_CYCLE.indexOf(cur) + 1) % ROLE_CYCLE.length];
        Storage.save('at_roles', roles); renderRoles();
    });

    const updateUI = () => {
        const on = !!timerInterval;
        $('#gpb-trade-dot').attr('class', 'gpb-status-dot ' + (on ? 'on' : ''));
        $('#gpb-trade-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
        $('#gpb-trade-15').toggleClass('active', timing === 900000);
        $('#gpb-trade-30').toggleClass('active', timing === 1800000);
        $('#gpb-trade-60').toggleClass('active', timing === 3600000);
    };

    const sendTrade = (from_id, to_id, wood, stone, iron) => new Promise(resolve => {
        uw.gpAjax.ajaxPost('town_info', 'trade', { id: to_id, wood: wood || 0, stone: stone || 0, iron: iron || 0, town_id: from_id, nl_init: true }, true, () => setTimeout(resolve, 600));
    });

    // Storage size and free merchant capacity come from the town model (the game's own getters)
    const townModel = (t) => { try { return uw.MM.getModels().Town[t.id]; } catch (e) { return null; } };
    const storageCap = (t) => {
        const m = townModel(t);
        try { if (m && typeof m.getStorageCapacity === 'function') return m.getStorageCapacity(); } catch (e) {}
        try { const r = t.resources(); if (r && r.storage) return r.storage; } catch (e) {}
        return 50000;
    };
    const tradeCap = (t) => {
        const m = townModel(t);
        try { if (m && typeof m.getAvailableTradeCapacity === 'function') return m.getAvailableTradeCapacity(); } catch (e) {}
        return 9999;
    };

    const runTradeInner = async () => {
        let trades = 0;
        const allTowns = Object.values(uw.ITowns.towns);
        const givers = allTowns.filter(t => (roles[t.id] || 'none') === 'giver');
        const receivers = allTowns.filter(t => (roles[t.id] || 'none') === 'receiver');
        if (!givers.length || !receivers.length) { Logger.log('Trade', 'Set at least one Giver and one Receiver', 'warn'); $('#gpb-trade-log').text('Need givers & receivers'); return; }
        const resCache = {}, tradeCaps = {};
        for (const t of allTowns) { const r = t.resources(); resCache[t.id] = { wood: r.wood, stone: r.stone, iron: r.iron }; tradeCaps[t.id] = tradeCap(t); }
        const getNeeds = (rec) => { const cap = storageCap(rec), tgt = Math.floor(cap * 0.8), rr = resCache[rec.id]; return { wood: Math.max(0, tgt - rr.wood), stone: Math.max(0, tgt - rr.stone), iron: Math.max(0, tgt - rr.iron) }; };
        let madeProgress = true;
        while (madeProgress && trades < 50) {
            madeProgress = false;
            for (const rec of receivers) {
                const needs = getNeeds(rec); if (needs.wood + needs.stone + needs.iron < 100) continue;
                for (const donor of givers) {
                    if (donor.id === rec.id) continue;
                    if ((donor.getBuildings().attributes.market || 0) < 3 || tradeCaps[donor.id] < 200) continue;
                    const dr = resCache[donor.id];
                    let sw = Math.min(needs.wood, Math.max(0, dr.wood - 3000)), ss = Math.min(needs.stone, Math.max(0, dr.stone - 3000)), si = Math.min(needs.iron, Math.max(0, dr.iron - 3000));
                    const total = sw + ss + si;
                    if (total > tradeCaps[donor.id] && total > 0) { const ratio = tradeCaps[donor.id] / total; sw = Math.floor(sw * ratio); ss = Math.floor(ss * ratio); si = Math.floor(si * ratio); }
                    if (sw + ss + si < 100) continue;
                    await sendTrade(donor.id, rec.id, sw, ss, si);
                    Logger.log('Trade', `${donor.getName()} → ${rec.getName()}: w${sw} s${ss} i${si}`, 'success');
                    $('#gpb-trade-log').text(`[${trades + 1}] ${donor.getName()} → ${rec.getName()}`);
                    trades++; madeProgress = true;
                    resCache[donor.id].wood -= sw; resCache[donor.id].stone -= ss; resCache[donor.id].iron -= si;
                    resCache[rec.id].wood += sw; resCache[rec.id].stone += ss; resCache[rec.id].iron += si;
                    tradeCaps[donor.id] -= (sw + ss + si);
                    await sleep(rand(700, 1200)); break;
                }
            }
        }
        if (trades === 0) { Logger.log('Trade', 'No trades needed', 'info'); $('#gpb-trade-log').text('All receivers supplied ✓'); }
    };
    // Wrapper: an error can never leave the module stuck in "running"
    const runTrade = async () => {
        if (running) return;
        running = true;
        try { await runTradeInner(); } catch (e) { Logger.log('Trade', 'Error: ' + e.message, 'error'); }
        running = false;
    };

    const tick = () => {
        if (running) return;
        const elapsed = Date.now() - lastTick; lastTick = Date.now(); timerMs -= elapsed;
        $('#gpb-trade-progress').css('width', Math.max(0, Math.min(100, (1 - timerMs / timing) * 100)) + '%');
        if (timerMs <= 0) { timerMs = timing + rand(30000, 60000); lastTick = Date.now(); runTrade(); }
        const secs = Math.max(0, Math.round(timerMs / 1000));
        $('#gpb-trade-timer').text(secs > 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`);
    };

    const toggle = () => {
        if (timerInterval) { clearInterval(timerInterval); timerInterval = null; Logger.log('Trade', 'Auto Trade stopped', 'warn'); }
        else { timerMs = rand(5000, 15000); lastTick = Date.now(); timerInterval = setInterval(tick, 1000); renderRoles(); Logger.log('Trade', 'Auto Trade started', 'success'); }
        updateUI();
    };
    $('.gpb-tab[data-tab="trade"]').on('click', () => setTimeout(renderRoles, 100));
    $('#gpb-trade-toggle').on('click', toggle);
    $('#gpb-trade-15').on('click', () => { timing = 900000; Storage.save('at_timing', timing); updateUI(); });
    $('#gpb-trade-30').on('click', () => { timing = 1800000; Storage.save('at_timing', timing); updateUI(); });
    $('#gpb-trade-60').on('click', () => { timing = 3600000; Storage.save('at_timing', timing); updateUI(); });
    setTimeout(renderRoles, 4000); updateUI();
});
