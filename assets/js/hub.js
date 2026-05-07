/**
 * ============================================================
 * MÓDULO: hub.js
 * FUNÇÃO: Lógica do Course Hub — gerencia a biblioteca de cursos,
 *         upload de arquivos, persistência no localStorage e
 *         navegação para o visualizador.
 *
 * DEPENDÊNCIAS: pgn-parser.js
 * ============================================================
 */

(function () {
  'use strict';

  // ============================================================
  // SEÇÃO 1 — ESTADO DA APLICAÇÃO
  // ============================================================

  /** Chave usada no localStorage para guardar todos os cursos */
  const STORAGE_KEY = 'chessable-hub-courses';

  /** Estado temporário do modal de upload */
  const uploadState = {
    imageFile: null,
    imageDataUrl: null,
    pgnFile: null,
    pgnText: null,
  };

  // ============================================================
  // SEÇÃO 2 — PERSISTÊNCIA (Movida para db.js)
  // ============================================================
  // As funções loadCourses e saveCourses foram substituídas pelas 
  // chamadas assíncronas ao ChessDB.

  /** Gera um ID único para um novo curso */
  function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // ============================================================
  // SEÇÃO 3 — RENDERIZAÇÃO DE CARDS
  // ============================================================

  /** Renderiza a biblioteca de cursos na tela */
  async function renderLibrary() {
    const courses = await window.ChessDB.getAllCourses();
    const grid = document.getElementById('hub-grid');
    const emptyState = document.getElementById('hub-empty');
    const statsEl = document.getElementById('hub-stats');

    // Atualizar contador no header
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

  /** Cria o elemento DOM de um card de curso */
  function createCourseCard(course, index) {
    const card = document.createElement('div');
    card.className = 'course-card';
    card.style.animationDelay = `${index * 0.04}s`;
    card.setAttribute('data-id', course.id);
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', `Open course: ${course.name}`);

    // Contar variações
    const varCount = course.courseData?.chapters?.[0]?.variations?.length || 0;
    const tacticCount = course.courseData?.chapters?.[0]?.variations?.filter(
      v => v.game?.isTactic === 1
    ).length || 0;

    // Imagem de capa
    const coverHtml = course.coverImage
      ? `<img class="course-card-cover" src="${course.coverImage}" alt="${escapeHtml(course.name)}" loading="lazy">`
      : `<div class="course-card-cover-placeholder">♟</div>`;

    // Badge de táticas
    const tacticBadge = tacticCount > 0
      ? `<div class="course-card-tactic-badge">♞ ${tacticCount} tactics</div>`
      : '';

    // Data de adição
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

    // Evento: abrir curso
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

    // Evento: deletar curso
    card.querySelector('.course-card-delete').addEventListener('click', (e) => {
      e.stopPropagation();
      deleteCourse(course.id, course.name);
    });

    return card;
  }

  // ============================================================
  // SEÇÃO 4 — NAVEGAÇÃO PARA O VISUALIZADOR
  // ============================================================

  /** Abre um curso no course-viewer.html */
  function openCourse(courseId) {
    window.location.href = `course-viewer.html?id=${courseId}`;
  }

  // ============================================================
  // SEÇÃO 5 — DELEÇÃO DE CURSOS
  // ============================================================

  /** Remove um curso do IndexedDB com confirmação */
  async function deleteCourse(courseId, courseName) {
    if (!confirm(`Remove "${courseName}" from the library?\n\nThis action cannot be undone.`)) return;

    await window.ChessDB.deleteCourse(courseId);
    await renderLibrary();
    showToast(`"${courseName}" removed.`, 'info');
  }

  // ============================================================
  // SEÇÃO 6 — MODAL DE UPLOAD
  // ============================================================

  /** Abre o modal de upload */
  function openModal() {
    const overlay = document.getElementById('modal-overlay');
    overlay.classList.add('active');
    resetUploadState();
    document.getElementById('course-name-input').focus();
  }

  /** Fecha o modal de upload */
  function closeModal() {
    const overlay = document.getElementById('modal-overlay');
    overlay.classList.remove('active');
    resetUploadState();
  }

  /** Reseta o estado do formulário de upload */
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

  /** Atualiza o estado do botão de importar */
  function updateImportButton() {
    const btn = document.getElementById('btn-import');
    if (!btn) return;
    const nameOk = (document.getElementById('course-name-input')?.value?.trim().length > 0);
    const pgnOk = !!uploadState.pgnText;
    btn.disabled = !(nameOk && pgnOk);
  }

  // ============================================================
  // SEÇÃO 7 — PROCESSAMENTO DE ARQUIVOS
  // ============================================================

  /** Processa o arquivo de imagem selecionado */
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

      // Atualizar preview
      const imgEl = document.getElementById('img-preview');
      const wrapEl = document.getElementById('img-preview-wrap');
      imgEl.src = uploadState.imageDataUrl;
      wrapEl.classList.add('visible');

      // Atualizar drop zone
      const dropZone = document.getElementById('img-drop-zone');
      dropZone.classList.add('has-file');
      dropZone.querySelector('.drop-zone-filename').textContent = file.name;
    };
    reader.readAsDataURL(file);
  }

  /** Processa o arquivo PGN selecionado */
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

      // Contar partidas para preview
      let gameCount = 0;
      try {
        gameCount = PGNParser.countGames(uploadState.pgnText);
      } catch (err) { }

      // Atualizar drop zone
      const dropZone = document.getElementById('pgn-drop-zone');
      dropZone.classList.add('has-file');
      dropZone.querySelector('.drop-zone-filename').textContent =
        `${file.name} (${gameCount} games detected)`;

      // Sugerir nome do curso pelo nome do arquivo (se campo vazio)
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
  // SEÇÃO 8 — CONVERSÃO E IMPORTAÇÃO
  // ============================================================

  /** Executa a importação: converte o PGN e salva o curso */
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
      // Usar setTimeout para não bloquear a UI durante a conversão
      await new Promise(resolve => setTimeout(resolve, 50));

      progressFill.style.width = '20%';
      progressLabel.textContent = 'Converting PGN...';

      await new Promise(resolve => setTimeout(resolve, 30));

      // Pegar cor selecionada
      const colorInput = document.querySelector('input[name="player-color"]:checked');
      const playerColor = colorInput ? colorInput.value : 'auto';

      // Parsear PGN assíncrono com callback de progresso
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

      // Criar objeto do curso
      const newCourse = {
        id: generateId(),
        name: courseName,
        coverImage: uploadState.imageDataUrl || null,
        courseData: courseData,
        addedAt: new Date().toISOString(),
        variationCount: varCount,
      };

      // Salvar no IndexedDB
      await window.ChessDB.saveCourse(newCourse);

      progressFill.style.width = '100%';
      progressLabel.textContent = 'Done!';

      await new Promise(resolve => setTimeout(resolve, 400));

      closeModal();
      renderLibrary();
      showToast(`"${courseName}" imported with ${varCount} lines.`, 'success');

    } catch (err) {
      console.error('[Hub] Erro na importação:', err);
      showToast(`Erro: ${err.message}`, 'error');
      progressWrap.classList.remove('visible');
      importBtn.disabled = false;
      importBtn.textContent = 'Import Course';
    }
  }

  // ============================================================
  // SEÇÃO 9 — SISTEMA DE TOASTS (NOTIFICAÇÕES)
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
  // SEÇÃO 11 — SISTEMA DE BACKUP E RESTAURAÇÃO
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
      console.error('[Hub] Erro no exportBackup:', err);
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
        console.error('[Hub] Erro no importBackup:', err);
        showToast('Error reading backup file. It may be corrupted.', 'error');
      }
    };
    reader.readAsText(file);
  }

  // Tornar funções de backup disponíveis no escopo global para botões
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
  // SEÇÃO 10 — UTILITÁRIOS
  // ============================================================

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ============================================================
  // SEÇÃO 11 — INICIALIZAÇÃO
  // Conectar eventos quando o DOM estiver pronto
  // ============================================================

  function init() {
    // Botão flutuante (FAB) para abrir modal
    document.getElementById('fab-add')?.addEventListener('click', openModal);

    // Botão CTA no estado vazio
    document.getElementById('empty-cta')?.addEventListener('click', openModal);

    // Fechar modal
    document.getElementById('btn-cancel')?.addEventListener('click', closeModal);
    document.getElementById('modal-close-btn')?.addEventListener('click', closeModal);
    document.getElementById('modal-overlay')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-overlay') closeModal();
    });

    // Tecla Escape fecha o modal
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });

    // --- Drop zone de imagem ---
    setupDropZone(
      'img-drop-zone',
      'img-file-input',
      (file) => handleImageFile(file),
      'image/*'
    );

    // --- Drop zone de PGN ---
    setupDropZone(
      'pgn-drop-zone',
      'pgn-file-input',
      (file) => handlePGNFile(file),
      '.pgn,text/plain'
    );

    // Campo de nome do curso
    document.getElementById('course-name-input')?.addEventListener('input', updateImportButton);

    // Seleção de cor do jogador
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

    // Inicializar estilo da cor 'auto'
    const autoOpt = document.querySelector('.color-option[data-color="auto"]');
    if (autoOpt) {
      autoOpt.style.background = 'rgba(255,255,255,0.1)';
      autoOpt.style.color = '#fff';
    }

    // Suporte para colar imagem (Ctrl+V) no modal
    document.addEventListener('paste', (e) => {
      const modal = document.getElementById('modal-overlay');
      if (!modal || !modal.classList.contains('active')) return; // Apenas se o modal estiver aberto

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

    // Botão de importar
    document.getElementById('btn-import')?.addEventListener('click', importCourse);

    // Inicializar Onboarding
    setupOnboarding();

    // Renderizar biblioteca
    renderLibrary();
  }

  /**
   * Configura uma drop zone de arquivo com drag-and-drop e input file.
   */
  function setupDropZone(zoneId, inputId, handler, accept) {
    const zone = document.getElementById(zoneId);
    const input = document.getElementById(inputId);
    if (!zone || !input) return;

    if (accept) input.accept = accept;

    // Clique na zona → aciona o input file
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
   * Gerencia a exibição do modal de boas-vindas baseado na preferência do usuário.
   */
  function setupOnboarding() {
    const KEY = 'chess-hub-onboarding-dismissed';
    const overlay = document.getElementById('onboarding-overlay');
    const closeBtn = document.getElementById('onboarding-close-btn');
    const dismissChk = document.getElementById('onboarding-dismiss-chk');

    if (!overlay || !closeBtn || !dismissChk) return;

    // Verificar se o usuário já desativou o onboarding
    const isDismissed = localStorage.getItem(KEY) === 'true';

    if (!isDismissed) {
      setTimeout(() => {
        overlay.classList.add('active');
      }, 600); // Pequeno delay para efeito visual após o load
    }

    closeBtn.addEventListener('click', () => {
      if (dismissChk.checked) {
        localStorage.setItem(KEY, 'true');
      }
      overlay.classList.remove('active');
    });

    // Fechar ao clicar fora (opcional, mas bom UX)
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        if (dismissChk.checked) localStorage.setItem(KEY, 'true');
        overlay.classList.remove('active');
      }
    });
  }

  // Aguardar o DOM
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
