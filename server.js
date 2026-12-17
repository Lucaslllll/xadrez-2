/*
 * Servidor de xadrez para LAN — versão completa.
 * Recursos: relógios com incremento, chat, desistência, empate, revanche,
 * detecção de tempo esgotado. Tudo autoritativo no servidor.
 *
 * Sem dependências externas: apenas módulos nativos do Node.js.
 */
'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var os = require('os');
var crypto = require('crypto');
var Engine = require('./public/chess.js');
var Engine2 = require('./public/chess2.js'); // motor do modo "Xadrez 2" (energia + poderes)

var PORT = process.env.PORT || 3000;
var PUBLIC_DIR = path.join(__dirname, 'public');

var DEFAULT_TC = { initial: 600000, increment: 0 }; // 10+0

function freshClock(tc) {
  return {
    initial: tc.initial,
    increment: tc.increment,
    unlimited: tc.initial <= 0,
    w: tc.initial,
    b: tc.initial,
    activeColor: 'w',
    lastTick: null,   // timestamp em que o relógio ativo começou a contar
    started: false,
  };
}

var game = {
  mode: 'classic', // 'classic' | 'x2' (Xadrez 2)
  state: Engine.initialState(),
  players: { w: null, b: null },
  names: { w: null, b: null },
  clients: [], // { id, res, color }
  resetCount: 0,
  chat: [],     // { kind: 'msg'|'sys', color, name, text, ts }
  tc: { initial: DEFAULT_TC.initial, increment: DEFAULT_TC.increment },
  clock: freshClock(DEFAULT_TC),
  over: null,   // { result: 'w'|'b'|'draw', reason: string } (sobrepõe o status do motor)
  drawOffer: null, // cor que ofereceu empate
  coloredFor: -1,  // resetCount para o qual as cores já foram sorteadas
  cinematic: null, // evento visual autoritativo; também pausa o relógio
  cinematicSeq: 0,
};
var cinematicTimer = null;

// Timers de carência: ao desconectar, a cor só é liberada após alguns segundos.
// Isso evita a corrida em que um reload libera o slot e o outro jogador o "rouba",
// deixando os dois achando que jogam de brancas.
var FREE_GRACE_MS = parseInt(process.env.FREE_GRACE_MS, 10) || 8000;
var pendingFree = {}; // clientId -> timer

function cancelPendingFree(clientId) {
  if (pendingFree[clientId]) {
    clearTimeout(pendingFree[clientId]);
    delete pendingFree[clientId];
  }
}

// ---------- utilidades ----------
function lanIP() {
  var ifaces = os.networkInterfaces();
  for (var name in ifaces)
    for (var i = 0; i < ifaces[name].length; i++) {
      var f = ifaces[name][i];
      if (f.family === 'IPv4' && !f.internal) return f.address;
    }
  return '127.0.0.1';
}
function newId() { return crypto.randomBytes(8).toString('hex'); }
function colorOf(id) {
  if (game.players.w === id) return 'w';
  if (game.players.b === id) return 'b';
  return 'spectator';
}
function bothPresent() { return !!game.players.w && !!game.players.b; }
// Motor correspondente ao modo atual da partida.
function engineFor() { return game.mode === 'x2' ? Engine2 : Engine; }
// Nome algébrico de uma casa [r,c] (r=0 é a fileira 1); '' se inválida.
function sqName(rc) {
  if (!rc || rc.length < 2) return '';
  var r = rc[0], c = rc[1];
  if (r < 0 || r > 7 || c < 0 || c > 7) return '';
  return 'abcdefgh'[c] + (r + 1);
}
// Casa mais informativa para a mensagem de revelação de um poder.
function powerSquare(power, args, color) {
  args = args || {};
  try {
    if (power === 'muralha') return sqName(args.at);
    if (power === 'martirio') return sqName(args.from);
    if (power === 'investida') {
      var dir = color === 'w' ? 1 : -1; // destino do avanço de 2 casas
      return sqName([args.from[0] + 2 * dir, args.from[1]]);
    }
    if (power === 'saltoDuplo' || power === 'mudancaCor' || power === 'dominio') return sqName(args.to);
    if (power === 'fugaReal') return sqName(args.target);
  } catch (e) {}
  return '';
}
function gameOngoing() {
  if (game.over) return false;
  var s = game.state.status;
  return s === 'playing' || s === 'check';
}
function clockRunning() {
  return game.clock.started && !game.clock.unlimited && bothPresent() && gameOngoing() && !(game.cinematic && game.cinematic.active);
}

