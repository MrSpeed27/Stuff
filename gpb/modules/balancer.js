// GrepoBot Pro - Module: Resource balancer (between your own towns)
// Each town's need = the exact cost of what Auto Build will build next (BuildingBuildData resources_for) and of the next
// research in its Auto Research queue (GameData.researches). Towns with more than they need send only the missing part.
// Game call (confirmed): ajaxPost town_info / trade { id: receiving town, wood, stone, iron, town_id: sending town }
window.GPB.register('balancer', function (ctx) {
    const { uw, $, Storage, Logger, rand, sleep, isCaptchaActive, esc, addModule } = ctx;

    addModule({ tab: 'trade', tabLabel: '💎 Trade', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-bal-dot"></div>Resource balancer</div>
                <div class="gpb-toggle" id="gpb-bal-toggle"></div>
            </div>
            <div class="gpb-module-body open">
                <div style="font-size:9px;color:#6e7681;margin-bottom:6px;">Sends each town exactly what its next Auto Build step or queued research is missing, from towns that have more than they need. Only between your own towns.</div>
                <div class="gpb-row"><span class="gpb-label" title="A town never sends below this share of its warehouse, on top of what its own next step needs.">Senders keep (% of warehouse)</span><input class="gpb-input" id="gpb-bal-keep" type="number" min="0" max="90" step="5" style="width:50px"></div>
                <div class="gpb-row"><span class="gpb-label" title="Smaller shipments are not worth a merchant trip.">Smallest shipment</span><input class="gpb-input" id="gpb-bal-min" type="number" min="100" step="100" style="width:60px"></div>
                <div class="gpb-btn" id="gpb-bal-now" style="width:100%;text-align:center;margin:2px 0;">Check now</div>
                <div id="gpb-bal-needs" style="font-size:10px;margin-top:4px;"></div>
            </div>
        </div>` });

    const cfg = Object.assign({ on: false, keep: 30, min: 500 }, Storage.load('bal_cfg', {}));
    const save = () => Storage.save('bal_cfg', cfg);
    const RES = ['wood', 'stone', 'iron'], ICON = { wood: '🪵', stone: '🪨', iron: '🪙' };
    // shipments on their way: they count as already arrived for 45 minutes
    let pending = Storage.load('bal_pending', []);
    const savePending = () => { pending = pending.filter(p => Date.now() - p.at < 45 * 60000); Storage.save('bal_pending', pending); };
    let timer = null, busy = false;

    const T = (id) => uw.ITowns.towns[id];
    const name = (id) => { try { return T(id).getName(); } catch (e) { return '#' + id; } };
    const res = (id) => { try { const r = T(id).resources(); return { wood: Math.floor(r.wood), stone: Math.floor(r.stone), iron: Math.floor(r.iron), storage: parseInt(r.storage) || 0 }; } catch (e) { return null; } };
    const model = (id) => { try { return (uw.MM.getModels().Town || {})[id]; } catch (e) { return null; } };
    const tradeCap = (id) => { const m = model(id); try { if (m && m.getAvailableTradeCapacity) return m.getAvailableTradeCapacity(); } catch (e) {} return 0; };
    const market = (id) => { try { return T(id).getBuildings().attributes.market || 0; } catch (e) { return 0; } };
    const island = (id) => { try { return T(id).attributes.island_id || (model(id) && model(id).attributes.island_id); } catch (e) { return null; } };
    const bName = (b) => { try { return uw.GameData.buildings[b].name || b; } catch (e) { return b; } };

    // what each town needs next, with its exact cost
    const needs = (id) => {
        const out = [];
        try {
            const b = window.GPB.nextBuild && window.GPB.nextBuild(id);
            if (b) {
                const d = uw.MM.getModels().BuildingBuildData[id].attributes.building_data[b];
                if (d && d.resources_for) out.push({ what: `${bName(b)} ${d.next_level || ''}`.trim(), cost: d.resources_for });
            }
        } catch (e) {}
        try {
            const q = window.GPB.researchQueue ? window.GPB.researchQueue.get(id) : [], done = T(id).getResearches().attributes || {}, R = uw.GameData.researches || {};
            const lv = T(id).getBuildings().attributes;
            const next = q.find(r => !done[r] && R[r] && (lv.academy || 0) >= ((R[r].building_dependencies || {}).academy || 0));
            if (next) out.push({ what: R[next].name || next, cost: R[next].resources });
        } catch (e) {}
        return out;
    };
    const incoming = (id) => { const s = { wood: 0, stone: 0, iron: 0 }; for (const p of pending) if (String(p.to) === String(id)) for (const k of RES) s[k] += p[k] || 0; return s; };
    const outgoing = (id) => { const s = { wood: 0, stone: 0, iron: 0 }; for (const p of pending) if (String(p.from) === String(id)) for (const k of RES) s[k] += p[k] || 0; return s; };

    // missing = sum of the next needs minus what is there and on its way, capped by the warehouse
    const missingOf = (id, r, list) => {
        const inc = incoming(id), m = {};
        for (const k of RES) {
            const want = list.reduce((s, n) => s + ((n.cost && n.cost[k]) || 0), 0);
            m[k] = Math.max(0, Math.min(want, r.storage || want) - r[k] - inc[k]);
        }
        return m;
    };
    // what a town can give: above its own next needs, above the reserve
    const spareOf = (id, r, list) => {
        const out = outgoing(id), sp = {};
        for (const k of RES) {
            const own = list.reduce((s, n) => s + ((n.cost && n.cost[k]) || 0), 0);
            sp[k] = Math.max(0, r[k] - out[k] - own - Math.floor((r.storage || 0) * cfg.keep / 100));
        }
        return sp;
    };

    const send = (from, to, amt) => new Promise(resolve => {
        uw.gpAjax.ajaxPost('town_info', 'trade', { id: parseInt(to), wood: amt.wood, stone: amt.stone, iron: amt.iron, town_id: parseInt(from) }, true, () => resolve());
        setTimeout(resolve, 3000);
    });

    const run = async (manual) => {
        if (busy || isCaptchaActive()) return; busy = true;
        try {
            savePending();
            const ids = Object.keys(uw.ITowns.towns || {}), info = {};
            for (const id of ids) { const r = res(id); if (r) info[id] = { r, list: needs(id) }; }
            const wanting = ids.filter(id => info[id] && info[id].list.length).map(id => ({ id, miss: missingOf(id, info[id].r, info[id].list) })).filter(x => RES.some(k => x.miss[k] > 0));
            let sent = 0;
            for (const w of wanting) {
                // donors: same island first, then the biggest spare
                const donors = ids.filter(d => d !== w.id && info[d] && market(d) >= 1 && tradeCap(d) >= cfg.min)
                    .map(d => ({ d, spare: spareOf(d, info[d].r, info[d].list), same: island(d) && island(d) === island(w.id) }))
                    .sort((a, b) => (b.same - a.same) || (RES.reduce((s, k) => s + b.spare[k], 0) - RES.reduce((s, k) => s + a.spare[k], 0)));
                for (const dn of donors) {
                    const amt = {}; let total = 0;
                    for (const k of RES) { amt[k] = Math.min(w.miss[k], dn.spare[k]); total += amt[k]; }
                    if (total < cfg.min) continue;
                    const cap = tradeCap(dn.d);
                    if (total > cap) { const f = cap / total; total = 0; for (const k of RES) { amt[k] = Math.floor(amt[k] * f); total += amt[k]; } }
                    if (total < cfg.min) continue;
                    await send(dn.d, w.id, amt);
                    pending.push(Object.assign({ from: dn.d, to: w.id, at: Date.now() }, amt)); savePending();
                    for (const k of RES) { w.miss[k] -= amt[k]; info[dn.d].r[k] -= amt[k]; }
                    Logger.log('Balancer', `${name(dn.d)} → ${name(w.id)}: ${RES.filter(k => amt[k]).map(k => ICON[k] + amt[k]).join(' ')} (for ${info[w.id].list.map(n => n.what).join(' + ')})`, 'success');
                    sent++; await sleep(rand(800, 1500));
                    if (RES.every(k => w.miss[k] < cfg.min / 3)) break;
                }
            }
            if (manual && !sent) Logger.log('Balancer', wanting.length ? 'Some towns are short, but no town has enough to spare (or no merchants)' : 'No town is short of anything for its next step', 'info');
        } catch (e) { Logger.log('Balancer', 'Check failed: ' + e.message, 'error'); }
        busy = false; paint();
    };

    const fmtN = (n) => n >= 10000 ? Math.round(n / 1000) + 'k' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
    const paint = () => {
        $('#gpb-bal-toggle').attr('class', 'gpb-toggle ' + (cfg.on ? 'on' : ''));
        $('#gpb-bal-dot').attr('class', 'gpb-status-dot ' + (cfg.on ? 'on' : ''));
        if (!$('#gpb-bal-keep').is(':focus')) $('#gpb-bal-keep').val(cfg.keep); if (!$('#gpb-bal-min').is(':focus')) $('#gpb-bal-min').val(cfg.min);
        const rows = [];
        for (const id of Object.keys(uw.ITowns.towns || {})) {
            const r = res(id), list = needs(id); if (!r || !list.length) continue;
            const m = missingOf(id, r, list), short = RES.filter(k => m[k] > 0), inc = incoming(id), coming = RES.filter(k => inc[k] > 0);
            rows.push(`<div style="display:flex;justify-content:space-between;gap:6px;"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(name(id))}: ${esc(list.map(n => n.what).join(' + '))}</span><span style="white-space:nowrap;color:${short.length ? '#ffd93d' : '#3fb950'};">${short.length ? 'short ' + short.map(k => ICON[k] + fmtN(m[k])).join(' ') : 'covered'}${coming.length ? ` <span style="color:#58a6ff;">· coming ${coming.map(k => ICON[k] + fmtN(inc[k])).join(' ')}</span>` : ''}</span></div>`);
        }
        $('#gpb-bal-needs').html(rows.join('') || '<div style="font-style:italic;color:#555;">No town has an Auto Build target or research queue yet</div>');
    };

    const loop = () => { clearTimeout(timer); if (!cfg.on) return; timer = setTimeout(async () => { await run(false); loop(); }, rand(10, 20) * 60000); };
    $('#gpb-bal-toggle').on('click', () => { cfg.on = !cfg.on; save(); paint(); Logger.log('Balancer', cfg.on ? 'Resource balancer on (checks every 10–20 min)' : 'Resource balancer off', cfg.on ? 'success' : 'warn'); if (cfg.on) { run(false); loop(); } else clearTimeout(timer); });
    $('#gpb-bal-keep').on('change', function () { cfg.keep = Math.max(0, Math.min(90, parseInt($(this).val()) || 0)); save(); paint(); });
    $('#gpb-bal-min').on('change', function () { cfg.min = Math.max(100, parseInt($(this).val()) || 500); save(); paint(); });
    $('#gpb-bal-now').on('click', () => run(true));
    setInterval(() => { if ($('.gpb-section[data-section="trade"]').hasClass('active')) paint(); }, 10000);
    setTimeout(paint, 4000);
    if (cfg.on) setTimeout(() => { run(false); loop(); }, rand(15000, 30000));
});
