// GrepoBot Pro - Module: Auto Wonder (sends resources to a World Wonder)
// Uses the game's own call: wonders/send_resources { wood, stone, iron, island_x, island_y }.
// The list of wonders is read from the game after you open any World Wonder window once.
window.GPB.register('wonder', function (ctx) {
    const { uw, $, Storage, Logger, sleep, rand, esc, addModule } = ctx;

    addModule({ tab: 'wonder', tabLabel: '🏛 Wonder', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-wonder-dot"></div>Auto Wonder</div>
                <div class="gpb-toggle" id="gpb-wonder-toggle"></div>
            </div>
            <div class="gpb-module-body open">
                <div style="font-size:9px;color:#6e7681;margin-bottom:6px;">Open any World Wonder window in the game once, then press Refresh to load the list.</div>
                <div class="gpb-row">
                    <span class="gpb-label">Target Wonder</span>
                    <select class="gpb-select" id="gpb-wonder-select" style="font-size:10px;max-width:150px;"></select>
                </div>
                <div class="gpb-row"><span class="gpb-label">Island</span><span class="gpb-stat" id="gpb-wonder-id-display">--</span><div class="gpb-btn" id="gpb-wonder-refresh" style="font-size:9px;padding:2px 6px;">↻ Refresh</div></div>
                <div class="gpb-row">
                    <span class="gpb-label">Send interval</span>
                    <div class="gpb-btn-group">
                        <div class="gpb-btn" id="gpb-wonder-15">15m</div>
                        <div class="gpb-btn" id="gpb-wonder-30">30m</div>
                        <div class="gpb-btn" id="gpb-wonder-60">60m</div>
                    </div>
                </div>
                <div class="gpb-row"><span class="gpb-label">Keep in town</span><input class="gpb-input" id="gpb-wonder-keep" type="number" value="2000" style="width:60px"><span style="font-size:9px;color:#555"> each res</span></div>
                <div class="gpb-progress"><div class="gpb-progress-bar" id="gpb-wonder-progress" style="width:0%"></div></div>
                <div class="gpb-row" style="margin-top:4px;"><span class="gpb-label">Next run in</span><span class="gpb-stat" id="gpb-wonder-timer">--</span></div>
                <hr class="gpb-divider">
                <div style="font-size:10px;color:#8b949e;margin-bottom:3px;">Last summary:</div>
                <div id="gpb-wonder-log" style="font-size:10px;color:#3fb950;"></div>
            </div>
        </div>` });

    let timerInterval = null, running = false, timerMs = 0, lastTick = Date.now();
    let selectedSite = Storage.load('aw_site', '');          // "x_y" of the wonder's island
    let timing = Storage.load('aw_timing', 1800000);
    let keepAmount = Storage.load('aw_keep', 2000);
    $('#gpb-wonder-keep').val(keepAmount);

    const siteOf = (key) => { const m = /^(-?\d+)_(-?\d+)$/.exec(key || ''); return m ? { x: parseInt(m[1]), y: parseInt(m[2]) } : null; };

    // Free merchant capacity of a town, from the town model
    const tradeCap = (town) => {
        try { const m = uw.MM.getModels().Town[town.id]; if (m && typeof m.getAvailableTradeCapacity === 'function') return m.getAvailableTradeCapacity(); } catch (e) {}
        return 9999;
    };

    const loadWonders = () => {
        const $sel = $('#gpb-wonder-select');
        $sel.html('<option value="">-- Select wonder --</option>');
        const list = (uw.WorldWonders && uw.WorldWonders.all_wonders) || [];
        if (!list.length) { Logger.log('Wonder', 'No wonder list yet. Open a World Wonder window in the game, then press Refresh.', 'warn'); return; }
        list.forEach(w => {
            const label = (w.name ? w.name + ' ' : '') + `(island ${w.island_x}|${w.island_y})`;
            $sel.append(`<option value="${w.island_x}_${w.island_y}">${esc(label)}</option>`);
        });
        if (selectedSite) { $sel.val(selectedSite); const s = siteOf(selectedSite); if (s) $('#gpb-wonder-id-display').text(`${s.x}|${s.y}`); }
        Logger.log('Wonder', `Found ${list.length} wonder(s)`, 'success');
    };

    const updateUI = () => {
        const on = !!timerInterval;
        $('#gpb-wonder-dot').attr('class', 'gpb-status-dot ' + (on ? 'on' : ''));
        $('#gpb-wonder-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
        $('#gpb-wonder-15').toggleClass('active', timing === 900000);
        $('#gpb-wonder-30').toggleClass('active', timing === 1800000);
        $('#gpb-wonder-60').toggleClass('active', timing === 3600000);
    };

    // Resolves when the game answers, or after 6 seconds, so a failed request can never block the module
    const sendResources = (townId, site, wood, stone, iron) => new Promise(resolve => {
        let done = false; const finish = () => { if (!done) { done = true; setTimeout(resolve, 500); } };
        setTimeout(finish, 6000);
        uw.gpAjax.ajaxPost('wonders', 'send_resources', { wood, stone, iron, island_x: site.x, island_y: site.y, town_id: parseInt(townId) }, true, finish);
    });

    const runInner = async (site) => {
        let sent = 0;
        for (const [tid, town] of Object.entries(uw.ITowns.towns)) {
            const { wood, stone, iron } = town.resources();
            let tw = Math.max(0, wood - keepAmount), ts = Math.max(0, stone - keepAmount), ti = Math.max(0, iron - keepAmount);
            const cap = tradeCap(town), total = tw + ts + ti;
            if (total > cap && total > 0) { const r = cap / total; tw = Math.floor(tw * r); ts = Math.floor(ts * r); ti = Math.floor(ti * r); }
            if (tw + ts + ti > 100) {
                await sendResources(tid, site, tw, ts, ti);
                Logger.log('Wonder', `${town.getName()}: sent w${tw} s${ts} i${ti}`, 'success'); sent++;
                await sleep(rand(600, 1000));
            }
        }
        $('#gpb-wonder-log').text(`Resources sent from ${sent} town(s)`);
        if (sent === 0) Logger.log('Wonder', 'Nothing to send (below the keep amount)', 'info');
    };
    // Wrapper: an error can never leave the module stuck in "running"
    const run = async () => {
        if (running) return;
        keepAmount = parseInt($('#gpb-wonder-keep').val()) || 2000;
        Storage.save('aw_keep', keepAmount);
        const site = siteOf(selectedSite);
        if (!site) { Logger.log('Wonder', 'Select a wonder first!', 'warn'); return; }
        running = true;
        try { await runInner(site); } catch (e) { Logger.log('Wonder', 'Error: ' + e.message, 'error'); }
        running = false;
    };

    const tick = () => {
        if (running) return;
        const elapsed = Date.now() - lastTick; lastTick = Date.now(); timerMs -= elapsed;
        $('#gpb-wonder-progress').css('width', Math.max(0, Math.min(100, (1 - timerMs / timing) * 100)) + '%');
        if (timerMs <= 0) { timerMs = timing + rand(15000, 30000); lastTick = Date.now(); run(); }
        const secs = Math.max(0, Math.round(timerMs / 1000));
        $('#gpb-wonder-timer').text(secs > 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`);
    };

    const toggle = () => {
        if (timerInterval) { clearInterval(timerInterval); timerInterval = null; Logger.log('Wonder', 'Auto Wonder stopped', 'warn'); }
        else { timerMs = rand(5000, 10000); lastTick = Date.now(); timerInterval = setInterval(tick, 1000); Logger.log('Wonder', 'Auto Wonder started', 'success'); }
        updateUI();
    };
    $('#gpb-wonder-select').on('change', function () {
        selectedSite = $(this).val() || ''; Storage.save('aw_site', selectedSite);
        const s = siteOf(selectedSite); $('#gpb-wonder-id-display').text(s ? `${s.x}|${s.y}` : '--');
    });
    $('#gpb-wonder-refresh').on('click', loadWonders);
    $('#gpb-wonder-toggle').on('click', toggle);
    $('#gpb-wonder-15').on('click', () => { timing = 900000; Storage.save('aw_timing', timing); updateUI(); });
    $('#gpb-wonder-30').on('click', () => { timing = 1800000; Storage.save('aw_timing', timing); updateUI(); });
    $('#gpb-wonder-60').on('click', () => { timing = 3600000; Storage.save('aw_timing', timing); updateUI(); });
    setTimeout(loadWonders, 4000);
    updateUI();
});