function resumeCinematic(id) {
  if (!game.cinematic || !game.cinematic.active || (id != null && id !== game.cinematic.id)) return false;
  if (cinematicTimer) clearTimeout(cinematicTimer);
  cinematicTimer = null;
  game.cinematic = null;
  // Inicia a contagem exatamente ao encerrar a cena. O cronômetro já foi
  // cobrado até o lance validado antes da cena começar.
  if (game.clock.started) game.clock.lastTick = Date.now();
  broadcastState();
  return true;
}

function makeMoveCinematic(before, after, notation) {
  var last = after.lastMove;
  if (!last || !before || !before.board) return null;
  var attacker = before.board[last.from[0]][last.from[1]];
  if (!attacker) return null;
  var captured = before.board[last.to[0]][last.to[1]];
  if (!captured && attacker.type === 'p' && last.from[1] !== last.to[1]) {
    captured = before.board[last.from[0]][last.to[1]]; // en passant
  }
  if (!captured) {
    // Alguns poderes do Xadrez 2, como Salto Duplo, podem capturar numa casa
    // intermediária; procura peças adversárias removidas no lance validado.
    for (var r = 0; r < 8 && !captured; r++) for (var c = 0; c < 8 && !captured; c++) {
      var former = before.board[r][c];
      if (former && former.color !== attacker.color && !after.board[r][c]) captured = former;
    }
  }
  var move = {
    variant: 'capture', kicker: 'IMPACTO', word: 'KRAK!', title: 'Captura!',
    caption: 'Uma peça deixa o tabuleiro.', attacker: attacker.color + attacker.type,
    defender: captured ? captured.color + captured.type : null, slash: '✦', duration: 1400,
  };
  if (after.status === 'checkmate') {
    move.variant = 'checkmate'; move.kicker = 'GOLPE FINAL'; move.word = 'XEQUE-MATE!';
    move.title = 'Vitória decisiva'; move.caption = 'O Rei adversário não tem saída.';
    move.defender = (attacker.color === 'w' ? 'bk' : 'wk'); move.slash = '💥'; move.duration = 1800;
  } else if (after.status === 'stalemate') {
    move.variant = 'stalemate'; move.kicker = 'FIM DE JOGO'; move.word = 'AFOGAMENTO!';
    move.title = 'Empate por afogamento'; move.caption = 'Sem lances legais e sem xeque: ninguém vence.';
    move.defender = null; move.slash = '＝'; move.duration = 1800;
  } else if (after.status === 'draw') {
    move.variant = 'draw'; move.kicker = 'FIM DE JOGO'; move.word = 'EMPATE!';
    move.title = after.halfmove >= 100 ? 'Regra dos 50 lances' : 'Material insuficiente';
    move.caption = after.halfmove >= 100 ? 'Cinquenta lances sem captura ou avanço de peão.' : 'Não há material suficiente para dar mate.';
    move.defender = null; move.slash = '＝'; move.duration = 1800;
  } else if (notation && notation.indexOf('=') >= 0) {
    move.variant = 'promotion'; move.kicker = 'EVOLUÇÃO'; move.word = 'PROMOÇÃO!';
    move.title = 'Uma nova força entra em campo'; move.caption = 'O peão alcança a última fileira.';
    move.attacker = attacker.color + (after.board[last.to[0]][last.to[1]] || attacker).type;
    move.defender = null; move.slash = '✦'; move.duration = 1650;
  } else if (captured && attacker.type === 'n' && captured.type === 'r') {
    move.variant = 'knight-rook'; move.kicker = 'DUELO DE FLANCO'; move.word = 'KRAK!';
    move.title = 'Cavalo vs Torre'; move.caption = 'Um salto em L derruba a Torre!'; move.slash = '⚡';
  } else if (captured && attacker.type === 'q' && captured.type === 'b') {
    move.variant = 'queen-bishop'; move.kicker = 'CORTE REAL'; move.word = 'SHWII!';
    move.title = 'Dama vs Bispo'; move.caption = 'A Dama atravessa a diagonal livre.'; move.slash = '✦';
  } else if (after.status === 'check') {
    move.variant = 'check'; move.kicker = 'ALERTA REAL'; move.word = 'CHECK!';
    move.title = 'Rei sob ataque'; move.caption = 'Defenda o Rei no próximo lance.';
    move.defender = (attacker.color === 'w' ? 'bk' : 'wk'); move.slash = '⚠'; move.duration = 1500;
  } else if (!captured) {
    return null;
  }
  return move;
}

