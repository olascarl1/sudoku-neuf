/* ==========================================================================
   Neuf — Sudoku · logique de l'application (vanilla JS, aucune dépendance)
   ========================================================================== */
(() => {
  'use strict';

  // ------------------------------------------------------------------ constantes
  const LEVELS = [
    { key: 'facile',    name: 'Facile',    base: 30,  desc: 'Beaucoup d’indices. Il suffit de repérer les cases où un seul chiffre est possible.' },
    { key: 'moyen',     name: 'Moyen',     base: 50,  desc: 'Moins d’indices, mais toujours résolvable par simple élimination.' },
    { key: 'difficile', name: 'Difficile', base: 80,  desc: 'Les notes deviennent utiles : candidats bloqués, paires et triplets.' },
    { key: 'maitre',    name: 'Maître',    base: 120, desc: 'Demande des techniques avancées comme le X-Wing, le Swordfish ou le Y-Wing.' },
    { key: 'extreme',   name: 'Extrême',   base: 160, desc: 'Au-delà des techniques classiques : chaînes, hypothèses et beaucoup de patience.' },
  ];
  const LEVEL = Object.fromEntries(LEVELS.map((l, rank) => [l.key, { ...l, rank }]));
  const MAX_MISTAKES = 3;
  const HINTS_PER_GAME = 3;
  const HISTORY_MAX = 120;

  const THEMES = [
    { key: 'dark',  name: 'Nuit',  icon: '#i-moon' },
    { key: 'day',   name: 'Jour',  icon: '#i-sun' },
    { key: 'light', name: 'Clair', icon: '#i-sunrise' },
  ];

  const SETTING_DEFS = [
    ['mistakeLimit',  'Limite d’erreurs',              'En solo, la partie s’arrête après 3 erreurs'],
    ['autoNotes',     'Effacement auto des notes',      'Retire le chiffre placé des notes voisines'],
    ['highlightArea', 'Surligner la zone',              'Ligne, colonne et bloc de la case choisie'],
    ['highlightSame', 'Surligner les chiffres identiques', 'Y compris dans les notes'],
    ['highlightDup',  'Signaler les doublons',          'Les cases en conflit passent en rouge'],
    ['hideUsed',      'Masquer les chiffres terminés',  'Sur le pavé numérique'],
    ['timer',         'Afficher le chrono',             ''],
    ['haptics',       'Vibrations',                     'Retour haptique sur iPhone'],
  ];
  const DEFAULT_SETTINGS = {
    theme: 'dark', mistakeLimit: true, autoNotes: true, highlightArea: true,
    highlightSame: true, highlightDup: true, hideUsed: true, timer: true, haptics: true, pseudo: '',
  };

  // Multijoueur : même origine en local (python3 server.py), sinon le service Render.
  const LOCAL = location.protocol.startsWith('http') && /^(localhost|127\.0\.0\.1|\[::1\]|192\.168\.|10\.)/.test(location.hostname);
  const API = window.NEUF_API || (LOCAL ? '' : 'https://sudoku-neuf-api.onrender.com');
  const SHARE_URL = 'https://sudoku-neuf.onrender.com';
  const MP_MISTAKES = [[1, '1'], [3, '3'], [5, '5'], [0, '∞']];

  // ------------------------------------------------------------------ géométrie
  const ROW = (i) => (i / 9) | 0;
  const COL = (i) => i % 9;
  const BOX = (i) => ((i / 27) | 0) * 3 + (((i % 9) / 3) | 0);
  const UNITS_OF = [];
  const PEERS = [];
  {
    const rows = [], cols = [], boxes = [];
    for (let k = 0; k < 9; k++) { rows.push([]); cols.push([]); boxes.push([]); }
    for (let i = 0; i < 81; i++) { rows[ROW(i)].push(i); cols[COL(i)].push(i); boxes[BOX(i)].push(i); }
    for (let i = 0; i < 81; i++) {
      UNITS_OF.push([rows[ROW(i)], cols[COL(i)], boxes[BOX(i)]]);
      const s = new Set([...rows[ROW(i)], ...cols[COL(i)], ...boxes[BOX(i)]]);
      s.delete(i);
      PEERS.push([...s]);
    }
  }
  const isPeer = (a, b) => a !== b && (ROW(a) === ROW(b) || COL(a) === COL(b) || BOX(a) === BOX(b));

  // ------------------------------------------------------------------ stockage
  const store = {
    get(k, d) { try { const v = localStorage.getItem('neuf.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('neuf.' + k, JSON.stringify(v)); } catch { /* quota */ } },
  };

  let settings = { ...DEFAULT_SETTINGS, ...store.get('settings', {}) };
  if (!THEMES.some((t) => t.key === settings.theme)) settings.theme = 'dark';
  let progress = store.get('progress', {});
  let stats = store.get('stats', {});
  let game = store.get('game', null);
  if (game && !(window.PUZZLES[game.level] && window.PUZZLES[game.level][game.index])) game = null;
  let mp = store.get('mp', null); // session multijoueur : { code, playerId, token, ready, phase, room }

  const ui = { screen: 'home', levelsTab: 'facile', statsTab: 'facile', paused: false, sheet: null, modal: false,
    create: { level: 'moyen', mistakes: 3, notes: true, hints: true } };

  const saveGame = () => store.set('game', game);
  const saveMp = () => store.set('mp', mp);
  const saveSettings = () => store.set('settings', settings);
  const saveAll = () => { store.set('progress', progress); store.set('stats', stats); saveGame(); };

  // ------------------------------------------------------------------ utilitaires
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtTime = (s) => {
    if (s == null) return '—';
    const h = (s / 3600) | 0, m = ((s % 3600) / 60) | 0, sec = s % 60;
    const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  };
  const fmtNum = (n) => n.toLocaleString('fr-FR');
  const ordinal = (n) => (n === 1 ? '1er' : `${n}e`);
  const lstats = (lv) => (stats[lv] ||= { played: 0, won: 0, perfect: 0, best: null, total: 0, streak: 0, bestStreak: 0 });
  const solvedCount = (lv) => Object.keys(progress[lv] || {}).length;
  const puzzleCount = (lv) => window.PUZZLES[lv].length;

  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 2200);
  }

  function haptic(kind) {
    if (!settings.haptics) return;
    try {
      const H = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics;
      if (H) {
        if (kind === 'error') H.notification({ type: 'ERROR' });
        else if (kind === 'success') H.notification({ type: 'SUCCESS' });
        else H.impact({ style: 'LIGHT' });
      } else if (navigator.vibrate) {
        navigator.vibrate(kind === 'error' ? [25, 40, 25] : kind === 'success' ? [15, 30, 15, 30, 40] : 8);
      }
    } catch { /* sans haptique */ }
  }

  // ------------------------------------------------------------------ thème
  function applyTheme() {
    const theme = THEMES.find((t) => t.key === settings.theme) || THEMES[0];
    document.documentElement.dataset.theme = theme.key;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = bg;
    $('#theme-btn use').setAttribute('href', theme.icon);
    $('#theme-btn').setAttribute('aria-label', `Apparence : ${theme.name}`);
    for (const b of document.querySelectorAll('#theme-menu [data-theme]')) {
      const on = b.dataset.theme === theme.key;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    }
  }
  function toggleThemeMenu(open) {
    const menu = $('#theme-menu');
    const show = open ?? menu.hidden;
    menu.hidden = !show;
    $('#theme-btn').setAttribute('aria-expanded', String(show));
  }

  // ------------------------------------------------------------------ modèle de partie
  function createGame(level, index, mpRules = null) {
    const pz = window.PUZZLES[level][index];
    return {
      level, index, id: pz.id,
      given: pz.p, solution: pz.s,
      values: [...pz.p].map(Number),
      notes: new Array(81).fill(0),
      awarded: new Array(81).fill(0),
      hinted: [],
      mistakes: 0,
      hints: mpRules ? (mpRules.hints ? HINTS_PER_GAME : 0) : HINTS_PER_GAME,
      score: 0, elapsed: 0,
      selected: pz.p.indexOf('0'),
      notesMode: false,
      history: [],
      status: 'playing',
      secondChance: false,
      mp: mpRules,
    };
  }

  const isGiven = (i) => game.given[i] !== '0';
  const sol = (i) => +game.solution[i];
  const isCorrect = (i) => game.values[i] !== 0 && game.values[i] === sol(i);
  const playable = () => game && game.status === 'playing' && !ui.paused && !ui.modal;
  const isSolved = () => game.values.every((v, i) => v === sol(i));
  const mistakeCap = () => (game.mp ? game.mp.mistakes : settings.mistakeLimit ? MAX_MISTAKES : 0);
  const notesAllowed = () => !game.mp || game.mp.notes;
  const hintsAllowed = () => !game.mp || game.mp.hints;
  const inMpGame = () => !!(game && game.mp && mp && mp.code === game.mp.code && mp.phase !== 'lobby');

  function progressPct() {
    let total = 0, done = 0;
    for (let i = 0; i < 81; i++) {
      if (isGiven(i)) continue;
      total++;
      if (isCorrect(i)) done++;
    }
    return total ? Math.floor((done * 100) / total) : 100;
  }

  function pushHistory() {
    game.history.push({ v: game.values.join(''), n: game.notes.slice(), s: game.selected });
    if (game.history.length > HISTORY_MAX) game.history.shift();
  }

  /** Abandonne la partie en cours (solo : casse la série ; multi : quitte la partie). */
  function abandonCurrent() {
    if (!game) return;
    if (game.mp) {
      if (mp && mp.code === game.mp.code) mpQuit();
    } else if (game.status === 'playing') {
      lstats(game.level).streak = 0;
      store.set('stats', stats);
    }
  }

  function nextIndex(level, after = -1) {
    const n = puzzleCount(level), done = progress[level] || {};
    for (let k = 1; k <= n; k++) {
      const i = (after + k) % n;
      if (!done[i]) return i;
    }
    return (after + 1) % n;
  }

  async function startGame(level, index) {
    if (game && game.status === 'playing') {
      if (!game.mp && game.level === level && game.index === index) return openGame();
      const ok = await confirmDialog(
        game.mp ? 'Partie multijoueur en cours' : 'Partie en cours',
        game.mp
          ? 'Vous allez quitter la partie multijoueur. Les autres joueurs continueront sans vous.'
          : `La grille ${LEVEL[game.level].name} n°${game.index + 1} n’est pas terminée. L’abandonner ?`,
        game.mp ? 'Quitter' : 'Abandonner'
      );
      if (!ok) return;
    }
    abandonCurrent();
    game = createGame(level, index);
    lstats(level).played++;
    saveAll();
    openGame();
  }

  function restartGame() {
    if (!game || game.mp) return;
    const { level, index } = game;
    abandonCurrent();
    game = createGame(level, index);
    lstats(level).played++;
    saveAll();
    closeSheet();
    closeModal();
    openGame();
  }

  function openGame() {
    ui.paused = false;
    showScreen('game');
    renderGame();
  }

  // ------------------------------------------------------------------ actions de jeu
  function select(i) {
    if (!game || ui.paused) return;
    game.selected = i;
    renderBoard();
  }

  function clearPeerNotes(i, d) {
    const m = ~(1 << d);
    for (const p of PEERS[i]) game.notes[p] &= m;
  }

  function onCorrect(i, d, { points }) {
    if (points && !game.awarded[i]) {
      game.score += LEVEL[game.level].base;
      game.awarded[i] = 1;
    }
    if (settings.autoNotes) clearPeerNotes(i, d);
    animateCell(i, 'pop');
    let delay = 0;
    for (const unit of UNITS_OF[i]) {
      if (unit.every((c) => isCorrect(c))) {
        if (points) game.score += LEVEL[game.level].base * 2;
        unit.forEach((c, k) => setTimeout(() => animateCell(c, 'flash'), delay + k * 25));
        delay += 60;
      }
    }
  }

  function inputDigit(d) {
    if (!playable()) return;
    const i = game.selected;
    if (i < 0) return toast('Choisissez une case');
    if (isGiven(i) || isCorrect(i)) return;
    if (game.notesMode) {
      if (game.values[i]) return;
      pushHistory();
      game.notes[i] ^= 1 << d;
      haptic('light');
      return afterChange();
    }
    if (game.values[i] === d) return;
    pushHistory();
    game.values[i] = d;
    game.notes[i] = 0;
    if (d === sol(i)) {
      haptic('light');
      onCorrect(i, d, { points: true });
      if (isSolved()) return win();
    } else {
      game.mistakes++;
      haptic('error');
      animateCell(i, 'shake');
      const cap = mistakeCap();
      if (cap && game.mistakes >= cap) {
        afterChange();
        return lose();
      }
    }
    afterChange();
  }

  function erase() {
    if (!playable()) return;
    const i = game.selected;
    if (i < 0 || isGiven(i)) return;
    if (isCorrect(i)) return toast('Ce chiffre est correct');
    if (!game.values[i] && !game.notes[i]) return;
    pushHistory();
    if (game.values[i]) game.values[i] = 0;
    else game.notes[i] = 0;
    afterChange();
  }

  function undo() {
    if (!playable()) return;
    const h = game.history.pop();
    if (!h) return toast('Rien à annuler');
    game.values = [...h.v].map(Number);
    game.notes = h.n;
    game.selected = h.s;
    game.hinted = game.hinted.filter((i) => game.values[i]);
    afterChange();
  }

  function toggleNotes() {
    if (!game || game.status !== 'playing' || !notesAllowed()) return;
    game.notesMode = !game.notesMode;
    renderInfo();
    renderNumpad();
    saveGame();
  }

  function pickHintCell() {
    let best = -1, bestN = 10;
    for (let i = 0; i < 81; i++) {
      if (isCorrect(i)) continue;
      let used = 0;
      for (const p of PEERS[i]) if (isCorrect(p)) used |= 1 << game.values[p];
      let n = 0;
      for (let d = 1; d <= 9; d++) if (!(used >> d & 1)) n++;
      if (n < bestN) { bestN = n; best = i; }
    }
    return best;
  }

  function hint() {
    if (!playable() || !hintsAllowed()) return;
    if (game.hints <= 0) return toast('Plus d’indice disponible pour cette grille');
    let i = game.selected;
    if (i < 0 || isGiven(i) || isCorrect(i)) i = pickHintCell();
    if (i < 0) return;
    pushHistory();
    const d = sol(i);
    game.values[i] = d;
    game.notes[i] = 0;
    game.awarded[i] = 1;
    game.hinted.push(i);
    game.hints--;
    game.selected = i;
    haptic('light');
    onCorrect(i, d, { points: false });
    if (isSolved()) return win();
    afterChange();
  }

  function setPaused(p) {
    if (!game || game.status !== 'playing') return;
    ui.paused = p;
    renderPause();
    saveGame();
  }

  function afterChange() {
    renderBoard();
    renderNumpad();
    renderInfo();
    saveGame();
    if (inMpGame()) renderMpBars();
  }

  // ------------------------------------------------------------------ fin de partie
  function waveBoard() {
    const board = $('#board');
    board.classList.remove('won');
    void board.offsetWidth;
    board.classList.add('won');
    setTimeout(() => board.classList.remove('won'), 1300);
  }

  function win() {
    game.status = 'won';
    game.selected = -1;
    game.history = [];
    if (game.mp) {
      saveGame();
      renderBoard(); renderNumpad(); renderInfo();
      haptic('success');
      waveBoard();
      mpTick(true);
      setTimeout(() => showMpResults(), 1300);
      return;
    }
    const lv = game.level, idx = game.index, t = game.elapsed;
    const s = lstats(lv);
    s.won++;
    s.total += t;
    const record = s.best == null || t < s.best;
    if (record) s.best = t;
    if (game.mistakes === 0) s.perfect++;
    s.streak++;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    const p = (progress[lv] ||= {});
    const prev = p[idx];
    p[idx] = {
      time: prev ? Math.min(prev.time, t) : t,
      score: prev ? Math.max(prev.score, game.score) : game.score,
      mistakes: prev ? Math.min(prev.mistakes, game.mistakes) : game.mistakes,
    };
    saveAll();
    renderBoard(); renderNumpad(); renderInfo();
    haptic('success');
    waveBoard();
    setTimeout(() => {
      showModal({
        art: '<div class="ring"><svg><use href="#i-check"/></svg></div>',
        title: game.mistakes === 0 ? 'Parfait !' : 'Bravo !',
        text: `Grille ${LEVEL[lv].name} n°${idx + 1} résolue${record && s.won > 1 ? ' — nouveau record !' : '.'}`,
        stats: [
          ['Temps', fmtTime(t), record && s.won > 1],
          ['Score', fmtNum(game.score)],
          ['Erreurs', String(game.mistakes)],
        ],
        actions: [
          { label: 'Grille suivante', primary: true, onClick: () => { closeModal(); startGame(lv, nextIndex(lv, idx)); } },
          { label: 'Accueil', onClick: () => { closeModal(); showScreen('home'); } },
        ],
      });
    }, 1300);
  }

  function lose() {
    game.status = 'lost';
    if (game.mp) {
      saveGame();
      renderInfo();
      mpTick(true);
      setTimeout(() => showMpResults(), 400);
      return;
    }
    lstats(game.level).streak = 0;
    saveAll();
    renderInfo();
    const actions = [];
    if (!game.secondChance) {
      actions.push({
        label: 'Seconde chance', primary: true,
        onClick: () => {
          game.status = 'playing';
          game.secondChance = true;
          game.mistakes = MAX_MISTAKES - 1;
          for (let i = 0; i < 81; i++) if (game.values[i] && !isCorrect(i)) game.values[i] = 0;
          closeModal();
          afterChange();
        },
      });
    }
    actions.push({ label: 'Recommencer', primary: !actions.length, onClick: () => restartGame() });
    actions.push({ label: 'Nouvelle partie', onClick: () => { closeModal(); openSheet('sheet-new'); } });
    setTimeout(() => showModal({
      art: '<div class="ring bad"><svg><use href="#i-close"/></svg></div>',
      title: 'Partie terminée',
      text: game.secondChance
        ? 'Encore 3 erreurs… Cette grille vous résiste !'
        : `Vous avez fait ${MAX_MISTAKES} erreurs. Une seconde chance efface les chiffres faux et vous laisse une dernière erreur.`,
      actions,
    }), 400);
  }

  // ------------------------------------------------------------------ rendu : plateau
  const cellEls = new Array(81);
  const cellCache = new Array(81).fill('');

  function buildBoard() {
    const board = $('#board');
    board.innerHTML = '';
    for (let b = 0; b < 9; b++) {
      const box = document.createElement('div');
      box.className = 'box';
      for (let k = 0; k < 9; k++) {
        const r = ((b / 3) | 0) * 3 + ((k / 3) | 0);
        const c = (b % 3) * 3 + (k % 3);
        const i = r * 9 + c;
        const el = document.createElement('div');
        el.className = 'cell';
        el.setAttribute('role', 'gridcell');
        el.dataset.i = i;
        el.style.setProperty('--d', r + c);
        box.appendChild(el);
        cellEls[i] = el;
      }
      board.appendChild(box);
    }
    board.addEventListener('pointerdown', (e) => {
      const el = e.target.closest('.cell');
      if (el) { e.preventDefault(); select(+el.dataset.i); }
    });
  }

  function animateCell(i, cls) {
    const el = cellEls[i];
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 650);
  }

  function renderBoard() {
    if (!game) return;
    const sel = game.selected;
    const selVal = sel >= 0 ? game.values[sel] : 0;
    const conflict = new Uint8Array(81);
    if (settings.highlightDup) {
      for (let i = 0; i < 81; i++) {
        const v = game.values[i];
        if (!v || isCorrect(i)) continue;
        for (const p of PEERS[i]) if (game.values[p] === v) { conflict[i] = 1; conflict[p] = 1; }
      }
    }
    for (let i = 0; i < 81; i++) {
      const v = game.values[i];
      let cls = 'cell';
      if (!isGiven(i) && v) cls += game.hinted.includes(i) ? ' hinted' : ' user';
      if (v && v !== sol(i)) cls += ' error';
      if (i === sel) cls += ' selected';
      else if (conflict[i]) cls += ' conflict';
      else if (settings.highlightSame && selVal && v === selVal) cls += ' same';
      else if (settings.highlightArea && sel >= 0 && isPeer(i, sel)) cls += ' related';

      let html = '';
      if (v) html = `<span class="v">${v}</span>`;
      else if (game.notes[i]) {
        html = '<div class="notes">';
        for (let d = 1; d <= 9; d++) {
          const has = game.notes[i] >> d & 1;
          const hl = has && settings.highlightSame && selVal === d;
          html += `<i${hl ? ' class="hl"' : ''}>${has ? d : ''}</i>`;
        }
        html += '</div>';
      }
      const key = cls + '|' + html;
      if (cellCache[i] !== key) {
        cellCache[i] = key;
        const el = cellEls[i];
        const keep = ['pop', 'shake', 'flash'].filter((c) => el.classList.contains(c));
        el.className = cls + (keep.length ? ' ' + keep.join(' ') : '');
        el.innerHTML = html;
        el.setAttribute('aria-label', `Ligne ${ROW(i) + 1}, colonne ${COL(i) + 1}${v ? ', ' + v : ', vide'}`);
      }
    }
  }

  // ------------------------------------------------------------------ rendu : commandes
  function buildNumpad() {
    const pad = $('#numpad');
    pad.innerHTML = '';
    for (let d = 1; d <= 9; d++) {
      const b = document.createElement('button');
      b.className = 'num';
      b.dataset.digit = d;
      b.setAttribute('aria-label', `Chiffre ${d}`);
      b.innerHTML = `<b>${d}</b><small></small>`;
      pad.appendChild(b);
    }
  }

  function renderNumpad() {
    if (!game) return;
    const pad = $('#numpad');
    pad.classList.toggle('notes-mode', game.notesMode);
    const counts = new Array(10).fill(0);
    for (let i = 0; i < 81; i++) if (isCorrect(i)) counts[game.values[i]]++;
    for (const b of pad.children) {
      const d = +b.dataset.digit;
      const left = 9 - counts[d];
      b.querySelector('small').textContent = left;
      b.classList.toggle('used', settings.hideUsed && left === 0);
    }
  }

  function renderInfo() {
    if (!game) return;
    $('#g-level').textContent = LEVEL[game.level].name;
    $('#g-num').textContent = game.mp ? `Multijoueur · ${game.mp.code}` : `Grille ${game.index + 1} / ${puzzleCount(game.level)}`;
    const m = $('#g-mistakes');
    const cap = mistakeCap();
    m.textContent = cap ? `${game.mistakes}/${cap}` : String(game.mistakes);
    m.classList.toggle('bad', game.mistakes > 0);
    $('#g-score').textContent = fmtNum(game.score);
    renderTime();
    $('#g-time-wrap').classList.toggle('no-timer', !settings.timer);
    if (!notesAllowed()) game.notesMode = false;
    $('#btn-notes').hidden = !notesAllowed();
    $('#btn-hint').hidden = !hintsAllowed();
    $('#btn-notes').setAttribute('aria-pressed', String(game.notesMode));
    $('#notes-pill').textContent = game.notesMode ? 'ON' : 'OFF';
    $('#hint-count').textContent = game.hints;
    $('#btn-hint').disabled = game.hints <= 0;
  }

  function renderTime() {
    if (game) $('#g-time').textContent = fmtTime(game.elapsed);
  }

  function renderPause() {
    const paused = ui.paused && game && game.status === 'playing';
    $('#pause-overlay').hidden = !paused;
    $('#board').style.visibility = paused ? 'hidden' : '';
    $('.pause-btn use').setAttribute('href', paused ? '#i-play' : '#i-pause');
  }

  function renderGame() {
    cellCache.fill('');
    renderBoard();
    renderNumpad();
    renderInfo();
    renderPause();
    renderMpBars();
  }

  // ------------------------------------------------------------------ rendu : écrans
  function renderHome() {
    const cont = $('#btn-continue');
    const active = game && game.status === 'playing' && (!game.mp || inMpGame());
    cont.hidden = !active;
    $('#btn-new').classList.toggle('btn-primary', !active);
    if (active) {
      $('#continue-meta').textContent = game.mp
        ? `Multijoueur · ${LEVEL[game.level].name} · code ${game.mp.code}`
        : `${LEVEL[game.level].name} · n°${game.index + 1} · ${fmtTime(game.elapsed)}`;
    }
    const total = LEVELS.reduce((a, l) => a + puzzleCount(l.key), 0);
    const done = LEVELS.reduce((a, l) => a + solvedCount(l.key), 0);
    let html = `<div class="hp-head"><strong>Progression</strong><span>${done} / ${total} grilles</span></div>`;
    for (const l of LEVELS) {
      const n = solvedCount(l.key), t = puzzleCount(l.key);
      html += `<div class="hp-row"><b>${l.name}</b><div class="bar"><i style="width:${(n / t) * 100}%"></i></div><em>${n}/${t}</em></div>`;
    }
    $('#home-progress').innerHTML = html;
  }

  function chipsHtml(active, attr = 'data-level') {
    return LEVELS.map((l) =>
      `<button class="chip${l.key === active ? ' active' : ''}" role="tab" aria-selected="${l.key === active}" ${attr}="${l.key}">${l.name}</button>`
    ).join('');
  }

  function renderChips(container, active, onPick) {
    const el = $(container);
    el.innerHTML = chipsHtml(active);
    el.onclick = (e) => {
      const b = e.target.closest('[data-level]');
      if (b) onPick(b.dataset.level);
    };
  }

  function renderLevels() {
    const lv = ui.levelsTab;
    renderChips('#levels-chips', lv, (k) => { ui.levelsTab = k; renderLevels(); });
    $('#levels-desc').textContent = LEVEL[lv].desc;
    const done = progress[lv] || {};
    let html = '';
    for (let i = 0; i < puzzleCount(lv); i++) {
      const d = done[i];
      const cur = game && !game.mp && game.status === 'playing' && game.level === lv && game.index === i;
      html += `<button class="tile${d ? ' done' : ''}${cur ? ' current' : ''}" data-level="${lv}" data-index="${i}" aria-label="Grille ${i + 1}${d ? ', résolue' : ''}">
        ${d ? '<svg class="tick"><use href="#i-check"/></svg>' : ''}
        <b>${i + 1}</b><small>${d ? fmtTime(d.time) : ''}</small></button>`;
    }
    $('#levels-tiles').innerHTML = html;
  }

  function renderStats() {
    const lv = ui.statsTab;
    renderChips('#stats-chips', lv, (k) => { ui.statsTab = k; renderStats(); });
    const s = lstats(lv);
    const rate = s.played ? Math.round((s.won / s.played) * 100) + ' %' : '—';
    const avg = s.won ? fmtTime(Math.round(s.total / s.won)) : '—';
    const card = (label, val) => `<div class="stat"><span>${label}</span><b>${val}</b></div>`;
    $('#stats-body').innerHTML =
      '<div class="stat-group">Parties</div>' +
      card('Commencées', s.played) + card('Gagnées', s.won) +
      card('Taux de réussite', rate) + card('Sans erreur', s.perfect) +
      '<div class="stat-group">Temps</div>' +
      card('Meilleur temps', fmtTime(s.best)) + card('Temps moyen', avg) +
      '<div class="stat-group">Séries de victoires</div>' +
      card('Série actuelle', s.streak) + card('Meilleure série', s.bestStreak) +
      '<div class="stat-group">Grilles</div>' +
      card('Résolues', `${solvedCount(lv)} / ${puzzleCount(lv)}`) +
      card('Meilleur score', fmtNum(Math.max(0, ...Object.values(progress[lv] || {}).map((p) => p.score))));
  }

  function renderNewSheet() {
    $('#new-levels').innerHTML = LEVELS.map((l) => {
      const dots = LEVELS.map((_, k) => `<i class="${k <= l.rank ? 'on' : ''}"></i>`).join('');
      return `<button class="level-opt" data-new="${l.key}"><div><span class="dots">${dots}</span>${l.name}</div><span>${solvedCount(l.key)}/${puzzleCount(l.key)}</span></button>`;
    }).join('');
  }

  const switchHtml = (key, label, sub, on, attr = 'data-setting') =>
    `<div class="setting"><div><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</div>
     <button class="switch" role="switch" aria-checked="${!!on}" aria-label="${label}" ${attr}="${key}"></button></div>`;

  function renderSettings() {
    $('#settings-list').innerHTML = SETTING_DEFS.map(([k, label, sub]) => switchHtml(k, label, sub, settings[k])).join('');
    $('#btn-restart').hidden = !(ui.screen === 'game' && game && !game.mp);
  }

  function showScreen(name) {
    ui.screen = name;
    toggleThemeMenu(false);
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === 'screen-' + name);
    $('#tabbar').classList.toggle('hidden', name === 'game' || name === 'lobby');
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t.dataset.tab === name);
    if (name === 'home') renderHome();
    if (name === 'levels') renderLevels();
    if (name === 'stats') renderStats();
    if (name === 'multi') wakeServer();
    if (name === 'lobby') renderLobby();
    if (name !== 'game') saveGame();
  }

  // ------------------------------------------------------------------ feuilles & modales
  function openSheet(id) {
    closeSheet();
    toggleThemeMenu(false);
    if (id === 'sheet-new') renderNewSheet();
    if (id === 'sheet-settings') renderSettings();
    if (id === 'sheet-create') renderCreateSheet();
    if (id === 'sheet-join') renderJoinSheet();
    ui.sheet = id;
    $('#scrim').hidden = false;
    $('#' + id).hidden = false;
  }
  function closeSheet() {
    if (!ui.sheet) return;
    $('#' + ui.sheet).hidden = true;
    $('#scrim').hidden = true;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    ui.sheet = null;
  }

  function showModal({ art = '', title, text = '', stats: st = [], extra = '', actions }) {
    ui.modal = true;
    $('#modal-art').innerHTML = art;
    $('#modal-title').textContent = title;
    $('#modal-text').textContent = text;
    $('#modal-text').hidden = !text;
    $('#modal-stats').innerHTML = st.map(([l, v, rec]) => `<div class="${rec ? 'record' : ''}"><span>${l}</span><b>${v}</b></div>`).join('');
    $('#modal-extra').innerHTML = extra;
    const box = $('#modal-actions');
    box.innerHTML = '';
    for (const a of actions) {
      const b = document.createElement('button');
      b.className = 'btn' + (a.primary ? ' btn-primary' : a.ghost ? ' btn-ghost' : '');
      b.textContent = a.label;
      b.onclick = a.onClick;
      box.appendChild(b);
    }
    $('#modal').hidden = false;
  }
  function closeModal() {
    ui.modal = false;
    $('#modal').hidden = true;
  }
  function confirmDialog(title, text, okLabel) {
    return new Promise((resolve) => {
      showModal({
        title, text,
        actions: [
          { label: okLabel, primary: true, onClick: () => { closeModal(); resolve(true); } },
          { label: 'Annuler', ghost: true, onClick: () => { closeModal(); resolve(false); } },
        ],
      });
    });
  }

  // ================================================================== MULTIJOUEUR
  let mpBusy = false;
  let mpPending = false;
  let mpFails = 0;
  let countdownTimer = null;

  async function api(path, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    try {
      const res = await fetch(API + '/api' + path, {
        method: body ? 'POST' : 'GET',
        // text/plain évite la requête CORS préalable
        headers: body ? { 'Content-Type': 'text/plain;charset=UTF-8' } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const e = new Error(data.error || 'Erreur du serveur.');
        e.status = res.status;
        throw e;
      }
      return data;
    } catch (e) {
      if (e.status) throw e;
      const err = new Error('Serveur injoignable. Vérifiez votre connexion et réessayez.');
      err.status = 0;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  let serverAwake = false;
  async function wakeServer() {
    if (serverAwake) return;
    const el = $('#server-status');
    const slow = setTimeout(() => {
      el.hidden = false;
      el.className = 'server-status';
      el.textContent = 'Connexion au serveur… (au premier lancement, cela peut prendre jusqu’à une minute)';
    }, 1200);
    try {
      await api('/health');
      serverAwake = true;
      el.hidden = true;
    } catch (e) {
      el.hidden = false;
      el.className = 'server-status bad';
      el.textContent = 'Serveur multijoueur injoignable pour le moment. Réessayez dans un instant.';
    } finally {
      clearTimeout(slow);
    }
  }

  // ---------- formulaires
  function renderCreateSheet() {
    const c = ui.create;
    $('#c-name').value = settings.pseudo || '';
    $('#c-levels').innerHTML = chipsHtml(c.level, 'data-c-level');
    $('#c-mistakes').innerHTML = MP_MISTAKES.map(([v, l]) =>
      `<button data-c-mistakes="${v}" class="${c.mistakes === v ? 'active' : ''}" aria-label="${v ? v + ' erreurs' : 'Illimité'}">${l}</button>`).join('');
    $('#c-toggles').innerHTML =
      switchHtml('notes', 'Notes autorisées', 'Le mode crayon est disponible', c.notes, 'data-c-toggle') +
      switchHtml('hints', 'Indices autorisés', '3 indices par joueur', c.hints, 'data-c-toggle');
    $('#c-error').hidden = true;
    $('#btn-create').disabled = false;
    $('#btn-create').textContent = 'Créer la partie';
  }

  function renderJoinSheet() {
    $('#j-name').value = settings.pseudo || '';
    $('#j-code').value = '';
    $('#j-error').hidden = true;
    $('#btn-join').disabled = false;
    $('#btn-join').textContent = 'Rejoindre';
    setTimeout(() => $('#j-code').focus(), 300);
  }

  function formError(id, msg) {
    const el = $(id);
    el.textContent = msg;
    el.hidden = !msg;
  }

  async function confirmLeaveCurrentForMp() {
    if (game && game.status === 'playing') {
      const ok = await confirmDialog(
        'Partie en cours',
        game.mp ? 'Vous allez quitter votre partie multijoueur actuelle.' : 'Votre partie solo en cours sera abandonnée au lancement de la partie multijoueur.',
        'Continuer'
      );
      if (!ok) return false;
    }
    return true;
  }

  async function mpCreate() {
    const name = $('#c-name').value.trim();
    if (!name) return formError('#c-error', 'Choisissez un pseudo.');
    if (!(await confirmLeaveCurrentForMp())) return;
    if (game && game.mp) abandonCurrent();
    const btn = $('#btn-create');
    btn.disabled = true;
    btn.textContent = 'Création…';
    formError('#c-error', '');
    try {
      settings.pseudo = name; saveSettings();
      const res = await api('/rooms', { name, ...ui.create });
      mpEnterLobby(res);
    } catch (e) {
      formError('#c-error', e.message);
      btn.disabled = false;
      btn.textContent = 'Créer la partie';
    }
  }

  async function mpJoin() {
    const code = $('#j-code').value.replace(/\D/g, '');
    const name = $('#j-name').value.trim();
    if (code.length !== 4) return formError('#j-error', 'Le code contient 4 chiffres.');
    if (!name) return formError('#j-error', 'Choisissez un pseudo.');
    if (!(await confirmLeaveCurrentForMp())) return;
    if (game && game.mp) abandonCurrent();
    const btn = $('#btn-join');
    btn.disabled = true;
    btn.textContent = 'Connexion…';
    formError('#j-error', '');
    try {
      settings.pseudo = name; saveSettings();
      const res = await api(`/rooms/${code}/join`, { name });
      mpEnterLobby(res);
    } catch (e) {
      formError('#j-error', e.message);
      btn.disabled = false;
      btn.textContent = 'Rejoindre';
    }
  }

  function mpEnterLobby(res) {
    mp = { code: res.code, playerId: res.playerId, token: res.token, ready: false, phase: 'lobby', room: res.room };
    saveMp();
    serverAwake = true;
    closeSheet();
    showScreen('lobby');
  }

  // ---------- salon
  function rulesHtml(s) {
    const mistakes = s.mistakes ? `${s.mistakes} erreur${s.mistakes > 1 ? 's' : ''} max` : 'Erreurs illimitées';
    return `<span>${LEVEL[s.level].name}</span><span>${mistakes}</span>` +
      `<span class="${s.notes ? '' : 'off'}">Notes</span><span class="${s.hints ? '' : 'off'}">Indices</span>`;
  }

  function renderLobby() {
    if (!mp || !mp.room) return;
    const r = mp.room;
    $('#lobby-code').textContent = r.code;
    $('#lobby-rules').innerHTML = rulesHtml(r.settings);
    let html = '';
    for (let k = 0; k < 4; k++) {
      const p = r.players[k];
      if (!p) { html += '<div class="player empty">En attente d’un joueur…</div>'; continue; }
      const me = p.id === mp.playerId;
      html += `<div class="player"><span class="dot" style="background:${p.color}"></span>
        <span class="pname">${esc(p.name)}${p.id === r.host ? '<svg><use href="#i-crown"/></svg>' : ''}${me ? '<em>(vous)</em>' : ''}${p.online ? '' : '<em>hors ligne</em>'}</span>
        <span class="state${p.ready ? ' ok' : ''}">${p.ready ? 'Prêt' : 'En attente'}</span></div>`;
    }
    $('#lobby-players').innerHTML = html;
    const readyN = r.players.filter((p) => p.ready).length;
    $('#lobby-hint').textContent = r.players.length < 2
      ? 'Partagez le code : la partie démarre dès qu’au moins 2 joueurs sont prêts.'
      : `${readyN} / ${r.players.length} prêts — la partie démarre quand tout le monde est prêt.`;
    const btn = $('#btn-ready');
    btn.textContent = mp.ready ? 'Je ne suis plus prêt' : 'Je suis prêt';
    btn.classList.toggle('btn-primary', !mp.ready);
  }

  function mpToggleReady() {
    if (!mp || mp.phase !== 'lobby') return;
    mp.ready = !mp.ready;
    saveMp();
    const me = mp.room && mp.room.players.find((p) => p.id === mp.playerId);
    if (me) me.ready = mp.ready;
    renderLobby();
    haptic('light');
    mpTick(true);
  }

  async function mpShare() {
    if (!mp) return;
    const text = `Rejoins ma partie de sudoku sur Neuf avec le code ${mp.code} !`;
    try {
      if (navigator.share) return await navigator.share({ title: 'Neuf — Sudoku', text, url: SHARE_URL });
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try {
      await navigator.clipboard.writeText(`${text} ${SHARE_URL}`);
      toast('Invitation copiée');
    } catch { toast(`Code : ${mp.code}`); }
  }

  async function mpLeaveLobby() {
    if (!mp) return showScreen('multi');
    const ok = await confirmDialog('Quitter la partie ?', 'Vous quitterez le salon. Vous pourrez le rejoindre à nouveau avec le code tant que la partie n’a pas commencé.', 'Quitter');
    if (!ok) return;
    mpQuit();
    showScreen('multi');
  }

  /** Quitte la session multijoueur (sans bloquer l'interface). */
  function mpQuit() {
    if (!mp) return;
    const { code, playerId, token } = mp;
    api(`/rooms/${code}/leave`, { playerId, token }).catch(() => {});
    mp = null;
    saveMp();
    stopCountdown();
    renderMpBars();
  }

  function mpLost(msg) {
    const wasLobby = mp && mp.phase === 'lobby';
    mp = null;
    saveMp();
    stopCountdown();
    renderMpBars();
    if (wasLobby && ui.screen === 'lobby') showScreen('multi');
    toast(msg);
  }

  // ---------- synchronisation (toutes les secondes)
  async function mpTick(force) {
    if (!mp || mp.phase === 'done') return;
    if (mpBusy) { if (force) mpPending = true; return; }
    mpBusy = true;
    const code = mp.code;
    try {
      const body = { playerId: mp.playerId, token: mp.token };
      if (mp.phase === 'lobby') body.ready = mp.ready;
      if (mp.phase === 'game' && game && game.mp && game.mp.code === code) {
        body.progress = progressPct();
        body.mistakes = game.mistakes;
        body.status = game.status === 'won' ? 'won' : game.status === 'lost' ? 'lost' : 'playing';
      }
      const res = await api(`/rooms/${code}/sync`, body);
      if (!mp || mp.code !== code) return;
      mpFails = 0;
      mp.room = res.room;
      onRoom();
    } catch (e) {
      if (!mp || mp.code !== code) return;
      if (e.status === 404 || e.status === 403) {
        mpLost(mp.phase === 'lobby' ? 'Cette partie n’existe plus.' : 'La partie multijoueur a été fermée.');
      } else if (++mpFails === 5) {
        toast('Connexion au serveur perdue… nouvelle tentative');
      }
    } finally {
      mpBusy = false;
      if (mpPending) { mpPending = false; mpTick(); }
    }
  }

  function onRoom() {
    const r = mp.room;
    if (mp.phase === 'lobby') {
      if (r.status === 'lobby') {
        // le serveur fait foi pour l'état « prêt »
        const me = r.players.find((p) => p.id === mp.playerId);
        if (me && me.ready !== mp.ready && !mpPending) mp.ready = me.ready;
        if (ui.screen === 'lobby') renderLobby();
      } else if (r.status === 'playing') {
        startCountdown((r.startsIn || 0) * 1000);
      } else {
        mpLost('Cette partie est déjà terminée.');
        return;
      }
    } else if (mp.phase === 'game') {
      renderMpBars();
      refreshMpResults();
      if (r.status === 'finished') {
        mp.phase = 'done';
        refreshMpResults();
      }
    }
    saveMp();
  }

  function startCountdown(ms) {
    if (countdownTimer) return;
    mp.phase = 'countdown';
    const end = Date.now() + ms;
    const box = $('#countdown'), num = $('#countdown-num');
    let last = null;
    const step = () => {
      const left = end - Date.now();
      if (left <= 0) { stopCountdown(); return mpStartGame(); }
      const n = Math.ceil(left / 1000);
      if (n !== last) {
        last = n;
        num.textContent = n;
        num.style.animation = 'none'; void num.offsetWidth; num.style.animation = 'pop .5s ease';
        haptic('light');
      }
    };
    if (ms > 0) { box.hidden = false; step(); countdownTimer = setInterval(step, 100); }
    else mpStartGame();
  }
  function stopCountdown() {
    clearInterval(countdownTimer);
    countdownTimer = null;
    $('#countdown').hidden = true;
  }

  function mpStartGame() {
    if (!mp || !mp.room) return;
    const r = mp.room;
    if (game && !game.mp && game.status === 'playing') { lstats(game.level).streak = 0; store.set('stats', stats); }
    game = createGame(r.puzzle.level, r.puzzle.index, {
      code: r.code, mistakes: r.settings.mistakes, notes: r.settings.notes, hints: r.settings.hints,
    });
    mp.phase = 'game';
    saveMp();
    saveGame();
    closeSheet();
    closeModal();
    openGame();
    haptic('success');
    mpTick(true);
  }

  // ---------- en partie
  function statusLabel(p) {
    if (p.status === 'won') return p.rank ? `${ordinal(p.rank)} · ${fmtTime(p.time)}` : 'Terminé';
    if (p.status === 'lost') return 'Éliminé';
    if (p.status === 'left') return 'A quitté';
    return `${p.progress} %`;
  }

  function livePlayers() {
    if (!inMpGame() || !mp.room) return [];
    const myPct = progressPct();
    return mp.room.players.map((p) => p.id === mp.playerId
      ? { ...p, progress: game.status === 'won' ? 100 : myPct, status: game.status === 'playing' ? (p.status === 'won' ? 'won' : 'playing') : p.status === 'playing' ? game.status : p.status, me: true }
      : p);
  }

  function renderMpBars() {
    const box = $('#mp-bars');
    const players = livePlayers();
    const layout = $('#game-layout');
    if (!players.length) {
      box.hidden = true;
      layout.style.setProperty('--mp-h', '0px');
      return;
    }
    box.hidden = false;
    layout.style.setProperty('--mp-h', `${players.length * 21 + 8}px`);
    box.innerHTML = players.map((p) => {
      const out = p.status === 'lost' || p.status === 'left';
      const pct = p.status === 'won' ? 100 : p.progress;
      const label = p.status === 'won' ? (p.rank ? ordinal(p.rank) : '✓') : out ? (p.status === 'lost' ? '✕' : '—') : `${pct}%`;
      return `<div class="mp-bar${p.me ? ' me' : ''}${out ? ' out' : ''}" title="${esc(p.name)}">
        <span class="n" style="color:${p.color}">${esc(p.me ? 'Vous' : p.name)}</span>
        <div class="t"><i style="width:${pct}%;background:${p.color}"></i></div>
        <b style="color:${p.color}">${label}</b></div>`;
    }).join('');
  }

  function resultsHtml() {
    const order = { won: 0, playing: 1, lost: 2, left: 3 };
    const players = livePlayers().slice().sort((a, b) =>
      (order[a.status] ?? 1) - (order[b.status] ?? 1) || (a.rank || 0) - (b.rank || 0) || b.progress - a.progress);
    return '<div class="results">' + players.map((p) =>
      `<div class="result${p.rank === 1 ? ' first' : ''}"><span class="dot" style="background:${p.color}"></span>
        <span class="pname">${esc(p.name)} ${p.me ? '<em>(vous)</em>' : ''}</span>
        <span class="rs">${statusLabel(p)}</span></div>`).join('') + '</div>';
  }

  function refreshMpResults() {
    const el = $('#mp-results');
    if (el) el.innerHTML = resultsHtml();
  }

  function showMpResults() {
    if (!game || !game.mp) return;
    const won = game.status === 'won';
    const me = mp && mp.room && mp.room.players.find((p) => p.id === mp.playerId);
    const rank = me && me.rank;
    showModal({
      art: won ? '<div class="ring"><svg><use href="#i-check"/></svg></div>' : '<div class="ring bad"><svg><use href="#i-close"/></svg></div>',
      title: won ? (rank === 1 ? 'Victoire !' : 'Grille terminée !') : 'Éliminé',
      text: won
        ? (rank ? `Vous terminez ${ordinal(rank)} en ${fmtTime(game.elapsed)}.` : `Terminé en ${fmtTime(game.elapsed)}.`)
        : `Vous avez atteint ${mistakeCap()} erreur${mistakeCap() > 1 ? 's' : ''}. Suivez la fin de la partie :`,
      extra: `<div id="mp-results">${mp ? resultsHtml() : ''}</div>`,
      actions: [
        { label: 'Retour à l’accueil', primary: true, onClick: () => { closeModal(); mpQuit(); showScreen('home'); } },
        { label: 'Voir la grille', ghost: true, onClick: () => closeModal() },
      ],
    });
  }

  // ------------------------------------------------------------------ événements
  const actions = {
    'continue': () => game && openGame(),
    'new-game': () => openSheet('sheet-new'),
    'settings': () => openSheet('sheet-settings'),
    'close-sheet': () => closeSheet(),
    'home': () => showScreen('home'),
    'theme-menu': () => toggleThemeMenu(),
    'undo': undo,
    'erase': erase,
    'notes': toggleNotes,
    'hint': hint,
    'pause': () => setPaused(!ui.paused),
    'resume': () => setPaused(false),
    'mp-open-create': () => openSheet('sheet-create'),
    'mp-open-join': () => openSheet('sheet-join'),
    'mp-create': mpCreate,
    'mp-join': mpJoin,
    'mp-ready': mpToggleReady,
    'mp-share': mpShare,
    'mp-leave': mpLeaveLobby,
    'restart': async () => {
      closeSheet();
      if (game && game.status === 'playing' && game.history.length) {
        if (!(await confirmDialog('Recommencer ?', 'Votre progression sur cette grille sera perdue.', 'Recommencer'))) return;
      }
      restartGame();
    },
    'reset-stats': async () => {
      if (!(await confirmDialog('Réinitialiser ?', 'Statistiques et progression de tous les niveaux seront effacées.', 'Tout effacer'))) return;
      stats = {}; progress = {};
      saveAll();
      renderStats();
      toast('Statistiques effacées');
    },
  };

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!$('#theme-menu').hidden && !t.closest('.theme-wrap')) toggleThemeMenu(false);
    const th = t.closest('[data-theme]');
    if (th && th.closest('#theme-menu')) {
      settings.theme = th.dataset.theme;
      saveSettings();
      applyTheme();
      toggleThemeMenu(false);
      return;
    }
    const act = t.closest('[data-action]');
    if (act && actions[act.dataset.action]) return actions[act.dataset.action]();
    const digit = t.closest('[data-digit]');
    if (digit) return inputDigit(+digit.dataset.digit);
    const tab = t.closest('[data-tab]');
    if (tab) return showScreen(tab.dataset.tab);
    const tile = t.closest('.tile[data-index]');
    if (tile) return startGame(tile.dataset.level, +tile.dataset.index);
    const nw = t.closest('[data-new]');
    if (nw) { closeSheet(); return startGame(nw.dataset.new, nextIndex(nw.dataset.new)); }
    const cl = t.closest('[data-c-level]');
    if (cl) { ui.create.level = cl.dataset.cLevel; return renderCreateOptions(); }
    const cm = t.closest('[data-c-mistakes]');
    if (cm) { ui.create.mistakes = +cm.dataset.cMistakes; return renderCreateOptions(); }
    const ct = t.closest('[data-c-toggle]');
    if (ct) {
      const k = ct.dataset.cToggle;
      ui.create[k] = !ui.create[k];
      ct.setAttribute('aria-checked', String(ui.create[k]));
      return;
    }
    const sw = t.closest('[data-setting]');
    if (sw) {
      const k = sw.dataset.setting;
      settings[k] = !settings[k];
      saveSettings();
      sw.setAttribute('aria-checked', String(settings[k]));
      if (game) { cellCache.fill(''); renderBoard(); renderNumpad(); renderInfo(); }
      return;
    }
    if (t.id === 'scrim') closeSheet();
  });

  function renderCreateOptions() {
    const c = ui.create;
    for (const b of document.querySelectorAll('[data-c-level]')) b.classList.toggle('active', b.dataset.cLevel === c.level);
    for (const b of document.querySelectorAll('[data-c-mistakes]')) b.classList.toggle('active', +b.dataset.cMistakes === c.mistakes);
  }

  $('#j-code').addEventListener('input', (e) => {
    const v = e.target.value.replace(/\D/g, '').slice(0, 4);
    if (v !== e.target.value) e.target.value = v;
    if (v.length === 4 && !$('#j-name').value.trim()) $('#j-name').focus();
  });

  document.addEventListener('keydown', (e) => {
    if (ui.modal) return;
    if (e.key === 'Escape' && !$('#theme-menu').hidden) return toggleThemeMenu(false);
    if (ui.sheet) {
      if (e.key === 'Escape') closeSheet();
      if (e.key === 'Enter') {
        if (ui.sheet === 'sheet-create') { e.preventDefault(); mpCreate(); }
        if (ui.sheet === 'sheet-join') { e.preventDefault(); mpJoin(); }
      }
      return;
    }
    if (ui.screen !== 'game' || !game) return;
    const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (m || /^[1-9]$/.test(e.key)) {
      e.preventDefault();
      return inputDigit(m ? +m[1] : +e.key);
    }
    const sel = game.selected < 0 ? 40 : game.selected;
    const r = ROW(sel), c = COL(sel);
    switch (e.key) {
      case 'ArrowUp': e.preventDefault(); return select(((r + 8) % 9) * 9 + c);
      case 'ArrowDown': e.preventDefault(); return select(((r + 1) % 9) * 9 + c);
      case 'ArrowLeft': e.preventDefault(); return select(r * 9 + ((c + 8) % 9));
      case 'ArrowRight': e.preventDefault(); return select(r * 9 + ((c + 1) % 9));
      case 'Backspace': case 'Delete': case '0': e.preventDefault(); return erase();
      case 'n': case 'N': return toggleNotes();
      case 'h': case 'H': return hint();
      case ' ': e.preventDefault(); return setPaused(!ui.paused);
      case 'Escape': return showScreen('home');
      case 'z': case 'Z': if (e.metaKey || e.ctrlKey) { e.preventDefault(); return undo(); }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && ui.screen === 'game' && game && game.status === 'playing' && !game.mp) {
      ui.paused = true;
      renderPause();
      saveGame();
    }
    if (!document.hidden) mpTick(true);
  });
  window.addEventListener('pagehide', saveGame);

  // chrono (en multijoueur il continue même hors de l'écran de jeu)
  setInterval(() => {
    if (!game || game.status !== 'playing' || ui.paused) return;
    const running = game.mp ? inMpGame() && !document.hidden : ui.screen === 'game' && !ui.modal && !ui.sheet && !document.hidden;
    if (running) {
      game.elapsed++;
      if (ui.screen === 'game') renderTime();
      if (game.elapsed % 5 === 0) saveGame();
    }
  }, 1000);
  // synchronisation multijoueur
  setInterval(() => mpTick(), 1000);

  // ------------------------------------------------------------------ démarrage
  applyTheme();
  buildBoard();
  buildNumpad();
  if (mp && mp.phase === 'countdown') mp.phase = 'lobby';
  if (mp && mp.phase !== 'lobby' && !(game && game.mp && game.mp.code === mp.code)) { mp = null; saveMp(); }
  if (mp && mp.phase === 'lobby') showScreen('lobby');
  else showScreen('home');
  if (mp) mpTick(true);

  const native = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !native) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
