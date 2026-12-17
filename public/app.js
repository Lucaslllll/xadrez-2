/* Cliente do Xadrez LAN — versão completa (pre-move, chat, relógio, animações, sons) */
(function () {
  'use strict';

  var GLYPHS = {
    wk: '♔', wq: '♕', wr: '♖', wb: '♗', wn: '♘', wp: '♙',
    bk: '♚', bq: '♛', br: '♜', bb: '♝', bn: '♞', bp: '♟',
  };

  // Cria o elemento visual de uma peça (imagem SVG bonita)
  function pieceImg(code, cls) {
    var img = document.createElement('img');
    img.src = 'pieces/' + code + '.svg';
    img.className = cls || 'piece';
    img.dataset.code = code;
    img.draggable = false;
    img.alt = code;
    return img;
  }
  // Pré-carrega as imagens para evitar piscadas
  Object.keys(GLYPHS).forEach(function (code) { var i = new Image(); i.src = 'pieces/' + code + '.svg'; });

  // ---------- Estado do cliente ----------
  // sessionStorage: identidade única POR ABA (duas abas não disputam a mesma cor),
  // e sobrevive a reloads da mesma aba.
  var clientId = sessionStorage.getItem('chessClientId') || null;
  var myName = localStorage.getItem('chessName') || '';
  var entered = false;      // já cliquei em "Entrar no jogo"?
  var lastRejoin = 0;       // controle de frequência do re-join automático
  var myColor = 'spectator';
  var state = ChessEngine.initialState();
  var prevBoard = null;
  var orientation = 'w';
  var selected = null, targets = [];
  var premove = null;              // {from, to, promotion}
  var pendingPromo = null;
  var lastResetCount = -1;
  var prevHistoryLen = 0;
  var es = null;
  var tc = { initial: 600000, increment: 0 };

  // ---------- Xadrez 2 ----------
  var mode = 'classic';            // 'classic' | 'x2' — sempre vem do snapshot
  var x2 = null;                   // snapshot.x2 (uiInfo do motor) ou null no clássico
  var powerAim = null;             // mira de poder: {power, from, stage, mid, targets:[[r,c],...]}
  var energyShown = { w: -1, b: -1 }; // último valor exibido (p/ animar quando sobe)
  var statusFlashTimer = null;     // timer da mensagem de erro breve no status

  // Motor do Xadrez 2 pode ainda não ter carregado (arquivo servido à parte)
  function E2() { return typeof window.ChessEngine2 !== 'undefined' ? window.ChessEngine2 : null; }

  // relógio local
  var clockBase = { w: 600000, b: 600000, activeColor: 'w', running: false, unlimited: false, at: 0 };
  var lastLowBeep = -1;
  var resultShownFor = -1;
  var endSceneSignature = '';

  // drag
  var drag = { active: false, from: null, candidate: false, startX: 0, startY: 0, floatEl: null };

  // ---------- Elementos ----------
  var $ = function (id) { return document.getElementById(id); };
  var boardEl = $('board');
  var statusEl = $('status'), movesEl = $('moves');
  var connEl = $('connection');
  var overlayEl = $('overlay'), overlayText = $('overlayText'), overlaySub = $('overlaySub'), overlayIcon = $('overlayIcon');
  var promoEl = $('promo'), promoChoices = $('promoChoices');
  var topName = $('topName'), bottomName = $('bottomName');
  var topCaptured = $('topCaptured'), bottomCaptured = $('bottomCaptured');
  var topAdv = $('topAdv'), bottomAdv = $('bottomAdv');
  var topClock = $('topClock'), bottomClock = $('bottomClock');
  var topAvatar = $('topAvatar'), bottomAvatar = $('bottomAvatar');
  var chatLog = $('chatLog'), chatInput = $('chatInput');
  var drawBanner = $('drawBanner'), drawText = $('drawText');
  var chatBadge = $('chatBadge');
  var powerPanelEl = $('powerPanel');
  var topEnergy = $('topEnergy'), bottomEnergy = $('bottomEnergy');
  var modeClassicBtn = $('modeClassic'), modeX2Btn = $('modeX2');
  var x2View = localStorage.getItem('chess2View') === '3d' ? '3d' : '2d';
  var renderer3dLoad = null;
  function request3dRenderer() {
    if (!renderer3dLoad) renderer3dLoad = import('./3d-pieces.js?v=3d-11').catch(function () { renderer3dLoad = null; });
    return renderer3dLoad;
  }

  var squaresEl = []; // squaresEl[r][c]
  var pieceEls = [];  // pieceEls[r][c] elemento da peça atual
  var cinemaTimers = [], cinemaRun = 0, lastCutsceneHistoryLen = -1, lastServerCinematicKey = null, serverCinematicActive = false;
  var cinema = { duration: 800, intensity: 1, particles: 10, color: '#ffe02f', reducedMotion: false, cutscenes: true };
  var seenPowerLogCount = 0, powerCardTimer = null;
  var powerNames = { investida:'Investida', martirio:'Martírio', saltoDuplo:'Salto Duplo', mudancaCor:'Mudança de Cor', muralha:'Muralha', dominio:'Domínio', fugaReal:'Fuga Real' };
  function showPowerCard(entry) {
    var card = $('powerSplash'); if (!card || !entry) return;
    if (powerCardTimer) clearTimeout(powerCardTimer);
    card.innerHTML = '<b>⚡ PODER REVELADO</b><strong></strong><span></span>';
    card.querySelector('strong').textContent = powerNames[entry.power] || 'Poder';
    card.querySelector('span').textContent = 'Custo de energia · ' + (entry.detail || 'Habilidade ativada');
    card.classList.remove('hidden');
    powerCardTimer = setTimeout(function(){ card.classList.add('hidden'); }, 1050);
  }
  try { cinema = Object.assign(cinema, JSON.parse(localStorage.getItem('chessCinemaSettings') || '{}')); } catch (e) {}

  function clearCinema() {
    cinemaRun++;
    cinemaTimers.forEach(clearTimeout);
    cinemaTimers = [];
    var staleLayer = document.getElementById('cinematicLayer');
    if (staleLayer) staleLayer.innerHTML = '';
    for (var cr = 0; cr < 8; cr++) {
      for (var cc = 0; cc < 8; cc++) {
        if (pieceEls[cr] && pieceEls[cr][cc]) pieceEls[cr][cc].style.visibility = '';
        if (squaresEl[cr] && squaresEl[cr][cc]) squaresEl[cr][cc].classList.remove('cinema-origin', 'cinema-target');
      }
    }
  }

  // ================= SOM (WebAudio sintetizado) =================
  var muted = localStorage.getItem('chessMuted') === '1';
  var actx = null;
  var sfxVolume = Math.max(0, Math.min(1, Number(localStorage.getItem('chessSfxVolume') || .7)));
  var musicVolume = Math.max(0, Math.min(.4, Number(localStorage.getItem('chessMusicVolume') || .2)));
  var musicTimer = null, musicStep = 0;
  function audio() {
    if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(freq, dur, type, gain, delay) {
    if (muted) return;
    var a = audio(); if (!a) return;
    var t = a.currentTime + (delay || 0);
    var o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime((gain || 0.18) * sfxVolume, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(a.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function musicTick() {
    if (muted || document.hidden || musicVolume <= 0) return;
    var a = audio(); if (!a) return;
    var notes = [110, 0, 164.81, 0, 130.81, 0, 196, 0], freq = notes[musicStep++ % notes.length], t = a.currentTime;
    if (!freq) return;
    var o = a.createOscillator(), g = a.createGain(); o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(musicVolume * .12,t+.12); g.gain.exponentialRampToValueAtTime(.0001,t+.75);
    o.connect(g); g.connect(a.destination); o.start(t); o.stop(t+.8);
  }
  function startMusic() { if (!musicTimer) musicTimer = setInterval(musicTick, 500); }
  var S = {
    move: function () { tone(330, 0.09, 'triangle', 0.16); },
    move2: function () { tone(262, 0.1, 'triangle', 0.14); },
    capture: function () { tone(180, 0.12, 'sawtooth', 0.16); tone(120, 0.14, 'square', 0.1, 0.02); },
    castle: function () { tone(300, 0.08, 'triangle', 0.14); tone(400, 0.09, 'triangle', 0.14, 0.07); },
    check: function () { tone(680, 0.12, 'square', 0.14); tone(880, 0.1, 'square', 0.12, 0.08); },
    promote: function () { tone(440, 0.1, 'triangle', 0.14); tone(660, 0.12, 'triangle', 0.14, 0.08); tone(880, 0.14, 'triangle', 0.14, 0.16); },
    end: function () { tone(440, 0.2, 'sine', 0.18); tone(330, 0.25, 'sine', 0.16, 0.12); tone(262, 0.4, 'sine', 0.16, 0.24); },
    notify: function () { tone(760, 0.07, 'sine', 0.12); },
    low: function () { tone(880, 0.06, 'square', 0.1); },
    // Novos sons de poder para o modo arcade
    powerInvestida: function () { tone(494, 0.1, 'sine', 0.12); },   // ♩ nota alta
    powerMartirio: function () { tone(294, 0.15, 'sawtooth', 0.14); tone(262, 0.1, 'square', 0.1, 0.02); }, // som escuro de martírio
    powerSaltoDuplo: function () { tone(523, 0.08, 'triangle', 0.14); tone(440, 0.08, 'triangle', 0.14, 0.05); }, // som ágil do cavalo
    powerMudancaCor: function () { tone(392, 0.1, 'sine', 0.12); },   // som suave de bispo
    powerMuralha: function () { tone(247, 0.2, 'sine', 0.1); },      // som sólido de muralha
    powerDominio: function () { tone(587, 0.1, 'square', 0.14); },   // som dominante da dama
    powerFugaReal: function () { tone(523, 0.12, 'sine', 0.12); tone(659, 0.12, 'sine', 0.12, 0.05); }, // som real do rei
    endWin: function () { tone(523, 0.12, 'triangle', 0.14); tone(659, 0.12, 'triangle', 0.14, 0.12); tone(784, 0.24, 'triangle', 0.15, 0.24); },
    endDraw: function () { tone(440, 0.16, 'sine', 0.12); tone(392, 0.2, 'sine', 0.1, 0.16); },
    endTimeout: function () { tone(220, 0.13, 'square', 0.14); tone(196, 0.2, 'square', 0.12, 0.15); },
  };
  function updateSoundBtn() { $('soundBtn').textContent = muted ? '🔇' : '🔊'; $('soundBtn').classList.toggle('muted', muted); }

  // ================= REDE =================
  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().catch(function () { return {}; }); });
  }

  function join() {
    entered = true;
    post('/join', { clientId: clientId, name: myName }).then(function (data) {
      if (data.clientId) { clientId = data.clientId; sessionStorage.setItem('chessClientId', clientId); }
      if (data.color) setMyColor(data.color);
      connectSSE();
    }).catch(function () {
      connEl.textContent = 'falha'; connEl.className = 'pill off';
      setTimeout(join, 2000);
    });
  }

  // Se o servidor reiniciou (ou nossa vaga caiu), voltamos a ser "spectator".
  // Caso haja vaga livre e já tenhamos entrado no jogo antes, re-entra sozinho.
  function maybeRejoin() {
    if (!entered || myColor !== 'spectator') return;
    var p = latestPlayers || {};
    if (p.white && p.black) return; // mesa cheia: espectador de verdade
    var now = Date.now();
    if (now - lastRejoin < 1500) return;
    lastRejoin = now;
    post('/join', { clientId: clientId, name: myName }).then(function (data) {
      if (data.color) setMyColor(data.color);
    });
  }

  function connectSSE() {
    if (es) es.close();
    es = new EventSource('/events?clientId=' + encodeURIComponent(clientId));
    es.onopen = function () { connEl.textContent = 'online'; connEl.className = 'pill ok'; };
    es.onerror = function () { connEl.textContent = 'reconectando…'; connEl.className = 'pill off'; };
    es.onmessage = function (ev) {
      var msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
      handleMessage(msg);
    };
  }

  function handleMessage(msg) {
    if (msg.type === 'welcome') { if (msg.color) setMyColor(msg.color); return; }
    if (msg.type === 'color') { setMyColor(msg.color); return; }
    if (msg.type === 'players') { applyPlayers(msg.players); return; }
    if (msg.type === 'state') { applySnapshot(msg); return; }
    if (msg.type === 'chat') { addChat(msg.entry, true); return; }
    if (msg.type === 'chatHistory') { chatLog.innerHTML = ''; (msg.entries || []).forEach(function (e) { addChat(e, false); }); return; }
  }

  function setMyColor(color) {
    var changed = color !== myColor;
    myColor = color;
    document.body.dataset.mycolor = color; // sinal p/ depuração e testes
    if (changed) { selected = null; targets = []; premove = null; }
    // Suas peças sempre embaixo (como no chess.com); espectador mantém a vista atual
    var newOrient = color === 'w' ? 'w' : color === 'b' ? 'b' : orientation;
    if (newOrient !== orientation) {
      orientation = newOrient;
      placeSquares(); // reposiciona as casas no grid — sem isso o tabuleiro não vira!
    }
    renderBoard(false);
    renderSidebar();
    renderPowerPanel();
    window.dispatchEvent(new CustomEvent('chess-camera-turn', { detail: { playerColor: myColor, turn: state.turn, mode: mode, view: x2View } }));
    window.dispatchEvent(new Event('chess3d-refresh'));
    maybeRejoin();
  }

  var latestPlayers = null;
  function applyPlayers(players) { latestPlayers = players; renderPlayerBars(); maybeRejoin(); }

  function sameBoard(a, b) {
    if (!a || !b) return false;
    for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
      var x = a[r][c], y = b[r][c];
      if (x === y) continue;
      if (!x || !y || x.type !== y.type || x.color !== y.color) return false;
    }
    return true;
  }

  function applySnapshot(snap) {
    var priorHistoryLength = state.history.length;
    var priorBoard = state.board, priorStatus = state.status, priorMode = mode;
    var priorX2Board = JSON.stringify(x2 && [x2.walls || [], x2.martyrs || []]);
    var boardChanged = !sameBoard(priorBoard, snap.board);
    prevBoard = state.board;
    state.board = snap.board;
    state.turn = snap.turn;
    state.status = snap.status;
    state.history = snap.history || [];
    state.lastMove = snap.lastMove;
    state.over = snap.over;
    state.result = snap.result;
    state.reason = snap.reason;
    state.check = snap.check;
    if (snap.players) latestPlayers = snap.players;

    // Correção: usa roque/en passant REAIS do servidor (antes o cliente ficava
    // com os valores do initialState e o en passant nunca aparecia como lance).
    if (snap.castling) state.castling = snap.castling;
    if ('enPassant' in snap) state.enPassant = snap.enPassant || null;

    // Modo de jogo + dados do Xadrez 2
    mode = snap.mode === 'x2' ? 'x2' : 'classic';
    document.body.dataset.mode = mode;
    document.body.dataset.turn = snap.turn;
    x2 = (mode === 'x2' && snap.x2) ? snap.x2 : null;
    var powerLog = x2 && x2.powerLog || [];
    if (powerLog.length < seenPowerLogCount) seenPowerLogCount = 0;
    if (powerLog.length > seenPowerLogCount && cinema.cutscenes) showPowerCard(powerLog[powerLog.length - 1]);
    seenPowerLogCount = powerLog.length;
    var x2BoardChanged = priorX2Board !== JSON.stringify(x2 && [x2.walls || [], x2.martyrs || []]);
    if (modeClassicBtn && modeX2Btn) {
      modeClassicBtn.classList.toggle('active', mode === 'classic');
      modeX2Btn.classList.toggle('active', mode === 'x2');
    }
    var viewChoice = $('x2ViewChoice');
    if (viewChoice) viewChoice.hidden = mode !== 'x2';
    if (mode === 'x2' && x2View === '3d') request3dRenderer();

    // relógio — tolera snapshot de servidor antigo (sem campo clock),
    // senão um TypeError aqui mataria premove, lista de lances e tudo mais
    var ck = snap.clock || { w: 0, b: 0, activeColor: 'w', running: false, initial: 0, increment: 0, unlimited: true };
    if ((priorHistoryLength > (snap.history || []).length) || (tc.initial != null && ck.initial !== tc.initial)) resetClockMoments();
    var cin = snap.cinematic || null;
    clockPaused = Boolean(ck.paused || (cin && cin.active));
    serverCinematicActive = Boolean(cin && cin.active);
    clockBase = {
      w: ck.w, b: ck.b, activeColor: ck.activeColor,
      running: ck.running, unlimited: ck.unlimited, at: performance.now(),
    };
    tc.initial = ck.initial; tc.increment = ck.increment;
    markActiveTC();

    // servidor de versão antiga rodando? avisa em vez de quebrar em silêncio
    if (snap.v !== 2) {
      connEl.textContent = 'servidor antigo — reinicie o node server.js';
      connEl.className = 'pill off';
    }

    var isReset = snap.resetCount !== lastResetCount;
    if (isReset) {
      clearCinema();
      finishCutscene(false);
      lastCutsceneHistoryLen = state.history.length;
      lastServerCinematicKey = null;
      serverCinematicActive = false;
      lastResetCount = snap.resetCount;
      selected = null; targets = []; premove = null;
      powerAim = null;
      energyShown = { w: -1, b: -1 }; // partida nova: não anima a energia inicial
      prevHistoryLen = state.history.length;
      overlayEl.classList.add('hidden');
      resultShownFor = -1;
      // fecha um diálogo de promoção de uma posição que não existe mais
      pendingPromo = null;
      promoEl.classList.add('hidden');
    }

    // Som + animação quando um novo lance ocorre
    var grew = state.history.length > prevHistoryLen;
    // a mira de poder só sobrevive se nada mudou e ainda é a minha vez
    if (powerAim && (isReset || grew || !myTurnNow())) powerAim = null;
    // O servidor envia snapshots frequentes para sincronizar os relógios. Não
    // reconstrói 64 casas se posição, estado visual e efeitos de tabuleiro não mudaram.
    if (boardChanged || priorStatus !== state.status || priorMode !== mode || x2BoardChanged || isReset) {
      renderBoard(grew && !isReset);
    }
    window.dispatchEvent(new CustomEvent('chess-camera-turn', { detail: { playerColor: myColor, turn: snap.turn, mode: mode, view: x2View } }));
    window.dispatchEvent(new Event('chess3d-refresh'));
    if (grew && !isReset) playMoveSound(state.history[state.history.length - 1]);
    prevHistoryLen = state.history.length;

    renderSidebar();
    renderPowerPanel();
    renderDrawBanner(snap);
    renderEndOverlay();
    syncServerCinematic(cin);
    maybeRejoin(); // servidor pode ter reiniciado e nossa vaga estar livre

    // Executa pre-move se agora for a minha vez
    if (premove && myColor === state.turn && !snap.over &&
        (state.status === 'playing' || state.status === 'check')) {
      var pm = premove; premove = null;
      selected = null; targets = [];
      sendMove(pm.from, pm.to, pm.promotion || 'q');
    }
  }

  function playMoveSound(notation) {
    if (!notation) return;
    if (notation.indexOf('#') >= 0) { S.check(); setTimeout(S.end, 150); return; }
    if (notation.indexOf('+') >= 0) { S.check(); return; }
    if (notation.indexOf('O-O') >= 0) { S.castle(); return; }
    if (notation.indexOf('=') >= 0) { S.promote(); return; }
    if (notation.indexOf('x') >= 0) { S.capture(); return; }
    S.move();
  }

  // ================= TABULEIRO =================
  function setupBoard() {
    boardEl.innerHTML = '';
    for (var r = 0; r < 8; r++) { squaresEl[r] = []; pieceEls[r] = []; }
    for (var r2 = 0; r2 < 8; r2++) {
      for (var c2 = 0; c2 < 8; c2++) {
        var sq = document.createElement('div');
        var light = (r2 + c2) % 2 === 1;
        sq.className = 'square ' + (light ? 'light' : 'dark');
        sq.dataset.r = r2; sq.dataset.c = c2;
        squaresEl[r2][c2] = sq;
        boardEl.appendChild(sq);
      }
    }
    placeSquares();
    boardEl.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    boardEl.addEventListener('contextmenu', function (e) { e.preventDefault(); clearPremove(); clearSelection(); });
  }

  function placeSquares() {
    for (var r = 0; r < 8; r++)
      for (var c = 0; c < 8; c++) {
        var dispRow = orientation === 'w' ? (7 - r) : r;
        var dispCol = orientation === 'w' ? c : (7 - c);
        var sq = squaresEl[r][c];
        sq.style.gridRow = (dispRow + 1);
        sq.style.gridColumn = (dispCol + 1);
        // coordenadas
        var old = sq.querySelectorAll('.coord'); old.forEach(function (o) { o.remove(); });
        var light = (r + c) % 2 === 1;
        if (dispRow === 7) {
          var f = document.createElement('span');
          f.className = 'coord file ' + (light ? 'light-c' : 'dark-c');
          f.textContent = 'abcdefgh'[c];
          sq.appendChild(f);
        }
        if (dispCol === 0) {
          var rk = document.createElement('span');
          rk.className = 'coord rank ' + (light ? 'light-c' : 'dark-c');
          rk.textContent = (r + 1);
          sq.appendChild(rk);
        }
      }
  }

  function squareCenter(r, c) {
    var rect = squaresEl[r][c].getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, w: rect.width };
  }

  function renderBoard(animate) {
    var checkKing = null;
    if (state.status === 'check' || state.status === 'checkmate') checkKing = ChessEngine.findKing(state.board, state.turn);

    // mapas auxiliares do Xadrez 2: muralhas, peões mártires e casas da mira de poder
    var wallMap = {}, martyrMap = {};
    if (mode === 'x2' && x2) {
      (x2.walls || []).forEach(function (w) { wallMap[w.r + ',' + w.c] = w.owner; });
      (x2.martyrs || []).forEach(function (m) { martyrMap[m[0] + ',' + m[1]] = true; });
    }
    var aimMap = {};
    if (powerAim) powerAim.targets.forEach(function (t) { aimMap[t[0] + ',' + t[1]] = true; });

    for (var r = 0; r < 8; r++) {
      for (var c = 0; c < 8; c++) {
        var sq = squaresEl[r][c];
        var light = (r + c) % 2 === 1;
        var xkey = r + ',' + c;
        // classes de destaque
        sq.classList.remove('sel-light', 'sel-dark', 'lastmove', 'premove', 'check-sq', 'hover-target', 'power-target');
        if (selected && selected[0] === r && selected[1] === c) sq.classList.add(light ? 'sel-light' : 'sel-dark');
        if (state.lastMove && ((state.lastMove.from[0] === r && state.lastMove.from[1] === c) || (state.lastMove.to[0] === r && state.lastMove.to[1] === c))) sq.classList.add('lastmove');
        if (premove && ((premove.from[0] === r && premove.from[1] === c) || (premove.to[0] === r && premove.to[1] === c))) sq.classList.add('premove');
        if (checkKing && checkKing[0] === r && checkKing[1] === c) sq.classList.add('check-sq');
        if (aimMap[xkey]) sq.classList.add('power-target');

        // peça
        var p = state.board[r][c];
        var code = p ? (p.color + p.type) : null;
        var cur = pieceEls[r][c];
        var curCode = cur ? cur.dataset.code : null;
        if (code !== curCode) {
          if (cur) cur.remove();
          var oldMark = sq.querySelector('.piece-id'); if (oldMark) oldMark.remove();
          if (code) {
            var pe = pieceImg(code, 'piece ' + p.color);
            if (p.id != null) pe.dataset.pieceId = String(p.id);
            sq.appendChild(pe);
            var marks = { k: 'Rei', q: 'Dama', r: 'Torre', b: 'Bispo', n: 'Cavalo', p: 'Peão' };
            var mark = document.createElement('span'); mark.className = 'piece-id'; mark.textContent = marks[p.type]; mark.setAttribute('aria-hidden', 'true'); sq.appendChild(mark);
            pieceEls[r][c] = pe;
          } else {
            pieceEls[r][c] = null;
          }
        }
        if (pieceEls[r][c] && p && p.id != null) pieceEls[r][c].dataset.pieceId = String(p.id);

        // dots de lance legal / premove
        var dot = sq.querySelector('.dot'); if (dot) dot.remove();
        var isTgt = targets.some(function (t) { return t.to[0] === r && t.to[1] === c; });
        if (isTgt) {
          var d = document.createElement('span');
          d.className = 'dot' + (p ? ' capture' : '');
          sq.appendChild(d);
        }

        // muralha (Xadrez 2): 🧱 com a cor do dono
        var wOwner = wallMap[xkey];
        var wallEl = sq.querySelector('.wall');
        if (wallEl && (!wOwner || !wallEl.classList.contains('wall-' + wOwner))) { wallEl.remove(); wallEl = null; }
        if (wOwner && !wallEl) {
          var wspan = document.createElement('span');
          wspan.className = 'wall wall-' + wOwner;
          wspan.textContent = '🧱';
          sq.appendChild(wspan);
        }

        // peão mártir armado (Xadrez 2): 💀 no canto da casa
        var mbEl = sq.querySelector('.martyr-badge');
        if (martyrMap[xkey] && !mbEl) {
          var mspan = document.createElement('span');
          mspan.className = 'martyr-badge';
          mspan.textContent = '💀';
          sq.appendChild(mspan);
        } else if (!martyrMap[xkey] && mbEl) {
          mbEl.remove();
        }
      }
    }

    if (animate && state.lastMove) animateLastMove();
  }

  function animateLastMove() {
    clearCinema();
    var run = cinemaRun;
    var layer = document.getElementById('cinematicLayer');
    if (!layer) { layer = document.createElement('div'); layer.id = 'cinematicLayer'; layer.className = 'cinematic-layer'; layer.setAttribute('aria-hidden','true'); $('board').appendChild(layer); }
    var from = state.lastMove.from, to = state.lastMove.to;
    var pe = pieceEls[to[0]][to[1]];
    var mover = prevBoard && prevBoard[from[0]][from[1]];
    if (!pe && !mover) return;
    var a = squareCenter(from[0], from[1]);
    var b = squareCenter(to[0], to[1]);
    var dx = b.x - a.x, dy = b.y - a.y;
    var boardRect = $('board').getBoundingClientRect();
    var notation = state.history[state.history.length - 1] || '';
    var prevTo = prevBoard && prevBoard[to[0]][to[1]];
    var capAt = prevTo && (!mover || prevTo.color !== mover.color) ? to : null;
    if (!capAt && mover && mover.type === 'p' && from[1] !== to[1] && prevBoard[from[0]][to[1]]) capAt = [from[0], to[1]];
    var captured = capAt && prevBoard[capAt[0]][capAt[1]];
    var reduced = isReducedMotion();
    var duration = reduced ? 180 : cinema.duration;
    var use3d = mode === 'x2' && document.body.classList.contains('x2-3d-active');
    if (use3d) window.dispatchEvent(new CustomEvent('chess3d-move', { detail: { from: from, to: to, notation: notation, duration: duration } }));
    var sprite = use3d ? null : pieceImg(mover ? mover.color + mover.type : pe.dataset.code, 'cinema-sprite');
    var startBox = squaresEl[from[0]][from[1]].getBoundingClientRect();
    if (sprite) { sprite.style.left = (startBox.left - boardRect.left) + 'px'; sprite.style.top = (startBox.top - boardRect.top) + 'px'; sprite.style.width = startBox.width + 'px'; sprite.style.height = startBox.height + 'px'; layer.appendChild(sprite); }
    if (pe && !use3d) pe.style.visibility = 'hidden';
    squaresEl[from[0]][from[1]].classList.add('cinema-origin'); squaresEl[to[0]][to[1]].classList.add('cinema-target');
    var isSpecial = Boolean(captured) || notation.indexOf('=') >= 0 || state.status === 'check' || state.status === 'checkmate';
    var moveMs = captured ? Math.round(duration * .4) : Math.min(duration, 260);
    var cleanupMs = isSpecial ? duration : Math.min(duration, moveMs + 40);
    requestAnimationFrame(function(){
      if(run !== cinemaRun)return;
      if(!sprite)return;
      if(mover&&mover.type==='n'&&!reduced&&sprite.animate){
        var legX = Math.abs(dx) > Math.abs(dy) ? dx : 0;
        var legY = Math.abs(dx) > Math.abs(dy) ? 0 : dy;
        sprite.animate([
          {transform:'translate(0,0) scale(1) rotate(0deg)'},
          {transform:'translate('+Math.round(legX*.55)+'px,'+Math.round(legY*.55-18)+'px) scale(1.18) rotate(-8deg)'},
          {transform:'translate('+Math.round(dx*.78)+'px,'+Math.round(dy*.78-26)+'px) scale(1.24) rotate(6deg)'},
          {transform:'translate('+dx+'px,'+dy+'px) scale(1) rotate(0deg)'}
        ],{duration:Math.max(moveMs,260),easing:'cubic-bezier(.22,.85,.28,1.08)',fill:'forwards'});
        cinemaTimers.push(setTimeout(function(){
          if(run!==cinemaRun)return;
          var ring=document.createElement('div');
          ring.className='cinema-landing-ring';
          ring.style.left=(b.x-boardRect.left)+'px';
          ring.style.top=(b.y-boardRect.top)+'px';
          ring.style.width=Math.round(startBox.width*.9)+'px';
          ring.style.height=Math.round(startBox.height*.9)+'px';
          layer.appendChild(ring);
        },Math.max(moveMs,260)-50));
      }else{
        sprite.style.transition='transform '+moveMs+'ms cubic-bezier(.2,.7,.3,1)';
        sprite.style.transform='translate('+dx+'px,'+dy+'px)';
      }
    });
    function burst(x,y,color){
      var n=reduced?3:Math.min(24,Math.round(cinema.particles*cinema.intensity));
      for(var i=0;i<n;i++){var dot=document.createElement('i');dot.className='cinema-particle';dot.style.left=(x-boardRect.left)+'px';dot.style.top=(y-boardRect.top)+'px';dot.style.setProperty('--angle',(i*137.5)+'deg');dot.style.setProperty('--particle-color',color);layer.appendChild(dot);}
    }
    function word(text, cls, x, y){var el=document.createElement('div');el.className='cinema-word '+cls;el.textContent=text;el.style.left=(x-boardRect.left)+'px';el.style.top=(y-boardRect.top)+'px';layer.appendChild(el);}
    if(captured){var hit=squareCenter(capAt[0],capAt[1]);cinemaTimers.push(setTimeout(function(){if(run!==cinemaRun)return;burst(hit.x,hit.y,mover&&mover.type==='q'?'#bd65ff':cinema.color);word(mover&&mover.type==='q'?'SHWII!':mover&&mover.type==='n'?'KRAK!':'POW!','impact',hit.x,hit.y);if(!use3d){var ghost=pieceImg(captured.color+captured.type,'cinema-captured');ghost.style.left=(hit.x-boardRect.left-startBox.width/2)+'px';ghost.style.top=(hit.y-boardRect.top-startBox.height/2)+'px';ghost.style.width=startBox.width+'px';ghost.style.height=startBox.height+'px';layer.appendChild(ghost);}},reduced?0:Math.round(duration*.42)));}
    if(notation.indexOf('=')>=0){var pc=squareCenter(to[0],to[1]);burst(pc.x,pc.y,cinema.color);word('PROMOÇÃO!','promotion',pc.x,pc.y);}
    if(state.status==='check'||state.status==='checkmate'){var king=ChessEngine.findKing(state.board,state.turn);if(king){var kp=squareCenter(king[0],king[1]);word(state.status==='checkmate'?'CHECKMATE!':'CHECK!','check',kp.x,kp.y);}}
    cinemaTimers.push(setTimeout(function(){if(run!==cinemaRun)return;if(pe&&!use3d)pe.style.visibility='';layer.innerHTML='';squaresEl[from[0]][from[1]].classList.remove('cinema-origin');squaresEl[to[0]][to[1]].classList.remove('cinema-target');},cleanupMs));
    if (!serverCinematicActive) {
      maybePlayMoveCutscene({ mover: mover || (pe && pe.dataset.code ? { color: pe.dataset.code[0], type: pe.dataset.code[1] } : null), captured: captured, notation: notation, status: state.status, turn: state.turn });
    }

    // torre do roque
    var mv = notation;
    if (!use3d && mv.indexOf('O-O') >= 0) {
      var back = to[0];
      var rookTo = mv === 'O-O' || mv.indexOf('O-O-O') < 0 ? [back, 5] : [back, 3];
      var re = pieceEls[rookTo[0]][rookTo[1]];
      if (re) {
        var rf = squareCenter(back, mv.indexOf('O-O-O') >= 0 ? 0 : 7);
        var rb = squareCenter(rookTo[0], rookTo[1]);
        re.style.transition = 'none';
        re.style.transform = 'translate(' + (rf.x - rb.x) + 'px,' + (rf.y - rb.y) + 'px)';
        requestAnimationFrame(function () {
          re.style.transition = 'transform 0.16s cubic-bezier(.2,.7,.3,1)';
          re.style.transform = 'translate(0,0)';
        });
        setTimeout(function () { if (re) { re.style.transition = ''; re.style.transform = ''; } }, 200);
      }
    }
    // pop na promoção
    if (!use3d && mv.indexOf('=') >= 0 && pe) { pe.classList.add('pop'); setTimeout(function () { pe.classList.remove('pop'); }, 300); }
  }

  // ================= INTERAÇÃO (clique + arrastar) =================
  function squareFromEl(el) {
    var s = el && el.closest ? el.closest('.square') : null;
    if (!s) return null;
    return [parseInt(s.dataset.r, 10), parseInt(s.dataset.c, 10)];
  }
  function squareFromPoint(x, y) {
    var el = document.elementFromPoint(x, y);
    return squareFromEl(el);
  }
  function isTarget(r, c) { return targets.some(function (t) { return t.to[0] === r && t.to[1] === c; }); }
  function myTurnNow() { return myColor === state.turn && (state.status === 'playing' || state.status === 'check') && !state.over; }
  function iAmPlayer() { return myColor === 'w' || myColor === 'b'; }
  function gameLive() { return !state.over && (state.status === 'playing' || state.status === 'check'); }

  function computeTargets(r, c) {
    var p = state.board[r][c];
    if (!p || p.color !== myColor) return [];
    if (myTurnNow()) {
      var ms = null;
      // No Xadrez 2 os lances legais respeitam muralhas — usa o motor x2 se disponível
      if (mode === 'x2' && E2()) {
        try { ms = E2().legalMovesFrom(x2FullState(), r, c); } catch (e) { ms = null; }
      }
      if (!ms) ms = ChessEngine.legalMovesFrom(state, r, c);
      return ms.map(function (m) { return { to: m.to, promotion: m.promotion }; });
    }
    // pre-move: lances pseudo-legais (não é a minha vez) — sem poderes, nos dois modos
    return ChessEngine.pseudoMovesFrom(state, r, c).map(function (m) { return { to: m.to, promotion: m.promotion }; });
  }

  function select(r, c) {
    powerAim = null; // trocar de peça cancela qualquer mira de poder
    selected = [r, c];
    targets = computeTargets(r, c);
    renderBoard(false);
    renderPowerPanel();
  }
  function clearSelection() { selected = null; targets = []; powerAim = null; renderBoard(false); renderPowerPanel(); }
  function clearPremove() { if (premove) { premove = null; renderBoard(false); } }

  function onPointerDown(e) {
    if (!overlayEl.classList.contains('hidden') || !promoEl.classList.contains('hidden')) return;
    var rc = squareFromEl(e.target); if (!rc) return;
    var r = rc[0], c = rc[1];
    var p = state.board[r][c];
    audio(); // destrava som no primeiro gesto

    // Mira de poder (Xadrez 2): clique numa casa-alvo dispara; fora/botão direito cancela
    if (powerAim) {
      if (e.button === 2) { cancelAim(); return; }
      if (isAimTarget(r, c)) { handlePowerTargetClick(r, c); return; }
      cancelAim();
      return;
    }

    // Se há seleção e clicou num alvo -> executa (lance ou pre-move)
    if (selected && isTarget(r, c)) { doMove(selected, [r, c]); return; }

    // Seleciona peça própria (jogador, jogo em andamento)
    if (p && p.color === myColor && iAmPlayer() && gameLive()) {
      select(r, c);
      drag.candidate = true; drag.from = [r, c]; drag.startX = e.clientX; drag.startY = e.clientY;
      return;
    }
    // clicou em vazio/adversário sem alvo -> limpa
    clearSelection(); clearPremove();
  }

  function onPointerMove(e) {
    if (!drag.candidate) return;
    if (!drag.active) {
      if (Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY) < 6) return;
      // inicia arraste
      drag.active = true;
      var pe = pieceEls[drag.from[0]][drag.from[1]];
      if (pe) pe.classList.add('dragging');
      var p = state.board[drag.from[0]][drag.from[1]];
      var fl = pieceImg(p.color + p.type, 'floating-piece');
      var sz = squareCenter(drag.from[0], drag.from[1]).w * 0.92;
      fl.style.width = sz + 'px'; fl.style.height = sz + 'px';
      document.body.appendChild(fl);
      drag.floatEl = fl;
    }
    drag.floatEl.style.left = e.clientX + 'px';
    drag.floatEl.style.top = e.clientY + 'px';
    // destaque do alvo sob o cursor
    for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) squaresEl[r][c].classList.remove('hover-target');
    var over = squareFromPoint(e.clientX, e.clientY);
    if (over && isTarget(over[0], over[1])) squaresEl[over[0]][over[1]].classList.add('hover-target');
  }

  function onPointerUp(e) {
    if (!drag.candidate) return;
    var wasActive = drag.active;
    drag.candidate = false; drag.active = false;
    if (drag.floatEl) { drag.floatEl.remove(); drag.floatEl = null; }
    var origin = drag.from; drag.from = null;
    if (origin) { var oe = pieceEls[origin[0]][origin[1]]; if (oe) oe.classList.remove('dragging'); }
    for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) squaresEl[r][c].classList.remove('hover-target');

    if (!wasActive) return; // foi só um clique: seleção já tratada
    var drop = squareFromPoint(e.clientX, e.clientY);
    if (!drop || !origin) return;
    if (drop[0] === origin[0] && drop[1] === origin[1]) return; // soltou no mesmo lugar: mantém seleção
    if (isTarget(drop[0], drop[1])) { doMove(origin, drop); }
  }

  function doMove(from, to) {
    var p = state.board[from[0]][from[1]];
    var tgt = targets.find(function (t) { return t.to[0] === to[0] && t.to[1] === to[1]; });
    var needsPromo = tgt && tgt.promotion;

    if (myTurnNow()) {
      if (needsPromo) { showPromo(from, to, p.color, false); return; }
      sendMove(from, to, null);
    } else {
      // pre-move (guarda para executar quando for a minha vez)
      premove = { from: from, to: to, promotion: needsPromo ? 'q' : null };
      selected = null; targets = [];
      renderBoard(false);
    }
  }

  function sendMove(from, to, promotion) {
    selected = null; targets = [];
    renderBoard(false);
    post('/move', { clientId: clientId, from: from, to: to, promotion: promotion }).then(function (res) {
      if (res && res.snapshot) applySnapshot(res.snapshot);
      // o Xadrez 2 rejeita lances por design (ex.: mate-lock) — mostre o motivo
      if (res && res.error) {
        var msg = res.error === 'mate-lock'
          ? '⚡ Com poder usado no turno, o lance não pode dar mate'
          : 'Lance recusado: ' + res.error;
        flashStatus(msg);
      }
    });
  }

  // ---------- Promoção ----------
  function showPromo(from, to, color) {
    pendingPromo = { from: from, to: to };
    promoChoices.innerHTML = '';
    ['q', 'r', 'b', 'n'].forEach(function (type) {
      var el = document.createElement('div');
      el.className = 'promo-choice';
      el.appendChild(pieceImg(color + type, 'promo-piece'));
      el.addEventListener('click', function () {
        promoEl.classList.add('hidden');
        if (!pendingPromo) return; // diálogo órfão (reset/troca de modo no meio)
        sendMove(pendingPromo.from, pendingPromo.to, type);
        pendingPromo = null;
      });
      promoChoices.appendChild(el);
    });
    promoEl.classList.remove('hidden');
  }

  // ================= RELÓGIO =================
  function fmt(ms) {
    if (ms < 0) ms = 0;
    var totalSec = ms / 1000;
    var m = Math.floor(totalSec / 60);
    var s = Math.floor(totalSec % 60);
    if (ms < 20000) {
      var tenths = Math.floor((ms % 1000) / 100);
      return m + ':' + (s < 10 ? '0' : '') + s + '.' + tenths;
    }
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function liveMs(color) {
    var base = clockBase[color];
    if (clockBase.activeColor === color && clockBase.running && !clockPaused) {
      return Math.max(0, base - (performance.now() - clockBase.at));
    }
    return base;
  }

  function tickClocks() {
    var bottomColor = orientation, topColor = orientation === 'w' ? 'b' : 'w';
    renderClock(bottomClock, bottomColor);
    renderClock(topClock, topColor);

    // beep de tempo baixo (só o meu relógio) — pausado durante cenas
    if (!clockPaused && iAmPlayer() && clockBase.running && clockBase.activeColor === myColor && !clockBase.unlimited) {
      var ms = liveMs(myColor);
      var sec = Math.ceil(ms / 1000);
      if (ms <= 30000 && ms > 10000 && !clockMoments.thirty) { clockMoments.thirty = true; showMoment('RELÓGIO', '30 SEGUNDOS', 'O tempo começa a apertar.', 'clock'); }
      if (ms <= 10000 && ms > 0 && !clockMoments.ten) { clockMoments.ten = true; showMoment('CONTAGEM FINAL', '10!', 'Cada segundo vale um lance.', 'clock'); }
      if (ms > 30000) { clockMoments.thirty = false; clockMoments.ten = false; }
      if (ms <= 10000 && sec !== lastLowBeep && sec > 0) { lastLowBeep = sec; S.low(); }
      if (ms > 10000) lastLowBeep = -1;
    }
    requestAnimationFrame(tickClocks);
  }

  var clockPaused = false;
  var cutsceneState = { timer: null, returnFocus: null, fromServer: false, id: null };
  function finishCutscene(notifyServer) {
    if (cutsceneState.timer) { clearTimeout(cutsceneState.timer); cutsceneState.timer = null; }
    var wasFromServer = cutsceneState.fromServer;
    var cinematicId = cutsceneState.id;
    cutsceneState.fromServer = false;
    cutsceneState.id = null;
    var scene = $('cutsceneScene');
    if (scene && !scene.classList.contains('hidden')) scene.classList.add('hidden');
    if (cutsceneState.returnFocus && typeof cutsceneState.returnFocus.focus === 'function') {
      try { cutsceneState.returnFocus.focus(); } catch (e) {}
    }
    cutsceneState.returnFocus = null;
    if (notifyServer && wasFromServer && serverCinematicActive && iAmPlayer()) {
      serverCinematicActive = false;
      post('/action', { clientId: clientId, action: 'cinematic-resume', cinematicId: cinematicId });
    }
  }
  function playCutscene(spec, fromServer) {
    var scene = $('cutsceneScene');
    // Preferências locais não encurtam a pausa compartilhada do adversário.
    // O servidor encerra a cena automaticamente no prazo caso ela esteja oculta.
    if (!scene || !cinema.cutscenes) return;
    finishCutscene(false);
    cutsceneState.fromServer = Boolean(fromServer);
    cutsceneState.id = fromServer ? spec.id : null;
    cutsceneState.returnFocus = document.activeElement;
    scene.className = 'cutscene-scene cutscene-' + (spec.variant || 'knight-leap');
    scene.classList.toggle('cutscene-reduced', isReducedMotion());
    scene.style.setProperty('--cutscene-accent', cinema.color);
    scene.style.setProperty('--cutscene-intensity', String(cinema.intensity));
    var cinematicScale = Math.max(.35, Math.min(2, Number(cinema.duration || 800) / 800));
    scene.style.setProperty('--cutscene-duration', (cinematicScale * (spec.duration || 1400) / 1400) + 's');
    $('cutsceneKicker').textContent = spec.kicker || 'DUELO TÁTICO';
    $('cutsceneWord').textContent = spec.word || 'CLASH!';
    $('cutsceneTitle').textContent = spec.title || 'Lance decisivo';
    $('cutsceneCaption').textContent = spec.caption || '';
    $('cutsceneSlash').textContent = spec.slash || '⚡';
    var atk = $('cutsceneAttacker'), def = $('cutsceneDefender');
    if (spec.attacker) { atk.src = 'pieces/' + spec.attacker + '.svg'; atk.classList.remove('hidden'); }
    else { atk.classList.add('hidden'); }
    if (spec.defender) { def.src = 'pieces/' + spec.defender + '.svg'; def.classList.remove('hidden'); }
    else { def.classList.add('hidden'); }
    $('cutsceneClockBadge').classList.toggle('hidden', clockBase.unlimited || !clockPaused);
    var skipBtn = $('cutsceneSkip');
    if (skipBtn) { skipBtn.disabled = !iAmPlayer(); if (iAmPlayer()) skipBtn.focus(); }
    if (!fromServer) {
      cutsceneState.timer = setTimeout(function () { finishCutscene(false); }, spec.duration || 1400);
    }
  }
  function syncServerCinematic(cin) {
    if (!cin || !cin.active) {
      serverCinematicActive = false;
      if (cutsceneState.fromServer) finishCutscene(false);
      return;
    }
    serverCinematicActive = true;
    var key = String(cin.id || cin.key || (cin.variant + ':' + state.history.length));
    if (key === lastServerCinematicKey) return;
    lastServerCinematicKey = key;
    playCutscene({
      variant: cin.variant || 'knight-leap',
      kicker: cin.kicker || 'CENA SINCRONIZADA',
      word: cin.word || 'CLASH!',
      title: cin.title || 'Momento decisivo',
      caption: cin.caption || 'Cronômetro pausado para os dois jogadores.',
      attacker: cin.attacker || null,
      defender: cin.defender || null,
      slash: cin.slash || '⚡',
      duration: cin.duration || 1500,
      id: cin.id
    }, true);
  }
  function maybePlayMoveCutscene(ctx) {
    if (!cinema.cutscenes || isReducedMotion()) return;
    if (state.history.length === lastCutsceneHistoryLen) return;
    lastCutsceneHistoryLen = state.history.length;
    var atk = ctx.mover, cap = ctx.captured;
    if (!atk) return;
    var atkCode = atk.color + atk.type;
    var enemyKing = (atk.color === 'w' ? 'b' : 'w') + 'k';
    if (ctx.status === 'checkmate') {
      playCutscene({ variant: 'checkmate', kicker: 'GOLPE FINAL', word: 'XEQUE-MATE!', title: 'Vitória decisiva', caption: 'O Rei adversário não tem saída.', attacker: atkCode, defender: enemyKing, slash: '💥', duration: 1550 }, false);
      return;
    }
    if (cap && atk.type === 'n' && cap.type === 'r') {
      playCutscene({ variant: 'knight-rook', kicker: 'DUELO DE FLANCO', word: 'KRAK!', title: 'Cavalo vs Torre', caption: 'Salto em L derruba a Torre!', attacker: atkCode, defender: cap.color + cap.type, slash: '⚡', duration: 1450 }, false);
      return;
    }
    if (cap && atk.type === 'q' && cap.type === 'b') {
      playCutscene({ variant: 'queen-bishop', kicker: 'CORTE REAL', word: 'SHWII!', title: 'Dama vs Bispo', caption: 'A Dama atravessa a diagonal!', attacker: atkCode, defender: cap.color + cap.type, slash: '✦', duration: 1450 }, false);
      return;
    }
    if (ctx.status === 'check') {
      playCutscene({ variant: 'check', kicker: 'ALERTA REAL', word: 'XEQUE!', title: 'Rei sob ataque', caption: 'Defenda o Rei no próximo lance.', attacker: atkCode, defender: enemyKing, slash: '⚠', duration: 1250 }, false);
      return;
    }
    if (cap && atk.type === 'n') {
      playCutscene({ variant: 'knight-leap', kicker: 'SALTO EM L', word: 'WHOOSH!', title: 'Ataque de Cavalo', caption: 'Investida ágil sobre o tabuleiro.', attacker: atkCode, defender: cap.color + cap.type, slash: '⚡', duration: 1200 }, false);
    }
  }
  var clockMoments = { thirty: false, ten: false }, momentTimer = null;
  function resetClockMoments() {
    clockMoments.thirty = false; clockMoments.ten = false;
    var box = $('momentScene');
    if (box && box.classList.contains('moment-clock')) box.classList.add('hidden');
  }
  function showMoment(kicker, word, caption, style) {
    var box = $('momentScene'); if (!box) return;
    $('momentKicker').textContent = kicker; $('momentWord').textContent = word; $('momentCaption').textContent = caption;
    box.className = 'moment-scene moment-' + (style || 'move');
    clearTimeout(momentTimer);
    momentTimer = setTimeout(function () { box.classList.add('hidden'); }, 1500);
  }

  function renderClock(el, color) {
    if (clockBase.unlimited) { el.textContent = '∞'; el.className = 'clock'; return; }
    var ms = liveMs(color);
    el.textContent = fmt(ms);
    el.className = 'clock';
    if (clockBase.activeColor === color && clockBase.running && !clockPaused) el.classList.add('active');
    if (clockPaused) el.classList.add('paused');
    if (ms <= 10000) el.classList.add('low');
  }

  // ================= SIDEBAR / INFO =================
  function renderSidebar() { renderStatus(); renderMoves(); renderPlayerBars(); }

  function renderStatus() {
    if (statusFlashTimer) return; // mensagem breve de erro em exibição
    statusEl.className = 'status';
    var turnName = state.turn === 'w' ? 'Brancas' : 'Pretas';
    if (state.over) {
      if (state.result === 'draw') { statusEl.textContent = 'Empate.'; }
      else { statusEl.textContent = (state.result === 'w' ? 'Brancas' : 'Pretas') + ' vencem.'; statusEl.classList.add('win'); }
      return;
    }
    // Xadrez 2: usei uma ação extra (martírio/muralha) e ainda devo o lance do turno
    if (mode === 'x2' && x2 && x2.mustMove && state.turn === myColor) {
      statusEl.textContent = '⚡ poder usado — agora faça seu lance';
      statusEl.classList.add('power');
      return;
    }
    if (state.status === 'check') { statusEl.textContent = 'Xeque! Vez das ' + turnName + '.'; statusEl.classList.add('check'); return; }
    var mine = state.turn === myColor;
    statusEl.textContent = 'Vez das ' + turnName + (mine ? ' (você)' : '') + '.';
    if (premove) statusEl.textContent += ' — pré-lance armado.';
  }

  function renderMoves() {
    var h = state.history, html = '';
    for (var i = 0; i < h.length; i += 2) {
      html += '<span class="mv"><span class="num">' + (i / 2 + 1) + '.</span> ' + h[i];
      if (h[i + 1]) html += ' ' + h[i + 1];
      html += '</span>';
    }
    movesEl.innerHTML = html;
    movesEl.scrollTop = movesEl.scrollHeight;
  }

  function capturedAndAdvantage() {
    var full = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    var count = { w: {}, b: {} };
    ['w', 'b'].forEach(function (col) { Object.keys(full).forEach(function (t) { count[col][t] = 0; }); });
    for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
      var p = state.board[r][c];
      if (p && count[p.color][p.type] !== undefined) count[p.color][p.type]++;
    }
    var cap = { w: [], b: [] };
    ['w', 'b'].forEach(function (col) {
      ['q', 'r', 'b', 'n', 'p'].forEach(function (t) {
        var missing = full[t] - count[col][t];
        for (var i = 0; i < missing; i++) cap[col].push(col + t);
      });
    });
    var mat = ChessEngine.materialCount(state.board);
    return { cap: cap, diff: mat.w - mat.b };
  }

  function renderPlayerBars() {
    var info = capturedAndAdvantage();
    var bottomColor = orientation, topColor = orientation === 'w' ? 'b' : 'w';
    var players = latestPlayers || {};

    function nameFor(col) {
      var custom = col === 'w' ? players.whiteName : players.blackName;
      var base = col === 'w' ? '♔ Brancas' : '♚ Pretas';
      var label = custom ? custom : base;
      if (myColor === col) label += ' (você)';
      var present = col === 'w' ? players.white : players.black;
      if (present === false) label += ' — ausente';
      return label;
    }
    bottomName.textContent = nameFor(bottomColor);
    topName.textContent = nameFor(topColor);
    bottomName.classList.toggle('turn', state.turn === bottomColor && gameLive());
    topName.classList.toggle('turn', state.turn === topColor && gameLive());
    bottomAvatar.textContent = bottomColor === 'w' ? '♙' : '♟';
    topAvatar.textContent = topColor === 'w' ? '♙' : '♟';

    // peças capturadas: mostro, ao lado de cada jogador, o que ELE capturou do adversário
    function capHTML(codes) { return codes.map(function (c) { return '<img src="pieces/' + c + '.svg" alt="">'; }).join(''); }
    bottomCaptured.innerHTML = capHTML(info.cap[topColor]);
    topCaptured.innerHTML = capHTML(info.cap[bottomColor]);

    var diff = info.diff; // >0 brancas à frente
    function advFor(col) {
      var up = col === 'w' ? diff : -diff;
      return up > 0 ? '+' + up : '';
    }
    bottomAdv.textContent = advFor(bottomColor);
    topAdv.textContent = advFor(topColor);

    renderEnergy();
  }

  // ================= XADREZ 2 — ENERGIA =================
  // Cada barra mostra a energia da cor que ela representa (o tabuleiro pode virar).
  function renderEnergy() {
    var bottomColor = orientation, topColor = orientation === 'w' ? 'b' : 'w';
    renderEnergyBar(bottomEnergy, bottomColor);
    renderEnergyBar(topEnergy, topColor);
  }

  function renderEnergyBar(el, color) {
    if (!el) return;
    el.dataset.color = color;
    var val = (mode === 'x2' && x2 && x2.energy) ? (x2.energy[color] || 0) : 0;
    var pips = el.querySelectorAll('.pip');
    for (var i = 0; i < pips.length; i++) pips[i].classList.toggle('filled', i < val);
    var num = el.querySelector('.energy-num');
    if (num) num.textContent = val;
    // pulso curto quando a energia SOBE
    if (mode === 'x2' && val > energyShown[color]) {
      el.classList.remove('bump');
      void el.offsetWidth; // força reflow p/ reiniciar a animação
      el.classList.add('bump');
    }
    energyShown[color] = mode === 'x2' ? val : -1;
  }

  function renderDrawBanner(snap) {
    if (snap.drawOffer && snap.drawOffer !== myColor && iAmPlayer() && gameLive()) {
      drawText.textContent = (snap.drawOffer === 'w' ? 'Brancas' : 'Pretas') + ' oferecem empate';
      drawBanner.classList.remove('hidden');
    } else {
      drawBanner.classList.add('hidden');
    }
  }

  function renderEndOverlay() {
    if (!state.over) { overlayEl.classList.add('hidden'); overlayEl.dataset.ending = ''; endSceneSignature = ''; return; }
    var reasonText = {
      checkmate: 'Xeque-mate', stalemate: 'Afogamento', resignation: 'Desistência',
      timeout: 'Tempo esgotado', 'timeout-insufficient': 'Tempo (material insuficiente)',
      agreement: 'Acordo', draw: 'Empate', 'fifty-move': 'Regra dos 50 lances',
      'insufficient-material': 'Material insuficiente para xeque-mate',
    };
    var txt, icon;
    if (state.result === 'draw') { txt = 'Empate'; icon = '🤝'; }
    else {
      var win = state.result === 'w' ? 'Brancas' : 'Pretas';
      txt = win + ' vencem!';
      var iWon = state.result === myColor;
      icon = iAmPlayer() ? (iWon ? '🏆' : '😔') : '🏆';
    }
    overlayIcon.textContent = icon;
    overlayText.textContent = txt;
    overlaySub.textContent = reasonText[state.reason] || '';
    overlayEl.dataset.ending = state.reason || 'draw';
    overlayEl.classList.remove('hidden');

    var signature = [lastResetCount, state.result, state.reason].join(':');
    if (signature !== endSceneSignature) {
      endSceneSignature = signature;
      var card = overlayEl.querySelector('.overlay-card');
      card.classList.remove('ending-scene');
      void card.offsetWidth;
      card.classList.add('ending-scene');
    }

    if (lastResetCount !== resultShownFor) {
      resultShownFor = lastResetCount;
      if (state.reason === 'timeout') S.endTimeout();
      else if (state.result === 'draw') S.endDraw();
      else S.endWin();
      if (state.result !== 'draw') confetti();
    }
  }

  // ================= XADREZ 2 — PODERES =================
  // Estado PARCIAL reconstruído do snapshot, no formato que canUsePower/powerTargets
  // esperam (sem castling/history/enPassant/halfmove). martyrs vira mapa id->true.
  function x2PartialState() {
    var info = x2 || { energy: { w: 0, b: 0 }, used: {}, martyrs: [], walls: [], powerUsedThisTurn: false, mustMove: false };
    var martyrsById = {};
    (info.martyrs || []).forEach(function (pos) {
      var mp = state.board[pos[0]] && state.board[pos[0]][pos[1]];
      if (mp && mp.id) martyrsById[mp.id] = true;
    });
    return {
      mode: 'x2',
      board: state.board, // peças já vêm com id no snapshot do x2
      turn: state.turn,
      status: state.status,
      energy: info.energy || { w: 0, b: 0 },
      used: info.used || {},
      martyrs: martyrsById,
      walls: info.walls || [],
      powerUsedThisTurn: !!info.powerUsedThisTurn,
      mustMove: !!info.mustMove,
    };
  }

  // Estado parcial + campos clássicos — suficiente p/ legalMovesFrom do motor x2
  function x2FullState() {
    var st = x2PartialState();
    st.castling = state.castling;
    st.enPassant = state.enPassant;
    st.halfmove = 0;
    st.fullmove = 1;
    st.history = [];
    st.lastMove = null;
    return st;
  }

  function safeCanUse(power, from) {
    var eng = E2();
    if (!eng) return { ok: false, reason: 'motor do Xadrez 2 não carregado' };
    try { return eng.canUsePower(x2PartialState(), power, from) || { ok: false, reason: 'indisponível' }; }
    catch (e) { return { ok: false, reason: 'indisponível' }; }
  }

  function safePowerTargets(power, args) {
    var eng = E2();
    if (!eng) return [];
    try { return eng.powerTargets(x2PartialState(), power, args) || []; }
    catch (e) { return []; }
  }

  function martyrAt(r, c) {
    if (!x2 || !x2.martyrs) return false;
    return x2.martyrs.some(function (m) { return m[0] === r && m[1] === c; });
  }

  function isAimTarget(r, c) {
    return !!powerAim && powerAim.targets.some(function (t) { return t[0] === r && t[1] === c; });
  }

  // Painel de poderes: um botão por poder do tipo da peça selecionada
  function renderPowerPanel() {
    if (!powerPanelEl) return;
    var eng = E2();
    var p = selected ? state.board[selected[0]][selected[1]] : null;
    var show = mode === 'x2' && eng && x2 && !x2.mustMove && // 1 poder por turno: some durante o mustMove
      iAmPlayer() && myTurnNow() && p && p.color === myColor;
    if (!show) {
      powerPanelEl.classList.add('hidden');
      powerPanelEl.innerHTML = '';
      return;
    }
    powerPanelEl.innerHTML = '';
    var any = false;
    Object.keys(eng.POWERS).forEach(function (key) {
      var def = eng.POWERS[key];
      if (def.piece !== p.type) return;
      any = true;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'power-btn';
      btn.dataset.power = key;
      btn.textContent = '⚡' + def.label + ' (' + def.cost + ')';
      var chk = safeCanUse(key, selected);
      if (!chk.ok) {
        btn.disabled = true;
        btn.title = chk.reason || 'indisponível';
      }
      if (powerAim && powerAim.power === key) btn.classList.add('aiming');
      btn.addEventListener('click', function () { onPowerBtn(key); });
      powerPanelEl.appendChild(btn);
    });
    powerPanelEl.classList.toggle('hidden', !any);
  }

  function onPowerBtn(power) {
    if (!selected || !myTurnNow()) return;
    if (powerAim && powerAim.power === power) { cancelAim(); return; } // clicar de novo cancela a mira
    var from = [selected[0], selected[1]];
    // martírio não tem alvo: dispara direto (ação extra; o lance ainda é devido)
    if (power === 'martirio') { sendPower('martirio', { from: from }); return; }
    var tgs = safePowerTargets(power, { from: from });
    if (!tgs.length) { flashStatus('Sem alvos disponíveis para este poder.'); return; }
    powerAim = { power: power, from: from, stage: 1, mid: null, targets: tgs };
    targets = []; // esconde os dots de lance normal durante a mira
    renderBoard(false);
    renderPowerPanel();
  }

  function handlePowerTargetClick(r, c) {
    var aim = powerAim;
    // saltoDuplo em duas etapas: 1ª escolhe o pouso intermediário, 2ª o final
    if (aim.power === 'saltoDuplo' && aim.stage === 1) {
      var mid = [r, c];
      var second = safePowerTargets('saltoDuplo', { from: aim.from, mid: mid });
      if (second.length) {
        aim.stage = 2; aim.mid = mid; aim.targets = second;
        renderBoard(false);
        return;
      }
      // sem 2º salto: se capturou um mártir armado, o lance termina ali mesmo
      if (martyrAt(r, c)) { sendPower('saltoDuplo', { from: aim.from, mid: mid, to: mid }); return; }
      flashStatus('Sem segundo salto possível a partir dessa casa.');
      cancelAim();
      return;
    }
    sendPower(aim.power, buildPowerArgs(aim.power, aim.from, aim.mid, [r, c]));
  }

  // Monta os args no formato exato do contrato de usePower
  function buildPowerArgs(power, from, mid, to) {
    if (power === 'investida') return { from: from }; // destino é determinístico (2 à frente)
    if (power === 'saltoDuplo') return { from: from, mid: mid, to: to };
    if (power === 'mudancaCor' || power === 'dominio') return { from: from, to: to };
    if (power === 'muralha') return { from: from, at: to };
    if (power === 'fugaReal') return { from: from, target: to };
    return { from: from };
  }

  function isReducedMotion() {
    return Boolean(cinema.reducedMotion) || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function sendPower(power, args) {
    powerAim = null;
    selected = null; targets = [];
    renderBoard(false);
    renderPowerPanel();
    post('/power', { clientId: clientId, power: power, args: args }).then(function (res) {
      if (res && res.snapshot) applySnapshot(res.snapshot);
      if (res && res.error) {
        flashStatus(res.error);
      } else {
        S['power' + power.charAt(0).toUpperCase() + power.slice(1)](); // som após poder usado
      }
    });
  }

  function cancelAim() {
    if (!powerAim) return;
    powerAim = null;
    if (selected) targets = computeTargets(selected[0], selected[1]); // volta aos dots normais
    renderBoard(false);
    renderPowerPanel();
  }

  // Mensagem breve no status (ex.: erro retornado pelo /power)
  function flashStatus(text) {
    if (statusFlashTimer) clearTimeout(statusFlashTimer);
    statusEl.className = 'status err';
    statusEl.textContent = text;
    statusFlashTimer = setTimeout(function () { statusFlashTimer = null; renderStatus(); }, 2600);
  }

  function setMode(m) {
    if (m === mode) return; // evita reset acidental ao clicar no modo já ativo
    post('/setmode', { clientId: clientId, mode: m }).then(function (res) {
      if (res && res.snapshot) applySnapshot(res.snapshot);
    });
  }

  // ================= CHAT =================
  var chatOpen = false, unread = 0;
  function addChat(entry, live) {
    var div = document.createElement('div');
    if (entry.kind === 'sys') {
      div.className = 'chat-msg sys';
      div.textContent = entry.text;
    } else {
      div.className = 'chat-msg ' + (entry.color || 'spectator');
      var name = document.createElement('span');
      name.className = 'cname'; name.textContent = entry.name + ': ';
      div.appendChild(name);
      div.appendChild(document.createTextNode(entry.text));
    }
    chatLog.appendChild(div);
    chatLog.scrollTop = chatLog.scrollHeight;
    if (live && entry.kind === 'msg') {
      S.notify();
      if (!chatOpen) { unread++; chatBadge.textContent = unread; chatBadge.classList.remove('hidden'); }
    }
  }
  function sendChat() {
    var text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = '';
    post('/chat', { clientId: clientId, text: text });
  }

  // ================= CONFETE =================
  function confetti() {
    var cv = $('confetti'), ctx = cv.getContext('2d');
    cv.width = window.innerWidth; cv.height = window.innerHeight;
    var colors = ['#81b64c', '#f0c040', '#6fa8dc', '#e3534a', '#ffffff', '#b366ff'];
    var parts = [];
    for (var i = 0; i < 160; i++) {
      parts.push({
        x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * 0.5,
        vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4,
        size: 5 + Math.random() * 7, color: colors[(Math.random() * colors.length) | 0],
        rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3,
      });
    }
    var start = performance.now();
    function frame(t) {
      var elapsed = t - start;
      ctx.clearRect(0, 0, cv.width, cv.height);
      parts.forEach(function (p) {
        p.x += p.vx; p.y += p.vy; p.vy += 0.04; p.rot += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color; ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      });
      if (elapsed < 3200) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, cv.width, cv.height);
    }
    requestAnimationFrame(frame);
  }

  // ================= CONTROLE DE TEMPO (UI) =================
  function markActiveTC() {
    var btns = document.querySelectorAll('.tc-btn');
    btns.forEach(function (b) {
      var i = parseInt(b.dataset.i, 10), inc = parseInt(b.dataset.inc, 10);
      b.classList.toggle('active', i === tc.initial && inc === tc.increment);
    });
  }

  // ================= BOTÕES / EVENTOS =================
  function wireUI() {
    var cinemaInputs = { color: $('cinemaColor'), duration: $('cinemaDuration'), intensity: $('cinemaIntensity'), particles: $('cinemaParticles') };
    var reduceMotionInput = $('cinemaReducedMotion');
    var cutscenesInput = $('cinemaCutscenes');
    var allowedCinemaColors = ['#ffe02f', '#bd65ff', '#42e8ff', '#ff5b55'];
    cinema.color = allowedCinemaColors.indexOf(cinema.color) >= 0 ? cinema.color : '#ffe02f';
    cinema.duration = Math.max(400, Math.min(1400, Number(cinema.duration) || 800));
    cinema.intensity = Math.max(.4, Math.min(1.6, Number(cinema.intensity) || 1));
    cinema.particles = Math.max(0, Math.min(24, Math.round(Number(cinema.particles) || 0)));
    cinema.reducedMotion = Boolean(cinema.reducedMotion);
    cinema.cutscenes = cinema.cutscenes !== false;
    reduceMotionInput.checked = cinema.reducedMotion;
    if (cutscenesInput) {
      cutscenesInput.checked = cinema.cutscenes;
      cutscenesInput.addEventListener('change', function () {
        cinema.cutscenes = cutscenesInput.checked;
        if (!cinema.cutscenes) finishCutscene(false);
        localStorage.setItem('chessCinemaSettings', JSON.stringify(cinema));
      });
    }
    document.body.classList.toggle('reduced-motion', cinema.reducedMotion);
    reduceMotionInput.addEventListener('change', function () {
      cinema.reducedMotion = reduceMotionInput.checked;
      document.body.classList.toggle('reduced-motion', cinema.reducedMotion);
      localStorage.setItem('chessCinemaSettings', JSON.stringify(cinema));
    });
    function syncCinemaControls() {
      cinemaInputs.color.value = cinema.color;
      cinemaInputs.duration.value = cinema.duration;
      cinemaInputs.intensity.value = cinema.intensity;
      cinemaInputs.particles.value = cinema.particles;
      $('cinemaDurationValue').textContent = cinema.duration + ' ms';
      $('cinemaIntensityValue').textContent = Number(cinema.intensity).toFixed(1) + '×';
      $('cinemaParticlesValue').textContent = cinema.particles;
    }
    syncCinemaControls();
    Object.keys(cinemaInputs).forEach(function (key) {
      cinemaInputs[key].addEventListener('input', function () {
        cinema[key] = key === 'color' ? cinemaInputs[key].value : Number(cinemaInputs[key].value);
        syncCinemaControls();
        localStorage.setItem('chessCinemaSettings', JSON.stringify(cinema));
      });
    });

    // modo de jogo (Clássico / ⚡ Xadrez 2)
    $('modeClassic').addEventListener('click', function () { setMode('classic'); });
    $('modeX2').addEventListener('click', function () { setMode('x2'); });
    function chooseX2View(value) {
      x2View = value;
      localStorage.setItem('chess2View', value);
      $('view2d').classList.toggle('active', value === '2d');
      $('view3d').classList.toggle('active', value === '3d');
      if (mode === 'x2' && value === '3d') request3dRenderer();
      window.dispatchEvent(new CustomEvent('chess-camera-turn', { detail: { playerColor: myColor, turn: state.turn, mode: mode, view: value } }));
    }
    $('view2d').addEventListener('click', function () { chooseX2View('2d'); });
    $('view3d').addEventListener('click', function () { chooseX2View('3d'); });
    chooseX2View(x2View);

    // clique fora do tabuleiro/painel cancela a mira de poder
    document.addEventListener('pointerdown', function (e) {
      if (!powerAim) return;
      var t = e.target;
      if (t && t.closest && (t.closest('#board') || t.closest('#powerPanel'))) return;
      cancelAim();
    }, true);

    $('flipBtn').addEventListener('click', function () {
      clearCinema();
      orientation = orientation === 'w' ? 'b' : 'w';
      placeSquares(); renderBoard(false); renderPlayerBars();
      window.dispatchEvent(new Event('chess3d-refresh'));
      showMoment('PERSPECTIVA', 'GIRO!', 'O tabuleiro muda de lado.', 'flip');
    });
    $('resetBtn').addEventListener('click', function () {
      if (confirm('Reiniciar a partida para os dois jogadores?')) { showMoment('NOVO CAPÍTULO', 'RECOMEÇAR!', 'As peças voltam à posição inicial.', 'reset'); post('/reset', {}); }
    });
    $('resignBtn').addEventListener('click', function () {
      if (!iAmPlayer()) return alert('Só jogadores podem desistir.');
      if (confirm('Desistir da partida?')) { showMoment('FIM DE JOGO', 'RECUAR!', 'A partida foi encerrada por desistência.', 'resign'); post('/action', { clientId: clientId, action: 'resign' }); }
    });
    $('drawBtn').addEventListener('click', function () {
      if (!iAmPlayer()) return alert('Só jogadores podem oferecer empate.');
      showMoment('PROPOSTA', 'EMPATE?', 'Uma trégua está sobre o tabuleiro.', 'draw');
      post('/action', { clientId: clientId, action: 'offer-draw' });
    });
    $('drawAccept').addEventListener('click', function () { post('/action', { clientId: clientId, action: 'accept-draw' }); drawBanner.classList.add('hidden'); });
    $('drawDecline').addEventListener('click', function () { post('/action', { clientId: clientId, action: 'decline-draw' }); drawBanner.classList.add('hidden'); });
    $('overlayNew').addEventListener('click', function () { post('/action', { clientId: clientId, action: 'rematch' }); });

    $('soundBtn').addEventListener('click', function () {
      muted = !muted; localStorage.setItem('chessMuted', muted ? '1' : '0'); updateSoundBtn();
      if (!muted) { audio(); startMusic(); S.move(); }
    });
    var mv = $('musicVolume'), sv = $('sfxVolume');
    if (mv && sv) {
      mv.value = Math.round(musicVolume * 100); sv.value = Math.round(sfxVolume * 100);
      $('musicVolumeValue').textContent = mv.value + '%'; $('sfxVolumeValue').textContent = sv.value + '%';
      mv.addEventListener('input', function(){ musicVolume = Number(mv.value)/100; localStorage.setItem('chessMusicVolume', musicVolume); $('musicVolumeValue').textContent=mv.value+'%'; audio(); startMusic(); });
      sv.addEventListener('input', function(){ sfxVolume = Number(sv.value)/100; localStorage.setItem('chessSfxVolume', sfxVolume); $('sfxVolumeValue').textContent=sv.value+'%'; });
      document.addEventListener('visibilitychange', function(){ if (!document.hidden && !muted && musicVolume) musicTick(); });
    }

    // controle de tempo
    document.querySelectorAll('.tc-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = parseInt(b.dataset.i, 10), inc = parseInt(b.dataset.inc, 10);
        post('/settime', { clientId: clientId, initial: i, increment: inc });
      });
    });

    // abas
    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () {
        document.querySelectorAll('.tab').forEach(function (x) { x.classList.remove('active'); });
        t.classList.add('active');
        var tab = t.dataset.tab;
        $('tab-moves').classList.toggle('hidden', tab !== 'moves');
        $('tab-chat').classList.toggle('hidden', tab !== 'chat');
        chatOpen = tab === 'chat';
        if (chatOpen) { unread = 0; chatBadge.classList.add('hidden'); chatInput.focus(); chatLog.scrollTop = chatLog.scrollHeight; }
      });
    });

    // chat
    $('chatSend').addEventListener('click', sendChat);
    chatInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') sendChat(); });

    // compartilhar link
    var link = window.location.href.split('#')[0];
    $('shareLink').textContent = link;
    $('copyBtn').addEventListener('click', function () {
      if (navigator.clipboard) navigator.clipboard.writeText(link).then(function () {
        var b = $('copyBtn'); b.textContent = 'Copiado!'; setTimeout(function () { b.textContent = 'Copiar link'; }, 1500);
      });
    });

    window.addEventListener('resize', function () { /* rects recalculados sob demanda */ });
  }

  // ================= ENTRADA =================
  function startGame() {
    var name = $('nameInput').value.trim();
    if (name) { myName = name; localStorage.setItem('chessName', name); }
    audio();
    var entry = $('entry');
    entry.classList.add('closing');
    setTimeout(function () { entry.classList.add('hidden'); }, 340);
    playOpeningScene();
  }

  // Cutscene de abertura: decorativa e independente do estado das regras.
  var openingTimer = null;
  function finishOpeningScene() {
    if (openingTimer) { clearTimeout(openingTimer); openingTimer = null; }
    var scene = $('openingScene');
    if (!scene || scene.classList.contains('hidden') || scene.classList.contains('opening-exit')) return;
    scene.classList.add('opening-exit');
    setTimeout(function () { scene.classList.add('hidden'); scene.classList.remove('opening-exit'); document.body.classList.remove('opening-active'); join(); }, 420);
  }
  function playOpeningScene() {
    var scene = $('openingScene');
    if (!scene || isReducedMotion()) { join(); return; }
    document.body.classList.add('opening-active');
    scene.classList.remove('hidden');
    $('openingSkip').focus();
    openingTimer = setTimeout(finishOpeningScene, 6200);
  }

  // ================= INÍCIO =================
  document.body.dataset.mode = mode; // 'classic' até o snapshot dizer o contrário
  $('nameInput').value = myName;
  updateSoundBtn();
  setupBoard();
  renderBoard(false);
  wireUI();
  requestAnimationFrame(tickClocks);
  $('entryBtn').addEventListener('click', startGame);
  $('openingSkip').addEventListener('click', finishOpeningScene);
  $('cutsceneSkip').addEventListener('click', function () { finishCutscene(true); });
  $('cutsceneScene').addEventListener('click', function (e) { if (e.target === $('cutsceneScene')) finishCutscene(true); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { finishOpeningScene(); finishCutscene(true); } });
  $('nameInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') startGame(); });
  if (location.hash.indexOf('auto') >= 0) { startGame(); $('entry').classList.add('hidden'); }
})();
