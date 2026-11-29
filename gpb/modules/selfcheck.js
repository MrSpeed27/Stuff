// GrepoBot Pro - Module: Self-check (read only: sends nothing to the game)
// Confirms that every game function and data field the modules rely on still exists, so a Grepolis update that
// changes something shows up here before a module misbehaves. Runs 1 minute after the game loads, then once a day.
window.GPB.register('selfcheck', function (ctx) {
    const { uw, $, Storage, Logger, esc, addModule } = ctx;

    addModule({ tab: 'log', tabLabel: '📋 Log', html: `
        <div class="gpb-module" style="margin-top:6px;">
            <div class="gpb-module-header"><div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-sc-dot"></div>Self-check</div></div>
            <div class="gpb-module-body open">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                    <span id="gpb-sc-sum" style="font-size:10px;color:#8b949e;">Not run yet</span>
                    <span class="gpb-btn" id="gpb-sc-run" style="font-size:9px;">Run now</span>
                </div>
                <div id="gpb-sc-list" style="font-size:10px;max-height:200px;overflow-y:auto;"></div>
            </div>
        </div>` });

    const fn = (o, k) => !!o && typeof o[k] === 'function';
    const has = (o, k) => !!o && o[k] !== undefined && o[k] !== null;
    const tryv = (f) => { try { return f(); } catch (e) { return undefined; } };
    const town = () => tryv(() => uw.ITowns.getCurrentTown());
    const tmodel = () => tryv(() => uw.MM.getModels().Town[uw.Game.townId]);
    const bbd = () => tryv(() => uw.MM.getModels().BuildingBuildData[uw.Game.townId].attributes);
    const anyModel = (name) => tryv(() => Object.values(uw.MM.getModels()[name] || {})[0]);
    const req = (n) => tryv(() => uw.require(n));

    // [what, modules that need it, test → true | 'skip' (nothing to look at right now) | false]
    const CHECKS = [
        ['Game request functions (gpAjax)', 'all', () => fn(uw.gpAjax, 'ajaxPost') && fn(uw.gpAjax, 'ajaxGet')],
        ['Game models (MM)', 'all', () => fn(uw.MM, 'getModels') && fn(uw.MM, 'getOnlyCollectionByName') && fn(uw.MM, 'getModelByNameAndPlayerId')],
        ['Your towns (ITowns)', 'all', () => !!uw.ITowns && Object.keys(uw.ITowns.towns || {}).length > 0 && fn(uw.ITowns, 'getCurrentTown')],
        ['Town: name, resources, buildings', 'all', () => { const t = town(); return fn(t, 'getName') && fn(t, 'resources') && fn(t, 'getBuildings') && has(tryv(() => t.resources()), 'storage'); }],
        ['Town: build and unit queues', 'build, train, overview', () => { const t = town(); return fn(t, 'buildingOrders') && fn(t, 'getUnitOrdersCollection'); }],
        ['Town: researches, population, island', 'research, planner, farm', () => { const t = town(); return fn(t, 'getResearches') && fn(t, 'getAvailablePopulation') && fn(t, 'getIslandCoordinateX'); }],
        ['Town model: cave, production, trade', 'cave, spy, overview, balancer', () => { const m = tmodel(); return fn(m, 'getHideStorageCapacity') && fn(m, 'getProductionPerHour') && has(m && m.attributes, 'espionage_storage'); }],
        ['Build data: next level cost and time', 'build, planner, balancer', () => { const a = bbd(); const d = a && a.building_data, x = d && (d.main || Object.values(d)[0]); return !!x && has(x, 'resources_for') && has(x, 'next_level') && has(x, 'building_time'); }],
        ['Server clock (Timestamp)', 'attack, spy, alert', () => fn(uw.Timestamp, 'server') && fn(uw.Timestamp, 'serverGMTOffset')],
        ['Travel time helpers', 'attack', () => fn(req('helpers/runtime'), 'getSlowestRuntimeByDistance') && fn(req('data/units'), 'calculateCapacity')],
        ['Unit data', 'attack, train', () => !!uw.GameData && !!uw.GameData.units && has(uw.GameData.units.sword, 'speed')],
        ['Building data (costs, requirements)', 'planner', () => { const b = tryv(() => uw.GameData.buildings.academy); return has(b, 'resources') && has(b, 'wood_factor') && has(b, 'dependencies') && has(b, 'max_level'); }],
        ['Research data', 'research, planner', () => { const r = tryv(() => Object.values(uw.GameData.researches)[0]); return has(r, 'research_points') && has(r, 'building_dependencies'); }],
        ['Research point rules', 'planner', () => has(tryv(() => uw.Game.constants.academy), 'points_per_academy_level') || has(tryv(() => uw.Game.constants.research), 'points_per_academy_level')],
        ['Gold exchange constants', 'market', () => { const k = tryv(() => uw.Game.constants.market.premium_exchange); return has(k, 'resource_base_price') && has(k, 'resource_price_elasticity'); }],
        ['Gods and favor', 'gods', () => { const pg = tryv(() => uw.MM.getModelByNameAndPlayerId('PlayerGods')); return fn(pg, 'getCurrentFavorForGod') && fn(pg, 'getMaxFavor') && !!tryv(() => uw.GameData.powers); }],
        ['Movements (attacks, supports)', 'attack, alert, cave', () => { const m = anyModel('MovementsUnits'); if (!m) return 'skip'; return fn(m, 'isIncomingAttack') && fn(m, 'getTimeLeft') && has(m.attributes, 'arrival_at') && has(m.attributes, 'command_id'); }],
        ['Island quests', 'quests', () => { const q = anyModel('IslandQuest'); if (!q) return 'skip'; return has(q.attributes, 'progressable_id') && has(q.attributes, 'state'); }],
        ['Farm villages', 'farm', () => { const c = tryv(() => uw.MM.getOnlyCollectionByName('FarmTownPlayerRelation')); return !!c && Array.isArray(c.models); }],
        ['Premium advisors (read only)', 'farm, build', () => fn(uw.GameDataPremium, 'isAdvisorActivated')],
        ['Town switch event', 'build, research, planner', () => !!tryv(() => uw.GameEvents.town.town_switch) && fn(uw.$, 'Observer')],
    ];

    const run = (manual) => {
        const rows = [], failed = [];
        for (const [what, mods, test] of CHECKS) {
            let r; try { r = test(); } catch (e) { r = false; }
            rows.push({ what, mods, r });
            if (r === false) failed.push(`${what} (${mods})`);
        }
        const ok = rows.filter(x => x.r === true).length, skip = rows.filter(x => x.r === 'skip').length;
        const when = new Date().toTimeString().substr(0, 5);
        $('#gpb-sc-sum').html(failed.length ? `<span style="color:#ff6b6b;">${failed.length} problem${failed.length > 1 ? 's' : ''}</span> · ${ok} OK${skip ? ` · ${skip} not checkable now` : ''} · ${when}` : `<span style="color:#3fb950;">All ${ok} OK</span>${skip ? ` · ${skip} not checkable now` : ''} · ${when}`);
        $('#gpb-sc-dot').attr('class', 'gpb-status-dot ' + (failed.length ? 'warn' : 'on'));
        $('#gpb-sc-list').html(rows.map(x => `<div style="display:flex;justify-content:space-between;gap:6px;"><span>${x.r === true ? '✓' : x.r === 'skip' ? '·' : '✗'} ${esc(x.what)}</span><span style="color:${x.r === false ? '#ff6b6b' : '#6e7681'};white-space:nowrap;">${x.r === 'skip' ? 'nothing to check yet' : esc(x.mods)}</span></div>`).join(''));
        Storage.save('sc_last', Date.now());
        if (failed.length) Logger.log('Self-check', `Something in the game changed: ${failed.join('; ')}. Send me this line.`, 'error');
        else if (manual) Logger.log('Self-check', `All ${ok} checks OK`, 'success');
    };

    $('#gpb-sc-run').on('click', () => run(true));
    setTimeout(() => run(false), 60000);                                       // after the game has loaded its data
    setInterval(() => { if (Date.now() - Storage.load('sc_last', 0) > 24 * 3600000) run(false); }, 30 * 60000);   // once a day
});
