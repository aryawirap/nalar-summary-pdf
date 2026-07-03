/* ===== Nalar — Home Page ===== */

const CARD_STYLES = [
  { bg: 'linear-gradient(135deg, #1A73E8 0%, #1558B0 100%)', emoji: '📑' },
  { bg: 'linear-gradient(135deg, #0B57D0 0%, #1A73E8 100%)', emoji: '🔍' },
  { bg: 'linear-gradient(135deg, #4285F4 0%, #1558B0 100%)', emoji: '🧠' },
  { bg: 'linear-gradient(135deg, #1558B0 0%, #0B57D0 100%)', emoji: '📚' },
  { bg: 'linear-gradient(135deg, #1A73E8 0%, #4285F4 100%)', emoji: '📊' },
  { bg: 'linear-gradient(135deg, #0D47A1 0%, #1A73E8 100%)', emoji: '📝' },
  { bg: 'linear-gradient(135deg, #4285F4 0%, #1A73E8 100%)', emoji: '🔬' },
  { bg: 'linear-gradient(135deg, #1A73E8 0%, #0B57D0 100%)', emoji: '💡' },
];

let _activeMenu = null;

function getCardStyle(index) {
  return CARD_STYLES[index % CARD_STYLES.length];
}

document.addEventListener('DOMContentLoaded', () => {
  loadNotebooks();
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAllMenus(); });
});

async function loadNotebooks() {
  try {
    const res = await fetch('/api/documents');
    if (!res.ok) return;
    const docs = await res.json();

    const sessions = new Map();
    docs.forEach(d => {
      if (!d.session_id) return;
      if (!sessions.has(d.session_id)) sessions.set(d.session_id, []);
      sessions.get(d.session_id).push(d);
    });

    if (sessions.size === 0) {
      document.getElementById('empty-state').classList.remove('hidden');
      return;
    }

    let i = 0;
    for (const [sid, sdocs] of sessions) {
      renderNotebookCard(sid, sdocs, i++);
    }
  } catch { /* server not running */ }
}

function renderNotebookCard(sessionId, docs, index) {
  const grid = document.getElementById('notebooks-grid');
  const style = getCardStyle(index);
  const fallback = docs[0].name.replace(/\.[^/.]+$/, '');
  const title = localStorage.getItem('nb_title_' + sessionId) || fallback;

  const card = document.createElement('div');
  card.className = 'notebook-card';
  card.id = 'card-' + sessionId;
  card.onclick = () => window.location.href = `/chat?session=${sessionId}`;

  card.innerHTML = `
    <div class="card-icon" style="background: ${style.bg}">
      ${style.emoji}
    </div>
    <div class="card-body">
      <div class="card-title" id="title-${sessionId}">${escapeHtml(title)}</div>
      <div class="card-meta">${formatDate(docs[0].uploaded_at)} · ${docs.length} sumber</div>
    </div>
    <button class="card-menu" data-session="${sessionId}" data-title="${escapeHtml(title)}"
      onclick="event.stopPropagation(); showCardMenu(event)"
      title="Opsi">
      <svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
        <circle cx="12" cy="5" r="1.5"/>
        <circle cx="12" cy="12" r="1.5"/>
        <circle cx="12" cy="19" r="1.5"/>
      </svg>
    </button>
  `;

  grid.appendChild(card);
}

