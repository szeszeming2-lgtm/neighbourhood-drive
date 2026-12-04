// React interface (htm templates, no build step).
import React, { useState, useEffect, useRef, useCallback } from 'react';
import htm from 'htm';
import { suggestPlaces, geocode, reverseGeocode, MapDataError } from '../geo/geo.js';
import { ALL_VEHICLES as VEHICLES } from '../vehicle/others.js';
import { QUALITY, suggestedQuality, isTouchDevice } from '../game/quality.js';
import { WEATHER } from '../env/environment.js';
import { CarPreview } from './preview.js';
import { clamp } from '../util.js';
import { HOSTED, hostSend, takeHandoff, validPlace } from './host.js';

const html = htm.bind(React.createElement);

// ---------- storage (settings always; recent places only when the user opts in) ----------
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v ? JSON.parse(v) : d;
    } catch (e) {
      return d;
    }
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ }
  },
  del(k) {
    try { localStorage.removeItem(k); } catch (e) { /* ignore */ }
  },
};
// Photorealistic 3D keys: kept only in this browser's storage and sent only to Google / Cesium.
const PR_LABEL = { google: 'Google Maps API key', ion: 'Cesium ion token' };
// Keys from site-config.js. On GitHub Pages: a Cesium ion token the website owner shares with every
// visitor. Inside REALITY AI: the user's own keys from REALITY AI's Settings → API keys (the only place
// keys are managed there, so keys saved in this game's own storage are ignored).
const siteStr = (k) => (typeof (window.ND_SITE || {})[k] === 'string' ? window.ND_SITE[k].trim() : '');
const SITE_ION = siteStr('ionToken');
const SITE_GOOGLE = HOSTED ? siteStr('googleKey') : '';
const SITE_PROV = SITE_ION ? 'ion' : SITE_GOOGLE ? 'google' : null;
const prKeys = {
  // the visitor's own key, else the site's one
  get(p) {
    return prKeys.own(p) || (p === 'ion' ? SITE_ION : p === 'google' ? SITE_GOOGLE : '');
  },
  own(p) {
    if (HOSTED) return '';
    try { return (p && p !== 'off' && localStorage.getItem('nd.prkey.' + p)) || ''; } catch (e) { return ''; }
  },
  // the website owner's shared token (never in REALITY AI: there the keys are the user's own)
  shared(p) {
    return !HOSTED && p === 'ion' && !!SITE_ION && !prKeys.own(p);
  },
  set(p, v) {
    try { v ? localStorage.setItem('nd.prkey.' + p, v) : localStorage.removeItem('nd.prkey.' + p); } catch (e) { /* private mode */ }
  },
};
const DEFAULTS = {
  quality: suggestedQuality(), vehicle: 'sedan', color: null, traffic: 1, peds: true, terrain: true, imagery: true, fillHouses: true, units: 'auto',
  weather: 'clear', startHour: 'day', cycle: true, steering: 'wheel', season: 'summer', volume: 0.8, photoreal: SITE_PROV || 'off', prClean: false, prHybrid: false,
};
const COLOURS = ['#b3121a', '#e9e9e6', '#151517', '#9aa1a8', '#2f6fb0', '#1f3d2b', '#f2b705', '#e66a1f', '#5b2a86', '#7d8b6a', '#c9b48f', '#0e8f8a'];
const SAMPLES = [
  { label: 'Suburban California', main: 'Crescent Park, Palo Alto', sub: 'California, United States', area: 'Crescent Park', lat: 37.45227, lon: -122.14537, cc: 'US' },
  { label: 'London terraces', main: 'Notting Hill, London', sub: 'England, United Kingdom', area: 'Notting Hill', lat: 51.51296, lon: -0.20232, cc: 'GB' },
  { label: 'Sydney inner suburb', main: 'Paddington, Sydney', sub: 'New South Wales, Australia', area: 'Paddington', lat: -33.88474, lon: 151.22907, cc: 'AU' },
];

