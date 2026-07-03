/* ===== Nalar — Chat Page ===== */

const state = {
  documents: [],
  activeDocId: null,
  sessionId: null,
  isLoading: false,
  logEntries: [],
};

/* ── Marked.js config ── */
marked.use({ gfm: true, breaks: true });

/* ── Init ── */
document.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(window.location.search);
  state.sessionId = params.get('session');
  if (params.get('doc_id')) state.activeDocId = params.get('doc_id');

  loadDocuments();
  loadMessages();   // restore chat history from MongoDB
  loadLog();
  initPanelResize();
});

/* ══════════════════════════════════════
   CHAT HISTORY (restore from MongoDB)
══════════════════════════════════════ */
async function loadMessages() {
  if (!state.sessionId) return;
  try {
    const res = await fetch(`/api/sessions/${state.sessionId}/messages`);
    if (!res.ok) return;
    const messages = await res.json();
    if (!messages.length) return;

    hideWelcome();
    for (const msg of messages) {
      if (msg.role === 'user') {
        appendBubble('user', msg.content);
      } else {
        appendHistoryAI(msg.content, msg.sources);
      }
    }
    scrollChat();
  } catch { /* server offline */ }
}

function appendHistoryAI(content, sources) {
  const container = document.getElementById('chat-messages');
  const wrap = document.createElement('div');
  wrap.className = 'chat-wrap';
  const citationHtml = sources?.length ? buildCitationHtml(sources) : '';
  wrap.innerHTML = `
    <div class="msg-ai-doc">
      <div class="ai-doc-header">
        <div class="ai-avatar">
          <svg class="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
              d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/>
          </svg>
        </div>
        <span class="ai-doc-name">Nalar AI</span>
      </div>
      <div class="ai-doc-body prose">${marked.parse(content)}</div>
      ${citationHtml ? `<div class="ai-doc-citation">${citationHtml}</div>` : ''}
    </div>`;
  container.appendChild(wrap);
}

/* ══════════════════════════════════════
   UPLOAD
══════════════════════════════════════ */
async function handleFileUpload(event) {
  const files = Array.from(event.target.files);
  if (!files.length) return;
  for (const file of files) await uploadFile(file);
  event.target.value = '';
}

async function uploadFile(file) {
  const tempId = 'up-' + Date.now();
  addSourceSkeleton(tempId, file.name);
  showToast('', `Mengindeks "${truncate(file.name, 28)}"...`);

  const formData = new FormData();
  formData.append('file', file);
  if (state.sessionId) formData.append('session_id', state.sessionId);

  try {
    const res = await fetch('/api/upload', { method: 'POST', body: formData });
    const data = await res.json();
    removeElement('source-' + tempId);

    if (!res.ok) {
      showToast('', data.error || 'Upload gagal', 3500);
      return;
    }

    addSourceItem(data);
    state.documents.push(data);
    updateCounts();

    if (state.documents.length === 1) {
      const saved = state.sessionId && localStorage.getItem('nb_title_' + state.sessionId);
      document.getElementById('notebook-title').textContent =
        saved || data.name.replace(/\.[^/.]+$/, '');
    }

    showToast('', `"${truncate(data.name, 24)}" siap digunakan`, 3000);

    if (data.summary) {
      renderAutoSummary(data.name, data.summary);
    }

    // Tambah doc log entry ke Knowledge Log panel
    if (data.summary || (data.entities && Object.keys(data.entities).length)) {
      addDocLogEntry({
        question: data.name,
        answer: `Dokumen **${data.name}** berhasil diindeks.${data.summary ? '\n\n**Ringkasan:**\n' + data.summary : ''}`,
        timestamp: data.uploaded_at || new Date().toISOString(),
        chunks: [],
        log_type: 'document',
      });
    }
  } catch {
    removeElement('source-' + tempId);
    showToast('', 'Koneksi ke server gagal', 3500);
  }
}

/* ══════════════════════════════════════
   DOCUMENT LIST
══════════════════════════════════════ */
async function loadDocuments() {
  try {
    const url = '/api/documents' + (state.sessionId ? `?session_id=${state.sessionId}` : '');
    const res = await fetch(url);
    if (!res.ok) return;
    const docs = await res.json();
    state.documents = docs;
    docs.forEach(d => addSourceItem(d));
    updateCounts();

    if (state.activeDocId) {
      const el = document.getElementById('source-' + state.activeDocId);
      if (el) el.classList.add('active');
    }

    if (docs.length > 0) {
      const saved = state.sessionId && localStorage.getItem('nb_title_' + state.sessionId);
      const fallback = docs[0].name.replace(/\.[^/.]+$/, '');
      document.getElementById('notebook-title').textContent = saved || fallback;
    }
  } catch { /* server offline */ }
}