function activateCinematic(move, now) {
  if (cinematicTimer) clearTimeout(cinematicTimer);
  cinematicTimer = null;
  game.cinematic = move ? Object.assign(move, { active: true, id: ++game.cinematicSeq, startedAt: now, expiresAt: now + move.duration }) : null;
  if (game.cinematic) {
    var id = game.cinematic.id;
    cinematicTimer = setTimeout(function () { resumeCinematic(id); }, game.cinematic.duration);
  }
}
function beginCinematic(before, after, notation, now) {
  activateCinematic(makeMoveCinematic(before, after, notation), now);
}
function endingCinematic(reason) {
  var scene = {
    variant: 'draw', kicker: 'FIM DE JOGO', word: 'EMPATE!',
    title: 'Partida encerrada', caption: 'Uma trégua sobre o tabuleiro.',
    attacker: null, defender: null, slash: '＝', duration: 1800,
  };
  if (reason === 'stalemate') {
    scene.variant = 'stalemate'; scene.word = 'AFOGAMENTO!'; scene.title = 'Empate por afogamento';
    scene.caption = 'Sem lances legais e sem xeque: ninguém vence.';
  } else if (reason === 'resignation') {
    scene.variant = 'checkmate'; scene.kicker = 'FIM DE JOGO'; scene.word = 'DESISTÊNCIA!';
    scene.title = 'A batalha terminou'; scene.caption = 'A partida terminou por desistência.'; scene.slash = '🏳';
  } else if (reason === 'timeout' || reason === 'timeout-insufficient') {
    scene.variant = 'checkmate'; scene.kicker = 'TEMPO ESGOTADO'; scene.word = 'TIME OUT!';
    scene.title = 'O relógio decidiu';
    scene.caption = reason === 'timeout-insufficient' ? 'Sem material para mate: empate.' : 'A bandeira caiu antes do próximo lance.';
    scene.slash = '⏱';
  } else if (reason === 'fifty-move') {
    scene.variant = 'draw'; scene.kicker = 'REGRA DOS 50 LANCES'; scene.word = 'EMPATE!';
    scene.title = 'A posição não avançou'; scene.caption = 'Cinquenta lances sem captura ou avanço de peão.';
  } else if (reason === 'insufficient-material') {
    scene.variant = 'draw'; scene.kicker = 'MATERIAL INSUFICIENTE'; scene.word = 'EMPATE!';
    scene.title = 'Sem forças para o mate'; scene.caption = 'O material restante não permite xeque-mate.';
  } else if (reason === 'agreement') {
    scene.kicker = 'TRÉGUA'; scene.word = 'EMPATE!'; scene.title = 'Empate por acordo';
    scene.caption = 'Os dois lados aceitaram encerrar a partida.';
  }
  return scene;
}

// Tempo restante "ao vivo" de uma cor, descontando o que já passou
function liveRemaining(color, now) {
  var ck = game.clock;
  if (ck.activeColor === color && clockRunning() && ck.lastTick != null) {
    return Math.max(0, ck[color] - (now - ck.lastTick));
  }
  return ck[color];
}

// Sorteia as cores entre os dois jogadores no início de cada partida,
// para que o mesmo jogador não fique eternamente com as brancas.
function ensureColors() {
  if (!bothPresent()) return;
  if (game.state.history.length !== 0) return; // a partida já começou: não mexe
  if (game.coloredFor === game.resetCount) return; // já sorteado para este jogo

  if (Math.random() < 0.5) {
    var w = game.players.w, b = game.players.b;
    var nw = game.names.w, nb = game.names.b;
    game.players.w = b; game.players.b = w;
    game.names.w = nb; game.names.b = nw;
  }
  game.coloredFor = game.resetCount;

  // avisa cada cliente sua (possivelmente nova) cor
  sendColors();

  var wName = game.names.w || 'Brancas';
  var bName = game.names.b || 'Pretas';
  sysChat('Cores sorteadas — ♔ Brancas: ' + wName + '  |  ♚ Pretas: ' + bName);
  broadcast({ type: 'players', players: playerCounts() });
  broadcastState();
}

function maybeStartClock(now) {
  var ck = game.clock;
  if (!ck.started && bothPresent() && !ck.unlimited && gameOngoing()) {
    ck.started = true;
    ck.activeColor = game.state.turn;
    ck.lastTick = now;
  }
}

