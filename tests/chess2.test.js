/*
 * Testes do motor Xadrez 2 (public/chess2.js).
 * Node puro, sem dependências: node tests/chess2.test.js
 * Sai com código 1 se qualquer caso falhar.
 */
'use strict';

var CE = require('../public/chess.js');
var X2 = require('../public/chess2.js');

var passed = 0;
var failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok     - ' + name);
  } catch (e) {
    failed++;
    console.log('FALHOU - ' + name + ' :: ' + e.message);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'asserção falhou');
}

function eq(got, want, msg) {
  if (got !== want) throw new Error((msg || 'eq') + ' (esperado=' + JSON.stringify(want) + ', obtido=' + JSON.stringify(got) + ')');
}

// 'e4' -> [3, 4]
function SQ(name) {
  return [name.charCodeAt(1) - 49, 'abcdefgh'.indexOf(name[0])];
}

function hasSq(list, name) {
  var rc = SQ(name);
  for (var i = 0; i < list.length; i++) {
    if (list[i][0] === rc[0] && list[i][1] === rc[1]) return true;
  }
  return false;
}

function hasMoveTo(moves, name) {
  var rc = SQ(name);
  for (var i = 0; i < moves.length; i++) {
    if (moves[i].to[0] === rc[0] && moves[i].to[1] === rc[1]) return true;
  }
  return false;
}

function pieceAt(state, name) {
  var rc = SQ(name);
  return state.board[rc[0]][rc[1]];
}

// Monta um estado x2 customizado.
// cfg.pieces: [['e1','wk','w5'], ['a7','bp']] (id opcional)
function S(cfg) {
  var st = X2.initialState();
  var r, c;
  for (r = 0; r < 8; r++) for (c = 0; c < 8; c++) st.board[r][c] = null;
  var auto = 0;
  (cfg.pieces || []).forEach(function (spec) {
    var rc = SQ(spec[0]);
    auto++;
    st.board[rc[0]][rc[1]] = {
      color: spec[1][0],
      type: spec[1][1],
      id: spec[2] || (spec[1][0] + 'x' + auto),
    };
  });
  st.turn = cfg.turn || 'w';
  st.castling = cfg.castling || { wK: false, wQ: false, bK: false, bQ: false };
  st.enPassant = cfg.enPassant || null;
  st.halfmove = cfg.halfmove || 0;
  st.fullmove = cfg.fullmove || 1;
  st.energy = cfg.energy || { w: 5, b: 5 };
  st.used = cfg.used || {};
  st.martyrs = cfg.martyrs || {};
  st.walls = cfg.walls || [];
  st.history = [];
  st.powerUsedThisTurn = false;
  st.mustMove = false;
  st.status = CE.inCheck(st.board, st.turn) ? 'check' : 'playing';
  return st;
}

// Extrai a visão parcial usada pelo navegador (snapshot)
function partialOf(st) {
  return {
    board: st.board,
    turn: st.turn,
    status: st.status,
    energy: st.energy,
    used: st.used,
    martyrs: st.martyrs,
    walls: st.walls,
    powerUsedThisTurn: st.powerUsedThisTurn,
    mustMove: st.mustMove,
  };
}

function mv(st, from, to, promo) {
  var r = X2.makeMove(st, SQ(from), SQ(to), promo);
  if (!r || r.error) throw new Error('lance ' + from + '->' + to + ' falhou: ' + (r && r.error));
  return r;
}

// ================================================================
// ENERGIA
// ================================================================

test('energia inicial: w=1, b=0', function () {
  var st = X2.initialState();
  eq(st.energy.w, 1, 'energia w');
  eq(st.energy.b, 0, 'energia b');
});

test('+1 de energia no início do próprio turno', function () {
  var st = X2.initialState();
  var s1 = mv(st, 'g1', 'f3'); // Nf3: sem captura, sem xeque, sem centro
  eq(s1.energy.b, 1, 'pretas ganham +1 ao começar o turno');
  eq(s1.energy.w, 1, 'brancas não ganham nada ao terminar lance quieto');
  var s2 = mv(s1, 'a7', 'a6');
  eq(s2.energy.w, 2, 'brancas +1 no início do novo turno');
});

test('bônus central: +1 por peça própria no centro no início do turno', function () {
  var st = X2.initialState();
  var s1 = mv(st, 'e2', 'e4'); // peão branco no centro
  eq(s1.energy.b, 1, 'pretas sem peça central');
  var s2 = mv(s1, 'd7', 'd5'); // peão preto no centro
  eq(s2.energy.w, 3, 'brancas: 1 + 1(turno) + 1(central e4)');
  var s3 = mv(s2, 'g1', 'f3');
  eq(s3.energy.b, 3, 'pretas: 1 + 1(turno) + 1(central d5)');
});

test('bônus central tem teto de +2 mesmo com 3+ peças no centro', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['d4', 'wp'], ['e4', 'wp'], ['d5', 'wp'], ['h2', 'wp']],
    turn: 'b',
    energy: { w: 0, b: 0 },
  });
  var s1 = mv(st, 'h8', 'g8');
  eq(s1.energy.w, 3, 'brancas: 0 + 1(turno) + 2(central, não 3)');
});

test('teto acumulado de energia é 5', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['d4', 'wp'], ['e4', 'wp'], ['h2', 'wp']],
    turn: 'b',
    energy: { w: 4, b: 0 },
  });
  var s1 = mv(st, 'h8', 'g8');
  eq(s1.energy.w, 5, 'brancas: min(5, 4+1+2)');
});

test('+1 de energia por captura', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['e8', 'bk'], ['d3', 'wq'], ['d6', 'bp'], ['h7', 'bp']],
    energy: { w: 0, b: 0 },
  });
  var s1 = mv(st, 'd3', 'd6'); // Qxd6, sem xeque (rei em e8)
  assert(s1.status === 'playing' || s1.status === 'check', 'jogo segue');
  eq(CE.inCheck(s1.board, 'b'), false, 'não é xeque');
  eq(s1.energy.w, 1, 'captura dá +1');
});

