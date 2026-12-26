// Friends' tables in the browser: the link between the game (scripts/net.gd, through window.ykNet) and the other
// players, and the panel where a table is opened or joined.
// Messages go through public MQTT brokers over WebSocket, the same message to all of them, so a table keeps going if
// one of them is down; each message carries an id and is read once. A table's topic is its four-letter code.
// The game decides everything; this file only carries text and draws the panel.
{
  const BROKERS = (() => {
    const q = new URLSearchParams(location.search).get('broker');
    if (q && /^wss?:\/\/[\w.:-]+(\/[\w/.-]*)?$/.test(q)) return [q];
    return ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
  })();
  const ROOT = 'yalancikahvesi/v1/';
  const tag = Math.random().toString(36).slice(2, 10);
  let n = 0, topic = '', clients = [], inbox = [], ui = [], seen = new Map();
  const urlCode = (new URLSearchParams(location.search).get('oda') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);

  function connect() {
    if (clients.length || !window.mqtt) return;
    clients = BROKERS.map(url => {
      const c = mqtt.connect(url, { clientId: 'yk_' + tag + '_' + Math.random().toString(36).slice(2, 6),
        keepalive: 30, reconnectPeriod: 2000, connectTimeout: 8000, clean: true });
      c.on('connect', () => { if (topic) c.subscribe(topic); draw(); });
      c.on('close', draw);
      c.on('error', () => {});
      c.on('message', (t, buf) => {
        if (t !== topic) return;
        let w; try { w = JSON.parse(buf.toString()); } catch (e) { return; }
        if (!w || typeof w.i !== 'string' || typeof w.p !== 'string' || w.i.startsWith(tag + ':')) return;
        if (seen.has(w.i)) return;
        seen.set(w.i, Date.now());
        if (seen.size > 4000) { const cut = Date.now() - 120000; for (const [k, v] of seen) if (v < cut) seen.delete(k); }
        if (inbox.length < 2000) inbox.push(w.p);
      });
      return c;
    });
  }
  const linked = () => clients.filter(c => c.connected).length;

  window.ykNet = {
    join(code) {
      connect();
      const t = ROOT + String(code).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8);
      for (const c of clients) { if (topic) c.unsubscribe(topic); if (c.connected) c.subscribe(t); }
      topic = t; inbox = [];
    },
    leave() { for (const c of clients) if (topic) c.unsubscribe(topic); topic = ''; inbox = []; },
    send(s) {
      if (!topic || typeof s !== 'string' || s.length > 16000) return;
      const m = JSON.stringify({ i: tag + ':' + (++n), p: s });
      for (const c of clients) if (c.connected) c.publish(topic, m);
    },
    poll() {
      if (!inbox.length) return '';
      const a = inbox; inbox = [];
      return JSON.stringify(a);
    },
    hasInvite() { return urlCode.length === 4; },
    ui_poll() { if (!ui.length) return ''; const a = ui; ui = []; return JSON.stringify(a); },
    open() { connect(); panel.hidden = false; draw(); },
    close() { panel.hidden = true; },
    render(s) { try { state = JSON.parse(s); } catch (e) { return; } draw(); },
  };

  // ---------- the panel ----------
  let state = { phase: '', seats: [], modes: [], mode: 0, code: '', err: '' };
  const panel = document.createElement('div');
  panel.id = 'ykl';
  panel.hidden = true;
  panel.innerHTML = `<div class="box" role="dialog" aria-label="Arkadaşlarla oyna">
    <button class="x" id="ykl-x" aria-label="Kapat">✕</button>
    <h2>Arkadaşlarla oyna</h2>
    <div id="ykl-body"></div>
    <p class="net" id="ykl-net"></p></div>`;
  document.body.appendChild(panel);
  const body = panel.querySelector('#ykl-body'), net = panel.querySelector('#ykl-net');
  panel.querySelector('#ykl-x').onclick = () => { panel.hidden = true; };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const saved = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const keep = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  const link = () => location.origin + location.pathname + '?oda=' + state.code;
  const CH = [['patron', 'Patron'], ['dayi', 'Hacı Dayı'], ['kabadayi', 'Kabadayı'], ['lale', 'Diva Lale']];
  const chName = c => (CH.find(x => x[0] === c) || ['', ''])[1];
  let myCh = CH.some(x => x[0] === saved('ykChar')) ? saved('ykChar') : 'patron';
  // the four characters; in a room the ones other players took are greyed out
  function charsHtml(taken) {
    return '<div class="chars" role="radiogroup" aria-label="Karakterin">' + CH.map(([c, n]) => {
      const off = taken && taken.includes(c);
      return `<button class="ch${c === myCh ? ' on' : ''}" data-ch="${c}" role="radio" aria-checked="${c === myCh}" ${off ? 'disabled' : ''}>
        <img src="faces/${c}.png" alt=""><span>${n}</span></button>`;
    }).join('') + '</div>';
  }
  function wireChars(send) {
    for (const b of body.querySelectorAll('.ch')) b.onclick = () => {
      myCh = b.dataset.ch; keep('ykChar', myCh);
      for (const o of body.querySelectorAll('.ch')) { o.classList.toggle('on', o === b); o.setAttribute('aria-checked', o === b); }
      if (send) ui.push({ do: 'char', ch: myCh });
    };
  }
  let lastView = '';

  function seatsHtml() {
    return '<ol class="seats">' + [0, 1, 2, 3].map(g => {
      const s = state.seats[g];
      const face = s && s.ch ? `<img src="faces/${esc(s.ch)}.png" alt="">` : '';
      if (!s || !s.name) return `<li class="bot">${face}<div><b>Boş</b><span>${esc(s && s.bot ? s.bot : 'dayı')} oturur</span></div></li>`;
      return `<li>${face}<div><b>${esc(s.name)}</b><span>${esc(chName(s.ch))}${g === 0 ? ' · masa sahibi' : ''}${s.me ? ' · sen' : ''}</span></div></li>`;
    }).join('') + '</ol>';
  }
  function modesHtml(edit) {
    return '<div class="modes">' + (state.modes || []).map((m, k) =>
      `<button class="mode${k === state.mode ? ' on' : ''}" data-mode="${k}" ${edit ? '' : 'disabled'}><b>${esc(m.n)}</b><span>${esc(m.d)}</span></button>`).join('') + '</div>';
  }

  function draw() {
    if (panel.hidden) return;
    const L = linked();
    net.textContent = L ? 'Bağlantı hazır.' : 'Sunucuya bağlanıyor…';
    net.className = 'net' + (L ? ' ok' : '');
    const ph = state.phase;
    let view;
    if (ph === '') {
      view = 'start';
      if (lastView !== view) {
        body.innerHTML = `<label>Adın<input id="ykl-name" maxlength="14" autocomplete="nickname" placeholder="Masada görünecek ad"></label>
          <p class="lbl">Karakterin</p>${charsHtml(null)}
          <button class="gold" id="ykl-host">Masa kur</button>
          <div class="or"><span>ya da arkadaşının masasına otur</span></div>
          <div class="row"><input id="ykl-code" maxlength="4" placeholder="KOD" autocapitalize="characters" autocomplete="off" spellcheck="false">
          <button class="ivory" id="ykl-join">Katıl</button></div>
          <p class="err" id="ykl-err"></p>`;
        const nm = body.querySelector('#ykl-name'), cd = body.querySelector('#ykl-code');
        nm.value = saved('ykName');
        wireChars(false);
        cd.value = urlCode;
        cd.oninput = () => { cd.value = cd.value.toUpperCase().replace(/[^A-Z]/g, ''); };
        const name = () => {
          const v = nm.value.trim();
          if (!v) { body.querySelector('#ykl-err').textContent = 'Önce adını yaz.'; nm.focus(); return ''; }
          keep('ykName', v); return v;
        };
        body.querySelector('#ykl-host').onclick = () => { const v = name(); if (v) ui.push({ do: 'host', name: v, mode: 0, ch: myCh }); };
        body.querySelector('#ykl-join').onclick = () => {
          const v = name(); if (!v) return;
          if (cd.value.length !== 4) { body.querySelector('#ykl-err').textContent = 'Kod dört harf.'; cd.focus(); return; }
          ui.push({ do: 'join', code: cd.value, name: v, ch: myCh });
        };
      }
      body.querySelector('#ykl-err').textContent = state.err || '';
    } else if (ph === 'joining') {
      view = 'joining';
      body.innerHTML = `<p class="wait">${esc(state.code)} masası aranıyor…</p><button class="ivory" id="ykl-leave">Vazgeç</button>`;
    } else {
      view = 'room:' + JSON.stringify(state);
      if (lastView === view) return;
      const host = state.host, people = state.seats.filter(s => s && s.name).length;
      const mine = state.seats.find(s => s && s.me);
      if (mine && mine.ch) myCh = mine.ch;
      const taken = state.seats.filter(s => s && s.name && !s.me).map(s => s.ch);
      body.innerHTML = `<div class="code"><span>Masa kodu</span><b>${esc(state.code)}</b></div>
        ${host ? `<button class="ivory small" id="ykl-copy">Davet linkini kopyala</button>` : ''}
        ${seatsHtml()}
        ${ph !== 'play' ? `<p class="lbl">Karakterin</p>${charsHtml(taken)}` : ''}
        ${modesHtml(host)}
        ${host ? `<button class="gold" id="ykl-start" ${people < 2 ? 'disabled' : ''}>${people < 2 ? 'Arkadaşlarını bekle' : 'Başlat'}</button>`
               : `<p class="wait">${ph === 'play' ? 'Oyun sürüyor.' : 'Masa sahibi başlatınca oyun açılır.'}</p>`}
        <button class="ivory" id="ykl-leave">Masadan kalk</button>`;
      if (host) {
        body.querySelector('#ykl-copy').onclick = e => {
          const t = link(), b = e.currentTarget;
          (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(
            () => { b.textContent = 'Kopyalandı'; }, () => { b.textContent = t; });
        };
        body.querySelector('#ykl-start').onclick = () => ui.push({ do: 'start' });
        for (const b of body.querySelectorAll('.mode')) b.onclick = () => ui.push({ do: 'mode', mode: +b.dataset.mode });
      }
    }
    lastView = view;
    if (view.startsWith('room')) wireChars(true);
    const lv = body.querySelector('#ykl-leave');
    if (lv) lv.onclick = () => ui.push({ do: 'leave' });
  }
  setInterval(draw, 1000);
}

// ?fps in the address: frames a second and the graphics chip the browser draws with, top left, to find what is slow
if (new URLSearchParams(location.search).has('fps')) {
  let gpu = '?';
  try {
    const c = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    const e = c.getExtension('WEBGL_debug_renderer_info');
    gpu = String(c.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : c.RENDERER));
    const lose = c.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
  } catch (x) {}
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:6px;top:6px;z-index:60;padding:4px 8px;border-radius:6px;background:rgba(0,0,0,.75);color:#9fd88a;font:12px/1.3 monospace;pointer-events:none;max-width:70vw';
  document.body.appendChild(el);
  let n = 0, t0 = performance.now(), worst = 0, last = t0;
  (function f(now) {
    n++; worst = Math.max(worst, now - last); last = now;
    if (now - t0 >= 1000) {
      el.textContent = `FPS ${Math.round(n * 1000 / (now - t0))} · en uzun kare ${Math.round(worst)} ms · ${innerWidth}×${innerHeight}@${devicePixelRatio} · ${gpu}`;
      n = 0; t0 = now; worst = 0;
    }
    requestAnimationFrame(f);
  })(t0);
}