function addSourceItem(doc) {
  const el = document.getElementById('source-empty');
  if (el) el.remove();

  const list = document.getElementById('source-list');
  const div = document.createElement('div');
  div.className = 'source-item';
  div.id = 'source-' + doc.id;
  div.onclick = () => selectSource(doc.id);

  const isPdf = doc.name.toLowerCase().endsWith('.pdf');

  div.innerHTML = `
    <div class="src-icon">${isPdf ? '📄' : '📝'}</div>
    <div class="src-info">
      <div class="src-name">${escapeHtml(doc.name)}</div>
      <div class="src-meta">${formatSize(doc.size)} · ${formatDate(doc.uploaded_at)}</div>
    </div>
    <div class="src-actions">
      <button class="btn-view" title="Buka ${isPdf ? 'PDF' : 'file'}">
        <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
            d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
            d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
        </svg>
      </button>
      <div class="w-px h-3 bg-black/10"></div>
      <button class="btn-del" title="Hapus">
        <svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12"/>
        </svg>
      </button>
    </div>
  `;

  div.querySelector('.btn-view').addEventListener('click', e => {
    e.stopPropagation();
    openPdfViewer(doc.id, doc.name, null);
  });
  div.querySelector('.btn-del').addEventListener('click', e => deleteSource(doc.id, e));

  list.appendChild(div);
}

function addSourceSkeleton(tempId, name) {
  const el = document.getElementById('source-empty');
  if (el) el.remove();

  const list = document.getElementById('source-list');
  const div = document.createElement('div');
  div.className = 'upload-card';
  div.id = 'source-' + tempId;

  div.innerHTML = `
    <div class="upload-card-top">
      <div class="upload-icon">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="upload-spin">
          <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
          <polyline points="17 8 12 3 7 8"/>
          <line x1="12" y1="3" x2="12" y2="15"/>
        </svg>
      </div>
      <div class="upload-info">
        <div class="upload-name">${escapeHtml(truncate(name, 24))}</div>
        <div class="upload-status">
          <span class="upload-dot"></span>
          <span class="upload-dot"></span>
          <span class="upload-dot"></span>
          Mengindeks dokumen
        </div>
      </div>
    </div>
    <div class="upload-progress-track">
      <div class="upload-progress-bar"></div>
    </div>
  `;

  list.appendChild(div);
}

async function deleteSource(docId, event) {
  event.stopPropagation();
  try {
    const res = await fetch(`/api/documents/${docId}`, { method: 'DELETE' });
    if (res.ok) {
      removeElement('source-' + docId);
      state.documents = state.documents.filter(d => d.id !== docId);
      if (state.activeDocId === docId) state.activeDocId = null;
      updateCounts();
      if (state.documents.length === 0) restoreSourceEmpty();
      showToast('', 'Sumber dihapus', 2500);
    }
  } catch {
    showToast('', 'Gagal menghapus sumber', 2500);
  }
}

function selectSource(docId) {
  document.querySelectorAll('.source-item').forEach(el => el.classList.remove('active'));
  const el = document.getElementById('source-' + docId);
  if (el) el.classList.add('active');
  state.activeDocId = (state.activeDocId === docId) ? null : docId;
  if (state.activeDocId === null) {
    document.querySelectorAll('.source-item').forEach(el => el.classList.remove('active'));
  }
  updateSourceBadge();
}

