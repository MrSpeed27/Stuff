// GrepoBot Pro - Module: Auto Bootcamp
window.GPB.register('bootcamp', function (ctx) {
    const { uw, $, Storage, Logger, rand, isCaptchaActive, gpPost, addModule } = ctx;

    addModule({ tab: 'farm', tabLabel: '🌾 Farm', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-bootcamp-dot"></div>Auto Bootcamp</div>
                <div class="gpb-toggle" id="gpb-bootcamp-toggle"></div>
            </div>
            <div class="gpb-module-body" id="gpb-bootcamp-body">
                <div class="gpb-row">
                    <span class="gpb-label">Send def units</span>
                    <div class="gpb-btn-group">
                        <div class="gpb-btn" id="gpb-bc-def-on">Yes</div>
                        <div class="gpb-btn" id="gpb-bc-def-off">No</div>
                    </div>
                </div>
                <div class="gpb-row">
                    <span class="gpb-label">Status</span>
                    <span class="gpb-stat" id="gpb-bootcamp-status">Idle</span>
                </div>
            </div>
        </div>` });

    let interval = null, useDef = Storage.load('bc_def', false);

    const updateUI = () => {
        const on = !!interval;
        $('#gpb-bootcamp-dot').attr('class', 'gpb-status-dot ' + (on ? 'on' : ''));
        $('#gpb-bootcamp-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
        $('#gpb-bc-def-on').toggleClass('active', useDef); $('#gpb-bc-def-off').toggleClass('active', !useDef);
    };

    const attack = () => {
        const model = uw.MM.getModelByNameAndPlayerId('PlayerAttackSpot');
        if (model.getCooldownDuration() > 0) { $('#gpb-bootcamp-status').text('Cooldown'); return false; }
        const movements = uw.MM.getModels().MovementsUnits;
        if (movements) {
            for (const m of Object.values(movements)) {
                if (m.attributes.destination_is_attack_spot || m.attributes.origin_is_attack_spot) { $('#gpb-bootcamp-status').text('Attack pending'); return false; }
            }
        }
        const units = { ...uw.ITowns.towns[uw.Game.townId].units() }; delete units.militia;
        for (const u in units) { if (uw.GameData.units[u].is_naval) delete units[u]; }
        if (!useDef) { delete units.sword; delete units.archer; }
        if (!Object.keys(units).length) { $('#gpb-bootcamp-status').text('No units'); return false; }
        gpPost(`PlayerAttackSpot/${uw.Game.player_id}`, 'attack', units);
        $('#gpb-bootcamp-status').text('Attacking...'); Logger.log('Bootcamp', 'Sent attack', 'info'); return true;
    };

    const reward = () => {
        const model = uw.MM.getModelByNameAndPlayerId('PlayerAttackSpot');
        if (typeof model.getLevel() === 'undefined') { toggle(); return true; }
        if (!model.hasReward()) return false;
        const r = model.getReward();
        if (r.power_id.includes('instant') && !r.power_id.includes('favor')) gpPost(`PlayerAttackSpot/${uw.Game.player_id}`, 'useReward', {});
        else if (r.stashable) gpPost(`PlayerAttackSpot/${uw.Game.player_id}`, 'stashReward', {});
        else gpPost(`PlayerAttackSpot/${uw.Game.player_id}`, 'useReward', {});
        Logger.log('Bootcamp', 'Collected reward', 'success'); return true;
    };

    const main = () => { if (isCaptchaActive()) return; if (reward()) return; attack(); };

    const toggle = () => {
        if (interval) { clearInterval(interval); interval = null; Logger.log('Bootcamp', 'Auto Bootcamp stopped', 'warn'); }
        else { interval = setInterval(main, rand(3500, 4500)); Logger.log('Bootcamp', 'Auto Bootcamp started', 'success'); }
        updateUI();
    };

    $('#gpb-bootcamp-toggle').on('click', toggle);
    $('#gpb-bc-def-on').on('click', () => { useDef = true; Storage.save('bc_def', true); updateUI(); });
    $('#gpb-bc-def-off').on('click', () => { useDef = false; Storage.save('bc_def', false); updateUI(); });
    updateUI();
});