function insufficientToMate(color) {
  // O lado `color` consegue dar mate? Rei sozinho ou rei+bispo/cavalo -> não.
  var board = game.state.board;
  var pieces = [];
  for (var r = 0; r < 8; r++)
    for (var c = 0; c < 8; c++) {
      var p = board[r][c];
      if (p && p.color === color && p.type !== 'k') pieces.push(p.type);
    }
  if (pieces.length === 0) return true;
  if (pieces.length === 1 && (pieces[0] === 'b' || pieces[0] === 'n')) return true;
  return false;
}

function playerCounts() {
  return {
    white: !!game.players.w,
    black: !!game.players.b,
    whiteName: game.names.w,
    blackName: game.names.b,
    spectators: game.clients.filter(function (c) { return c.color === 'spectator'; }).length,
  };
}

function computeResult() {
  if (game.over) {
    return { over: true, result: game.over.result, reason: game.over.reason };
  }
  var s = game.state;
  if (s.status === 'checkmate') return { over: true, result: s.winner, reason: 'checkmate' };
  if (s.status === 'stalemate') return { over: true, result: 'draw', reason: 'stalemate' };
  if (s.status === 'draw') {
    // Expõe a causa concreta para a cena de fim; o estado do motor já decide o empate.
    if (s.halfmove >= 100) return { over: true, result: 'draw', reason: 'fifty-move' };
    return { over: true, result: 'draw', reason: 'insufficient-material' };
  }
  return { over: false, result: null, reason: null };
}

function snapshot() {
  var now = Date.now();
  var s = game.state;
  var res = computeResult();
  return {
    type: 'state',
    v: 2, // versão do protocolo — o cliente avisa se o servidor for antigo
    board: s.board,
    turn: s.turn,
    status: s.status,
    check: s.status === 'check' || s.status === 'checkmate',
    history: s.history,
    lastMove: s.lastMove,
    mode: game.mode,          // 'classic' | 'x2'
    castling: s.castling,     // SEMPRE (nos dois modos): o cliente precisa para roque
    enPassant: s.enPassant,   // SEMPRE (nos dois modos): o cliente precisa para en passant
    x2: game.mode === 'x2' ? Engine2.uiInfo(s) : null, // energia/muralhas/mártires etc.
    players: playerCounts(),
    resetCount: game.resetCount,
    clock: {
      w: liveRemaining('w', now),
      b: liveRemaining('b', now),
      activeColor: game.clock.activeColor,
      running: clockRunning(),
      initial: game.clock.initial,
      increment: game.clock.increment,
      unlimited: game.clock.unlimited,
      paused: !!(game.cinematic && game.cinematic.active),
    },
    cinematic: game.cinematic,
    over: res.over,
    result: res.result,     // 'w' | 'b' | 'draw' | null
    reason: res.reason,     // 'checkmate'|'timeout'|'resignation'|'agreement'|...
    drawOffer: game.drawOffer,
    chatLen: game.chat.length,
  };
}

function sseSend(res, data) { try { res.write('data: ' + JSON.stringify(data) + '\n\n'); } catch (e) {} }
function broadcast(data) { game.clients.forEach(function (c) { sseSend(c.res, data); }); }
function broadcastState() { broadcast(snapshot()); }

// Reenvia a cada conexão a sua cor REAL segundo o servidor.
// É a fonte da verdade: o cliente sempre adota o que chega aqui.
function sendColors() {
  game.clients.forEach(function (c) {
    c.color = colorOf(c.id);
    sseSend(c.res, { type: 'color', color: c.color });
  });
}

function sysChat(text) {
  var entry = { kind: 'sys', color: null, name: null, text: text, ts: Date.now() };
  game.chat.push(entry);
  broadcast({ type: 'chat', entry: entry });
}

// ---------- relógio: verificador de tempo esgotado ----------
setInterval(function () {
  var now = Date.now();
  var ck = game.clock;
  if (!ck.started) return;
  if (!clockRunning()) {
    // pausado (ex.: adversário desconectou) — evita acumular tempo
    ck.lastTick = now;
    return;
  }
  var rem = liveRemaining(ck.activeColor, now);
  if (rem <= 0) {
    // bandeira caiu
    ck[ck.activeColor] = 0;
    var flagged = ck.activeColor;
    var winner = flagged === 'w' ? 'b' : 'w';
    if (insufficientToMate(winner)) {
      game.over = { result: 'draw', reason: 'timeout-insufficient' };
      activateCinematic(endingCinematic('timeout-insufficient'), now);
      sysChat('Tempo esgotado — empate (material insuficiente para dar mate).');
    } else {
      game.over = { result: winner, reason: 'timeout' };
      activateCinematic(endingCinematic('timeout'), now);
      sysChat((flagged === 'w' ? 'Brancas' : 'Pretas') + ' perderam por tempo.');
    }
    broadcastState();
  }
}, 250);

