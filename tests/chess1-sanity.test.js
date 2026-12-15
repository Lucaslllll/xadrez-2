/*
 * Sanidade do motor clássico (public/chess.js) após o patch de ids.
 * Node puro, sem dependências: node tests/chess1-sanity.test.js
 * Sai com código 1 se qualquer caso falhar.
 */
'use strict';

var CE = require('../public/chess.js');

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

function mv(st, from, to, promo) {
  var r = CE.makeMove(st, SQ(from), SQ(to), promo);
  if (!r) throw new Error('lance ' + from + '->' + to + ' rejeitado');
  return r;
}

test('posição inicial tem 20 lances para as brancas', function () {
  eq(CE.allLegalMoves(CE.initialState(), 'w').length, 20, '20 lances');
});

test('mate do pastor', function () {
  var st = CE.initialState();
  st = mv(st, 'e2', 'e4'); st = mv(st, 'e7', 'e5');
  st = mv(st, 'f1', 'c4'); st = mv(st, 'b8', 'c6');
  st = mv(st, 'd1', 'h5'); st = mv(st, 'g8', 'f6');
  st = mv(st, 'h5', 'f7'); // Qxf7#
  eq(st.status, 'checkmate', 'xeque-mate');
  eq(st.winner, 'w', 'brancas vencem');
  assert(st.history[st.history.length - 1].slice(-1) === '#', 'notação termina com #');
});

test('roque curto: torre vai para f1', function () {
  var st = CE.initialState();
  st = mv(st, 'e2', 'e4'); st = mv(st, 'e7', 'e5');
  st = mv(st, 'g1', 'f3'); st = mv(st, 'b8', 'c6');
  st = mv(st, 'f1', 'c4'); st = mv(st, 'f8', 'c5');
  st = mv(st, 'e1', 'g1'); // O-O
  var g1 = st.board[0][6], f1 = st.board[0][5];
  assert(g1 && g1.type === 'k' && g1.color === 'w', 'rei em g1');
  assert(f1 && f1.type === 'r' && f1.color === 'w', 'torre em f1');
  eq(st.board[0][7], null, 'h1 vazia');
  eq(st.board[0][4], null, 'e1 vazia');
  eq(st.castling.wK, false, 'direito curto consumido');
  eq(st.castling.wQ, false, 'direito longo consumido');
  eq(st.history[st.history.length - 1], 'O-O', 'notação O-O');
});

test('en passant remove o peão correto', function () {
  var st = CE.initialState();
  st = mv(st, 'e2', 'e4'); st = mv(st, 'a7', 'a6');
  st = mv(st, 'e4', 'e5'); st = mv(st, 'd7', 'd5'); // cria alvo ep em d6
  assert(st.enPassant && st.enPassant.r === 5 && st.enPassant.c === 3, 'alvo ep em d6');
  st = mv(st, 'e5', 'd6'); // exd6 e.p.
  eq(st.board[4][3], null, 'peão preto de d5 removido');
  var d6 = st.board[5][3];
  assert(d6 && d6.type === 'p' && d6.color === 'w', 'peão branco em d6');
  eq(st.board[4][4], null, 'e5 vazia');
});

test('promoção oferece 4 opções e aplica a escolhida', function () {
  var st = CE.initialState();
  // posição customizada: rei e1, rei h8, peão branco a7
  for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) st.board[r][c] = null;
  st.board[0][4] = { color: 'w', type: 'k' };
  st.board[7][7] = { color: 'b', type: 'k' };
  st.board[6][0] = { color: 'w', type: 'p' };
  st.castling = { wK: false, wQ: false, bK: false, bQ: false };
  st.turn = 'w';
  var moves = CE.legalMovesFrom(st, 6, 0);
  eq(moves.length, 4, '4 lances de promoção');
  var promos = {};
  moves.forEach(function (m) { promos[m.promotion] = true; });
  assert(promos.q && promos.r && promos.b && promos.n, 'opções q/r/b/n');
  var s1 = mv(st, 'a7', 'a8', 'n');
  eq(s1.board[7][0].type, 'n', 'promoveu a cavalo');
  var s2 = mv(st, 'a7', 'a8'); // padrão = dama
  eq(s2.board[7][0].type, 'q', 'padrão é dama');
});

console.log('\n' + passed + ' passaram, ' + failed + ' falharam');
if (failed > 0) process.exit(1);
