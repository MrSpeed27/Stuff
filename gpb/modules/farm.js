// GrepoBot Pro - Module: Auto Farm
window.GPB.register('farm', function (ctx) {
    const { uw, $, Storage, Logger, sleep, rand, isCaptchaActive, gpPost, islandTownIds, addModule } = ctx;

    addModule({ tab: 'farm', tabLabel: '🌾 Farm', html: `
        <div class="gpb-module">
            <div class="gpb-module-header" id="gpb-farm-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-farm-dot"></div>Auto Farm</div>
                <div class="gpb-toggle" id="gpb-farm-toggle"></div>
            </div>
            <div class="gpb-module-body" id="gpb-farm-body">
                <div class="gpb-row">
                    <span class="gpb-label">Interval</span>
                    <div class="gpb-btn-group">
                        <div class="gpb-btn" id="gpb-farm-5">5min</div>
                        <div class="gpb-btn" id="gpb-farm-10">10min</div>
                        <div class="gpb-btn" id="gpb-farm-20">20min</div>
                    </div>
                </div>
                <div class="gpb-row">
                    <span class="gpb-label">Captain mode</span>
                    <div class="gpb-btn-group">
                        <div class="gpb-btn" id="gpb-farm-cap-on">ON</div>
                        <div class="gpb-btn" id="gpb-farm-cap-off">OFF</div>
                    </div>
                </div>
                <div class="gpb-row">
                    <span class="gpb-label" title="Loot goes to your town on each island with the most free warehouse space. An island is skipped when even that town is fuller than this, so no loot is wasted.">Skip islands fuller than (%)</span>
                    <input class="gpb-input" id="gpb-farm-full" type="number" min="50" max="100" step="5" style="width:50px">
                </div>
                <div id="gpb-farm-skip" style="font-size:9px;color:#6e7681;margin:-2px 0 6px;"></div>
                <div class="gpb-row">
                    <span class="gpb-label">Next farm in</span>
                    <span class="gpb-stat" id="gpb-farm-timer">--</span>
                </div>
                <div class="gpb-progress"><div class="gpb-progress-bar" id="gpb-farm-progress" style="width:0%"></div></div>
            </div>
        </div>` });

    let interval = null, busy = false, timerMs = 0, lastTick = Date.now();
    const settings = {
        timing: Storage.load('af_timing', 300000),
        captainMode: Storage.load('af_captain', true),
        fullPct: Math.max(50, Math.min(100, parseInt(Storage.load('af_full', 90)) || 90))
    };

    // ─── smarter farming: per island, the town with the most free warehouse space; skip islands where it is too full ───
    // fill = the emptiest resource as a share of the warehouse (loot is wood, stone and iron alike)
    const fillOf = (id) => {
        try { const r = uw.ITowns.towns[id].resources(), st = parseInt(r.storage) || 0; if (!st) return 0; return Math.min(r.wood, r.stone, r.iron) / st; } catch (e) { return 0; }
    };
    const pickTowns = () => {
        const best = {}, skipped = [];
        let models = [];
        try { models = uw.MM.getOnlyCollectionByName('Town').models; } catch (e) {}
        for (const t of models) {
            const { on_small_island, island_id, id } = t.attributes;
            if (on_small_island || !uw.ITowns.towns[id]) continue;
            const f = fillOf(id);
            if (!best[island_id] || f < best[island_id].f) best[island_id] = { id, f };
        }
        const list = [];
        for (const { id, f } of Object.values(best)) {
            if (f * 100 >= settings.fullPct) skipped.push(`${uw.ITowns.towns[id].getName()} ${Math.round(f * 100)}%`);
            else list.push(id);
        }
        if (!models.length) return { list: islandTownIds(), skipped };   // fall back to the core's list
        return { list, skipped };
    };

    const updateUI = () => {
        const on = !!interval;
        $('#gpb-farm-dot').attr('class', 'gpb-status-dot ' + (on ? 'on' : ''));
        $('#gpb-farm-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
        $('#gpb-farm-5').toggleClass('active', settings.timing === 300000);
        $('#gpb-farm-10').toggleClass('active', settings.timing === 600000);
        $('#gpb-farm-20').toggleClass('active', settings.timing === 1200000);
        $('#gpb-farm-cap-on').toggleClass('active', settings.captainMode);
        $('#gpb-farm-cap-off').toggleClass('active', !settings.captainMode);
    };

    const claimMultiple = (base, boost) => new Promise(resolve => {
        uw.gpAjax.ajaxPost('farm_town_overviews', 'claim_loads_multiple', { towns: currentTowns, time_option_base: base, time_option_booty: boost, claim_factor: 'normal' }, false, resolve);
        setTimeout(resolve, 8000);   // never wait forever (the game may refuse, or dry run sends nothing)
    });

    const claimSingle = (town_id, farm_town_id, relation_id, option = 1) =>
        gpPost(`FarmTownPlayerRelation/${relation_id}`, 'claim', { farm_town_id, type: 'resources', option }, town_id);

    let currentTowns = [];
    const claim = async () => {
        const isCaptain = uw.GameDataPremium.isAdvisorActivated('captain');
        const pick = pickTowns(); currentTowns = pick.list;
        $('#gpb-farm-skip').text(pick.skipped.length ? 'Skipped (warehouse full): ' + pick.skipped.join(', ') : '');
        if (pick.skipped.length) Logger.log('Farm', `Skipped ${pick.skipped.length} island${pick.skipped.length > 1 ? 's' : ''}, warehouse too full: ${pick.skipped.join(', ')}`, 'info');
        if (!currentTowns.length) { Logger.log('Farm', 'Nothing to claim: every island\'s warehouse is too full', 'warn'); return; }
        Logger.log('Farm', `Claiming (captain:${isCaptain})`, 'info');
        if (isCaptain && settings.captainMode) {
            await sleep(rand(800, 2000));
            if (settings.timing <= 600000) await claimMultiple(300, 600); else await claimMultiple(1200, 2400);
            setTimeout(() => uw.WMap.removeFarmTownLootCooldownIconAndRefreshLootTimers(), 2000);
            Logger.log('Farm', 'Claimed all via captain', 'success');
            return;
        }
        const polis = currentTowns, relations = uw.MM.getOnlyCollectionByName('FarmTownPlayerRelation').models,
              farmTowns = uw.MM.getOnlyCollectionByName('FarmTown').models, now = Math.floor(Date.now() / 1000);
        let claimed = 0;
        for (const town_id of polis) {
            const town = uw.ITowns.towns[town_id]; if (!town) continue;
            const x = town.getIslandCoordinateX(), y = town.getIslandCoordinateY();
            for (const ft of farmTowns) {
                if (ft.attributes.island_x !== x || ft.attributes.island_y !== y) continue;
                for (const rel of relations) {
                    if (ft.attributes.id !== rel.attributes.farm_town_id) continue;
                    if (rel.attributes.relation_status !== 1) continue;
                    if (rel.attributes.lootable_at && now < rel.attributes.lootable_at) continue;
                    claimSingle(town_id, rel.attributes.farm_town_id, rel.id, settings.timing <= 600000 ? 1 : 2);
                    claimed++; await sleep(rand(400, 700)); if (claimed >= 60) break;
                }
            }
        }
        Logger.log('Farm', `Claimed ${claimed} farm villages`, 'success');
        setTimeout(() => uw.WMap.removeFarmTownLootCooldownIconAndRefreshLootTimers(), 2000);
    };

    const tick = async () => {
        if (busy) return;
        if (isCaptchaActive()) { Logger.log('Farm', 'Captcha detected', 'warn'); return; }
        const elapsed = Date.now() - lastTick; lastTick = Date.now(); timerMs -= elapsed;
        $('#gpb-farm-progress').css('width', Math.max(0, Math.min(100, (1 - timerMs / settings.timing) * 100)) + '%');
        if (timerMs <= 0) {
            busy = true;
            try { await claim(); } catch (e) { Logger.log('Farm', 'Claim error: ' + e.message, 'error'); }
            busy = false;
            timerMs = settings.timing + rand(10000, 25000); lastTick = Date.now();
        }
        const secs = Math.max(0, Math.round(timerMs / 1000));
        $('#gpb-farm-timer').text(secs > 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`);
    };

    const toggle = () => {
        if (interval) { clearInterval(interval); interval = null; Logger.log('Farm', 'Auto Farm stopped', 'warn'); }
        else { timerMs = rand(5000, 15000); lastTick = Date.now(); interval = setInterval(tick, 1000); Logger.log('Farm', 'Auto Farm started', 'success'); }
        Storage.save('af_active', !!interval); updateUI();
    };

    $('#gpb-farm-toggle').on('click', toggle);
    $('#gpb-farm-5').on('click', () => { settings.timing = 300000; Storage.save('af_timing', settings.timing); updateUI(); });
    $('#gpb-farm-10').on('click', () => { settings.timing = 600000; Storage.save('af_timing', settings.timing); updateUI(); });
    $('#gpb-farm-20').on('click', () => { settings.timing = 1200000; Storage.save('af_timing', settings.timing); updateUI(); });
    $('#gpb-farm-cap-on').on('click', () => { settings.captainMode = true; Storage.save('af_captain', true); updateUI(); });
    $('#gpb-farm-full').val(settings.fullPct).on('change', function () { settings.fullPct = Math.max(50, Math.min(100, parseInt($(this).val()) || 90)); Storage.save('af_full', settings.fullPct); $(this).val(settings.fullPct); });
    $('#gpb-farm-cap-off').on('click', () => { settings.captainMode = false; Storage.save('af_captain', false); updateUI(); });
    updateUI();
    if (Storage.load('af_active', false)) toggle();
});
