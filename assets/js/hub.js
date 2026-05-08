/**
 * ============================================================
 * MODULE: hub.js
 * FUNCTION: Course Hub logic — manages the course library,
 *           file uploads, IndexedDB persistence, and 
 *           navigation to the viewer.
 *
 * DEPENDENCIES: pgn-parser.js, db.js
 * ============================================================
 */

(function () {
  'use strict';

  // ============================================================
  // SECTION 1 — APPLICATION STATE
  // ============================================================

  /** Key used in localStorage to store general hub settings */
  const STORAGE_KEY = 'chessable-hub-courses';

  /** Temporary state for the upload modal */
  const uploadState = {
    imageFile: null,
    imageDataUrl: null,
    pgnFile: null,
    pgnText: null,
  };

  // ============================================================
  // SECTION 2 — PERSISTENCE (Moved to db.js)
  // ============================================================
  // loadCourses and saveCourses functions have been replaced by
  // asynchronous calls to ChessDB.

  /** Generates a unique ID for a new course */
  function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // ============================================================
  // SECTION 3 — CARD RENDERING
  // ============================================================

  /** Renders the course library to the screen */
  async function renderLibrary() {
    const courses = await window.ChessDB.getAllCourses();
    const grid = document.getElementById('hub-grid');
    const emptyState = document.getElementById('hub-empty');
    const statsEl = document.getElementById('hub-stats');

    // Update counter in the header
    if (statsEl) {
      statsEl.innerHTML = courses.length > 0
        ? `<strong>${courses.length}</strong> course${courses.length !== 1 ? 's' : ''}`
        : 'No courses';
    }

    const sectionHeader = document.getElementById('hub-section-header');

    if (courses.length === 0) {
      grid.style.display = 'none';
      emptyState.style.display = 'flex';
      if (sectionHeader) sectionHeader.classList.add('hidden');
      return;
    }

    grid.style.display = 'grid';
    emptyState.style.display = 'none';
    if (sectionHeader) sectionHeader.classList.remove('hidden');
    grid.innerHTML = '';

    courses.forEach((course, index) => {
      const card = createCourseCard(course, index);
      grid.appendChild(card);
    });
  }

  /** Creates the DOM element for a course card */
  function createCourseCard(course, index) {
    const card = document.createElement('div');
    card.className = 'course-card';
    card.style.animationDelay = `${index * 0.04}s`;
    card.setAttribute('data-id', course.id);
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `Open course: ${course.name}`);

    // Count variations
    const varCount = course.courseData?.chapters?.[0]?.variations?.length || 0;
    const tacticCount = course.courseData?.chapters?.[0]?.variations?.filter(
      v => v.game?.isTactic === 1
    ).length || 0;

    // Cover image
    const coverHtml = course.coverImage
      ? `<img class="course-card-cover" src="${course.coverImage}" alt="${escapeHtml(course.name)}" loading="lazy">`
      : `<div class="course-card-cover-placeholder">♟</div>`;

    // Tactics badge
    const tacticBadge = tacticCount > 0
      ? `<div class="course-card-tactic-badge">♞ ${tacticCount} tactics</div>`
      : '';

    // Date added
    const dateAdded = course.addedAt
      ? new Date(course.addedAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
      : '';

    card.innerHTML = `
      ${coverHtml}
      ${tacticBadge}
      <button class="course-card-delete" data-id="${course.id}" title="Remove course" aria-label="Remove ${escapeHtml(course.name)}">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
          <path d="M1 1L11 11M11 1L1 11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
      </button>
      <div class="course-card-body">
        <div class="course-card-name">${escapeHtml(course.name)}</div>
        <div class="course-card-meta">
          <span class="course-card-meta-item">
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
              <path d="M6 1L6 6L9 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
              <circle cx="6" cy="6" r="5" stroke="currentColor" stroke-width="1.2"/>
            </svg>
            ${varCount} lines
          </span>
          ${dateAdded ? `<span class="course-card-meta-item">${dateAdded}</span>` : ''}
        </div>
      </div>
    `;

    // Event: open course
    card.addEventListener('click', (e) => {
      if (e.target.closest('.course-card-delete')) return;
      openCourse(course.id);
    });

    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!e.target.closest('.course-card-delete')) openCourse(course.id);
      }
    });

    // Event: delete course
    card.querySelector('.course-card-delete').addEventListener('click', (e) => {
      e.stopPropagation();
      deleteCourse(course.id, course.name);
    });

    return card;
  }

  // ============================================================
  // SECTION 4 — NAVIGATION TO VIEWER
  // ============================================================

  /** Opens a course in course-viewer.html */
  function openCourse(courseId) {
    window.location.href = `course-viewer.html?id=${courseId}`;
  }

  // ============================================================
  // SECTION 5 — COURSE DELETION
  // ============================================================

  /** Removes a course from IndexedDB with confirmation */
  async function deleteCourse(courseId, courseName) {
    if (!confirm(`Remove "${courseName}" from the library?\n\nThis action cannot be undone.`)) return;

    await window.ChessDB.deleteCourse(courseId);
    await renderLibrary();
    showToast(`"${courseName}" removed.`, 'info');
  }

  // ============================================================
  // SECTION 6 — UPLOAD MODAL
  // ============================================================

  /** Opens the upload modal */
  function openModal() {
    const overlay = document.getElementById('modal-overlay');
    overlay.classList.add('active');
    resetUploadState();
    document.getElementById('course-name-input').focus();
  }

  /** Closes the upload modal */
  function closeModal() {
    const overlay = document.getElementById('modal-overlay');
    overlay.classList.remove('active');
    resetUploadState();
  }

  /** Resets the upload form state */
  function resetUploadState() {
    uploadState.imageFile = null;
    uploadState.imageDataUrl = null;
    uploadState.pgnFile = null;
    uploadState.pgnText = null;

    const nameInput = document.getElementById('course-name-input');
    if (nameInput) nameInput.value = '';

    const imgPreview = document.getElementById('img-preview-wrap');
    if (imgPreview) imgPreview.classList.remove('visible');

    const imgDropZone = document.getElementById('img-drop-zone');
    if (imgDropZone) {
      imgDropZone.classList.remove('has-file');
      imgDropZone.querySelector('.drop-zone-filename').textContent = '';
    }

    const pgnDropZone = document.getElementById('pgn-drop-zone');
    if (pgnDropZone) {
      pgnDropZone.classList.remove('has-file');
      pgnDropZone.querySelector('.drop-zone-filename').textContent = '';
    }

    const progressWrap = document.getElementById('progress-wrap');
    if (progressWrap) progressWrap.classList.remove('visible');

    updateImportButton();
  }

  /** Updates the state of the import button */
  function updateImportButton() {
    const btn = document.getElementById('btn-import');
    if (!btn) return;
    const nameOk = (document.getElementById('course-name-input')?.value?.trim().length > 0);
    const pgnOk = !!uploadState.pgnText;
    btn.disabled = !(nameOk && pgnOk);
  }

  // ============================================================
  // SECTION 7 — FILE PROCESSING
  // ============================================================

  /** Processes the selected image file */
  function handleImageFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      showToast('Invalid file. Use JPG, PNG or WEBP.', 'error');
      return;
    }

    // Limit to 5MB
    if (file.size > 5 * 1024 * 1024) {
      showToast('Image too large. Maximum 5MB.', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      uploadState.imageFile = file;
      uploadState.imageDataUrl = e.target.result;

      // Update preview
      const imgEl = document.getElementById('img-preview');
      const wrapEl = document.getElementById('img-preview-wrap');
      imgEl.src = uploadState.imageDataUrl;
      wrapEl.classList.add('visible');

      // Update drop zone
      const dropZone = document.getElementById('img-drop-zone');
      dropZone.classList.add('has-file');
      dropZone.querySelector('.drop-zone-filename').textContent = file.name;
    };
    reader.readAsDataURL(file);
  }

  /** Processes the selected PGN file */
  function handlePGNFile(file) {
    if (!file || (!file.name.endsWith('.pgn') && file.type !== 'text/plain')) {
      showToast('Invalid file. Use a .pgn file', 'error');
      return;
    }

    // Limit to 50MB
    if (file.size > 50 * 1024 * 1024) {
      showToast('PGN file too large. Maximum 50MB.', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      uploadState.pgnFile = file;
      uploadState.pgnText = e.target.result;

      // Count games for preview
      let gameCount = 0;
      try {
        gameCount = PGNParser.countGames(uploadState.pgnText);
      } catch (err) { }

      // Update drop zone
      const dropZone = document.getElementById('pgn-drop-zone');
      dropZone.classList.add('has-file');
      dropZone.querySelector('.drop-zone-filename').textContent =
        `${file.name} (${gameCount} games detected)`;

      // Suggest course name from filename (if field empty)
      const nameInput = document.getElementById('course-name-input');
      if (nameInput && !nameInput.value.trim()) {
        nameInput.value = file.name
          .replace(/\.pgn$/i, '')
          .replace(/[-_]/g, ' ')
          .trim();
      }

      updateImportButton();
    };
    reader.readAsText(file, 'UTF-8');
  }

  // ============================================================
  // SECTION 8 — CONVERSION AND IMPORT
  // ============================================================

  /** Executes the import: converts PGN and saves the course */
  async function importCourse() {
    const courseName = document.getElementById('course-name-input').value.trim();
    if (!courseName) { showToast('Please enter a course name.', 'error'); return; }
    if (!uploadState.pgnText) { showToast('Please select a PGN file.', 'error'); return; }

    // Mostrar progresso
    const progressWrap = document.getElementById('progress-wrap');
    const progressFill = document.getElementById('progress-fill');
    const progressLabel = document.getElementById('progress-label');
    const importBtn = document.getElementById('btn-import');

    progressWrap.classList.add('visible');
    importBtn.disabled = true;
    importBtn.textContent = 'Processing...';

    try {
      // Use setTimeout to not block UI during conversion
      await new Promise(resolve => setTimeout(resolve, 50));

      progressFill.style.width = '20%';
      progressLabel.textContent = 'Converting PGN...';

      await new Promise(resolve => setTimeout(resolve, 30));

      // Get selected color
      const colorInput = document.querySelector('input[name="player-color"]:checked');
      const playerColor = colorInput ? colorInput.value : 'auto';

      // Async PGN parse with progress callback
      const courseData = await PGNParser.parse(uploadState.pgnText, courseName, playerColor, (current, total) => {
        const percent = Math.floor((current / total) * 60) + 20; // Progresso de 20% a 80%
        progressFill.style.width = `${percent}%`;
        progressLabel.textContent = `Analyzing variations: ${current}/${total}...`;
      });
      const varCount = courseData.chapters?.[0]?.variations?.length || 0;

      if (varCount === 0) {
        throw new Error('No variations found in PGN. Please check the file.');
      }

      progressFill.style.width = '80%';
      progressLabel.textContent = `${varCount} lines converted. Saving...`;

      await new Promise(resolve => setTimeout(resolve, 50));

      // Create course object
      const newCourse = {
        id: generateId(),
        name: courseName,
        coverImage: uploadState.imageDataUrl || null,
        courseData: courseData,
        addedAt: new Date().toISOString(),
        variationCount: varCount,
      };

      // Save to IndexedDB
      await window.ChessDB.saveCourse(newCourse);

      progressFill.style.width = '100%';
      progressLabel.textContent = 'Done!';

      await new Promise(resolve => setTimeout(resolve, 400));

      closeModal();
      renderLibrary();
      showToast(`"${courseName}" imported with ${varCount} lines.`, 'success');

    } catch (err) {
      console.error('[Hub] Import error:', err);
      showToast(`Error: ${err.message}`, 'error');
      progressWrap.classList.remove('visible');
      importBtn.disabled = false;
      importBtn.textContent = 'Import Course';
    }
  }

  // ============================================================
  // SECTION 9 — TOAST SYSTEM (NOTIFICATIONS)
  // ============================================================

  function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const icons = { success: '✓', error: '✕', info: '♟' };

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<span>${icons[type]}</span> ${escapeHtml(message)}`;
    container.appendChild(toast);

    setTimeout(() => toast.remove(), 3200);
  }

  // ============================================================
  // SECTION 10 — BACKUP AND RESTORE SYSTEM
  // ============================================================

  async function exportBackup() {
    try {
      const courses = await window.ChessDB.getAllCourses();
      if (courses.length === 0) {
        showToast('The library is empty. Nothing to back up.', 'info');
        return;
      }

      const backupData = JSON.stringify(courses);
      const blob = new Blob([backupData], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      
      const dateStr = new Date().toISOString().split('T')[0];
      const a = document.createElement('a');
      a.href = url;
      a.download = `chesshub-backup-${dateStr}.chesshub`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      showToast('Backup exported successfully!', 'success');
    } catch (err) {
      console.error('[Hub] exportBackup error:', err);
      showToast('Error exporting backup.', 'error');
    }
  }

  async function importBackup(file) {
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async function(e) {
      try {
        const courses = JSON.parse(e.target.result);
        if (!Array.isArray(courses)) throw new Error('Invalid format.');

        if (!confirm(`This will erase your current library and restore ${courses.length} course(s) from the backup.\nContinue?`)) {
          return;
        }

        await window.ChessDB.importCourses(courses);
        await renderLibrary();
        showToast(`Backup restored: ${courses.length} courses loaded.`, 'success');
      } catch (err) {
        console.error('[Hub] importBackup error:', err);
        showToast('Error reading backup file. It may be corrupted.', 'error');
      }
    };
    reader.readAsText(file);
  }

  // Make backup functions globally available for buttons
  window.exportBackup = exportBackup;
  window.triggerImportBackup = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.chesshub,.json';
    input.onchange = (e) => {
      const file = e.target.files[0];
      if (file) importBackup(file);
    };
    input.click();
  };

  // ============================================================
  // SECTION 11 — UTILITIES
  // ============================================================

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ============================================================
  // SECTION 12 — INITIALIZATION
  // Connect events when DOM is ready
  // ============================================================

  function init() {
    // Floating button (FAB) to open modal
    document.getElementById('fab-add')?.addEventListener('click', openModal);

    // CTA button in empty state
    document.getElementById('empty-cta')?.addEventListener('click', openModal);

    // Close modal
    document.getElementById('btn-cancel')?.addEventListener('click', closeModal);
    document.getElementById('modal-close-btn')?.addEventListener('click', closeModal);
    document.getElementById('modal-overlay')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-overlay') closeModal();
    });

    // Escape key closes modal
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });

    // --- Image drop zone ---
    setupDropZone(
      'img-drop-zone',
      'img-file-input',
      (file) => handleImageFile(file),
      'image/*'
    );

    // --- PGN drop zone ---
    setupDropZone(
      'pgn-drop-zone',
      'pgn-file-input',
      (file) => handlePGNFile(file),
      '.pgn,text/plain'
    );

    // Course name field
    document.getElementById('course-name-input')?.addEventListener('input', updateImportButton);

    // Player color selection
    document.querySelectorAll('.color-option').forEach(opt => {
      opt.addEventListener('click', () => {
        document.querySelectorAll('.color-option').forEach(o => {
          o.classList.remove('active');
          o.style.background = 'transparent';
          o.style.color = 'rgba(255,255,255,0.6)';
        });
        opt.classList.add('active');
        opt.style.background = 'rgba(255,255,255,0.1)';
        opt.style.color = '#fff';
        opt.querySelector('input').checked = true;
      });
    });

    // Initialize 'auto' color style
    const autoOpt = document.querySelector('.color-option[data-color="auto"]');
    if (autoOpt) {
      autoOpt.style.background = 'rgba(255,255,255,0.1)';
      autoOpt.style.color = '#fff';
    }

    // Support for pasting image (Ctrl+V) in modal
    document.addEventListener('paste', (e) => {
      const modal = document.getElementById('modal-overlay');
      if (!modal || !modal.classList.contains('active')) return; // Only if modal is open

      const items = (e.clipboardData || e.originalEvent.clipboardData).items;
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            handleImageFile(file);
            e.preventDefault();
            break;
          }
        }
      }
    });

    // Import button
    document.getElementById('btn-import')?.addEventListener('click', importCourse);

    // Initialize Onboarding
    setupOnboarding();

    // Render library
    renderLibrary();
  }

   /**
   * Configures a file drop zone with drag-and-drop and file input.
   */
  function setupDropZone(zoneId, inputId, handler, accept) {
    const zone = document.getElementById(zoneId);
    const input = document.getElementById(inputId);
    if (!zone || !input) return;

    if (accept) input.accept = accept;

    // Click on zone -> triggers file input
    zone.addEventListener('click', (e) => {
      if (e.target !== input) input.click();
    });

    // Input file change
    input.addEventListener('change', () => {
      if (input.files[0]) handler(input.files[0]);
    });

    // Drag over
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('drag-over');
    });

    zone.addEventListener('dragleave', () => {
      zone.classList.remove('drag-over');
    });

    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      const file = e.dataTransfer?.files?.[0];
      if (file) handler(file);
    });
  }

  /**
   * Manages the welcome modal display based on user preference.
   */
  function setupOnboarding() {
    const KEY = 'chess-hub-onboarding-dismissed';
    const overlay = document.getElementById('onboarding-overlay');
    const closeBtn = document.getElementById('onboarding-close-btn');
    const dismissChk = document.getElementById('onboarding-dismiss-chk');

    if (!overlay || !closeBtn || !dismissChk) return;

    // Check if user already dismissed onboarding
    const isDismissed = localStorage.getItem(KEY) === 'true';

    if (!isDismissed) {
      setTimeout(() => {
        overlay.classList.add('active');
      }, 600); // Small delay for visual effect after load
    }

    closeBtn.addEventListener('click', () => {
      if (dismissChk.checked) {
        localStorage.setItem(KEY, 'true');
      }
      overlay.classList.remove('active');
    });

    // Close when clicking outside (optional, but good UX)
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        if (dismissChk.checked) localStorage.setItem(KEY, 'true');
        overlay.classList.remove('active');
      }
    });
  }

  // Wait for DOM
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
