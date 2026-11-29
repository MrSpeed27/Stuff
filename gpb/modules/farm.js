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
                    <span class="gpb-label">Next farm in</span>
                    <span class="gpb-stat" id="gpb-farm-timer">--</span>
                </div>
                <div class="gpb-progress"><div class="gpb-progress-bar" id="gpb-farm-progress" style="width:0%"></div></div>
            </div>
        </div>` });

    let interval = null, busy = false, timerMs = 0, lastTick = Date.now();
    const settings = {
        timing: Storage.load('af_timing', 300000),
        captainMode: Storage.load('af_captain', true)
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
        uw.gpAjax.ajaxPost('farm_town_overviews', 'claim_loads_multiple', { towns: islandTownIds(), time_option_base: base, time_option_booty: boost, claim_factor: 'normal' }, false, resolve);
    });

    const claimSingle = (town_id, farm_town_id, relation_id, option = 1) =>
        gpPost(`FarmTownPlayerRelation/${relation_id}`, 'claim', { farm_town_id, type: 'resources', option }, town_id);

    const claim = async () => {
        const isCaptain = uw.GameDataPremium.isAdvisorActivated('captain');
        Logger.log('Farm', `Claiming (captain:${isCaptain})`, 'info');
        if (isCaptain && settings.captainMode) {
            await sleep(rand(800, 2000));
            if (settings.timing <= 600000) await claimMultiple(300, 600); else await claimMultiple(1200, 2400);
            setTimeout(() => uw.WMap.removeFarmTownLootCooldownIconAndRefreshLootTimers(), 2000);
            Logger.log('Farm', 'Claimed all via captain', 'success');
            return;
        }
        const polis = islandTownIds(), relations = uw.MM.getOnlyCollectionByName('FarmTownPlayerRelation').models,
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
    $('#gpb-farm-cap-off').on('click', () => { settings.captainMode = false; Storage.save('af_captain', false); updateUI(); });
    updateUI();
    if (Storage.load('af_active', false)) toggle();
});