test('+1 de energia por dar xeque', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['e8', 'bk'], ['d3', 'wq'], ['h7', 'bp']],
    energy: { w: 0, b: 0 },
  });
  var s1 = mv(st, 'd3', 'e3'); // Qe3+: coluna e aberta
  eq(s1.status, 'check', 'é xeque');
  eq(s1.energy.w, 1, 'xeque dá +1');
  assert(s1.history[s1.history.length - 1].slice(-1) === '+', 'notação com +');
});

test('captura que dá xeque = +2', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['d8', 'bk'], ['d3', 'wq'], ['d6', 'bp'], ['h7', 'bp']],
    energy: { w: 0, b: 0 },
  });
  var s1 = mv(st, 'd3', 'd6'); // Qxd6+ pela coluna d
  eq(s1.status, 'check', 'é xeque');
  eq(s1.energy.w, 2, 'captura + xeque = +2');
});

// ================================================================
// INVESTIDA
// ================================================================

test('investida: anda 2 casas de qualquer posição e gera en passant', function () {
  var st = S({
    pieces: [['h1', 'wk'], ['h8', 'bk'], ['e4', 'wp', 'w13'], ['d6', 'bp', 'b4']],
    energy: { w: 1, b: 0 },
    halfmove: 7,
  });
  var s1 = X2.usePower(st, 'investida', { from: SQ('e4') });
  assert(!s1.error, 'investida ok: ' + s1.error);
  assert(pieceAt(s1, 'e6'), 'peão em e6');
  eq(pieceAt(s1, 'e6').id, 'w13', 'id preservado');
  eq(s1.enPassant.r, 4, 'alvo ep r=4 (e5)');
  eq(s1.enPassant.c, 4, 'alvo ep c=4 (e5)');
  eq(s1.energy.w, 0, 'custo 1 descontado');
  eq(s1.halfmove, 0, 'conta como lance de peão (regra dos 50)');
  eq(s1.turn, 'b', 'turno virou');
  assert(s1.history[s1.history.length - 1].indexOf('⚡→e6') === 0, 'notação ⚡→e6');
  // adversário explora o en passant
  var moves = X2.legalMovesFrom(s1, 5, 3); // peão preto d6
  assert(hasMoveTo(moves, 'e5'), 'captura ep disponível em e5');
  var s2 = mv(s1, 'd6', 'e5');
  eq(pieceAt(s2, 'e6'), null, 'peão branco de e6 removido pelo ep');
  assert(pieceAt(s2, 'e5') && pieceAt(s2, 'e5').color === 'b', 'peão preto em e5');
});

test('investida: exige as DUAS casas livres e não captura', function () {
  var st = S({
    pieces: [['h1', 'wk'], ['h8', 'bk'], ['e4', 'wp'], ['e6', 'bp']],
    energy: { w: 5, b: 5 },
  });
  eq(X2.powerTargets(st, 'investida', { from: SQ('e4') }).length, 0, 'peça inimiga em e6 bloqueia (não captura)');
  var r = X2.usePower(st, 'investida', { from: SQ('e4') });
  assert(r.error, 'usePower rejeitado');
  var st2 = S({
    pieces: [['h1', 'wk'], ['h8', 'bk'], ['e4', 'wp'], ['e5', 'wn']],
    energy: { w: 5, b: 5 },
  });
  eq(X2.powerTargets(st2, 'investida', { from: SQ('e4') }).length, 0, 'peça em e5 bloqueia');
});

test('investida: bloqueada por muralha em qualquer das duas casas', function () {
  var st = S({
    pieces: [['h1', 'wk'], ['h8', 'bk'], ['e4', 'wp']],
    walls: [{ r: 4, c: 4, owner: 'b' }], // muralha em e5
  });
  eq(X2.powerTargets(st, 'investida', { from: SQ('e4') }).length, 0, 'muralha em e5 bloqueia');
  var st2 = S({
    pieces: [['h1', 'wk'], ['h8', 'bk'], ['e4', 'wp']],
    walls: [{ r: 5, c: 4, owner: 'b' }], // muralha em e6
  });
  eq(X2.powerTargets(st2, 'investida', { from: SQ('e4') }).length, 0, 'muralha em e6 bloqueia');
});

// ================================================================
// MARTÍRIO
// ================================================================

test('martírio: ação extra com mustMove; turno só vira após o lance', function () {
  var st = S({
    pieces: [['h1', 'wk'], ['h8', 'bk'], ['e4', 'wp', 'w13'], ['a2', 'wp']],
    energy: { w: 2, b: 0 },
  });
  var s1 = X2.usePower(st, 'martirio', { from: SQ('e4') });
  assert(!s1.error, 'martírio ok');
  eq(s1.turn, 'w', 'turno NÃO virou');
  eq(s1.mustMove, true, 'mustMove ativo');
  eq(s1.powerUsedThisTurn, true, 'poder marcado no turno');
  eq(s1.energy.w, 0, 'custo 2 descontado na hora');
  eq(s1.martyrs['w13'], true, 'peão armado');
  eq(s1.history.length, 0, 'sem entrada no history ainda');
  // 2º poder no mesmo turno é rejeitado
  var chk = X2.canUsePower(s1, 'investida', SQ('a2'));
  eq(chk.ok, false, '2º poder rejeitado');
  var r2 = X2.usePower(s1, 'investida', { from: SQ('a2') });
  assert(r2.error, 'usePower do 2º poder falha');
  // o lance devido completa o turno com 1 entrada única no history
  var s2 = mv(s1, 'a2', 'a3');
  eq(s2.turn, 'b', 'turno virou após o lance devido');
  eq(s2.mustMove, false, 'mustMove resetado');
  eq(s2.powerUsedThisTurn, false, 'flag de poder resetada');
  eq(s2.history.length, 1, 'exatamente 1 entrada por turno');
  assert(s2.history[0].indexOf('⚡💀e4 ') === 0, 'prefixo do martírio na notação: ' + s2.history[0]);
});

