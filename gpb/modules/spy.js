// GrepoBot Pro - Module: Spy (send a spy now or at a set server time)
// Game call (from your capture): ajaxPost town_info / spy { id: target town, espionage_iron: silver, town_id: sending town }
// Silver for spying comes from the sending town's cave: Town model attribute espionage_storage.
window.GPB.register('spy', function (ctx) {
    const { uw, $, Storage, Logger, isCaptchaActive, esc, addModule } = ctx;

    addModule({ tab: 'attack', tabLabel: '🗓 Attack', html: `
        <div class="gpb-module">
            <div class="gpb-module-header"><div class="gpb-module-name"><div class="gpb-status-dot" id="gpb-spy-dot"></div>Spy</div></div>
            <div class="gpb-module-body open">
                <div class="gpb-row"><span class="gpb-label">From town</span><select class="gpb-select" id="gpb-spy-from" style="width:150px;font-size:10px;"></select></div>
                <div id="gpb-spy-cave" style="font-size:9px;color:#6e7681;margin:-3px 0 5px;text-align:right;"></div>
                <div class="gpb-row"><span class="gpb-label">Target town ID</span><input class="gpb-input" id="gpb-spy-target" type="number" placeholder="12345" style="width:80px"></div>
                <div class="gpb-row"><span class="gpb-label" title="Taken from the sending town's cave. More silver than the target has in its cave = a successful spy.">Silver</span><input class="gpb-input" id="gpb-spy-iron" type="number" min="1" step="100" value="1000" style="width:80px"></div>
                <div class="gpb-row"><span class="gpb-label" title="Empty = send now. The time is when the spy leaves, not when it arrives.">Send at (server time)</span><input class="gpb-input" id="gpb-spy-time" type="text" placeholder="now" style="width:80px"></div>
                <div class="gpb-btn success" id="gpb-spy-send" style="width:100%;text-align:center;margin:2px 0;">Send spy</div>
                <div id="gpb-spy-list" style="font-size:10px;margin-top:4px;"></div>
            </div>
        </div>` });

    let list = Storage.load('spy_list', []).filter(s => !s.sent && s.at > Date.now() / 1000 - 5);
    const save = () => Storage.save('spy_list', list);
    const nowS = () => { try { return uw.Timestamp.server(); } catch (e) { return Math.floor(Date.now() / 1000); } };
    const off = () => { try { return uw.Timestamp.serverGMTOffset(); } catch (e) { return 0; } };
    const clock = (ts) => new Date((ts + off()) * 1000).toISOString().substr(11, 8);
    const townName = (id) => { try { return uw.ITowns.towns[id].getName(); } catch (e) { return '#' + id; } };
    const caveOf = (id) => { try { return parseInt(((uw.MM.getModels().Town || {})[id].attributes || {}).espionage_storage) || 0; } catch (e) { return null; } };
    const parseAt = (str) => {
        const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec((str || '').trim()); if (!m || +m[2] > 59 || +(m[3] || 0) > 59 || +m[1] > 23) return null;
        const now = nowS(), w = now + off(), dayStart = w - (((w % 86400) + 86400) % 86400) - off();
        let ts = dayStart + +m[1] * 3600 + +m[2] * 60 + +(m[3] || 0); if (ts <= now) ts += 86400; return ts;
    };

    const send = (s) => {
        if (isCaptchaActive()) { Logger.log('Spy', 'Captcha on screen, spy not sent', 'warn'); return; }
        const cave = caveOf(s.from);
        if (cave !== null && cave < s.iron) { Logger.log('Spy', `${townName(s.from)}: only ${cave} silver in the cave, ${s.iron} needed. Spy not sent.`, 'error'); return; }
        uw.gpAjax.ajaxPost('town_info', 'spy', { id: s.target, espionage_iron: s.iron, town_id: s.from });
        Logger.log('Spy', `${townName(s.from)} → #${s.target}: spy sent with ${s.iron} silver`, 'success');
    };

    const paint = () => {
        const $f = $('#gpb-spy-from'), cur = $f.val();
        if (!$f.find('option').length || $f.find('option').length !== Object.keys(uw.ITowns.towns || {}).length) {
            $f.html(Object.keys(uw.ITowns.towns || {}).map(id => `<option value="${esc(id)}">${esc(townName(id))}</option>`).join(''));
            if (cur) $f.val(cur); else { try { $f.val(String(uw.Game.townId)); } catch (e) {} }
        }
        const c = caveOf($f.val());
        $('#gpb-spy-cave').text(c === null ? '' : `Cave: ${c} silver for spying`);
        $('#gpb-spy-dot').attr('class', 'gpb-status-dot ' + (list.length ? 'warn' : ''));
        $('#gpb-spy-list').html(list.map(s => `<div class="gpb-schedule-item"><div>🕵 ${esc(townName(s.from))} → #${esc(s.target)} · ${s.iron} silver · at ${clock(s.at)} <span style="color:#ffd93d;" class="gpb-spy-cd" data-at="${s.at}"></span></div><span class="gpb-del gpb-spy-del" data-id="${esc(s.id)}">✕</span></div>`).join(''));
    };

    $('#gpb-spy-from').on('change', paint);
    $('#gpb-spy-send').on('click', () => {
        const from = parseInt($('#gpb-spy-from').val()), target = parseInt($('#gpb-spy-target').val()), iron = parseInt($('#gpb-spy-iron').val());
        if (!from || !target || !(iron > 0)) { Logger.log('Spy', 'Choose the town, the target town ID and the silver', 'error'); return; }
        const t = ($('#gpb-spy-time').val() || '').trim();
        const s = { id: Date.now() + '_' + Math.random().toString(36).slice(2, 5), from, target, iron };
        if (!t || /^now$/i.test(t)) { send(s); return; }
        const at = parseAt(t); if (!at) { Logger.log('Spy', 'Enter the time as HH:MM:SS (server time), or leave it empty to send now', 'error'); return; }
        s.at = at; list.push(s); save(); paint();
        Logger.log('Spy', `Scheduled: ${townName(from)} → #${target} with ${iron} silver at ${clock(at)}`, 'success');
    });
    $(document).on('click', '.gpb-spy-del', function () { const id = $(this).attr('data-id'); list = list.filter(s => s.id !== id); save(); paint(); });

    setInterval(() => {
        const now = nowS();
        const due = list.filter(s => s.at <= now);
        if (due.length) { list = list.filter(s => s.at > now); save(); for (const s of due) { if (now - s.at > 30) Logger.log('Spy', `Missed the send time for #${s.target} (page was closed?), not sent`, 'error'); else send(s); } paint(); }
        $('.gpb-spy-cd').each(function () { const left = +$(this).attr('data-at') - now; $(this).text(left > 0 ? `(in ${left >= 3600 ? Math.floor(left / 3600) + 'h ' : ''}${Math.floor(left % 3600 / 60)}m ${left % 60}s)` : ''); });
    }, 500);
    setInterval(paint, 15000);
    setTimeout(paint, 3000);
});