// ---------- HTTP estático ----------
var MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml', '.png': 'image/png' };

function serveStatic(req, res) {
  var urlPath = req.url.split('?')[0];
  if (urlPath === '/') urlPath = '/index.html';
  var filePath = path.join(PUBLIC_DIR, path.normalize(urlPath));
  if (filePath.indexOf(PUBLIC_DIR) !== 0) { res.writeHead(403); res.end('Proibido'); return; }
  fs.readFile(filePath, function (err, data) {
    if (err) { res.writeHead(404); res.end('Não encontrado'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      // sempre revalidar: navegador nunca fica preso a um app.js antigo
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}
function readBody(req, cb) {
  var body = '';
  req.on('data', function (c) { body += c; if (body.length > 1e6) req.destroy(); });
  req.on('end', function () { try { cb(body ? JSON.parse(body) : {}); } catch (e) { cb(null); } });
}
function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

// ---------- SSE ----------
function handleEvents(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
    'Connection': 'keep-alive', 'Access-Control-Allow-Origin': '*',
  });
  res.write('retry: 2000\n\n');
  var params = new URLSearchParams(req.url.split('?')[1] || '');
  var clientId = params.get('clientId') || newId();
  cancelPendingFree(clientId); // reconectou a tempo: mantém a cor
  var client = { id: clientId, res: res, color: colorOf(clientId) };
  game.clients.push(client);

  sseSend(res, { type: 'welcome', clientId: clientId, color: client.color });
  sseSend(res, snapshot());
  // envia histórico de chat ao entrar
  sseSend(res, { type: 'chatHistory', entries: game.chat.slice(-100) });

  ensureColors();
  maybeStartClock(Date.now());
  sendColors(); // garante que todos (inclusive este) sabem sua cor real
  broadcast({ type: 'players', players: playerCounts() });
  broadcastState(); // relógio pode ter começado a rodar

  var ka = setInterval(function () { try { res.write(': ping\n\n'); } catch (e) {} }, 20000);
  req.on('close', function () {
    clearInterval(ka);
    var idx = game.clients.indexOf(client);
    if (idx >= 0) game.clients.splice(idx, 1);
    var still = game.clients.some(function (c) { return c.id === clientId; });
    var isPlayer = game.players.w === clientId || game.players.b === clientId;
    if (!still && isPlayer) {
      // NÃO libera a cor na hora: um reload fecha a conexão antiga DEPOIS
      // da nova página entrar. Espera uma carência; se o jogador voltar
      // nesse meio-tempo, cancelamos e ele mantém a cor.
      cancelPendingFree(clientId);
      pendingFree[clientId] = setTimeout(function () {
        delete pendingFree[clientId];
        var back = game.clients.some(function (c) { return c.id === clientId; });
        if (back) return;
        if (game.players.w === clientId) game.players.w = null;
        if (game.players.b === clientId) game.players.b = null;
        sendColors();
        broadcast({ type: 'players', players: playerCounts() });
        broadcastState();
      }, FREE_GRACE_MS);
    }
    broadcast({ type: 'players', players: playerCounts() });
    broadcastState();
  });
}

// ---------- entrar ----------
function handleJoin(req, res) {
  readBody(req, function (data) {
    if (!data) return sendJSON(res, 400, { error: 'json inválido' });
    var clientId = data.clientId || newId();
    cancelPendingFree(clientId); // voltou antes da carência: mantém a cor
    var name = (data.name || '').toString().slice(0, 20) || null;
    var assigned = colorOf(clientId);
    if (assigned === 'spectator') {
      if (!game.players.w) { game.players.w = clientId; assigned = 'w'; }
      else if (!game.players.b) { game.players.b = clientId; assigned = 'b'; }
    }
    if (assigned === 'w') game.names.w = name;
    if (assigned === 'b') game.names.b = name;
    game.clients.forEach(function (c) { if (c.id === clientId) c.color = assigned; });

    ensureColors();
    maybeStartClock(Date.now());
    sendColors(); // sincroniza a cor de todas as conexões existentes
    broadcast({ type: 'players', players: playerCounts() });
    broadcastState(); // relógio pode ter começado a rodar
    // reavalia a cor (pode ter sido sorteada em ensureColors)
    assigned = colorOf(clientId);
    sendJSON(res, 200, { clientId: clientId, color: assigned, snapshot: snapshot() });
  });
}

// ---------- lance ----------
function handleMove(req, res) {
  readBody(req, function (data) {
    if (!data) return sendJSON(res, 400, { error: 'json inválido' });
    var color = colorOf(data.clientId);
    if (!gameOngoing()) return sendJSON(res, 409, { error: 'a partida terminou', snapshot: snapshot() });
    if (game.cinematic && game.cinematic.active) return sendJSON(res, 409, { error: 'aguarde a cena terminar', snapshot: snapshot() });
    if (color !== game.state.turn) return sendJSON(res, 403, { error: 'não é a sua vez', snapshot: snapshot() });

    var now = Date.now();
    // Clássico: makeMove retorna null em lance ilegal.
    // Xadrez 2: makeMove retorna {error:'ilegal'|'mate-lock'|...} em falha.
    var before = game.state;
    var ns = engineFor().makeMove(before, data.from, data.to, data.promotion);
    if (!ns || ns.error) {
      var msg = (ns && ns.error) ? ns.error : 'lance ilegal';
      return sendJSON(res, 400, { error: msg, snapshot: snapshot() });
    }

    // atualiza relógio (desconta tempo do jogador que moveu e aplica incremento)
    var ck = game.clock;
    if (ck.started && !ck.unlimited && ck.lastTick != null) {
      ck[color] = Math.max(0, ck[color] - (now - ck.lastTick));
      ck[color] += ck.increment;
    }
    game.state = ns;
    ck.activeColor = ns.turn;
    ck.lastTick = now;
    beginCinematic(before, ns, ns.history[ns.history.length - 1], now);
    game.drawOffer = null; // um lance recusa qualquer oferta de empate pendente

    // mensagens do sistema no fim de jogo por mate/afogamento
    if (ns.status === 'checkmate') sysChat('Xeque-mate! ' + (ns.winner === 'w' ? 'Brancas' : 'Pretas') + ' vencem.');
    else if (ns.status === 'stalemate') sysChat('Afogamento — empate.');
    else if (ns.status === 'draw') sysChat('Empate.');

    broadcastState();
    sendJSON(res, 200, { ok: true, snapshot: snapshot() });
  });
}

// ---------- poder (só no Xadrez 2) ----------
function handlePower(req, res) {
  readBody(req, function (data) {
    if (!data) return sendJSON(res, 400, { error: 'json inválido' });
    if (game.mode !== 'x2') return sendJSON(res, 409, { error: 'poderes só existem no Xadrez 2', snapshot: snapshot() });
    var color = colorOf(data.clientId);
    if (!gameOngoing()) return sendJSON(res, 409, { error: 'a partida terminou', snapshot: snapshot() });
    if (game.cinematic && game.cinematic.active) return sendJSON(res, 409, { error: 'aguarde a cena terminar', snapshot: snapshot() });
    if (color !== game.state.turn) return sendJSON(res, 403, { error: 'não é a sua vez', snapshot: snapshot() });

    var now = Date.now();
    var before = game.state;
    var prevTurn = game.state.turn;
    var ns;
    try {
      ns = Engine2.usePower(game.state, data.power, data.args || {});
    } catch (e) {
      ns = { error: 'poder inválido' };
    }
    if (!ns || ns.error) {
      return sendJSON(res, 400, { error: (ns && ns.error) || 'poder inválido', snapshot: snapshot() });
    }
    game.state = ns;

    // Relógio: só mexe se o turno VIROU (poderes que substituem o lance).
    // Ações extra (martírio/muralha) deixam mustMove=true e o relógio
    // continua correndo para o MESMO jogador — e a oferta de empate
    // pendente NÃO é limpa (só um lance completo limpa).
    if (ns.turn !== prevTurn) {
      var ck = game.clock;
      if (ck.started && !ck.unlimited && ck.lastTick != null) {
        ck[color] = Math.max(0, ck[color] - (now - ck.lastTick));
        ck[color] += ck.increment;
      }
      ck.activeColor = ns.turn;
      ck.lastTick = now;
      game.drawOffer = null; // lance completo recusa qualquer oferta de empate
      beginCinematic(before, ns, ns.history[ns.history.length - 1], now);
    }

    // Revelação do poder no chat (com a casa quando fizer sentido).
    var info = Engine2.POWERS && Engine2.POWERS[data.power];
    var label = info ? info.label : ('' + data.power);
    var at = powerSquare(data.power, data.args, color);
    sysChat('⚡ ' + (color === 'w' ? 'Brancas' : 'Pretas') + ' usaram ' + label + (at ? ' (' + at + ')' : ''));

    // mensagens do sistema no fim de jogo (mate por poder é vetado pela trava,
    // mas afogamento/empate podem acontecer)
    if (ns.status === 'checkmate') sysChat('Xeque-mate! ' + (ns.winner === 'w' ? 'Brancas' : 'Pretas') + ' vencem.');
    else if (ns.status === 'stalemate') sysChat('Afogamento — empate.');
    else if (ns.status === 'draw') sysChat('Empate.');

    broadcastState();
    sendJSON(res, 200, { ok: true, snapshot: snapshot() });
  });
}

// ---------- ações: desistir / empate / revanche ----------
function handleAction(req, res) {
  readBody(req, function (data) {
    if (!data) return sendJSON(res, 400, { error: 'json inválido' });
    var color = colorOf(data.clientId);
    var action = data.action;

    if (action === 'resign') {
      if (color !== 'w' && color !== 'b') return sendJSON(res, 403, { error: 'só jogadores desistem' });
      if (!gameOngoing()) return sendJSON(res, 409, { error: 'partida já terminou' });
      var winner = color === 'w' ? 'b' : 'w';
      game.over = { result: winner, reason: 'resignation' };
      activateCinematic(endingCinematic('resignation'), Date.now());
      sysChat((color === 'w' ? 'Brancas' : 'Pretas') + ' desistiram. ' + (winner === 'w' ? 'Brancas' : 'Pretas') + ' vencem.');
      broadcastState();
      return sendJSON(res, 200, { ok: true });
    }

    if (action === 'cinematic-resume') {
      if (color !== 'w' && color !== 'b') return sendJSON(res, 403, { error: 'só jogadores podem encerrar a cena' });
      if (!game.cinematic || !game.cinematic.active) return sendJSON(res, 200, { ok: true, resumed: false });
      resumeCinematic(data.cinematicId);
      return sendJSON(res, 200, { ok: true, resumed: true });
    }

    if (action === 'offer-draw') {
      if (color !== 'w' && color !== 'b') return sendJSON(res, 403, { error: 'só jogadores' });
      if (!gameOngoing()) return sendJSON(res, 409, { error: 'partida já terminou' });
      game.drawOffer = color;
      sysChat((color === 'w' ? 'Brancas' : 'Pretas') + ' ofereceram empate.');
      broadcastState();
      return sendJSON(res, 200, { ok: true });
    }

    if (action === 'accept-draw') {
      if (!game.drawOffer || game.drawOffer === color) return sendJSON(res, 409, { error: 'sem oferta para aceitar' });
      game.over = { result: 'draw', reason: 'agreement' };
      activateCinematic(endingCinematic('agreement'), Date.now());
      game.drawOffer = null;
      sysChat('Empate por acordo.');
      broadcastState();
      return sendJSON(res, 200, { ok: true });
    }

    if (action === 'decline-draw') {
      if (game.drawOffer && game.drawOffer !== color) {
        game.drawOffer = null;
        sysChat('Oferta de empate recusada.');
        broadcastState();
      }
      return sendJSON(res, 200, { ok: true });
    }

    if (action === 'rematch') {
      resetGame(game.tc);
      sysChat('Nova partida!');
      broadcastState();
      broadcast({ type: 'players', players: playerCounts() });
      return sendJSON(res, 200, { ok: true });
    }

    return sendJSON(res, 400, { error: 'ação desconhecida' });
  });
}

// ---------- chat ----------
function handleChat(req, res) {
  readBody(req, function (data) {
    if (!data || !data.text) return sendJSON(res, 400, { error: 'vazio' });
    var color = colorOf(data.clientId);
    var text = ('' + data.text).slice(0, 300);
    var name = color === 'w' ? (game.names.w || 'Brancas')
             : color === 'b' ? (game.names.b || 'Pretas')
             : 'Espectador';
    var entry = { kind: 'msg', color: color, name: name, text: text, ts: Date.now() };
    game.chat.push(entry);
    if (game.chat.length > 500) game.chat.shift();
    broadcast({ type: 'chat', entry: entry });
    sendJSON(res, 200, { ok: true });
  });
}

// ---------- tempo (escolher controle) ----------
function handleSetTime(req, res) {
  readBody(req, function (data) {
    if (!data) return sendJSON(res, 400, { error: 'json inválido' });
    var initial = Math.max(0, Math.min(3 * 3600000, parseInt(data.initial, 10) || 0));
    var increment = Math.max(0, Math.min(60000, parseInt(data.increment, 10) || 0));
    game.tc = { initial: initial, increment: increment };
    resetGame(game.tc);
    var label = initial <= 0 ? 'Sem limite de tempo' : (initial / 60000) + '+' + (increment / 1000);
    sysChat('Controle de tempo: ' + label + '. Nova partida.');
    broadcastState();
    broadcast({ type: 'players', players: playerCounts() });
    sendJSON(res, 200, { ok: true });
  });
}

function resetGame(tc) {
  // cria o estado pelo motor do modo atual (o modo é preservado em reset/revanche/settime)
  game.state = engineFor().initialState();
  game.resetCount++;
  game.over = null;
  game.drawOffer = null;
  if (cinematicTimer) clearTimeout(cinematicTimer);
  cinematicTimer = null;
  game.cinematic = null;
  game.clock = freshClock(tc);
  ensureColors();
  maybeStartClock(Date.now());
  sendColors(); // reafirma as cores após qualquer reinício
}

// ---------- modo de jogo (clássico / Xadrez 2) ----------
function handleSetMode(req, res) {
  readBody(req, function (data) {
    if (!data) return sendJSON(res, 400, { error: 'json inválido' });
    var mode = data.mode;
    if (mode !== 'classic' && mode !== 'x2') return sendJSON(res, 400, { error: 'modo inválido' });
    game.mode = mode;
    resetGame(game.tc); // reinicia a partida mantendo o controle de tempo configurado
    sysChat(mode === 'x2' ? 'Modo: ⚡ Xadrez 2' : 'Modo: Clássico');
    broadcastState();
    broadcast({ type: 'players', players: playerCounts() });
    sendJSON(res, 200, { ok: true, snapshot: snapshot() });
  });
}

function handleReset(req, res) {
  readBody(req, function () {
    resetGame(game.tc);
    sysChat('Partida reiniciada.');
    broadcastState();
    broadcast({ type: 'players', players: playerCounts() });
    sendJSON(res, 200, { ok: true });
  });
}

// ---------- roteador ----------
var server = http.createServer(function (req, res) {
  var p = req.url.split('?')[0];
  if (req.method === 'GET' && p === '/events') return handleEvents(req, res);
  if (req.method === 'POST' && p === '/join') return handleJoin(req, res);
  if (req.method === 'POST' && p === '/move') return handleMove(req, res);
  if (req.method === 'POST' && p === '/power') return handlePower(req, res);
  if (req.method === 'POST' && p === '/setmode') return handleSetMode(req, res);
  if (req.method === 'POST' && p === '/action') return handleAction(req, res);
  if (req.method === 'POST' && p === '/chat') return handleChat(req, res);
  if (req.method === 'POST' && p === '/settime') return handleSetTime(req, res);
  if (req.method === 'POST' && p === '/reset') return handleReset(req, res);
  if (req.method === 'GET') return serveStatic(req, res);
  res.writeHead(405); res.end('Método não permitido');
});

// Se a porta estiver ocupada (outra instância esquecida rodando), tenta as
// próximas automaticamente, para você nunca jogar num servidor zumbi sem saber.
var basePort = parseInt(PORT, 10);
var tries = 0;

server.on('error', function (err) {
  if (err.code === 'EADDRINUSE' && tries < 10) {
    console.log('  ⚠  Porta ' + (basePort + tries) + ' ocupada (outro servidor rodando?). Tentando ' + (basePort + tries + 1) + '…');
    tries++;
    setTimeout(function () { server.listen(basePort + tries, '0.0.0.0'); }, 150);
  } else {
    console.error('\n  ✖ Não consegui abrir uma porta. Feche outros servidores e tente de novo.\n');
    process.exit(1);
  }
});

server.on('listening', function () {
  var port = server.address().port;
  var ip = lanIP();
  console.log('\n  ♟  Xadrez LAN rodando!\n');
  console.log('  Neste computador:   http://localhost:' + port);
  console.log('  Para o seu amigo:   http://' + ip + ':' + port + '   <-- envie este link\n');
  console.log('  (ambos precisam estar na mesma rede Wi-Fi/LAN)\n');
});

server.listen(basePort, '0.0.0.0');
