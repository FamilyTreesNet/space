/**
 * gedcom-3d — entry point. Reads `?ged=` (same origin only, unless the build
 * allows other sites) and `?root=`, builds the model, and wires scene and UI. Any GEDCOM can
 * also be opened from disk or dropped on the page; the browser reads it
 * locally and it replaces the tree in place.
 */

import './style.css';
import {computeEvidence} from './evidence';
import {Context, GNode, GraphData, buildGraph, lineageNodeIds} from './graph';
import {t, translateDocument} from './i18n';
import {computeLines, deepestPedigree, defaultAnchors} from './lines';
import {setDateFormat, yearText} from './gedcom/date';
import {decodeGedcom} from './gedcom/decode';
import {fetchGed} from './gedcom/fetch';
import {Tree, buildTree} from './model';
import {STATE_KEY, Settings, loadState, saveState} from './settings';
import {Soundscape} from './sound';
import {computeGenerations, computeTimes} from './timeline';
import {View} from './scene/view';
import {Impact, SettingsGui} from './ui/gui';
import {clearLegend, renderLegend} from './ui/legend';
import {Panel} from './ui/panel';
import {installOpen, toast} from './ui/open';
import {installSearch} from './ui/search';
import {installSite, siteMenu, type Picked, type Shown, type SiteMenu} from './ui/tabs';
import {factsOf, ownMenu, type Facts} from './ui/menu';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

/** A loaded file: the tree and where it came from. */
interface Source {
  tree: Tree;
  /** Shown in the top bar. */
  name: string;
  /** Keys what is remembered per file: anchors, positions, camera. */
  key: string;
  /** Loaded from the page's own `?ged=`, so `root=` in the URL belongs to it. */
  fromUrl: boolean;
  root?: string;
}

function anchorKey(source: string, root: string) {
  return `gedcom3d:anchors:${source}:${root}`;
}

function storedAnchors(source: string, root: string): string[] | undefined {
  try {
    const raw = localStorage.getItem(anchorKey(source, root));
    return raw ? (JSON.parse(raw) as string[]) : undefined;
  } catch {
    return undefined;
  }
}

function storeAnchors(source: string, root: string, anchors: string[] | undefined) {
  try {
    if (anchors) localStorage.setItem(anchorKey(source, root), JSON.stringify(anchors));
    else localStorage.removeItem(anchorKey(source, root));
  } catch {
    // not persisted
  }
}

function makeContext(
  tree: Tree,
  root: string,
  source: string,
  evidence = computeEvidence(tree, {seed: root}),
  times = computeTimes(tree),
): Context {
  const anchors = (storedAnchors(source, root) ?? defaultAnchors(tree, root)).filter((a) => tree.persons.has(a));
  const {lines, info} = computeLines(tree, root, anchors);
  return {tree, evidence, times, generations: computeGenerations(tree, root), lines, lineInfo: info, root};
}

/** The URL's root=, else the person with the deepest pedigree. */
function pickRoot(tree: Tree, wanted?: string): string {
  if (wanted && tree.persons.has(wanted)) return wanted;
  return deepestPedigree(tree) ?? tree.persons.keys().next().value ?? '';
}

/** The file to show at start: `?ged=`, else the build's default (the demo on Pages), else none. */
function initialGed(params: URLSearchParams): string | undefined {
  return params.get('ged') ?? (import.meta.env.VITE_DEFAULT_GED || undefined);
}

async function fromUrl(gedPath: string, params: URLSearchParams): Promise<Source> {
  const {url: gedUrl, outside, bytes} = await fetchGed(gedPath);
  const {text, warning} = decodeGedcom(bytes);
  if (warning) toast(warning);
  return {
    tree: buildTree(text, outside ? null : gedUrl.href), // no media from other sites
    name: decodeURIComponent(gedUrl.pathname.split('/').pop() ?? gedPath),
    key: `url:${outside ? gedUrl.href : gedUrl.pathname}`,
    fromUrl: true,
    root: params.get('root') ?? undefined,
  };
}

/** The file and person on screen, for the site's tabs and files. A file opened from disk has no address. */
const shown: Shown = {ged: null, person: null, name: null};
const siteParts: {refresh(): void; showPhotos?(on: boolean): void}[] = [];
function showing(ged: string | null, person: string | null, name = shown.name) {
  Object.assign(shown, {ged, person, name});
  for (const part of siteParts) part.refresh();
}
/** Opens another of the site's files, as a link to it would. */
function openPicked({ged, person}: Picked) {
  const params = new URLSearchParams(location.search);
  params.set('ged', ged);
  params.delete('root');
  if (person) params.set('person', person);
  else params.delete('person');
  location.assign(`${location.pathname}?${params}`);
}
const pathOf = (src: Source) => (src.fromUrl ? src.key.replace(/^url:/, '') : null);

