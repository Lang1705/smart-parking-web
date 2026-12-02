let appState = null;
let showAdminLogin = false;
let slotFilter = 'ALL';
let adminSearchQuery = '';
let lockCountdownTimer = null;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function apiPost(url, payload = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

async function fetchInitialState() {
  const res = await fetch('/api/state');
  appState = await res.json();
  renderApp();
}

function startClock() {
  setInterval(() => {
    const now = new Date();
    const clockEl = document.getElementById('liveClock');
    const dateEl = document.getElementById('liveDate');
    if (clockEl) {
      clockEl.textContent = now.toLocaleTimeString('id-ID', {
        timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit'
      }) + ' WIB';
    }
    if (dateEl) {
      dateEl.textContent = now.toLocaleDateString('id-ID', {
        timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
      });
    }
  }, 1000);
}

function renderApp() {
  const root = document.getElementById('appRoot');
  if (!appState) return;

  if (!appState.authenticated) {
    if (showAdminLogin) {
      renderAdminLogin(root);
    } else {
      renderUserLogin(root);
    }
    return;
  }

  if (appState.mode === 'admin') {
    renderAdminDashboard(root);
  } else {
    renderUserDashboard(root);
  }
}

/* ==================== 1. LOGIN ADMIN (STRICT + MAX 2x) ==================== */
function renderAdminLogin(root) {
  const locked = appState.admin_lockout?.locked;
  let remaining = appState.admin_lockout?.remaining_seconds || 0;

  root.innerHTML = `
    <div class="clean-login-page">
      <nav class="clean-topbar">
        <div class="clean-brand">
          <span class="clean-logo-mark">P</span>
          <span class="clean-brand-name">Smart Parking</span>
        </div>
        <button type="button" id="backToUserBtn" class="clean-top-link">Kembali ke Halaman Pengunjung</button>
      </nav>
      <main class="clean-center-area">
        <div class="clean-card">
          <div class="clean-card-left">
            <div class="clean-hero-logo">
              <span class="clean-logo-mark big">P</span>
              <span class="clean-hero-title">Admin Portal</span>
            </div>
            <p class="clean-hero-sub">Control Center Mall A &amp; Mall B</p>
            <div class="clean-hero-bullets">
              <span>• Proteksi Sesi Server HttpOnly</span>
              <span>• Maksimal 2x Percobaan Login</span>
            </div>
          </div>
          <div class="clean-card-right">
            <h2 class="clean-welcome">Admin Login</h2>
            <div id="adminErrorBox" class="corp-alert-error ${locked ? '' : 'hidden'}">
              ${locked ? `Akses Admin dikunci sementara! Tunggu <b id="lockTimer">${remaining}</b> detik.` : ''}
            </div>
            <form id="adminLoginForm" class="clean-form">
              <div class="clean-field">
                <label for="adminPwInput">Password Administrator<span>*</span></label>
                <input type="password" id="adminPwInput" name="admin_password" autocomplete="current-password" placeholder="Masukkan password valid" ${locked ? 'disabled' : 'required autofocus'}>
              </div>
              <button type="submit" id="adminSubmitBtn" class="clean-btn-primary" ${locked ? 'disabled' : ''}>Log In</button>
            </form>
          </div>
        </div>
      </main>
      <footer class="clean-footer"><span>develop by GN</span></footer>
    </div>
  `;

  document.getElementById('backToUserBtn').onclick = () => {
    showAdminLogin = false;
    renderApp();
  };

  if (lockCountdownTimer) clearInterval(lockCountdownTimer);
  if (locked && remaining > 0) {
    lockCountdownTimer = setInterval(() => {
      remaining -= 1;
      const timerEl = document.getElementById('lockTimer');
      if (timerEl) timerEl.textContent = remaining;
      if (remaining <= 0) {
        clearInterval(lockCountdownTimer);
        fetchInitialState();
      }
    }, 1000);
  }

  document.getElementById('adminLoginForm').onsubmit = async (e) => {
    e.preventDefault();
    const pw = document.getElementById('adminPwInput').value;
    const errBox = document.getElementById('adminErrorBox');
    const { ok, data } = await apiPost('/api/auth/admin', { password: pw });

    if (ok && data.success) {
      appState = data.state;
      renderApp();
    } else {
      errBox.textContent = data.message || 'Password ditolak!';
      errBox.classList.remove('hidden');
      document.getElementById('adminPwInput').value = '';
      if (data.locked) {
        appState.admin_lockout = { locked: true, remaining_seconds: data.remaining_seconds || 300 };
        renderAdminLogin(root);
      }
    }
  };
}

/* ==================== 2. LOGIN USER / MEMBER (HISTORY LOKAL PERANGKAT SENDIRI) ==================== */
function renderUserLogin(root) {
  root.innerHTML = `
    <div class="clean-login-page">
      <nav class="clean-topbar">
        <div class="clean-brand">
          <span class="clean-logo-mark">P</span>
          <span class="clean-brand-name">Smart Parking</span>
        </div>
        <button type="button" id="goAdminBtn" class="clean-top-link">Portal Admin</button>
      </nav>
      <main class="clean-center-area">
        <div class="clean-card">
          <div class="clean-card-left">
            <div class="clean-hero-logo">
              <span class="clean-logo-mark big">P</span>
              <span class="clean-hero-title">Smart Parking</span>
            </div>
            <p class="clean-hero-sub">Sistem Reservasi Parkir Multi-Mall</p>
            <div class="clean-hero-bullets">
              <span>• Diskon otomatis 10% khusus Member</span>
              <span>• Berlaku lintas Mall A &amp; Mall B</span>
              <span>• E-Ticket real-time &amp; QRIS/Kasir</span>
            </div>
          </div>
          <div class="clean-card-right">
            <h2 class="clean-welcome">Masuk / Daftar Member</h2>
            <div id="userErrorBox" class="corp-alert-error hidden"></div>
            <form id="memberLoginForm" class="clean-form" autocomplete="on">
              <div class="clean-field">
                <label for="memHp">Nomor HP (Awalan 08)<span>*</span></label>
                <input type="tel" id="memHp" name="no_hp" autocomplete="tel" placeholder="0812xxxxxxxx" required>
              </div>
              <div class="clean-field">
                <label for="memNama">Nama Lengkap<span>*</span></label>
                <input type="text" id="memNama" name="nama" autocomplete="name" placeholder="Nama pengendara" required>
              </div>
              <div class="clean-field">
                <label for="memPlat">Plat Kendaraan<span>*</span></label>
                <input type="text" id="memPlat" name="plat_nomor" autocomplete="on" placeholder="B 1234 XYZ" required>
              </div>
              <button type="submit" class="clean-btn-primary">Masuk Sebagai Member</button>
            </form>
            <div class="clean-divider"><span>atau</span></div>
            <button type="button" id="guestLoginBtn" class="clean-btn-secondary">Lanjut Tanpa Member (Tamu)</button>
          </div>
        </div>
      </main>
      <footer class="clean-footer"><span>develop by GN</span></footer>
    </div>
  `;

  document.getElementById('goAdminBtn').onclick = () => {
    showAdminLogin = true;
    renderApp();
  };

  document.getElementById('memberLoginForm').onsubmit = async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('userErrorBox');
    const { ok, data } = await apiPost('/api/auth/user', {
      aksi: 'member',
      no_hp: document.getElementById('memHp').value,
      nama: document.getElementById('memNama').value,
      plat_nomor: document.getElementById('memPlat').value
    });

    if (ok && data.success) {
      appState = data.state;
      renderApp();
    } else {
      errBox.textContent = data.message;
      errBox.classList.remove('hidden');
    }
  };

  document.getElementById('guestLoginBtn').onclick = async () => {
    const { ok, data } = await apiPost('/api/auth/user', { aksi: 'guest' });
    if (ok && data.success) {
      appState = data.state;
      renderApp();
    }
  };
}

