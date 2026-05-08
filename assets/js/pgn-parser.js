/**
 * ============================================================
 * MODULE: pgn-parser.js
 * FUNCTION: Converts Chessable-format PGN files into
 *           rigorous structured JSON (PRD Level 10).
 * ============================================================
 */

(function (global) {
  'use strict';

  class PGNError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }

  // ============================================================
  // SECTION 1 — LEXER (TOKENIZER)
  // ============================================================
  function tokenizePGN(movetext) {
    const tokens = [];
    let i = 0;
    
    while (i < movetext.length) {
      let char = movetext[i];
      
      // Whitespace
      if (/\s/.test(char)) { i++; continue; }
      
      // Comments {}
      if (char === '{') {
        let start = i;
        i++;
        while (i < movetext.length && movetext[i] !== '}') i++;
        if (i >= movetext.length) throw new PGNError('LEX_ERROR', 'Unclosed {} comment');
        tokens.push({ type: 'comment', value: movetext.substring(start + 1, i).trim() });
        i++;
        continue;
      }
      
      // Comments ;
      if (char === ';') {
        let start = i;
        while (i < movetext.length && movetext[i] !== '\n' && movetext[i] !== '\r') i++;
        tokens.push({ type: 'comment', value: movetext.substring(start + 1, i).trim() });
        continue;
      }
      
      // Variations
      if (char === '(') { tokens.push({ type: 'variation_start' }); i++; continue; }
      if (char === ')') { tokens.push({ type: 'variation_end' }); i++; continue; }
      
      // NAGs
      if (char === '$') {
        let start = i;
        i++;
        while (i < movetext.length && /[0-9]/.test(movetext[i])) i++;
        tokens.push({ type: 'nag', value: movetext.substring(start, i) });
        continue;
      }
      
      // Results
      const sub3 = movetext.substring(i, i + 3);
      const sub7 = movetext.substring(i, i + 7);
      if (char === '*' || sub3 === '1-0' || sub3 === '0-1' || sub7 === '1/2-1/2') {
        if (char === '*') { tokens.push({ type: 'result', value: '*' }); i++; }
        else if (sub3 === '1-0') { tokens.push({ type: 'result', value: '1-0' }); i += 3; }
        else if (sub3 === '0-1') { tokens.push({ type: 'result', value: '0-1' }); i += 3; }
        else { tokens.push({ type: 'result', value: '1/2-1/2' }); i += 7; }
        continue;
      }
      
      // Moves / Numbers
      let start = i;
      while (i < movetext.length && /[a-zA-Z0-9\-+=#?!]/.test(movetext[i])) {
        i++;
      }
      
      if (start === i) {
        // Unknown character (e.g. random dots)
        if (movetext[i] === '.') {
          while (i < movetext.length && movetext[i] === '.') i++;
          continue;
        }
        i++;
        continue;
      }
      
      let tokenStr = movetext.substring(start, i);
      
      // Convert Chessable null move (Z0) to standard PGN (--)
      if (tokenStr === 'Z0' || tokenStr === 'Z0-Z0') {
          tokenStr = '--';
      }
      
      // Number only
      if (/^[0-9]+$/.test(tokenStr)) {
         while (i < movetext.length && movetext[i] === '.') i++;
         tokens.push({ type: 'number', value: parseInt(tokenStr, 10) });
         continue;
      }
      
      // SAN moves and suffixes
      let annMatch = tokenStr.match(/^([a-zA-Z0-9\-=+#]+)([!?]+)?$/);
      if (annMatch) {
        tokens.push({ type: 'move', value: annMatch[1], ann: annMatch[2] || '' });
      } else {
        tokens.push({ type: 'move', value: tokenStr, ann: '' });
      }
    }
    return tokens;
  }

  // ============================================================
  // SECTION 2 — DRAW EXTRACTOR
  // ============================================================
  const COLOR_MAP = { G: 'g', R: 'r', Y: 'y', B: 'b' };
  function extractDraws(comment) {
    const draws = [];
    const cleaned = comment
      .replace(/\[%cal\s+([^\]]+)\]/gi, (_, data) => {
        data.split(',').forEach(arrow => {
          arrow = arrow.trim();
          if (arrow.length >= 5) {
            const color = COLOR_MAP[arrow[0].toUpperCase()] || 'g';
            draws.push({ object: 'arrow', color, start: arrow.slice(1, 3), end: arrow.slice(3, 5) });
          }
        });
        return '';
      })
      .replace(/\[%csl\s+([^\]]+)\]/gi, (_, data) => {
        data.split(',').forEach(circle => {
          circle = circle.trim();
          if (circle.length >= 3) {
            const color = COLOR_MAP[circle[0].toUpperCase()] || 'g';
            draws.push({ object: 'circle', color, start: circle.slice(1, 3) });
          }
        });
        return '';
      })
      // Clean up any other [%...] tags (like %mdl)
      .replace(/\[%[^\]]+\]/gi, '')
      .replace(/\b(\d+\.{1,3}\s*)?([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[KQRBN])?[+#]?|O-O(?:-O)?|--)\b/g, (match) => {
        return `@@SANStart@@${match}@@SANEnd@@`;
      })
      .trim();

    return { cleanComment: cleaned, draws };
  }

  // ============================================================
  // SECTION 3 — NAGs
  // ============================================================
  const NAG_MAP = {
    '$1': '!', '$2': '?', '$3': '!!', '$4': '??',
    '$5': '!?', '$6': '?!', '$7': '□',
    '$10': '=', '$13': '∞', '$14': '⩲', '$15': '⩱',
    '$16': '±', '$17': '∓', '$18': '+−', '$19': '−+'
  };
  function nagToSymbol(nag) { return NAG_MAP[nag] || ''; }

  // Simple hash for generating srs_id from FEN + SAN
  function hashStr(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + c;
      hash |= 0;
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  // ============================================================
  // SECTION 4 — AST BUILDER
  // ============================================================
  function buildAST(tokens) {
    const root = { type: 'root', nodes: [] };
    const stack = [root];
    
    for (let tok of tokens) {
      if (stack.length > 100) throw new PGNError('SIZE_ERROR', 'Max recursion depth exceeded (> 100)');
      
      let current = stack[stack.length - 1];
      
      if (tok.type === 'variation_start') {
        let v = { type: 'variation', nodes: [] };
        current.nodes.push(v);
        stack.push(v);
      } else if (tok.type === 'variation_end') {
        if (stack.length > 1) stack.pop();
      } else {
        current.nodes.push(tok);
      }
    }
    
    return root.nodes;
  }

  // ============================================================
  // SECTION 5 — FEN ENGINE & STATE
  // ============================================================
  function executeAST(nodeList, chessObj) {
    let outNodes = [];
    let currentMoveNumber = null;
    let pendingAnn = '';
    
    for (let i = 0; i < nodeList.length; i++) {
      let tok = nodeList[i];
      
      if (tok.type === 'number') {
        currentMoveNumber = tok.value;
      } else if (tok.type === 'comment') {
        const { cleanComment, draws } = extractDraws(tok.value);
        outNodes.push({ type: 'comment', val: cleanComment, draws });
      } else if (tok.type === 'nag') {
        const symbol = nagToSymbol(tok.value);
        if (outNodes.length > 0 && outNodes[outNodes.length - 1].type === 'move') {
          outNodes[outNodes.length - 1].ann1 = (outNodes[outNodes.length - 1].ann1 || '') + symbol;
        } else {
          pendingAnn += symbol;
        }
      } else if (tok.type === 'move') {
        let san = tok.value;
        let ann = (tok.ann || '') + pendingAnn;
        let fenBefore = chessObj.fen();
        let col = chessObj.turn() === 'w' ? 'w' : 'b';
        let moveNum = parseInt(fenBefore.split(' ')[5], 10) || currentMoveNumber || 1;
        
        let fenAfter = fenBefore;
        let isTactic = false;
        
        if (san !== '--') {
          try {
            if (san.includes('#')) isTactic = true;
            
            let moveResult = chessObj.move(san, { sloppy: true });
            if (!moveResult) throw new PGNError('ILLEGAL_MOVE', `Illegal move: ${san}`);
            
            if (moveResult.captured) {
              const valMap = {p:1, n:3, b:3, r:5, q:9, k:0};
              let vCaps = valMap[moveResult.captured];
              let vMoved = valMap[moveResult.piece];
              if (vCaps > vMoved) isTactic = true;
            }
            
            fenAfter = chessObj.fen();
          } catch (e) {
            console.warn('ILLEGAL_MOVE:', san, e);
          }
        } else {
          // Null move (--). We need to manually invert the turn in the FEN and reload it into the chessObj
          let fenParts = fenBefore.split(' ');
          if (fenParts.length >= 6) {
            let wasBlack = fenParts[1] === 'b';
            fenParts[1] = wasBlack ? 'w' : 'b';
            if (wasBlack) fenParts[5] = String(parseInt(fenParts[5], 10) + 1);
            fenParts[3] = '-'; 
            fenParts[4] = '0';
            fenAfter = fenParts.join(' ');
            chessObj.load(fenAfter);
          }
        }
        
        let mNode = {
          type: 'move',
          move: moveNum, col, san: san,
          fenBefore, fenAfter,
          srsId: hashStr(fenBefore + ':' + san),
          srsFen: fenBefore,
          srsFenAfter: fenAfter,
          srsCol: col
        };
        if (ann) mNode.ann1 = ann;
        if (isTactic) mNode.isTactic = true;
        
        outNodes.push(mNode);
        pendingAnn = '';
        currentMoveNumber = null;
        
      } else if (tok.type === 'variation') {
        let lastMove = [...outNodes].reverse().find(n => n.type === 'move');
        let baseFen = lastMove ? lastMove.fenBefore : chessObj.fen();
        
        let varChess = new window.Chess(baseFen); // Using window.Chess
        let varOut = executeAST(tok.nodes, varChess);
        if (varOut.length > 0) {
          outNodes.push({ type: 'variation', nodes: varOut, startFen: baseFen });
        }
      }
    }
    
    return outNodes;
  }

  // ============================================================
  // SECTION 6 — HIERARCHICAL LINEARIZATION (PRD 3.1, 3.4, 3.5)
  // ============================================================
  function linearizeSiblings(nodes) {
    let result = [];
    for (let i = 0; i < nodes.length; i++) {
      let n = nodes[i];
      if (n.type === 'move') {
        const prefix = n.move + (n.col === 'w' ? '. ' : '... ');
        let sNode = { k: 'S', v: prefix + n.san };
        if (n.ann1) sNode.ann1 = n.ann1;
        // SRS metadata for position-based training
        if (n.srsId) {
          sNode.srs_id = n.srsId;
          sNode.srs_fen = n.srsFen;
          sNode.srs_fen_after = n.srsFenAfter;
          sNode.srs_col = n.srsCol;
        }
        result.push(sNode);
      } else if (n.type === 'comment') {
        let cNode = { k: 'C', v: n.val };
        if (n.draws && n.draws.length > 0) cNode.draws = n.draws;
        result.push(cNode);
      } else if (n.type === 'variation') {
        let vNode = { k: 'V', v: linearizeSiblings(n.nodes) };
        if (n.startFen) vNode.fen = n.startFen;
        result.push(vNode);
      }
    }
    return result;
  }

  // ============================================================
  // SECTION 7 — ROOT NODE CONSTRUCTION (GAME BLOCKS)
  // ============================================================
  function processRootNodes(nodes) {
    let out = [];
    let pendingBefore = [];
    
    for (let i = 0; i < nodes.length; i++) {
      let n = nodes[i];
      
      if (n.type === 'move') {
        let rootMove = {
          move: n.move, col: n.col, san: n.san,
          showN: true, isKey: out.length === 0,
          // SRS metadata
          srs_id: n.srsId,
          fen_before: n.srsFen
        };
        if (n.ann1) rootMove.ann1 = n.ann1;
        
        // --- PRESERVE PRE-MOVE COMMENTS ---
        if (pendingBefore.length > 0) {
          let preText = pendingBefore
            .filter(x => x.type === 'comment')
            .map(x => x.val)
            .join('\n\n');
            
          if (preText) {
            rootMove.pre_comment = preText;
          }
          pendingBefore = [];
        }
        // ---------------------------------------
        
        let j = i + 1;
        let siblings = [];
        while (j < nodes.length && nodes[j].type !== 'move') {
          siblings.push(nodes[j]);
          j++;
        }
        
        let afterObj = {
          before: n.fenBefore,
          after: n.fenAfter,
          data: linearizeSiblings(siblings)
        };
        
        rootMove.after = JSON.stringify(afterObj);
        out.push(rootMove);
        i = j - 1;
      } else {
        pendingBefore.push(n);
      }
    }
    
    if (out.length === 0 && pendingBefore.length > 0) {
      let fallbackMove = {
        move: 1, col: 'w', san: '--', showN: true, isKey: true
      };
      let afterObj = {
        before: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        after: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        data: linearizeSiblings(pendingBefore)
      };
      fallbackMove.after = JSON.stringify(afterObj);
      out.push(fallbackMove);
    }
    
    return out;
  }

  // ============================================================
  // SECTION 8 — HEADERS AND GAMES
  // ============================================================
  function parseHeaders(headerBlock) {
    const headers = {};
    const re = /\[(\w+)\s+"([^"]*)"\]/g;
    let m;
    while ((m = re.exec(headerBlock)) !== null) {
      headers[m[1]] = m[2];
    }
    return headers;
  }

  function splitGames(pgn) {
    const normalized = pgn.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const games = normalized.split(/(?=\[Event\s+")/);
    return games.filter(g => g.trim().length > 0);
  }

  function findHeaderEnd(gameText) {
    const lines = gameText.split('\n');
    let inHeaders = true;
    let charPos = 0;
    for (const line of lines) {
      if (inHeaders && line.trim() !== '' && !line.trim().startsWith('[')) return charPos;
      charPos += line.length + 1;
    }
    return charPos;
  }

  // ============================================================
  // SECTION 9 — MAIN ENGINE
  // ============================================================
  async function parsePGN(pgn, courseName, playerColor = 'auto', progressCallback = null) {
    if (pgn.length > 20000000) { // Limite aumentado para cursos muito grandes
      throw new PGNError('SIZE_ERROR', 'File exceeds 20MB');
    }

    const rawGames = splitGames(pgn);
    const variations = [];
    let oidCounter = 1;

    for (const rawGame of rawGames) {
      if (progressCallback) {
        progressCallback(oidCounter, rawGames.length);
        await new Promise(r => setTimeout(r, 0));
      } else if (oidCounter % 5 === 0) {
        await new Promise(r => setTimeout(r, 0));
      }
      const headerEnd = findHeaderEnd(rawGame);
      const headerBlock = rawGame.slice(0, headerEnd);
      const movetext = rawGame.slice(headerEnd).trim();

      if (!movetext) continue;

      const headers = parseHeaders(headerBlock);
      const white = headers.White || '?';
      const black = headers.Black || '?';
      const eventName = headers.Event || courseName;
      const title = `${white} | ${black} | ${eventName} | *`;

      const initialFEN = headers.FEN || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

      let isTacticBlock = (headers.FEN && headers.FEN !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') ? 1 : 0;

      let color = 'white';
      if (playerColor !== 'auto') {
        color = playerColor;
      } else {
        const whiteLower = (headers.White || '').toLowerCase();
        const blackLower = (headers.Black || '').toLowerCase();
        const eventLower = (headers.Event || '').toLowerCase();

        if (headers.Color === 'White') color = 'white';
        else if (headers.Color === 'Black') color = 'black';
        else if (whiteLower.includes('student') || whiteLower.includes('player')) color = 'white';
        else if (blackLower.includes('student') || blackLower.includes('player')) color = 'black';
        else if (eventLower.includes('caro-kann') || eventLower.includes('sicilian') || eventLower.includes('french')) color = 'black';
        else if (initialFEN) {
          const fenParts = initialFEN.split(' ');
          color = fenParts[1] === 'b' ? 'black' : 'white';
        }
      }

      // 1. Tokenize
      const tokens = tokenizePGN(movetext);
      
      // 2. Build AST
      const ast = buildAST(tokens);

      // 3. Execução FEN
      const chess = new window.Chess(initialFEN);
      const executedNodes = executeAST(ast, chess);

      // 4. Heurística isTactic
      const hasTacticMove = function checkTactic(nodes) {
         for (let n of nodes) {
           if (n.type === 'move' && n.isTactic) return true;
           if (n.type === 'variation' && checkTactic(n.nodes)) return true;
         }
         return false;
      }(executedNodes);

      if (hasTacticMove) isTacticBlock = 1;

      // 5. Roots
      const rootNodes = processRootNodes(executedNodes);

      if (rootNodes.length === 0) continue;

      const variation = {
        oid: String(oidCounter),
        game: {
          data: rootNodes,
          initial: initialFEN,
          title: title,
          name: courseName,
          color: color,
          result: headers.Result || '*',
          isInfo: (rootNodes.length === 1 && rootNodes[0].san === '--') ? 1 : 0,
          isTactic: isTacticBlock,
          oid: String(oidCounter)
        }
      };

      variations.push(variation);
      oidCounter++;
    }

    return {
      name: courseName,
      chapters: [{
        lid: 0,
        title: 'PGN Games',
        variations: variations
      }]
    };
  }

  // Public API
  global.PGNParser = {
    parse: parsePGN,
    countGames: function (pgn) {
      return splitGames(pgn).length;
    }
  };

})(window);
