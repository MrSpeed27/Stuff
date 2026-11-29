// GrepoBot Pro - Module: Auto Free Build
window.GPB.register('gratis', function (ctx) {
    const { uw, $, Logger, rand, isCaptchaActive, addModule } = ctx;
    let lastDry = 0;
    const blocked = ctx.blocked || (() => null);   // dry run, captcha backoff or paused: the click is a game action too

    addModule({ tab: 'build', tabLabel: '🏛 Build', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-gratis-dot"></div>Auto Free Build</div>
                <div class="gpb-toggle" id="gpb-gratis-toggle"></div>
            </div>
        </div>` });

    let interval = null;

    const updateUI = () => {
        const on = !!interval;
        $('#gpb-gratis-dot').attr('class', 'gpb-status-dot ' + (on ? 'on' : ''));
        $('#gpb-gratis-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
    };

    // Only the game's own "free" button is clicked. The game shows it only while finishing is free,
    // so the bot can never spend gold. (The buyInstant call is also the gold purchase, so it is never sent directly.)
    const tick = () => {
        if (isCaptchaActive && isCaptchaActive()) return;
        const why = blocked();
        const $btn = uw.$('.type_building_queue.type_free').not('.disabled').not('#dummy_free').first();
        if (!$btn.length) return;
        if (why) { if (why === 'dry run' && Date.now() - lastDry > 60000) lastDry = Date.now(), Logger.log('Gratis', 'Dry run, not clicked: free build in ' + uw.ITowns.getCurrentTown().getName(), 'info'); return; }
        $btn.click();
        Logger.log('Gratis', 'Free build finished in ' + uw.ITowns.getCurrentTown().getName(), 'success');
    };

    const toggle = () => {
        if (interval) { clearInterval(interval); interval = null; Logger.log('Gratis', 'Auto Free Build stopped', 'warn'); }
        else { interval = setInterval(tick, rand(2200, 3000)); Logger.log('Gratis', 'Auto Free Build started', 'success'); }
        updateUI();
    };

    $('#gpb-gratis-toggle').on('click', toggle);
    updateUI();
});