async function fromFile(file: File): Promise<Source | undefined> {
  const {text, warning} = decodeGedcom(await file.arrayBuffer());
  // Media paths resolve as if the file sat in data/ on this server: a file
  // whose media live in ../media/ next to it still finds them, and nothing
  // is ever fetched from another host.
  const tree = buildTree(text, new URL(`/data/${encodeURIComponent(file.name)}`, location.href).href);
  if (!/^\s*0\s+HEAD\b/m.test(text.slice(0, 2000)) || !tree.persons.size) {
    toast(t('app.notGedcom', {name: file.name}), 'error');
    return undefined;
  }
  if (warning) toast(warning);
  return {tree, name: file.name, key: `file:${file.name}:${file.size}:${file.lastModified}`, fromUrl: false};
}

interface App {
  replace(src: Source): void;
  selectPerson(id: string): void;
  facts(): Facts;
}

function createApp(src: Source): App {
  const params = new URLSearchParams(location.search);
  let tree = src.tree;
  let source = src;
  let root = pickRoot(tree, src.root);

  let ctx = makeContext(tree, root, source.key);
  showing(pathOf(src), src.fromUrl && tree.persons.has(params.get('person') ?? '') ? params.get('person') : root, src.name.replace(/\.ged$/i, ''));
  const s: Settings = loadState();
  setDateFormat(s.dateFormat);
  let data: GraphData;
  const sound = new Soundscape(s);
  /** People are drawn as lifelines while flying through; what is saved is their usual shape. */
  let shapeBeforeFlight: Settings['personShape'] | null = null;
  const save = () => saveState(shapeBeforeFlight ? {...s, personShape: shapeBeforeFlight} : s);

  const view = new View($('#scene'), ctx, s, {
    onSelect: (n) => select(n, false),
    onHover: () => {},
    onCamera: (dir, distance) => sound.camera({dir, distance}),
    onFlight: (on) => {
      flightShape(on);
      showFly();
    },
  });
  view.setSource(source.key);

  function selectPerson(id: string) {
    showing(shown.ged, id);
    const n = view.findPerson(id);
    if (n) select(n, true);
    else {
      // Outside the current filter: show the panel anyway.
      view.select(null);
      chosen = tree.persons.get(id)?.name ?? id;
      updateTitle();
      showSettings(false);
      document.body.classList.add('panel-open');
      panel.show({id: `p:${id}`, kind: 'person', ref: id, label: tree.persons.get(id)?.name ?? id, estimated: false, weight: 1});
    }
  }

  const panel = new Panel($('#panel'), ctx, {
    selectPerson,
    setRoot: (id) => setRoot(id),
    toggleAnchor: (id) => {
      const current = ctx.lines.map((l) => l.anchor);
      const next = current.includes(id) ? current.filter((a) => a !== id) : [...current, id];
      storeAnchors(source.key, root, next);
      recontext();
    },
    isAnchor: (id) => ctx.lines.some((l) => l.anchor === id),
    close: () => select(null, false),
  });

  let selectedId: string | null = null;
  let chosen: string | null = null;
  const settingsToggle = $<HTMLButtonElement>('#settings-toggle');
  function showSettings(open: boolean) {
    gui.gui.open(open);
    settingsToggle.setAttribute('aria-expanded', String(open));
  }

  function select(n: GNode | null, fly: boolean) {
    selectedId = n?.id ?? null;
    chosen = n?.label ?? null;
    if (n?.kind === 'person') showing(shown.ged, n.ref);
    view.select(n);
    panel.show(n);
    document.body.classList.toggle('panel-open', !!n);
    view.updateLabels();
    legendPicked = false;
    clearLegend($('#legend'));
    updateTitle();
    if (n) showSettings(false);
    if (n) playNetwork(n);
    if (n && fly) view.flyTo(n);
  }

  /** Sound the family network of a clicked person, in the key of their generation. */
  function playNetwork(n: GNode) {
    if (n.kind !== 'person') return sound.network(2, hash(n.id));
    let size = 0;
    for (const id of lineageNodeIds(ctx, n.ref, data)) if (id.startsWith('p:')) size++;
    sound.network(size, ctx.generations.get(n.ref) ?? hash(n.ref));
  }

  function hash(text: string): number {
    let h = 0;
    for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h;
  }

  // --- legend: an entry clicked lights its persons ------------------------------------
  let legendPicked = false;
  function drawLegend() {
    if (legendPicked) {
      view.highlightPersons(null);
      chosen = null;
      updateTitle();
    }
    legendPicked = false;
    renderLegend($('#legend'), ctx, s, data, (entry, persons) => {
      panel.show(null);
      document.body.classList.remove('panel-open');
      legendPicked = !!entry;
      chosen = entry?.label ?? null;
      updateTitle();
      view.highlightPersons(entry ? persons : null);
      view.updateLabels();
      if (entry) sound.network(persons.size, hash(entry.label));
    });
  }

  function rebuildGraph() {
    data = buildGraph(ctx, s);
    view.setData(data);
    drawLegend();
    updateTimebar();
  }

  function recontext() {
    ctx = makeContext(tree, root, source.key, ctx.evidence, ctx.times);
    view.ctx = ctx;
    panel.setContext(ctx);
    gui.buildLineColors();
    rebuildGraph();
    view.rebuildObjects();
  }

  function setRoot(id: string) {
    root = id;
    // The URL's root= names a person of the URL's file, not of a dropped one.
    if (source.fromUrl) {
      params.set('root', id);
      history.replaceState(null, '', `${location.pathname}?${params}`);
    }
    recontext();
  }

  /** The browser title: what is selected, the highlighted year, then the file. */
  function updateTitle() {
    const year = s.cursor && s.timeMode === 'year' ? yearText(s.cursorYear) : null;
    document.title = [chosen, year, source.name.replace(/\.ged$/i, '')].filter(Boolean).join(' · ');
  }

  function showSourceName() {
    updateTitle();
    $('#source').textContent = source.name;
    $('#source').title = source.fromUrl ? source.name : t('app.fromFile', {name: source.name});
  }

  const gui = new SettingsGui(s, {
    changed: (impact: Impact) => {
      apply(impact);
      save();
    },
    replace: (next) => {
      gui.rebind(next);
      save();
      view.applyStyle(s);
      rebuildGraph();
      view.repin();
      view.setCursor();
      sound.apply(s);
      showMute();
    },
    lineLabels: () => ctx.lines.map((l) => l.label),
    resetAnchors: () => {
      storeAnchors(source.key, root, undefined);
      recontext();
    },
    overview: () => view.overview(),
  });
  // The date format can also be changed on the family tree page, open in another tab.
  addEventListener('storage', (e) => {
    if (e.key !== STATE_KEY) return;
    const {dateFormat} = loadState();
    if (dateFormat === s.dateFormat) return;
    s.dateFormat = dateFormat;
    gui.gui.controllersRecursive().forEach((c) => c.updateDisplay());
    apply('dates');
  });
  const settingsActions = $('#settings-actions');
  gui.gui.domElement.querySelector('.lil-children')?.prepend(settingsActions);
  settingsActions.hidden = false;

  function apply(impact: Impact) {
    switch (impact) {
      case 'dates':
        setDateFormat(s.dateFormat);
        if (Object.values(s.events).some(Boolean)) rebuildGraph(); // event nodes carry their date in their name
        panel.refresh();
        break;
      case 'style':
        view.applyStyle(s);
        break;
      case 'objects':
        view.applyStyle(s);
        view.rebuildObjects();
        drawLegend();
        break;
      case 'repin':
        view.repin();
        updateTimebar();
        break;
      case 'layout':
        view.relayout();
        break;
      case 'graph':
        rebuildGraph();
        break;
      case 'grid':
      case 'cursor':
        view.setCursor();
        updateTimebar();
        break;
      case 'labels':
        view.updateLabels();
        break;
      case 'highlight':
        view.refreshHighlight();
        break;
      case 'sound':
        sound.apply(s);
        showMute();
        break;
      case 'motion':
        break;
    }
  }

  // --- play and mute ------------------------------------------------------------------
  const playButton = $<HTMLButtonElement>('#play');
  const muteButton = $<HTMLButtonElement>('#mute');
  function showPlay() {
    playButton.setAttribute('aria-pressed', String(view.playing));
    playButton.title = t(view.playing ? 'app.pause' : 'app.play');
  }
  function showMute() {
    muteButton.setAttribute('aria-pressed', String(!s.sound));
    muteButton.title = t(s.sound ? 'app.mute' : 'app.unmute');
  }
  function togglePlay() {
    if (!view.playing && view.flying) view.flyThrough(false);
    view.play(!view.playing);
    showPlay();
  }
  const flyButton = $<HTMLButtonElement>('#fly');
  function showFly() {
    flyButton.setAttribute('aria-pressed', String(view.flying));
    flyButton.title = t(view.flying ? 'app.flyStop' : 'app.fly');
  }
  function flightShape(on: boolean) {
    const next = on ? 'lifeline' : shapeBeforeFlight;
    if (on) shapeBeforeFlight = s.personShape;
    else shapeBeforeFlight = null;
    if (!next || next === s.personShape) return;
    s.personShape = next;
    apply('objects');
    gui.gui.controllersRecursive().forEach((c) => c.updateDisplay());
  }
  function toggleFly() {
    if (!view.flying && view.playing) {
      view.play(false);
      showPlay();
    }
    view.flyThrough(!view.flying);
    showFly();
  }
  flyButton.addEventListener('click', toggleFly);
  showFly();
  function toggleMute() {
    s.sound = !s.sound;
    sound.apply(s);
    save();
    showMute();
    gui.gui.controllersRecursive().forEach((c) => c.updateDisplay());
  }
  playButton.addEventListener('click', togglePlay);
  $('#scene').addEventListener('dblclick', togglePlay);
  muteButton.addEventListener('click', toggleMute);
  showPlay();
  showMute();

  // --- time bar -------------------------------------------------------------------
  const slider = $<HTMLInputElement>('#year');
  const yearOut = $('#year-out');
  const cursorBox = $<HTMLInputElement>('#cursor');
  function updateTimebar() {
    const years = data.nodes.map((n) => n.year).filter((y): y is number => y !== undefined);
    if (years.length) {
      const from = Math.floor(Math.min(...years) / 10) * 10;
      const to = Math.ceil(Math.max(...years) / 10) * 10;
      slider.min = String(from);
      slider.max = String(to);
      s.cursorYear = Math.min(to, Math.max(from, s.cursorYear)); // the year last looked at may be from another tree
    }
    slider.value = String(s.cursorYear);
    yearOut.textContent = yearText(s.cursorYear);
    cursorBox.checked = s.cursor;
    $('#timebar').classList.toggle('disabled', s.timeMode !== 'year');
    updateTitle();
    gui.gui.controllersRecursive().forEach((c) => c.updateDisplay());
  }
  slider.addEventListener('input', () => {
    s.cursorYear = Number(slider.value);
    yearOut.textContent = yearText(s.cursorYear);
    updateTitle();
    view.travelTo(s.cursorYear);
    if (s.cursor) view.setCursor();
    save();
    gui.gui.controllersRecursive().forEach((c) => c.updateDisplay());
  });
  cursorBox.addEventListener('change', () => {
    s.cursor = cursorBox.checked;
    updateTitle();
    view.setCursor();
    save();
    gui.gui.controllersRecursive().forEach((c) => c.updateDisplay());
  });

  // --- search and keys --------------------------------------------------------------
  installSearch($<HTMLInputElement>('#search'), $('#results'), () => tree, selectPerson);
  window.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    const step = e.shiftKey ? 60 : 20;
    if (e.key === 'Escape') {
      select(null, false);
      showSettings(false);
    } else if (e.metaKey || e.ctrlKey || e.altKey) return;
    else if (e.key === 't' || e.key === 'T') togglePlay();
    else if (e.key === 'm' || e.key === 'M') toggleMute();
    else if (e.key === '/') {
      e.preventDefault();
      $<HTMLInputElement>('#search').focus();
    } else if (e.key === 'f' || e.key === 'F') view.overview();
    else if (e.key === 'ArrowUp' || e.key === 'PageUp') view.travel(step);
    else if (e.key === 'ArrowDown' || e.key === 'PageDown') view.travel(-step);
    else return;
    e.preventDefault();
  });
  $('#help-toggle').addEventListener('click', () => $('#help').classList.toggle('open'));
  settingsToggle.addEventListener('click', () => showSettings(gui.gui._closed));
  $('#settings-close').addEventListener('click', () => showSettings(false));

  // A handle for poking at the running viewer from the browser console.
  (window as unknown as {__gedcom3d: unknown}).__gedcom3d = {view, settings: s, gui: gui.gui, sound};
  view.applyStyle(s);
  rebuildGraph();
  view.setCursor();
  showSourceName();
  const wanted = src.fromUrl ? params.get('person') : null;
  if (wanted && tree.persons.has(wanted)) showPerson(wanted);
  else if (!view.restoreCamera()) settleOverview();

  function settleOverview() {
    view.overview(0);
    setTimeout(() => view.overview(1200), 2500);
  }

  /** Open with this person chosen, flying to them again once the layout settles. */
  function showPerson(id: string) {
    view.overview(0);
    selectPerson(id);
    setTimeout(() => {
      const n = view.findPerson(id);
      if (n && selectedId === n.id) view.flyTo(n, 1200);
    }, 2500);
  }

  return {
    selectPerson,
    facts: () => factsOf(source.name, tree),
    replace(next: Source) {
      select(null, false);
      tree = next.tree;
      source = next;
      root = pickRoot(tree, next.root);
      showing(pathOf(next), root, next.name.replace(/\.ged$/i, ''));
      view.forget();
      view.setSource(source.key);
      ctx = makeContext(tree, root, source.key);
      view.ctx = ctx;
      panel.setContext(ctx);
      gui.buildLineColors();
      rebuildGraph();
      view.rebuildObjects();
      showSourceName();
      if (!view.restoreCamera()) settleOverview();
    },
  };
}