test('martírio: captura normal remove também o capturador (casa vazia)', function () {
  var st = S({
    pieces: [['h1', 'wk'], ['a8', 'bk'], ['e4', 'wp', 'w13'], ['d6', 'bn'], ['a2', 'wp']],
    turn: 'b',
    martyrs: { w13: true },
    energy: { w: 0, b: 0 },
  });
  var s1 = mv(st, 'd6', 'e4'); // Nxe4 captura o mártir
  eq(pieceAt(s1, 'e4'), null, 'casa e4 fica VAZIA (cavalo morre junto)');
  eq(s1.martyrs['w13'], undefined, 'flag do mártir limpa');
  eq(s1.energy.b, 1, 'captura ainda rende +1 ao capturador');
});

test('martírio: vale para en passant (peão capturador morre)', function () {
  var st = S({
    pieces: [['h1', 'wk'], ['h8', 'bk'], ['d7', 'bp', 'b4'], ['e5', 'wp', 'w13'], ['a7', 'bp']],
    turn: 'b',
    energy: { w: 5, b: 5 },
  });
  var s1 = X2.usePower(st, 'martirio', { from: SQ('d7') });
  assert(!s1.error, 'arma o peão d7');
  var s2 = mv(s1, 'd7', 'd5'); // lance devido: avanço duplo do próprio mártir
  eq(s2.enPassant.r, 5, 'alvo ep em d6');
  assert(s2.history[0].indexOf('⚡💀d7 ') === 0, 'prefixo no lance devido');
  var s3 = mv(s2, 'e5', 'd6'); // exd6 en passant no mártir
  eq(pieceAt(s3, 'd5'), null, 'mártir capturado removido');
  eq(pieceAt(s3, 'd6'), null, 'peão capturador morre (casa vazia)');
  eq(pieceAt(s3, 'e5'), null, 'origem vazia');
  eq(s3.martyrs['b4'], undefined, 'flag limpa');
});

test('martírio: Dama captura o mártir sem morrer', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['e4', 'wp', 'w13'], ['e7', 'bq'], ['a7', 'bp'], ['a2', 'wp']],
    turn: 'b',
    martyrs: { w13: true },
  });
  var s1 = mv(st, 'e7', 'e4'); // Qxe4
  assert(pieceAt(s1, 'e4') && pieceAt(s1, 'e4').type === 'q', 'dama sobrevive em e4');
  eq(s1.martyrs['w13'], undefined, 'flag limpa');
});

test('martírio: Rei captura o mártir sem morrer', function () {
  var st = S({
    pieces: [['h1', 'wk'], ['d5', 'bk'], ['d4', 'wp', 'w13'], ['a7', 'bp'], ['a2', 'wp']],
    turn: 'b',
    martyrs: { w13: true },
  });
  var s1 = mv(st, 'd5', 'd4'); // Kxd4
  assert(pieceAt(s1, 'd4') && pieceAt(s1, 'd4').type === 'k', 'rei sobrevive em d4');
});

test('martírio: capturador que promoveria morre sem promover', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['a8', 'bk'], ['f7', 'wp', 'w9'], ['g8', 'bp', 'b2'], ['a7', 'bp']],
    martyrs: { b2: true },
  });
  var s1 = mv(st, 'f7', 'g8', 'q'); // fxg8=Q no mártir
  eq(pieceAt(s1, 'g8'), null, 'casa g8 vazia: morreu sem promover');
  eq(s1.martyrs['b2'], undefined, 'flag limpa');
});

// ================================================================
// SALTO DUPLO
// ================================================================

test('saltoDuplo: duas capturas rendem +2 de energia', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['a8', 'bk'], ['f3', 'wn'], ['e5', 'bp'], ['f7', 'bp'], ['h7', 'bp']],
    energy: { w: 2, b: 0 },
  });
  var s1 = X2.usePower(st, 'saltoDuplo', { from: SQ('f3'), mid: SQ('e5'), to: SQ('f7') });
  assert(!s1.error, 'salto duplo ok: ' + s1.error);
  eq(pieceAt(s1, 'e5'), null, '1ª captura feita');
  assert(pieceAt(s1, 'f7') && pieceAt(s1, 'f7').type === 'n', 'cavalo em f7');
  eq(s1.energy.w, 2, '2 - 2(custo) + 2(capturas) = 2');
  eq(s1.halfmove, 0, 'captura zera halfmove');
  assert(s1.history[0].indexOf('⚡N:xe5·xf7') === 0, 'notação: ' + s1.history[0]);
});

test('saltoDuplo: não pousa em muralha nem peça própria (mas sobrevoa)', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['a8', 'bk'], ['f3', 'wn'], ['d4', 'wp'], ['h2', 'wp']],
    walls: [{ r: 4, c: 6, owner: 'b' }], // muralha em g5
  });
  var firsts = X2.powerTargets(st, 'saltoDuplo', { from: SQ('f3') });
  assert(!hasSq(firsts, 'g5'), 'não pousa na muralha g5');
  assert(!hasSq(firsts, 'd4'), 'não pousa em peça própria d4');
  assert(hasSq(firsts, 'e5'), 'e5 segue disponível');
});

test('saltoDuplo: legalidade verificada apenas na posição final (cavalo cravado)', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['h8', 'bk'], ['e4', 'wn'], ['e8', 'br']],
    energy: { w: 2, b: 0 },
  });
  eq(X2.legalMovesFrom(st, 3, 4).length, 0, 'cavalo cravado não tem lance normal');
  var firsts = X2.powerTargets(st, 'saltoDuplo', { from: SQ('e4') });
  assert(hasSq(firsts, 'f6'), 'f6 viável como 1ª etapa (final legal existe)');
  var seconds = X2.powerTargets(st, 'saltoDuplo', { from: SQ('e4'), mid: SQ('f6') });
  assert(hasSq(seconds, 'e8'), 'f6->e8 captura a torre e protege o rei');
  var s1 = X2.usePower(st, 'saltoDuplo', { from: SQ('e4'), mid: SQ('f6'), to: SQ('e8') });
  assert(!s1.error, 'salto duplo do cravado ok');
  assert(pieceAt(s1, 'e8') && pieceAt(s1, 'e8').type === 'n', 'cavalo capturou a torre');
  eq(s1.energy.w, 1, '2 - 2 + 1(captura) = 1');
});

