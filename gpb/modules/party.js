// GrepoBot Pro - Module: Auto Party
window.GPB.register('party', function (ctx) {
    const { uw, $, Storage, Logger, sleep, rand, isCaptchaActive, addModule } = ctx;

    addModule({ tab: 'party', tabLabel: '🎉 Party', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-party-dot"></div>Auto Party</div>
                <div class="gpb-toggle" id="gpb-party-toggle"></div>
            </div>
            <div class="gpb-module-body open">
                <div class="gpb-row">
                    <span class="gpb-label">Types</span>
                    <div class="gpb-btn-group">
                        <div class="gpb-btn" id="gpb-party-festival">Festival</div>
                        <div class="gpb-btn" id="gpb-party-procession">Parade</div>
                        <div class="gpb-btn" id="gpb-party-theater">Theater</div>
                    </div>
                </div>
                <div class="gpb-row">
                    <span class="gpb-label">Mode</span>
                    <div class="gpb-btn-group">
                        <div class="gpb-btn" id="gpb-party-all">All towns</div>
                        <div class="gpb-btn" id="gpb-party-single">Single</div>
                    </div>
                </div>
            </div>
        </div>` });

    let interval = null, types = Storage.load('ap_types', { festival: true, procession: false, theater: false }), allTowns = Storage.load('ap_all', true);

    const updateUI = () => {
        const on = !!interval;
        $('#gpb-party-dot').attr('class', 'gpb-status-dot ' + (on ? 'on' : ''));
        $('#gpb-party-toggle').attr('class', 'gpb-toggle ' + (on ? 'on' : ''));
        ['festival', 'procession', 'theater'].forEach(t => $('#gpb-party-' + t).toggleClass('active', !!types[t]));
        $('#gpb-party-all').toggleClass('active', allTowns); $('#gpb-party-single').toggleClass('active', !allTowns);
    };

    const getCelebrations = (type) => {
        const models = uw.MM.getModels().Celebration; if (!models) return [];
        return Object.values(models).filter(c => c.attributes.celebration_type === type).map(c => c.attributes.town_id);
    };
    const makeCelebration = (type, town_id) => {
        if (town_id) uw.gpAjax.ajaxPost('building_place', 'start_celebration', { celebration_type: type, town_id });
        else uw.gpAjax.ajaxPost('town_overviews', 'start_all_celebrations', { celebration_type: type });
    };

    const main = async () => {
        if (isCaptchaActive()) return;
        if (types.festival) {
            const active = getCelebrations('party');
            for (const town_id in uw.ITowns.towns) {
                if (!allTowns && active.length > 0) break;
                if (active.includes(parseInt(town_id))) continue;
                const town = uw.ITowns.towns[town_id];
                if (town.getBuildings().attributes.academy < 30) continue;
                const { wood, stone, iron } = town.resources();
                if (wood < 15000 || stone < 18000 || iron < 15000) continue;
                makeCelebration('party', town_id); Logger.log('Party', `Festival in ${town.getName()}`, 'success'); await sleep(rand(600, 1000));
            }
        }
        if (types.procession) {
            const kp = uw.MM.getModelByNameAndPlayerId('PlayerKillpoints').attributes;
            if (kp.att + kp.def - kp.used >= 300) {
                const active = getCelebrations('triumph');
                for (const town_id in uw.ITowns.towns) {
                    if (!allTowns && active.length > 0) break;
                    if (active.includes(parseInt(town_id))) continue;
                    makeCelebration('triumph', town_id); Logger.log('Party', `Parade in ${uw.ITowns.towns[town_id].getName()}`, 'success'); await sleep(rand(400, 700));
                }
            }
        }
        if (types.theater) {
            const active = getCelebrations('theater');
            for (const town_id in uw.ITowns.towns) {
                if (!allTowns && active.length > 0) break;
                if (active.includes(parseInt(town_id))) continue;
                const town = uw.ITowns.towns[town_id];
                if (!town.getBuildings().attributes.theater) continue;
                makeCelebration('theater', town_id); Logger.log('Party', `Theater in ${town.getName()}`, 'success'); await sleep(rand(400, 700));
            }
        }
    };

    const toggle = () => {
        if (interval) { clearInterval(interval); interval = null; Logger.log('Party', 'Auto Party stopped', 'warn'); }
        else { interval = setInterval(main, rand(5000, 50000)); Logger.log('Party', 'Auto Party started', 'success'); }
        Storage.save('ap_active', !!interval); updateUI();
    };

    $('#gpb-party-toggle').on('click', toggle);
    ['festival', 'procession', 'theater'].forEach(t => $('#gpb-party-' + t).on('click', () => { types[t] = !types[t]; Storage.save('ap_types', types); updateUI(); }));
    $('#gpb-party-all').on('click', () => { allTowns = true; Storage.save('ap_all', true); updateUI(); });
    $('#gpb-party-single').on('click', () => { allTowns = false; Storage.save('ap_all', false); updateUI(); });
    updateUI();
    if (Storage.load('ap_active', false)) toggle();
});