/** The menu under the top bar: the site's (VITE_TABS_MODULE), or this viewer's own. It's fetched when first opened. */
function installMenu(box: HTMLElement, app: () => App | undefined) {
  const brand = $<HTMLButtonElement>('#brand');
  const top = $('#top');
  let menu: Promise<SiteMenu> | undefined;
  // Everything below the menu keeps its size and moves down, and the page scrolls (style.css).
  const makeRoom = () => {
    const bar = top.offsetHeight + 26;
    document.documentElement.style.setProperty('--menu-top', `${bar}px`);
    document.documentElement.style.setProperty('--menu-space', `${bar + box.offsetHeight}px`);
  };
  new ResizeObserver(makeRoom).observe(box);
  new ResizeObserver(makeRoom).observe(top);
  const changed = (section: string | null, hadFocus = false) => {
    document.documentElement.classList.toggle('menu-open', !!section);
    box.hidden = !section;
    brand.setAttribute('aria-expanded', String(!!section));
    for (const part of siteParts) part.showPhotos?.(section === 'gallery');
    if (hadFocus) brand.focus({preventScroll: true});
    makeRoom();
  };
  const choose = (person: string) => {
    app()?.selectPerson(person);
    scrollTo({top: document.documentElement.scrollHeight, behavior: 'smooth'});
  };
  const load = async () => {
    const made = (await siteMenu(box, {open: () => shown, choose, onChange: changed})) ?? ownMenu(box, () => app()?.facts() ?? null, changed);
    siteParts.push(made);
    return made;
  };
  const toggle = async (section?: string) => (await (menu ??= load())).toggle(section);
  brand.addEventListener('click', () => toggle());
  return {photos: () => void toggle('gallery')};
}