test('saltoDuplo: interrompido se o 1º salto captura mártir armado', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['f3', 'wn'], ['e5', 'bp', 'b1'], ['h7', 'bp'], ['h2', 'wp']],
    martyrs: { b1: true },
    energy: { w: 2, b: 0 },
  });
  eq(X2.powerTargets(st, 'saltoDuplo', { from: SQ('f3'), mid: SQ('e5') }).length, 0, 'sem 2ª etapa contra mártir');
  var s1 = X2.usePower(st, 'saltoDuplo', { from: SQ('f3'), mid: SQ('e5'), to: null });
  assert(!s1.error, 'lance termina no 1º salto: ' + s1.error);
  eq(pieceAt(s1, 'e5'), null, 'mártir removido');
  eq(pieceAt(s1, 'f3'), null, 'cavalo morreu');
  eq(s1.turn, 'b', 'turno completou normalmente');
  eq(s1.energy.w, 1, '2 - 2 + 1(captura) = 1');
  assert(s1.history[0].indexOf('⚡N:xe5') === 0, 'notação interrompida: ' + s1.history[0]);
});

// ================================================================
// MUDANÇA DE COR
// ================================================================

test('mudancaCor: só ortogonal, só casa vazia, não captura', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['a8', 'bk'], ['c4', 'wb'], ['c5', 'wp'], ['b4', 'bp'], ['h2', 'wp']],
    walls: [{ r: 3, c: 3, owner: 'b' }], // muralha em d4
    energy: { w: 3, b: 0 },
  });
  var ts = X2.powerTargets(st, 'mudancaCor', { from: SQ('c4') });
  eq(ts.length, 1, 'apenas c3 disponível');
  assert(hasSq(ts, 'c3'), 'c3 é o alvo');
  assert(X2.usePower(st, 'mudancaCor', { from: SQ('c4'), to: SQ('b4') }).error, 'não captura em b4');
  assert(X2.usePower(st, 'mudancaCor', { from: SQ('c4'), to: SQ('d5') }).error, 'diagonal é ilegal');
  assert(X2.usePower(st, 'mudancaCor', { from: SQ('c4'), to: SQ('d4') }).error, 'muralha bloqueia d4');
  var s1 = X2.usePower(st, 'mudancaCor', { from: SQ('c4'), to: SQ('c3') });
  assert(!s1.error, 'mudança de cor ok');
  assert(pieceAt(s1, 'c3') && pieceAt(s1, 'c3').type === 'b', 'bispo em c3');
  eq(s1.energy.w, 0, 'custo 3');
  assert(s1.history[0].indexOf('⚡B→c3') === 0, 'notação: ' + s1.history[0]);
});

// ================================================================
// MURALHA
// ================================================================

test('muralha: ação extra com mustMove, em casa vazia 8-adjacente', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['e4', 'wr'], ['h2', 'wp']],
    energy: { w: 2, b: 0 },
  });
  assert(X2.usePower(st, 'muralha', { from: SQ('e4'), at: SQ('g6') }).error, 'não adjacente é ilegal');
  var s1 = X2.usePower(st, 'muralha', { from: SQ('e4'), at: SQ('e5') });
  assert(!s1.error, 'muralha ok');
  eq(s1.mustMove, true, 'mustMove ativo');
  eq(s1.turn, 'w', 'turno não virou');
  eq(s1.walls.length, 1, 'muralha criada');
  eq(s1.energy.w, 0, 'custo 2');
  // ocupada: não pode criar sobre peça
  assert(X2.usePower(st, 'muralha', { from: SQ('e4'), at: SQ('a1') }).error, 'casa com peça é ilegal');
});

test('muralha: bloqueia deslizantes (atravessar e pousar)', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['e8', 'bk'], ['a1', 'wr'], ['h2', 'wp']],
    walls: [{ r: 3, c: 0, owner: 'b' }], // muralha em a4
  });
  var moves = X2.legalMovesFrom(st, 0, 0);
  assert(hasMoveTo(moves, 'a2'), 'a2 livre');
  assert(hasMoveTo(moves, 'a3'), 'a3 livre');
  assert(!hasMoveTo(moves, 'a4'), 'não pousa na muralha');
  assert(!hasMoveTo(moves, 'a5'), 'não atravessa a muralha');
  assert(!hasMoveTo(moves, 'a8'), 'não atravessa a muralha (longe)');
});

test('muralha: bloqueia avanço duplo do peão que passe por ela', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['e2', 'wp'], ['h2', 'wp']],
    walls: [{ r: 3, c: 4, owner: 'b' }], // muralha em e4
  });
  var moves = X2.legalMovesFrom(st, 1, 4);
  assert(hasMoveTo(moves, 'e3'), 'avanço simples ok');
  assert(!hasMoveTo(moves, 'e4'), 'avanço duplo bloqueado no destino');
  var st2 = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['e2', 'wp'], ['h2', 'wp']],
    walls: [{ r: 2, c: 4, owner: 'b' }], // muralha em e3
  });
  eq(X2.legalMovesFrom(st2, 1, 4).length, 0, 'muralha em e3 bloqueia simples e duplo');
});

test('muralha: bloqueia roque (caminho do rei ou da torre)', function () {
  // Roque curto bloqueado por muralha em f1 (posta pela própria torre de e2)
  var st = S({
    pieces: [['e1', 'wk'], ['h1', 'wr'], ['e2', 'wr'], ['h8', 'bk'], ['a2', 'wp']],
    castling: { wK: true, wQ: false, bK: false, bQ: false },
    energy: { w: 2, b: 0 },
  });
  assert(hasMoveTo(X2.legalMovesFrom(st, 0, 4), 'g1'), 'sem muralha o roque existe');
  var s1 = X2.usePower(st, 'muralha', { from: SQ('e2'), at: SQ('f1') });
  assert(!s1.error, 'muralha em f1');
  assert(!hasMoveTo(X2.legalMovesFrom(s1, 0, 4), 'g1'), 'roque curto bloqueado pela muralha');
  // Roque longo bloqueado por muralha em b1 (caminho da torre)
  var st2 = S({
    pieces: [['e1', 'wk'], ['a1', 'wr'], ['h8', 'bk'], ['a2', 'wp']],
    castling: { wK: false, wQ: true, bK: false, bQ: false },
    energy: { w: 2, b: 0 },
  });
  assert(hasMoveTo(X2.legalMovesFrom(st2, 0, 4), 'c1'), 'sem muralha o roque longo existe');
  var s2 = X2.usePower(st2, 'muralha', { from: SQ('a1'), at: SQ('b1') });
  assert(!s2.error, 'muralha em b1');
  assert(!hasMoveTo(X2.legalMovesFrom(s2, 0, 4), 'c1'), 'roque longo bloqueado (caminho da torre)');
});

