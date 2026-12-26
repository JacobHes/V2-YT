// =============================================================
// Timer core shared by today.html: the storage, start/stop and the Daily
// auto-fill, copied verbatim from track.html so a session started on Today
// behaves exactly like one started on the Timer page (same keys, same
// mirror guard, same calendar post). If you change one, change both.
// Exposes window.TrackCore. Holds no UI.
// =============================================================
(function () {
  'use strict';
  const TZ = 'Europe/Prague';
  function loadJSON(k, f) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? f : v; } catch (e) { return f; } }
  function saveJSON(k, v) { localStorage.setItem(k, JSON.stringify(v)); }

  function dayKeyOf(ms) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  }
  function todayKey() { return dayKeyOf(Date.now()); }
  function shiftKey(key, days) {
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(y, m - 1, d); dt.setDate(dt.getDate() + days);
    const yy = dt.getFullYear(), mm = String(dt.getMonth() + 1).padStart(2, '0'), dd = String(dt.getDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  }

  // ---- projects -------------------------------------------------
  // map: { daily?: <daily field>, d30?: <DISCIPLINED30 habit key> }
  const DEFAULT_PROJECTS = [
    // One work project. Its id stays 'deepwork' so sessions logged before the
    // rename keep their history and their Deep Work mapping in DISCIPLINED30.
    { id: 'deepwork',   name: 'Work',       color: '#6BE3A4', map: { d30: 'deep' } },
    { id: 'studying',   name: 'Studying',   color: '#7DD3FC', map: { daily: 'studying', d30: 'study' } },
    { id: 'planning',   name: 'Planning',   color: '#A78BFA', map: {} },
    { id: 'journaling', name: 'Journaling', color: '#F472B6', map: {} },
    { id: 'meditation', name: 'Meditation', color: '#60A5FA', map: { daily: 'meditation', d30: 'meditate' } },
    { id: 'gym',        name: 'Gym',        color: '#FB923C', map: { daily: 'gym', d30: 'workout' } },
    { id: 'mindset',    name: 'Mindset',    color: '#34D399', map: {} },
    { id: 'cardio',     name: 'Cardio',     color: '#FF6B6B', map: {} }
  ];
  // Pure read. The defaults are written only by ensureDefaultProjects(), from
  // onReady, once the cloud has been merged and still has no projects.
  function getProjects() {
    const p = loadJSON('toggl:projects', null);
    return Array.isArray(p) ? p : [];
  }
  function ensureDefaultProjects() {
    const p = loadJSON('toggl:projects', null);
    if (Array.isArray(p) && p.length) return false;
    saveJSON('toggl:projects', DEFAULT_PROJECTS.slice());
    return true;
  }
  function projById(id) { return getProjects().find(function (p) { return p.id === id; }) || null; }
  function slug(name) {
    const base = (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '') || 'proj';
    const ids = getProjects().map(function (p) { return p.id; });
    let id = base, n = 2;
    while (ids.indexOf(id) !== -1) { id = base + n; n++; }
    return id;
  }

  // ---- day sessions ---------------------------------------------
  function getSessions(key) { const a = loadJSON('toggl:day:' + key, []); return Array.isArray(a) ? a : []; }
  function setSessions(key, arr) {
    if (arr && arr.length) saveJSON('toggl:day:' + key, arr);
    else localStorage.removeItem('toggl:day:' + key);
  }
  let seqCounter = 0;
  function seq() { seqCounter++; return Date.now().toString(36) + '-' + seqCounter; }

  // ---- time formatting ------------------------------------------
  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }
  function fmtHM(sec) {
    const mins = Math.round(sec / 60);
    const h = Math.floor(mins / 60), m = mins % 60;
    return h > 0 ? (h + ':' + String(m).padStart(2, '0')) : (m + 'm');
  }
  function fmtTime(ms) {
    return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
  }

  // ============================================================
  //  RUNNING TIMER  (wall-clock: only startedAt is stored, elapsed
  //  is computed — so it keeps counting if you close the tab/phone)
  // ============================================================
  function getRunning() { return loadJSON('toggl:running', null); }
  function startProject(id) {
    if (getRunning()) stopRunning();          // switching = stop current, start new
    saveJSON('toggl:running', { projectId: id, startedAt: Date.now() });
  }
  function stopRunning() {
    const run = getRunning();
    localStorage.removeItem('toggl:running');
    if (!run) return null;
    const end = Date.now();
    const sec = Math.round((end - run.startedAt) / 1000);
    if (sec >= 1) {
      const key = dayKeyOf(run.startedAt);
      const arr = getSessions(key);
      // A running timer that came back from cloud sync would otherwise be
      // stopped twice and logged twice. Same project + same start = same session.
      const dup = arr.some(function (x) {
        return x.projectId === run.projectId && x.start === run.startedAt;
      });
      if (!dup) {
        arr.push({ id: seq(), projectId: run.projectId, start: run.startedAt, end: end, sec: sec });
        setSessions(key, arr);
        syncDailyFor(key);
        const proj = projById(run.projectId);
        postToCalendar(proj ? proj.name : 'Tracked', run.startedAt, end);
      }
    }
    return run;
  }

  // ---- Google Calendar (optional, via a personal Apps Script URL) -----
  // Stored under a NON-synced key so the webhook URL never leaves the device.
  function getGcalUrl() { return (localStorage.getItem('gcalUrl') || '').trim(); }
  function postToCalendar(title, startMs, endMs) {
    const url = getGcalUrl();
    if (!url) return;
    // no-cors fire-and-forget: Apps Script runs doPost, we don't read the reply.
    try {
      fetch(url, {
        method: 'POST', mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ title: title, start: startMs, end: endMs })
      });
    } catch (e) {}
  }

  function totalsFor(keys) {
    const map = {}; let total = 0;
    keys.forEach(function (k) {
      getSessions(k).forEach(function (s) {
        map[s.projectId] = (map[s.projectId] || 0) + s.sec; total += s.sec;
      });
    });
    return { map: map, total: total };
  }

  // ============================================================
  //  AUTO-FILL INTO THE DAILY TRACKER (shared 'daily:' record)
  //  Mirror-guarded: we only overwrite a Daily field when it is
  //  empty or still holds the value Track wrote last time, so a
  //  manual edit in daily.html is never clobbered.
  // ============================================================
  function syncDailyFor(key) {
    const totals = totalsFor([key]).map;          // seconds per projectId
    const dailyMin = {}; const d30Min = {};
    getProjects().forEach(function (p) {
      const sec = totals[p.id] || 0; if (!p.map) return;
      const min = Math.round(sec / 60);
      if (p.map.daily) dailyMin[p.map.daily] = (dailyMin[p.map.daily] || 0) + min;
      if (p.map.d30)   d30Min[p.map.d30]     = (d30Min[p.map.d30] || 0) + min;
    });

    // Merge into the record as it is in storage NOW, and touch only the fields
    // Track owns (its mapped daily fields and d30 minutes). Everything else in
    // the record belongs to daily.html and is carried over untouched.
    const dayRec = loadJSON('daily:' + key, {});
    const mirror = loadJSON('toggl:mirror:' + key, { daily: {}, d30: {} });
    mirror.daily = mirror.daily || {}; mirror.d30 = mirror.d30 || {};
    const hadD30 = !!dayRec.d30;
    dayRec.d30 = dayRec.d30 || {};
    let changed = false;
    function setF(obj, f, v) { if (obj[f] !== v) { obj[f] = v; changed = true; } }
    function delF(obj, f) { if (Object.prototype.hasOwnProperty.call(obj, f)) { delete obj[f]; changed = true; } }

    // daily.* fields are stored as strings (matching daily.html inputs)
    Object.keys(Object.assign({}, dailyMin, mirror.daily)).forEach(function (f) {
      const min = dailyMin[f] || 0;
      const prev = mirror.daily[f];
      const cur = dayRec[f];
      const curEmpty = (cur == null || cur === '');
      const ownedByTrack = (prev != null && String(cur) === String(prev));
      if (min > 0) {
        if (curEmpty || ownedByTrack) setF(dayRec, f, String(min));
        mirror.daily[f] = min;
      } else {
        if (ownedByTrack) delF(dayRec, f);
        delete mirror.daily[f];
      }
    });

    // d30.* values are numbers; daily.html auto-completes the habit at >= 10 min
    Object.keys(Object.assign({}, d30Min, mirror.d30)).forEach(function (k) {
      const min = d30Min[k] || 0;
      const prev = mirror.d30[k];
      const cur = dayRec.d30[k];
      const curEmpty = (cur == null || cur === '' || cur === 0);
      const ownedByTrack = (prev != null && Number(cur) === Number(prev));
      if (min > 0) {
        if (curEmpty || ownedByTrack) setF(dayRec.d30, k, min);
        mirror.d30[k] = min;
      } else {
        if (ownedByTrack) delF(dayRec.d30, k);
        delete mirror.d30[k];
      }
    });

    if (Object.keys(dayRec.d30).length === 0) { delete dayRec.d30; if (hadD30) changed = true; }

    // Persist only when one of Track's fields changed, and never remove the
    // whole record: removing the key would also delete fields Track does not
    // own (including ones another device added that have not arrived yet).
    // A record Track empties stays as {} and daily.html's history skips it.
    if (changed) saveJSON('daily:' + key, dayRec);

    if (Object.keys(mirror.daily).length === 0 && Object.keys(mirror.d30).length === 0) localStorage.removeItem('toggl:mirror:' + key);
    else saveJSON('toggl:mirror:' + key, mirror);
  }

  window.TrackCore = {
    TZ: TZ, loadJSON: loadJSON, saveJSON: saveJSON, todayKey: todayKey, dayKeyOf: dayKeyOf, shiftKey: shiftKey,
    getProjects: getProjects, ensureDefaultProjects: ensureDefaultProjects, projById: projById,
    getSessions: getSessions, getRunning: getRunning, startProject: startProject, stopRunning: stopRunning,
    totalsFor: totalsFor, syncDailyFor: syncDailyFor, fmtClock: fmtClock, fmtHM: fmtHM, fmtTime: fmtTime
  };
})();
