// GrepoBot Pro - Module: Intel (read only: never opens reports or sends anything)
// When you open a report, the game loads it with report?action=view; the answer's plain.html is the report.
// This module reads that same answer as it passes (jQuery ajaxComplete) and keeps what it shows, per town:
//   spy reports: units, buildings, resources, silver used · battle reports: the other side's units and losses.
// Town and player come from the report's own links (base64 JSON with id and name).
window.GPB.register('intel', function (ctx) {
    const { uw, $, Storage, Logger, esc, addModule } = ctx;

    addModule({ tab: 'attack', tabLabel: '🗓 Attack', html: `
        <div class="gpb-module">
            <div class="gpb-module-header"><div class="gpb-module-name"><div class="gpb-status-dot on"></div>Intel from reports</div></div>
            <div class="gpb-module-body open">
                <div style="font-size:9px;color:#6e7681;margin-bottom:6px;">Every spy or battle report you open in the game is read and kept here, per town. The bot never opens reports itself.</div>
                <div style="display:flex;gap:4px;margin-bottom:4px;">
                    <input class="gpb-input" id="gpb-intel-q" type="text" placeholder="Search town, player or ID" style="flex:1;">
                    <span class="gpb-btn" id="gpb-intel-read" title="Read the report window that is open right now" style="font-size:9px;">Read open report</span>
                </div>
                <div id="gpb-intel-list" style="font-size:10px;max-height:260px;overflow-y:auto;"></div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px;">
                    <span id="gpb-intel-count" style="font-size:9px;color:#6e7681;"></span>
                    <span class="gpb-btn" id="gpb-intel-clear" style="font-size:9px;">Forget all</span>
                </div>
            </div>
        </div>` });

    const KEY = () => 'intel_' + ((uw.Game && (uw.Game.world_id || uw.Game.world)) || 'world');
    let intel = null; const db = () => intel || (intel = Storage.load(KEY(), {}));
    const save = () => { const d = db(), ids = Object.keys(d); if (ids.length > 300) { ids.sort((a, b) => d[a].at - d[b].at).slice(0, ids.length - 300).forEach(id => delete d[id]); } Storage.save(KEY(), d); };
    const unitName = (u) => { try { const g = uw.GameData.units[u]; return (g && (g.name_plural || g.name)) || u; } catch (e) { return u; } };
    const bldName = (b) => { try { const g = uw.GameData.buildings[b]; return (g && g.name) || b; } catch (e) { return b; } };
    const mine = (id) => !!(uw.ITowns && uw.ITowns.towns && uw.ITowns.towns[id]);

    // ─── reading one report ─────────────────────────────────────────────
    const decode = (a) => {
        try {
            const h = (a.getAttribute('href') || '').replace(/^#/, '');
            const j = JSON.parse(decodeURIComponent(escape(atob(h))));
            return { id: j.id, name: j.name || a.textContent.trim(), ix: j.ix, iy: j.iy };
        } catch (e) { return { id: null, name: (a.textContent || '').trim() }; }
    };
    const side = (root, sel) => {
        const box = root.querySelector(sel); if (!box) return null;
        const t = box.querySelector('a.gp_town_link'), p = box.querySelector('a.gp_player_link'), al = box.querySelector('a.gp_alliance_link');
        return { town: t ? decode(t) : null, player: p ? decode(p).name : null, ally: al ? al.textContent.trim() : null };
    };
    const num = (s) => parseInt(String(s || '').replace(/[^\d-]/g, ''), 10) || 0;
    const unitsIn = (box) => {
        const out = {}; if (!box) return out;
        box.querySelectorAll('.report_unit').forEach(u => {
            let id = u.getAttribute('data-unit_id');
            if (!id) { const m = /(?:^|\s)unit_(?!icon)([a-z_]+)(?:\s|$)/.exec(u.className); id = m && m[1]; }
            if (!id || /^building_/.test(id)) return;
            const n = u.getAttribute('data-unit_count') !== null ? num(u.getAttribute('data-unit_count')) : num((u.querySelector('.place_unit_black') || {}).textContent);
            const lost = u.parentElement && u.parentElement.querySelector('.report_losts');
            out[id] = { n, lost: lost ? Math.abs(num(lost.textContent)) : 0 };
        });
        return out;
    };
    const parse = (html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html'), root = doc.getElementById('report_report'); if (!root) return null;
        const body = doc.getElementById('report_game_body'), kind = body ? body.className : '';
        const from = side(doc, '#report_sending_town'), to = side(doc, '#report_receiving_town');
        const dateTxt = ((doc.getElementById('report_date') || {}).textContent || '').trim();
        const dm = /(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(dateTxt);
        const off = (() => { try { return uw.Timestamp.serverGMTOffset() || 0; } catch (e) { return 0; } })();   // the report shows server local time
        const at = dm ? Date.UTC(+dm[3], +dm[2] - 1, +dm[1], +dm[4], +dm[5], +(dm[6] || 0)) - off * 1000 : Date.now();
        const subject = ((root.querySelector('.subject') || {}).textContent || '').trim();
        if (/espionage/.test(kind)) {
            const left = doc.getElementById('left_side'), right = doc.getElementById('right_side');
            const buildings = {};
            doc.querySelectorAll('#spy_buildings .report_unit').forEach(b => { const m = /building_([a-z_]+)/.exec(b.className); if (m) buildings[m[1]] = num((b.querySelector('.place_unit_black') || {}).textContent); });
            const units = {}; if (left) { const ub = left.querySelector('.spy_success_tooltip') || left; Object.assign(units, unitsIn(ub)); }
            const lists = right ? right.querySelectorAll('ul.resource_list') : [];
            const resources = {}, last = lists.length ? lists[lists.length - 1] : null;
            if (last) last.querySelectorAll('li').forEach(li => { const r = li.querySelector('.resources_small'); const k = r && ['wood', 'stone', 'iron'].find(x => r.classList.contains(x)); if (k) resources[k] = num((li.querySelector('span.bold') || {}).textContent); });
            const silver = lists.length > 1 ? num((lists[0].querySelector('span.bold') || {}).textContent.split('(')[0]) : null;
            const failed = !doc.getElementById('spy_buildings') && !lists.length;
            return { type: 'spy', at, dateTxt, subject, target: to, by: from, units, buildings, resources, silver, failed };
        }
        if (/fight|attack|support/.test(kind) || doc.querySelector('.report_side_defender, .report_side_attacker')) {
            const att = unitsIn(doc.querySelector('.report_side_attacker:not(.report_side_attacker_empty)'));
            const def = unitsIn(doc.querySelector('.report_side_defender.report_unit_types_wrapper') || doc.querySelector('.report_side_defender'));
            return { type: 'battle', at, dateTxt, subject, kind, attacker: from, defender: to, att, def };
        }
        return null;
    };

    // keep what the report says about towns that are not yours
    const store = (r, quiet) => {
        if (!r) return false;
        const d = db(); let saved = 0;
        const put = (town, player, ally, entry) => {
            if (!town || !town.id || mine(town.id)) return;
            const old = d[town.id] || {};
            if (old.at && old.at > entry.at && old.type === entry.type) return;   // keep the newest of each kind
            d[town.id] = Object.assign({}, old, { id: town.id, name: town.name, player, ally, ix: town.ix, iy: town.iy }, entry.type === 'spy' ? { spy: entry } : { battle: entry }, { at: Math.max(old.at || 0, entry.at), type: entry.type });
            saved++;
        };
        if (r.type === 'spy') put(r.target.town, r.target.player, r.target.ally, { type: 'spy', at: r.at, dateTxt: r.dateTxt, units: r.units, buildings: r.buildings, resources: r.resources, silver: r.silver, failed: r.failed });
        else {
            if (r.attacker && r.attacker.town) put(r.attacker.town, r.attacker.player, r.attacker.ally, { type: 'battle', at: r.at, dateTxt: r.dateTxt, role: 'attacker', units: r.att, subject: r.subject });
            // "fight_supporter": your support was attacked in someone else's town; the defending units shown are yours, so only the attacker is kept
            if (r.defender && r.defender.town && !/supporter/.test(r.kind || '')) put(r.defender.town, r.defender.player, r.defender.ally, { type: 'battle', at: r.at, dateTxt: r.dateTxt, role: 'defender', units: r.def, subject: r.subject });
        }
        if (saved) { save(); paint(); if (!quiet) Logger.log('Intel', `Saved ${r.type === 'spy' ? 'spy' : 'battle'} report: ${r.type === 'spy' ? r.target.town.name : [r.attacker && r.attacker.town && r.attacker.town.name, r.defender && r.defender.town && r.defender.town.name].filter(Boolean).join(' vs ')} (${r.dateTxt})`, 'success'); }
        return saved > 0;
    };

    // the game's own answers, as you open reports
    $(document).ajaxComplete((e, xhr, settings) => {
        try {
            const url = (settings && settings.url) || '';
            if (!/\/report\b|controller=report|[?&]action=view/.test(url) || !/report/.test(url)) return;
            const data = xhr.responseJSON || JSON.parse(xhr.responseText || 'null');
            const html = data && ((data.plain && data.plain.html) || (data.json && data.json.html));
            if (html && /report_report/.test(html)) store(parse(html));
        } catch (err) {}
    });
    $('#gpb-intel-read').on('click', () => {
        const el = document.getElementById('report_report');
        if (!el) { Logger.log('Intel', 'Open a report in the game first', 'warn'); return; }
        if (!store(parse(el.outerHTML))) Logger.log('Intel', 'That report has nothing about other players\' towns', 'info');
    });

    // ─── showing it ─────────────────────────────────────────────────────
    const ago = (t) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 3600 ? Math.round(s / 60) + 'm ago' : s < 86400 ? Math.round(s / 3600) + 'h ago' : Math.round(s / 86400) + 'd ago'; };
    const unitsTxt = (u) => { const e = Object.entries(u || {}).filter(([, x]) => x.n > 0); return e.length ? e.map(([k, x]) => `${x.n} ${unitName(k)}${x.lost ? ` (−${x.lost})` : ''}`).join(', ') : 'no units seen'; };
    const card = (t) => {
        const s = t.spy, b = t.battle;
        return `<div style="background:#0d1117;border:1px solid #21262d;border-radius:5px;padding:4px 6px;margin-bottom:3px;">
            <div style="display:flex;justify-content:space-between;gap:6px;"><span style="color:#c9d1d9;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.name)} <span style="color:#6e7681;font-weight:400;">#${esc(t.id)}</span></span><span style="color:#6e7681;white-space:nowrap;">${esc(t.player || '')}${t.ally ? ' · ' + esc(t.ally) : ''}</span></div>
            ${s ? `<div><span style="color:#58a6ff;">🕵 spy ${esc(ago(s.at))}</span>: ${s.failed ? '<span style="color:#ff6b6b;">failed</span>' : esc(unitsTxt(s.units))}</div>
                ${Object.keys(s.buildings || {}).length ? `<div style="color:#8b949e;">${Object.entries(s.buildings).map(([k, v]) => esc(bldName(k)) + ' ' + v).join(' · ')}</div>` : ''}
                ${Object.keys(s.resources || {}).length ? `<div style="color:#8b949e;">🪵${s.resources.wood || 0} 🪨${s.resources.stone || 0} 🪙${s.resources.iron || 0}${s.silver ? ` · spy used ${s.silver} silver` : ''}</div>` : ''}` : ''}
            ${b ? `<div><span style="color:#ff9f43;">⚔ battle ${esc(ago(b.at))}</span> (${b.role === 'attacker' ? 'their attack' : 'their town'}): ${esc(unitsTxt(b.units))}</div>` : ''}
        </div>`;
    };
    const paint = () => {
        const q = ($('#gpb-intel-q').val() || '').trim().toLowerCase(), d = db();
        const rows = Object.values(d).filter(t => !q || [t.name, t.player, t.ally, String(t.id)].some(x => x && String(x).toLowerCase().includes(q))).sort((a, b) => b.at - a.at);
        $('#gpb-intel-list').html(rows.slice(0, 60).map(card).join('') || `<div style="font-style:italic;color:#555;">${q ? 'Nothing found' : 'Open a spy or battle report in the game and it shows up here'}</div>`);
        $('#gpb-intel-count').text(`${Object.keys(d).length} towns known`);
        hint();
    };
    // "last seen" under the Attack Scheduler's target field
    const hint = () => {
        const $t = $('#gpb-atk-target'); if (!$t.length) return;
        let $h = $('#gpb-intel-hint'); if (!$h.length) $h = $('<div id="gpb-intel-hint" style="font-size:9px;margin:-3px 0 5px;text-align:right;"></div>').insertAfter($t.closest('.gpb-row'));
        const t = db()[parseInt($t.val())];
        if (!t) { $h.html(''); return; }
        const s = t.spy, b = t.battle, latest = s && (!b || s.at >= b.at) ? s : b;
        $h.html(`<span style="color:#58a6ff;">Last seen ${esc(ago(latest.at))}</span> <span style="color:#8b949e;">${esc(t.name)}${t.player ? ' (' + esc(t.player) + ')' : ''}: ${esc(latest.failed ? 'spy failed' : unitsTxt(latest.units))}</span>`);
    };
    $('#gpb-intel-q').on('input', paint);
    $(document).on('input change', '#gpb-atk-target', hint);
    $('#gpb-intel-clear').on('click', () => { intel = {}; save(); paint(); Logger.log('Intel', 'Intel forgotten', 'info'); });
    setTimeout(paint, 3000);
    setInterval(() => { if ($('.gpb-section[data-section="attack"]').hasClass('active')) paint(); }, 60000);
    window.GPB.intel = { get: (id) => db()[id] || null, parse };
});
