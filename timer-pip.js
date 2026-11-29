// =============================================================
// Floating timer: the Timer in a small always-on-top window, using Chrome's
// Document Picture-in-Picture. The window stays above other apps and sites,
// can be moved and resized (the clock grows with it), and drives the page's
// own start and stop through window.TrackTimer, so sessions and the Daily
// auto-fill behave exactly as on the page.
//
// The Timer tab has to stay open (it can sit in the background). Chrome and
// Edge on desktop only; elsewhere the button stays hidden.
// =============================================================
(function () {
  'use strict';
  const btn = document.getElementById('timerFloat');
  if (!btn) return;
  if (!('documentPictureInPicture' in window)) { btn.hidden = true; return; }
  btn.hidden = false;

  const CSS = `
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; }
    body {
      background: #0A0A0B; color: #F4F4F6;
      font-family: "Helvetica Neue", Helvetica, Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
      -webkit-font-smoothing: antialiased; overflow: hidden;
    }
    .pip { height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 2.5vh; padding: 5vh 6vw; }
    .pip-head { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: clamp(11px, 3.6vw, 18px); font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; }
    .pip-dot { width: 0.7em; height: 0.7em; border-radius: 50%; flex: 0 0 auto; background: #4A4D55; }
    .pip-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pip-since { margin-left: auto; font-weight: 500; letter-spacing: 0.04em; text-transform: none; color: rgba(244, 244, 246, 0.55); white-space: nowrap; }
    .pip-clock { font-weight: 700; line-height: 1; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; font-size: min(21vw, 36vh); white-space: nowrap; }
    .pip.idle .pip-clock { color: rgba(244, 244, 246, 0.35); }
    .pip-rule { width: 2.4em; height: 2px; background: #E1B839; font-size: clamp(11px, 3.6vw, 18px); }
    .pip-actions { display: flex; gap: 8px; }
    .pip-stop {
      border: 0; border-radius: 999px; padding: 0.55em 1.4em;
      background: #E1B839; color: #0A0A0B;
      font-family: inherit; font-weight: 700; font-size: clamp(12px, 3.6vw, 18px); line-height: 1; letter-spacing: 0.06em; cursor: pointer;
    }
    .pip-stop:hover { background: #F0C84A; }
    .pip.idle .pip-stop { display: none; }
    .pip-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .pip-chip {
      display: inline-flex; align-items: center; gap: 6px;
      border: 1px solid #2A2C32; border-radius: 999px; padding: 6px 11px;
      background: #17181B; color: #F4F4F6;
      font-family: inherit; font-weight: 600; font-size: clamp(11px, 3vw, 14px); line-height: 1; cursor: pointer;
    }
    .pip-chip:hover { border-color: #4A4D55; }
    .pip-chip.on { border-color: #E1B839; }
    .pip-chip i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
    .pip-hint { font-size: clamp(11px, 3vw, 13px); color: rgba(244, 244, 246, 0.55); }
    button:focus-visible { outline: 2px solid #E1B839; outline-offset: 2px; }
    /* A small window keeps to the clock and Stop while something runs; when
       nothing runs, the projects stay as one scrollable row so you can start. */
    @media (max-height: 230px) {
      .pip-hint, .pip-rule { display: none; }
      .pip:not(.idle) .pip-chips { display: none; }
      .pip-chips { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding-bottom: 2px; }
      .pip-chips::-webkit-scrollbar { display: none; }
      .pip-chip { flex: 0 0 auto; }
    }
  `;

  let pip = null, lastSig = '', ui = null;

  function build(doc) {
    const style = doc.createElement('style'); style.textContent = CSS; doc.head.appendChild(style);
    doc.title = 'Timer';
    doc.body.innerHTML =
      '<div class="pip idle">'
      + '<div class="pip-head"><span class="pip-dot"></span><span class="pip-name">Nothing running</span><span class="pip-since"></span></div>'
      + '<div class="pip-clock">0:00:00</div>'
      + '<div class="pip-rule"></div>'
      + '<div class="pip-actions"><button class="pip-stop" type="button">Stop</button></div>'
      + '<div class="pip-hint">Pick a project to start</div>'
      + '<div class="pip-chips"></div>'
      + '</div>';
    const q = (s) => doc.querySelector(s);
    ui = { root: q('.pip'), dot: q('.pip-dot'), name: q('.pip-name'), since: q('.pip-since'), clock: q('.pip-clock'), stop: q('.pip-stop'), hint: q('.pip-hint'), chips: q('.pip-chips') };
    ui.stop.addEventListener('click', () => { window.TrackTimer.stop(); lastSig = ''; tick(); });
    ui.chips.addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]'); if (!b) return;
      const T = window.TrackTimer, run = T.running();
      if (run && run.projectId === b.dataset.id) T.stop(); else T.start(b.dataset.id);
      lastSig = ''; tick();
    });
  }

  function paintState(run, projects) {
    const doc = pip.document;
    const p = run ? (projects.find((x) => x.id === run.projectId) || { name: 'Unknown', color: '#4A4D55' }) : null;
    ui.root.classList.toggle('idle', !run);
    ui.name.textContent = p ? p.name : 'Nothing running';
    ui.dot.style.background = p ? p.color : '#4A4D55';
    ui.since.textContent = run ? 'since ' + window.TrackTimer.fmtTime(run.startedAt) : '';
    ui.hint.textContent = run ? 'Switch project' : 'Pick a project to start';
    ui.chips.innerHTML = '';
    projects.forEach((x) => {
      const b = doc.createElement('button');
      b.type = 'button'; b.className = 'pip-chip' + (run && run.projectId === x.id ? ' on' : ''); b.dataset.id = x.id;
      const i = doc.createElement('i'); i.style.background = x.color;
      b.append(i, doc.createTextNode(x.name));
      ui.chips.appendChild(b);
    });
  }

  function tick() {
    const T = window.TrackTimer;
    if (!pip || !ui || !T) return;
    const run = T.running(), projects = T.projects();
    const sig = JSON.stringify([run, projects.map((x) => [x.id, x.name, x.color])]);
    if (sig !== lastSig) { lastSig = sig; paintState(run, projects); }
    ui.clock.textContent = run ? T.fmtClock((Date.now() - run.startedAt) / 1000) : '0:00:00';
  }

  function setLabel() { btn.textContent = pip ? 'Close floating timer' : 'Pop out'; btn.setAttribute('aria-pressed', String(!!pip)); }

  btn.addEventListener('click', async () => {
    if (pip) { pip.close(); return; }
    try {
      pip = await window.documentPictureInPicture.requestWindow({ width: 340, height: 230 });
    } catch (e) { pip = null; return; }
    lastSig = '';
    build(pip.document);
    tick();
    // Ticks run in the floating window, which is always visible, so they are
    // not slowed down while the Timer tab sits in the background.
    pip.setInterval(tick, 1000);
    pip.addEventListener('pagehide', () => { pip = null; ui = null; setLabel(); });
    setLabel();
  });
  setLabel();
})();
