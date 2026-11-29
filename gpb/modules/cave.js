// GrepoBot Pro - Module: Cave (Emergency stash + Auto Hide)
// Game call (from your capture): frontend_bridge execute { model_url: 'BuildingHide', action_name: 'storeIron', arguments: { iron_to_store }, town_id }
// Data used: Town model getHideStorageCapacity() (-1 = unlimited) and attribute espionage_storage (iron already in the cave),
// ITowns resources() for iron and warehouse size, MovementsUnits isIncomingAttack() / getTimeLeft() for incoming attacks.
// Iron in the cave cannot be taken out again: the game only spends it on spying. Both features are off until you switch them on.
(function () {
    const shared = { ui: null };

    // Auto Hide and the panel. Runs like every other module: obeys activity hours, captcha backoff, the request budget.
    window.GPB.register('cave', function (ctx) {
        const { uw, $, Storage, Logger, rand, isCaptchaActive, gpPost, esc, addModule } = ctx;

        addModule({ tab: 'defence', tabLabel: '🛡 Defence', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-cave-dot"></div>Cave</div>
            </div>
            <div class="gpb-module-body open">
                <div style="font-size:9px;color:#ffd93d;margin-bottom:6px;">Iron in the cave can't be taken back out: the game only uses it for spying.</div>
                <div class="gpb-row"><span class="gpb-label" title="When an attack on one of your towns is this close, the town's iron goes into the cave so it can't be looted.">Emergency stash</span><div class="gpb-toggle" id="gpb-cave-em"></div></div>
                <div class="gpb-row"><span class="gpb-label">Stash when the attack is (s) away</span><input class="gpb-input" id="gpb-cave-lead" type="number" min="15" max="600" step="5" style="width:50px"></div>
                <div class="gpb-row"><span class="gpb-label" title="This much iron always stays in the warehouse, for recruiting and building.">Keep in warehouse (iron)</span><input class="gpb-input" id="gpb-cave-keep" type="number" min="0" step="100" style="width:60px"></div>
                <hr class="gpb-divider">
                <div class="gpb-row"><span class="gpb-label" title="Every 10–15 minutes, iron above this share of the warehouse goes into the cave.">Auto Hide</span><div class="gpb-toggle" id="gpb-cave-auto"></div></div>
                <div class="gpb-row"><span class="gpb-label">Hide iron above (% of warehouse)</span><input class="gpb-input" id="gpb-cave-pct" type="number" min="10" max="100" step="5" style="width:50px"></div>
                <div class="gpb-btn" id="gpb-cave-now" style="width:100%;text-align:center;margin:2px 0;">Run Auto Hide now</div>
                <div id="gpb-cave-towns" style="font-size:10px;color:#8b949e;margin-top:4px;"></div>
            </div>
        </div>` });

        const cfg = Object.assign({ emergency: false, lead: 60, keep: 0, auto: false, pct: 70 }, Storage.load('cave_cfg', {}));
        const save = () => Storage.save('cave_cfg', cfg);

        // ─── reading the game ───────────────────────────────────────────────
        const towns = () => Object.keys(uw.ITowns.towns || {});
        const townName = (id) => { try { return uw.ITowns.towns[id].getName(); } catch (e) { return '#' + id; } };
        const ironOf = (id) => { try { return Math.floor(uw.ITowns.towns[id].resources().iron) || 0; } catch (e) { return 0; } };
        const warehouseOf = (id) => {
            try { const t = uw.ITowns.towns[id], r = t.resources(); return parseInt(r.storage) || (t.getStorage ? parseInt(t.getStorage()) : 0) || 0; } catch (e) { return 0; }
        };
        // { cap: -1 unlimited | 0 no cave | n, stored, room }
        const caveOf = (id) => {
            try {
                const m = (uw.MM.getModels().Town || {})[id];
                if (!m || typeof m.getHideStorageCapacity !== 'function') return { cap: 0, stored: 0, room: 0 };
                const cap = parseInt(m.getHideStorageCapacity()), stored = parseInt((m.attributes || {}).espionage_storage) || 0;
                return { cap, stored, room: cap < 0 ? Infinity : Math.max(0, cap - stored) };
            } catch (e) { return { cap: 0, stored: 0, room: 0 }; }
        };
        const store = (id, amount, why) => {
            gpPost('BuildingHide', 'storeIron', { iron_to_store: amount }, parseInt(id));
            Logger.log('Cave', `${townName(id)}: ${amount} iron into the cave (${why === 'auto' ? 'Auto Hide' : why})`, why === 'auto' ? 'info' : 'warn');
        };
        // how much iron may go in now, keeping `keep` in the warehouse
        const amountFor = (id, keep) => {
            const c = caveOf(id); if (c.cap === 0) return 0;
            return Math.max(0, Math.min(ironOf(id) - keep, c.room));
        };

        // ─── Auto Hide ──────────────────────────────────────────────────────
        const autoHide = (manual) => {
            if (isCaptchaActive()) return;
            let done = 0;
            for (const id of towns()) {
                const wh = warehouseOf(id); if (!wh) continue;
                const keep = Math.max(cfg.keep, Math.floor(wh * cfg.pct / 100));
                const n = amountFor(id, keep);
                if (n >= 100) { store(id, n, 'auto'); done++; }
            }
            if (manual && !done) Logger.log('Cave', `Nothing to hide: no town has more than ${cfg.pct}% of its warehouse in iron (or the caves are full)`, 'info');
            paint();
        };
        let autoTimer = null;
        const scheduleAuto = () => { clearTimeout(autoTimer); if (!cfg.auto) return; autoTimer = setTimeout(() => { autoHide(false); scheduleAuto(); }, rand(10, 15) * 60000); };

        // ─── panel ──────────────────────────────────────────────────────────
        const fmtN = (n) => n >= 10000 ? Math.round(n / 1000) + 'k' : String(n);
        const paint = () => {
            $('#gpb-cave-em').attr('class', 'gpb-toggle ' + (cfg.emergency ? 'on' : ''));
            $('#gpb-cave-auto').attr('class', 'gpb-toggle ' + (cfg.auto ? 'on' : ''));
            $('#gpb-cave-dot').attr('class', 'gpb-status-dot ' + (cfg.emergency || cfg.auto ? 'on' : ''));
            $('#gpb-cave-lead').val(cfg.lead); $('#gpb-cave-keep').val(cfg.keep); $('#gpb-cave-pct').val(cfg.pct);
            $('#gpb-cave-towns').html(towns().map(id => {
                const c = caveOf(id), cap = c.cap < 0 ? 'unlimited' : c.cap === 0 ? 'no cave' : `${fmtN(c.stored)}/${fmtN(c.cap)}`;
                return `<div style="display:flex;justify-content:space-between;"><span>${esc(townName(id))}</span><span>iron ${fmtN(ironOf(id))} · cave ${cap}</span></div>`;
            }).join(''));
        };
        shared.ui = { cfg, amountFor, store, townName, paint };

        $('#gpb-cave-em').on('click', () => { cfg.emergency = !cfg.emergency; save(); Logger.log('Cave', cfg.emergency ? `Emergency stash ON: iron goes into the cave ${cfg.lead} s before an attack lands` : 'Emergency stash OFF', cfg.emergency ? 'success' : 'warn'); paint(); });
        $('#gpb-cave-auto').on('click', () => { cfg.auto = !cfg.auto; save(); Logger.log('Cave', cfg.auto ? `Auto Hide ON: iron above ${cfg.pct}% of the warehouse goes into the cave every 10–15 min` : 'Auto Hide OFF', cfg.auto ? 'success' : 'warn'); scheduleAuto(); paint(); });
        $('#gpb-cave-lead').on('change', function () { cfg.lead = Math.max(15, Math.min(600, parseInt($(this).val()) || 60)); save(); paint(); });
        $('#gpb-cave-keep').on('change', function () { cfg.keep = Math.max(0, parseInt($(this).val()) || 0); save(); paint(); });
        $('#gpb-cave-pct').on('change', function () { cfg.pct = Math.max(10, Math.min(100, parseInt($(this).val()) || 70)); save(); paint(); });
        $('#gpb-cave-now').on('click', () => autoHide(true));

        setInterval(paint, 5000);
        setTimeout(paint, 3000);
        scheduleAuto();
    });

    // Emergency stash: timing matters, so it runs as its own module, which the core never holds back
    // for activity hours, breaks or the captcha backoff (it still stops while a captcha is on screen, and in dry run).
    window.GPB.register('stash', function (ctx) {
        const { uw, Logger, isCaptchaActive } = ctx;
        const handled = new Map();   // movement id -> when it was handled
        const incoming = () => {
            const out = [];
            try {
                for (const m of Object.values(uw.MM.getModels().MovementsUnits || {})) {
                    if (!m || typeof m.isIncomingAttack !== 'function' || !m.isIncomingAttack()) continue;
                    const target = m.getTargetTownId ? m.getTargetTownId() : null, left = m.getTimeLeft ? m.getTimeLeft() : null;
                    if (target && uw.ITowns.towns[target] && left != null) out.push({ id: String(m.id), target: String(target), left });
                }
            } catch (e) {}
            return out;
        };
        setInterval(() => {
            const ui = shared.ui; if (!ui || !ui.cfg.emergency || isCaptchaActive()) return;
            const now = Date.now();
            for (const [id, t] of handled) if (now - t > 3600000) handled.delete(id);
            const byTown = {};
            for (const a of incoming()) if (a.left <= ui.cfg.lead && a.left >= 0 && !handled.has(a.id)) { handled.set(a.id, now); (byTown[a.target] = byTown[a.target] || []).push(a); }
            for (const [town, list] of Object.entries(byTown)) {
                const n = ui.amountFor(town, ui.cfg.keep), soonest = Math.min(...list.map(a => a.left));
                const what = list.length > 1 ? `${list.length} attacks, the first lands in ${soonest} s` : `attack lands in ${soonest} s`;
                if (n >= 1) { ctx.gpPost('BuildingHide', 'storeIron', { iron_to_store: n }, parseInt(town)); Logger.log('Cave', `${ui.townName(town)}: ${n} iron into the cave (${what})`, 'warn'); }
                else Logger.log('Cave', `${ui.townName(town)}: ${what}, but there is no iron to stash or the cave is full`, 'info');
            }
            if (Object.keys(byTown).length) setTimeout(ui.paint, 1500);
        }, 1000);
    });
})();
