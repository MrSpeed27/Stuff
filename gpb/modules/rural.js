// GrepoBot Pro - Module: Auto Rural Levels
window.GPB.register('rural', function (ctx) {
    const { uw, $, Storage, Logger, rand, isCaptchaActive, gpPost, islandTownIds, addModule } = ctx;

    addModule({ tab: 'farm', tabLabel: '🌾 Farm', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-rural-dot"></div>Auto Rural Levels</div>
                <div class="gpb-toggle" id="gpb-rural-toggle"></div>
            </div>
            <div class="gpb-module-body" id="gpb-rural-body">
                <div class="gpb-row">
                    <span class="gpb-label">Max level</span>
                    <div class="gpb-btn-group">
                        <div class="gpb-btn" id="gpb-rural-1">1</div>
                        <div class="gpb-btn" id="gpb-rural-2">2</div>
                        <div class="gpb-btn" id="gpb-rural-3">3</div>
                        <div class="gpb-btn" id="gpb-rural-4">4</div>
                        <div class="gpb-btn" id="gpb-rural-5">5</div>
                    </div>
                </div>
            </div>
        </div>` });

    let interval = null, maxLevel = Storage.load('ar_level', 3);

    const updateUI = () => {
        const on = !!interval;
        $('#gpb-rural-dot').attr('class', 'gpb-status-dot ' + (on ? 'on' : ''));
        $('#gpb-rural-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
        [1, 2, 3, 4, 5].forEach(n => $('#gpb-rural-' + n).toggleClass('active', n === maxLevel));
    };

    const main = async () => {
        if (isCaptchaActive()) return;
        const relations = uw.MM.getOnlyCollectionByName('FarmTownPlayerRelation').models,
              farmTowns = uw.MM.getOnlyCollectionByName('FarmTown').models,
              kp = uw.MM.getModelByNameAndPlayerId('PlayerKillpoints').attributes,
              available = kp.att + kp.def - kp.used, towns = islandTownIds(),
              locked = relations.filter(r => r.attributes.relation_status === 0);
        if (locked.length > 0) {
            const discounts = [2, 8, 10, 30, 50, 100], unlocked = relations.length - locked.length;
            const cost = unlocked < discounts.length ? discounts[unlocked] : 100;
            if (available < cost) return;
            for (const town_id of towns) {
                const town = uw.ITowns.towns[town_id], x = town.getIslandCoordinateX(), y = town.getIslandCoordinateY();
                for (const ft of farmTowns) {
                    if (ft.attributes.island_x !== x || ft.attributes.island_y !== y) continue;
                    for (const rel of locked) {
                        if (ft.attributes.id !== rel.attributes.farm_town_id) continue;
                        gpPost(`FarmTownPlayerRelation/${rel.id}`, 'unlock', { farm_town_id: ft.attributes.id }, town_id);
                        Logger.log('Rural', `Unlocked ${ft.attributes.name}`, 'success'); return;
                    }
                }
            }
        } else {
            const levelCosts = [1, 5, 25, 50, 100];
            for (let level = 1; level < maxLevel; level++) {
                if (available < levelCosts[level - 1]) return;
                for (const town_id of towns) {
                    const town = uw.ITowns.towns[town_id], x = town.getIslandCoordinateX(), y = town.getIslandCoordinateY();
                    for (const ft of farmTowns) {
                        if (ft.attributes.island_x !== x || ft.attributes.island_y !== y) continue;
                        for (const rel of relations) {
                            if (ft.attributes.id !== rel.attributes.farm_town_id) continue;
                            if (rel.attributes.expansion_at) continue;
                            if (rel.attributes.expansion_stage > level) continue;
                            gpPost(`FarmTownPlayerRelation/${rel.id}`, 'upgrade', { farm_town_id: ft.attributes.id }, town_id);
                            Logger.log('Rural', `Upgraded ${ft.attributes.name} to lvl ${level + 1}`, 'success'); return;
                        }
                    }
                }
            }
            clearInterval(interval); interval = null; Logger.log('Rural', 'All rurals at target level', 'success'); updateUI();
        }
    };

    const toggle = () => {
        if (interval) { clearInterval(interval); interval = null; Logger.log('Rural', 'Auto Rural stopped', 'warn'); }
        else { interval = setInterval(main, rand(1400, 1700)); Logger.log('Rural', `Auto Rural started (target:lvl ${maxLevel})`, 'success'); }
        updateUI();
    };

    $('#gpb-rural-toggle').on('click', toggle);
    [1, 2, 3, 4, 5].forEach(n => $('#gpb-rural-' + n).on('click', () => { maxLevel = n; Storage.save('ar_level', n); updateUI(); }));
    updateUI();
});
