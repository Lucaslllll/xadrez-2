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

  // relógio local
  var clockBase = { w: 600000, b: 600000, activeColor: 'w', running: false, unlimited: false, at: 0 };
  var lastLowBeep = -1;
  var resultShownFor = -1;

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

  var squaresEl = []; // squaresEl[r][c]
  var pieceEls = [];  // pieceEls[r][c] elemento da peça atual

  // ================= SOM (WebAudio sintetizado) =================
  var muted = localStorage.getItem('chessMuted') === '1';
  var actx = null;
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
    g.gain.exponentialRampToValueAtTime(gain || 0.18, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(a.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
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
    maybeRejoin();
  }

  var latestPlayers = null;
  function applyPlayers(players) { latestPlayers = players; renderPlayerBars(); maybeRejoin(); }

  function applySnapshot(snap) {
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

    // relógio — tolera snapshot de servidor antigo (sem campo clock),
    // senão um TypeError aqui mataria premove, lista de lances e tudo mais
    var ck = snap.clock || { w: 0, b: 0, activeColor: 'w', running: false, initial: 0, increment: 0, unlimited: true };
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
      lastResetCount = snap.resetCount;
      selected = null; targets = []; premove = null;
      prevHistoryLen = state.history.length;
      overlayEl.classList.add('hidden');
      resultShownFor = -1;
    }

    // Som + animação quando um novo lance ocorre
    var grew = state.history.length > prevHistoryLen;
    renderBoard(grew && !isReset);
    if (grew && !isReset) playMoveSound(state.history[state.history.length - 1]);
    prevHistoryLen = state.history.length;

    renderSidebar();
    renderDrawBanner(snap);
    renderEndOverlay();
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

    for (var r = 0; r < 8; r++) {
      for (var c = 0; c < 8; c++) {
        var sq = squaresEl[r][c];
        var light = (r + c) % 2 === 1;
        // classes de destaque
        sq.classList.remove('sel-light', 'sel-dark', 'lastmove', 'premove', 'check-sq', 'hover-target');
        if (selected && selected[0] === r && selected[1] === c) sq.classList.add(light ? 'sel-light' : 'sel-dark');
        if (state.lastMove && ((state.lastMove.from[0] === r && state.lastMove.from[1] === c) || (state.lastMove.to[0] === r && state.lastMove.to[1] === c))) sq.classList.add('lastmove');
        if (premove && ((premove.from[0] === r && premove.from[1] === c) || (premove.to[0] === r && premove.to[1] === c))) sq.classList.add('premove');
        if (checkKing && checkKing[0] === r && checkKing[1] === c) sq.classList.add('check-sq');

        // peça
        var p = state.board[r][c];
        var code = p ? (p.color + p.type) : null;
        var cur = pieceEls[r][c];
        var curCode = cur ? cur.dataset.code : null;
        if (code !== curCode) {
          if (cur) cur.remove();
          if (code) {
            var pe = pieceImg(code, 'piece ' + p.color);
            sq.appendChild(pe);
            pieceEls[r][c] = pe;
          } else {
            pieceEls[r][c] = null;
          }
        }

        // dots de lance legal / premove
        var dot = sq.querySelector('.dot'); if (dot) dot.remove();
        var isTgt = targets.some(function (t) { return t.to[0] === r && t.to[1] === c; });
        if (isTgt) {
          var d = document.createElement('span');
          d.className = 'dot' + (p ? ' capture' : '');
          sq.appendChild(d);
        }
      }
    }

    if (animate && state.lastMove) animateLastMove();
  }

  function animateLastMove() {
    var from = state.lastMove.from, to = state.lastMove.to;
    var pe = pieceEls[to[0]][to[1]];
    if (!pe) return;
    var a = squareCenter(from[0], from[1]);
    var b = squareCenter(to[0], to[1]);
    var dx = a.x - b.x, dy = a.y - b.y;

    // peça capturada: fade-out (clone)
    if (prevBoard) {
      var capAt = null;
      if (prevBoard[to[0]] && prevBoard[to[0]][to[1]]) capAt = to;
      else {
        // en passant: peão capturado na fileira de origem, coluna de destino
        var moved = state.board[to[0]][to[1]];
        if (moved && moved.type === 'p' && from[1] !== to[1] && prevBoard[from[0]] && prevBoard[from[0]][to[1]]) capAt = [from[0], to[1]];
      }
      if (capAt) {
        var cp = prevBoard[capAt[0]][capAt[1]];
        if (cp) {
          var ghost = pieceImg(cp.color + cp.type, 'piece ' + cp.color);
          ghost.style.position = 'absolute';
          ghost.style.transition = 'opacity 0.22s ease, transform 0.22s ease';
          squaresEl[capAt[0]][capAt[1]].appendChild(ghost);
          requestAnimationFrame(function () { ghost.style.opacity = '0'; ghost.style.transform = 'scale(0.6)'; });
          setTimeout(function () { ghost.remove(); }, 240);
        }
      }
    }

    pe.style.transition = 'none';
    pe.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    requestAnimationFrame(function () {
      pe.style.transition = 'transform 0.16s cubic-bezier(.2,.7,.3,1)';
      pe.style.transform = 'translate(0,0)';
    });
    setTimeout(function () { if (pe) { pe.style.transition = ''; pe.style.transform = ''; } }, 200);

    // torre do roque
    var mv = state.history[state.history.length - 1] || '';
    if (mv.indexOf('O-O') >= 0) {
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
    if (mv.indexOf('=') >= 0 && pe) { pe.classList.add('pop'); setTimeout(function () { pe.classList.remove('pop'); }, 300); }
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
    if (myTurnNow()) return ChessEngine.legalMovesFrom(state, r, c).map(function (m) { return { to: m.to, promotion: m.promotion }; });
    // pre-move: lances pseudo-legais (não é a minha vez)
    return ChessEngine.pseudoMovesFrom(state, r, c).map(function (m) { return { to: m.to, promotion: m.promotion }; });
  }

  function select(r, c) {
    selected = [r, c];
    targets = computeTargets(r, c);
    renderBoard(false);
  }
  function clearSelection() { selected = null; targets = []; renderBoard(false); }
  function clearPremove() { if (premove) { premove = null; renderBoard(false); } }

  function onPointerDown(e) {
    if (!overlayEl.classList.contains('hidden') || !promoEl.classList.contains('hidden')) return;
    var rc = squareFromEl(e.target); if (!rc) return;
    var r = rc[0], c = rc[1];
    var p = state.board[r][c];
    audio(); // destrava som no primeiro gesto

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
    if (clockBase.activeColor === color && clockBase.running) {
      return Math.max(0, base - (performance.now() - clockBase.at));
    }
    return base;
  }

  function tickClocks() {
    var bottomColor = orientation, topColor = orientation === 'w' ? 'b' : 'w';
    renderClock(bottomClock, bottomColor);
    renderClock(topClock, topColor);

    // beep de tempo baixo (só o meu relógio)
    if (iAmPlayer() && clockBase.running && clockBase.activeColor === myColor && !clockBase.unlimited) {
      var ms = liveMs(myColor);
      var sec = Math.ceil(ms / 1000);
      if (ms <= 10000 && sec !== lastLowBeep && sec > 0) { lastLowBeep = sec; S.low(); }
      if (ms > 10000) lastLowBeep = -1;
    }
    requestAnimationFrame(tickClocks);
  }

  function renderClock(el, color) {
    if (clockBase.unlimited) { el.textContent = '∞'; el.className = 'clock'; return; }
    var ms = liveMs(color);
    el.textContent = fmt(ms);
    el.className = 'clock';
    if (clockBase.activeColor === color && clockBase.running) el.classList.add('active');
    if (ms <= 10000) el.classList.add('low');
  }

  // ================= SIDEBAR / INFO =================
  function renderSidebar() { renderStatus(); renderMoves(); renderPlayerBars(); }

  function renderStatus() {
    statusEl.className = 'status';
    var turnName = state.turn === 'w' ? 'Brancas' : 'Pretas';
    if (state.over) {
      if (state.result === 'draw') { statusEl.textContent = 'Empate.'; }
      else { statusEl.textContent = (state.result === 'w' ? 'Brancas' : 'Pretas') + ' vencem.'; statusEl.classList.add('win'); }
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
    if (!state.over) { overlayEl.classList.add('hidden'); return; }
    var reasonText = {
      checkmate: 'Xeque-mate', stalemate: 'Afogamento', resignation: 'Desistência',
      timeout: 'Tempo esgotado', 'timeout-insufficient': 'Tempo (material insuficiente)',
      agreement: 'Acordo', draw: 'Empate',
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
    overlayEl.classList.remove('hidden');

    if (lastResetCount !== resultShownFor) {
      resultShownFor = lastResetCount;
      S.end();
      if (state.result !== 'draw') confetti();
    }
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
    $('flipBtn').addEventListener('click', function () {
      orientation = orientation === 'w' ? 'b' : 'w';
      placeSquares(); renderBoard(false); renderPlayerBars();
    });
    $('resetBtn').addEventListener('click', function () {
      if (confirm('Reiniciar a partida para os dois jogadores?')) post('/reset', {});
    });
    $('resignBtn').addEventListener('click', function () {
      if (!iAmPlayer()) return alert('Só jogadores podem desistir.');
      if (confirm('Desistir da partida?')) post('/action', { clientId: clientId, action: 'resign' });
    });
    $('drawBtn').addEventListener('click', function () {
      if (!iAmPlayer()) return alert('Só jogadores podem oferecer empate.');
      post('/action', { clientId: clientId, action: 'offer-draw' });
    });
    $('drawAccept').addEventListener('click', function () { post('/action', { clientId: clientId, action: 'accept-draw' }); drawBanner.classList.add('hidden'); });
    $('drawDecline').addEventListener('click', function () { post('/action', { clientId: clientId, action: 'decline-draw' }); drawBanner.classList.add('hidden'); });
    $('overlayNew').addEventListener('click', function () { post('/action', { clientId: clientId, action: 'rematch' }); });

    $('soundBtn').addEventListener('click', function () {
      muted = !muted; localStorage.setItem('chessMuted', muted ? '1' : '0'); updateSoundBtn();
      if (!muted) S.move();
    });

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
    join();
  }

  // ================= INÍCIO =================
  $('nameInput').value = myName;
  updateSoundBtn();
  setupBoard();
  renderBoard(false);
  wireUI();
  requestAnimationFrame(tickClocks);
  $('entryBtn').addEventListener('click', startGame);
  $('nameInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') startGame(); });
  if (location.hash.indexOf('auto') >= 0) { startGame(); $('entry').classList.add('hidden'); }
})();
