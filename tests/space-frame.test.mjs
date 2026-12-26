import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const HTML_PATH = path.join(REPO_ROOT, 'Space-Frame.html');
const HTML_SOURCE = fs.readFileSync(HTML_PATH, 'utf8');

function extractMainScript(html) {
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'Space-Frame.html must contain an inline <script> block');
  return match[1];
}

function createCanvasMock() {
  const calls = [];
  const ctx = {
    calls,
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    setTransform: (...args) => calls.push(['setTransform', ...args]),
    clearRect: (...args) => calls.push(['clearRect', ...args]),
    beginPath: () => calls.push(['beginPath']),
    arc: (...args) => calls.push(['arc', ...args]),
    ellipse: (...args) => calls.push(['ellipse', ...args]),
    moveTo: (...args) => calls.push(['moveTo', ...args]),
    lineTo: (...args) => calls.push(['lineTo', ...args]),
    fill: () => calls.push(['fill']),
    stroke: () => calls.push(['stroke']),
    fillText: (...args) => calls.push(['fillText', ...args]),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  return {
    tagName: 'CANVAS',
    width: 0,
    height: 0,
    style: {},
    listeners: {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 800 }),
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of this.listeners[type] || []) fn(event);
    },
  };
}

class FakeElement {
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.className = '';
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this._innerHTML = '';
    this._textContent = '';
    this.value = '';
    this.clientWidth = 960;
    this.clientHeight = 800;
    this.offsetWidth = 140;
    this.offsetHeight = 24;
    this.focused = false;
    this.classList = {
      add: (...cls) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        cls.forEach(c => set.add(c));
        this.className = [...set].join(' ');
      },
      remove: (...cls) => {
        const set = new Set(this.className.split(/\s+/).filter(Boolean));
        cls.forEach(c => set.delete(c));
        this.className = [...set].join(' ');
      },
      toggle: (c, force) => {
        const has = this.classList.contains(c);
        const next = force === undefined ? !has : Boolean(force);
        if (next) this.classList.add(c);
        else this.classList.remove(c);
        return next;
      },
      contains: c => this.className.split(/\s+/).includes(c),
    };
  }
  set innerHTML(html) {
    this._innerHTML = String(html);
    this.children = [];
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set textContent(val) {
    this._textContent = String(val);
  }
  get textContent() {
    return this._textContent;
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
  }
  getAttribute(k) {
    return this.attributes[k] ?? null;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  dispatch(type, event = {}) {
    for (const fn of this.listeners[type] || []) fn(event);
  }
  focus() {
    this.focused = true;
  }
  blur() {
    this.focused = false;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  querySelectorAll(sel) {
    const out = [];
    const cls = sel.startsWith('.') ? sel.slice(1) : null;
    const walk = node => {
      for (const ch of node.children) {
        if (cls && ch.classList.contains(cls)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
}

function bootApp({ innerWidth = 1280, innerHeight = 800, devicePixelRatio = 1 } = {}) {
  const solarCanvas = createCanvasMock();
  const starCanvas = createCanvasMock();

  const ids = [
    'landing', 'sidebar', 'sidebar-backdrop', 'toggle-sidebar',
    'search', 'search-clear', 'search-empty', 'body-list',
    's-missions', 's-active', 's-planned', 's-bodies',
    'ls-bodies', 'ls-missions', 'ls-moons', 'ls-years',
    'canvas-wrap', 'hud-date', 'hud-zoom', 'hud-body', 'hud-scale',
    'detail-panel', 'detail-content', 'close-panel', 'flyto-toast',
    'time-scrubber', 'year-slider', 'scrub-year-lbl',
    'btn-orbits', 'btn-labels', 'btn-trails', 'btn-moons', 'btn-belt', 'btn-scrub',
    'btn-pause', 'speed-lbl', 'tooltip',
  ];
  const elements = new Map();
  for (const id of ids) elements.set(id, new FakeElement(id === 'search' || id === 'year-slider' ? 'input' : 'div', id));
  elements.set('solar-canvas', solarCanvas);
  elements.set('star-canvas', starCanvas);

  const eraTabs = ['all', 'past', 'present', 'future'].map(era => {
    const btn = new FakeElement('button');
    btn.className = era === 'all' ? 'era-tab active' : 'era-tab';
    btn.dataset.era = era;
    return btn;
  });

  const windowListeners = {};
  const rafQueue = [];

  const documentMock = {
    getElementById: id => elements.get(id) || null,
    createElement: tag => new FakeElement(tag),
    querySelectorAll: sel => {
      if (sel === '.era-tab') return eraTabs;
      if (sel === '.body-item') return elements.get('body-list').querySelectorAll('.body-item');
      if (sel === '.list-section') return elements.get('body-list').querySelectorAll('.list-section');
      return [];
    },
  };

  const windowMock = {
    innerWidth,
    innerHeight,
    devicePixelRatio,
    addEventListener(type, fn) {
      (windowListeners[type] ||= []).push(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of windowListeners[type] || []) fn(event);
    },
  };

  const sandbox = {
    window: windowMock,
    document: documentMock,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    parseFloat,
    parseInt,
    isFinite,
    console,
    setTimeout: (fn) => {
      const id = rafQueue.length + 1;
      rafQueue.push({ id, fn });
      return id;
    },
    clearTimeout: () => {},
    requestAnimationFrame: fn => {
      rafQueue.push({ fn });
      return rafQueue.length;
    },
  };

  const script = extractMainScript(HTML_SOURCE);
  // Expose top-level const/let bindings for direct inspection in tests
  const wrapped = `${script}\n;globalThis.__SF = { AU, SUN, PLANETS, PLANET_ORDER, DWARFS, S, hitmap, hitTest, orbitalPos, orbitEllipseSemiMinor, escapeHtml, filterMissionsByEra, computeCatalogStats, drawFrame, loop, selectBody, showSunPanel, showMoonPanel, closePanel, flyTo, filterList, clearSearch, setEra, toggle, toggleScrubber, onScrub, jumpToYear, toggleSidebar, closeMobileSidebar, syncResponsiveLayout, togglePause, changeSpeed, zoom, resetView, launchApp, buildStars, resizeCanvases, mulberry32, MIN_YEAR, MAX_YEAR };`;

  vm.createContext(sandbox);
  vm.runInContext(wrapped, sandbox, { filename: 'Space-Frame.html' });

  return {
    sf: sandbox.__SF,
    elements,
    eraTabs,
    solarCanvas,
    starCanvas,
    windowMock,
  };
}

test('HTML static hygiene, security attributes, and script syntax', () => {
  assert.match(HTML_SOURCE, /<!DOCTYPE html>/i);
  assert.match(HTML_SOURCE, /not authoritative ephemeris data/i, 'Metadata disclaimer must be preserved');
  assert.match(HTML_SOURCE, /ILLUSTRATIVE SCALE · NOT EPHEMERIS/, 'In-app scale disclaimer must be visible');

  // External target="_blank" links must include rel="noopener noreferrer"
  const blankLinks = HTML_SOURCE.match(/<a\b[^>]*target="_blank"[^>]*>/g) || [];
  assert.ok(blankLinks.length > 0, 'Expected at least one external link');
  for (const link of blankLinks) {
    assert.match(link, /rel="noopener noreferrer"/, `Missing rel="noopener noreferrer" on ${link}`);
  }

  // Regression: never serialize objects into inline onclick attributes
  assert.doesNotMatch(HTML_SOURCE, /onclick="showMoonPanel\(\$\{JSON\.stringify/, 'Inline JSON.stringify onclick must not exist');

  // Inline script must parse cleanly with zero syntax errors
  const script = extractMainScript(HTML_SOURCE);
  assert.doesNotThrow(() => new vm.Script(script, { filename: 'Space-Frame.html' }));
});

test('orbitalPos Keplerian invariants and exact alignment with inclined orbit ellipse', () => {
  const { sf } = bootApp();
  const { PLANETS, DWARFS, orbitalPos, orbitEllipseSemiMinor } = sf;

  const allOrbiting = [...Object.values(PLANETS), ...DWARFS];
  const sampleTimes = [-43, -10, 0, 0.25, 1.3, 25, 100, 150];

  for (const b of allOrbiting) {
    // At t = 0 (M = 0), planet must be at perihelion: x = a(1 - e), y = 0
    const peri = orbitalPos(b.sma, b.period, b.ecc, b.incl, 0);
    assert.ok(Math.abs(peri.x - b.sma * (1 - b.ecc)) < 1e-9, `${b.name} perihelion x mismatch`);
    assert.ok(Math.abs(peri.y) < 1e-9, `${b.name} perihelion y should be 0`);

    // At t = period / 2 (M = PI), planet must be at aphelion: x = -a(1 + e), y = 0
    const aph = orbitalPos(b.sma, b.period, b.ecc, b.incl, b.period / 2);
    assert.ok(Math.abs(aph.x - (-b.sma * (1 + b.ecc))) < 1e-7, `${b.name} aphelion x mismatch`);
    assert.ok(Math.abs(aph.y) < 1e-7, `${b.name} aphelion y should be 0`);

    // At EVERY time (including negative pre-2000 years), (pos.x, pos.y) must lie EXACTLY
    // on the drawn projected ellipse: ((x + a*e)/a)^2 + (y/bAxis)^2 === 1
    const a = b.sma;
    const bAxis = orbitEllipseSemiMinor(a, b.ecc, b.incl);
    const f = b.sma * b.ecc;
    for (const t of sampleTimes) {
      const pos = orbitalPos(b.sma, b.period, b.ecc, b.incl, t);
      const eq = Math.pow((pos.x + f) / a, 2) + Math.pow(pos.y / bAxis, 2);
      assert.ok(
        Math.abs(eq - 1) < 1e-9,
        `${b.name} drifted off its drawn ellipse at t=${t}: eq=${eq}`
      );
    }
  }
});

test('hitmap clears stale moon hitboxes when moons are toggled off & includes dwarfs', () => {
  const { sf } = bootApp();
  sf.drawFrame();

  // Sun, 8 planets, and 2 dwarfs must all be interactive in hitmap
  assert.ok(sf.hitmap['sun'], 'Sun missing from hitmap');
  for (const id of sf.PLANET_ORDER) {
    assert.ok(sf.hitmap[id], `Planet ${id} missing from hitmap`);
  }
  for (const d of sf.DWARFS) {
    assert.ok(sf.hitmap[d.id], `Dwarf planet ${d.id} missing from hitmap`);
  }

  // Turn moons ON -> 16 moon hitboxes appear
  sf.toggle('showMoons', 'btn-moons');
  sf.drawFrame();
  const moonsOn = Object.keys(sf.hitmap).filter(k => k.startsWith('moon:'));
  assert.equal(moonsOn.length, 16, 'Expected 16 moon hitboxes when showMoons is ON');

  // Turn moons OFF -> 0 moon hitboxes remain (regression test for ghost hitboxes)
  sf.toggle('showMoons', 'btn-moons');
  sf.drawFrame();
  const moonsOff = Object.keys(sf.hitmap).filter(k => k.startsWith('moon:'));
  assert.equal(moonsOff.length, 0, 'Ghost moon hitboxes persisted after disabling moons');
});

test('Triton orbits retrograde matching its description', () => {
  const { sf } = bootApp();
  sf.toggle('showMoons', 'btn-moons');

  sf.S.timeOffset = 0;
  sf.drawFrame();
  const triton0 = { ...sf.hitmap['moon:neptune:Triton'] };
  const proteus0 = { ...sf.hitmap['moon:neptune:Proteus'] };

  // Advance by a small fraction of a period
  sf.S.timeOffset = 0.0005;
  sf.drawFrame();
  const triton1 = { ...sf.hitmap['moon:neptune:Triton'] };
  const proteus1 = { ...sf.hitmap['moon:neptune:Proteus'] };

  // At angle=0 (+x), prograde increases y (dy > 0), retrograde decreases y (dy < 0)
  assert.ok(proteus1.sy > proteus0.sy, 'Prograde Proteus should move +y from angle 0');
  assert.ok(triton1.sy < triton0.sy, 'Retrograde Triton should move -y from angle 0');
});

test('dynamic landing & sidebar stats match actual catalog data', () => {
  const { sf, elements } = bootApp();
  const stats = sf.computeCatalogStats();

  assert.equal(stats.bodies, 11); // 1 Sun + 8 Planets + 2 Dwarfs
  assert.equal(stats.moons, 16);
  assert.ok(stats.total >= 48);

  assert.equal(elements.get('ls-bodies').textContent, String(stats.bodies));
  assert.equal(elements.get('ls-missions').textContent, String(stats.total));
  assert.equal(elements.get('ls-moons').textContent, String(stats.moons));
  assert.equal(elements.get('ls-years').textContent, `${sf.MIN_YEAR}–${sf.MAX_YEAR}`);
  assert.equal(elements.get('s-bodies').textContent, String(stats.bodies));
  assert.equal(elements.get('s-missions').textContent, String(stats.total));
});

test('selecting every body, dwarf, Sun, and every moon (including apostrophes/quotes) succeeds safely', () => {
  const { sf, elements } = bootApp();
  const detailContent = elements.get('detail-content');
  const hudBody = elements.get('hud-body');

  // Sun, Planets, and Dwarf planets
  for (const id of ['sun', ...sf.PLANET_ORDER, 'ceres', 'pluto']) {
    sf.selectBody(id);
    assert.equal(sf.S.selectedId, id);
    assert.ok(elements.get('detail-panel').classList.contains('visible'));
    assert.ok(detailContent.innerHTML.includes(sf.escapeHtml(id === 'sun' ? 'The Sun' : (sf.PLANETS[id] || sf.DWARFS.find(d => d.id === id)).name)));
    assert.equal(hudBody.style.display, 'block');
  }

  // Test every moon including Luna (contains "Earth's") and Mimas (contains '"Death Star"')
  for (const planet of Object.values(sf.PLANETS)) {
    for (const moon of planet.moons || []) {
      sf.showMoonPanel(moon, planet);
      assert.ok(detailContent.innerHTML.includes(sf.escapeHtml(moon.name)));
      assert.ok(detailContent.innerHTML.includes(`data-action="select-body"`));
      assert.ok(hudBody.textContent.includes(moon.name.toUpperCase()));
    }
  }

  // XSS neutralization
  const escaped = sf.escapeHtml(`<img src=x onerror="alert('xss')">`);
  assert.equal(escaped, '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;');

  // Close panel clears HUD body
  sf.closePanel();
  assert.equal(sf.S.selectedId, null);
  assert.equal(hudBody.style.display, 'none');
});

test('search matches bodies, missions, agencies, and moons and hides empty sections', () => {
  const { sf, elements } = bootApp();
  const bodyList = elements.get('body-list');
  const visibleIds = () =>
    bodyList
      .querySelectorAll('.body-item')
      .filter(el => el.style.display !== 'none')
      .map(el => el.dataset.id);
  const visibleSections = () =>
    bodyList.querySelectorAll('.list-section').filter(s => s.style.display !== 'none').length;

  // Mission search: Voyager visits Jupiter, Saturn, Uranus, Neptune
  sf.filterList('Voyager');
  assert.deepEqual(visibleIds(), ['jupiter', 'saturn', 'uranus', 'neptune']);
  assert.equal(visibleSections(), 1);
  assert.equal(elements.get('search-empty').style.display, 'none');

  // Sun mission search: Parker Solar Probe
  sf.filterList('Parker');
  assert.deepEqual(visibleIds(), ['sun']);
  assert.equal(visibleSections(), 1);

  // Dwarf mission search: New Horizons
  sf.filterList('New Horizons');
  assert.deepEqual(visibleIds(), ['pluto']);

  // Moon search: Europa
  sf.filterList('Europa');
  assert.deepEqual(visibleIds(), ['jupiter']);

  // Non-matching search shows empty state & hides all headers
  sf.filterList('zzz-nonexistent-mission');
  assert.deepEqual(visibleIds(), []);
  assert.equal(visibleSections(), 0);
  assert.equal(elements.get('search-empty').style.display, 'block');

  // Clear restores full list
  sf.clearSearch();
  assert.equal(visibleIds().length, 11);
  assert.equal(visibleSections(), 4);
});

test('era filter updates Sun, Planet, and Dwarf panels and sidebar badges', () => {
  const { sf, eraTabs, elements } = bootApp();

  sf.selectBody('sun');
  sf.setEra('past', eraTabs[1]);
  assert.ok(elements.get('detail-content').innerHTML.includes('Ulysses'));
  assert.ok(!elements.get('detail-content').innerHTML.includes('Parker Solar Probe'));

  // Future era: Mercury has 0 future missions -> muted
  sf.setEra('future', eraTabs[3]);
  const mercuryItem = elements
    .get('body-list')
    .querySelectorAll('.body-item')
    .find(el => el.dataset.id === 'mercury');
  assert.ok(mercuryItem.classList.contains('era-muted'));
});

test('timeline scrubber range (1930-2150), trail clearing, and dt tab-switch clamp', () => {
  const { sf, elements } = bootApp();
  sf.toggle('showTrails', 'btn-trails');
  sf.drawFrame();
  assert.ok(Object.keys(sf.S.trails).length > 0);

  // Jump to 2150 clamps properly and clears trails so no cross-system lines occur
  sf.jumpToYear(2150);
  assert.equal(sf.S.timeOffset, 150);
  assert.equal(elements.get('scrub-year-lbl').textContent, '2150');
  assert.equal(Object.keys(sf.S.trails).length, 0);

  // Out-of-range year clamps to [1930, 2150]
  sf.jumpToYear(1800);
  assert.equal(sf.S.timeOffset, -70);
  sf.jumpToYear(3000);
  assert.equal(sf.S.timeOffset, 150);

  // Opening scrubber while paused syncs slider immediately
  sf.togglePause();
  sf.S.timeOffset = -31; // 1969
  sf.toggleScrubber();
  assert.equal(elements.get('year-slider').value, '-31');
  assert.equal(elements.get('scrub-year-lbl').textContent, '1969');

  // dt clamp: simulating a 60-second background tab pause must not jump decades
  sf.togglePause(); // unpause
  sf.S.speedIdx = sf.S.speeds.length - 1; // 100x
  sf.S.lastTs = 1000;
  const before = sf.S.timeOffset;
  sf.loop(61000); // 60s later
  const delta = sf.S.timeOffset - before;
  assert.ok(delta <= 0.51, `Expected clamped dt <= 0.1s (delta <= 0.5 yr), got ${delta}`);
});

test('drag-pan does not close open panel and mobile tap selects directly via hitTest', () => {
  const { sf, solarCanvas, windowMock, elements } = bootApp();
  sf.drawFrame();

  // Open Earth panel
  sf.selectBody('earth');
  assert.ok(elements.get('detail-panel').classList.contains('visible'));

  // Simulate mousedown -> drag 60px -> mouseup -> click on empty space
  solarCanvas.dispatch('mousedown', { clientX: 100, clientY: 100 });
  windowMock.dispatch('mousemove', { clientX: 160, clientY: 100 });
  windowMock.dispatch('mouseup', {});
  solarCanvas.dispatch('click', { clientX: 160, clientY: 100 });

  // Panel must remain open after a pan drag!
  assert.ok(elements.get('detail-panel').classList.contains('visible'));
  assert.equal(sf.S.selectedId, 'earth');

  // Simulate mobile tap directly on Sun WITHOUT any prior mousemove
  sf.resetView();
  sf.drawFrame();
  sf.S.hoveredId = null;
  const sunHit = sf.hitmap['sun'];
  solarCanvas.dispatch('click', { clientX: sunHit.sx, clientY: sunHit.sy });
  assert.equal(sf.S.selectedId, 'sun');
});

test('mobile and desktop sidebar toggle works cleanly across breakpoint', () => {
  const { sf, elements, windowMock } = bootApp({ innerWidth: 390, innerHeight: 844 });
  const sidebar = elements.get('sidebar');
  const backdrop = elements.get('sidebar-backdrop');

  // Starts closed on mobile
  assert.equal(sf.S.sidebarOpen, false);
  assert.equal(sidebar.classList.contains('open'), false);

  // Tapping toggle opens drawer + backdrop
  sf.toggleSidebar();
  assert.equal(sf.S.sidebarOpen, true);
  assert.equal(sidebar.classList.contains('open'), true);
  assert.equal(backdrop.classList.contains('visible'), true);

  // Selecting a body on mobile auto-closes drawer
  sf.selectBody('mars');
  assert.equal(sf.S.sidebarOpen, false);
  assert.equal(sidebar.classList.contains('open'), false);

  // Resizing to desktop restores open sidebar cleanly
  windowMock.innerWidth = 1280;
  sf.syncResponsiveLayout();
  assert.equal(sf.S.sidebarOpen, true);
  assert.equal(sidebar.classList.contains('collapsed'), false);
  assert.equal(sidebar.classList.contains('open'), false);

  // Desktop toggle collapses sidebar
  sf.toggleSidebar();
  assert.equal(sf.S.sidebarOpen, false);
  assert.equal(sidebar.classList.contains('collapsed'), true);
});

test('wheel zoom anchors cursor point, flyTo tracks moving targets, and keyboard shortcuts work', () => {
  const { sf, solarCanvas, windowMock, elements } = bootApp();
  sf.launchApp();
  sf.drawFrame();

  // Wheel zoom toward cursor (200, 150) should keep the world point under cursor invariant
  const mx = 200;
  const my = 150;
  const beforeWx = (mx - sf.S.viewW / 2 - sf.S.cx) / sf.S.scale;
  const beforeWy = (my - sf.S.viewH / 2 - sf.S.cy) / sf.S.scale;
  solarCanvas.dispatch('wheel', {
    clientX: mx,
    clientY: my,
    deltaY: -100,
    preventDefault() {},
  });
  const afterWx = (mx - sf.S.viewW / 2 - sf.S.cx) / sf.S.scale;
  const afterWy = (my - sf.S.viewH / 2 - sf.S.cy) / sf.S.scale;
  assert.ok(Math.abs(beforeWx - afterWx) < 1e-6, 'Wheel zoom X drifted from cursor');
  assert.ok(Math.abs(beforeWy - afterWy) < 1e-6, 'Wheel zoom Y drifted from cursor');

  // flyTo works for Dwarf Planets (Pluto) and lands centered on live moving coordinates
  sf.flyTo('pluto');
  assert.equal(sf.S.flyTarget.id, 'pluto');
  let ts = 1000;
  sf.S.lastTs = ts;
  for (let i = 0; i < 30 && sf.S.flyTarget; i++) {
    ts += 50;
    sf.loop(ts);
  }
  assert.equal(sf.S.flyTarget, null);
  const pluto = sf.DWARFS.find(d => d.id === 'pluto');
  const pos = sf.orbitalPos(pluto.sma, pluto.period, pluto.ecc, pluto.incl, sf.S.timeOffset);
  assert.ok(Math.abs(sf.S.cx + pos.x * sf.S.scale) < 1e-3, 'flyTo did not land centered on Pluto X');
  assert.ok(Math.abs(sf.S.cy + pos.y * sf.S.scale) < 1e-3, 'flyTo did not land centered on Pluto Y');

  // Keyboard shortcuts
  const prevPaused = sf.S.paused;
  windowMock.dispatch('keydown', { key: ' ', target: { tagName: 'BODY' }, preventDefault() {} });
  assert.equal(sf.S.paused, !prevPaused);
  windowMock.dispatch('keydown', { key: 'm', target: { tagName: 'BODY' } });
  assert.equal(sf.S.showMoons, true);
  windowMock.dispatch('keydown', { key: 'b', target: { tagName: 'BODY' } });
  assert.equal(sf.S.showBelt, true);
  windowMock.dispatch('keydown', { key: '/', target: { tagName: 'BODY' }, preventDefault() {} });
  assert.equal(elements.get('search').focused, true);
});

