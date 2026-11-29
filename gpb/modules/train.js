// GrepoBot Pro - Module: Auto Train
window.GPB.register('train', function (ctx) {
    const { uw, $, Storage, Logger, sleep, rand, isCaptchaActive, esc, addModule } = ctx;

    addModule({ tab: 'train', tabLabel: '⚔ Train', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-train-dot"></div>Auto Train</div>
                <div class="gpb-toggle" id="gpb-train-toggle"></div>
            </div>
            <div class="gpb-module-body open">
                <div class="gpb-row"><span class="gpb-label">Current town</span><span class="gpb-stat" id="gpb-train-town">--</span></div>
                <div class="gpb-row"><span class="gpb-label">Active towns</span><span class="gpb-stat" id="gpb-train-active-count">0</span></div>
                <hr class="gpb-divider">
                <div style="font-size:10px;color:#8b949e;margin-bottom:4px;">Templates:</div>
                <div id="gpb-train-template-list" style="display:flex;flex-wrap:wrap;gap:3px;margin-bottom:5px;"></div>
                <div style="display:flex;gap:4px;margin-bottom:6px;">
                    <input id="gpb-train-template-name" placeholder="Template name…" style="flex:1;font-size:10px;background:#0d1117;border:1px solid #30363d;border-radius:4px;color:#e6edf3;padding:3px 6px;outline:none;">
                    <div class="gpb-btn" id="gpb-train-template-save" style="font-size:9px;white-space:nowrap;">💾 Save</div>
                </div>
                <hr class="gpb-divider">
                <div id="gpb-train-editor" style="display:none;margin-bottom:6px;">
                    <div style="font-size:10px;color:#ffd93d;margin-bottom:5px;font-weight:600;">Set target counts (0 = skip):</div>
                    <div style="font-size:10px;color:#8b949e;margin-bottom:4px;">🗡 Land Units (Barracks)</div>
                    <div id="gpb-train-editor-land" style="display:grid;grid-template-columns:repeat(2,1fr);gap:3px;margin-bottom:6px;"></div>
                    <div style="font-size:10px;color:#8b949e;margin-bottom:4px;">⚓ Naval Units (Docks)</div>
                    <div id="gpb-train-editor-naval" style="display:grid;grid-template-columns:repeat(2,1fr);gap:3px;margin-bottom:6px;"></div>
                    <div style="display:flex;gap:4px;">
                        <div class="gpb-btn success" id="gpb-train-editor-save" style="flex:1;text-align:center;font-size:10px;">Save & Enable</div>
                        <div class="gpb-btn" id="gpb-train-editor-cancel" style="font-size:10px;">Cancel</div>
                    </div>
                </div>
                <div class="gpb-row" id="gpb-train-action-row">
                    <div class="gpb-btn success" id="gpb-train-enable-town" style="font-size:10px;">Set targets & Enable</div>
                    <div class="gpb-btn danger" id="gpb-train-disable-town" style="font-size:10px;">Disable town</div>
                </div>
                <hr class="gpb-divider">
                <div id="gpb-train-status" style="font-size:10px;color:#8b949e;">Idle</div>
            </div>
        </div>` });

    let interval = null;
    let city_troops = Storage.load('atr_city_troops', {}), trainTemplates = Storage.load('atr_templates', {}), townTemplateName = Storage.load('atr_town_template_name', {});

    const GROUND_ORDER = ['catapult', 'sword', 'archer', 'hoplite', 'slinger', 'rider', 'chariot'];
    const NAVAL_ORDER = ['small_transporter', 'bireme', 'trireme', 'attack_ship', 'big_transporter', 'demolition_ship', 'colonize_ship'];
    const UNIT_NAMES = {
        catapult: 'Catapult', sword: 'Swordsman', archer: 'Archer', hoplite: 'Hoplite',
        slinger: 'Slinger', rider: 'Horseman', chariot: 'Chariot',
        small_transporter: 'Fast Transport', bireme: 'Bireme', trireme: 'Trireme',
        attack_ship: 'Light Ship', big_transporter: 'Transport Boat',
        demolition_ship: 'Fire Ship', colonize_ship: 'Colony Ship'
    };

    const getTroopCount = (troop, town_id) => {
        const town = uw.ITowns.getTown(town_id);
        if (!city_troops[town_id] || !city_troops[town_id][troop]) return 0;
        let count = city_troops[town_id][troop];
        for (let order of town.getUnitOrdersCollection().models) { if (order.attributes.unit_type === troop) count -= order.attributes.count; }
        let townUnits = town.units(); if (townUnits.hasOwnProperty(troop)) count -= townUnits[troop];
        let outerUnits = town.unitsOuter(); if (outerUnits.hasOwnProperty(troop)) count -= outerUnits[troop];
        if (count <= 0) return 0;
        let resources = town.resources(), unitData = uw.GameData.units[troop]; if (!unitData) return 0;
        let { wood, stone, iron } = unitData.resources || {};
        let discount = 1;
        try { discount = uw.GeneralModifications.getUnitBuildResourcesModification(town_id, unitData); } catch (e) {}
        let w = wood ? resources.wood / Math.round(wood * discount) : count;
        let s = stone ? resources.stone / Math.round(stone * discount) : count;
        let i = iron ? resources.iron / Math.round(iron * discount) : count;
        let byRes = parseInt(Math.min(w, s, i));
        let byPop = unitData.population ? parseInt(resources.population / unitData.population) : count;
        return Math.min(count, byRes, byPop);
    };
    const getUnitOrdersCount = (type, town_id) => uw.ITowns.getTown(town_id).getUnitOrdersCollection().where({ kind: type }).length;
    const getNextInList = (unitType, town_id) => {
        const troops = city_troops[town_id]; if (!troops) return null;
        const order = unitType === 'naval' ? NAVAL_ORDER : GROUND_ORDER;
        for (const unit of order) { if (troops[unit] && getTroopCount(unit, town_id) > 0) return unit; }
        return null;
    };

    const updateUI = () => {
        const on = !!interval;
        $('#gpb-train-dot').attr('class', 'gpb-status-dot ' + (on ? 'on' : ''));
        $('#gpb-train-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
        $('#gpb-train-active-count').text(Object.keys(city_troops).length);
        try {
            const town = uw.ITowns.getCurrentTown(); if (!town) return;
            $('#gpb-train-town').text(town.getName());
            const activeTpl = townTemplateName[town.id] || null, tplNames = Object.keys(trainTemplates);
            $('#gpb-train-template-list').html(!tplNames.length ? '<div style="font-size:9px;color:#555;font-style:italic;">No templates yet.</div>' :
                tplNames.map(name => `<div style="display:flex;align-items:center;gap:2px;">
                    <div class="gpb-btn gpb-ttpl-apply ${activeTpl === name ? 'active' : ''}" data-tpl="${esc(name)}" style="font-size:9px;">${esc(name)}</div>
                    <div class="gpb-btn gpb-ttpl-delete" data-tpl="${esc(name)}" style="font-size:9px;padding:2px 5px;color:#f85149;background:none;border:1px solid #30363d;">✕</div>
                </div>`).join(''));
            const troops = city_troops[town.id] || {}, currentUnits = town.units ? town.units() : {};
            if (Object.keys(troops).length) {
                const lines = [...GROUND_ORDER, ...NAVAL_ORDER].filter(u => troops[u] > 0).map(u => {
                    const cur = (currentUnits[u] || 0), tgt = troops[u] || 0, col = cur >= tgt ? '#3fb950' : '#ffd93d';
                    return `<span style="color:${col}">${UNIT_NAMES[u] || u}: ${cur}/${tgt}</span>`;
                });
                $('#gpb-train-status').html(lines.length ? lines.join('  ') : 'Idle');
            } else { $('#gpb-train-status').text('No targets for this town'); }
        } catch (e) {}
    };

    $(document).on('click', '#gpb-train-template-save', function () {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        const name = $('#gpb-train-template-name').val().trim(); if (!name) return;
        const troops = city_troops[town.id]; if (!troops || !Object.keys(troops).length) { Logger.log('Train', 'Set targets first.', 'warn'); return; }
        trainTemplates[name] = Object.assign({}, troops); Storage.save('atr_templates', trainTemplates);
        Logger.log('Train', `Template "${name}" saved.`, 'success'); $('#gpb-train-template-name').val(''); updateUI();
    });
    $(document).on('click', '.gpb-ttpl-apply', function () {
        const name = $(this).attr('data-tpl'), town = uw.ITowns.getCurrentTown(); if (!town || !trainTemplates[name]) return;
        city_troops[town.id] = Object.assign({}, trainTemplates[name]); townTemplateName[town.id] = name;
        Storage.save('atr_city_troops', city_troops); Storage.save('atr_town_template_name', townTemplateName);
        Logger.log('Train', `${town.getName()}: template "${name}" applied.`, 'success'); updateUI();
    });
    $(document).on('click', '.gpb-ttpl-delete', function () {
        const name = $(this).attr('data-tpl'); delete trainTemplates[name]; Storage.save('atr_templates', trainTemplates);
        for (const tid of Object.keys(townTemplateName)) { if (townTemplateName[tid] === name) delete townTemplateName[tid]; }
        Storage.save('atr_town_template_name', townTemplateName); Logger.log('Train', `Template "${name}" deleted.`, 'warn'); updateUI();
    });

    const openEditor = () => {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        const existing = city_troops[town.id] || {};
        const makeGrid = (units, $el) => $el.html(units.map(u => `
            <div style="background:#0d1117;border:1px solid #21262d;border-radius:4px;padding:4px 5px;display:flex;align-items:center;justify-content:space-between;gap:4px;">
                <span style="font-size:9px;color:#8b949e;min-width:60px;">${UNIT_NAMES[u] || u}</span>
                <input class="gpb-input gpb-train-tgt" data-uid="${u}" type="number" value="${existing[u] || 0}" min="0" style="width:52px;padding:2px 4px;font-size:10px;">
            </div>`).join(''));
        makeGrid(GROUND_ORDER, $('#gpb-train-editor-land')); makeGrid(NAVAL_ORDER, $('#gpb-train-editor-naval'));
        $('#gpb-train-editor').show(); $('#gpb-train-action-row').hide();
    };
    $(document).on('click', '#gpb-train-editor-save', function () {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        const troops = {}; $('.gpb-train-tgt').each(function () { const val = parseInt($(this).val()) || 0; if (val > 0) troops[$(this).attr('data-uid')] = val; });
        city_troops[town.id] = troops; delete townTemplateName[town.id];
        Storage.save('atr_city_troops', city_troops); Storage.save('atr_town_template_name', townTemplateName);
        Logger.log('Train', `${town.getName()}: targets saved`, 'success');
        $('#gpb-train-editor').hide(); $('#gpb-train-action-row').show(); updateUI();
    });
    $(document).on('click', '#gpb-train-editor-cancel', () => { $('#gpb-train-editor').hide(); $('#gpb-train-action-row').show(); });
    $(document).on('click', '#gpb-train-enable-town', openEditor);
    $(document).on('click', '#gpb-train-disable-town', function () {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        delete city_troops[town.id]; delete townTemplateName[town.id];
        Storage.save('atr_city_troops', city_troops); Storage.save('atr_town_template_name', townTemplateName);
        Logger.log('Train', `${town.getName()}: disabled`, 'warn'); updateUI();
    });

    // Recruiting is the game's own barracks/docks "build" action. After sending we wait a moment and check
    // that a new order really appeared; if not, Auto Train stops instead of repeating a request that fails.
    const countOrders = (town_id) => uw.ITowns.getTown(town_id).getUnitOrdersCollection().models.length;
    const postRecruit = async (unit, count, town_id, kind) => {
        const before = countOrders(town_id);
        uw.gpAjax.ajaxPost(kind === 'naval' ? 'building_docks' : 'building_barracks', 'build', { unit_id: unit, amount: count, town_id });
        await sleep(3500);
        return countOrders(town_id) > before;
    };
    const stopWithError = (msg) => {
        if (interval) { clearInterval(interval); interval = null; }
        Logger.log('Train', msg, 'error'); updateUI();
    };

    const mainInner = async () => {
        if (isCaptchaActive()) { Logger.log('Train', 'Captcha detected', 'warn'); return; }
        for (const town_id of Object.keys(city_troops)) {
            const town = uw.ITowns.towns[town_id];
            if (!town) { delete city_troops[town_id]; Storage.save('atr_city_troops', city_troops); continue; }
            const buildings = town.getBuildings ? town.getBuildings().attributes : {};
            if ((buildings.barracks || 0) >= 1 && getUnitOrdersCount('ground', town_id) === 0) {
                const unit = getNextInList('ground', town_id);
                if (unit) { const count = getTroopCount(unit, town_id); if (count > 0) {
                    if (!(await postRecruit(unit, count, town_id, 'ground'))) { stopWithError(`${town.getName()}: the game did not accept the ${unit} order, Auto Train was stopped.`); return; }
                    Logger.log('Train', `${town.getName()}: +${count}x ${unit}`, 'success'); await sleep(rand(800, 1500)); } }
            }
            if ((buildings.docks || 0) >= 1 && getUnitOrdersCount('naval', town_id) === 0) {
                const unit = getNextInList('naval', town_id);
                if (unit) { const count = getTroopCount(unit, town_id); if (count > 0) {
                    if (!(await postRecruit(unit, count, town_id, 'naval'))) { stopWithError(`${town.getName()}: the game did not accept the ${unit} order, Auto Train was stopped.`); return; }
                    Logger.log('Train', `${town.getName()}: +${count}x ${unit}`, 'success'); await sleep(rand(800, 1500)); } }
            }
        }
        updateUI();
    };
    // Wrapper: no overlapping runs, and an error can never go unnoticed
    let busy = false;
    const main = async () => {
        if (busy) return;
        busy = true;
        try { await mainInner(); } catch (e) { Logger.log('Train', 'Error: ' + e.message, 'error'); }
        busy = false;
    };

    const toggle = () => {
        if (interval) { clearInterval(interval); interval = null; Logger.log('Train', 'Auto Train stopped', 'warn'); }
        else { interval = setInterval(main, rand(22000, 28000)); Logger.log('Train', 'Auto Train started', 'success'); main(); }
        updateUI();
    };
    $('#gpb-train-toggle').on('click', toggle);
    uw.$.Observer(uw.GameEvents.town.town_switch).subscribe(() => updateUI());
    updateUI();
});