test('muralha: NÃO bloqueia linha de ataque/xeque', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['e8', 'br'], ['h8', 'bk'], ['a4', 'wr'], ['a2', 'wp']],
    walls: [{ r: 3, c: 4, owner: 'b' }], // muralha em e4, entre torre e rei
  });
  eq(st.status, 'check', 'xeque atravessa a muralha');
  var all = X2.allLegalMoves(st, 'w');
  for (var i = 0; i < all.length; i++) {
    assert(!(all[i].to[0] === 3 && all[i].to[1] === 4), 'ninguém pousa na muralha para bloquear');
  }
  assert(X2.makeMove(st, SQ('a4'), SQ('e4')).error === 'ilegal', 'Re4 é ilegal (muralha no destino)');
  var s1 = mv(st, 'e1', 'f2'); // rei sai da coluna
  eq(s1.turn, 'b', 'rei escapou normalmente');
});

test('muralha: cavalo sobrevoa mas não pousa', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['h8', 'bk'], ['b1', 'wn'], ['h2', 'wp']],
    walls: [{ r: 2, c: 0, owner: 'b' }, { r: 1, c: 1, owner: 'b' }], // a3 e b2
  });
  var moves = X2.legalMovesFrom(st, 0, 1);
  assert(!hasMoveTo(moves, 'a3'), 'não pousa em a3');
  assert(hasMoveTo(moves, 'c3'), 'sobrevoa e vai a c3');
});

test('muralha: expira no início do turno do dono, e não antes', function () {
  var st = X2.initialState();
  var s1 = mv(st, 'g1', 'f3'); // libera g1
  var s2 = mv(s1, 'g8', 'f6');
  eq(s2.energy.w, 2, 'brancas com 2 de energia');
  var s3 = X2.usePower(s2, 'muralha', { from: SQ('h1'), at: SQ('g1') });
  assert(!s3.error, 'muralha branca em g1');
  var s4 = mv(s3, 'e2', 'e3'); // lance devido das brancas
  eq(s4.turn, 'b', 'vez das pretas');
  eq(X2.uiInfo(s4).walls.length, 1, 'muralha persiste durante TODO o turno adversário');
  assert(s4.history[s4.history.length - 1].indexOf('⚡🧱g1 ') === 0, 'prefixo da muralha: ' + s4.history[s4.history.length - 1]);
  var s5 = mv(s4, 'e7', 'e6'); // pretas jogam
  eq(X2.uiInfo(s5).walls.length, 0, 'muralha expira no início do turno do dono');
});

// ================================================================
// DOMÍNIO
// ================================================================

test('dominio: dama move em L e pode capturar', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['d1', 'wq'], ['e3', 'bp'], ['c3', 'wp'], ['h7', 'bp']],
    walls: [{ r: 1, c: 5, owner: 'b' }], // muralha em f2
    energy: { w: 4, b: 0 },
  });
  var ts = X2.powerTargets(st, 'dominio', { from: SQ('d1') });
  assert(hasSq(ts, 'e3'), 'captura em e3 disponível');
  assert(!hasSq(ts, 'c3'), 'não pousa em peça própria');
  assert(!hasSq(ts, 'f2'), 'não pousa em muralha');
  var s1 = X2.usePower(st, 'dominio', { from: SQ('d1'), to: SQ('e3') });
  assert(!s1.error, 'domínio ok');
  assert(pieceAt(s1, 'e3') && pieceAt(s1, 'e3').type === 'q', 'dama em e3');
  eq(s1.energy.w, 1, '4 - 4 + 1(captura) = 1');
  eq(s1.halfmove, 0, 'captura zera halfmove');
  assert(s1.history[0].indexOf('⚡Q(d)xe3') === 0, 'notação: ' + s1.history[0]);
});

// ================================================================
// FUGA REAL
// ================================================================

test('fugaReal: troca com peça aliada e perde os dois roques', function () {
  var st = S({
    pieces: [['e1', 'wk', 'w5'], ['a1', 'wr', 'w1'], ['h1', 'wr', 'w8'], ['g8', 'bk'], ['a2', 'wp']],
    castling: { wK: true, wQ: true, bK: false, bQ: false },
    energy: { w: 3, b: 0 },
    halfmove: 3,
  });
  var s1 = X2.usePower(st, 'fugaReal', { from: SQ('e1'), target: SQ('a1') });
  assert(!s1.error, 'fuga real ok');
  assert(pieceAt(s1, 'a1') && pieceAt(s1, 'a1').type === 'k', 'rei em a1');
  assert(pieceAt(s1, 'e1') && pieceAt(s1, 'e1').type === 'r', 'torre em e1');
  eq(pieceAt(s1, 'e1').id, 'w1', 'id da torre preservado');
  eq(s1.castling.wK, false, 'perde roque curto');
  eq(s1.castling.wQ, false, 'perde roque longo (torre trocada)');
  eq(s1.energy.w, 0, 'custo 3');
  assert(s1.history[0].indexOf('⚡K↔a1') === 0, 'notação: ' + s1.history[0]);
});

test('fugaReal: proibido trocar com peão se o rei está na fileira de promoção', function () {
  var st = S({
    pieces: [['a8', 'wk'], ['b2', 'wp'], ['h1', 'bk'], ['h7', 'bp']],
    energy: { w: 3, b: 0 },
  });
  var ts = X2.powerTargets(st, 'fugaReal', { from: SQ('a8') });
  assert(!hasSq(ts, 'b2'), 'peão não pode nascer na 8ª');
  assert(X2.usePower(st, 'fugaReal', { from: SQ('a8'), target: SQ('b2') }).error, 'usePower rejeita');
});