/* ══════════════════════════════════════
   CHAT — Streaming
══════════════════════════════════════ */
async function sendMessage() {
  const input = document.getElementById('chat-input');
  const query = input.value.trim();
  if (!query || state.isLoading) return;

  hideWelcome();
  appendBubble('user', query);
  input.value = '';
  autoResize(input);
  setLoading(true);

  const { contentEl, citationEl, cursorEl } = appendAIContainer();

  try {
    const res = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, doc_id: state.activeDocId, session_id: state.sessionId }),
    });

    if (!res.ok) {
      const data = await res.json();
      contentEl.innerHTML = `<p class="text-red-500">${escapeHtml(data.error || 'Terjadi kesalahan.')}</p>`;
      cursorEl.remove();
      setLoading(false);
      return;
    }

    setLoading(false); // hide "Menganalisis..." once stream begins

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    let mdBuf  = '';
    let renderPending = false;

    const scheduleRender = () => {
      if (!renderPending) {
        renderPending = true;
        requestAnimationFrame(() => {
          contentEl.innerHTML = marked.parse(mdBuf);
          scrollChat();
          renderPending = false;
        });
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      sseBuf += decoder.decode(value, { stream: true });
      const lines = sseBuf.split('\n');
      sseBuf = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        try {
          const evt = JSON.parse(line.slice(6));
          if (evt.token) {
            mdBuf += evt.token;
            scheduleRender();
          } else if (evt.done) {
            contentEl.innerHTML = marked.parse(mdBuf); // final render
            cursorEl.remove();
            if (evt.sources?.length) {
              citationEl.innerHTML = buildCitationHtml(evt.sources);
              citationEl.classList.remove('hidden');
            }
            addLogEntry({ question: query, answer: mdBuf, timestamp: new Date().toISOString(), chunks: evt.chunks || [], log_type: 'qa' });
            scrollChat();
          } else if (evt.error) {
            contentEl.innerHTML = `<p class="text-red-500">${escapeHtml(evt.error)}</p>`;
            cursorEl.remove();
          }
        } catch { /* skip malformed SSE lines */ }
      }
    }
  } catch {
    contentEl.innerHTML = '<p>Tidak dapat terhubung ke server. Pastikan Flask sudah berjalan.</p>';
    cursorEl.remove();
    setLoading(false);
  }
}

function appendAIContainer() {
  const container = document.getElementById('chat-messages');
  const uid = 'ai-' + Date.now();
  const wrap = document.createElement('div');
  wrap.className = 'chat-wrap';
  wrap.innerHTML = `
    <div class="msg-ai-doc">
      <div class="ai-doc-header">
        <div class="ai-avatar">
          <svg class="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
              d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/>
          </svg>
        </div>
        <span class="ai-doc-name">Nalar AI</span>
        <span class="stream-cursor" id="cursor-${uid}"></span>
      </div>
      <div class="ai-doc-body prose" id="content-${uid}"></div>
      <div class="ai-doc-citation hidden" id="citation-${uid}"></div>
    </div>`;
  container.appendChild(wrap);
  scrollChat();
  return {
    wrap,
    contentEl:  document.getElementById(`content-${uid}`),
    citationEl: document.getElementById(`citation-${uid}`),
    cursorEl:   document.getElementById(`cursor-${uid}`),
  };
}

function buildCitationHtml(sources) {
  const id = 'cit-' + Date.now();
  const items = sources.map((s, i) => {
    const text   = typeof s === 'string' ? s : (s.text || '');
    const doc    = typeof s === 'object' && s.doc    ? s.doc    : null;
    const doc_id = typeof s === 'object' && s.doc_id ? s.doc_id : null;
    const clickable = doc_id ? 'cit-item-link' : '';
    return `
    <div class="cit-item ${clickable}"
      ${doc_id ? `data-cit-docid="${escapeHtml(doc_id)}" data-cit-docname="${escapeHtml(doc || '')}" data-cit-text="${escapeHtml(text)}"` : ''}>
      <span class="cit-idx">${i + 1}</span>
      <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:2px">
        ${doc ? `<span class="cit-doc">${escapeHtml(doc)}</span>` : ''}
        <span class="cit-text">${escapeHtml(text)}</span>
        ${doc_id ? '<span class="cit-open-hint">Klik untuk buka →</span>' : ''}
      </div>
    </div>`;
  }).join('');
  return `
    <div class="citation">
      <button class="cit-toggle" onclick="toggleCitation('${id}')">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 18l6-6-6-6"/>
        </svg>
        <span>${sources.length} kutipan relevan ditemukan</span>
      </button>
      <div class="cit-body" id="${id}" style="display:none">${items}</div>
    </div>`;
}

// Delegated click: kutipan yang punya doc_id bisa buka PDF viewer
document.addEventListener('click', e => {
  const item = e.target.closest('[data-cit-docid]');
  if (item) openPdfViewer(item.dataset.citDocid, item.dataset.citDocname, item.dataset.citText);
});

