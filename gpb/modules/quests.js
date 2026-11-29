// GrepoBot Pro - Module: Island quests (claim only: never decides, pays or attacks for a quest)
// Game call (from your capture): frontend_bridge execute { model_url: 'IslandQuests', action_name: 'claimReward',
//   arguments: { reward_action: 'stash' | 'use', state: 'closed', progressable_id }, town_id }
// Data used: MM IslandQuest models (progressable_id, state, static_data { name, side, challenge_type }, configuration { town_id, rewards }).
// A quest you finished is in state 'satisfied'; the list on the card shows every state, so this can be checked in the game.
window.GPB.register('quests', function (ctx) {
    const { uw, $, Storage, Logger, rand, isCaptchaActive, gpPost, esc, addModule } = ctx;

    addModule({ tab: 'farm', tabLabel: '🌾 Farm', html: `
        <div class="gpb-module">
            <div class="gpb-module-header">
                <div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-iq-dot"></div>Island quests (claim rewards)</div>
                <div class="gpb-toggle" id="gpb-iq-toggle"></div>
            </div>
            <div class="gpb-module-body open">
                <div style="font-size:9px;color:#6e7681;margin-bottom:6px;">Claims the reward of each island quest you have finished. It never chooses a side, pays resources or attacks.</div>
                <div class="gpb-row"><span class="gpb-label" title="Stash keeps boosts in your inventory to use later. Use applies them at once. Rewards that can't be stashed are always used.">Rewards</span><div class="gpb-btn-group"><div class="gpb-btn" id="gpb-iq-stash">Stash</div><div class="gpb-btn" id="gpb-iq-use">Use</div></div></div>
                <div class="gpb-btn" id="gpb-iq-now" style="width:100%;text-align:center;margin:2px 0;">Check now</div>
                <div id="gpb-iq-list" style="font-size:10px;color:#8b949e;margin-top:4px;max-height:160px;overflow-y:auto;"></div>
            </div>
        </div>` });

    const cfg = Object.assign({ on: false, action: 'stash' }, Storage.load('iq_cfg', {}));
    const save = () => Storage.save('iq_cfg', cfg);
    const DONE = 'satisfied';
    const claimed = new Map();   // progressable_id -> when claimed (waits for the game to update its list)
    let timer = null;

    const quests = () => {
        try { return Object.values(uw.MM.getModels().IslandQuest || {}).map(m => m.attributes || {}).filter(a => a.progressable_id); } catch (e) { return []; }
    };
    const nameOf = (q) => ((q.static_data && q.static_data.name) || q.progressable_id).trim();
    const townOf = (q) => { const t = q.configuration && q.configuration.town_id; return t && uw.ITowns.towns[t] ? t : (uw.Game && uw.Game.townId); };
    const actionFor = (q) => {
        const rewards = (q.configuration && q.configuration.rewards) || (q.static_data && q.static_data.rewards) || [];
        return cfg.action === 'stash' && rewards.some(r => r && r.stashable) ? 'stash' : 'use';
    };

    const check = (manual) => {
        if (isCaptchaActive()) return;
        const now = Date.now(); let n = 0;
        for (const [id, t] of claimed) if (now - t > 10 * 60000) claimed.delete(id);
        for (const q of quests()) {
            if (q.state !== DONE || claimed.has(q.progressable_id)) continue;
            const act = actionFor(q), town = townOf(q);
            gpPost('IslandQuests', 'claimReward', { reward_action: act, state: 'closed', progressable_id: q.progressable_id }, town ? parseInt(town) : undefined);
            claimed.set(q.progressable_id, now); n++;
            Logger.log('Quests', `Claimed "${nameOf(q)}" (${act === 'stash' ? 'reward stashed' : 'reward used'})`, 'success');
        }
        if (manual && !n) Logger.log('Quests', 'No finished island quest to claim', 'info');
        setTimeout(paint, 1500);
    };

    const STATE = { viable: 'not started', running: 'in progress', satisfied: 'finished, reward waiting', closed: 'claimed' };
    const paint = () => {
        $('#gpb-iq-toggle').attr('class', 'gpb-toggle ' + (cfg.on ? 'on' : ''));
        $('#gpb-iq-dot').attr('class', 'gpb-status-dot ' + (cfg.on ? 'on' : ''));
        $('#gpb-iq-stash').toggleClass('active', cfg.action === 'stash'); $('#gpb-iq-use').toggleClass('active', cfg.action === 'use');
        const list = quests();
        $('#gpb-iq-list').html(list.map(q => {
            const side = q.static_data && q.static_data.side, done = q.state === DONE;
            return `<div style="display:flex;justify-content:space-between;gap:6px;${done ? 'color:#3fb950;' : ''}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(nameOf(q))}${side ? ` (${esc(side)})` : ''}</span><span style="white-space:nowrap;">${esc(STATE[q.state] || q.state || '?')} <span style="color:#555;">[${esc(q.state || '')}]</span></span></div>`;
        }).join('') || '<div style="font-style:italic;color:#555;">No island quests loaded (open the island quest list in the game once)</div>');
    };

    const loop = () => { clearTimeout(timer); if (!cfg.on) return; timer = setTimeout(() => { try { check(false); } catch (e) { Logger.log('Quests', 'Check failed: ' + e.message, 'warn'); } loop(); }, rand(5, 10) * 60000); };
    $('#gpb-iq-toggle').on('click', () => { cfg.on = !cfg.on; save(); paint(); Logger.log('Quests', cfg.on ? 'Island quest rewards: claimed automatically' : 'Island quest rewards: off', cfg.on ? 'success' : 'warn'); if (cfg.on) { check(false); loop(); } else clearTimeout(timer); });
    $('#gpb-iq-stash').on('click', () => { cfg.action = 'stash'; save(); paint(); });
    $('#gpb-iq-use').on('click', () => { cfg.action = 'use'; save(); paint(); });
    $('#gpb-iq-now').on('click', () => check(true));
    setInterval(paint, 15000);
    setTimeout(paint, 3000);
    if (cfg.on) setTimeout(() => { check(false); loop(); }, rand(10000, 20000));
});