/* ==================== 3. DASHBOARD ADMIN ==================== */
function renderAdminDashboard(root) {
  const { mall_info, stats, lantai_data, daftar_data, log_pembatalan, daftar_member } = appState;
  const filteredVehicles = daftar_data.filter(v =>
    `${v.plat_nomor} ${v.nama} ${v.kode_slot} ${v.kode_tiket}`.toLowerCase().includes(adminSearchQuery.toLowerCase())
  );

  root.innerHTML = `
    <div class="corp-app">
      <nav class="clean-topbar">
        <div class="clean-brand">
          <span class="clean-logo-mark">P</span>
          <span class="clean-brand-name">Smart Parking</span>
          <span class="corp-nav-tag">Admin Control</span>
        </div>
        <div class="corp-topbar-right">
          <span class="corp-clock-text" id="liveDate">Memuat tanggal...</span>
          <span class="corp-sep">•</span>
          <span class="corp-clock-text" id="liveClock">00:00:00 WIB</span>
          <button type="button" id="refreshBtn" class="corp-btn-outline-sm">Refresh</button>
          <button type="button" id="logoutBtn" class="corp-btn-danger-sm">Keluar Admin</button>
        </div>
      </nav>

      <main class="corp-container">
        ${log_pembatalan.length > 0 ? `
          <div class="corp-notice-banner">
            <div class="corp-notice-head">
              <div>
                <strong>Laporan Pembatalan Booking (${log_pembatalan.length})</strong>
                <span>Dibatalkan sebelum durasi selesai (Non-Refundable)</span>
              </div>
              <button type="button" id="clearAllNotifBtn" class="corp-btn-outline-sm">Tandai Semua Dibaca</button>
            </div>
            ${log_pembatalan.map(b => `
              <div class="corp-notice-item">
                <div>
                  <span class="corp-pill-neutral">${escapeHtml(b.mall_nama)} • Slot ${escapeHtml(b.kode_slot)}</span>
                  <strong>${escapeHtml(b.nama)}</strong> (${escapeHtml(b.no_hp)}) • Plat <strong>${escapeHtml(b.plat_nomor)}</strong>
                  <small style="display:block;color:#64748b;">Tiket ${escapeHtml(b.kode_tiket)} • Dibatalkan ${escapeHtml(b.waktu_batal)} • ${escapeHtml(b.tarif)}</small>
                </div>
                <button type="button" class="corp-btn-ghost-sm close-notif-btn" data-id="${b.id}">Tutup</button>
              </div>
            `).join('')}
          </div>
        ` : ''}

        <div class="corp-page-header">
          <div>
            <h1>${escapeHtml(mall_info.nama)}</h1>
            <p>${escapeHtml(mall_info.subjudul)}</p>
          </div>
          <div class="corp-segmented">
            <button type="button" class="corp-seg-btn switch-mall ${mall_info.id === 'MALL_A' ? 'active' : ''}" data-mall="MALL_A">Mall A — Grand Central</button>
            <button type="button" class="corp-seg-btn switch-mall ${mall_info.id === 'MALL_B' ? 'active' : ''}" data-mall="MALL_B">Mall B — Plaza Sentral</button>
          </div>
        </div>

        <section class="corp-kpi-grid-4">
          <div class="corp-kpi-card">
            <span class="corp-kpi-label">Total Pendapatan</span>
            <div class="corp-kpi-val">${escapeHtml(stats.pendapatan_rp)}</div>
            <span class="corp-kpi-sub">QRIS: ${escapeHtml(stats.pendapatan_qris_rp)} • Kasir: ${escapeHtml(stats.pendapatan_kasir_rp)}</span>
          </div>
          <div class="corp-kpi-card">
            <span class="corp-kpi-label">Okupansi ${escapeHtml(mall_info.id.replace('_', ' '))}</span>
            <div class="corp-kpi-val">${stats.jumlah_terisi} / ${stats.total_slot} (${stats.okupansi_persen}%)</div>
            <span class="corp-kpi-sub">${stats.jumlah_kosong} slot tersedia</span>
          </div>
          <div class="corp-kpi-card">
            <span class="corp-kpi-label">Member Terdaftar</span>
            <div class="corp-kpi-val">${stats.total_member}</div>
            <span class="corp-kpi-sub">${stats.total_aktif} aktif • ${stats.total_batal} batal</span>
          </div>
          <div class="corp-kpi-card">
            <span class="corp-kpi-label">Kontrol Gate ${escapeHtml(mall_info.id.replace('_', ' '))}</span>
            <button type="button" id="resetMallBtn" class="corp-btn-danger-full">Kosongkan Semua Slot</button>
          </div>
        </section>

        <div class="corp-main-layout">
          <section class="corp-card-panel">
            <div class="corp-panel-head">
              <div>
                <h3>Status Slot Parkir</h3>
                <p>Petugas dapat mengosongkan slot kapan saja</p>
              </div>
              <div class="corp-legend">
                <span><i class="dot-avail"></i> Kosong</span>
                <span><i class="dot-occ"></i> Terisi</span>
              </div>
            </div>

            ${lantai_data.map(lt => `
              <div class="corp-floor-block">
                <div class="corp-floor-bar">
                  <span>${escapeHtml(lt.nama)}</span>
                  <span>${lt.slots.length} Slot</span>
                </div>
                <div class="corp-admin-slots ${mall_info.id === 'MALL_B' ? 'cols-4' : 'cols-5'}">
                  ${lt.slots.map(s => s.status === 'KOSONG' ? `
                    <div class="corp-slot-tile is-empty">
                      <div class="tile-top"><strong>${escapeHtml(s.kode)}</strong><span class="badge-avail">Kosong</span></div>
                      <div class="tile-mid">Tersedia</div>
                    </div>
                  ` : `
                    <div class="corp-slot-tile is-occupied">
                      <div class="tile-top"><strong>${escapeHtml(s.kode)}</strong><span class="badge-occ">Terisi</span></div>
                      <div class="tile-mid">
                        <div class="tile-plat">${escapeHtml(s.plat_nomor)}</div>
                        <div class="tile-meta">${escapeHtml(s.kode_tiket)} • ${escapeHtml(s.nama)}</div>
                        <div class="tile-meta">${escapeHtml(s.tarif)} • ${escapeHtml(s.sisa_waktu)}</div>
                      </div>
                      <button type="button" class="corp-btn-tile-clear admin-release-btn" data-id="${s.id_data}">Kosongkan</button>
                    </div>
                  `).join('')}
                </div>
              </div>
            `).join('')}
          </section>

          <aside class="corp-side-stack">
            <div class="corp-card-panel">
              <div class="corp-panel-head">
                <h3>Kendaraan Aktif</h3>
                <span class="corp-count">${daftar_data.length}</span>
              </div>
              <input type="text" id="adminSearchInput" class="search-input" placeholder="Cari plat nomor, nama, slot, tiket..." value="${escapeHtml(adminSearchQuery)}">
              <div class="corp-list-scroll">
                ${filteredVehicles.length === 0 ? '<div class="corp-empty">Tidak ada kendaraan aktif yang cocok.</div>' :
                  filteredVehicles.map(item => `
                    <div class="corp-list-row">
                      <div>
                        <strong>${escapeHtml(item.plat_nomor)} — Slot ${escapeHtml(item.kode_slot)} (${escapeHtml(item.kode_tiket)})</strong>
                        <p>${escapeHtml(item.nama)} (${escapeHtml(item.no_hp)}) • ${escapeHtml(item.tarif)} • Selesai ${escapeHtml(item.jam_selesai)}</p>
                      </div>
                      <button type="button" class="corp-btn-outline-sm admin-release-btn" data-id="${item.id}">Kosongkan</button>
                    </div>
                  `).join('')}
              </div>
            </div>

            <div class="corp-card-panel">
              <div class="corp-panel-head">
                <h3>Daftar Member</h3>
                <span class="corp-count">${daftar_member.length}</span>
              </div>
              <div class="corp-list-scroll" style="max-height: 240px;">
                ${daftar_member.length === 0 ? '<div class="corp-empty">Belum ada member terdaftar.</div>' :
                  daftar_member.map(m => `
                    <div class="corp-list-row">
                      <div>
                        <strong>${escapeHtml(m.nama)} (${escapeHtml(m.plat_nomor)})</strong>
                        <p>No. HP: ${escapeHtml(m.no_hp)}</p>
                      </div>
                      <button type="button" class="corp-btn-danger-sm delete-member-btn" data-id="${m.id}" data-nama="${escapeHtml(m.nama)}">Hapus</button>
                    </div>
                  `).join('')}
              </div>
            </div>
          </aside>
        </div>
      </main>
    </div>
  `;

  bindCommonEvents();

  document.getElementById('adminSearchInput').oninput = (e) => {
    adminSearchQuery = e.target.value;
    renderAdminDashboard(root);
    const inp = document.getElementById('adminSearchInput');
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
  };

  document.getElementById('resetMallBtn').onclick = async () => {
    if (!confirm(`Kosongkan semua slot di ${mall_info.nama} sekarang?`)) return;
    const { data } = await apiPost('/api/admin/action', { aksi: 'reset_semua' });
    if (data.state) { appState = data.state; renderApp(); }
  };

  const clearNotifBtn = document.getElementById('clearAllNotifBtn');
  if (clearNotifBtn) {
    clearNotifBtn.onclick = async () => {
      const { data } = await apiPost('/api/admin/action', { aksi: 'hapus_semua_notif' });
      if (data.state) { appState = data.state; renderApp(); }
    };
  }

  document.querySelectorAll('.close-notif-btn').forEach(btn => {
    btn.onclick = async () => {
      const { data } = await apiPost('/api/admin/action', { aksi: 'hapus_notif', id: btn.dataset.id });
      if (data.state) { appState = data.state; renderApp(); }
    };
  });

  document.querySelectorAll('.delete-member-btn').forEach(btn => {
    btn.onclick = async () => {
      if (!confirm(`Hapus member ${btn.dataset.nama} secara permanen?`)) return;
      const { data } = await apiPost('/api/admin/action', { aksi: 'hapus_member', id: btn.dataset.id });
      if (data.state) { appState = data.state; renderApp(); }
    };
  });

  document.querySelectorAll('.admin-release-btn').forEach(btn => {
    btn.onclick = async () => {
      const { data } = await apiPost('/api/release', { keluar_id: btn.dataset.id });
      if (data.state) { appState = data.state; renderApp(); }
    };
  });
}

