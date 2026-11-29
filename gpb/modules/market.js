// GrepoBot Pro - Module: Market watcher (read only: never sells or buys)
// Game call (the game's own exchange window): ajaxGet frontend_bridge execute { model_url: 'PremiumExchange', action_name: 'read', town_id }
//   -> { wood: { stock, capacity }, stone: {...}, iron: {...}, sea_id }
// Price formula (the game's premium_exchange controller), constants from Game.constants.market.premium_exchange:
//   marginal(stock) = resource_base_price - resource_price_elasticity * stock / (capacity + stock_size_modifier)
//   gold for selling A = floor((marginal(stock) + marginal(stock + A)) * A / 2)
window.GPB.register('market', function (ctx) {
    const { uw, $, Storage, Logger, rand, isCaptchaActive, esc, addModule } = ctx;

    addModule({ tab: 'trade', tabLabel: '💎 Trade', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-mkt-dot"></div>Market watcher</div>
                <div class="gpb-toggle" id="gpb-mkt-toggle"></div>
            </div>
            <div class="gpb-module-body open">
                <div style="font-size:9px;color:#6e7681;margin-bottom:6px;">Reads the gold exchange of each sea you have a town in. It never sells: you decide in the game.</div>
                <div class="gpb-row"><span class="gpb-label" title="Alert when the exchange can take at least this much of a resource">Alert when room is at least</span><input class="gpb-input" id="gpb-mkt-room" type="number" min="100" step="100" style="width:70px"></div>
                <div class="gpb-row"><span class="gpb-label" title="Alert only when 1 gold costs at most this many resources. 0 = any price.">…and 1 gold costs at most (res.)</span><input class="gpb-input" id="gpb-mkt-rate" type="number" min="0" step="10" style="width:70px"></div>
                <div class="gpb-btn" id="gpb-mkt-now" style="width:100%;text-align:center;margin:2px 0;">Check now</div>
                <div id="gpb-mkt-seas" style="font-size:10px;color:#8b949e;margin-top:4px;"></div>
                <div id="gpb-mkt-when" style="font-size:9px;color:#6e7681;margin-top:3px;"></div>
            </div>
        </div>` });

    const cfg = Object.assign({ on: false, room: 1000, rate: 0 }, Storage.load('mkt_cfg', {}));
    const save = () => Storage.save('mkt_cfg', cfg);
    const RES = ['wood', 'stone', 'iron'], NAME = { wood: 'Wood', stone: 'Stone', iron: 'Silver' };
    let timer = null, seas = {}, alerted = {}, lastAt = 0;

    // ─── the game's price formula ───────────────────────────────────────────
    const K = () => { try { return uw.Game.constants.market.premium_exchange; } catch (e) { return null; } };
    const marginal = (k, stock, cap) => k.resource_base_price - k.resource_price_elasticity * stock / (cap + k.stock_size_modifier);
    const goldFor = (k, stock, cap, amount) => Math.max(0, Math.floor((marginal(k, stock, cap) + marginal(k, stock + amount, cap)) * amount / 2));

    // one town per sea (seas are the 100×100 blocks of the world map)
    const seaOfTown = (id) => { try { const t = uw.ITowns.towns[id]; return Math.floor(t.getIslandCoordinateX() / 100) * 10 + Math.floor(t.getIslandCoordinateY() / 100); } catch (e) { return null; } };
    const townPerSea = () => { const out = {}; for (const id of Object.keys(uw.ITowns.towns || {})) { const s = seaOfTown(id); if (s !== null && !(s in out)) out[s] = id; } return out; };
    const have = (id, r) => { try { return Math.floor(uw.ITowns.towns[id].resources()[r]) || 0; } catch (e) { return 0; } };
    const townName = (id) => { try { return uw.ITowns.towns[id].getName(); } catch (e) { return '#' + id; } };

    const read = (townId) => new Promise((resolve) => {
        let done = false; const finish = (v) => { if (!done) { done = true; resolve(v); } };
        try { uw.gpAjax.ajaxGet('frontend_bridge', 'execute', { model_url: 'PremiumExchange', action_name: 'read', town_id: parseInt(townId) }, false, (data) => finish(data)); } catch (e) { finish(null); }
        setTimeout(() => finish(null), 8000);
    });

    const check = async (manual) => {
        if (isCaptchaActive()) return;
        const k = K(); if (!k) { Logger.log('Market', 'The exchange constants are not loaded yet', 'warn'); return; }
        const per = townPerSea();
        for (const [sea, townId] of Object.entries(per)) {
            const d = await read(townId);
            if (!d || !d.wood) { seas[sea] = { townId, error: true }; continue; }
            const info = { townId, sea: d.sea_id || sea, res: {} };
            for (const r of RES) {
                const { stock, capacity } = d[r] || {}; if (capacity == null) continue;
                const room = Math.max(0, capacity - stock);
                const sell = Math.min(room, have(townId, r)) || Math.min(room, 1000);   // what this town could sell now (or 1000 as a sample)
                const gold = sell ? goldFor(k, stock, capacity, sell) : 0;
                info.res[r] = { room, sell, gold, perGold: gold ? Math.round(sell / gold) : null };
            }
            seas[sea] = info;
            for (const r of RES) {
                const x = info.res[r]; if (!x) continue;
                const good = x.room >= cfg.room && x.perGold && (!cfg.rate || x.perGold <= cfg.rate);
                const key = sea + r;
                if (good && !alerted[key]) {
                    alerted[key] = true;
                    Logger.log('Market', `Sea ${info.sea}: the exchange takes ${x.room} ${NAME[r].toLowerCase()} · ${townName(townId)} could sell ${x.sell} for about ${x.gold} gold (1 gold per ${x.perGold})`, 'success');
                } else if (!good) delete alerted[key];
            }
            await new Promise(r => setTimeout(r, rand(600, 1400)));
        }
        lastAt = Date.now(); paint();
        if (manual) Logger.log('Market', 'Exchange checked', 'info');
    };

    const fmtN = (n) => n >= 10000 ? Math.round(n / 1000) + 'k' : String(n);
    const paint = () => {
        $('#gpb-mkt-toggle').attr('class', 'gpb-toggle ' + (cfg.on ? 'on' : ''));
        $('#gpb-mkt-dot').attr('class', 'gpb-status-dot ' + (cfg.on ? 'on' : ''));
        $('#gpb-mkt-room').val(cfg.room); $('#gpb-mkt-rate').val(cfg.rate);
        $('#gpb-mkt-seas').html(Object.entries(seas).map(([sea, s]) => {
            if (s.error) return `<div>Sea ${esc(sea)} (${esc(townName(s.townId))}): no exchange here (market too low?)</div>`;
            return `<div style="margin-bottom:3px;"><div style="color:#c9d1d9;">Sea ${esc(s.sea)} · ${esc(townName(s.townId))}</div>` + RES.filter(r => s.res[r]).map(r => {
                const x = s.res[r], good = x.room >= cfg.room && x.perGold && (!cfg.rate || x.perGold <= cfg.rate);
                return `<div style="display:flex;justify-content:space-between;${good ? 'color:#3fb950;' : ''}"><span>${NAME[r]}: room ${fmtN(x.room)}</span><span>${x.perGold ? `1 gold per ${x.perGold}` : '—'}</span></div>`;
            }).join('') + '</div>';
        }).join('') || '<div style="font-style:italic;color:#555;">Not checked yet</div>');
        $('#gpb-mkt-when').text(lastAt ? 'Last check ' + new Date(lastAt).toTimeString().substr(0, 5) : '');
    };

    const loop = () => { clearTimeout(timer); if (!cfg.on) return; timer = setTimeout(async () => { try { await check(false); } catch (e) { Logger.log('Market', 'Check failed: ' + e.message, 'warn'); } loop(); }, rand(3, 6) * 60000); };
    $('#gpb-mkt-toggle').on('click', () => { cfg.on = !cfg.on; save(); paint(); Logger.log('Market', cfg.on ? 'Market watcher on (reads the exchange every 3–6 min)' : 'Market watcher off', cfg.on ? 'success' : 'warn'); if (cfg.on) { check(false); loop(); } else clearTimeout(timer); });
    $('#gpb-mkt-room').on('change', function () { cfg.room = Math.max(100, parseInt($(this).val()) || 1000); save(); alerted = {}; paint(); });
    $('#gpb-mkt-rate').on('change', function () { cfg.rate = Math.max(0, parseInt($(this).val()) || 0); save(); alerted = {}; paint(); });
    $('#gpb-mkt-now').on('click', () => check(true));
    paint();
    if (cfg.on) setTimeout(() => { check(false); loop(); }, rand(8000, 15000));
});
