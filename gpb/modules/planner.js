// GrepoBot Pro - Module: Planner (Build goals + Research planner). Reads only; it hands plans to Auto Build and Auto Research.
// Data used: GameData.buildings (resources, *_factor, pop, pop_factor, build_time, build_time_factor, dependencies, max_level),
// GameData.researches (research_points, building_dependencies, research_dependencies, resources),
// Game.constants.academy (points_per_academy_level, points_per_library_level),
// BuildingBuildData (the game's real cost and time for each building's next level, used to scale the formulas to your town).
// Cost of level L = base × L^factor × your modifier (0.85 with Architecture). Population of level L = pop × (L^pop_factor − (L−1)^pop_factor).
window.GPB.register('planner', function (ctx) {
    const { uw, $, Logger, esc, addModule } = ctx;

    addModule({ tab: 'build', tabLabel: '🏛 Build', html: `
        <div class="gpb-module">
            <div class="gpb-module-header"><div class="gpb-module-name"><div class="gpb-status-dot on"></div>Build goals</div></div>
            <div class="gpb-module-body open">
                <div style="font-size:9px;color:#6e7681;margin-bottom:6px;">For the current town: pick a building and level. The plan adds what it requires first, totals the cost, and can be handed to Auto Build.</div>
                <div style="display:flex;gap:4px;align-items:center;margin-bottom:6px;">
                    <select class="gpb-select" id="gpb-goal-b" style="flex:1;font-size:10px;"></select>
                    <span style="font-size:10px;color:#8b949e;">→</span>
                    <input class="gpb-input" id="gpb-goal-lvl" type="number" min="1" max="45" value="30" style="width:46px;">
                    <div class="gpb-btn" id="gpb-goal-plan" style="font-size:9px;">Plan</div>
                </div>
                <div id="gpb-goal-out" style="font-size:10px;"></div>
                <div id="gpb-goal-active" style="font-size:9px;color:#6e7681;margin-top:4px;"></div>
            </div>
        </div>` });
    addModule({ tab: 'research', tabLabel: '🔬 Tech', html: `
        <div class="gpb-module">
            <div class="gpb-module-header"><div class="gpb-module-name"><div class="gpb-status-dot on"></div>Research planner</div></div>
            <div class="gpb-module-body open">
                <div id="gpb-rp-points" style="font-size:10px;margin-bottom:4px;"></div>
                <div id="gpb-rp-list" style="font-size:10px;max-height:260px;overflow-y:auto;margin-bottom:6px;"></div>
                <div id="gpb-rp-sel" style="font-size:10px;margin-bottom:4px;"></div>
                <div style="display:flex;gap:4px;">
                    <div class="gpb-btn success" id="gpb-rp-send" style="flex:1;text-align:center;font-size:10px;">Send to Auto Research (this town)</div>
                    <div class="gpb-btn" id="gpb-rp-clear" style="font-size:10px;">Clear</div>
                </div>
            </div>
        </div>` });

    // ─── shared helpers ──────────────────────────────────────────────────
    const GB = () => (uw.GameData && uw.GameData.buildings) || {};
    const GR = () => (uw.GameData && uw.GameData.researches) || {};
    const town = () => { try { return uw.ITowns.getCurrentTown(); } catch (e) { return null; } };
    const levels = (t) => { try { return Object.assign({}, t.getBuildings().attributes); } catch (e) { return {}; } };
    const fmtN = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 10000 ? Math.round(n / 1000) + 'k' : String(Math.round(n));
    const fmtT = (s) => { s = Math.round(s); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`; };
    const bName = (b) => (GB()[b] && GB()[b].name) || b;
    const hms = (t) => { const m = /^(\d+):(\d+):(\d+)$/.exec(String(t || '')); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null; };

    // ─── build goals ─────────────────────────────────────────────────────
    const raw = (b, L) => { const g = GB()[b]; return { wood: g.resources.wood * Math.pow(L, g.wood_factor), stone: g.resources.stone * Math.pow(L, g.stone_factor), iron: g.resources.iron * Math.pow(L, g.iron_factor), time: g.build_time * Math.pow(L, g.build_time_factor) }; };
    const popOf = (b, L) => { const g = GB()[b]; const f = g.pop_factor || 1; return g.pop * (Math.pow(L, f) - Math.pow(L - 1, f)); };
    // your town's modifiers, from the game's own price and time for the next level of each building
    const calib = (tid) => {
        const out = { res: [], time: [] };
        try {
            const d = uw.MM.getModels().BuildingBuildData[tid].attributes.building_data;
            for (const [b, x] of Object.entries(d)) {
                if (!GB()[b] || !x || !x.next_level || !x.resources_for) continue;
                const r = raw(b, x.next_level);
                if (r.wood > 0 && x.resources_for.wood) out.res.push(x.resources_for.wood / r.wood);
                const t = hms(x.building_time); if (t && r.time > 0) out.time.push(t / r.time);
            }
        } catch (e) {}
        const med = (a, dflt) => { if (!a.length) return dflt; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
        return { res: Math.round(med(out.res, 1) * 1000) / 1000, time: med(out.time, 1), known: out.res.length > 0 };   // game modifiers are round numbers (0.85)
    };
    // every building the goal needs, at the level it needs, requirements first
    const requirements = (b, lvl, have, need = {}, order = []) => {
        const g = GB()[b]; if (!g) return { need, order };
        for (const [d, dl] of Object.entries(g.dependencies || {})) if ((have[d] || 0) < dl && (need[d] || 0) < dl) requirements(d, dl, have, need, order);
        if ((have[b] || 0) < lvl && (need[b] || 0) < lvl) { need[b] = lvl; order.push(b); }
        return { need, order };
    };
    let lastPlan = null;
    const plan = () => {
        const t = town(); if (!t) return;
        const b = $('#gpb-goal-b').val(), g = GB()[b]; if (!g) return;
        const lvl = Math.max(1, Math.min(g.max_level || 45, parseInt($('#gpb-goal-lvl').val()) || 1)); $('#gpb-goal-lvl').val(lvl);
        const have = levels(t), { need, order } = requirements(b, lvl, have);
        if (!order.length) { $('#gpb-goal-out').html(`<div style="color:#3fb950;">${esc(t.getName())} already has ${esc(bName(b))} ${have[b] || 0}.</div>`); lastPlan = null; return; }
        const c = calib(t.id), tot = { wood: 0, stone: 0, iron: 0, pop: 0, time: 0 }, rows = [], storage = (() => { try { return parseInt(t.resources().storage) || 0; } catch (e) { return 0; } })();
        let tooBig = null;
        for (const x of order) {
            const from = have[x] || 0, to = need[x], sub = { wood: 0, stone: 0, iron: 0, pop: 0, time: 0 };
            for (let L = from + 1; L <= to; L++) {
                const r = raw(x, L), w = Math.round(r.wood * c.res), s = Math.round(r.stone * c.res), i = Math.round(r.iron * c.res);
                sub.wood += w; sub.stone += s; sub.iron += i; sub.pop += popOf(x, L); sub.time += r.time * c.time;
                const big = Math.max(w, s, i); if (storage && big > storage && (!tooBig || big > tooBig.amount)) tooBig = { b: x, L, amount: big };
            }
            for (const k in tot) tot[k] += sub[k];
            rows.push({ b: x, from, to, sub });
        }
        let freePop = null; try { freePop = t.getAvailablePopulation(); } catch (e) {}
        lastPlan = { tid: t.id, label: `${bName(b)} ${lvl}`, steps: rows.map(r => ({ b: [r.b], lvl: r.to })) };
        $('#gpb-goal-out').html(`
            ${rows.map((r, i) => `<div style="display:flex;justify-content:space-between;background:#0d1117;border:1px solid #21262d;border-radius:4px;padding:2px 5px;margin-bottom:2px;">
                <span>${i + 1}. ${esc(bName(r.b))} ${r.from} → <b>${r.to}</b>${r.b !== b ? ' <span style="color:#6e7681;">(required)</span>' : ''}</span>
                <span style="color:#8b949e;">🪵${fmtN(r.sub.wood)} 🪨${fmtN(r.sub.stone)} 🪙${fmtN(r.sub.iron)} · ${fmtT(r.sub.time)}</span></div>`).join('')}
            <div style="margin:4px 0;color:#c9d1d9;">Total: 🪵${fmtN(tot.wood)} 🪨${fmtN(tot.stone)} 🪙${fmtN(tot.iron)} · 👥${Math.ceil(tot.pop)} · about ${fmtT(tot.time)} of building</div>
            ${freePop !== null && tot.pop > freePop ? `<div style="color:#ffd93d;">Needs ${Math.ceil(tot.pop)} population, ${esc(t.getName())} has ${freePop} free: add Farm levels to the plan.</div>` : ''}
            ${tooBig ? `<div style="color:#ffd93d;">${esc(bName(tooBig.b))} ${tooBig.L} costs ${fmtN(tooBig.amount)} of one resource, more than your warehouse holds (${fmtN(storage)}): raise the Warehouse first.</div>` : ''}
            ${c.known ? '' : '<div style="color:#6e7681;">Costs not yet matched to your town (open the Senate once); figures are without research discounts.</div>'}
            <div class="gpb-btn success" id="gpb-goal-apply" style="width:100%;text-align:center;margin-top:4px;">Hand to Auto Build for ${esc(t.getName())}</div>`);
    };
    const paintActive = () => {
        const t = town(), G = window.GPB.buildGoals; if (!t || !G) return;
        const g = G.get(t.id);
        $('#gpb-goal-active').html(g ? `Active goal for ${esc(t.getName())}: <b style="color:#ffd93d;">${esc(g.label)}</b> (${g.steps.length} steps, built before the build order) <span class="gpb-btn" id="gpb-goal-clear" style="font-size:9px;padding:1px 6px;">Clear</span>` : '');
    };
    $(document).on('click', '#gpb-goal-plan', plan);
    $(document).on('click', '#gpb-goal-apply', () => {
        if (!lastPlan || !window.GPB.buildGoals) return;
        window.GPB.buildGoals.set(lastPlan.tid, lastPlan.label, lastPlan.steps);
        Logger.log('Plan', `${uw.ITowns.towns[lastPlan.tid].getName()}: goal "${lastPlan.label}" handed to Auto Build (${lastPlan.steps.length} steps). Switch Auto Build on if it is off.`, 'success');
        paintActive();
    });
    $(document).on('click', '#gpb-goal-clear', () => { const t = town(); if (t && window.GPB.buildGoals) { window.GPB.buildGoals.clear(t.id); paintActive(); Logger.log('Plan', `${t.getName()}: goal cleared`, 'info'); } });

    // ─── research planner ────────────────────────────────────────────────
    let picked = [];   // research ids in the order you clicked them
    const K = () => { try { const c = uw.Game.constants; const k = (c.academy && c.academy.points_per_academy_level) ? c.academy : c.research; return k && k.points_per_academy_level ? k : null; } catch (e) { return null; } };   // the rules live under constants.academy
    const researched = (t) => { try { return t.getResearches().attributes || {}; } catch (e) { return {}; } };
    const queuedIds = (tid) => {
        const out = new Set();
        try { const c = uw.MM.getOnlyCollectionByName('ResearchOrder'); if (c && c.models) for (const o of c.models) if (String(o.attributes.town_id) === String(tid)) out.add(o.attributes.research_type || o.attributes.research_id || o.attributes.type); } catch (e) {}
        return out;
    };
    const paintResearch = () => {
        const t = town(); if (!t) return;
        if ($('#gpb-rp-list input:focus').length) return;
        const R = GR(), k = K() || { points_per_academy_level: 4, points_per_library_level: 12 }, lv = levels(t), done = researched(t), q = queuedIds(t.id);
        const total = (lv.academy || 0) * k.points_per_academy_level + (lv.library || 0) * k.points_per_library_level;
        let used = 0; for (const [id, r] of Object.entries(R)) if (done[id] || q.has(id)) used += r.research_points || 0;
        const free = total - used;
        $('#gpb-rp-points').html(`${esc(t.getName())}: academy ${lv.academy || 0}${lv.library ? ', library ' + lv.library : ''} → <b>${total}</b> research points · used ${used} · <b style="color:${free > 0 ? '#3fb950' : '#8b949e'};">${free} free</b>`);
        const rows = Object.entries(R).sort((a, b) => ((a[1].building_dependencies || {}).academy || 0) - ((b[1].building_dependencies || {}).academy || 0) || a[0].localeCompare(b[0]));
        $('#gpb-rp-list').html(rows.map(([id, r]) => {
            const ac = (r.building_dependencies || {}).academy || 0, deps = (r.research_dependencies || []).filter(d => !done[d]);
            const state = done[id] ? ['done', '#3fb950'] : q.has(id) ? ['in queue', '#58a6ff'] : (lv.academy || 0) < ac ? [`academy ${ac}`, '#6e7681'] : deps.length ? ['needs ' + deps.map(d => (R[d] && R[d].name) || d).join(', '), '#ffd93d'] : ['available', '#c9d1d9'];
            const n = picked.indexOf(id);
            return `<label style="display:flex;align-items:center;gap:5px;padding:1px 0;${done[id] ? 'opacity:0.55;' : ''}cursor:${done[id] ? 'default' : 'pointer'};" title="${esc(r.description || '')}">
                <input type="checkbox" class="gpb-rp-pick" data-id="${esc(id)}" ${done[id] || q.has(id) ? 'disabled' : ''} ${n >= 0 ? 'checked' : ''}>
                <span style="width:16px;color:#ffd93d;">${n >= 0 ? n + 1 : ''}</span>
                <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(r.name || id)}</span>
                <span style="color:#6e7681;width:34px;text-align:right;">${r.research_points || 0} pt</span>
                <span style="color:${state[1]};width:92px;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(state[0])}</span></label>`;
        }).join('') || '<div style="font-style:italic;color:#555;">Research data not loaded yet</div>');
        const pts = picked.reduce((s, id) => s + ((R[id] && R[id].research_points) || 0), 0);
        const cost = picked.reduce((s, id) => { const x = (R[id] && R[id].resources) || {}; s.wood += x.wood || 0; s.stone += x.stone || 0; s.iron += x.iron || 0; return s; }, { wood: 0, stone: 0, iron: 0 });
        const needAc = Math.max(0, ...picked.map(id => ((R[id] && R[id].building_dependencies) || {}).academy || 0));
        $('#gpb-rp-sel').html(picked.length ? `Selected ${picked.length}: <b>${pts}</b> points of ${free} free ${pts <= free ? '<span style="color:#3fb950;">✓ fits</span>' : `<span style="color:#ff6b6b;">✗ ${pts - free} too many</span>`} · 🪵${fmtN(cost.wood)} 🪨${fmtN(cost.stone)} 🪙${fmtN(cost.iron)}${needAc > (lv.academy || 0) ? ` · <span style="color:#ffd93d;">needs academy ${needAc}</span>` : ''}` : '<span style="color:#6e7681;">Tick researches in the order you want them.</span>');
    };
    $(document).on('change', '.gpb-rp-pick', function () {
        const id = $(this).attr('data-id');
        if (this.checked) { if (!picked.includes(id)) picked.push(id); } else picked = picked.filter(x => x !== id);
        paintResearch();
    });
    $(document).on('click', '#gpb-rp-clear', () => { picked = []; paintResearch(); });
    $(document).on('click', '#gpb-rp-send', () => {
        const t = town(); if (!t || !picked.length) return;
        if (!window.GPB.researchQueue) { Logger.log('Plan', 'Auto Research is not loaded', 'error'); return; }
        // prerequisites first, then your order
        const R = GR(), out = [], seen = new Set(), done = researched(t);
        const add = (id) => { if (seen.has(id) || done[id]) return; seen.add(id); for (const d of (R[id] && R[id].research_dependencies) || []) add(d); out.push(id); };
        for (const id of picked) add(id);
        window.GPB.researchQueue.set(t.id, out);
        Logger.log('Plan', `${t.getName()}: ${out.length} researches handed to Auto Research (${out.map(id => (R[id] && R[id].name) || id).join(', ')}). Switch Auto Research on if it is off.`, 'success');
        picked = []; paintResearch();
    });

    // ─── setup ───────────────────────────────────────────────────────────
    const fillBuildings = () => {
        const list = Object.keys(GB()).filter(b => GB()[b] && GB()[b].max_level && !GB()[b].special);
        if (!list.length || $('#gpb-goal-b option').length) return;
        $('#gpb-goal-b').html(list.sort((a, b) => bName(a).localeCompare(bName(b))).map(b => `<option value="${esc(b)}" ${b === 'academy' ? 'selected' : ''}>${esc(bName(b))}</option>`).join(''));
    };
    const refresh = () => { fillBuildings(); paintActive(); paintResearch(); };
    uw.$.Observer(uw.GameEvents.town.town_switch).subscribe(() => { picked = []; $('#gpb-goal-out').html(''); lastPlan = null; refresh(); });
    setTimeout(refresh, 2500);
    setInterval(() => { paintActive(); if ($('.gpb-section[data-section="research"]').hasClass('active')) paintResearch(); }, 10000);
});