/* ==================== 4. DASHBOARD PENGUNJUNG / MEMBER ==================== */
function renderUserDashboard(root) {
  const { mall_info, stats, lantai_data, is_member, user, my_bookings } = appState;
  const emptySlots = [];
  lantai_data.forEach(lt => lt.slots.forEach(s => {
    if (s.status === 'KOSONG') emptySlots.push({ kode: s.kode, lantai: lt.nama });
  }));

  root.innerHTML = `
    <div class="corp-app">
      <nav class="clean-topbar">
        <div class="clean-brand">
          <span class="clean-logo-mark">P</span>
          <span class="clean-brand-name">Smart Parking</span>
          <span class="corp-nav-tag">${is_member ? 'Member (Diskon 10%)' : 'Pengunjung Tamu'}</span>
        </div>
        <div class="corp-topbar-right">
          <span class="corp-clock-text">${escapeHtml(user.nama)}</span>
          <span class="corp-sep">•</span>
          <span class="corp-clock-text" id="liveClock">00:00:00 WIB</span>
          <button type="button" id="logoutBtn" class="corp-btn-outline-sm">Ganti Akun</button>
        </div>
      </nav>

      <main class="corp-container">
        <div class="corp-page-header">
          <div>
            <h1>${escapeHtml(mall_info.nama)}</h1>
            <p>${escapeHtml(mall_info.subjudul)}</p>
          </div>
          <div class="corp-segmented">
            <button type="button" class="corp-seg-btn switch-mall ${mall_info.id === 'MALL_A' ? 'active' : ''}" data-mall="MALL_A">Mall A — Grand Central</button>
            <button type="button" class="corp-seg-btn switch-mall ${mall_info.id === 'MALL_B' ? 'active' : ''}" data-mall="MALL_B">Mall B — Plaza Sentral</button>
          </div>
        </div>

        <section class="corp-kpi-grid-3">
          <div class="corp-kpi-card">
            <span class="corp-kpi-label">Total Kapasitas</span>
            <div class="corp-kpi-val">${stats.total_slot} Slot</div>
            <span class="corp-kpi-sub">${mall_info.jumlah_lantai} Lantai Parkir</span>
          </div>
          <div class="corp-kpi-card">
            <span class="corp-kpi-label">Slot Tersedia</span>
            <div class="corp-kpi-val text-green">${stats.jumlah_kosong} Slot</div>
            <span class="corp-kpi-sub">Klik slot hijau untuk memilih</span>
          </div>
          <div class="corp-kpi-card">
            <span class="corp-kpi-label">Slot Terisi</span>
            <div class="corp-kpi-val text-red">${stats.jumlah_terisi} Slot (${stats.okupansi_persen}%)</div>
            <span class="corp-kpi-sub">Denda overstay Rp5.000/jam</span>
          </div>
        </section>

        <div class="corp-main-layout">
          <section class="corp-card-panel">
            <div class="corp-panel-head">
              <div>
                <h3>Peta Slot Parkir Real-Time</h3>
                <p>Klik kotak slot hijau untuk memilih lokasi parkir Anda</p>
              </div>
              <div class="corp-legend">
                <span><i class="dot-avail"></i> Kosong</span>
                <span><i class="dot-occ"></i> Terisi</span>
              </div>
            </div>

            <div class="filter-bar">
              <button type="button" class="filter-chip ${slotFilter === 'ALL' ? 'active' : ''}" data-filter="ALL">Semua Slot</button>
              <button type="button" class="filter-chip ${slotFilter === 'KOSONG' ? 'active' : ''}" data-filter="KOSONG">Hanya Kosong</button>
              <button type="button" class="filter-chip ${slotFilter === 'MINE' ? 'active' : ''}" data-filter="MINE">Booking Saya (${my_bookings.length})</button>
            </div>

            ${lantai_data.map(lt => {
              const visibleSlots = lt.slots.filter(s => {
                if (slotFilter === 'KOSONG') return s.status === 'KOSONG';
                if (slotFilter === 'MINE') return s.is_owner;
                return true;
              });
              return `
                <div class="corp-floor-block">
                  <div class="corp-floor-bar">
                    <span>${escapeHtml(lt.nama)}</span>
                    <span>${visibleSlots.length} Slot Ditampilkan</span>
                  </div>
                  <div class="corp-admin-slots ${mall_info.id === 'MALL_B' ? 'cols-4' : 'cols-5'}">
                    ${visibleSlots.map(s => {
                      if (s.status === 'KOSONG') {
                        return `
                          <button type="button" class="corp-slot-tile is-empty selectable-slot" data-slot="${escapeHtml(s.kode)}">
                            <div class="tile-top"><strong>${escapeHtml(s.kode)}</strong><span class="badge-avail">Kosong</span></div>
                            <div class="tile-mid">Pilih Slot</div>
                          </button>
                        `;
                      }
                      return `
                        <div class="corp-slot-tile ${s.is_owner ? 'is-mine' : 'is-occupied'}">
                          <div class="tile-top">
                            <strong>${escapeHtml(s.kode)}</strong>
                            <span class="${s.is_owner ? 'badge-mine' : 'badge-occ'}">${s.is_owner ? 'Milik Anda' : 'Terisi'}</span>
                          </div>
                          <div class="tile-mid">
                            <div class="tile-plat">${escapeHtml(s.plat_nomor)}</div>
                            <div class="tile-meta">${s.is_owner ? escapeHtml(s.kode_tiket) + ' • ' : ''}${escapeHtml(s.sisa_waktu)}</div>
                          </div>
                          ${s.is_owner ? (
                            s.waktu_habis
                              ? `<button type="button" class="corp-btn-tile-done user-release-btn" data-id="${s.id_data}" data-jenis="selesai">Selesai Parkir</button>`
                              : `<button type="button" class="corp-btn-tile-clear user-release-btn" data-id="${s.id_data}" data-jenis="batal" data-kode="${escapeHtml(s.kode)}">Batalkan</button>`
                          ) : ''}
                        </div>
                      `;
                    }).join('')}
                  </div>
                </div>
              `;
            }).join('')}
          </section>

          <aside class="corp-side-stack">
            <div class="corp-card-panel">
              <div class="corp-panel-head"><h3>Form Reservasi Parkir</h3></div>
              <div id="bookErrorBox" class="corp-alert-error hidden"></div>
              <form id="bookingForm" class="clean-form" autocomplete="on">
                <div class="clean-field">
                  <label>Kode Slot Pilihan<span>*</span></label>
                  <select id="slotPilihanSelect" required>
                    ${emptySlots.length === 0
                      ? '<option value="">Semua slot penuh</option>'
                      : emptySlots.map(es => `<option value="${escapeHtml(es.kode)}">${escapeHtml(es.kode)} — ${escapeHtml(es.lantai)}</option>`).join('')}
                  </select>
                </div>
                <div class="clean-field">
                  <label for="bookNama">Nama Pengendara<span>*</span></label>
                  <input type="text" id="bookNama" name="nama" autocomplete="name" value="${is_member ? escapeHtml(user.nama) : ''}" placeholder="Masukkan nama" required>
                </div>
                <div class="clean-field">
                  <label for="bookHp">Nomor HP<span>*</span></label>
                  <input type="tel" id="bookHp" name="no_hp" autocomplete="tel" value="${escapeHtml(user.no_hp)}" placeholder="0812xxxxxxxx" required>
                </div>
                <div class="clean-field">
                  <label for="bookPlat">Plat Nomor Kendaraan<span>*</span></label>
                  <input type="text" id="bookPlat" name="plat_nomor" autocomplete="on" value="${escapeHtml(user.plat_member)}" placeholder="B 1234 XYZ" required>
                </div>
                <div class="clean-field">
                  <label>Durasi Parkir (Jam)<span>*</span></label>
                  <select id="bookDurasi">
                    ${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1} Jam</option>`).join('')}
                  </select>
                </div>
                <div class="clean-field">
                  <label>Metode Pembayaran<span>*</span></label>
                  <select id="bookMetode">
                    <option value="QRIS">QRIS (Langsung Lunas)</option>
                    <option value="KASIR">Bayar di Kasir</option>
                  </select>
                </div>

                <div class="corp-price-box">
                  <span>Estimasi Total Bayar:</span>
                  <strong id="estimasiTarif">${is_member ? 'Rp4.500' : 'Rp5.000'}</strong>
                  <small>${is_member ? 'Sudah termasuk diskon Member 10%' : 'Jam pertama Rp5.000, jam berikutnya +Rp3.000'}</small>
                </div>

                <button type="submit" class="clean-btn-primary" ${emptySlots.length === 0 ? 'disabled' : ''}>Konfirmasi Booking</button>
              </form>
            </div>
          </aside>
        </div>
      </main>
    </div>
  `;

  bindCommonEvents();

  document.querySelectorAll('.filter-chip').forEach(chip => {
    chip.onclick = () => {
      slotFilter = chip.dataset.filter;
      renderUserDashboard(root);
    };
  });

  const slotSelect = document.getElementById('slotPilihanSelect');
  document.querySelectorAll('.selectable-slot').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.selectable-slot').forEach(b => b.classList.remove('selected-slot'));
      btn.classList.add('selected-slot');
      if (slotSelect) slotSelect.value = btn.dataset.slot;
    };
  });

  const durasiEl = document.getElementById('bookDurasi');
  const tarifEl = document.getElementById('estimasiTarif');
  durasiEl.onchange = () => {
    const jam = parseInt(durasiEl.value, 10) || 1;
    const dasar = jam <= 1 ? 5000 : 5000 + (jam - 1) * 3000;
    const total = is_member ? Math.floor(dasar * 0.9) : dasar;
    tarifEl.textContent = 'Rp' + total.toLocaleString('id-ID');
  };

  document.getElementById('bookingForm').onsubmit = async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('bookErrorBox');
    errBox.classList.add('hidden');

    const { ok, data } = await apiPost('/api/book', {
      slot_pilihan: slotSelect.value,
      nama_pengendara: document.getElementById('bookNama').value,
      no_hp: document.getElementById('bookHp').value,
      plat_nomor: document.getElementById('bookPlat').value,
      durasi: durasiEl.value,
      metode_bayar: document.getElementById('bookMetode').value
    });

    if (ok && data.success) {
      appState = data.state;
      renderApp();
      showReceiptModal(data.receipt);
    } else {
      errBox.textContent = data.message || 'Gagal melakukan booking.';
      errBox.classList.remove('hidden');
    }
  };

  document.querySelectorAll('.user-release-btn').forEach(btn => {
    btn.onclick = async () => {
      if (btn.dataset.jenis === 'batal') {
        if (!confirm(`Batalkan booking slot ${btn.dataset.kode}? Biaya yang sudah dibayar tidak dapat dikembalikan.`)) return;
      }
      const { data } = await apiPost('/api/release', {
        keluar_id: btn.dataset.id,
        jenis_keluar: btn.dataset.jenis
      });
      if (data.state) { appState = data.state; renderApp(); }
    };
  });
}

function showReceiptModal(r) {
  const modal = document.getElementById('receiptModal');
  const body = document.getElementById('receiptBody');
  body.innerHTML = `
    <div class="receipt-row"><span>Kode E-Ticket</span><strong>${escapeHtml(r.kode_tiket)}</strong></div>
    <div class="receipt-row"><span>Lokasi Mall</span><strong>${escapeHtml(r.mall_nama)}</strong></div>
    <div class="receipt-row"><span>Nomor Slot</span><strong>${escapeHtml(r.kode_slot)}</strong></div>
    <div class="receipt-row"><span>Plat Nomor</span><strong>${escapeHtml(r.plat_nomor)}</strong></div>
    <div class="receipt-row"><span>Pengendara</span><strong>${escapeHtml(r.nama)}</strong></div>
    <div class="receipt-row"><span>Waktu Masuk</span><strong>${escapeHtml(r.waktu_masuk)}</strong></div>
    <div class="receipt-row"><span>Batas Selesai</span><strong>${escapeHtml(r.waktu_selesai)}</strong></div>
    <div class="receipt-row"><span>Total &amp; Status</span><strong>${escapeHtml(r.total_bayar)} (${escapeHtml(r.status_bayar)})</strong></div>
    <div class="receipt-note">Harap keluar sebelum batas waktu selesai. Keterlambatan dikenakan denda overstay Rp5.000/jam di gerbang keluar.</div>
  `;
  modal.classList.remove('hidden');
}

function bindCommonEvents() {
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.onclick = async () => {
      showAdminLogin = false;
      const { data } = await apiPost('/api/logout');
      appState = data;
      renderApp();
    };
  }

  const refreshBtn = document.getElementById('refreshBtn');
  if (refreshBtn) {
    refreshBtn.onclick = () => fetchInitialState();
  }

  document.querySelectorAll('.switch-mall').forEach(btn => {
    btn.onclick = async () => {
      const { data } = await apiPost('/api/select-mall', { mall: btn.dataset.mall });
      appState = data;
      renderApp();
    };
  });
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('closeReceiptBtn').onclick = () => {
    document.getElementById('receiptModal').classList.add('hidden');
  };
  startClock();
  fetchInitialState();
});