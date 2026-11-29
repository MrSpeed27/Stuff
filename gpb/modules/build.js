// GrepoBot Pro - Module: Auto Build
window.GPB.register('build', function (ctx) {
    const { uw, $, Storage, Logger, sleep, rand, isCaptchaActive, gpPost, esc, addModule } = ctx;

    addModule({ tab: 'build', tabLabel: '🏛 Build', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-build-dot"></div>Auto Build</div>
                <div class="gpb-toggle" id="gpb-build-toggle"></div>
            </div>
            <div class="gpb-module-body open" id="gpb-build-body">
                <div class="gpb-row"><span class="gpb-label">Current town</span><span class="gpb-stat" id="gpb-build-town">--</span></div>
                <div class="gpb-row"><span class="gpb-label">Active towns</span><span class="gpb-stat" id="gpb-build-active-count">0</span></div>
                <div class="gpb-row"><span class="gpb-label">Queue</span><span class="gpb-stat" id="gpb-build-queue">0 / 2</span></div>
                <hr class="gpb-divider">
                <div style="font-size:10px;color:#8b949e;margin-bottom:4px;">Building targets for current town:</div>
                <div id="gpb-build-targets" style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;"></div>
                <hr class="gpb-divider">
                <div style="font-size:10px;color:#8b949e;margin-bottom:4px;">Templates:</div>
                <div id="gpb-template-list" style="display:flex;flex-wrap:wrap;gap:3px;margin-bottom:5px;"></div>
                <div style="display:flex;gap:4px;margin-bottom:6px;">
                    <input id="gpb-template-name" placeholder="Template name…" style="flex:1;font-size:10px;background:#0d1117;border:1px solid #30363d;border-radius:4px;color:#e6edf3;padding:3px 6px;outline:none;">
                    <div class="gpb-btn" id="gpb-template-save" style="font-size:9px;white-space:nowrap;">💾 Save</div>
                </div>
                <hr class="gpb-divider">
                <div id="gpb-build-editor" style="display:none;margin-bottom:6px;">
                    <div style="font-size:10px;color:#ffd93d;margin-bottom:5px;font-weight:600;">Set target levels:</div>
                    <div id="gpb-build-editor-grid" style="display:grid;grid-template-columns:repeat(2,1fr);gap:3px;margin-bottom:6px;"></div>
                    <div style="display:flex;gap:4px;">
                        <div class="gpb-btn success" id="gpb-build-editor-save" style="flex:1;text-align:center;font-size:10px;">Save & Enable</div>
                        <div class="gpb-btn" id="gpb-build-editor-cancel" style="font-size:10px;">Cancel</div>
                    </div>
                </div>
                <div class="gpb-row" id="gpb-build-action-row">
                    <div class="gpb-btn success" id="gpb-build-enable-town" style="font-size:10px;">Set targets & Enable</div>
                    <div class="gpb-btn danger" id="gpb-build-disable-town" style="font-size:10px;">Disable</div>
                </div>
            </div>
        </div>` });

    addModule({ tab: 'build', tabLabel: '🏛 Build', html: `
        <div class="gpb-module">
            <div class="gpb-module-header"><div class="gpb-module-name"><div class="gpb-status-dot on"></div>Build order</div></div>
            <div class="gpb-module-body open">
                <div style="font-size:9px;color:#6e7681;margin-bottom:6px;">The order Auto Build follows. Each step raises the building(s) to that level, then moves on; a step already reached is skipped. Your target levels stay the ceiling. Steps with several buildings build whichever is lowest first.</div>
                <div class="gpb-row"><span class="gpb-label">Order for</span><select class="gpb-select" id="gpb-bo-key" style="width:170px;font-size:10px;"></select></div>
                <div id="gpb-bo-list" style="font-size:10px;margin-bottom:6px;max-height:240px;overflow-y:auto;"></div>
                <div style="display:flex;gap:4px;align-items:center;margin-bottom:4px;">
                    <select class="gpb-select" id="gpb-bo-b" style="flex:1;font-size:10px;"></select>
                    <span style="font-size:10px;color:#8b949e;">→</span>
                    <input class="gpb-input" id="gpb-bo-lvl" type="number" min="1" max="45" value="10" style="width:46px;">
                    <div class="gpb-btn success" id="gpb-bo-add" style="font-size:9px;">＋ Add step</div>
                </div>
                <div style="display:flex;gap:4px;justify-content:space-between;">
                    <span style="font-size:9px;color:#6e7681;align-self:center;" id="gpb-bo-src"></span>
                    <div class="gpb-btn" id="gpb-bo-reset" style="font-size:9px;">Reset to the built-in order</div>
                </div>
            </div>
        </div>` });

    let interval = null, townTargets = Storage.load('ab_targets', {});
    // Tear-down is OFF by default so the bot never demolishes buildings you upgraded yourself.
    const allowTearDown = Storage.load('ab_teardown', false);
    const BUILDINGS = ['main', 'storage', 'farm', 'academy', 'temple', 'barracks', 'docks', 'market', 'hide', 'lumber', 'stoner', 'ironer', 'wall'];
    let buildTemplates = Storage.load('ab_build_templates', {}), townTemplateName = Storage.load('ab_town_template_name', {});
    const DEFAULTS = { main: 25, storage: 35, farm: 45, academy: 36, temple: 30, barracks: 25, docks: 25, market: 20, hide: 10, lumber: 40, stoner: 40, ironer: 40, wall: 25 };
    // the built-in order (what Auto Build always did); each step: buildings, level
    const DEFAULT_ORDER = [
        { b: ['lumber'], lvl: 3 }, { b: ['stoner'], lvl: 3 }, { b: ['farm'], lvl: 4 }, { b: ['ironer'], lvl: 3 }, { b: ['storage'], lvl: 4 }, { b: ['main'], lvl: 5 },
        { b: ['barracks'], lvl: 5 }, { b: ['storage'], lvl: 8 }, { b: ['main'], lvl: 15 }, { b: ['farm'], lvl: 15 }, { b: ['storage', 'main'], lvl: 25 }, { b: ['hide'], lvl: 10 },
        { b: ['lumber', 'stoner', 'ironer'], lvl: 15 }, { b: ['academy', 'farm'], lvl: 36 }, { b: ['docks', 'barracks'], lvl: 10 }, { b: ['wall'], lvl: 25 },
        { b: ['docks', 'barracks', 'market'], lvl: 25 }, { b: ['lumber', 'stoner', 'ironer'], lvl: 40 }, { b: ['temple'], lvl: 30 }, { b: ['storage'], lvl: 35 }
    ];
    // your orders: '' = the order for towns without a template, otherwise one per template name
    let buildOrders = Storage.load('ab_orders', {});
    // goals from the planner: per town, steps that come before the build order until they are reached
    let townGoals = Storage.load('ab_goals', {});
    const orderKeyFor = (town_id) => { const t = townTemplateName[town_id]; return t && buildOrders[t] ? t : ''; };
    const orderFor = (town_id) => buildOrders[orderKeyFor(town_id)] || DEFAULT_ORDER;
    const MAX_LEVELS = { main: 25, storage: 35, farm: 45, academy: 36, temple: 30, barracks: 25, docks: 25, market: 25, hide: 10, lumber: 40, stoner: 40, ironer: 40, wall: 25 };

    const updateUI = () => {
        const on = !!interval;
        $('#gpb-build-dot').attr('class', 'gpb-status-dot ' + (on ? 'on' : ''));
        $('#gpb-build-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
        $('#gpb-build-active-count').text(Object.keys(townTargets).length);
        try {
            const town = uw.ITowns.getCurrentTown(); if (!town) return;
            $('#gpb-build-town').text(town.getName());
            const queueMax = uw.GameDataPremium.isAdvisorActivated('curator') ? 7 : 2;
            $('#gpb-build-queue').text(`${town.buildingOrders().length} / ${queueMax}`);
            const activeTpl = townTemplateName[town.id] || null, tplNames = Object.keys(buildTemplates);
            $('#gpb-template-list').html(!tplNames.length ? '<div style="font-size:9px;color:#555;font-style:italic;">No templates saved yet.</div>' :
                tplNames.map(name => `<div style="display:flex;align-items:center;gap:2px;">
                    <div class="gpb-btn gpb-tpl-apply ${activeTpl === name ? 'active' : ''}" data-tpl="${esc(name)}" style="font-size:9px;">${esc(name)}</div>
                    <div class="gpb-btn gpb-tpl-delete" data-tpl="${esc(name)}" style="font-size:9px;padding:2px 5px;color:#f85149;background:none;border:1px solid #30363d;">✕</div>
                </div>`).join(''));
            const buildings = town.getBuildings().attributes, targets = townTargets[town.id] || {};
            $('#gpb-build-targets').html(BUILDINGS.map(b => {
                const cur = buildings[b] || 0, tgt = targets[b] !== undefined ? targets[b] : cur;
                const color = tgt > cur ? '#ffd93d' : tgt < cur ? '#f85149' : '#3fb950';
                return `<div style="text-align:center;font-size:9px;background:#0d1117;border:1px solid #21262d;border-radius:4px;padding:3px 2px;">
                    <div style="color:#8b949e">${b.substring(0, 4)}</div>
                    <div style="color:${color};font-weight:700;">${cur}<span style="color:#555">→</span>${tgt}</div>
                </div>`;
            }).join(''));
        } catch (e) {}
    };

    $(document).on('click', '#gpb-template-save', function () {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        const name = $('#gpb-template-name').val().trim(); if (!name) return;
        const targets = townTargets[town.id];
        if (!targets || !Object.keys(targets).length) { Logger.log('Build', 'Set building targets first.', 'warn'); return; }
        buildTemplates[name] = Object.assign({}, targets); Storage.save('ab_build_templates', buildTemplates);
        Logger.log('Build', `Template "${name}" saved.`, 'success'); $('#gpb-template-name').val(''); updateUI(); paintOrder();
    });
    $(document).on('click', '.gpb-tpl-apply', function () {
        const name = $(this).attr('data-tpl'), town = uw.ITowns.getCurrentTown(); if (!town) return;
        const template = buildTemplates[name]; if (!template) return;
        const buildings = town.getBuildings().attributes; townTargets[town.id] = {};
        for (const b of BUILDINGS) { const cur = buildings[b] || 0; townTargets[town.id][b] = Math.max(cur, template[b] || cur); }
        townTemplateName[town.id] = name; Storage.save('ab_targets', townTargets); Storage.save('ab_town_template_name', townTemplateName);
        Logger.log('Build', `${town.getName()}: template "${name}" applied.`, 'success'); updateUI();
    });
    $(document).on('click', '.gpb-tpl-delete', function () {
        const name = $(this).attr('data-tpl'); delete buildTemplates[name]; Storage.save('ab_build_templates', buildTemplates);
        for (const tid of Object.keys(townTemplateName)) { if (townTemplateName[tid] === name) delete townTemplateName[tid]; }
        delete buildOrders[name]; Storage.save('ab_orders', buildOrders);
        Storage.save('ab_town_template_name', townTemplateName); Logger.log('Build', `Template "${name}" deleted.`, 'warn'); updateUI(); paintOrder();
    });

    // ─── build order editor ─────────────────────────────────────────────
    let boKey = '';
    const NAMES = { main: 'Senate', storage: 'Warehouse', farm: 'Farm', academy: 'Academy', temple: 'Temple', barracks: 'Barracks', docks: 'Harbor', market: 'Marketplace', hide: 'Cave', lumber: 'Timber camp', stoner: 'Quarry', ironer: 'Silver mine', wall: 'City wall' };
    const bName = (b) => { try { const g = uw.GameData.buildings[b]; if (g && g.name) return g.name; } catch (e) {} return NAMES[b] || b; };
    const editing = () => (buildOrders[boKey] || DEFAULT_ORDER).map(s => ({ b: [...s.b], lvl: s.lvl }));
    const saveOrder = (steps) => { buildOrders[boKey] = steps; Storage.save('ab_orders', buildOrders); paintOrder(); };
    const paintOrder = () => {
        const keys = [''].concat(Object.keys(buildTemplates));
        if (!keys.includes(boKey)) boKey = '';
        $('#gpb-bo-key').html(keys.map(k => `<option value="${esc(k)}" ${k === boKey ? 'selected' : ''}>${k ? 'Template: ' + esc(k) : 'Towns without a template'}</option>`).join(''));
        if (!$('#gpb-bo-b option').length) $('#gpb-bo-b').html(BUILDINGS.map(b => `<option value="${b}">${esc(bName(b))}</option>`).join(''));
        const steps = buildOrders[boKey] || DEFAULT_ORDER;
        $('#gpb-bo-src').text(buildOrders[boKey] ? 'Your order (' + steps.length + ' steps)' : 'The built-in order (' + steps.length + ' steps)');
        $('#gpb-bo-list').html(steps.map((s, i) => `<div style="display:flex;align-items:center;gap:4px;background:#0d1117;border:1px solid #21262d;border-radius:4px;padding:2px 5px;margin-bottom:2px;">
            <span style="color:#6e7681;width:18px;">${i + 1}.</span>
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${s.b.map(b => esc(bName(b))).join(' + ')} → <b>${s.lvl}</b></span>
            <span class="gpb-btn gpb-bo-act" data-act="up" data-i="${i}" style="font-size:9px;padding:1px 5px;" title="Move up">↑</span>
            <span class="gpb-btn gpb-bo-act" data-act="down" data-i="${i}" style="font-size:9px;padding:1px 5px;" title="Move down">↓</span>
            ${i > 0 ? `<span class="gpb-btn gpb-bo-act" data-act="join" data-i="${i}" style="font-size:9px;padding:1px 5px;" title="Join with the step above (build together)">⧉</span>` : ''}
            ${s.b.length > 1 ? `<span class="gpb-btn gpb-bo-act" data-act="split" data-i="${i}" style="font-size:9px;padding:1px 5px;" title="Split into one step per building">⫼</span>` : ''}
            <span class="gpb-btn gpb-bo-act" data-act="del" data-i="${i}" style="font-size:9px;padding:1px 5px;color:#f85149;" title="Delete">✕</span>
        </div>`).join(''));
    };
    $(document).on('change', '#gpb-bo-key', function () { boKey = $(this).val(); paintOrder(); });
    $(document).on('click', '.gpb-bo-act', function () {
        const i = +$(this).attr('data-i'), act = $(this).attr('data-act'), steps = editing();
        if (act === 'up' && i > 0) [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
        else if (act === 'down' && i < steps.length - 1) [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]];
        else if (act === 'del') steps.splice(i, 1);
        else if (act === 'join' && i > 0) { const a = steps[i - 1], b = steps[i]; a.b = [...new Set(a.b.concat(b.b))]; a.lvl = Math.max(a.lvl, b.lvl); steps.splice(i, 1); }
        else if (act === 'split') { const s = steps[i]; steps.splice(i, 1, ...s.b.map(b => ({ b: [b], lvl: s.lvl }))); }
        else return;
        saveOrder(steps);
    });
    $(document).on('click', '#gpb-bo-add', function () {
        const b = $('#gpb-bo-b').val(), lvl = Math.max(1, Math.min(MAX_LEVELS[b] || 45, parseInt($('#gpb-bo-lvl').val()) || 1));
        const steps = editing(); steps.push({ b: [b], lvl }); saveOrder(steps);
        Logger.log('Build', `Build order${boKey ? ' "' + boKey + '"' : ''}: added ${bName(b)} → ${lvl}`, 'info');
    });
    $(document).on('click', '#gpb-bo-reset', function () { delete buildOrders[boKey]; Storage.save('ab_orders', buildOrders); paintOrder(); Logger.log('Build', `Build order${boKey ? ' "' + boKey + '"' : ''} back to the built-in order`, 'info'); });

    const isFullQueue = (town_id) => {
        try {
            const bbd = uw.MM.getModels().BuildingBuildData[town_id];
            const flag = bbd && bbd.attributes && bbd.attributes.is_building_order_queue_full;
            if (typeof flag === 'boolean') return flag;   // the game's own answer
        } catch (e) {}
        return uw.ITowns.getTown(town_id).buildingOrders().length >= (uw.GameDataPremium.isAdvisorActivated('curator') ? 7 : 2);
    };
    const isDone = (town_id) => Object.entries(townTargets[town_id]).every(([b, lvl]) => (uw.ITowns.getTown(town_id).getBuildings().attributes[b] || 0) >= lvl);
    const postBuild = async (type, town_id) => {
        const town = uw.ITowns.getTown(town_id);
        const { resources_for, population_for } = uw.MM.getModels().BuildingBuildData[town_id].attributes.building_data[type];
        if (town.getAvailablePopulation() < population_for) return;
        const { wood, stone, iron } = town.resources();
        if (wood < resources_for.wood + 20 || stone < resources_for.stone + 20 || iron < resources_for.iron + 20) return;
        gpPost('BuildingOrder', 'buildUp', { building_id: type }, town_id); Logger.log('Build', `${town.getName()}: building ${type}`, 'info'); await sleep(rand(900, 1500));
    };
    const postTearDown = async (type, town_id) => {
        gpPost('BuildingOrder', 'tearDown', { building_id: type }, town_id); Logger.log('Build', `${uw.ITowns.getTown(town_id).getName()}: tearing down ${type}`, 'warn'); await sleep(rand(900, 1500));
    };
    const getNextBuild = async (town_id) => {
        const town = uw.ITowns.towns[town_id], buildings = { ...town.getBuildings().attributes };
        for (const order of town.buildingOrders().models) buildings[order.attributes.building_type] += order.attributes.tear_down ? -1 : 1;
        const target = townTargets[town_id];
        const check = async (build, level) => {
            if (Array.isArray(build)) { build = [...build].sort(() => Math.random() - 0.5); for (const b of build) { if (await check(b, level)) return true; } return false; }
            if (!target[build] || target[build] <= buildings[build]) return false;
            if (buildings[build] < level) { await postBuild(build, town_id); return true; } return false;
        };
        const tear = async (build) => {
            if (Array.isArray(build)) { for (const b of build) { if (await tear(b)) return true; } return false; }
            if (target[build] !== undefined && target[build] < buildings[build]) { await postTearDown(build, town_id); return true; } return false;
        };
        const goal = townGoals[town_id];
        if (goal && goal.steps.every(s => s.b.every(b => (buildings[b] || 0) >= s.lvl))) {
            Logger.log('Build', `${town.getName()}: goal reached (${goal.label})`, 'success'); delete townGoals[town_id]; Storage.save('ab_goals', townGoals);
        }
        for (const step of (townGoals[town_id] ? townGoals[town_id].steps : []).concat(orderFor(town_id))) {
            // several buildings in one step: the lowest first (ties in random order)
            const list = step.b.length > 1 ? [...step.b].sort((x, y) => (buildings[x] || 0) - (buildings[y] || 0) || Math.random() - 0.5) : step.b;
            for (const b of list) if (await check(b, step.lvl)) return;
        }
        // Fallback: build any building still below its user-set target (handles targets above staged thresholds)
        for (const b of BUILDINGS) {
            if (target[b] && buildings[b] < target[b]) { await postBuild(b, town_id); return; }
        }
        if (allowTearDown) {
            if (await tear(['lumber', 'stoner', 'ironer', 'docks', 'barracks', 'market', 'temple', 'academy', 'farm', 'hide', 'storage', 'wall'])) return;
            if (await tear('main')) return;
        }
    };
    const main = async () => {
        if (isCaptchaActive()) { Logger.log('Build', 'Captcha detected', 'warn'); return; }
        for (const town_id of Object.keys(townTargets)) {
            if (!uw.ITowns.towns[town_id]) { delete townTargets[town_id]; Storage.save('ab_targets', townTargets); continue; }
            if (isFullQueue(town_id)) continue;
            if (isDone(town_id)) { delete townTargets[town_id]; Storage.save('ab_targets', townTargets); Logger.log('Build', `${uw.ITowns.getTown(town_id).getName()}: done!`, 'success'); updateUI(); continue; }
            await getNextBuild(town_id);
        }
    };
    const openEditor = () => {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        const buildings = town.getBuildings().attributes, existing = townTargets[town.id] || {};
        $('#gpb-build-editor-grid').html(BUILDINGS.map(b => {
            const cur = buildings[b] || 0, tgt = existing[b] !== undefined ? existing[b] : Math.max(cur, DEFAULTS[b] || cur);
            return `<div style="background:#0d1117;border:1px solid #21262d;border-radius:4px;padding:4px 5px;display:flex;align-items:center;justify-content:space-between;gap:4px;">
                <span style="font-size:9px;color:#8b949e;min-width:38px;">${b}</span>
                <input class="gpb-input gpb-build-tgt" data-b="${b}" type="number" value="${tgt}" min="${cur}" max="${MAX_LEVELS[b] || 40}" style="width:44px;padding:2px 4px;font-size:10px;">
            </div>`;
        }).join(''));
        $('#gpb-build-editor').show(); $('#gpb-build-action-row').hide();
    };
    const saveEditor = () => {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        const buildings = town.getBuildings().attributes; townTargets[town.id] = {};
        $('.gpb-build-tgt').each(function () { const b = $(this).attr('data-b'), cur = buildings[b] || 0; townTargets[town.id][b] = Math.max(cur, parseInt($(this).val()) || cur); });
        Storage.save('ab_targets', townTargets); Logger.log('Build', `${town.getName()}: targets saved`, 'success');
        $('#gpb-build-editor').hide(); $('#gpb-build-action-row').show(); updateUI();
    };
    const toggle = () => {
        if (interval) { clearInterval(interval); interval = null; Logger.log('Build', 'Auto Build stopped', 'warn'); }
        else { interval = setInterval(main, rand(18000, 22000)); Logger.log('Build', 'Auto Build started', 'success'); }
        updateUI();
    };
    $('#gpb-build-toggle').on('click', toggle);
    $('#gpb-build-enable-town').on('click', openEditor);
    $('#gpb-build-editor-save').on('click', saveEditor);
    $('#gpb-build-editor-cancel').on('click', () => { $('#gpb-build-editor').hide(); $('#gpb-build-action-row').show(); });
    $('#gpb-build-disable-town').on('click', () => {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        delete townTargets[town.id]; delete townTemplateName[town.id];
        Storage.save('ab_targets', townTargets); Storage.save('ab_town_template_name', townTemplateName);
        Logger.log('Build', `${town.getName()}: disabled`, 'warn'); updateUI();
    });
    uw.$.Observer(uw.GameEvents.town.town_switch).subscribe(() => updateUI());
    updateUI(); paintOrder();
    // for the planner: read and replace a build order
    // for the balancer: the building Auto Build will build next in a town (same rules as getNextBuild, nothing is sent)
    window.GPB.nextBuild = (town_id) => {
        try {
            const target = townTargets[town_id]; if (!target) return null;
            const town = uw.ITowns.towns[town_id], buildings = { ...town.getBuildings().attributes };
            for (const order of town.buildingOrders().models) buildings[order.attributes.building_type] += order.attributes.tear_down ? -1 : 1;
            const wants = (b, lvl) => target[b] && target[b] > (buildings[b] || 0) && (buildings[b] || 0) < lvl;
            for (const step of (townGoals[town_id] ? townGoals[town_id].steps : []).concat(orderFor(town_id))) {
                const list = step.b.length > 1 ? [...step.b].sort((x, y) => (buildings[x] || 0) - (buildings[y] || 0)) : step.b;
                for (const b of list) if (wants(b, step.lvl)) return b;
            }
            for (const b of BUILDINGS) if (target[b] && (buildings[b] || 0) < target[b]) return b;
        } catch (e) {}
        return null;
    };
    window.GPB.buildGoals = {
        get: (tid) => townGoals[tid] || null,
        set: (tid, label, steps) => {
            const town = uw.ITowns.towns[tid]; if (!town) return;
            const lv = town.getBuildings().attributes;
            townTargets[tid] = townTargets[tid] || {};
            for (const st of steps) for (const b of st.b) townTargets[tid][b] = Math.max(townTargets[tid][b] || 0, lv[b] || 0, st.lvl);
            townGoals[tid] = { label, steps }; Storage.save('ab_goals', townGoals); Storage.save('ab_targets', townTargets); updateUI();
        },
        clear: (tid) => { delete townGoals[tid]; Storage.save('ab_goals', townGoals); updateUI(); }
    };
    window.GPB.buildOrder = { get: (key) => (buildOrders[key || ''] || DEFAULT_ORDER).map(s => ({ b: [...s.b], lvl: s.lvl })), set: (key, steps) => { buildOrders[key || ''] = steps; Storage.save('ab_orders', buildOrders); paintOrder(); } };
});