function toggleCitation(id) {
  const body = document.getElementById(id);
  const btn  = body.previousElementSibling;
  const icon = btn.querySelector('svg');
  const open = body.style.display === 'none';
  body.style.display = open ? 'flex' : 'none';
  icon.style.transform = open ? 'rotate(90deg)' : '';
}

function appendBubble(role, text) {
  const container = document.getElementById('chat-messages');
  const wrap = document.createElement('div');
  wrap.className = 'chat-wrap';
  wrap.innerHTML = `
    <div class="msg-user">
      <div class="bubble">${escapeHtml(text)}</div>
    </div>`;
  container.appendChild(wrap);
  scrollChat();
}


function renderAutoSummary(filename, summary) {
  hideWelcome();
  const container = document.getElementById('chat-messages');
  const wrap = document.createElement('div');
  wrap.className = 'chat-wrap';
  wrap.innerHTML = `
    <div class="msg-ai-doc">
      <div class="ai-doc-header">
        <div class="ai-avatar">
          <svg class="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
              d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
          </svg>
        </div>
        <span class="ai-doc-name">Ringkasan Eksekutif</span>
        <span class="summary-badge ml-1">✓ ${escapeHtml(filename)}</span>
      </div>
      <div class="ai-doc-body prose">${marked.parse(summary)}</div>
    </div>`;
  container.appendChild(wrap);
  scrollChat();
}

/* ══════════════════════════════════════
   KNOWLEDGE LOG
══════════════════════════════════════ */
async function loadLog() {
  try {
    const url = '/api/log' + (state.sessionId ? `?session_id=${state.sessionId}` : '');
    const res = await fetch(url);
    if (!res.ok) return;
    const logs = await res.json();
    state.logEntries = logs;
    logs.slice().reverse().forEach(entry => renderLogItem(entry));
    updateCounts();
  } catch { /* server offline */ }
}

