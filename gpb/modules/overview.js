// GrepoBot Pro - Module: Overview (read only: sends nothing to the game)
// All towns in one table: resources and warehouse fill, production per hour, time until the warehouse is full,
// and which build, unit and research queues are empty.
// Data used: ITowns resources(), Town model getProductionPerHour(type), buildingOrders(), getUnitOrdersCollection(),
// ResearchOrder collection, BuildingBuildData (is_building_order_queue_full).
window.GPB.register('overview', function (ctx) {
    const { uw, $, Storage, esc, addModule } = ctx;

    addModule({ tab: 'overview', tabLabel: '📊 Overview', html: `
        <div class="gpb-module">
            <div class="gpb-module-header"><div class="gpb-module-name"><div class="gpb-status-dot on"></div>All towns</div></div>
            <div class="gpb-module-body open">
                <div id="gpb-ov-sum" style="font-size:10px;color:#8b949e;margin-bottom:4px;"></div>
                <div style="display:flex;justify-content:flex-end;align-items:center;gap:6px;margin-bottom:4px;">
                    <span style="font-size:9px;color:#6e7681;">Sort</span>
                    <span class="gpb-btn-group" style="white-space:nowrap;"><span class="gpb-btn gpb-ov-sort" data-sort="full">Full first</span><span class="gpb-btn gpb-ov-sort" data-sort="idle">Idle first</span><span class="gpb-btn gpb-ov-sort" data-sort="name">Name</span></span>
                </div>
                <div id="gpb-ov-table" style="font-size:10px;"></div>
                <div style="font-size:9px;color:#6e7681;margin-top:4px;">Queues: 🏛 build · ⚔ units · 🔬 research, red when empty. Click a town to open it.</div>
            </div>
        </div>` });

    let sort = Storage.load('ov_sort', 'full');
    const RES = ['wood', 'stone', 'iron'], ICON = { wood: '🪵', stone: '🪨', iron: '🪙' };

    const model = (id) => { try { return (uw.MM.getModels().Town || {})[id]; } catch (e) { return null; } };
    const perHour = (id, r) => {
        const m = model(id);
        try { if (m && m.getProductionPerHour) return m.getProductionPerHour(r) || 0; } catch (e) {}
        try { const t = uw.ITowns.towns[id]; if (t.getProduction) { const p = t.getProduction(); return Math.round(typeof p === 'object' ? p[r] : 0) || 0; } } catch (e) {}
        return 0;
    };
    const researchCount = (id) => {
        try { const c = uw.MM.getOnlyCollectionByName('ResearchOrder'); if (c && c.models) return c.models.filter(o => String(o.attributes.town_id) === String(id)).length; } catch (e) {}
        try { return Object.values(uw.MM.getModels().ResearchOrder || {}).filter(o => String(o.attributes.town_id) === String(id)).length; } catch (e) { return 0; }
    };
    const hasAcademy = (id) => { try { const b = uw.ITowns.towns[id].getBuildings(); const lvl = b.getBuildingLevel ? b.getBuildingLevel('academy') : (b.attributes || {}).academy; return (lvl || 0) > 0; } catch (e) { return true; } };

    const row = (id) => {
        const t = uw.ITowns.towns[id]; if (!t) return null;
        let r = {}; try { r = t.resources() || {}; } catch (e) {}
        const st = parseInt(r.storage) || 0;
        const res = {}; let hoursToFull = Infinity, fullest = 0;
        for (const k of RES) {
            const have = Math.floor(r[k] || 0), ph = perHour(id, k), fill = st ? have / st : 0;
            res[k] = { have, ph, fill };
            fullest = Math.max(fullest, fill);
            if (st && ph > 0) hoursToFull = Math.min(hoursToFull, Math.max(0, (st - have) / ph));
        }
        let build = 0, units = 0; try { build = t.buildingOrders().length; } catch (e) {} try { units = t.getUnitOrdersCollection().models.length; } catch (e) {}
        const research = researchCount(id), academy = hasAcademy(id);
        const idle = (build ? 0 : 1) + (units ? 0 : 1) + (academy && !research ? 1 : 0);
        return { id, name: t.getName(), res, st, hoursToFull, fullest, build, units, research, academy, idle, pop: r.population };
    };

    const fmtN = (n) => n >= 100000 ? Math.round(n / 1000) + 'k' : n >= 10000 ? (n / 1000).toFixed(1) + 'k' : String(n);
    const fmtH = (h) => h === Infinity ? '—' : h <= 0 ? 'full' : h < 1 ? Math.round(h * 60) + 'm' : h < 48 ? `${Math.floor(h)}h ${Math.round(h % 1 * 60)}m` : Math.round(h / 24) + 'd';
    const fillColor = (f) => f >= 0.95 ? '#ff6b6b' : f >= 0.8 ? '#ffd93d' : '#c9d1d9';
    const q = (n, icon, applies = true) => !applies ? `<span style="color:#444;" title="no academy">${icon}·</span>` : `<span style="color:${n ? '#3fb950' : '#ff6b6b'};" title="${n ? n + ' in queue' : 'empty'}">${icon}${n}</span>`;

    const paint = () => {
        if (!$('.gpb-section[data-section="overview"]').hasClass('active') && paint.done) return;   // only redraw while visible
        paint.done = true;
        const rows = Object.keys(uw.ITowns.towns || {}).map(row).filter(Boolean);
        rows.sort(sort === 'name' ? (a, b) => a.name.localeCompare(b.name) : sort === 'idle' ? (a, b) => b.idle - a.idle || a.hoursToFull - b.hoursToFull : (a, b) => a.hoursToFull - b.hoursToFull);
        $('.gpb-ov-sort').each(function () { $(this).toggleClass('active', $(this).attr('data-sort') === sort); });
        const tot = { wood: 0, stone: 0, iron: 0 }; for (const x of rows) for (const k of RES) tot[k] += x.res[k].ph;
        const idleTowns = rows.filter(x => x.idle).length, fullSoon = rows.filter(x => x.hoursToFull < 1).length;
        $('#gpb-ov-sum').html(`${rows.length} towns · ${RES.map(k => ICON[k] + fmtN(tot[k]) + '/h').join(' ')}${fullSoon ? ` · <span style="color:#ff6b6b;">${fullSoon} full within 1h</span>` : ''}${idleTowns ? ` · <span style="color:#ffd93d;">${idleTowns} with an empty queue</span>` : ''}`);
        $('#gpb-ov-table').html(`<div style="display:grid;grid-template-columns:minmax(70px,1.3fr) repeat(3,1fr) 0.8fr auto;gap:2px 6px;align-items:center;">
            <div style="color:#6e7681;">Town</div>${RES.map(k => `<div style="color:#6e7681;">${ICON[k]} /h</div>`).join('')}<div style="color:#6e7681;">Full in</div><div style="color:#6e7681;">Queues</div>
            ${rows.map(x => `
                <div class="gpb-ov-town" data-id="${esc(x.id)}" style="cursor:pointer;color:#58a6ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(x.name)} · warehouse ${x.st}">${esc(x.name)}</div>
                ${RES.map(k => `<div title="${x.res[k].have} of ${x.st}"><span style="color:${fillColor(x.res[k].fill)};">${fmtN(x.res[k].have)}</span> <span style="color:#6e7681;">+${fmtN(x.res[k].ph)}</span></div>`).join('')}
                <div style="color:${x.hoursToFull < 1 ? '#ff6b6b' : x.hoursToFull < 4 ? '#ffd93d' : '#8b949e'};">${fmtH(x.hoursToFull)}</div>
                <div style="white-space:nowrap;">${q(x.build, '🏛')} ${q(x.units, '⚔')} ${q(x.research, '🔬', x.academy)}</div>`).join('')}
        </div>`);
    };

    $(document).on('click', '.gpb-ov-sort', function () { sort = $(this).attr('data-sort'); Storage.save('ov_sort', sort); paint.done = false; paint(); });
    $(document).on('click', '.gpb-ov-town', function () { try { uw.HelperTown ? uw.HelperTown.townSwitch(parseInt($(this).attr('data-id'))) : null; } catch (e) {} });
    $(document).on('click', '.gpb-tab[data-tab="overview"]', () => setTimeout(() => { paint.done = false; paint(); }, 50));
    setInterval(paint, 5000);
    setTimeout(paint, 3000);
});
