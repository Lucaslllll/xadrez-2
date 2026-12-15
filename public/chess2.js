/*
 * Motor do modo "Xadrez 2" (v0.1) - xadrez clássico + camada de Energia e Poderes.
 * Funciona no navegador (global ChessEngine2) e no Node.js (module.exports).
 * Reutiliza o motor clássico (ChessEngine / ./chess.js) para geração de lances,
 * acrescentando: energia, poderes 1x por peça, muralhas, mártires e trava de mate.
 *
 * Coordenadas: board[r][c], r = 0 -> fileira 1 (brancas), c = 0 -> coluna 'a'.
 * Casas centrais: d4=[3,3], e4=[3,4], d5=[4,3], e5=[4,4].
 */
(function (global) {
  'use strict';

  var Classic = (typeof module !== 'undefined' && module.exports)
    ? require('./chess.js')
    : global.ChessEngine;

  var FILES = 'abcdefgh';
  var MAX_ENERGY = 5;
  var CENTER = [[3, 3], [3, 4], [4, 3], [4, 4]];
  var KNIGHT_D = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  var KING_D = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  var ORTHO_D = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  // Tabela de poderes (custo, tipo de peça exigido e rótulo para a UI)
  var POWERS = {
    investida: { cost: 1, piece: 'p', label: 'Investida' },
    martirio: { cost: 2, piece: 'p', label: 'Martírio' },
    saltoDuplo: { cost: 2, piece: 'n', label: 'Salto Duplo' },
    mudancaCor: { cost: 3, piece: 'b', label: 'Mudança de Cor' },
    muralha: { cost: 2, piece: 'r', label: 'Muralha' },
    dominio: { cost: 4, piece: 'q', label: 'Domínio' },
    fugaReal: { cost: 3, piece: 'k', label: 'Fuga Real' },
  };

  function inside(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }
  function enemy(color) { return color === 'w' ? 'b' : 'w'; }
  function sqName(r, c) { return FILES[c] + (r + 1); }

  function copyMap(m) {
    var out = {};
    if (m) for (var k in m) if (Object.prototype.hasOwnProperty.call(m, k)) out[k] = m[k];
    return out;
  }

  // Cópia do tabuleiro preservando os ids das peças
  function copyBoard(board) {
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

  // ------------------------------------------------------------------
  // Estado
  // ------------------------------------------------------------------

  function initialState() {
    var st = Classic.initialState();
    // Ids estáveis: 'w1'..'w16' / 'b1'..'b16' na ordem de varredura do tabuleiro
    var count = { w: 0, b: 0 };
    for (var r = 0; r < 8; r++)
      for (var c = 0; c < 8; c++) {
        var p = st.board[r][c];
        if (p) { count[p.color]++; p.id = p.color + count[p.color]; }
      }
    st.mode = 'x2';
    // As brancas já recebem o +1 do início do primeiro turno
    st.energy = { w: 1, b: 0 };
    st.used = {};      // {"<idPeça>:<poder>": true}
    st.martyrs = {};   // {"<idPeça>": true}
    st.walls = [];     // [{r, c, owner}]
    st.powerUsedThisTurn = false;
    st.mustMove = false;
    st.powerLog = [];  // [{color, power, detail}]
    st._pendingPrefix = ''; // prefixo de notação de ação extra aguardando o lance devido
    return st;
  }

  // Clona o estado x2 completo (extras preservados)
  function clone2(state) {
    var ns = Classic.clone(state);
    ns.mode = 'x2';
    ns.energy = { w: state.energy.w, b: state.energy.b };
    ns.used = copyMap(state.used);
    ns.martyrs = copyMap(state.martyrs);
    ns.walls = (state.walls || []).map(function (w) { return { r: w.r, c: w.c, owner: w.owner }; });
    ns.powerUsedThisTurn = !!state.powerUsedThisTurn;
    ns.mustMove = !!state.mustMove;
    ns.powerLog = (state.powerLog || []).slice();
    ns._pendingPrefix = state._pendingPrefix || '';
    return ns;
  }

  // Copia os campos extras do x2 para um estado recém-gerado pelo motor clássico
  function attachExtras(ns, state) {
    ns.mode = 'x2';
    ns.energy = { w: state.energy.w, b: state.energy.b };
    ns.used = copyMap(state.used);
    ns.martyrs = copyMap(state.martyrs);
    ns.walls = (state.walls || []).map(function (w) { return { r: w.r, c: w.c, owner: w.owner }; });
    ns.powerUsedThisTurn = !!state.powerUsedThisTurn;
    ns.mustMove = !!state.mustMove;
    ns.powerLog = (state.powerLog || []).slice();
    ns._pendingPrefix = state._pendingPrefix || '';
    return ns;
  }

  // ------------------------------------------------------------------
  // Muralhas
  // ------------------------------------------------------------------

  function wallAt(state, r, c) {
    var ws = state.walls || [];
    for (var i = 0; i < ws.length; i++) if (ws[i].r === r && ws[i].c === c) return ws[i];
    return null;
  }

  // Um lance clássico é vetado por muralha?
  // - destino em muralha: qualquer peça
  // - deslizantes (b/r/q): caminho não pode atravessar muralha
  // - avanço duplo de peão: casa intermediária livre de muralha
  // - roque: nenhuma casa do caminho do rei ou da torre pode ter muralha
  // - cavalo/rei: só o destino importa (cavalo sobrevoa)
  // Obs.: muralha NÃO bloqueia linha de ataque/xeque (isAttacked clássico já a ignora).
  function moveBlockedByWall(state, move, pieceType) {
    if (!state.walls || !state.walls.length) return false;
    var fr = move.from[0], fc = move.from[1], tr = move.to[0], tc = move.to[1];
    if (wallAt(state, tr, tc)) return true;
    if (move.castle) {
      var row = fr;
      var cols = move.castle === 'K' ? [5, 6] : [1, 2, 3];
      for (var i = 0; i < cols.length; i++) if (wallAt(state, row, cols[i])) return true;
      return false;
    }
    if (pieceType === 'n' || pieceType === 'k') return false;
    if (pieceType === 'p') {
      if (move.double && wallAt(state, (fr + tr) / 2, fc)) return true;
      return false;
    }
    // deslizantes: verifica o caminho (exclui origem e destino já verificado)
    var dr = tr > fr ? 1 : (tr < fr ? -1 : 0);
    var dc = tc > fc ? 1 : (tc < fc ? -1 : 0);
    var r = fr + dr, c = fc + dc;
    while (r !== tr || c !== tc) {
      if (wallAt(state, r, c)) return true;
      r += dr; c += dc;
    }
    return false;
  }

  // ------------------------------------------------------------------
  // Geração de lances (clássico + filtro de muralhas)
  // ------------------------------------------------------------------

  // Capturar um mártir armado mata o capturador; se a remoção dele deixar o
  // próprio rei em xeque, o lance é ilegal (mesma regra do salto duplo).
  function martyrSuicide(state, m, mover) {
    if (mover.type === 'q' || mover.type === 'k') return false; // imunes
    var cap = m.enPassant ? state.board[m.from[0]][m.to[1]] : state.board[m.to[0]][m.to[1]];
    if (!isArmedMartyr(state, cap)) return false;
    var b2 = copyBoard(state.board);
    if (m.enPassant) b2[m.from[0]][m.to[1]] = null; // peão capturado (e.p.)
    b2[m.to[0]][m.to[1]] = null;                    // capturado some
    b2[m.from[0]][m.from[1]] = null;                // capturador morre junto
    return Classic.inCheck(b2, mover.color);
  }

  function legalMovesFrom(state, r, c) {
    var p = state.board[r][c];
    if (!p) return [];
    var ms = Classic.legalMovesFrom(state, r, c);
    return ms.filter(function (m) {
      return !moveBlockedByWall(state, m, p.type) && !martyrSuicide(state, m, p);
    });
  }

  function allLegalMoves(state, color) {
    var s = state;
    if (state.turn !== color) { s = clone2(state); s.turn = color; }
    var out = [];
    for (var r = 0; r < 8; r++)
      for (var c = 0; c < 8; c++) {
        var p = s.board[r][c];
        if (p && p.color === color) {
          var ms = legalMovesFrom(s, r, c);
          for (var i = 0; i < ms.length; i++) out.push(ms[i]);
        }
      }
    return out;
  }

  // Pseudo-lances para pre-move: delega ao motor clássico
  function pseudoMovesFrom(state, r, c) {
    return Classic.pseudoMovesFrom(state, r, c);
  }

  // ------------------------------------------------------------------
  // Energia
  // ------------------------------------------------------------------

  function addEnergy(ns, color, amount) {
    ns.energy[color] = Math.min(MAX_ENERGY, ns.energy[color] + amount);
  }

  // Bônus central: +1 por peça própria em d4/e4/d5/e5, máximo +2
  function centralBonus(state, color) {
    var n = 0;
    for (var i = 0; i < CENTER.length; i++) {
      var p = state.board[CENTER[i][0]][CENTER[i][1]];
      if (p && p.color === color) n++;
    }
    return Math.min(2, n);
  }

  // ------------------------------------------------------------------
  // Mártires
  // ------------------------------------------------------------------

  function isArmedMartyr(state, piece) {
    return !!(piece && piece.type === 'p' && piece.id && state.martyrs && state.martyrs[piece.id]);
  }

  // ------------------------------------------------------------------
  // Diversos
  // ------------------------------------------------------------------

  function insufficientMaterial(board) {
    var pieces = [];
    for (var r = 0; r < 8; r++)
      for (var c = 0; c < 8; c++) {
        var p = board[r][c];
        if (p && p.type !== 'k') pieces.push(p);
      }
    if (pieces.length === 0) return true;
    if (pieces.length === 1 && (pieces[0].type === 'b' || pieces[0].type === 'n')) return true;
    if (pieces.length === 2 && pieces[0].type === 'b' && pieces[1].type === 'b') return true;
    return false;
  }

  // Captura de torre na casa inicial cancela o direito de roque correspondente
  function touchRook(ns, r, c) {
    if (r === 0 && c === 0) ns.castling.wQ = false;
    if (r === 0 && c === 7) ns.castling.wK = false;
    if (r === 7 && c === 0) ns.castling.bQ = false;
    if (r === 7 && c === 7) ns.castling.bK = false;
  }

  function sameSq(a, b) { return a[0] === b[0] && a[1] === b[1]; }

  function containsSq(list, rc) {
    for (var i = 0; i < list.length; i++) if (sameSq(list[i], rc)) return true;
    return false;
  }

  // ------------------------------------------------------------------
  // Fim de turno (ordem de resolução oficial)
  // ------------------------------------------------------------------
  // Pré-condições: tabuleiro final (mártir já resolvido), ns.turn ainda é o
  // jogador que moveu, halfmove/fullmove/enPassant/lastMove já atualizados.
  // Passos: c) energia de captura/xeque; d) status wall-aware + trava de mate;
  // e) vira o turno; f) expira muralhas de quem vai jogar; g) energia de início
  // de turno (+1 + bônus central, teto 5); h) reset de flags; história.
  function finishTurn(ns, opts) {
    var mover = ns.turn;
    var opp = enemy(mover);

    // c) energia por capturas e por dar xeque
    if (opts.captures) addEnergy(ns, mover, opts.captures);
    var check = Classic.inCheck(ns.board, opp);
    if (check) addEnergy(ns, mover, 1);

    // f-antecipado) expira as muralhas do jogador que vai jogar ANTES de medir a
    // mobilidade dele: a muralha "dura até o início do próximo turno do dono",
    // logo ela já não existe quando ele for mover — não pode selar mate/afogamento
    // nem disparar mate-lock falso. As muralhas do movedor continuam valendo.
    ns.walls = (ns.walls || []).filter(function (w) { return w.owner !== opp; });

    // d) status recomputado SEMPRE aqui (mobilidade do adversário com muralhas ativas)
    var oppMoves = allLegalMoves(ns, opp);
    if (oppMoves.length === 0) {
      if (check) { ns.status = 'checkmate'; ns.winner = mover; }
      else { ns.status = 'stalemate'; ns.winner = null; }
    } else if (ns.halfmove >= 100) {
      ns.status = 'draw'; ns.winner = null;
    } else if (insufficientMaterial(ns.board)) {
      ns.status = 'draw'; ns.winner = null;
    } else if (check) {
      ns.status = 'check'; ns.winner = null;
    } else {
      ns.status = 'playing'; ns.winner = null;
    }

    // Trava de mate: turno com poder ativado não pode terminar em xeque-mate
    if (ns.status === 'checkmate' && ns.powerUsedThisTurn && !opts.skipMateLock) {
      return { error: 'mate-lock' };
    }

    // e) vira o turno (muralhas do opp já expiradas acima)
    ns.turn = opp;

    // g) energia de início de turno do jogador que vai jogar
    addEnergy(ns, opp, 1 + centralBonus(ns, opp));

    // h) reset de flags do turno
    ns.powerUsedThisTurn = false;
    ns.mustMove = false;

    // Notação: exatamente 1 entrada por turno completado (prefixo de ação extra, se houver)
    var suffix = ns.status === 'checkmate' ? '#' : (check ? '+' : '');
    ns.history.push((ns._pendingPrefix || '') + opts.baseNotation + suffix);
    ns._pendingPrefix = '';

    return ns;
  }

  // ------------------------------------------------------------------
  // makeMove (lance normal, com pós-processamento x2)
  // ------------------------------------------------------------------

  function makeMoveInternal(state, from, to, promotion, skipMateLock) {
    if (!state || state.mode !== 'x2') return { error: 'modo' };
    if (state.status !== 'playing' && state.status !== 'check') return { error: 'fim' };
    if (!from || !to || !inside(from[0], from[1]) || !inside(to[0], to[1])) return { error: 'ilegal' };

    // Valida contra a lista filtrada por muralhas ANTES de delegar
    var legal = legalMovesFrom(state, from[0], from[1]);
    var found = null;
    for (var i = 0; i < legal.length; i++) {
      if (legal[i].to[0] === to[0] && legal[i].to[1] === to[1]) { found = legal[i]; break; }
    }
    if (!found) return { error: 'ilegal' };

    var moverPiece = state.board[from[0]][from[1]];
    var capturedPiece = found.enPassant
      ? state.board[from[0]][to[1]]
      : state.board[to[0]][to[1]];

    var cls = Classic.makeMove(state, from, to, promotion);
    if (!cls) return { error: 'ilegal' };

    // Remove a notação clássica (recomputamos o sufixo +/# no x2)
    var base = cls.history.pop().replace(/[+#]+$/, '');

    var ns = attachExtras(cls, state);
    ns.turn = state.turn; // finishTurn é quem vira o turno

    var captures = capturedPiece ? 1 : 0;

    // b) martírio: peão armado capturado por peça que não é dama nem rei leva o capturador
    if (capturedPiece && capturedPiece.id && ns.martyrs[capturedPiece.id]) {
      delete ns.martyrs[capturedPiece.id];
      if (capturedPiece.type === 'p' && moverPiece.type !== 'q' && moverPiece.type !== 'k') {
        // o capturador morre junto (mesmo que fosse promover); a casa fica vazia
        ns.board[to[0]][to[1]] = null;
      }
    }

    return finishTurn(ns, { captures: captures, baseNotation: base, skipMateLock: skipMateLock });
  }

  // Anti-deadlock: em mustMove, se TODOS os lances legais dão mate, a trava é dispensada
  function allMovesWouldMate(state) {
    var moves = allLegalMoves(state, state.turn);
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      var res = makeMoveInternal(state, m.from, m.to, m.promotion, true);
      if (!res || res.error) continue;
      if (res.status !== 'checkmate') return false;
    }
    return true;
  }

  function makeMove(state, from, to, promotion) {
    var res = makeMoveInternal(state, from, to, promotion, false);
    if (res && res.error === 'mate-lock' && state.mustMove && allMovesWouldMate(state)) {
      res = makeMoveInternal(state, from, to, promotion, true);
    }
    return res;
  }

  // ------------------------------------------------------------------
  // canUsePower - também é chamado no navegador com estado PARCIAL
  // (board, turn, status, energy, used, martyrs, walls, powerUsedThisTurn, mustMove).
  // Não pode depender de castling/history/enPassant/halfmove.
  // ------------------------------------------------------------------

  function canUsePower(state, power, from) {
    if (!state || !state.board || !state.energy) return { ok: false, reason: 'estado' };
    if (state.mode && state.mode !== 'x2') return { ok: false, reason: 'modo' };
    var def = POWERS[power];
    if (!def) return { ok: false, reason: 'poder' };
    if (state.status && state.status !== 'playing' && state.status !== 'check') {
      return { ok: false, reason: 'fim' };
    }
    if (!from || from.length !== 2 || !inside(from[0], from[1])) return { ok: false, reason: 'peça' };
    var p = state.board[from[0]][from[1]];
    if (!p) return { ok: false, reason: 'peça' };
    if (p.color !== state.turn) return { ok: false, reason: 'vez' };
    if (p.type !== def.piece) return { ok: false, reason: 'peça' };
    if (state.mustMove) return { ok: false, reason: 'mustMove' };
    if (state.powerUsedThisTurn) return { ok: false, reason: 'limite' };
    if ((state.used || {})[p.id + ':' + power]) return { ok: false, reason: 'usado' };
    if (state.energy[state.turn] < def.cost) return { ok: false, reason: 'energia' };
    return { ok: true };
  }

  // ------------------------------------------------------------------
  // powerTargets - também parcial-safe (só usa board/turn/walls/martyrs)
  // ------------------------------------------------------------------

  // Destinos geométricos de um salto de cavalo: dentro do tabuleiro, sem
  // muralha no destino, sem peça própria e nunca sobre um rei.
  function knightDests(state, board, r, c, color) {
    var out = [];
    for (var i = 0; i < KNIGHT_D.length; i++) {
      var nr = r + KNIGHT_D[i][0], nc = c + KNIGHT_D[i][1];
      if (!inside(nr, nc)) continue;
      if (wallAt(state, nr, nc)) continue;
      var q = board[nr][nc];
      if (q && (q.color === color || q.type === 'k')) continue;
      out.push([nr, nc]);
    }
    return out;
  }

  // Alvos da 2ª etapa do salto duplo (considerando o tabuleiro após a 1ª etapa)
  function saltoSecondTargets(state, from, mid) {
    var board = state.board;
    var knight = board[from[0]][from[1]];
    if (!knight) return [];
    var color = knight.color;
    var capMid = board[mid[0]][mid[1]];
    // se a 1ª etapa captura um mártir armado, o lance termina ali: sem 2ª etapa
    if (isArmedMartyr(state, capMid)) return [];
    var b1 = copyBoard(board);
    b1[mid[0]][mid[1]] = b1[from[0]][from[1]];
    b1[from[0]][from[1]] = null;
    var cands = knightDests(state, b1, mid[0], mid[1], color);
    var out = [];
    for (var i = 0; i < cands.length; i++) {
      var to = cands[i];
      var capTo = b1[to[0]][to[1]];
      var b2 = copyBoard(b1);
      b2[to[0]][to[1]] = b2[mid[0]][mid[1]];
      b2[mid[0]][mid[1]] = null;
      // mártir capturado na 2ª etapa também mata o cavalo
      if (isArmedMartyr(state, capTo)) b2[to[0]][to[1]] = null;
      // legalidade verificada APENAS na posição final
      if (!Classic.inCheck(b2, color)) out.push(to);
    }
    return out;
  }

  // Alvos da 1ª etapa do salto duplo (precisa existir alguma etapa final legal)
  function saltoFirstTargets(state, from) {
    var board = state.board;
    var knight = board[from[0]][from[1]];
    if (!knight) return [];
    var color = knight.color;
    var cands = knightDests(state, board, from[0], from[1], color);
    var out = [];
    for (var i = 0; i < cands.length; i++) {
      var mid = cands[i];
      var cap = board[mid[0]][mid[1]];
      if (isArmedMartyr(state, cap)) {
        // cavalo morre no 1º salto; posição final = sem cavalo e sem o mártir
        var b2 = copyBoard(board);
        b2[from[0]][from[1]] = null;
        b2[mid[0]][mid[1]] = null;
        if (!Classic.inCheck(b2, color)) out.push(mid);
      } else if (saltoSecondTargets(state, from, mid).length > 0) {
        out.push(mid);
      }
    }
    return out;
  }

  function powerTargets(state, power, args) {
    if (!state || !state.board || !args || !args.from) return [];
    var from = args.from;
    if (!inside(from[0], from[1])) return [];
    var def = POWERS[power];
    var p = state.board[from[0]][from[1]];
    if (!def || !p || p.type !== def.piece || p.color !== state.turn) return [];
    var color = p.color;
    var out = [];
    var i, b2;

    if (power === 'investida') {
      // 2 casas à frente, ambas livres de peça e de muralha; não captura.
      // Vetado terminar na fileira de promoção: a investida não promove e um
      // peão parado na última fileira ficaria morto para sempre.
      var d = color === 'w' ? 1 : -1;
      var r1 = from[0] + d, r2 = from[0] + 2 * d, c0 = from[1];
      if (!inside(r2, c0)) return [];
      if (r2 === (color === 'w' ? 7 : 0)) return [];
      if (state.board[r1][c0] || wallAt(state, r1, c0)) return [];
      if (state.board[r2][c0] || wallAt(state, r2, c0)) return [];
      b2 = copyBoard(state.board);
      b2[r2][c0] = b2[from[0]][from[1]];
      b2[from[0]][from[1]] = null;
      if (Classic.inCheck(b2, color)) return [];
      return [[r2, c0]];
    }

    if (power === 'martirio') return [];

    if (power === 'saltoDuplo') {
      if (args.mid) {
        // valida a 1ª etapa antes de oferecer a 2ª
        if (!containsSq(saltoFirstTargets(state, from), args.mid)) return [];
        return saltoSecondTargets(state, from, args.mid);
      }
      return saltoFirstTargets(state, from);
    }

    if (power === 'mudancaCor') {
      // 1 casa ortogonal, apenas casa vazia (sem peça e sem muralha)
      for (i = 0; i < ORTHO_D.length; i++) {
        var mr = from[0] + ORTHO_D[i][0], mc = from[1] + ORTHO_D[i][1];
        if (!inside(mr, mc)) continue;
        if (state.board[mr][mc] || wallAt(state, mr, mc)) continue;
        b2 = copyBoard(state.board);
        b2[mr][mc] = b2[from[0]][from[1]];
        b2[from[0]][from[1]] = null;
        if (!Classic.inCheck(b2, color)) out.push([mr, mc]);
      }
      return out;
    }

    if (power === 'muralha') {
      // casa vazia 8-adjacente à torre, sem peça e sem muralha.
      // Veta colocações que zerariam a PRÓPRIA mobilidade: como a muralha é
      // ação extra (mustMove), ficar sem lance legal travaria o jogo para sempre.
      for (i = 0; i < KING_D.length; i++) {
        var wr = from[0] + KING_D[i][0], wc = from[1] + KING_D[i][1];
        if (!inside(wr, wc)) continue;
        if (state.board[wr][wc] || wallAt(state, wr, wc)) continue;
        var sim = {
          board: state.board, turn: color, martyrs: state.martyrs,
          castling: state.castling, enPassant: state.enPassant,
          walls: (state.walls || []).concat([{ r: wr, c: wc, owner: color }]),
        };
        if (allLegalMoves(sim, color).length === 0) continue;
        out.push([wr, wc]);
      }
      return out;
    }

    if (power === 'dominio') {
      // dama move em L; pode capturar; não pousa em muralha/peça própria/rei
      for (i = 0; i < KNIGHT_D.length; i++) {
        var qr = from[0] + KNIGHT_D[i][0], qc = from[1] + KNIGHT_D[i][1];
        if (!inside(qr, qc)) continue;
        if (wallAt(state, qr, qc)) continue;
        var tq = state.board[qr][qc];
        if (tq && (tq.color === color || tq.type === 'k')) continue;
        b2 = copyBoard(state.board);
        b2[qr][qc] = b2[from[0]][from[1]];
        b2[from[0]][from[1]] = null;
        if (!Classic.inCheck(b2, color)) out.push([qr, qc]);
      }
      return out;
    }

    if (power === 'fugaReal') {
      // troca com qualquer peça aliada; não pode nascer peão na fileira de promoção
      var promoRow = color === 'w' ? 7 : 0;
      for (var r = 0; r < 8; r++)
        for (var c = 0; c < 8; c++) {
          var ally = state.board[r][c];
          if (!ally || ally.color !== color) continue;
          if (r === from[0] && c === from[1]) continue; // o próprio rei
          if (ally.type === 'k') continue;
          if (ally.type === 'p' && from[0] === promoRow) continue; // peão não nasce na 8ª/1ª
          b2 = copyBoard(state.board);
          var tmp = b2[r][c];
          b2[r][c] = b2[from[0]][from[1]];
          b2[from[0]][from[1]] = tmp;
          if (!Classic.inCheck(b2, color)) out.push([r, c]);
        }
      return out;
    }

    return [];
  }

  // ------------------------------------------------------------------
  // usePower
  // ------------------------------------------------------------------

  // Prepara o novo estado de um poder: desconta energia, marca uso (1x por
  // peça), trava o limite de 1 poder por turno e registra no powerLog.
  function beginPower(state, power, pieceId, detail) {
    var ns = clone2(state);
    ns.energy[ns.turn] -= POWERS[power].cost;
    ns.used[pieceId + ':' + power] = true;
    ns.powerUsedThisTurn = true;
    ns.powerLog.push({ color: ns.turn, power: power, detail: detail });
    return ns;
  }

  function usePower(state, power, args) {
    args = args || {};
    var from = args.from;
    var chk = canUsePower(state, power, from);
    if (!chk.ok) return { error: chk.reason };
    var p = state.board[from[0]][from[1]];
    var color = p.color;
    var ns, to, nota, caps;

    if (power === 'investida') {
      // SUBSTITUI o lance: peão anda 2 casas livres; gera alvo de en passant
      var ts = powerTargets(state, 'investida', { from: from });
      if (!ts.length) return { error: 'ilegal' };
      to = ts[0];
      ns = beginPower(state, 'investida', p.id, sqName(from[0], from[1]) + '→' + sqName(to[0], to[1]));
      ns.board[to[0]][to[1]] = ns.board[from[0]][from[1]];
      ns.board[from[0]][from[1]] = null;
      ns.enPassant = { r: (from[0] + to[0]) / 2, c: from[1] };
      ns.halfmove = 0; // conta como lance de peão
      if (ns.turn === 'b') ns.fullmove++;
      ns.lastMove = { from: [from[0], from[1]], to: [to[0], to[1]] };
      return finishTurn(ns, { captures: 0, baseNotation: '⚡→' + sqName(to[0], to[1]) });
    }

    if (power === 'martirio') {
      // AÇÃO EXTRA: arma o peão; o lance normal ainda é obrigatório (mustMove)
      ns = beginPower(state, 'martirio', p.id, sqName(from[0], from[1]));
      ns.martyrs[p.id] = true;
      ns.mustMove = true;
      ns._pendingPrefix = '⚡💀' + sqName(from[0], from[1]) + ' ';
      return ns; // turno NÃO vira; sem entrada no history ainda
    }

    if (power === 'muralha') {
      // AÇÃO EXTRA: barreira em casa vazia 8-adjacente à torre (mustMove)
      var at = args.at;
      if (!at || !containsSq(powerTargets(state, 'muralha', { from: from }), at)) {
        return { error: 'ilegal' };
      }
      ns = beginPower(state, 'muralha', p.id, sqName(at[0], at[1]));
      ns.walls.push({ r: at[0], c: at[1], owner: ns.turn });
      ns.mustMove = true;
      ns._pendingPrefix = '⚡🧱' + sqName(at[0], at[1]) + ' ';
      return ns; // turno NÃO vira; sem entrada no history ainda
    }

    if (power === 'saltoDuplo') {
      // SUBSTITUI o lance: dois movimentos em L; legalidade só na posição final
      var mid = args.mid;
      if (!mid || !containsSq(saltoFirstTargets(state, from), mid)) return { error: 'ilegal' };
      var cap1 = state.board[mid[0]][mid[1]];
      var interrupted = isArmedMartyr(state, cap1);
      var seconds = null;
      if (!interrupted) {
        seconds = saltoSecondTargets(state, from, mid);
        to = args.to;
        if (!to || !containsSq(seconds, to)) return { error: 'ilegal' };
      }
      ns = beginPower(state, 'saltoDuplo', p.id,
        sqName(from[0], from[1]) + '→' + sqName(mid[0], mid[1]) +
        (interrupted ? ' (mártir)' : '→' + sqName(args.to[0], args.to[1])));
      caps = 0;
      if (interrupted) {
        // o 1º salto capturou um mártir armado: cavalo e peão morrem, lance termina
        caps = 1;
        delete ns.martyrs[cap1.id];
        ns.board[from[0]][from[1]] = null;
        ns.board[mid[0]][mid[1]] = null;
        ns.halfmove = 0;
        ns.lastMove = { from: [from[0], from[1]], to: [mid[0], mid[1]] };
        nota = '⚡N:x' + sqName(mid[0], mid[1]);
      } else {
        var knight = ns.board[from[0]][from[1]];
        if (cap1) {
          caps++;
          if (ns.martyrs[cap1.id]) delete ns.martyrs[cap1.id];
          touchRook(ns, mid[0], mid[1]);
        }
        ns.board[mid[0]][mid[1]] = knight;
        ns.board[from[0]][from[1]] = null;
        var cap2 = ns.board[to[0]][to[1]];
        var armed2 = isArmedMartyr(state, cap2);
        if (cap2) {
          caps++;
          if (ns.martyrs[cap2.id]) delete ns.martyrs[cap2.id];
          touchRook(ns, to[0], to[1]);
        }
        ns.board[to[0]][to[1]] = knight;
        ns.board[mid[0]][mid[1]] = null;
        if (armed2) ns.board[to[0]][to[1]] = null; // mártir no 2º salto: cavalo morre
        ns.halfmove = caps ? 0 : state.halfmove + 1;
        ns.lastMove = { from: [from[0], from[1]], to: [to[0], to[1]] };
        nota = '⚡N:' + (cap1 ? 'x' : '') + sqName(mid[0], mid[1]) +
          '·' + (cap2 ? 'x' : '') + sqName(to[0], to[1]);
      }
      ns.enPassant = null;
      if (ns.turn === 'b') ns.fullmove++;
      return finishTurn(ns, { captures: caps, baseNotation: nota });
    }

    if (power === 'mudancaCor') {
      // SUBSTITUI o lance: bispo 1 casa ortogonal para casa vazia; não captura
      to = args.to;
      if (!to || !containsSq(powerTargets(state, 'mudancaCor', { from: from }), to)) {
        return { error: 'ilegal' };
      }
      ns = beginPower(state, 'mudancaCor', p.id, sqName(from[0], from[1]) + '→' + sqName(to[0], to[1]));
      ns.board[to[0]][to[1]] = ns.board[from[0]][from[1]];
      ns.board[from[0]][from[1]] = null;
      ns.enPassant = null;
      ns.halfmove = state.halfmove + 1; // sem captura e não é lance de peão
      if (ns.turn === 'b') ns.fullmove++;
      ns.lastMove = { from: [from[0], from[1]], to: [to[0], to[1]] };
      return finishTurn(ns, { captures: 0, baseNotation: '⚡B→' + sqName(to[0], to[1]) });
    }

    if (power === 'dominio') {
      // SUBSTITUI o lance: dama move em L; pode capturar (imune a mártir)
      to = args.to;
      if (!to || !containsSq(powerTargets(state, 'dominio', { from: from }), to)) {
        return { error: 'ilegal' };
      }
      var cap = state.board[to[0]][to[1]];
      ns = beginPower(state, 'dominio', p.id, sqName(from[0], from[1]) + '→' + sqName(to[0], to[1]));
      if (cap) {
        if (ns.martyrs[cap.id]) delete ns.martyrs[cap.id]; // dama captura mártir sem morrer
        touchRook(ns, to[0], to[1]);
      }
      ns.board[to[0]][to[1]] = ns.board[from[0]][from[1]];
      ns.board[from[0]][from[1]] = null;
      caps = cap ? 1 : 0;
      ns.enPassant = null;
      ns.halfmove = caps ? 0 : state.halfmove + 1;
      if (ns.turn === 'b') ns.fullmove++;
      ns.lastMove = { from: [from[0], from[1]], to: [to[0], to[1]] };
      nota = '⚡Q(' + FILES[from[1]] + ')' + (cap ? 'x' : '') + sqName(to[0], to[1]);
      return finishTurn(ns, { captures: caps, baseNotation: nota });
    }

    if (power === 'fugaReal') {
      // SUBSTITUI o lance: rei troca de lugar com peça aliada (vale em xeque)
      var target = args.target;
      if (!target || !containsSq(powerTargets(state, 'fugaReal', { from: from }), target)) {
        return { error: 'ilegal' };
      }
      ns = beginPower(state, 'fugaReal', p.id, sqName(from[0], from[1]) + '↔' + sqName(target[0], target[1]));
      var king = ns.board[from[0]][from[1]];
      var ally = ns.board[target[0]][target[1]];
      ns.board[from[0]][from[1]] = ally;
      ns.board[target[0]][target[1]] = king;
      // conta como movimento do rei: perde os DOIS direitos de roque
      // (se trocou com uma torre, o direito dela é o mesmo lado - já coberto)
      if (color === 'w') { ns.castling.wK = false; ns.castling.wQ = false; }
      else { ns.castling.bK = false; ns.castling.bQ = false; }
      ns.enPassant = null;
      ns.halfmove = state.halfmove + 1;
      if (ns.turn === 'b') ns.fullmove++;
      ns.lastMove = { from: [from[0], from[1]], to: [target[0], target[1]] };
      return finishTurn(ns, { captures: 0, baseNotation: '⚡K↔' + sqName(target[0], target[1]) });
    }

    return { error: 'poder' };
  }

  // ------------------------------------------------------------------
  // uiInfo - resumo para a interface
  // ------------------------------------------------------------------

  function uiInfo(state) {
    var martyrPos = [];
    for (var r = 0; r < 8; r++)
      for (var c = 0; c < 8; c++) {
        var p = state.board[r][c];
        if (p && p.type === 'p' && state.martyrs && state.martyrs[p.id]) martyrPos.push([r, c]);
      }
    return {
      energy: { w: state.energy.w, b: state.energy.b },
      walls: (state.walls || []).map(function (w) { return { r: w.r, c: w.c, owner: w.owner }; }),
      martyrs: martyrPos,
      used: copyMap(state.used),
      powerUsedThisTurn: !!state.powerUsedThisTurn,
      mustMove: !!state.mustMove,
      maxEnergy: MAX_ENERGY,
    };
  }

  var ChessEngine2 = {
    POWERS: POWERS,
    initialState: initialState,
    clone: clone2,
    legalMovesFrom: legalMovesFrom,
    allLegalMoves: allLegalMoves,
    pseudoMovesFrom: pseudoMovesFrom,
    makeMove: makeMove,
    canUsePower: canUsePower,
    powerTargets: powerTargets,
    usePower: usePower,
    uiInfo: uiInfo,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = ChessEngine2;
  else global.ChessEngine2 = ChessEngine2;
})(typeof window !== 'undefined' ? window : globalThis);