function _buildLogDiv(entry) {
  const div = document.createElement('div');
  const isDoc = entry.log_type === 'document';
  div.className = 'log-item' + (isDoc ? ' log-item-doc' : '');
  div.dataset.question  = entry.question;
  div.dataset.answer    = entry.answer || '';
  div.dataset.timestamp = entry.timestamp || '';
  div.dataset.chunks    = JSON.stringify(entry.chunks || []);
  div.dataset.logType   = entry.log_type || 'qa';
  div.onclick = () => openLogModal(
    div.dataset.question, div.dataset.answer, div.dataset.timestamp,
    JSON.parse(div.dataset.chunks), div.dataset.logType
  );

  const preview = (entry.answer || '')
    .replace(/#{1,6}\s/g, '')
    .replace(/\*{1,2}([^*]+)\*{1,2}/g, '$1')
    .replace(/`[^`]+`/g, '')
    .replace(/\n+/g, ' ')
    .trim();

  div.innerHTML = isDoc ? `
    <div class="flex items-center gap-1.5 mb-1">
      <span class="log-type-badge">📄 Dokumen</span>
    </div>
    <div class="log-q">${escapeHtml(entry.question)}</div>
    <div class="log-a">${escapeHtml(preview.slice(0, 80))}</div>
    <div class="flex items-center justify-between mt-2">
      <span class="log-time">${formatDate(entry.timestamp)}</span>
      <span class="text-[10px] text-[#1A73E8] font-medium opacity-0 group-hover:opacity-100 transition-opacity">Lihat →</span>
    </div>` : `
    <div class="log-q">${escapeHtml(entry.question)}</div>
    <div class="log-a">${escapeHtml(preview)}</div>
    <div class="flex items-center justify-between mt-2">
      <span class="log-time">${formatDate(entry.timestamp)}</span>
      <span class="text-[10px] text-[#1A73E8] font-medium opacity-0 group-hover:opacity-100 transition-opacity">Lihat →</span>
    </div>`;
  div.classList.add('group');
  return div;
}

function addLogEntry(entry) {
  state.logEntries.push(entry);
  const empty = document.getElementById('log-empty');
  if (empty) empty.remove();
  const list = document.getElementById('log-list');
  list.prepend(_buildLogDiv(entry));
  updateCounts();
}

function addDocLogEntry(entry) {
  state.logEntries.push(entry);
  const empty = document.getElementById('log-empty');
  if (empty) empty.remove();
  document.getElementById('log-list').prepend(_buildLogDiv(entry));
  updateCounts();
}

function renderLogItem(entry) {
  const empty = document.getElementById('log-empty');
  if (empty) empty.remove();
  document.getElementById('log-list').appendChild(_buildLogDiv(entry));
}

async function clearLog() {
  if (!state.logEntries.length) return;
  const result = await Swal.fire({
    title: 'Bersihkan riwayat?',
    text: 'Semua Q&A di sesi ini akan dihapus permanen.',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: 'Bersihkan',
    cancelButtonText: 'Batal',
    confirmButtonColor: '#D93025',
    cancelButtonColor: '#374151',
    background: '#1E2332',
    color: '#e8eaed',
    iconColor: '#F59E0B',
  });
  if (!result.isConfirmed) return;
  try {
    const url = '/api/log' + (state.sessionId ? `?session_id=${state.sessionId}` : '');
    await fetch(url, { method: 'DELETE' });
  } catch { /* offline, tetap bersihkan UI */ }
  state.logEntries = [];
  document.getElementById('log-list').innerHTML = '';
  restoreLogEmpty();
  updateCounts();
}

/* ── Log Modal ── */
function openLogModal(question, answer, timestamp, chunks, logType) {
  const isDoc = logType === 'document';

  document.getElementById('modal-q-label').textContent = isDoc ? 'Dokumen' : 'Pertanyaan';
  document.getElementById('modal-question').textContent = question;
  document.getElementById('modal-a-label').textContent  = isDoc ? 'Metadata & Ringkasan' : 'Jawaban Nalar AI';
  document.getElementById('modal-answer').innerHTML = marked.parse(answer || '');
  document.getElementById('modal-time').textContent =
    timestamp ? new Date(timestamp).toLocaleString('id-ID', {
      day: 'numeric', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }) : '';

  // Tampilkan chunks (hanya untuk QA, bukan document log)
  const chunksEl = document.getElementById('modal-chunks');
  if (!isDoc && chunks && chunks.length) {
    chunksEl.innerHTML = `
      <div class="modal-chunks-header">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>
        </svg>
        Konteks yang dikirim ke AI (${chunks.length} bagian)
      </div>` +
      chunks.map((c, i) => `
        <div class="modal-chunk-item">
          <span class="modal-chunk-idx">${i + 1}</span>
          <p class="modal-chunk-text">${escapeHtml(c.slice(0, 350))}${c.length > 350 ? '…' : ''}</p>
        </div>`).join('');
    chunksEl.style.display = 'block';
  } else {
    chunksEl.style.display = 'none';
  }

  document.getElementById('log-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeLogModal() {
  document.getElementById('log-modal').classList.add('hidden');
  document.body.style.overflow = '';
}

// Tutup modal dengan Escape
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeLogModal();
});

/* ══════════════════════════════════════
   PANEL COLLAPSE + MOBILE DRAWER
══════════════════════════════════════ */
function isMobile() { return window.innerWidth < 1024; }

function closeAllPanels() {
  ['left', 'right'].forEach(s => {
    document.getElementById(s + '-panel').classList.remove('mobile-open');
  });
  const bd = document.getElementById('panel-backdrop');
  if (bd) bd.classList.remove('visible');
}

window.addEventListener('resize', () => { if (!isMobile()) closeAllPanels(); });

function togglePanel(side) {
  if (isMobile()) {
    const panel    = document.getElementById(side + '-panel');
    const backdrop = document.getElementById('panel-backdrop');
    const other    = side === 'left' ? 'right' : 'left';
    const isOpen   = panel.classList.contains('mobile-open');
    document.getElementById(other + '-panel').classList.remove('mobile-open');
    if (isOpen) {
      panel.classList.remove('mobile-open');
      if (backdrop) backdrop.classList.remove('visible');
    } else {
      panel.classList.add('mobile-open');
      if (backdrop) backdrop.classList.add('visible');
    }
    return;
  }
  // Desktop behavior
  const panel   = document.getElementById(side + '-panel');
  const restore = document.getElementById(side + '-restore');
  const handle  = document.getElementById(side + '-resize');
  const isCollapsed = panel.classList.contains('collapsed');
  if (isCollapsed) {
    panel.classList.remove('collapsed');
    restore.classList.add('hidden');
    if (handle) handle.classList.remove('hidden-handle');
  } else {
    panel.classList.add('collapsed');
    restore.classList.remove('hidden');
    if (handle) handle.classList.add('hidden-handle');
  }
}

/* ══════════════════════════════════════
   PANEL RESIZE
══════════════════════════════════════ */
function initPanelResize() {
  const PANEL_MIN  = 180;   // px — batas minimum lebar panel samping
  const PANEL_MAX  = 480;   // px — batas maksimum lebar panel samping
  const MIDDLE_MIN = 300;   // px — lebar minimum panel tengah (Chat)
  const HANDLE_W   = 14;    // px — lebar satu handle
  const PADDING    = 24;    // px — padding kiri + kanan main container

  function makeResizable(handleId, panelId, direction) {
    const handle = document.getElementById(handleId);
    const panel  = document.getElementById(panelId);
    if (!handle || !panel) return;

    let startX = 0;
    let startW = 0;

    handle.addEventListener('mousedown', e => {
      e.preventDefault();
      startX = e.clientX;
      startW = panel.getBoundingClientRect().width;

      handle.classList.add('dragging');
      document.body.style.cursor    = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = e => {
        const delta = direction * (e.clientX - startX);

        // Hitung ruang tersisa agar panel tengah tidak lebih kecil dari MIDDLE_MIN
        const main    = document.getElementById('main-panels');
        const mainW   = main ? main.getBoundingClientRect().width : 9999;
        const otherId = panelId === 'left-panel' ? 'right-panel' : 'left-panel';
        const otherEl = document.getElementById(otherId);
        const otherW  = (otherEl && !otherEl.classList.contains('collapsed'))
          ? otherEl.getBoundingClientRect().width : 0;

        const maxByMiddle = mainW - otherW - MIDDLE_MIN - (HANDLE_W * 2) - PADDING;
        const clampedMax  = Math.min(PANEL_MAX, Math.max(0, maxByMiddle));
        const newW        = Math.max(PANEL_MIN, Math.min(clampedMax, startW + delta));

        panel.style.width    = newW + 'px';
        panel.style.minWidth = newW + 'px';
        panel.style.maxWidth = newW + 'px';
      };

      const onUp = () => {
        handle.classList.remove('dragging');
        document.body.style.cursor    = '';
        document.body.style.userSelect = '';
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    // Tooltip lebar panel saat hover
    handle.addEventListener('mouseenter', () => {
      const w = Math.round(panel.getBoundingClientRect().width);
      handle.title = `${w}px  (min ${PANEL_MIN}px / maks ${PANEL_MAX}px)`;
    });
  }

  makeResizable('left-resize',  'left-panel',  +1);
  makeResizable('right-resize', 'right-panel', -1);
}

/* ══════════════════════════════════════
   UI HELPERS
══════════════════════════════════════ */
function setLoading(val) {
  state.isLoading = val;
  const status = document.getElementById('ai-status');
  const btn = document.getElementById('btn-send');
  status.classList.toggle('hidden', !val);
  status.classList.toggle('flex', val);
  btn.disabled = val;
}

function hideWelcome() {
  const el = document.getElementById('welcome-msg');
  if (el) el.remove();
}

function restoreSourceEmpty() {
  const list = document.getElementById('source-list');
  if (document.getElementById('source-empty')) return;
  const div = document.createElement('div');
  div.id = 'source-empty';
  div.className = 'flex flex-col items-center justify-center py-12 px-4 text-center';
  div.innerHTML = `
    <div class="w-12 h-12 rounded-xl bg-white/[0.04] flex items-center justify-center mb-3">
      <svg class="w-6 h-6 text-[#9aa0a6]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"
          d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z"/>
      </svg>
    </div>
    <p class="text-[#9aa0a6] text-xs leading-relaxed">Sumber yang telah disimpan akan muncul di sini</p>`;
  list.appendChild(div);
}

function restoreLogEmpty() {
  const list = document.getElementById('log-list');
  if (document.getElementById('log-empty')) return;
  const div = document.createElement('div');
  div.id = 'log-empty';
  div.className = 'flex flex-col items-center justify-center py-12 px-4 text-center';
  div.innerHTML = `
    <div class="w-12 h-12 rounded-xl bg-white/[0.04] flex items-center justify-center mb-3">
      <svg class="w-6 h-6 text-[#9aa0a6]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"
          d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/>
      </svg>
    </div>
    <p class="text-[#9aa0a6] text-xs">Riwayat Q&A akan tersimpan di sini</p>`;
  list.appendChild(div);
}

function updateCounts() {
  document.getElementById('doc-count').textContent = state.documents.length;
  document.getElementById('qa-count').textContent = state.logEntries.length;
  updateSourceBadge();
}

function updateSourceBadge() {
  const badge = document.getElementById('source-count-badge');
  if (!badge) return;
  const total = state.documents.length;
  const active = state.activeDocId ? 1 : total;
  badge.textContent = total === 0 ? '0 sumber'
    : state.activeDocId ? '1 sumber aktif'
    : `${total} sumber`;
}

function scrollChat() {
  const c = document.getElementById('chat-messages');
  c.scrollTop = c.scrollHeight;
}

function handleKeyDown(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
}

function autoResize(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 140) + 'px';
}

function setSample(text) {
  const input = document.getElementById('chat-input');
  input.value = text;
  autoResize(input);
  input.focus();
}

let toastTimer;
function showToast(icon, msg, dur = 0) {
  const t = document.getElementById('toast');
  document.getElementById('toast-icon').textContent = icon;
  document.getElementById('toast-msg').textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  if (dur > 0) toastTimer = setTimeout(() => t.classList.add('hidden'), dur);
}

/* ══════════════════════════════════════
   PDF / TXT VIEWER
══════════════════════════════════════ */

const pdfState = { doc: null, page: 1, total: 0, search: null, docName: '' };

async function openPdfViewer(docId, docName, searchText = null) {
  pdfState.docId  = docId;
  pdfState.docName = docName;
  pdfState.search  = searchText ? searchText.replace(/…$/, '').trim() : null;
  pdfState.page    = 1;
  pdfState.doc     = null;

  const modal = document.getElementById('pdf-modal');
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  document.getElementById('pdf-modal-title').textContent = docName;

  const badge = document.getElementById('pdf-search-badge');
  if (pdfState.search) {
    badge.textContent = '🔍 ' + truncate(pdfState.search, 32);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  document.getElementById('pdf-loading').style.display   = 'flex';
  document.getElementById('pdf-canvas-wrap').style.display = 'none';
  document.getElementById('pdf-txt-content').style.display = 'none';
  document.getElementById('pdf-page-info').textContent   = '— / —';
  document.getElementById('pdf-prev').disabled = true;
  document.getElementById('pdf-next').disabled = true;

  const isPdf = docName.toLowerCase().endsWith('.pdf');

  try {
    const fileUrl = `/api/documents/${docId}/file`;

    if (!isPdf) {
      const res = await fetch(fileUrl);
      if (!res.ok) throw new Error('File tidak tersedia');
      const text = await res.text();
      _showTxtViewer(text, pdfState.search);
      return;
    }

    if (typeof pdfjsLib === 'undefined') throw new Error('PDF.js belum dimuat');

    pdfState.doc   = await pdfjsLib.getDocument(fileUrl).promise;
    pdfState.total = pdfState.doc.numPages;

    // Cari halaman yang mengandung teks kutipan
    if (pdfState.search) {
      const words = _pdfSearchWords(pdfState.search);
      for (let p = 1; p <= pdfState.total; p++) {
        const pg      = await pdfState.doc.getPage(p);
        const content = await pg.getTextContent();
        const pageText = content.items.map(i => i.str).join(' ').toLowerCase();
        const hits = words.filter(w => pageText.includes(w)).length;
        if (hits >= Math.max(1, Math.ceil(words.length * 0.45))) {
          pdfState.page = p;
          break;
        }
      }
    }

    await _renderPdfPage(pdfState.page);
  } catch (err) {
    document.getElementById('pdf-loading').innerHTML =
      `<p class="text-sm text-red-500 text-center px-6">Gagal memuat dokumen.<br>
       <span class="text-xs text-gray-400">${escapeHtml(err.message)}</span></p>`;
  }
}

function _pdfSearchWords(text) {
  const stop = new Set(['yang','dan','di','ke','dari','ini','itu','atau','dengan','untuk','pada',
    'dalam','adalah','sebagai','juga','sudah','telah','akan','dapat','the','and','of','in',
    'to','is','for','with','this','that','are','was','has','have','been','from','by','an']);
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/).filter(w => w.length >= 4 && !stop.has(w)).slice(0, 10);
}

async function _renderPdfPage(pageNum) {
  document.getElementById('pdf-loading').style.display    = 'flex';
  document.getElementById('pdf-canvas-wrap').style.display = 'none';

  const page     = await pdfState.doc.getPage(pageNum);
  const scroll   = document.getElementById('pdf-scroll');
  const maxW     = scroll.clientWidth - 40;
  const baseVP   = page.getViewport({ scale: 1 });
  const scale    = Math.min(maxW / baseVP.width, 2.2);
  const viewport = page.getViewport({ scale });

  const dpr    = Math.min(window.devicePixelRatio || 1, 2);
  const canvas = document.getElementById('pdf-canvas');
  canvas.width  = Math.round(viewport.width  * dpr);
  canvas.height = Math.round(viewport.height * dpr);
  canvas.style.width  = viewport.width  + 'px';
  canvas.style.height = viewport.height + 'px';

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  await page.render({ canvasContext: ctx, viewport }).promise;

  // Overlay highlight kutipan
  if (pdfState.search) {
    const textContent = await page.getTextContent();
    _drawHighlights(ctx, textContent, viewport, pdfState.search);
  }

  const wrap = document.getElementById('pdf-canvas-wrap');
  wrap.style.width  = viewport.width  + 'px';
  wrap.style.height = viewport.height + 'px';
  document.getElementById('pdf-loading').style.display    = 'none';
  wrap.style.display = 'block';
  document.getElementById('pdf-page-info').textContent = `${pageNum} / ${pdfState.total}`;
  document.getElementById('pdf-prev').disabled = (pageNum <= 1);
  document.getElementById('pdf-next').disabled = (pageNum >= pdfState.total);
}

function _drawHighlights(ctx, textContent, viewport, searchText) {
  const words = _pdfSearchWords(searchText);
  if (!words.length) return;

  ctx.save();
  ctx.fillStyle = 'rgba(255, 210, 0, 0.42)';

  for (const item of textContent.items) {
    if (!item.str.trim()) continue;
    const lower = item.str.toLowerCase();
    if (!words.some(w => lower.includes(w))) continue;

    const tx    = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontH = Math.sqrt(tx[2] ** 2 + tx[3] ** 2);
    const itemW = item.width * viewport.scale;
    ctx.fillRect(tx[4], tx[5] - fontH, itemW, fontH * 1.18);
  }
  ctx.restore();
}

function _showTxtViewer(text, searchText) {
  const pre = document.getElementById('pdf-txt-content');
  if (searchText) {
    const words = _pdfSearchWords(searchText);
    const pattern = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const regex = new RegExp(`(${pattern})`, 'gi');
    pre.innerHTML = escapeHtml(text).replace(regex, '<mark class="pdf-txt-highlight">$1</mark>');
  } else {
    pre.textContent = text;
  }
  document.getElementById('pdf-loading').style.display    = 'none';
  document.getElementById('pdf-txt-content').style.display = 'block';
  document.getElementById('pdf-page-info').textContent = 'TXT';
  document.getElementById('pdf-prev').disabled = true;
  document.getElementById('pdf-next').disabled = true;
}

function closePdfModal() {
  document.getElementById('pdf-modal').classList.add('hidden');
  document.body.style.overflow = '';
  pdfState.doc = null;
}

async function pdfPrevPage() {
  if (pdfState.doc && pdfState.page > 1) {
    pdfState.page--;
    await _renderPdfPage(pdfState.page);
  }
}

async function pdfNextPage() {
  if (pdfState.doc && pdfState.page < pdfState.total) {
    pdfState.page++;
    await _renderPdfPage(pdfState.page);
  }
}

// Tutup PDF modal dengan Escape
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!document.getElementById('pdf-modal').classList.contains('hidden')) {
      closePdfModal();
    }
  }
});

/* ══════════════════════════════════════
   UTILS
══════════════════════════════════════ */
function removeElement(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
}

function escapeHtml(text) {
  const d = document.createElement('div');
  d.appendChild(document.createTextNode(String(text)));
  return d.innerHTML;
}


function formatSize(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: 'numeric', month: 'short', year: 'numeric',
    });
  } catch { return iso; }
}

function truncate(str, n) {
  return str.length > n ? str.slice(0, n) + '...' : str;
}