async function main() {
  translateDocument();
  let app: App | undefined;
  const {photos} = installMenu($('#menu'), () => app);
  installSite({tabs: $('#tabs'), files: $('#files')}, () => shown, openPicked, (part, name) => {
    siteParts.push(part);
    part.refresh();
    if (name !== 'files') return;
    $('#source').hidden = true; // the dropdown names the file
    $('#top').classList.add('has-files');
  }, photos);
  const loading = $('#loading');
  const show = (src: Source) => {
    if (app) app.replace(src);
    else app = createApp(src);
    loading.hidden = true;
    toast(t('app.loaded', {name: src.name, persons: src.tree.persons.size, families: src.tree.families.size}));
  };

  installOpen(async (file) => {
    try {
      const src = await fromFile(file);
      if (src) show(src);
    } catch (err) {
      toast(t('app.readFailed', {name: file.name, reason: (err as Error).message}), 'error');
      console.error(err);
    }
  });

  const params = new URLSearchParams(location.search);
  const ged = initialGed(params);
  if (!ged) {
    loading.classList.add('empty');
    $('#loading .why').textContent = '';
    return;
  }
  try {
    const src = await fromUrl(ged, params);
    if (!src.tree.persons.size) throw new Error(t('app.noPersons', {name: src.name}));
    app = createApp(src);
    loading.hidden = true;
  } catch (err) {
    // No tree from the server (a wrong ?ged=, or no server at all): offer to
    // open one from disk instead.
    loading.classList.add('empty');
    $('#loading .why').textContent = t('app.noTree', {reason: (err as Error).message});
    console.error(err);
  }
}

main();
