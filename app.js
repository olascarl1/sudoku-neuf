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

  const SETTING_DEFS = [
    ['mistakeLimit',  'Limite d’erreurs',              'La partie s’arrête après 3 erreurs'],
    ['autoNotes',     'Effacement auto des notes',      'Retire le chiffre placé des notes voisines'],
    ['highlightArea', 'Surligner la zone',              'Ligne, colonne et bloc de la case choisie'],
    ['highlightSame', 'Surligner les chiffres identiques', 'Y compris dans les notes'],
    ['highlightDup',  'Signaler les doublons',          'Les cases en conflit passent en rouge'],
    ['hideUsed',      'Masquer les chiffres terminés',  'Sur le pavé numérique'],
    ['timer',         'Afficher le chrono',             ''],
    ['haptics',       'Vibrations',                     'Retour haptique sur iPhone'],
  ];
  const DEFAULT_SETTINGS = {
    theme: 'system', mistakeLimit: true, autoNotes: true, highlightArea: true,
    highlightSame: true, highlightDup: true, hideUsed: true, timer: true, haptics: true,
  };

  // ------------------------------------------------------------------ géométrie
  const ROW = (i) => (i / 9) | 0;
  const COL = (i) => i % 9;
  const BOX = (i) => ((i / 27) | 0) * 3 + (((i % 9) / 3) | 0);
  const UNITS_OF = [];   // pour chaque case : [ligne, colonne, bloc] (listes d'indices)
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
  let progress = store.get('progress', {});   // { niveau: { index: { time, score, mistakes } } }
  let stats = store.get('stats', {});         // { niveau: { played, won, perfect, best, total, streak, bestStreak } }
  let game = store.get('game', null);
  if (game && !(window.PUZZLES[game.level] && window.PUZZLES[game.level][game.index])) game = null;

  const ui = { screen: 'home', levelsTab: 'facile', statsTab: 'facile', paused: false, sheet: null, modal: false };

  const saveGame = () => store.set('game', game);
  const saveAll = () => { store.set('progress', progress); store.set('stats', stats); saveGame(); };

  // ------------------------------------------------------------------ utilitaires
  const $ = (s) => document.querySelector(s);
  const fmtTime = (s) => {
    if (s == null) return '—';
    const h = (s / 3600) | 0, m = ((s % 3600) / 60) | 0, sec = s % 60;
    const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  };
  const fmtNum = (n) => n.toLocaleString('fr-FR');
  const lstats = (lv) => (stats[lv] ||= { played: 0, won: 0, perfect: 0, best: null, total: 0, streak: 0, bestStreak: 0 });
  const solvedCount = (lv) => Object.keys(progress[lv] || {}).length;
  const puzzleCount = (lv) => window.PUZZLES[lv].length;

  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 1800);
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
  const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const t = settings.theme;
    const theme = t === 'day' || t === 'light' || t === 'dark' ? t : darkMq.matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    // barre d'état / barre d'adresse assorties au fond
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    for (const m of document.querySelectorAll('meta[name="theme-color"]')) { m.content = bg; m.removeAttribute('media'); }
  }
  darkMq.addEventListener('change', applyTheme);

  // ------------------------------------------------------------------ modèle de partie
  function createGame(level, index) {
    const pz = window.PUZZLES[level][index];
    return {
      level, index, id: pz.id,
      given: pz.p, solution: pz.s,
      values: [...pz.p].map(Number),
      notes: new Array(81).fill(0),
      awarded: new Array(81).fill(0),
      hinted: [],
      mistakes: 0, hints: HINTS_PER_GAME, score: 0, elapsed: 0,
      selected: pz.p.indexOf('0'),
      notesMode: false,
      history: [],
      status: 'playing',
      secondChance: false,
    };
  }

  const isGiven = (i) => game.given[i] !== '0';
  const sol = (i) => +game.solution[i];
  const isCorrect = (i) => game.values[i] !== 0 && game.values[i] === sol(i);
  const playable = () => game && game.status === 'playing' && !ui.paused && !ui.modal;
  const isSolved = () => game.values.every((v, i) => v === sol(i));

  function pushHistory() {
    game.history.push({ v: game.values.join(''), n: game.notes.slice(), s: game.selected });
    if (game.history.length > HISTORY_MAX) game.history.shift();
  }

  function abandonIfPlaying() {
    if (game && game.status === 'playing') { lstats(game.level).streak = 0; store.set('stats', stats); }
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
      if (game.level === level && game.index === index) return openGame();
      const ok = await confirmDialog(
        'Partie en cours',
        `La grille ${LEVEL[game.level].name} n°${game.index + 1} n’est pas terminée. L’abandonner ?`,
        'Abandonner'
      );
      if (!ok) return;
    }
    abandonIfPlaying();
    game = createGame(level, index);
    lstats(level).played++;
    saveAll();
    openGame();
  }

  function restartGame() {
    if (!game) return;
    const { level, index } = game;
    abandonIfPlaying();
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
    // lignes / colonnes / blocs complétés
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
    if (isGiven(i) || isCorrect(i)) {
      // case déjà juste : on surligne simplement ce chiffre
      return;
    }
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
      if (settings.mistakeLimit && game.mistakes >= MAX_MISTAKES) {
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
    if (!game || game.status !== 'playing') return;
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
    if (!playable()) return;
    if (game.hints <= 0) return toast('Plus d’indice disponible pour cette grille');
    let i = game.selected;
    if (i < 0 || isGiven(i) || isCorrect(i)) i = pickHintCell();
    if (i < 0) return;
    pushHistory();
    const d = sol(i);
    game.values[i] = d;
    game.notes[i] = 0;
    game.awarded[i] = 1; // pas de points pour un indice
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
  }

  // ------------------------------------------------------------------ fin de partie
  function win() {
    game.status = 'won';
    const sel = game.selected;
    game.selected = -1;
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
    game.history = [];
    saveAll();
    renderBoard();
    renderNumpad();
    renderInfo();
    haptic('success');

    const board = $('#board');
    board.classList.remove('won');
    void board.offsetWidth;
    if (sel >= 0) board.style.setProperty('--origin', sel);
    board.classList.add('won');
    setTimeout(() => {
      board.classList.remove('won');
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
    $('#g-num').textContent = `Grille ${game.index + 1} / ${puzzleCount(game.level)}`;
    const m = $('#g-mistakes');
    m.textContent = settings.mistakeLimit ? `${game.mistakes}/${MAX_MISTAKES}` : String(game.mistakes);
    m.classList.toggle('bad', game.mistakes > 0);
    $('#g-score').textContent = fmtNum(game.score);
    renderTime();
    $('#g-time-wrap').classList.toggle('no-timer', !settings.timer);
    const notesBtn = $('#btn-notes');
    notesBtn.setAttribute('aria-pressed', String(game.notesMode));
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
  }

  // ------------------------------------------------------------------ rendu : écrans
  function renderHome() {
    const cont = $('#btn-continue');
    const active = game && game.status === 'playing';
    cont.hidden = !active;
    $('#btn-new').classList.toggle('btn-primary', !active);
    if (active) $('#continue-meta').textContent = `${LEVEL[game.level].name} · n°${game.index + 1} · ${fmtTime(game.elapsed)}`;

    const total = LEVELS.reduce((a, l) => a + puzzleCount(l.key), 0);
    const done = LEVELS.reduce((a, l) => a + solvedCount(l.key), 0);
    let html = `<div class="hp-head"><strong>Progression</strong><span>${done} / ${total} grilles</span></div>`;
    for (const l of LEVELS) {
      const n = solvedCount(l.key), t = puzzleCount(l.key);
      html += `<div class="hp-row"><b>${l.name}</b><div class="bar"><i style="width:${(n / t) * 100}%"></i></div><em>${n}/${t}</em></div>`;
    }
    $('#home-progress').innerHTML = html;
  }

  function renderChips(container, active, onPick) {
    const el = $(container);
    el.innerHTML = LEVELS.map((l) =>
      `<button class="chip${l.key === active ? ' active' : ''}" role="tab" aria-selected="${l.key === active}" data-level="${l.key}">${l.name}</button>`
    ).join('');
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
      const cur = game && game.status === 'playing' && game.level === lv && game.index === i;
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

  function renderSettings() {
    for (const b of document.querySelectorAll('#theme-seg button')) b.classList.toggle('active', b.dataset.theme === settings.theme);
    $('#settings-list').innerHTML = SETTING_DEFS.map(([k, label, sub]) =>
      `<div class="setting"><div><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</div>
       <button class="switch" role="switch" aria-checked="${!!settings[k]}" aria-label="${label}" data-setting="${k}"></button></div>`
    ).join('');
    $('#btn-restart').hidden = !(ui.screen === 'game' && game);
  }

  function showScreen(name) {
    ui.screen = name;
    for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === 'screen-' + name);
    $('#tabbar').classList.toggle('hidden', name === 'game');
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t.dataset.tab === name);
    if (name === 'home') renderHome();
    if (name === 'levels') renderLevels();
    if (name === 'stats') renderStats();
    if (name !== 'game') saveGame();
  }

  // ------------------------------------------------------------------ feuilles & modales
  function openSheet(id) {
    closeSheet();
    if (id === 'sheet-new') renderNewSheet();
    if (id === 'sheet-settings') renderSettings();
    ui.sheet = id;
    $('#scrim').hidden = false;
    $('#' + id).hidden = false;
  }
  function closeSheet() {
    if (!ui.sheet) return;
    $('#' + ui.sheet).hidden = true;
    $('#scrim').hidden = true;
    ui.sheet = null;
  }

  function showModal({ art = '', title, text = '', stats: st = [], actions }) {
    ui.modal = true;
    $('#modal-art').innerHTML = art;
    $('#modal-title').textContent = title;
    $('#modal-text').textContent = text;
    $('#modal-stats').innerHTML = st.map(([l, v, rec]) => `<div class="${rec ? 'record' : ''}"><span>${l}</span><b>${v}</b></div>`).join('');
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

  // ------------------------------------------------------------------ événements
  const actions = {
    'continue': () => game && openGame(),
    'new-game': () => openSheet('sheet-new'),
    'settings': () => openSheet('sheet-settings'),
    'close-sheet': () => closeSheet(),
    'home': () => showScreen('home'),
    'undo': undo,
    'erase': erase,
    'notes': toggleNotes,
    'hint': hint,
    'pause': () => setPaused(!ui.paused),
    'resume': () => setPaused(false),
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
    const th = t.closest('[data-theme]');
    if (th) { settings.theme = th.dataset.theme; store.set('settings', settings); applyTheme(); return renderSettings(); }
    const sw = t.closest('[data-setting]');
    if (sw) {
      const k = sw.dataset.setting;
      settings[k] = !settings[k];
      store.set('settings', settings);
      sw.setAttribute('aria-checked', String(settings[k]));
      if (game) { cellCache.fill(''); renderBoard(); renderNumpad(); renderInfo(); }
      return;
    }
    if (t.id === 'scrim') closeSheet();
  });

  document.addEventListener('keydown', (e) => {
    if (ui.modal) return;
    if (ui.sheet) { if (e.key === 'Escape') closeSheet(); return; }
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
    if (document.hidden && ui.screen === 'game' && game && game.status === 'playing') {
      ui.paused = true;
      renderPause();
      saveGame();
    }
  });
  window.addEventListener('pagehide', saveGame);

  // chrono
  setInterval(() => {
    if (ui.screen === 'game' && playable() && !ui.sheet && !document.hidden) {
      game.elapsed++;
      renderTime();
      if (game.elapsed % 5 === 0) saveGame();
    }
  }, 1000);

  // ------------------------------------------------------------------ démarrage
  applyTheme();
  buildBoard();
  buildNumpad();
  showScreen('home');

  const native = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !native) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