test('fugaReal: troca com peão permitida fora da fileira de promoção', function () {
  var st = S({
    pieces: [['e3', 'wk'], ['e2', 'wp'], ['h8', 'bk'], ['h7', 'bp']],
    energy: { w: 3, b: 0 },
  });
  var s1 = X2.usePower(st, 'fugaReal', { from: SQ('e3'), target: SQ('e2') });
  assert(!s1.error, 'troca com peão ok');
  assert(pieceAt(s1, 'e2').type === 'k' && pieceAt(s1, 'e3').type === 'p', 'troca efetuada');
});

test('fugaReal: usável em xeque, desde que resolva o xeque', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['b1', 'wn'], ['e8', 'br'], ['h8', 'bk'], ['a2', 'wp']],
    energy: { w: 3, b: 0 },
  });
  eq(st.status, 'check', 'rei branco em xeque');
  eq(X2.canUsePower(st, 'fugaReal', SQ('e1')).ok, true, 'poder permitido em xeque');
  var ts = X2.powerTargets(st, 'fugaReal', { from: SQ('e1') });
  assert(hasSq(ts, 'b1'), 'troca com cavalo b1 resolve o xeque');
  var s1 = X2.usePower(st, 'fugaReal', { from: SQ('e1'), target: SQ('b1') });
  assert(!s1.error, 'fuga real em xeque ok');
  assert(pieceAt(s1, 'b1').type === 'k', 'rei em b1');
});

test('fugaReal: troca que deixa o rei em xeque é rejeitada', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['e4', 'wr'], ['e8', 'br'], ['h8', 'bk'], ['a2', 'wp']],
    energy: { w: 3, b: 0 },
  });
  // torre e4 bloqueia o xeque; trocar com ela deixaria o rei em e4 atacado
  var ts = X2.powerTargets(st, 'fugaReal', { from: SQ('e1') });
  assert(!hasSq(ts, 'e4'), 'e4 excluído dos alvos');
  assert(X2.usePower(st, 'fugaReal', { from: SQ('e1'), target: SQ('e4') }).error, 'usePower rejeita');
});

// ================================================================
// TRAVA DE MATE
// ================================================================

test('trava de mate: poder que daria mate é rejeitado com mate-lock', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['g7', 'bp'], ['h7', 'bp'], ['e6', 'wq']],
    energy: { w: 5, b: 0 },
  });
  var r = X2.usePower(st, 'dominio', { from: SQ('e6'), to: SQ('f8') }); // Qf8 seria mate
  eq(r.error, 'mate-lock', 'dominio mate rejeitado');
  // mate SEM poder no turno é permitido (mesma posição, lance normal)
  var s1 = mv(st, 'e6', 'e8'); // Qe8# pela 8ª fileira
  eq(s1.status, 'checkmate', 'mate normal permitido');
  eq(s1.winner, 'w', 'brancas vencem');
  assert(s1.history[0].slice(-1) === '#', 'notação com #');
});

test('trava de mate: após ação extra, lance de mate é rejeitado se há alternativa', function () {
  var st = S({
    pieces: [['a8', 'bk'], ['b8', 'bb'], ['h5', 'br'], ['a6', 'wk'], ['b6', 'wp', 'w10'], ['h2', 'wp']],
    energy: { w: 5, b: 0 },
  });
  var s1 = X2.usePower(st, 'martirio', { from: SQ('b6') });
  assert(!s1.error, 'arma o peão');
  var r = X2.makeMove(s1, SQ('b6'), SQ('b7')); // b7 seria mate
  eq(r.error, 'mate-lock', 'mate travado pois h3/h4 existem');
  var s2 = mv(s1, 'h2', 'h3'); // alternativa quieta funciona
  eq(s2.turn, 'b', 'lance alternativo completa o turno');
});

test('trava de mate: anti-deadlock libera quando TODOS os lances legais dão mate', function () {
  var st = S({
    pieces: [['a8', 'bk'], ['b8', 'bb'], ['h5', 'br'], ['a6', 'wk'], ['b6', 'wp', 'w10']],
    energy: { w: 5, b: 0 },
  });
  var s1 = X2.usePower(st, 'martirio', { from: SQ('b6') });
  assert(!s1.error, 'arma o peão');
  eq(X2.allLegalMoves(s1, 'w').length, 1, 'único lance legal é b7');
  var s2 = X2.makeMove(s1, SQ('b6'), SQ('b7'));
  assert(!s2.error, 'anti-deadlock permite o lance: ' + s2.error);
  eq(s2.status, 'checkmate', 'mate consumado');
  eq(s2.winner, 'w', 'brancas vencem');
});

// ================================================================
// LIMITES DOS PODERES
// ================================================================

test('máximo 1 poder por turno', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['e2', 'wp'], ['e4', 'wr'], ['h2', 'wp']],
    energy: { w: 5, b: 0 },
  });
  var s1 = X2.usePower(st, 'muralha', { from: SQ('e4'), at: SQ('d4') });
  assert(!s1.error, '1º poder ok');
  var chk = X2.canUsePower(s1, 'investida', SQ('e2'));
  eq(chk.ok, false, '2º poder no turno rejeitado');
  assert(X2.usePower(s1, 'investida', { from: SQ('e2') }).error, 'usePower rejeita');
});

test('cada poder é 1x por peça na partida', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['e2', 'wp', 'w13'], ['a2', 'wp', 'w9'], ['h7', 'bp']],
    energy: { w: 5, b: 5 },
  });
  var s1 = X2.usePower(st, 'investida', { from: SQ('e2') });
  assert(!s1.error, '1ª investida ok');
  var s2 = mv(s1, 'h7', 'h6');
  var chk = X2.canUsePower(s2, 'investida', SQ('e4'));
  eq(chk.ok, false, 'mesma peça não repete o poder');
  eq(chk.reason, 'usado', 'razão: usado');
  eq(X2.canUsePower(s2, 'investida', SQ('a2')).ok, true, 'outro peão ainda pode');
});

test('energia insuficiente é rejeitada', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['e2', 'wp'], ['h2', 'wp']],
    energy: { w: 0, b: 0 },
  });
  var chk = X2.canUsePower(st, 'investida', SQ('e2'));
  eq(chk.ok, false, 'sem energia');
  eq(chk.reason, 'energia', 'razão: energia');
  assert(X2.usePower(st, 'investida', { from: SQ('e2') }).error, 'usePower rejeita');
});

