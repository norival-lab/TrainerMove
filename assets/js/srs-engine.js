/**
 * ============================================================
 * MÓDULO: srs-engine.js
 * FUNÇÃO: Algoritmo SM-2 de Repetição Espaçada + IndexedDB/LocalStorage.
 *         API pública exposta como window.SRS
 * ============================================================
 */
(function (global) {
  'use strict';

  const DB_KEY = 'chess_srs_v1';
  const TODAY = () => new Date().toISOString().slice(0, 10); // YYYY-MM-DD

  // ============================================================
  // SEÇÃO 1 — PERSISTÊNCIA (LocalStorage)
  // ============================================================
  function loadDB() {
    try {
      return JSON.parse(localStorage.getItem(DB_KEY) || '{}');
    } catch (e) {
      return {};
    }
  }

  function saveDB(db) {
    try {
      localStorage.setItem(DB_KEY, JSON.stringify(db));
    } catch (e) {
      console.warn('[SRS] Failed to save DB:', e);
    }
  }

  // ============================================================
  // SEÇÃO 2 — HASH SIMPLES (FEN + SAN → srs_id)
  // ============================================================
  function hashStr(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + c;
      hash |= 0;
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function makeSrsId(fenBefore, san) {
    return hashStr(fenBefore + ':' + san);
  }

  // ============================================================
  // SEÇÃO 3 — ALGORITMO SM-2
  // ============================================================
  const EASE_MIN = 1.3;
  const EASE_DEFAULT = 2.5;

  /**
   * Grades a card based on result and time taken.
   * @param {object} card - current card state
   * @param {'easy'|'hard'|'again'} result - grading result
   * @returns {object} updated card
   */
  function gradeCard(card, result) {
    const c = { ...card };
    const today = TODAY();

    if (result === 'again') {
      c.lapses = (c.lapses || 0) + 1;
      c.status = 'learning';
      c.interval = 0;
      c.reps = 0;
      c.next_review = today; // review again today
    } else {
      c.reps = (c.reps || 0) + 1;

      if (result === 'easy') {
        c.ease = Math.min((c.ease || EASE_DEFAULT) + 0.05, 3.0);
      } else {
        // hard
        c.ease = Math.max((c.ease || EASE_DEFAULT) - 0.15, EASE_MIN);
      }

      let newInterval;
      if (c.reps === 1) {
        newInterval = 1;
      } else if (c.reps === 2) {
        newInterval = 3;
      } else {
        newInterval = Math.round((c.interval || 1) * c.ease);
      }

      if (result === 'hard') {
        newInterval = Math.max(1, Math.round(newInterval * 0.8));
      }

      c.interval = newInterval;
      c.status = newInterval >= 21 ? 'graduated' : 'review';

      const d = new Date();
      d.setDate(d.getDate() + newInterval);
      c.next_review = d.toISOString().slice(0, 10);
    }

    c.last_review = today;
    return c;
  }

  /**
   * Determine grade from time taken and whether correct.
   * Thresholds: <10s → easy, 10-35s → hard, >35s → hard (auto)
   * @param {boolean} correct
   * @param {number} timeMs - milliseconds taken
   * @returns {'easy'|'hard'|'again'}
   */
  function gradeFromTime(correct, timeMs) {
    if (!correct) return 'again';
    const secs = timeMs / 1000;
    if (secs < 10) return 'easy';
    return 'hard'; // 10-35s or >35s both start as hard suggestion
  }

  // ============================================================
  // SEÇÃO 4 — CRIAÇÃO DE CARDS A PARTIR DO JSON DO JOGO
  // ============================================================

  /**
   * Extracts all player moves from a linearized node array (data[]).
   * @param {Array} nodes - linearized S/C/V array
   * @param {string} playerColor - 'w' or 'b'
   * @param {string} startFen - FEN at the start of this block
   * @param {'primary'|'secondary'} priority
   * @param {Array} out - accumulator
   */
  function extractMovesFromNodes(nodes, playerColor, startFen, priority, out) {
    let currentFen = startFen;

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const key = node.k || node.key;
      const val = node.v || node.val;

      if (key === 'S') {
        // node has srs_fen (fen before) and srs_id injected by parser
        if (node.srs_id && node.srs_fen && node.srs_col === playerColor) {
          out.push({
            srs_id: node.srs_id,
            fen_before: node.srs_fen,
            correct_san: val,
            player_color: playerColor,
            priority: priority
          });
        }
        // Update current position tracking
        if (node.srs_fen_after) currentFen = node.srs_fen_after;
      } else if (key === 'V' && Array.isArray(val)) {
        // Recurse into variations with secondary priority
        const varFen = node.fen || currentFen;
        extractMovesFromNodes(val, playerColor, varFen, 'secondary', out);
      }
    }
  }

  /**
   * Build SRS cards from a game's move list.
   * @param {object} gameData - the game.data array from the JSON
   * @param {string} playerColor - 'w' or 'b'
   * @param {boolean} includeVariations
   * @returns {Array} array of card template objects
   */
  function buildCardsFromGame(gameData, playerColor, includeVariations) {
    const cards = [];

    for (const rootMove of gameData) {
      // The root move itself
      if (rootMove.col === playerColor && rootMove.srs_id && rootMove.fen_before) {
        cards.push({
          srs_id: rootMove.srs_id,
          fen_before: rootMove.fen_before,
          correct_san: rootMove.san,
          player_color: playerColor,
          priority: 'primary'
        });
      }

      // After-data (comments + variations for this move)
      if (rootMove.after) {
        try {
          const afterObj = typeof rootMove.after === 'string'
            ? JSON.parse(rootMove.after) : rootMove.after;
          if (afterObj && afterObj.data && includeVariations) {
            extractMovesFromNodes(afterObj.data, playerColor, afterObj.before, 'secondary', cards);
          }
        } catch (e) { /* ignore parse errors */ }
      }
    }

    return cards;
  }

  // ============================================================
  // SEÇÃO 5 — API PÚBLICA
  // ============================================================

  /**
   * Add a line (game) to the SRS queue.
   * @param {object} opts
   * @param {string} opts.courseId
   * @param {string} opts.gameId - GameId or oid
   * @param {string} opts.chapter
   * @param {string} opts.lineName
   * @param {Array}  opts.gameData - the game.data array
   * @param {string} opts.playerColor - 'w' or 'b'
   * @param {boolean} opts.includeVariations
   * @returns {number} number of cards added
   */
  function addLine(opts) {
    const db = loadDB();
    const today = TODAY();

    const templates = buildCardsFromGame(
      opts.gameData,
      opts.playerColor,
      opts.includeVariations
    );

    let added = 0;
    for (const tpl of templates) {
      if (db[tpl.srs_id]) continue; // already exists, don't reset progress

      db[tpl.srs_id] = {
        srs_id: tpl.srs_id,
        course_id: opts.courseId || '',
        game_id: opts.gameId || '',
        chapter: opts.chapter || '',
        line_name: opts.lineName || '',
        fen_before: tpl.fen_before,
        correct_san: tpl.correct_san,
        player_color: tpl.player_color,
        priority: tpl.priority,
        status: 'new',
        ease: EASE_DEFAULT,
        interval: 0,
        next_review: today,
        reps: 0,
        lapses: 0,
        last_review: null
      };
      added++;
    }

    saveDB(db);
    return added;
  }

  /**
   * Remove all cards for a given game_id.
   * @param {string} gameId
   */
  function removeLine(gameId) {
    const db = loadDB();
    let removed = 0;
    for (const key in db) {
      if (db[key].game_id === String(gameId)) {
        delete db[key];
        removed++;
      }
    }
    saveDB(db);
    return removed;
  }

  /**
   * Returns true if this gameId already has cards in DB.
   * @param {string} gameId
   */
  function isLineAdded(gameId) {
    const db = loadDB();
    return Object.values(db).some(c => c.game_id === String(gameId));
  }

  /**
   * Get all cards due today (next_review <= today), ordered:
   * 1. learning (lapses > 0) first
   * 2. new
   * 3. review
   * Within each group, primary before secondary.
   * @param {string} [courseId] - optional filter
   */
  function getDueToday(courseId) {
    const db = loadDB();
    const today = TODAY();
    const due = Object.values(db).filter(c => {
      if (courseId && c.course_id !== courseId) return false;
      return c.next_review <= today;
    });

    // Sort: status priority then card priority
    const statusOrder = { learning: 0, new: 1, review: 2, graduated: 3 };
    const priOrder = { primary: 0, secondary: 1 };
    due.sort((a, b) => {
      const sd = (statusOrder[a.status] || 0) - (statusOrder[b.status] || 0);
      if (sd !== 0) return sd;
      return (priOrder[a.priority] || 0) - (priOrder[b.priority] || 0);
    });

    return due;
  }

  /**
   * Get count of cards due today for a specific game (for badge).
   * @param {string} gameId
   */
  function getDueCountForGame(gameId) {
    const db = loadDB();
    const today = TODAY();
    return Object.values(db).filter(c =>
      c.game_id === String(gameId) && c.next_review <= today
    ).length;
  }

  /**
   * Get total cards due today across all courses (for global badge).
   * @param {string} [courseId]
   */
  function getDueTodayCount(courseId) {
    return getDueToday(courseId).length;
  }

  /**
   * Grade a card and save result.
   * @param {string} srs_id
   * @param {boolean} correct
   * @param {number} timeMs
   * @param {string|null} [override] - 'easy'|'hard'|null (user override)
   * @returns {object} updated card
   */
  function gradeAndSave(srs_id, correct, timeMs, override) {
    const db = loadDB();
    if (!db[srs_id]) return null;

    let result = override || gradeFromTime(correct, timeMs);
    const updated = gradeCard(db[srs_id], result);
    db[srs_id] = updated;
    saveDB(db);
    return updated;
  }

  /**
   * Get a single card by srs_id.
   */
  function getCard(srs_id) {
    const db = loadDB();
    return db[srs_id] || null;
  }

  /**
   * Get stats for a given courseId or gameId.
   */
  function getStats(opts) {
    const db = loadDB();
    const cards = Object.values(db).filter(c => {
      if (opts.courseId && c.course_id !== opts.courseId) return false;
      if (opts.gameId && c.game_id !== String(opts.gameId)) return false;
      return true;
    });
    const today = TODAY();
    return {
      total: cards.length,
      new: cards.filter(c => c.status === 'new').length,
      learning: cards.filter(c => c.status === 'learning').length,
      review: cards.filter(c => c.status === 'review').length,
      graduated: cards.filter(c => c.status === 'graduated').length,
      dueToday: cards.filter(c => c.next_review <= today).length
    };
  }

  /**
   * Export all SRS data as a JSON file download.
   */
  function exportData() {
    const db = loadDB();
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'chess-srs-backup-' + TODAY() + '.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  /**
   * Import SRS data from a JSON file. Merges with existing data.
   * @param {File} file
   * @returns {Promise<number>} number of cards imported
   */
  function importData(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const incoming = JSON.parse(e.target.result);
          const db = loadDB();
          let count = 0;
          for (const key in incoming) {
            db[key] = incoming[key]; // overwrite with imported (more recent)
            count++;
          }
          saveDB(db);
          resolve(count);
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = reject;
      reader.readAsText(file);
    });
  }

  /**
   * Clear all SRS data (with confirmation).
   */
  function clearAll() {
    localStorage.removeItem(DB_KEY);
  }

  // ============================================================
  // SEÇÃO 6 — CONFIGURAÇÕES DE CURSO (playerColor por curso)
  // ============================================================
  const COURSE_CFG_KEY = 'chess_srs_course_cfg_v1';

  function getCourseConfig(courseId) {
    try {
      const cfg = JSON.parse(localStorage.getItem(COURSE_CFG_KEY) || '{}');
      return cfg[courseId] || null;
    } catch (e) { return null; }
  }

  function setCourseConfig(courseId, config) {
    try {
      const cfg = JSON.parse(localStorage.getItem(COURSE_CFG_KEY) || '{}');
      cfg[courseId] = { ...cfg[courseId], ...config };
      localStorage.setItem(COURSE_CFG_KEY, JSON.stringify(cfg));
    } catch (e) { console.warn('[SRS] setCourseConfig failed:', e); }
  }

  function isPuzzleCourse(gameData) {
    // A course is puzzle-type if its games have a non-default initial FEN
    // This is determined by the initial FEN stored in game.initial
    return false; // Determined externally based on isTactic flag
  }

  // ============================================================
  // EXPOSE PUBLIC API
  // ============================================================
  global.SRS = {
    // Core
    addLine,
    removeLine,
    isLineAdded,
    getDueToday,
    getDueTodayCount,
    getDueCountForGame,
    gradeAndSave,
    getCard,
    getStats,
    gradeFromTime,

    // Config
    getCourseConfig,
    setCourseConfig,

    // Data management
    exportData,
    importData,
    clearAll,

    // Helpers
    makeSrsId,
    TODAY
  };

})(window);
