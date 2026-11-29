// GrepoBot Pro - Module: Auto Research
window.GPB.register('research', function (ctx) {
    const { uw, $, Storage, Logger, sleep, rand, isCaptchaActive, gpPost, esc, addModule } = ctx;

    addModule({ tab: 'research', tabLabel: '🔬 Tech', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-research-dot"></div>Auto Research</div>
                <div class="gpb-toggle" id="gpb-research-toggle"></div>
            </div>
            <div class="gpb-module-body open">
                <div class="gpb-row"><span class="gpb-label">Town</span><span class="gpb-stat" id="gpb-research-town">--</span></div>
                <div style="font-size:10px;color:#8b949e;margin-bottom:4px;">Templates:</div>
                <div id="gpb-research-template-list" style="display:flex;flex-wrap:wrap;gap:3px;margin-bottom:5px;"></div>
                <div style="display:flex;gap:4px;margin-bottom:6px;">
                    <input id="gpb-research-template-name" placeholder="Template name…" style="flex:1;font-size:10px;background:#0d1117;border:1px solid #30363d;border-radius:4px;color:#e6edf3;padding:3px 6px;outline:none;">
                    <div class="gpb-btn" id="gpb-research-template-save" style="font-size:9px;white-space:nowrap;">💾 Save</div>
                </div>
                <hr class="gpb-divider">
                <div style="font-size:10px;color:#8b949e;margin-bottom:4px;">Research queue (top = first):</div>
                <div id="gpb-research-list" style="max-height:150px;overflow-y:auto;margin-bottom:6px;"></div>
                <hr class="gpb-divider">
                <div id="gpb-research-editor" style="display:none;margin-bottom:6px;">
                    <div style="font-size:10px;color:#ffd93d;margin-bottom:5px;font-weight:600;">Click researches in the order you want them:</div>
                    <div id="gpb-research-editor-grid" style="display:grid;grid-template-columns:repeat(2,1fr);gap:3px;max-height:200px;overflow-y:auto;margin-bottom:6px;"></div>
                    <div style="display:flex;gap:4px;">
                        <div class="gpb-btn success" id="gpb-research-editor-save" style="flex:1;text-align:center;font-size:10px;">Save & Enable</div>
                        <div class="gpb-btn" id="gpb-research-editor-cancel" style="font-size:10px;">Cancel</div>
                    </div>
                </div>
                <div class="gpb-row" id="gpb-research-action-row">
                    <div class="gpb-btn success" id="gpb-research-enable-town" style="font-size:10px;">Set Queue</div>
                    <div class="gpb-btn danger" id="gpb-research-disable-town" style="font-size:10px;">Disable</div>
                </div>
                <hr class="gpb-divider">
                <div id="gpb-research-status" style="font-size:10px;color:#8b949e;">Loading...</div>
            </div>
        </div>` });

    let interval = null;
    const AR = [
        {id:'slinger',name:'Slinger',ac:1},{id:'archer',name:'Archer',ac:1},{id:'town_guard',name:'Town Guard',ac:1},
        {id:'hoplite',name:'Hoplite',ac:4},{id:'meteorology',name:'Meteorology',ac:4},
        {id:'espionage',name:'Espionage',ac:7},{id:'booty',name:'Booty',ac:7},{id:'pottery',name:'Pottery',ac:7},
        {id:'rider',name:'Rider',ac:10},{id:'architecture',name:'Architecture',ac:10},{id:'instructor',name:'Instructor',ac:10},
        {id:'bireme',name:'Bireme',ac:13},{id:'building_crane',name:'Building Crane',ac:13},{id:'shipwright',name:'Shipwright',ac:13},{id:'colonize_ship',name:'Colonize Ship',ac:13},
        {id:'chariot',name:'Chariot',ac:16},{id:'attack_ship',name:'Attack Ship',ac:16},{id:'conscription',name:'Conscription',ac:16},
        {id:'demolition_ship',name:'Demolition Ship',ac:19},{id:'catapult',name:'Catapult',ac:19},{id:'cryptography',name:'Cryptography',ac:19},
        {id:'small_transporter',name:'Small Transport',ac:22},{id:'plow',name:'Plow',ac:22},{id:'berth',name:'Berth',ac:22},
        {id:'trireme',name:'Trireme',ac:25},{id:'phalanx',name:'Phalanx',ac:25},{id:'breach',name:'Breach',ac:25},{id:'mathematics',name:'Mathematics',ac:25},
        {id:'ram',name:'Ram',ac:28},{id:'cartography',name:'Cartography',ac:28},{id:'take_over',name:'Take Over',ac:28},
        {id:'stone_storm',name:'Stone Storm',ac:31},{id:'temple_looting',name:'Temple Looting',ac:31},{id:'divine_selection',name:'Divine Selection',ac:31},
        {id:'combat_experience',name:'Combat Experience',ac:34},{id:'strong_wine',name:'Strong Wine',ac:34},{id:'set_sail',name:'Set Sail',ac:34}
    ];
    let townQueues = Storage.load('ar_town_queues', {}), researchTemplates = Storage.load('ar_templates', {}), townTemplateName = Storage.load('ar_town_template_name', {});
    let editSel = [];
    const getQueue = (tid) => townQueues[tid] || [];

    const updateUI = () => {
        const on = !!interval;
        $('#gpb-research-dot').attr('class', 'gpb-status-dot ' + (on ? 'on' : ''));
        $('#gpb-research-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
        try {
            const town = uw.ITowns.getCurrentTown(); if (!town) return;
            $('#gpb-research-town').text(town.getName());
            const queue = getQueue(town.id), researches = town.getResearches().attributes;
            const done = Object.entries(researches).filter(([, v]) => v).length, next = queue.find(r => !researches[r]);
            $('#gpb-research-status').html(queue.length ? `<span style="color:#3fb950">Done: ${done}</span> &nbsp; <span style="color:#ffd93d">Next: ${esc(next || 'All done')}</span>` : `<span style="color:#555">No queue set</span>`);
            $('#gpb-research-list').html(!queue.length ? '<div style="font-size:9px;color:#555;font-style:italic;">No queue.</div>' :
                queue.map((r, i) => {
                    const meta = AR.find(x => x.id === r), isDone = researches[r], col = isDone ? '#3fb950' : (r === next ? '#ffd93d' : '#c9d1d9');
                    return `<div style="display:flex;align-items:center;padding:2px 4px;font-size:10px;background:${i % 2 ? '#0d1117' : '#161b22'};border-radius:3px;margin-bottom:1px;">
                        <span style="color:#555;width:14px;">${i + 1}.</span><span style="color:${col};flex:1;">${esc(meta ? meta.name : r)}</span>${isDone ? '<span style="color:#3fb950;font-size:9px;">✓</span>' : ''}
                    </div>`;
                }).join(''));
            const activeTpl = townTemplateName[town.id] || null, tplNames = Object.keys(researchTemplates);
            $('#gpb-research-template-list').html(!tplNames.length ? '<div style="font-size:9px;color:#555;font-style:italic;">No templates.</div>' :
                tplNames.map(name => `<div style="display:flex;align-items:center;gap:2px;">
                    <div class="gpb-btn gpb-rtpl-apply ${activeTpl === name ? 'active' : ''}" data-tpl="${esc(name)}" style="font-size:9px;">${esc(name)}</div>
                    <div class="gpb-btn gpb-rtpl-delete" data-tpl="${esc(name)}" style="font-size:9px;padding:2px 5px;color:#f85149;background:none;border:1px solid #30363d;">✕</div>
                </div>`).join(''));
        } catch (e) {}
    };

    $(document).on('click', '#gpb-research-template-save', function () {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        const name = $('#gpb-research-template-name').val().trim(); if (!name) return;
        const queue = getQueue(town.id); if (!queue.length) { Logger.log('Research', 'Set a queue first.', 'warn'); return; }
        researchTemplates[name] = [...queue]; Storage.save('ar_templates', researchTemplates);
        $('#gpb-research-template-name').val(''); Logger.log('Research', `Template "${name}" saved.`, 'success'); updateUI();
    });
    $(document).on('click', '.gpb-rtpl-apply', function () {
        const name = $(this).attr('data-tpl'), town = uw.ITowns.getCurrentTown();
        if (!town || !researchTemplates[name]) return;
        townQueues[town.id] = [...researchTemplates[name]]; townTemplateName[town.id] = name;
        Storage.save('ar_town_queues', townQueues); Storage.save('ar_town_template_name', townTemplateName);
        Logger.log('Research', `${town.getName()}: template "${name}" applied.`, 'success'); updateUI();
    });
    $(document).on('click', '.gpb-rtpl-delete', function () {
        const name = $(this).attr('data-tpl'); delete researchTemplates[name]; Storage.save('ar_templates', researchTemplates);
        for (const tid of Object.keys(townTemplateName)) { if (townTemplateName[tid] === name) delete townTemplateName[tid]; }
        Storage.save('ar_town_template_name', townTemplateName); Logger.log('Research', `Template "${name}" deleted.`, 'warn'); updateUI();
    });

    // The queue keeps the order in which you click the researches (numbers show the order)
    const paintEditor = () => {
        $('.gpb-res-item').each(function () {
            const idx = editSel.indexOf($(this).attr('data-id'));
            $(this).find('.gpb-res-chk').css('background', idx >= 0 ? '#196c2e' : 'none').text(idx >= 0 ? String(idx + 1) : '');
        });
    };
    const openEditor = () => {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        editSel = [...getQueue(town.id)];
        $('#gpb-research-editor-grid').html(AR.map(r => `<div style="background:#0d1117;border:1px solid #21262d;border-radius:4px;padding:3px 5px;display:flex;align-items:center;gap:4px;cursor:pointer;" class="gpb-res-item" data-id="${r.id}">
            <div style="width:14px;height:14px;border:1px solid #30363d;border-radius:2px;flex-shrink:0;font-size:8px;line-height:14px;text-align:center;color:#fff;" class="gpb-res-chk"></div>
            <span style="font-size:9px;color:#c9d1d9;">${esc(r.name)}</span><span style="font-size:8px;color:#555;margin-left:auto;">ac${r.ac}</span>
        </div>`).join(''));
        paintEditor();
        $('#gpb-research-editor').show(); $('#gpb-research-action-row').hide();
    };
    $(document).on('click', '.gpb-res-item', function () {
        const id = $(this).attr('data-id'), i = editSel.indexOf(id);
        if (i >= 0) editSel.splice(i, 1); else editSel.push(id);
        paintEditor();
    });
    const saveEditor = () => {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        if (!editSel.length) { Logger.log('Research', 'Select at least one.', 'warn'); return; }
        townQueues[town.id] = [...editSel]; delete townTemplateName[town.id];
        Storage.save('ar_town_queues', townQueues); Storage.save('ar_town_template_name', townTemplateName);
        Logger.log('Research', `${town.getName()}: queue saved`, 'success');
        $('#gpb-research-editor').hide(); $('#gpb-research-action-row').show(); updateUI();
    };

    // Number of research orders currently running in a town
    const researchOrderCount = (town_id) => {
        try {
            const c = uw.MM.getOnlyCollectionByName('ResearchOrder');
            if (c && c.models) return c.models.filter(r => r.attributes.town_id == town_id).length;
        } catch (e) {}
        const ar = uw.MM.getModels().ResearchOrder;
        return ar ? Object.values(ar).filter(r => r.attributes.town_id == town_id).length : 0;
    };
    // A tech the game refused is skipped for 10 minutes, so a missing resource or research point cannot cause repeated errors
    const failUntil = {};

    const main = async () => {
        if (isCaptchaActive()) return;
        for (const town_id in uw.ITowns.towns) {
            const queue = getQueue(town_id); if (!queue.length) continue;
            const town = uw.ITowns.getTown(town_id); if (!town) continue;
            const researches = town.getResearches().attributes, buildings = town.getBuildings().attributes;
            if (buildings.academy < 1) continue;
            if (researchOrderCount(town_id) > 0) continue;
            for (const tech of queue) {
                if (researches[tech]) continue;
                const key = town_id + ':' + tech;
                if (failUntil[key] && Date.now() < failUntil[key]) continue;
                const rd = uw.GameData.researches?.[tech]; if (!rd) continue;
                if (buildings.academy < (rd.building_dependencies?.academy || 1)) continue;
                const { wood, stone, iron } = town.resources(), cost = rd.resources || {};
                if ((cost.wood || 0) > wood || (cost.stone || 0) > stone || (cost.iron || 0) > iron) continue;
                const before = researchOrderCount(town_id);
                gpPost('ResearchOrder', 'research', { id: tech }, parseInt(town_id));
                await sleep(3500);
                if (researchOrderCount(town_id) > before) Logger.log('Research', `${town.getName()}: researching ${tech}`, 'success');
                else { failUntil[key] = Date.now() + 10 * 60 * 1000; Logger.log('Research', `${town.getName()}: the game did not accept ${tech} (maybe not enough research points). Trying again in 10 minutes.`, 'warn'); }
                await sleep(rand(800, 1400)); break;
            }
        }
        updateUI();
    };

    const toggle = () => {
        if (interval) { clearInterval(interval); interval = null; Logger.log('Research', 'Auto Research stopped', 'warn'); }
        else { interval = setInterval(main, rand(15000, 20000)); Logger.log('Research', 'Auto Research started', 'success'); }
        updateUI();
    };
    $('#gpb-research-toggle').on('click', toggle);
    $('#gpb-research-enable-town').on('click', openEditor);
    $('#gpb-research-editor-save').on('click', saveEditor);
    $('#gpb-research-editor-cancel').on('click', () => { $('#gpb-research-editor').hide(); $('#gpb-research-action-row').show(); });
    $('#gpb-research-disable-town').on('click', () => {
        const town = uw.ITowns.getCurrentTown(); if (!town) return;
        delete townQueues[town.id]; delete townTemplateName[town.id];
        Storage.save('ar_town_queues', townQueues); Storage.save('ar_town_template_name', townTemplateName);
        Logger.log('Research', `${town.getName()}: queue disabled`, 'warn'); updateUI();
    });
    uw.$.Observer(uw.GameEvents.town.town_switch).subscribe(updateUI);
    updateUI();
    // for the planner: read and replace a town's research queue
    window.GPB.researchQueue = {
        get: (tid) => [...getQueue(tid)],
        set: (tid, ids) => { if (ids && ids.length) townQueues[tid] = [...ids]; else delete townQueues[tid]; delete townTemplateName[tid]; Storage.save('ar_town_queues', townQueues); Storage.save('ar_town_template_name', townTemplateName); updateUI(); }
    };
});