test('canUsePower: vez, tipo de peça e fim de jogo', function () {
  var st = X2.initialState();
  eq(X2.canUsePower(st, 'investida', SQ('e7')).ok, false, 'peça da outra cor');
  eq(X2.canUsePower(st, 'investida', SQ('g1')).ok, false, 'cavalo não usa investida');
  eq(X2.canUsePower(st, 'saltoDuplo', SQ('g1')).ok, false, 'sem energia (1 < 2)');
  var fim = S({ pieces: [['a1', 'wk'], ['h8', 'bk'], ['e2', 'wp'], ['h7', 'bp']] });
  fim.status = 'checkmate';
  eq(X2.canUsePower(fim, 'investida', SQ('e2')).ok, false, 'jogo encerrado');
});

// ================================================================
// IDS DE PEÇA
// ================================================================

test('ids: estáveis na criação e preservados em clone e promoção', function () {
  var st = X2.initialState();
  var seen = {};
  var n = 0;
  for (var r = 0; r < 8; r++)
    for (var c = 0; c < 8; c++) {
      var p = st.board[r][c];
      if (p) { assert(p.id && !seen[p.id], 'id único: ' + p.id); seen[p.id] = true; n++; }
    }
  eq(n, 32, '32 peças com id');
  assert(seen['w1'] && seen['w16'] && seen['b1'] && seen['b16'], 'faixas w1..w16/b1..b16');
  var cl = X2.clone(st);
  eq(cl.board[0][4].id, st.board[0][4].id, 'clone preserva id');
  // promoção mantém o id
  var ps = S({
    pieces: [['e1', 'wk'], ['h8', 'bk'], ['a7', 'wp', 'w9'], ['h7', 'bp']],
  });
  var s1 = mv(ps, 'a7', 'a8', 'n');
  eq(pieceAt(s1, 'a8').type, 'n', 'promoveu a cavalo');
  eq(pieceAt(s1, 'a8').id, 'w9', 'id mantido na promoção');
});

// ================================================================
// REGRAS CLÁSSICAS DENTRO DO X2
// ================================================================

test('clássico no x2: 20 lances iniciais das brancas', function () {
  eq(X2.allLegalMoves(X2.initialState(), 'w').length, 20, '20 lances');
});

test('clássico no x2: roque curto move torre para f1 (ids preservados)', function () {
  var st = X2.initialState();
  st = mv(st, 'e2', 'e4'); st = mv(st, 'e7', 'e5');
  st = mv(st, 'g1', 'f3'); st = mv(st, 'b8', 'c6');
  st = mv(st, 'f1', 'c4'); st = mv(st, 'f8', 'c5');
  st = mv(st, 'e1', 'g1'); // O-O
  eq(pieceAt(st, 'g1').type, 'k', 'rei em g1');
  eq(pieceAt(st, 'f1').type, 'r', 'torre em f1');
  eq(pieceAt(st, 'g1').id, 'w5', 'id do rei preservado');
  eq(pieceAt(st, 'f1').id, 'w8', 'id da torre h1 preservado');
  eq(pieceAt(st, 'h1'), null, 'h1 vazia');
  eq(st.castling.wK, false, 'direitos consumidos');
});

test('clássico no x2: mate do pastor', function () {
  var st = X2.initialState();
  st = mv(st, 'e2', 'e4'); st = mv(st, 'e7', 'e5');
  st = mv(st, 'f1', 'c4'); st = mv(st, 'b8', 'c6');
  st = mv(st, 'd1', 'h5'); st = mv(st, 'g8', 'f6');
  st = mv(st, 'h5', 'f7'); // Qxf7#
  eq(st.status, 'checkmate', 'xeque-mate');
  eq(st.winner, 'w', 'brancas vencem');
  assert(st.history[st.history.length - 1].slice(-1) === '#', 'notação com #');
});

test('clássico no x2: promoção com 4 opções', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['h8', 'bk'], ['a7', 'wp'], ['h7', 'bp']],
  });
  var moves = X2.legalMovesFrom(st, 6, 0);
  eq(moves.length, 4, '4 promoções');
  var s1 = mv(st, 'a7', 'a8', 'r');
  eq(pieceAt(s1, 'a8').type, 'r', 'promoveu a torre');
});

// ================================================================
// ESTADO PARCIAL (navegador) E uiInfo
// ================================================================

test('canUsePower/powerTargets funcionam com estado parcial (sem castling/history/etc.)', function () {
  var st = X2.initialState();
  var part = partialOf(st);
  eq(X2.canUsePower(part, 'investida', SQ('e2')).ok, true, 'canUsePower parcial');
  var ts = X2.powerTargets(part, 'investida', { from: SQ('e2') });
  eq(ts.length, 1, 'alvo único');
  assert(hasSq(ts, 'e4'), 'alvo e4');
  var fr = X2.powerTargets(part, 'fugaReal', { from: SQ('e1') });
  assert(Array.isArray(fr) && fr.length > 0, 'fugaReal parcial não quebra');
  var sd = X2.powerTargets(part, 'saltoDuplo', { from: SQ('b1') });
  assert(Array.isArray(sd), 'saltoDuplo parcial não quebra');
  eq(X2.powerTargets(part, 'martirio', { from: SQ('e2') }).length, 0, 'martirio retorna []');
});

test('uiInfo expõe energia, muralhas, mártires, used e flags', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h8', 'bk'], ['e4', 'wp', 'w13'], ['h2', 'wp']],
    martyrs: { w13: true },
    walls: [{ r: 4, c: 4, owner: 'w' }],
    used: { 'w13:martirio': true },
    energy: { w: 3, b: 2 },
  });
  var info = X2.uiInfo(st);
  eq(info.energy.w, 3, 'energia w');
  eq(info.energy.b, 2, 'energia b');
  eq(info.maxEnergy, 5, 'teto 5');
  eq(info.walls.length, 1, '1 muralha');
  eq(info.martyrs.length, 1, '1 mártir');
  eq(info.martyrs[0][0], 3, 'mártir em e4 (r)');
  eq(info.martyrs[0][1], 4, 'mártir em e4 (c)');
  eq(info.used['w13:martirio'], true, 'used exposto');
  eq(info.powerUsedThisTurn, false, 'flag poder');
  eq(info.mustMove, false, 'flag mustMove');
});