/* ── Context Menu ── */
function showCardMenu(event) {
  closeAllMenus();

  const btn = event.currentTarget;
  const sessionId = btn.dataset.session;
  const currentTitle = btn.dataset.title;
  const rect = btn.getBoundingClientRect();

  const menu = document.createElement('div');
  menu.className = 'context-menu';

  menu.innerHTML = `
    <button class="context-menu-item" id="cm-rename">
      <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
          d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
      </svg>
      Edit judul
    </button>
    <div class="context-menu-divider"></div>
    <button class="context-menu-item danger" id="cm-delete">
      <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2"
          d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
      </svg>
      Hapus notebook
    </button>
  `;

  document.body.appendChild(menu);
  _activeMenu = menu;

  // Posisi: di bawah tombol, rata kanan
  const menuW = 172;
  let top = rect.bottom + 6;
  let right = window.innerWidth - rect.right;

  // Jangan keluar layar bawah
  if (top + 90 > window.innerHeight) top = rect.top - 90 - 6;

  menu.style.top   = top + 'px';
  menu.style.right = right + 'px';

  menu.querySelector('#cm-rename').onclick = () => renameNotebook(sessionId, currentTitle);
  menu.querySelector('#cm-delete').onclick = () => confirmDeleteSession(sessionId);

  setTimeout(() => {
    document.addEventListener('click', closeAllMenus, { once: true });
  }, 0);
}

function closeAllMenus() {
  if (_activeMenu) {
    _activeMenu.remove();
    _activeMenu = null;
  }
}

async function renameNotebook(sessionId, currentTitle) {
  closeAllMenus();
  const { value: newTitle } = await Swal.fire({
    title: 'Edit judul notebook',
    input: 'text',
    inputValue: currentTitle,
    inputPlaceholder: 'Masukkan judul baru...',
    showCancelButton: true,
    confirmButtonText: 'Simpan',
    cancelButtonText: 'Batal',
    confirmButtonColor: '#1A73E8',
    background: '#1E2332',
    color: '#e8eaed',
    inputAttributes: { maxlength: 80 },
    customClass: { input: 'swal2-input-dark' },
  });
  if (!newTitle || newTitle.trim() === '' || newTitle.trim() === currentTitle) return;
  const trimmed = newTitle.trim();
  localStorage.setItem('nb_title_' + sessionId, trimmed);
  const el = document.getElementById('title-' + sessionId);
  if (el) el.textContent = trimmed;
  const btn = document.querySelector(`[data-session="${sessionId}"]`);
  if (btn) btn.dataset.title = escapeHtml(trimmed);
}

async function confirmDeleteSession(sessionId) {
  closeAllMenus();
  const result = await Swal.fire({
    title: 'Hapus notebook?',
    text: 'Semua sumber dalam notebook ini akan dihapus permanen.',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: 'Hapus',
    cancelButtonText: 'Batal',
    confirmButtonColor: '#D93025',
    cancelButtonColor: '#374151',
    background: '#1E2332',
    color: '#e8eaed',
    iconColor: '#F59E0B',
  });
  if (!result.isConfirmed) return;
  try {
    const res = await fetch(`/api/documents?session_id=${sessionId}`);
    const docs = await res.json();
    for (const doc of docs) {
      await fetch(`/api/documents/${doc.id}`, { method: 'DELETE' });
    }
    localStorage.removeItem('nb_title_' + sessionId);
    const card = document.getElementById('card-' + sessionId);
    if (card) card.remove();
    const remaining = document.querySelectorAll('.notebook-card');
    if (remaining.length === 0) {
      document.getElementById('empty-state').classList.remove('hidden');
    }
  } catch {
    Swal.fire({
      title: 'Gagal',
      text: 'Gagal menghapus notebook. Coba lagi.',
      icon: 'error',
      confirmButtonColor: '#1A73E8',
      background: '#1E2332',
      color: '#e8eaed',
    });
  }
}

/* ── Tabs ── */
function setTab(tab) {
  document.getElementById('tab-all').classList.toggle('active-tab', tab === 'all');
  document.getElementById('tab-mine').classList.toggle('active-tab', tab === 'mine');
}

/* ── Utils ── */
function escapeHtml(text) {
  const d = document.createElement('div');
  d.appendChild(document.createTextNode(String(text)));
  return d.innerHTML;
}

function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: 'numeric', month: 'short', year: 'numeric',
    });
  } catch { return iso; }
}
