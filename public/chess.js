/*
 * Motor de xadrez completo - funciona no navegador e no Node.js.
 * Representação do tabuleiro: board[r][c]
 *   r = 0 -> fileira 1 (peças brancas no início), r = 7 -> fileira 8 (pretas)
 *   c = 0 -> coluna 'a', c = 7 -> coluna 'h'
 *   peça = { type: 'p'|'n'|'b'|'r'|'q'|'k', color: 'w'|'b' } ou null
 */
(function (global) {
  'use strict';

  var START = [
    ['wr', 'wn', 'wb', 'wq', 'wk', 'wb', 'wn', 'wr'],
    ['wp', 'wp', 'wp', 'wp', 'wp', 'wp', 'wp', 'wp'],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    ['bp', 'bp', 'bp', 'bp', 'bp', 'bp', 'bp', 'bp'],
    ['br', 'bn', 'bb', 'bq', 'bk', 'bb', 'bn', 'br'],
  ];

  function piece(code) {
    if (!code) return null;
    return { color: code[0], type: code[1] };
  }

  function initialState() {
    var board = [];
    for (var r = 0; r < 8; r++) {
      var row = [];
      for (var c = 0; c < 8; c++) row.push(piece(START[r][c]));
      board.push(row);
    }
    return {
      board: board,
      turn: 'w',
      castling: { wK: true, wQ: true, bK: true, bQ: true },
      enPassant: null, // {r, c} casa alvo da captura en passant
      halfmove: 0, // para a regra dos 50 lances
      fullmove: 1,
      status: 'playing', // playing | check | checkmate | stalemate | draw
      winner: null, // 'w' | 'b' | null
      history: [], // lances em notação simples
      lastMove: null, // {from:[r,c], to:[r,c]}
    };
  }

  function clone(state) {
    var board = [];
    for (var r = 0; r < 8; r++) {
      var row = [];
      for (var c = 0; c < 8; c++) {
        var p = state.board[r][c];
        row.push(p ? { color: p.color, type: p.type, id: p.id } : null);
      }
      board.push(row);
    }
    return {
      board: board,
      turn: state.turn,
      castling: {
        wK: state.castling.wK, wQ: state.castling.wQ,
        bK: state.castling.bK, bQ: state.castling.bQ,
      },
      enPassant: state.enPassant ? { r: state.enPassant.r, c: state.enPassant.c } : null,
      halfmove: state.halfmove,
      fullmove: state.fullmove,
      status: state.status,
      winner: state.winner,
      history: state.history.slice(),
      lastMove: state.lastMove,
    };
  }

  function inside(r, c) {
    return r >= 0 && r < 8 && c >= 0 && c < 8;
  }

  function enemy(color) {
    return color === 'w' ? 'b' : 'w';
  }

  var KNIGHT_D = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  var KING_D = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  var BISHOP_D = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  var ROOK_D = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  // A casa (r,c) está atacada por alguma peça da cor `by`?
  function isAttacked(board, r, c, by) {
    // Peões
    var dir = by === 'w' ? 1 : -1; // peão branco ataca "para cima" (r maior)
    var pr = r - dir;
    for (var dc = -1; dc <= 1; dc += 2) {
      var pc = c + dc;
      if (inside(pr, pc)) {
        var pp = board[pr][pc];
        if (pp && pp.color === by && pp.type === 'p') return true;
      }
    }
    // Cavalos
    for (var i = 0; i < KNIGHT_D.length; i++) {
      var nr = r + KNIGHT_D[i][0], nc = c + KNIGHT_D[i][1];
      if (inside(nr, nc)) {
        var np = board[nr][nc];
        if (np && np.color === by && np.type === 'n') return true;
      }
    }
    // Rei
    for (var k = 0; k < KING_D.length; k++) {
      var kr = r + KING_D[k][0], kc = c + KING_D[k][1];
      if (inside(kr, kc)) {
        var kp = board[kr][kc];
        if (kp && kp.color === by && kp.type === 'k') return true;
      }
    }
    // Bispos / Dama (diagonais)
    for (var b = 0; b < BISHOP_D.length; b++) {
      var dr = BISHOP_D[b][0], dcc = BISHOP_D[b][1];
      var rr = r + dr, cc = c + dcc;
      while (inside(rr, cc)) {
        var bp = board[rr][cc];
        if (bp) {
          if (bp.color === by && (bp.type === 'b' || bp.type === 'q')) return true;
          break;
        }
        rr += dr; cc += dcc;
      }
    }
    // Torres / Dama (linhas e colunas)
    for (var t = 0; t < ROOK_D.length; t++) {
      var tdr = ROOK_D[t][0], tdc = ROOK_D[t][1];
      var tr = r + tdr, tc = c + tdc;
      while (inside(tr, tc)) {
        var tp = board[tr][tc];
        if (tp) {
          if (tp.color === by && (tp.type === 'r' || tp.type === 'q')) return true;
          break;
        }
        tr += tdr; tc += tdc;
      }
    }
    return false;
  }

  function findKing(board, color) {
    for (var r = 0; r < 8; r++)
      for (var c = 0; c < 8; c++) {
        var p = board[r][c];
        if (p && p.color === color && p.type === 'k') return [r, c];
      }
    return null;
  }

  function inCheck(board, color) {
    var k = findKing(board, color);
    if (!k) return false;
    return isAttacked(board, k[0], k[1], enemy(color));
  }

  // Lances pseudo-legais de uma peça (sem considerar xeque ao próprio rei)
  function pseudoMoves(state, r, c) {
    var board = state.board;
    var p = board[r][c];
    var moves = [];
    if (!p) return moves;
    var color = p.color;

    function add(tr, tc, extra) {
      var m = { from: [r, c], to: [tr, tc] };
      if (extra) for (var key in extra) m[key] = extra[key];
      moves.push(m);
    }

    if (p.type === 'p') {
      var dir = color === 'w' ? 1 : -1;
      var startRow = color === 'w' ? 1 : 6;
      var promoRow = color === 'w' ? 7 : 0;
      var one = r + dir;
      // avanço simples
      if (inside(one, c) && !board[one][c]) {
        if (one === promoRow) {
          ['q', 'r', 'b', 'n'].forEach(function (pr) { add(one, c, { promotion: pr }); });
        } else {
          add(one, c);
          // avanço duplo
          var two = r + 2 * dir;
          if (r === startRow && !board[two][c]) add(two, c, { double: true });
        }
      }
      // capturas
      for (var dc = -1; dc <= 1; dc += 2) {
        var tc = c + dc;
        if (!inside(one, tc)) continue;
        var target = board[one][tc];
        if (target && target.color === enemy(color)) {
          if (one === promoRow) {
            ['q', 'r', 'b', 'n'].forEach(function (pr) { add(one, tc, { promotion: pr }); });
          } else {
            add(one, tc);
          }
        }
        // en passant
        if (state.enPassant && state.enPassant.r === one && state.enPassant.c === tc) {
          add(one, tc, { enPassant: true });
        }
      }
    } else if (p.type === 'n') {
      for (var i = 0; i < KNIGHT_D.length; i++) {
        var nr = r + KNIGHT_D[i][0], nc = c + KNIGHT_D[i][1];
        if (!inside(nr, nc)) continue;
        var np = board[nr][nc];
        if (!np || np.color !== color) add(nr, nc);
      }
    } else if (p.type === 'k') {
      for (var k = 0; k < KING_D.length; k++) {
        var kr = r + KING_D[k][0], kc = c + KING_D[k][1];
        if (!inside(kr, kc)) continue;
        var kp = board[kr][kc];
        if (!kp || kp.color !== color) add(kr, kc);
      }
      // Roque
      addCastling(state, r, c, color, add);
    } else {
      var dirs = p.type === 'b' ? BISHOP_D : p.type === 'r' ? ROOK_D : BISHOP_D.concat(ROOK_D);
      for (var d = 0; d < dirs.length; d++) {
        var rr = r + dirs[d][0], cc = c + dirs[d][1];
        while (inside(rr, cc)) {
          var sp = board[rr][cc];
          if (!sp) { add(rr, cc); }
          else { if (sp.color !== color) add(rr, cc); break; }
          rr += dirs[d][0]; cc += dirs[d][1];
        }
      }
    }
    return moves;
  }

  function addCastling(state, r, c, color, add) {
    var board = state.board;
    var rights = state.castling;
    if (!rights) return; // estado parcial (cliente x2) não tem direitos de roque
    var backRow = color === 'w' ? 0 : 7;
    if (r !== backRow || c !== 4) return; // rei precisa estar na casa inicial
    if (inCheck(board, color)) return; // não pode rocar em xeque
    var opp = enemy(color);
    // Lado do rei (curto)
    var kRight = color === 'w' ? rights.wK : rights.bK;
    if (kRight && !board[backRow][5] && !board[backRow][6] &&
        board[backRow][7] && board[backRow][7].type === 'r' && board[backRow][7].color === color) {
      if (!isAttacked(board, backRow, 5, opp) && !isAttacked(board, backRow, 6, opp)) {
        add(backRow, 6, { castle: 'K' });
      }
    }
    // Lado da dama (longo)
    var qRight = color === 'w' ? rights.wQ : rights.bQ;
    if (qRight && !board[backRow][3] && !board[backRow][2] && !board[backRow][1] &&
        board[backRow][0] && board[backRow][0].type === 'r' && board[backRow][0].color === color) {
      if (!isAttacked(board, backRow, 3, opp) && !isAttacked(board, backRow, 2, opp)) {
        add(backRow, 2, { castle: 'Q' });
      }
    }
  }

  // Aplica um lance pseudo-legal a uma cópia do tabuleiro (sem validar xeque)
  function applyToBoard(board, move, state) {
    var p = board[move.from[0]][move.from[1]];
    var color = p.color;
    board[move.to[0]][move.to[1]] = p;
    board[move.from[0]][move.from[1]] = null;

    if (move.enPassant) {
      // remove o peão capturado (está na mesma coluna de destino, fileira de origem)
      board[move.from[0]][move.to[1]] = null;
    }
    if (move.promotion) {
      board[move.to[0]][move.to[1]] = { color: color, type: move.promotion, id: p.id };
    }
    if (move.castle) {
      var backRow = move.from[0];
      if (move.castle === 'K') {
        board[backRow][5] = board[backRow][7];
        board[backRow][7] = null;
      } else {
        board[backRow][3] = board[backRow][0];
        board[backRow][0] = null;
      }
    }
  }

  // Um lance é legal se, após aplicá-lo, o próprio rei não ficar em xeque.
  function isLegal(state, move) {
    var board = cloneBoard(state.board);
    var color = board[move.from[0]][move.from[1]].color;
    applyToBoard(board, move, state);
    return !inCheck(board, color);
  }

  function cloneBoard(board) {
    var nb = [];
    for (var r = 0; r < 8; r++) {
      var row = [];
      for (var c = 0; c < 8; c++) {
        var p = board[r][c];
        row.push(p ? { color: p.color, type: p.type, id: p.id } : null);
      }
      nb.push(row);
    }
    return nb;
  }

  function legalMovesFrom(state, r, c) {
    var p = state.board[r][c];
    if (!p || p.color !== state.turn) return [];
    return pseudoMoves(state, r, c).filter(function (m) { return isLegal(state, m); });
  }

  function allLegalMoves(state, color) {
    var out = [];
    for (var r = 0; r < 8; r++)
      for (var c = 0; c < 8; c++) {
        var p = state.board[r][c];
        if (p && p.color === color) {
          var ms = pseudoMoves(state, r, c);
          for (var i = 0; i < ms.length; i++) if (isLegal(state, ms[i])) out.push(ms[i]);
        }
      }
    return out;
  }

  var FILES = 'abcdefgh';
  function sq(r, c) { return FILES[c] + (r + 1); }

  // Gera uma notação de lance legível (não é SAN estrito, mas clara)
  function describe(state, move) {
    var p = state.board[move.from[0]][move.from[1]];
    if (move.castle === 'K') return 'O-O';
    if (move.castle === 'Q') return 'O-O-O';
    var names = { p: '', n: 'N', b: 'B', r: 'R', q: 'Q', k: 'K' };
    var capture = state.board[move.to[0]][move.to[1]] || move.enPassant;
    var s = names[p.type];
    if (p.type === 'p' && capture) s += FILES[move.from[1]];
    if (capture) s += 'x';
    s += sq(move.to[0], move.to[1]);
    if (move.promotion) s += '=' + move.promotion.toUpperCase();
    return s;
  }

  function insufficientMaterial(board) {
    var pieces = [];
    for (var r = 0; r < 8; r++)
      for (var c = 0; c < 8; c++) {
        var p = board[r][c];
        if (p && p.type !== 'k') pieces.push(p);
      }
    if (pieces.length === 0) return true; // só reis
    if (pieces.length === 1 && (pieces[0].type === 'b' || pieces[0].type === 'n')) return true; // rei + bispo/cavalo
    // rei e bispo vs rei e bispo em casas da mesma cor -> empate; simplificamos para só 2 bispos
    if (pieces.length === 2 && pieces[0].type === 'b' && pieces[1].type === 'b') return true;
    return false;
  }

  // Executa o lance e retorna um NOVO estado com status atualizado.
  // `move` precisa ser pseudo-legal e legal. Retorna null se inválido.
  function makeMove(state, from, to, promotion) {
    var r = from[0], c = from[1];
    var candidates = legalMovesFrom(state, r, c).filter(function (m) {
      return m.to[0] === to[0] && m.to[1] === to[1];
    });
    if (candidates.length === 0) return null;
    var move = candidates[0];
    if (move.promotion) {
      var want = promotion || 'q';
      var withPromo = candidates.filter(function (m) { return m.promotion === want; });
      move = withPromo.length ? withPromo[0] : candidates[0];
    }

    var ns = clone(state);
    var moving = ns.board[r][c];
    var notation = describe(state, move);
    var captured = !!(ns.board[to[0]][to[1]] || move.enPassant);

    applyToBoard(ns.board, move, ns);

    // Direitos de roque
    if (moving.type === 'k') {
      if (moving.color === 'w') { ns.castling.wK = false; ns.castling.wQ = false; }
      else { ns.castling.bK = false; ns.castling.bQ = false; }
    }
    function touchRook(rr, cc) {
      if (rr === 0 && cc === 0) ns.castling.wQ = false;
      if (rr === 0 && cc === 7) ns.castling.wK = false;
      if (rr === 7 && cc === 0) ns.castling.bQ = false;
      if (rr === 7 && cc === 7) ns.castling.bK = false;
    }
    touchRook(from[0], from[1]);
    touchRook(to[0], to[1]); // caso uma torre seja capturada na casa inicial

    // Alvo de en passant
    ns.enPassant = move.double ? { r: (from[0] + to[0]) / 2, c: c } : null;

    // Contadores
    if (moving.type === 'p' || captured) ns.halfmove = 0; else ns.halfmove++;
    if (state.turn === 'b') ns.fullmove++;

    ns.turn = enemy(state.turn);
    ns.lastMove = { from: from.slice(), to: to.slice() };

    // Status
    var oppMoves = allLegalMoves(ns, ns.turn);
    var check = inCheck(ns.board, ns.turn);
    if (oppMoves.length === 0) {
      if (check) { ns.status = 'checkmate'; ns.winner = state.turn; }
      else { ns.status = 'stalemate'; ns.winner = null; }
    } else if (ns.halfmove >= 100) {
      ns.status = 'draw'; ns.winner = null;
    } else if (insufficientMaterial(ns.board)) {
      ns.status = 'draw'; ns.winner = null;
    } else if (check) {
      ns.status = 'check';
    } else {
      ns.status = 'playing';
    }

    if (ns.status === 'checkmate') notation += '#';
    else if (check) notation += '+';
    ns.history.push(notation);

    return ns;
  }

  // Lances pseudo-legais (ignora de quem é a vez e xeque) — usado para pre-move
  function pseudoMovesFrom(state, r, c) {
    return pseudoMoves(state, r, c);
  }

  // Conta o material para mostrar vantagem (peão=1, cavalo/bispo=3, torre=5, dama=9)
  function materialCount(board) {
    var val = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
    var total = { w: 0, b: 0 };
    for (var r = 0; r < 8; r++)
      for (var c = 0; c < 8; c++) {
        var p = board[r][c];
        if (p) total[p.color] += val[p.type];
      }
    return total;
  }

  var ChessEngine = {
    initialState: initialState,
    clone: clone,
    legalMovesFrom: legalMovesFrom,
    allLegalMoves: allLegalMoves,
    pseudoMovesFrom: pseudoMovesFrom,
    makeMove: makeMove,
    inCheck: inCheck,
    findKing: findKing,
    materialCount: materialCount,
    sq: sq,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = ChessEngine;
  else global.ChessEngine = ChessEngine;
})(typeof window !== 'undefined' ? window : globalThis);