test('POWERS tem o contrato exato', function () {
  var P = X2.POWERS;
  eq(P.investida.cost, 1); eq(P.investida.piece, 'p');
  eq(P.martirio.cost, 2); eq(P.martirio.piece, 'p');
  eq(P.saltoDuplo.cost, 2); eq(P.saltoDuplo.piece, 'n');
  eq(P.mudancaCor.cost, 3); eq(P.mudancaCor.piece, 'b');
  eq(P.muralha.cost, 2); eq(P.muralha.piece, 'r');
  eq(P.dominio.cost, 4); eq(P.dominio.piece, 'q');
  eq(P.fugaReal.cost, 3); eq(P.fugaReal.piece, 'k');
});

test('makeMove: lance ilegal retorna {error:"ilegal"}; pseudoMovesFrom delega', function () {
  var st = X2.initialState();
  eq(X2.makeMove(st, SQ('e2'), SQ('e5')).error, 'ilegal', 'e2-e5 é ilegal');
  eq(X2.makeMove(st, SQ('e7'), SQ('e5')).error, 'ilegal', 'vez errada');
  var ps = X2.pseudoMovesFrom(st, 0, 1);
  eq(ps.length, 2, 'pseudo lances do cavalo b1');
});

// ================================================================
// Regressões da auditoria adversarial
// ================================================================

test('REGRESSÃO: muralha do adversário prestes a expirar não sela mate', function () {
  // Qd1-h1+ : única fuga é Kg8, "bloqueada" por muralha PRETA que expira
  // no início do turno das pretas — logo NÃO é mate, é xeque simples.
  var st = S({
    pieces: [['a1', 'wk'], ['d1', 'wq'], ['f6', 'wp'], ['h8', 'bk'], ['f8', 'br']],
    turn: 'w',
    walls: [{ r: 7, c: 6, owner: 'b' }], // g8, dona = pretas
  });
  var ns = mv(st, 'd1', 'h1');
  eq(ns.status, 'check', 'xeque simples, não mate');
  assert(hasMoveTo(X2.legalMovesFrom(ns, 7, 7), 'g8'), 'Kg8 disponível após expirar a muralha');
});

test('REGRESSÃO: muralha do próprio movedor continua valendo no turno do adversário', function () {
  var st = S({
    pieces: [['a1', 'wk'], ['h1', 'wr', 'wr1'], ['h8', 'bk'], ['b8', 'br']],
    turn: 'w',
  });
  var armed = X2.usePower(st, 'muralha', { from: SQ('h1'), at: SQ('g2') });
  assert(armed && !armed.error, 'muralha g2 aceita');
  var done = mv(armed, 'h1', 'h2'); // lance devido
  eq(done.walls.length, 1, 'muralha branca persiste no turno das pretas');
});

test('REGRESSÃO: capturar mártir não pode deixar o próprio rei em xeque', function () {
  // Nd2xe4 (mártir): cavalo morre e abre a coluna e -> Re8+ contra Ke1. Ilegal.
  var st = S({
    pieces: [['e1', 'wk'], ['d2', 'wn'], ['a8', 'bk'], ['e8', 'br'], ['e4', 'bp', 'bm1']],
    turn: 'w',
    martyrs: { bm1: true },
  });
  assert(!hasMoveTo(X2.legalMovesFrom(st, SQ('d2')[0], SQ('d2')[1]), 'e4'),
    'Nxe4 suicida não é oferecido');
  eq(X2.makeMove(st, SQ('d2'), SQ('e4')).error, 'ilegal', 'Nxe4 suicida rejeitado');
});

test('REGRESSÃO: dama captura mártir sem morrer mesmo em linha de "suicídio"', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['d2', 'wq'], ['a8', 'bk'], ['e8', 'br'], ['e3', 'bp', 'bm2']],
    turn: 'w',
    martyrs: { bm2: true },
  });
  var ns = mv(st, 'd2', 'e3');
  assert(pieceAt(ns, 'e3') && pieceAt(ns, 'e3').type === 'q', 'dama sobrevive em e3');
});

test('REGRESSÃO: muralha que zera a própria mobilidade é vetada (deadlock)', function () {
  // Rb2 cravada por Bc3; Nd2 cobre b1; único lance branco é Ka2.
  var st = S({
    pieces: [['a1', 'wk'], ['b2', 'wr', 'wr2'], ['c3', 'bb'], ['d2', 'bn'], ['h8', 'bk']],
    turn: 'w',
  });
  var ts = X2.powerTargets(st, 'muralha', { from: SQ('b2') });
  assert(!hasSq(ts, 'a2'), 'a2 (única fuga) não é oferecida como alvo de muralha');
  assert(hasSq(ts, 'b3'), 'outros alvos inofensivos continuam disponíveis');
  eq(X2.usePower(st, 'muralha', { from: SQ('b2'), at: SQ('a2') }).error, 'ilegal',
    'colocação que trava o jogo é rejeitada');
  // e o caminho parcial (navegador) não explode sem castling/enPassant
  var tp = X2.powerTargets(partialOf(st), 'muralha', { from: SQ('b2') });
  eq(tp.length, ts.length, 'estado parcial dá os mesmos alvos');
});

test('REGRESSÃO: investida não pode terminar na fileira de promoção', function () {
  var st = S({
    pieces: [['e1', 'wk'], ['a6', 'wp'], ['b5', 'wp'], ['h8', 'bk']],
    turn: 'w',
  });
  eq(X2.powerTargets(st, 'investida', { from: SQ('a6') }).length, 0,
    'a6->a8 vetado (terminaria na 8ª sem promover)');
  assert(hasSq(X2.powerTargets(st, 'investida', { from: SQ('b5') }), 'b7'),
    'b5->b7 continua permitido');
  eq(X2.usePower(st, 'investida', { from: SQ('a6') }).error, 'ilegal', 'usePower também veta');
});

// ================================================================

console.log('\n' + passed + ' passaram, ' + failed + ' falharam');
if (failed > 0) process.exit(1);