const KIND_LABEL = { heli: 'Flies', boat: 'On water', bike: '2 wheels' };
const vehInfo = (v) => (v.kind ? KIND_LABEL[v.kind] + ' · ' : '') + `${v.powerKW} kW` + (v.drive ? ' · ' + v.drive.toUpperCase() : '') + ` · ${(v.mass / 1000).toFixed(2)} t`;
const Icon = ({ d, size = 22 }) => html`<svg width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d.map((p, i) => html`<path key=${i} d=${p} />`)}</svg>`;
const I = {
  pin: ['M12 21s-7-6.2-7-11a7 7 0 1 1 14 0c0 4.8-7 11-7 11z', 'M12 10.5a2 2 0 1 0 0-.01'],
  search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M21 21l-4.3-4.3'],
  locate: ['M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3', 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  camera: ['M3 8h4l2-3h6l2 3h4v11H3z', 'M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  pause: ['M8 5v14', 'M16 5v14'],
  map: ['M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z', 'M9 4v14', 'M15 6v14'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  horn: ['M4 10v4h3l5 4V6L7 10z', 'M16 9a4 4 0 0 1 0 6', 'M19 6a8 8 0 0 1 0 12'],
  reset: ['M4 4v6h6', 'M20 12a8 8 0 1 1-2.3-5.7L20 8'],
  light: ['M9 18h6', 'M10 21h4', 'M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z'],
  layers: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'],
  phone: ['M7 2h10v20H7z', 'M11 18h2'],
  x: ['M18 6L6 18', 'M6 6l12 12'],
  globe: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3 12h18', 'M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z'],
  car: ['M5 16h14', 'M6 16l1.5-5h9L18 16', 'M7.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'M16.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z'],
};

export function App() {
  const [settings, setSettingsRaw] = useState(() => {
    const s = { ...DEFAULTS, ...store.get('nd.settings.v1', {}) };
    // Google's 3D is shown exactly as Google makes it unless someone turns the extras on again
    if (!store.get('nd.pr.exact.v1', false)) {
      s.prClean = false;
      s.prHybrid = false;
      store.set('nd.pr.exact.v1', true);
      store.set('nd.settings.v1', s);
    }
    // the first time a shared token appears, switch photorealistic 3D on once (visitors can turn it off)
    if (SITE_PROV && !store.get('nd.site.' + SITE_PROV + '.on', false)) {
      if (!s.photoreal || s.photoreal === 'off') s.photoreal = SITE_PROV;
      store.set('nd.site.' + SITE_PROV + '.on', true);
    }
    return s;
  });
  const setSettings = (patch) => setSettingsRaw((s) => {
    const n = { ...s, ...patch };
    store.set('nd.settings.v1', n);
    return n;
  });
  const [screen, setScreen] = useState('home');
  const [place, setPlace] = useState(null);
  const [status, setStatus] = useState({ step: 'geocode', detail: '' });
  const [error, setError] = useState(null);
  const [stats, setStats] = useState(null);
  const [overlay, setOverlay] = useState(null);
  const [rotatePaused, setRotatePaused] = useState(false);
  const stageRef = useRef(null);
  const gameRef = useRef(null);
  const abortRef = useRef(null);
  const [touch] = useState(isTouchDevice);
  const [portrait, setPortrait] = useState(() => window.innerHeight > window.innerWidth);

  useEffect(() => {
    const f = () => setPortrait(window.innerHeight > window.innerWidth);
    window.addEventListener('resize', f);
    window.addEventListener('orientationchange', f);
    return () => {
      window.removeEventListener('resize', f);
      window.removeEventListener('orientationchange', f);
    };
  }, []);

  const teardown = useCallback(() => {
    abortRef.current?.abort();
    if (gameRef.current) {
      gameRef.current.dispose();
      gameRef.current = null;
    }
  }, []);

  const explore = useCallback(async (p) => {
    teardown();
    setPlace(p);
    setError(null);
    setOverlay(null);
    setScreen('loading');
    setStatus({ step: 'data', detail: 'Contacting OpenStreetMap…' });
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const { Game } = await import('../game/game.js');
      const prKey = prKeys.get(settings.photoreal);
      const g = new Game(stageRef.current, { quality: settings.quality, vehicle: settings.vehicle, color: settings.color || VEHICLES[settings.vehicle].color, settings, prKey, prShared: prKeys.shared(settings.photoreal) });
      gameRef.current = g;
      if (window.__nd) window.__nd.game = g; // test hook
      g.on('error', (e) => { setError(e); setScreen('error'); });
      const st = await g.load(p, (s) => !ac.signal.aborted && setStatus(s), ac.signal);
      if (ac.signal.aborted) return;
      setStats(g.mapStats());
      setScreen('ready');
    } catch (e) {
      if (ac.signal.aborted || e.name === 'AbortError') return;
      console.error(e);
      teardown();
      setError({ message: e.message || String(e), code: e.code || (e instanceof MapDataError ? 'busy' : 'unknown') });
      setScreen('error');
    }
  }, [settings, teardown]);

  const startDriving = useCallback(async () => {
    const g = gameRef.current;
    if (!g) return;
    if (touch) {
      try {
        const el = document.documentElement;
        if (!document.fullscreenElement && el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
      } catch (e) { /* not supported (iPhone) */ }
      try { await screen.orientation?.lock?.('landscape'); } catch (e) { /* not supported */ }
    }
    g.start();
    setScreen('playing');
  }, [touch]);

  const exitToMenu = useCallback(() => {
    teardown();
    setOverlay(null);
    setScreen('home');
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }, [teardown]);

  // Inside REALITY AI: drive the place it hands over (its map pin or the map centre).
  const hostDrive = useCallback(async (raw) => {
    const p = validPlace(raw);
    if (!p) return;
    teardown();
    setOverlay(null);
    setPlace({ label: p.main || 'Selected spot', main: p.main || 'Selected spot', sub: p.sub, area: '', lat: p.lat, lon: p.lon, cc: '' });
    setStatus({ step: 'data', detail: 'Finding the place…' });
    setScreen('loading');
    let full = await reverseGeocode(p.lat, p.lon).catch(() => null);
    full = full || { label: '', main: '', sub: '', area: '', cc: '', kind: '' };
    // keep REALITY AI's name for the spot; the reverse lookup adds the country (which side of the road)
    explore({ ...full, lat: p.lat, lon: p.lon, main: p.main || full.main, sub: p.sub || full.sub, label: p.main ? [p.main, p.sub].filter(Boolean).join(', ') : full.label });
  }, [explore, teardown]);
  const hostDriveRef = useRef(hostDrive);
  hostDriveRef.current = hostDrive;
  useEffect(() => {
    if (!HOSTED) return;
    window.__ndHost = { drive: (p) => hostDriveRef.current(p) };
    const p = takeHandoff();
    if (p) hostDriveRef.current(p);
    hostSend('ready');
    return () => { delete window.__ndHost; };
  }, []);

  // keep the "ready" numbers fresh while surrounding areas stream in
  useEffect(() => {
    if (screen !== 'ready') return;
    const t = setInterval(() => gameRef.current && setStats(gameRef.current.mapStats()), 1000);
    return () => clearInterval(t);
  }, [screen]);
  // pause handling
  useEffect(() => {
    const g = gameRef.current;
    if (!g || screen !== 'playing') return;
    const offs = [
      g.on('request-pause', () => setOverlay((o) => (o === 'pause' ? null : 'pause'))),
      g.on('request-map', () => setOverlay((o) => (o === 'map' ? null : 'map'))),
      g.on('request-earth', () => setOverlay((o) => (o ? o : 'earth'))),
    ];
    return () => offs.forEach((f) => f());
  }, [screen]);
  useEffect(() => {
    const g = gameRef.current;
    if (!g || screen !== 'playing') return;
    const needRotate = touch && portrait;
    g.setPaused(!!overlay || needRotate);
    setRotatePaused(needRotate);
  }, [overlay, portrait, screen, touch]);
  useEffect(() => {
    const vis = () => {
      const g = gameRef.current;
      if (!g || screen !== 'playing') return;
      if (document.hidden) { g.setPaused(true); setOverlay('pause'); }
    };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [screen]);

  return html`
    <div className=${'app screen-' + screen + (touch ? ' is-touch' : '')}>
      <div className="stage" ref=${stageRef}></div>
      ${screen === 'home' && html`<${Home} settings=${settings} setSettings=${setSettings} onExplore=${explore} />`}
      ${screen === 'loading' && html`<${Loading} place=${place} status=${status} onCancel=${exitToMenu} />`}
      ${screen === 'ready' && html`<${Ready} place=${place} stats=${stats} touch=${touch} portrait=${portrait} onStart=${startDriving} onBack=${exitToMenu} />`}
      ${screen === 'playing' && gameRef.current && overlay !== 'earth' && html`<${Hud} game=${gameRef.current} touch=${touch} settings=${settings} onPause=${() => setOverlay('pause')} onMap=${() => setOverlay('map')} onEarth=${() => setOverlay('earth')} />`}
      ${screen === 'playing' && gameRef.current && overlay === 'earth' && html`<${EarthPanel} game=${gameRef.current} touch=${touch} onClose=${() => setOverlay(null)} onGo=${(p) => explore(p)} />`}
      ${screen === 'playing' && touch && gameRef.current && !overlay && html`<${TouchControls} game=${gameRef.current} mode=${settings.steering} />`}
      ${screen === 'playing' && overlay === 'pause' && html`<${PauseMenu} game=${gameRef.current} settings=${settings} setSettings=${setSettings} stats=${stats} onResume=${() => setOverlay(null)} onMap=${() => setOverlay('map')} onExit=${exitToMenu} />`}
      ${screen === 'playing' && overlay === 'map' && html`<${FullMap} game=${gameRef.current} onClose=${() => setOverlay(null)} />`}
      ${screen === 'playing' && rotatePaused && html`<${RotatePrompt} />`}
      ${screen === 'error' && html`<${ErrorScreen} error=${error} onRetry=${() => place && explore(place)} onBack=${exitToMenu} />`}
    </div>`;
}

// ================= HOME =================
function Home({ settings, setSettings, onExplore }) {
  const [q, setQ] = useState('');
  const [sugg, setSugg] = useState([]);
  const [sel, setSel] = useState(null);
  const [hi, setHi] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState(false);
  const [saveRecents, setSaveRecents] = useState(() => store.get('nd.saveRecents', false));
  const [recents, setRecents] = useState(() => (store.get('nd.saveRecents', false) ? store.get('nd.recents.v1', []) : []));
  const acRef = useRef(null);
  const tRef = useRef(null);

  useEffect(() => {
    clearTimeout(tRef.current);
    if (sel && sel.label === q) return;
    setSel(null);
    if (q.trim().length < 3) { setSugg([]); return; }
    tRef.current = setTimeout(async () => {
      acRef.current?.abort();
      const ac = new AbortController();
      acRef.current = ac;
      try {
        const r = await suggestPlaces(q.trim(), ac.signal);
        if (!ac.signal.aborted) { setSugg(r); setHi(-1); setOpen(true); }
      } catch (e) {
        if (!ac.signal.aborted) setSugg([]);
      }
    }, 320);
    return () => clearTimeout(tRef.current);
  }, [q]);

  const remember = (p) => {
    if (!saveRecents) return;
    const item = { main: p.main, sub: p.sub, label: p.label, area: p.area, lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), cc: p.cc };
    const next = [item, ...recents.filter((r) => Math.abs(r.lat - item.lat) > 1e-4 || Math.abs(r.lon - item.lon) > 1e-4)].slice(0, 6);
    setRecents(next);
    store.set('nd.recents.v1', next);
  };
  const go = (p) => {
    remember(p);
    onExplore(p);
  };
  const submit = async (e) => {
    e?.preventDefault();
    setMsg('');
    if (hi >= 0 && sugg[hi]) return go(sugg[hi]);
    if (sel) return go(sel);
    const text = q.trim();
    if (text.length < 3) { setMsg('Type an address, street or suburb first.'); return; }
    setBusy(true);
    try {
      const p = await geocode(text);
      if (!p) { setMsg("We couldn't find that address. Try adding the suburb, city or postcode."); return; }
      go(p);
    } catch (err) {
      setMsg(err.message || 'Search failed. Check your connection.');
    } finally {
      setBusy(false);
    }
  };
  const pick = (p) => {
    setSel(p);
    setQ(p.label);
    setOpen(false);
    setSugg([]);
  };
  const locate = () => {
    setMsg('');
    if (!navigator.geolocation) { setMsg('This browser cannot share your location.'); return; }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const p = await reverseGeocode(pos.coords.latitude, pos.coords.longitude);
          go(p);
        } finally {
          setBusy(false);
        }
      },
      (err) => {
        setBusy(false);
        setMsg(err.code === 1 ? 'Location permission was declined. You can type an address instead.' : 'Could not get your location. Try typing an address.');
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 }
    );
  };
  const onKey = (e) => {
    if (!open || !sugg.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(sugg.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(-1, h - 1)); }
    else if (e.key === 'Escape') setOpen(false);
  };
  const toggleRecents = (on) => {
    setSaveRecents(on);
    store.set('nd.saveRecents', on);
    if (!on) { store.del('nd.recents.v1'); setRecents([]); }
  };
  const removeRecent = (r) => {
    const next = recents.filter((x) => x !== r);
    setRecents(next);
    store.set('nd.recents.v1', next);
  };

  return html`
    <div className="home">
      <div className="home-bg"><div className="grid"></div><div className="glow"></div></div>
      <header className="brand">
        <div className="logo"><span className="logo-mark"></span>Neighbourhood<b>Drive</b></div>
        ${HOSTED ? html`<button className="btn small" onClick=${() => hostSend('close')}><${Icon} d=${I.map} size=${16} /> Back to the map</button>` : html`<div className="tag">Virtual driving simulator</div>`}
      </header>
      <section className="hero">
        <h1>Drive your own streets.</h1>
        <p>Enter an address. We build the real roads, junctions and buildings around it from OpenStreetMap — then you take the wheel.</p>
        <form className="search" onSubmit=${submit} role="search">
          <div className="search-row">
            <span className="search-ic"><${Icon} d=${I.search} /></span>
            <input aria-label="Address" autoComplete="off" spellCheck="false" placeholder="Enter your address..." value=${q}
              onInput=${(e) => { setQ(e.target.value); setOpen(true); }} onKeyDown=${onKey} onFocus=${() => setOpen(true)} onBlur=${() => setTimeout(() => setOpen(false), 180)} />
            ${q && html`<button type="button" className="clear" aria-label="Clear" onClick=${() => { setQ(''); setSel(null); setSugg([]); }}><${Icon} d=${I.x} size=${18} /></button>`}
          </div>
          ${open && sugg.length > 0 && html`
            <ul className="sugg" role="listbox">
              ${sugg.map((s, i) => html`<li key=${i} role="option" aria-selected=${i === hi} className=${i === hi ? 'hi' : ''} onMouseDown=${(e) => { e.preventDefault(); pick(s); }}>
                <span className="s-ic"><${Icon} d=${I.pin} size=${18} /></span><span><b>${s.main}</b><small>${s.sub}</small></span></li>`)}
            </ul>`}
          <div className="search-actions">
            <button className="btn primary big" type="submit" disabled=${busy}>${busy ? html`<span className="spin"></span> Finding…` : 'Explore Neighbourhood'}</button>
            <button className="btn ghost" type="button" onClick=${locate} disabled=${busy}><${Icon} d=${I.locate} size=${18} /> Use my location</button>
          </div>
          ${msg && html`<div className="msg" role="alert">${msg}</div>`}
        </form>
        ${recents.length > 0 && html`
          <div className="recents"><span className="lbl">Recent:</span>
            ${recents.map((r, i) => html`<span className="chip" key=${i}><button onClick=${() => go(r)}>${r.main}</button><button className="x" aria-label="Remove" onClick=${() => removeRecent(r)}>×</button></span>`)}
          </div>`}
        <label className="check small">
          <input type="checkbox" checked=${saveRecents} onChange=${(e) => toggleRecents(e.target.checked)} />
          <span>Remember recent locations on this device only</span>
        </label>
        <div className="samples"><span className="lbl">No address handy? Try:</span>
          ${SAMPLES.map((s) => html`<button key=${s.label} className="chip" onClick=${() => onExplore(s)}>${s.label}</button>`)}
        </div>
      </section>
      <section className="panels">
        <${VehiclePicker} settings=${settings} setSettings=${setSettings} />
        <${SettingsPanel} settings=${settings} setSettings=${setSettings} />
      </section>
      <footer className="foot">
        <p><b>Privacy:</b> your address is sent only to the address search service (Photon / OpenStreetMap Nominatim) to find the place. This app never puts it in a link and never stores it unless you turn on recent locations, which stay on this device.</p>
        <p><b>Real vs generated:</b> roads, junctions, building outlines, parks, water, mapped trees, traffic signals and signs come from OpenStreetMap; hills from open elevation data; ground and roof colours from a real aerial photo. Window and door styles, colours, unknown heights, parked cars, traffic and pedestrians are generated — the in-game Map data view shows which is which.</p>
        <p className="legal">This is a virtual simulator for fun and familiarisation only. It never controls a real vehicle. Only drive real cars when you are licensed, and always follow local road rules.</p>
        <p className="attrib">Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (ODbL) via Overpass API, or <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © OpenMapTiles when busy · Elevation: Terrain Tiles on AWS (SRTM, USGS and others) · Aerial imagery © Esri, Maxar, Earthstar Geographics · Search: Photon by Komoot</p>
      </footer>
    </div>`;
}

function VehiclePicker({ settings, setSettings }) {
  const cvs = useRef(null);
  const pv = useRef(null);
  const key = settings.vehicle;
  const color = settings.color || VEHICLES[key].color;
  useEffect(() => {
    try {
      pv.current = new CarPreview(cvs.current);
      pv.current.set(key, color);
    } catch (e) {
      pv.current = null;
    }
    return () => pv.current?.dispose();
  }, []);
  useEffect(() => { pv.current?.set(key, settings.color || VEHICLES[key].color); }, [key]);
  useEffect(() => { pv.current?.color(color); }, [color]);
  const v = VEHICLES[key];
  return html`
    <div className="panel">
      <h2>Vehicle</h2>
      <div className="preview"><canvas ref=${cvs}></canvas>
        <div className="pv-info"><b>${v.name}</b><span>${v.blurb}</span><small>${vehInfo(v)}</small></div>
      </div>
      <div className="vehicles">
        ${Object.entries(VEHICLES).map(([k, s]) => html`<button key=${k} className=${'veh' + (k === key ? ' on' : '')} onClick=${() => setSettings({ vehicle: k, color: null })}>${s.name}</button>`)}
      </div>
      <div className="colours" role="radiogroup" aria-label="Colour">
        ${COLOURS.map((c) => html`<button key=${c} role="radio" aria-checked=${c === color} aria-label=${'Colour ' + c} className=${'sw' + (c === color ? ' on' : '')} style=${{ background: c }} onClick=${() => setSettings({ color: c })}></button>`)}
        <label className="sw custom" title="Custom colour"><input type="color" value=${color} onInput=${(e) => setSettings({ color: e.target.value })} /></label>
      </div>
    </div>`;
}

function Seg({ value, options, onChange }) {
  return html`<div className="seg">${options.map(([v, l]) => html`<button key=${v} className=${v === value ? 'on' : ''} onClick=${() => onChange(v)}>${l}</button>`)}</div>`;
}
function Toggle({ label, value, onChange, hint }) {
  return html`<label className="toggle"><span><b>${label}</b>${hint && html`<small>${hint}</small>`}</span>
    <input type="checkbox" checked=${value} onChange=${(e) => onChange(e.target.checked)} /><i></i></label>`;
}
const QDESC = {
  low: 'Fastest. No shadows, fewer trees and cars. Best for older phones.',
  medium: 'Shadows and full traffic. Good for most phones.',
  high: 'Sharper shadows, leafy trees, glow at night, rear-view mirror.',
  ultra: 'Maximum detail and draw distance for powerful computers.',
};
function SettingsPanel({ settings, setSettings }) {
  return html`
    <div className="panel">
      <h2>Graphics & world</h2>
      <div className="field"><span className="fl">Graphics quality</span>
        <${Seg} value=${settings.quality} options=${Object.entries(QUALITY).map(([k, q]) => [k, q.label])} onChange=${(v) => setSettings({ quality: v })} />
        <small className="hint">${QDESC[settings.quality]}</small>
      </div>
      <div className="field"><span className="fl">Traffic</span>
        <${Seg} value=${settings.traffic} options=${[[0, 'Off'], [0.5, 'Light'], [1, 'Normal'], [1.5, 'Busy']]} onChange=${(v) => setSettings({ traffic: v })} />
      </div>
      <div className="field"><span className="fl">Start time</span>
        <${Seg} value=${settings.startHour} options=${[['morning', 'Morning'], ['day', 'Midday'], ['golden', 'Golden hour'], ['night', 'Night']]} onChange=${(v) => setSettings({ startHour: v })} />
        <small className="hint">Uses the real sun position for the place and today's date.</small>
      </div>
      <div className="field"><span className="fl">Weather</span>
        <${Seg} value=${settings.weather} options=${Object.entries(WEATHER).map(([k, w]) => [k, w.label])} onChange=${(v) => setSettings({ weather: v })} />
      </div>
      <${Toggle} label="Pedestrians" value=${settings.peds} onChange=${(v) => setSettings({ peds: v })} />
      <${Toggle} label="Real aerial photo" hint="Colours the ground and roofs from satellite imagery and puts trees where real trees are" value=${settings.imagery !== false} onChange=${(v) => setSettings({ imagery: v })} />
      <${Toggle} label="Real terrain (hills)" hint="Uses open elevation data" value=${settings.terrain} onChange=${(v) => setSettings({ terrain: v })} />
      <${Toggle} label="Fill in missing houses" hint="Only where the map has streets but no building outlines; shown as generated" value=${settings.fillHouses} onChange=${(v) => setSettings({ fillHouses: v })} />
      <div className="field"><span className="fl">Speed units</span>
        <${Seg} value=${settings.units} options=${[['auto', 'Auto'], ['kmh', 'km/h'], ['mph', 'mph']]} onChange=${(v) => setSettings({ units: v })} />
      </div>
      <${PhotorealSettings} settings=${settings} setSettings=${setSettings} />
    </div>`;
}
// Inside REALITY AI the keys live in its Settings → API keys, not in this game.
function HostKeysNote({ has, label }) {
  return html`
    <div className=${'note host-keys ' + (has ? 'ok' : 'warn')}>
      <p>${has ? 'Using ' + (label ? 'your ' + label : 'your key') + ' from REALITY AI.' : 'No ' + (label || 'key') + ' yet. Keys for this game are added in REALITY AI → Settings → API keys.'}</p>
      <button className="btn small primary" onClick=${() => hostSend('open-keys')}>Open API keys</button>
    </div>`;
}
function PhotorealSettings({ settings, setSettings }) {
  const prov = settings.photoreal || 'off';
  const [key, setKey] = useState(() => prKeys.own(prov));
  const [show, setShow] = useState(false);
  useEffect(() => setKey(prKeys.own(prov)), [prov]);
  const shared = prKeys.shared(prov) && !key;
  const save = (v) => {
    setKey(v);
    prKeys.set(prov, v.trim());
  };
  const site = location.host || 'this website';
  return html`
    <div className="field photoreal">
      <span className="fl">Photorealistic 3D <small className="badge">Google Earth look</small></span>
      <${Seg} value=${prov} options=${[['off', 'Off'], ['ion', 'Cesium ion (free)'], ['google', 'Google key']]} onChange=${(v) => setSettings({ photoreal: v })} />
      <small className="hint">Real 3D buildings, trees and ground made from Google's aerial photos, like the 3D view in Google Maps. Needs your own key. ${HOSTED ? 'It comes from REALITY AI and is' : 'It is saved only in this browser and'} sent only to ${prov === 'google' ? 'Google' : 'Cesium and Google'}, which also see which area's 3D tiles are downloaded (never the address you typed).</small>
      ${prov !== 'off' && HOSTED && html`
        <${HostKeysNote} has=${!!prKeys.get(prov)} label=${PR_LABEL[prov]} />
        <${Toggle} label="Clean streets" hint="Google's 3D turns real parked cars and people into melted lumps. This clears them off the roads and shows tidy 3D parked cars instead." value=${settings.prClean === true} onChange=${(v) => setSettings({ prClean: v })} />
        <${Toggle} label="Sharp buildings near you" hint="Up close Google's buildings look melted. This shows the game's own crisp buildings around your car and Google's real city further away." value=${settings.prHybrid === true} onChange=${(v) => setSettings({ prHybrid: v })} />`}
      ${prov !== 'off' && !HOSTED && html`
        <div className="key-row">
          <input type=${show ? 'text' : 'password'} aria-label=${PR_LABEL[prov]} placeholder=${(SITE_ION && prov === 'ion' ? 'Optional: your own ' : 'Paste your ') + PR_LABEL[prov]} value=${key} autoComplete="off" spellCheck="false"
            onInput=${(e) => save(e.target.value)} />
          <button className="btn small" onClick=${() => setShow(!show)}>${show ? 'Hide' : 'Show'}</button>
          ${key && html`<button className="btn small" onClick=${() => save('')}>Forget</button>`}
        </div>
        ${shared && html`<p className="note ok">On for everyone: this website shares its access, so there's nothing to paste. If it ever runs out for the month, add your own free token above.</p>`}
        ${!key && !shared && html`<p className="note warn">Paste a key to turn this on. Until then you get the normal map view.</p>`}
        <${Toggle} label="Clean streets" hint="Google's 3D turns real parked cars and people into melted lumps. This clears them off the roads and shows tidy 3D parked cars instead." value=${settings.prClean === true} onChange=${(v) => setSettings({ prClean: v })} />
        <${Toggle} label="Sharp buildings near you" hint="Up close Google's buildings look melted. This shows the game's own crisp buildings around your car and Google's real city further away." value=${settings.prHybrid === true} onChange=${(v) => setSettings({ prHybrid: v })} />
        <details className="howto"><summary>How to get ${prov === 'ion' ? 'a free Cesium ion token' : 'a Google Maps API key'}</summary>
          ${prov === 'ion' ? html`
            <ol>
              <li>Make a free account at <a href="https://ion.cesium.com/signup" target="_blank" rel="noopener">ion.cesium.com</a>.</li>
              <li>Open <b>Asset Depot</b>, find <b>Google Photorealistic 3D Tiles</b> and press <b>Add to my assets</b>.</li>
              <li>Open <b>Access Tokens</b>, copy the <b>Default</b> token and paste it above.</li>
            </ol>
            <p>Cesium's free plan is for personal, non-commercial use and has a monthly limit.</p>` : html`
            <ol>
              <li>Open the <a href="https://console.cloud.google.com/google/maps-apis" target="_blank" rel="noopener">Google Cloud console</a> and make a project. Google asks for billing details; it includes a free monthly allowance.</li>
              <li>Turn on the <b>Map Tiles API</b>.</li>
              <li>Go to <b>Keys & Credentials</b> → <b>Create API key</b>. Restrict it to the Map Tiles API and to the website <b>${site}/*</b>.</li>
              <li>Paste the key above.</li>
            </ol>
            <p>Each drive starts one 3D Tiles session. Check <a href="https://developers.google.com/maps/documentation/tile/usage-and-billing" target="_blank" rel="noopener">Google's pricing</a> and set a budget alert.</p>`}
        </details>`}
    </div>`;
}

// ================= LOADING / READY / ERROR =================
const STEPS = [
  ['data', 'Downloading streets & buildings'],
  ['terrain', 'Fetching terrain elevation'],
  ['roads', 'Reading the road network'],
  ['build', 'Building the neighbourhood'],
  ['car', 'Preparing your car'],
];
function Loading({ place, status, onCancel }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const t = setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  const idx = STEPS.findIndex((s) => s[0] === status.step);
  const frac = idx < 0 ? 0 : (idx + (status.step === 'build' ? status.frac || 0 : 0.5)) / STEPS.length;
  return html`
    <div className="loading">
      <div className="ld-card">
        <div className="ld-anim" aria-hidden="true"><div className="road"></div><div className="car"></div><div className="pin"></div></div>
        <h2>Generating your neighbourhood</h2>
        <p className="ld-place">${place?.main}<small>${place?.sub}</small></p>
        <div className="bar"><i style=${{ width: Math.round(frac * 100) + '%' }}></i></div>
        <ul className="steps">
          ${STEPS.map(([k, label], i) => html`<li key=${k} className=${i < idx ? 'done' : i === idx ? 'now' : ''}><span className="dot"></span>${label}</li>`)}
        </ul>
        <p className="ld-detail" aria-live="polite">${status.detail}</p>
        ${secs >= 15 && status.step === 'data' && html`<p className="hint">${secs}s — OpenStreetMap's free data servers are shared worldwide and can be slow. It's still working; you can wait or try again later.</p>`}
        <button className="btn ghost" onClick=${onCancel}>Cancel</button>
      </div>
    </div>`;
}
function Ready({ place, stats, touch, portrait, onStart, onBack }) {
  const s = stats || {};
  return html`
    <div className="ready">
      <div className="ready-card">
        <div className="ready-top">
          <div><small>Ready to drive</small><h2>${place?.main}</h2><p>${place?.sub}</p></div>
        </div>
        <div className="facts">
          <span className="fact real"><b>${(s.roadsKm || 0).toFixed(1)} km</b> real streets${s.streaming ? ' (more loading…)' : ''}</span>
          <span className="fact real"><b>${s.buildings || 0}</b> mapped buildings</span>
          ${s.signals > 0 && html`<span className="fact real"><b>${s.signals}</b> traffic signals</span>`}
          ${s.trees > 0 && html`<span className="fact real"><b>${s.trees}</b> mapped trees</span>`}
          ${s.photoreal && html`<span className="fact real">Photorealistic 3D from Google</span>`}
          ${s.imagery > 0 && !s.photoreal && html`<span className="fact real">Real aerial photo on ground & roofs${s.imgTrees ? html` · <b>${s.imgTrees}</b> trees placed from it` : ''}</span>`}
          ${s.genHouses > 0 && html`<span className="fact gen"><b>${s.genHouses}</b> generated houses (outlines missing from map)</span>`}
        </div>
        ${s.terrainNote && html`<p className="note">${s.terrainNote}</p>`}
        ${s.prError && html`<p className="note warn">${s.prError}</p>`}
        ${s.source === 'tiles' && html`<p className="note warn">Loaded from the fast backup map (OpenFreeMap tiles of OpenStreetMap) because the detailed servers were slow. Streets and buildings are real; traffic lights, lanes, street lamps and individual trees aren't in this source, so those are generated.</p>`}
        ${s.photoreal ? html`<p className="note">Buildings, trees and ground are Google's photorealistic 3D mesh, made from real aerial photos (up close it looks soft, like Google Earth). Your car drives on the real OpenStreetMap roads underneath; traffic and pedestrians are generated.</p>`
          : html`<p className="note">Building outlines, roads and junctions are real map data${s.imagery ? '; roof and ground colours come from the real aerial photo' : ''}. Wall colours, window styles, estimated heights, parked cars, traffic and pedestrians are generated.</p>`}
        ${touch ? html`<p className="tip"><${Icon} d=${I.phone} size=${16} /> ${portrait ? 'Rotate your phone sideways to drive.' : 'Left thumb steers, right thumb drives. Hold brake to reverse.'}</p>`
          : html`<p className="tip keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows · <kbd>Space</kbd> handbrake · <kbd>C</kbd> camera · <kbd>M</kbd> map · <kbd>L</kbd> lights · <kbd>Esc</kbd> pause</p>`}
        <div className="ready-actions">
          <button className="btn primary big" onClick=${onStart} autoFocus>Start driving</button>
          <button className="btn ghost" onClick=${onBack}>Choose another place</button>
        </div>
      </div>
    </div>`;
}
function ErrorScreen({ error, onRetry, onBack }) {
  const busy = error?.code === 'busy';
  return html`
    <div className="loading">
      <div className="ld-card err">
        <h2>${error?.code === 'noroads' ? 'No streets here' : error?.code === 'webgl' ? '3D graphics unavailable' : busy ? 'Map servers are busy' : 'Something went wrong'}</h2>
        <p>${error?.message}</p>
        ${busy && html`<p className="hint">The free OpenStreetMap data servers are shared by everyone. Waiting a few seconds and trying again usually works.</p>`}
        <div className="ready-actions">
          ${error?.code !== 'webgl' && error?.code !== 'noroads' && html`<button className="btn primary" onClick=${onRetry}>Try again</button>`}
          <button className="btn ghost" onClick=${onBack}>Back</button>
        </div>
      </div>
    </div>`;
}

// ================= HUD =================
function Hud({ game, touch, onPause, onMap, onEarth }) {
  const [h, setH] = useState({});
  const [hints, setHints] = useState(true);
  const mm = useRef(null);
  useEffect(() => {
    game.attachMinimap(mm.current);
    const off = game.on('hud', setH);
    const t = setTimeout(() => setHints(false), 9000);
    return () => { off(); clearTimeout(t); };
  }, [game]);
  const rpm = clamp(h.rpm || 0, 0, 1.1);
  const arc = 2 * Math.PI * 44 * 0.75;
  return html`
    <div className="hud">
      <canvas className="minimap" ref=${mm} onClick=${onMap} aria-label="Minimap — open full map"></canvas>
      <div className="gps">
        <div className="street">${h.street || ''}</div>
        <div className="sub">${h.area ? h.area + ' · ' : ''}${h.heading || ''} ${h.bearing != null ? h.bearing + '°' : ''}</div>
        <div className="coords">${h.lat != null ? `${Math.abs(h.lat).toFixed(5)}° ${h.lat >= 0 ? 'N' : 'S'}, ${Math.abs(h.lon).toFixed(5)}° ${h.lon >= 0 ? 'E' : 'W'}` : ''}</div>
      </div>
      ${h.limit && html`<div className=${'limit' + (h.unit === 'mph' ? ' us' : '')}><span>${h.limit}</span></div>`}
      <div className="tr-buttons">
        <button aria-label="Earth view" title="Earth view (G)" onClick=${onEarth}><${Icon} d=${I.globe} /></button>
        <button aria-label="Map" onClick=${onMap}><${Icon} d=${I.map} /></button>
        <button aria-label="Change camera" onClick=${() => game.cycleCamera()}><${Icon} d=${I.camera} /></button>
        <button aria-label="Pause" onClick=${onPause}><${Icon} d=${I.pause} /></button>
      </div>
      <div className="speedo" aria-label="Speedometer">
        <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" className="track" style=${{ strokeDasharray: `${arc} 999` }} />
          <circle cx="50" cy="50" r="44" className=${'rpm' + (rpm > 0.9 ? ' red' : '')} style=${{ strokeDasharray: `${arc * Math.min(1, rpm)} 999` }} /></svg>
        <div className="num">${Math.round(h.speed || 0)}</div>
        <div className="unit">${h.unit || ''}</div>
        <div className="gear">${h.gear || ''}</div>
      </div>
      ${h.toast && html`<div className="toast">${h.toast}</div>`}
      ${h.streaming && html`<div className="streaming"><span className="spin"></span> Loading more streets…</div>`}
      ${h.dataView && html`<div className="legend"><span className="lg real"></span>From OpenStreetMap / real data <span className="lg gen"></span>Generated by the simulator<button onClick=${() => game.setDataView(false)}>Hide</button></div>`}
      ${h.photoreal
        ? html`<div className="hud-attrib pr"><span className="g-logo">Google</span>${h.prAttrib ? ' ' + h.prAttrib : ''} · © OpenStreetMap</div>`
        : html`<div className="hud-attrib">© OpenStreetMap${h.imagery ? ' · Imagery © Esri, Maxar' : ''}</div>`}
      ${!touch && hints && html`<div className="keyhint"><kbd>W</kbd><kbd>S</kbd> drive · <kbd>A</kbd><kbd>D</kbd> steer · <kbd>Space</kbd> handbrake · <kbd>C</kbd> camera · <kbd>G</kbd> Earth view · <kbd>Esc</kbd> pause</div>`}
    </div>`;
}

// ================= TOUCH CONTROLS =================
function TouchControls({ game, mode }) {
  const T = game.input.touch;
  const [kind, setKind] = useState(game.kind || 'car');
  useEffect(() => game.on('vehicle', (v) => setKind(v.kind || 'car')), [game]);
  const heli = kind === 'heli';
  const [stick, setStick] = useState([0, 0]);
  const [steer, setSteer] = useState(0);
  const [pressed, setPressed] = useState({});
  const [rev, setRev] = useState(null);
  const zone = useRef(null);
  const st = useRef(null);
  useEffect(() => {
    T.active = true;
    return () => { T.active = false; T.steer = 0; T.throttle = 0; T.brake = 0; T.handbrake = false; T.horn = false; };
  }, []);
  const setS = (v) => { T.steer = v; setSteer(v); };
  const wheelDown = (e) => {
    e.preventDefault();
    zone.current.setPointerCapture(e.pointerId);
    st.current = { id: e.pointerId, x: e.clientX, y: e.clientY, w: zone.current.clientWidth };
  };
  const wheelMove = (e) => {
    if (!st.current || st.current.id !== e.pointerId) return;
    setS(clamp((e.clientX - st.current.x) / (st.current.w * 0.32), -1, 1));
    if (heli) {
      const f = clamp(-(e.clientY - (st.current.y ?? e.clientY)) / 90, -1, 1);
      T.fwd = f;
      setStick([T.steer, f]);
    }
  };
  const wheelUp = (e) => {
    if (st.current && st.current.id === e.pointerId) { st.current = null; setS(0); T.fwd = 0; setStick([0, 0]); }
  };
  const hold = (key, val) => ({
    onPointerDown: (e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); T[key] = val; setPressed((p) => ({ ...p, [key]: true })); navigator.vibrate?.(8); },
    onPointerUp: () => { T[key] = key === 'handbrake' || key === 'horn' ? false : 0; setPressed((p) => ({ ...p, [key]: false })); },
    onPointerCancel: () => { T[key] = key === 'handbrake' || key === 'horn' ? false : 0; setPressed((p) => ({ ...p, [key]: false })); },
    onContextMenu: (e) => e.preventDefault(),
  });
  const btnSteer = (dir) => ({
    onPointerDown: (e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setS(dir); },
    onPointerUp: () => setS(0),
    onPointerCancel: () => setS(0),
    onContextMenu: (e) => e.preventDefault(),
  });
  const toggleRev = () => {
    const n = rev === true ? false : true;
    setRev(n);
    T.reverse = n;
  };
  return html`
    <div className="touch">
      ${mode === 'buttons' ? html`
        <div className="steer-btns">
          <button className="sbtn" aria-label="Steer left" ...${btnSteer(-1)}>◀</button>
          <button className="sbtn" aria-label="Steer right" ...${btnSteer(1)}>▶</button>
        </div>` : html`
        <div className="steer-zone" ref=${zone} onPointerDown=${wheelDown} onPointerMove=${wheelMove} onPointerUp=${wheelUp} onPointerCancel=${wheelUp} onContextMenu=${(e) => e.preventDefault()}>
          ${heli ? html`<div className="stick"><i style=${{ transform: `translate(${stick[0] * 45}px, ${-stick[1] * 45}px)` }}></i></div>
            <span className="zone-hint">Drag: forward / back / turn</span>` : html`<div className="wheel" style=${{ transform: `rotate(${steer * 120}deg)` }}>
            <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="43" /><circle cx="50" cy="50" r="11" className="hub" /><path d="M50 39 V7 M39 52 L10 60 M61 52 L90 60" /></svg>
          </div>
          <span className="zone-hint">Drag to steer</span>`}
        </div>`}
      <div className="pedals">
        <div className="small-btns">
          ${kind === 'car' || kind === 'bike' ? html`<button className=${'mini' + (pressed.handbrake ? ' on' : '')} ...${hold('handbrake', true)}>Handbrake</button>
          <button className=${'mini gearbtn' + (rev ? ' on' : '')} onClick=${toggleRev}>${rev ? 'R' : 'D'}</button>` : ''}
          ${!heli ? html`<button className="mini" aria-label="Horn" ...${hold('horn', true)}><${Icon} d=${I.horn} size=${18} /></button>` : ''}
        </div>
        <button className=${'pedal brake' + (pressed.brake ? ' on' : '')} aria-label=${heli ? 'Descend' : 'Brake'} ...${hold('brake', 1)}><span>${heli ? 'DOWN' : kind === 'boat' ? 'BACK' : 'BRAKE'}</span></button>
        <button className=${'pedal gas' + (pressed.throttle ? ' on' : '')} aria-label=${heli ? 'Climb' : 'Accelerate'} ...${hold('throttle', 1)}><span>${heli ? 'UP' : 'GAS'}</span></button>
      </div>
    </div>`;
}

// ================= EARTH VIEW =================
function EarthPanel({ game, touch, onClose, onGo }) {
  const [st, setSt] = useState({ active: false });
  const [q, setQ] = useState('');
  const [sugg, setSugg] = useState([]);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const off = game.on('earth', (s) => setSt(s));
    game.openEarth();
    return () => { off(); game.closeEarth(); };
  }, [game]);
  useEffect(() => {
    if (q.trim().length < 3) { setSugg([]); return; }
    const ac = new AbortController();
    const t = setTimeout(async () => {
      try { setSugg(await suggestPlaces(q.trim(), ac.signal)); } catch (e) { /* typing on */ }
    }, 280);
    return () => { clearTimeout(t); ac.abort(); };
  }, [q]);
  const back = () => {
    if (leaving) return;
    setLeaving(true);
    if (game.earth && game.earth.active) game.earth.flyHome(() => onClose());
    else onClose();
  };
  useEffect(() => {
    const k = (e) => { if (e.code === 'Escape') back(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  const pick = st.pick;
  const name = pick && (pick.place ? pick.place.main || pick.place.label : null);
  const coords = pick ? `${Math.abs(pick.lat).toFixed(4)}° ${pick.lat >= 0 ? 'N' : 'S'}, ${Math.abs(pick.lon).toFixed(4)}° ${pick.lon >= 0 ? 'E' : 'W'}` : '';
  const go = () => {
    const p = pick.place && pick.place.main !== 'Current location' ? { ...pick.place, lat: pick.lat, lon: pick.lon } : { label: coords, main: 'Picked spot', sub: coords, area: '', lat: pick.lat, lon: pick.lon, cc: '', kind: '' };
    onGo(p);
  };
  const alt = st.h ? (st.h >= 10000 ? Math.round(st.h / 1000).toLocaleString() + ' km' : Math.round(st.h).toLocaleString() + ' m') : '';
  return html`
    <div className="earth-ui">
      <div className="earth-top">
        <div className="earth-title"><${Icon} d=${I.globe} size=${20} /> Earth view ${alt && html`<small>${alt} up</small>`}</div>
        <div className="earth-search">
          <input aria-label="Search a place" placeholder="Search a city, street or landmark…" value=${q} onInput=${(e) => setQ(e.target.value)} autoComplete="off" spellCheck="false" />
          ${sugg.length > 0 && html`<div className="earth-sugg">${sugg.map((p, i) => html`<button key=${i} onClick=${() => { setQ(''); setSugg([]); game.earth && game.earth.goToPlace(p); }}><b>${p.main}</b><small>${p.sub}</small></button>`)}</div>`}
        </div>
        <button className="btn earth-back" onClick=${back} disabled=${leaving}><${Icon} d=${I.car} size=${18} /> ${leaving ? 'Flying back…' : 'Back to my car'}</button>
      </div>
      ${!pick && html`<div className="earth-hint">${touch ? 'Drag to move · pinch to zoom · tap anywhere to pick a place' : 'Drag or arrow keys to move · scroll or +/− to zoom · click anywhere to pick a place'}</div>`}
      ${pick && html`<div className="earth-card">
        <div className="ec-name">${pick.loading ? 'Finding this place…' : name || 'Picked spot'}</div>
        <div className="ec-sub">${pick.place && pick.place.sub ? pick.place.sub + ' · ' : ''}${coords}</div>
        <div className="ec-btns">
          <button className="btn primary" onClick=${go}>Drive here</button>
          <button className="btn" onClick=${() => game.earth && game.earth.clearPick()}>Cancel</button>
        </div>
      </div>`}
      <div className="hud-attrib">${st.source === 'google' ? html`<span className="g-logo">Google</span> 3D` : 'Imagery © Esri, Maxar, Earthstar Geographics'} · © OpenStreetMap</div>
    </div>`;
}

// ================= PAUSE MENU =================
function PauseMenu({ game, settings, setSettings, onResume, onMap, onExit }) {
  const [tab, setTab] = useState('drive');
  const [env, setEnv] = useState(() => game.envState());
  const [veh, setVeh] = useState({ key: game.vKey, color: game.color });
  const [dataView, setDataView] = useState(game.dataView);
  const [q, setQ] = useState(game.qKey);
  const [photo, setPhoto] = useState(!!game.photo);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [clean, setClean] = useState(!!game.photoClean);
  const [hyb, setHyb] = useState(!!game.photoHybrid);
  const stats = game.mapStats();
  useEffect(() => game.on('photoreal', (on) => setPhoto(!!on)), [game]);
  const prProv = settings.photoreal && settings.photoreal !== 'off' ? settings.photoreal : prKeys.get('ion') ? 'ion' : prKeys.get('google') ? 'google' : null;
  const prKey = prKeys.get(prProv);
  const [keyProv, setKeyProv] = useState(prProv === 'google' ? 'google' : 'ion');
  const [keyText, setKeyText] = useState('');
  // paste a key in the pause menu and switch Google's 3D on with it straight away
  const useKey = async () => {
    const k = keyText.trim();
    if (!k || photoBusy) return;
    prKeys.set(keyProv, k);
    setKeyText('');
    setSettings({ photoreal: keyProv });
    if (game.photo) game.disablePhotoreal();
    setPhotoBusy(true);
    const ok = await game.enablePhotoreal(keyProv, k);
    setPhotoBusy(false);
    setPhoto(ok);
  };
  const togglePhoto = async (on) => {
    if (!on) {
      game.disablePhotoreal();
      setPhoto(false);
      setSettings({ photoreal: 'off' });
      return;
    }
    if (!prKey) return;
    setPhotoBusy(true);
    const ok = await game.enablePhotoreal(prProv, prKey);
    setPhotoBusy(false);
    setPhoto(ok);
    if (ok) setSettings({ photoreal: prProv });
  };
  useEffect(() => game.on('env', setEnv), [game]);
  const hh = Math.floor(env.hours), mm = Math.floor((env.hours - hh) * 60);
  return html`
    <div className="modal" role="dialog" aria-label="Paused">
      <div className="modal-card">
        <div className="modal-head"><h2>Paused</h2><button className="icon" aria-label="Resume" onClick=${onResume}><${Icon} d=${I.close} /></button></div>
        <div className="tabs">${[['drive', 'Drive'], ['vehicle', 'Vehicle'], ['world', 'World'], ['graphics', 'Graphics'], ['data', 'Map data']].map(([k, l]) => html`<button key=${k} className=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${l}</button>`)}</div>
        <div className="tab-body">
          ${tab === 'drive' && html`
            <div className="grid-btns">
              <button className="btn primary big" onClick=${onResume}>Resume</button>
              <button className="btn" onClick=${() => { game.resetCar(); onResume(); }}><${Icon} d=${I.reset} size=${18} /> Reset car onto road</button>
              <button className="btn" onClick=${onMap}><${Icon} d=${I.map} size=${18} /> Full map / jump to a street</button>
              <button className="btn" onClick=${() => game.toggleHeadlights()}><${Icon} d=${I.light} size=${18} /> Headlights (auto / on / off)</button>
            </div>
            <div className="field"><span className="fl">Camera</span>
              <${Seg} value=${game.camMode} options=${[['chase', 'Chase'], ['far', 'Far'], ['drone', 'Drone'], ['cockpit', 'Driver'], ['hood', 'Bonnet']]} onChange=${(v) => { game.setCamera(v); onResume(); }} />
            </div>
            <div className="field"><span className="fl">Touch steering</span>
              <${Seg} value=${settings.steering} options=${[['wheel', 'Drag wheel'], ['buttons', 'Arrow buttons']]} onChange=${(v) => setSettings({ steering: v })} />
            </div>
            <div className="field"><span className="fl">Volume</span>
              <input type="range" min="0" max="1" step="0.05" value=${settings.volume} onInput=${(e) => { setSettings({ volume: +e.target.value }); game.setVolume(+e.target.value); }} />
            </div>
            <p className="hint">Keyboard: W/S or ↑/↓ drive & brake (hold brake to reverse) · A/D or ←/→ steer · Space handbrake · C camera (chase, far, drone, driver, bonnet) · G Earth view · M map · R reset · L lights · V data view. Helicopter: W/S forward/back, A/D turn, Space or E climb, Shift or Q descend. Boat: like a car — you start on the nearest water. Gamepads work too.</p>
          `}
          ${tab === 'vehicle' && html`
            <div className="vehicles">${Object.entries(VEHICLES).map(([k, s]) => html`<button key=${k} className=${'veh' + (k === veh.key ? ' on' : '')} onClick=${() => { if (game.setVehicle(k, null)) { setVeh({ key: k, color: game.color }); setSettings({ vehicle: k, color: null }); } }}>${s.name}<small>${vehInfo(s)}</small></button>`)}</div>
            <div className="colours">${COLOURS.map((c) => html`<button key=${c} aria-label=${'Colour ' + c} className=${'sw' + (c === veh.color ? ' on' : '')} style=${{ background: c }} onClick=${() => { game.setColor(c); setVeh({ ...veh, color: c }); setSettings({ color: c }); }}></button>`)}
              <label className="sw custom"><input type="color" value=${veh.color} onInput=${(e) => { game.setColor(e.target.value); setVeh({ ...veh, color: e.target.value }); setSettings({ color: e.target.value }); }} /></label>
            </div>
          `}
          ${tab === 'world' && html`
            <div className="field"><span className="fl">Time of day <b>${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}</b></span>
              <input type="range" min="0" max="23.9" step="0.1" value=${env.hours} onInput=${(e) => game.setTime(+e.target.value)} />
            </div>
            <${Toggle} label="Day & night cycle" hint="1 game hour every 2 minutes" value=${env.cycle} onChange=${(v) => game.setCycle(v)} />
            <div className="field"><span className="fl">Weather</span>
              <${Seg} value=${env.weather} options=${Object.entries(WEATHER).map(([k, w]) => [k, w.label])} onChange=${(v) => { game.setWeather(v); setSettings({ weather: v }); }} />
            </div>
            <div className="field"><span className="fl">Traffic</span>
              <${Seg} value=${settings.traffic} options=${[[0, 'Off'], [0.5, 'Light'], [1, 'Normal'], [1.5, 'Busy']]} onChange=${(v) => { game.setTrafficDensity(v); setSettings({ traffic: v }); }} />
            </div>
            <${Toggle} label="Pedestrians" value=${settings.peds} onChange=${(v) => { game.setPeds(v); setSettings({ peds: v }); }} />
          `}
          ${tab === 'graphics' && html`
            <div className="field"><span className="fl">Graphics quality</span>
              <${Seg} value=${q} options=${Object.entries(QUALITY).map(([k, x]) => [k, x.label])} onChange=${(v) => { game.setQuality(v); setQ(v); setSettings({ quality: v }); }} />
              <small className="hint">${QDESC[q]} Tree density and terrain detail apply to newly loaded areas.</small>
            </div>
            <${Toggle} label=${photoBusy ? 'Photorealistic 3D — loading…' : 'Photorealistic 3D (Google Earth look)'} hint=${prKey ? "Google's real 3D photo mesh instead of the map-built city. Uses " + (prKeys.shared(prProv) ? "this website's shared access." : 'your ' + PR_LABEL[prProv] + (HOSTED ? ' from REALITY AI.' : '.')) : HOSTED ? 'Add a free Cesium ion token or a Google Maps API key in REALITY AI → Settings → API keys first.' : 'Add a free Cesium ion token or a Google Maps API key in the box below first.'}
              value=${photo} onChange=${(v) => (prKey || !v) && !photoBusy && togglePhoto(v)} />
            ${HOSTED ? html`<${HostKeysNote} has=${!!prKey} />` : html`<details className="howto pr-keybox" open=${!prKey}>
              <summary>${prKey ? 'Change your key' : 'Add your key here'}</summary>
              <div className="field" style=${{ marginTop: '10px' }}><${Seg} value=${keyProv} options=${[['ion', 'Cesium ion token'], ['google', 'Google Maps API key']]} onChange=${setKeyProv} /></div>
              <div className="key-row">
                <input type="password" aria-label=${PR_LABEL[keyProv]} placeholder=${'Paste your ' + PR_LABEL[keyProv]} value=${keyText} autoComplete="off" spellCheck="false" onInput=${(e) => setKeyText(e.target.value)} />
                <button className="btn small primary" disabled=${!keyText.trim() || photoBusy} onClick=${useKey}>Use it</button>
              </div>
              <small className="hint">Saved only in this browser and sent only to ${keyProv === 'google' ? 'Google' : 'Cesium and Google'}. Never paste it anywhere public.</small>
            </details>`}
            ${photo && html`<${Toggle} label="Clean streets" hint="Clears Google's melted cars and people off the roads and shows tidy 3D parked cars instead" value=${clean} onChange=${(v) => { game.setPhotoClean(v); setClean(v); setSettings({ prClean: v }); }} />`}
            ${photo && html`<${Toggle} label="Sharp buildings near you" hint="The game's crisp buildings around your car, Google's real city further away" value=${hyb} onChange=${(v) => { game.setPhotoHybrid(v); setHyb(v); setSettings({ prHybrid: v }); }} />`}
            <p className="hint">Frame rate: ${game.fps.toFixed(0)} fps. Resolution adapts automatically to keep driving smooth.</p>
          `}
          ${tab === 'data' && html`
            ${photo && html`<p className="note">Photorealistic 3D is on: buildings, trees and ground are Google's 3D mesh made from real aerial photos. The car drives on the OpenStreetMap roads below it. Map data colours need it turned off (Graphics tab).</p>`}
            <${Toggle} label="Show real vs generated" hint="Blue = OpenStreetMap / real data, orange = generated" value=${dataView} onChange=${(v) => { game.setDataView(v); setDataView(game.dataView); }} />
            <div className="stats">
              <div><h3>From real data</h3><ul>
                <li><b>${stats.roadsKm.toFixed(1)} km</b> of streets, lanes, one-ways, junctions and bridges (OpenStreetMap)</li>
                <li><b>${stats.buildings}</b> building outlines${stats.buildingsTagged ? ` (${stats.buildingsTagged} with mapped height or floors)` : ''}</li>
                <li><b>${stats.signals}</b> signal-controlled junctions, stop & give-way signs, speed limits where tagged</li>
                <li><b>${stats.trees}</b> individually mapped trees · <b>${stats.lamps}</b> mapped street lamps</li>
                <li><b>${stats.parks}</b> parks · <b>${stats.parking}</b> car parks · <b>${stats.water}</b> water features</li>
                <li>Ground height from open elevation data${stats.terrainNote ? ' — unavailable here' : ''}</li>
                ${stats.imagery > 0 && html`<li>Ground and roof colours from the real aerial photo; <b>${stats.imgTrees}</b> trees placed where the photo shows tree canopies</li>`}
              </ul></div>
              <div><h3>Generated (not real)</h3><ul>
                <li>Window, door and garage styles, roof shapes, and wall colours unless tagged${stats.imagery ? '' : '; roof colours'}</li>
                <li>Building heights where the map has no height or floors</li>
                <li>Sidewalks where not tagged, street & yard trees (${stats.genTrees}), ${stats.genLamps} street lamps, driveways</li>
                <li>Parked cars, traffic and pedestrians</li>
                ${stats.genHouses > 0 && html`<li><b>${stats.genHouses}</b> houses where the map has streets but no building outlines</li>`}
              </ul></div>
            </div>
            <p className="hint">Source: ${stats.source === 'tiles' ? 'OpenFreeMap vector tiles (fast backup) — no signal, lane, lamp or tree details' : 'OpenStreetMap via the Overpass API (full detail)'}</p>
            <p className="attrib">Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>${stats.source === 'tiles' ? html` · Tiles: <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © OpenMapTiles` : ''} · Elevation: Terrain Tiles on AWS${stats.imagery ? ' · Imagery © Esri, Maxar, Earthstar Geographics' : ''}${photo ? ' · Photorealistic 3D: Google' + (game.photo && game.photo.attributions() ? ' (' + game.photo.attributions() + ')' : '') : ''}</p>
          `}
        </div>
        <div className="modal-foot">
          ${HOSTED && html`<button className="btn" onClick=${() => hostSend('close')}><${Icon} d=${I.map} size=${18} /> Back to the REALITY AI map</button>`}
          <button className="btn ghost" onClick=${onExit}>${HOSTED ? 'Drive somewhere else' : 'Exit to menu'}</button>
        </div>
      </div>
    </div>`;
}

// ================= FULL MAP =================
function FullMap({ game, onClose }) {
  const cvs = useRef(null);
  const [view, setView] = useState(() => ({ cx: game.player?.x || 0, cz: game.player?.z || 0, scale: 0.55, marker: null }));
  const drag = useRef(null);
  const pts = useRef(new Map());
  useEffect(() => {
    let raf;
    const draw = () => {
      if (cvs.current) game.drawFullMap(cvs.current, view);
      raf = setTimeout(draw, 400);
    };
    draw();
    return () => clearTimeout(raf);
  }, [view, game]);
  const toWorld = (clientX, clientY) => {
    const r = cvs.current.getBoundingClientRect();
    return { x: view.cx + (clientX - r.left - r.width / 2) / view.scale, z: view.cz + (clientY - r.top - r.height / 2) / view.scale };
  };
  const down = (e) => {
    cvs.current.setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    drag.current = { moved: 0, d0: null, s0: view.scale };
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      drag.current.d0 = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };
  const move = (e) => {
    const p = pts.current.get(e.pointerId);
    if (!p || !drag.current) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (pts.current.size === 2 && drag.current.d0) {
      const [a, b] = [...pts.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      setView((v) => ({ ...v, scale: clamp(drag.current.s0 * (d / drag.current.d0), 0.08, 4) }));
      drag.current.moved += 10;
      return;
    }
    drag.current.moved += Math.abs(dx) + Math.abs(dy);
    setView((v) => ({ ...v, cx: v.cx - dx / v.scale, cz: v.cz - dy / v.scale }));
  };
  const up = (e) => {
    pts.current.delete(e.pointerId);
    if (drag.current && drag.current.moved < 6 && pts.current.size === 0) {
      const w = toWorld(e.clientX, e.clientY);
      setView((v) => ({ ...v, marker: w }));
    }
    if (pts.current.size === 0) drag.current = null;
  };
  const wheel = (e) => {
    const k = Math.exp(-e.deltaY * 0.0015);
    setView((v) => ({ ...v, scale: clamp(v.scale * k, 0.08, 4) }));
  };
  const goHere = () => {
    if (view.marker && game.teleport(view.marker.x, view.marker.z)) onClose();
  };
  const b = game.loadedBounds();
  return html`
    <div className="fullmap">
      <canvas ref=${cvs} onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up} onWheel=${wheel}></canvas>
      <div className="fm-top">
        <div><b>Map</b><small>Drag to move · pinch or scroll to zoom · tap a street, then “Drive here”. Loaded area ${(Math.max(0, b[2] - b[0]) / 1000).toFixed(1)} × ${(Math.max(0, b[3] - b[1]) / 1000).toFixed(1)} km — more loads as you drive.</small></div>
        <button className="icon" aria-label="Close map" onClick=${onClose}><${Icon} d=${I.close} /></button>
      </div>
      <div className="fm-bottom">
        <button className="btn" onClick=${() => setView((v) => ({ ...v, cx: game.player.x, cz: game.player.z }))}>Centre on car</button>
        <button className="btn" onClick=${() => setView((v) => ({ ...v, scale: clamp(v.scale * 1.4, 0.08, 4) }))}>+</button>
        <button className="btn" onClick=${() => setView((v) => ({ ...v, scale: clamp(v.scale / 1.4, 0.08, 4) }))}>−</button>
        <button className="btn primary" disabled=${!view.marker} onClick=${goHere}>Drive here</button>
      </div>
      <div className="fm-attrib">© OpenStreetMap contributors</div>
    </div>`;
}

function RotatePrompt() {
  return html`<div className="rotate"><div className="rot-phone"><${Icon} d=${I.phone} size=${64} /></div><h2>Rotate your phone</h2><p>Turn your phone sideways to drive. The game is paused.</p></div>`;
}
