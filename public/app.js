let appState = {
    authenticated: false,
    user: { mode: null, nama: '', no_hp: '', plat_member: '' },
    mall_info: { id: 'MALL_A', nama: 'Mall A — Grand Central', subjudul: '', alamat: '', jam_operasional: '', jumlah_lantai: 2 },
    lantai_data: [],
    stats: { total_slot: 20, jumlah_kosong: 20, jumlah_terisi: 0 },
    my_bookings: [],
    my_history: [],
    admin_data: null
};

let activeFloorUser = 1;
let activeMenuUser = 'denah';
let adminRefreshTimer = null;

function formatRupiah(angka) {
    return 'Rp' + angka.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function showOnlyView(viewId) {
    ['viewUserLogin', 'viewAdminLogin', 'viewUserDashboard', 'viewAdminDashboard'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = (id === viewId) ? (id.includes('Login') ? 'flex' : 'block') : 'none';
    });
}

function switchAuthView(target) {
    document.getElementById('userLoginError').style.display = 'none';
    document.getElementById('adminLoginError').style.display = 'none';
    showOnlyView(target === 'admin' ? 'viewAdminLogin' : 'viewUserLogin');
}

function pilihMenuUser(menu) {
    activeMenuUser = menu;
    document.getElementById('navMenuDenah').classList.toggle('active', menu === 'denah');
    document.getElementById('navMenuRiwayat').classList.toggle('active', menu === 'riwayat');
    document.getElementById('navMenuTarif').classList.toggle('active', menu === 'tarif');

    document.getElementById('sectionUserDenah').style.display = (menu === 'denah') ? 'block' : 'none';
    document.getElementById('sectionUserRiwayat').style.display = (menu === 'riwayat') ? 'block' : 'none';
    document.getElementById('sectionUserTarif').style.display = (menu === 'tarif') ? 'block' : 'none';
}

async function muatStateAplikasi(mallParam = null) {
    try {
        const url = mallParam ? `/api/state?mall=${encodeURIComponent(mallParam)}` : '/api/state';
        const res = await fetch(url, { credentials: 'same-origin' });
        const data = await res.json();
        appState = data;

        if (!data.authenticated) {
            if (adminRefreshTimer) {
                clearInterval(adminRefreshTimer);
                adminRefreshTimer = null;
            }
            showOnlyView('viewUserLogin');
            return;
        }

        if (data.user.mode === 'admin') {
            showOnlyView('viewAdminDashboard');
            renderAdminDashboard();
            if (!adminRefreshTimer) {
                adminRefreshTimer = setInterval(() => muatStateAplikasi(), 10000);
            }
        } else {
            if (adminRefreshTimer) {
                clearInterval(adminRefreshTimer);
                adminRefreshTimer = null;
            }
            showOnlyView('viewUserDashboard');
            renderUserDashboard();
        }
    } catch (err) {
        console.error('Gagal memuat state:', err);
    }
}

async function submitMemberLogin(e) {
    e.preventDefault();
    const errBox = document.getElementById('userLoginError');
    errBox.style.display = 'none';

    const payload = {
        aksi: 'member',
        no_hp: document.getElementById('login_no_hp').value.trim(),
        password_member: document.getElementById('login_password').value,
        nama: document.getElementById('login_nama').value.trim(),
        plat_nomor: document.getElementById('login_plat').value.trim().toUpperCase()
    };

    const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload)
    });
    const out = await res.json();
    if (!out.ok) {
        errBox.textContent = out.error || 'Gagal login member.';
        errBox.style.display = 'block';
        return;
    }
    document.getElementById('login_password').value = '';
    await muatStateAplikasi();
}

async function submitGuestLogin() {
    const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ aksi: 'guest' })
    });
    const out = await res.json();
    if (out.ok) await muatStateAplikasi();
}

async function submitAdminLogin(e) {
    e.preventDefault();
    const errBox = document.getElementById('adminLoginError');
    errBox.style.display = 'none';

    const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
            aksi: 'admin_login',
            admin_password: document.getElementById('admin_password').value
        })
    });
    const out = await res.json();
    if (!out.ok) {
        errBox.textContent = out.error || 'Password Admin salah.';
        errBox.style.display = 'block';
        return;
    }
    document.getElementById('admin_password').value = '';
    await muatStateAplikasi();
}

async function logoutUser() {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    activeFloorUser = 1;
    activeMenuUser = 'denah';
    await muatStateAplikasi();
}

async function logoutToAdmin() {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    switchAuthView('admin');
}

async function gantiMall(mallId) {
    activeFloorUser = 1;
    await muatStateAplikasi(mallId);
}

// ==================== RENDER DASHBOARD PENGUNJUNG ====================
function renderUserDashboard() {
    const { user, mall_info, lantai_data, stats, my_bookings, my_history } = appState;
    const isMember = (user.mode === 'member');

    const badge = document.getElementById('userRoleBadge');
    const idLabel = document.getElementById('userIdentityLabel');
    if (isMember) {
        badge.textContent = 'Member • Diskon 10%';
        badge.classList.add('is-member');
        idLabel.innerHTML = `<strong>${user.nama}</strong> (${user.plat_member})`;
    } else {
        badge.textContent = 'Tamu';
        badge.classList.remove('is-member');
        idLabel.textContent = '';
    }

    document.getElementById('userMallTitle').textContent = mall_info.nama;
    document.getElementById('userMallSub').textContent = `${mall_info.subjudul} • ${mall_info.alamat} • Buka ${mall_info.jam_operasional}`;
    document.getElementById('myBookingMallLabel').textContent = `Lokasi: ${mall_info.nama}`;

    document.getElementById('tabMallA').classList.toggle('active', mall_info.id === 'MALL_A');
    document.getElementById('tabMallB').classList.toggle('active', mall_info.id === 'MALL_B');

    document.getElementById('statTotal').textContent = stats.total_slot;
    document.getElementById('statLantaiText').textContent = `${mall_info.jumlah_lantai} Lantai Parkir`;
    document.getElementById('statKosong').textContent = stats.jumlah_kosong;
    document.getElementById('statTerisi').textContent = stats.jumlah_terisi;

    const floorTabsBar = document.getElementById('userFloorTabsBar');
    floorTabsBar.style.display = (mall_info.jumlah_lantai === 2) ? 'flex' : 'none';
    if (mall_info.jumlah_lantai === 2) {
        document.getElementById('btnTabLantai1').classList.toggle('active', activeFloorUser === 1);
        document.getElementById('btnTabLantai2').classList.toggle('active', activeFloorUser === 2);
    }

    // Render Denah
    const mapContainer = document.getElementById('userParkingMapContainer');
    mapContainer.innerHTML = '';

    lantai_data.forEach((lt, idx) => {
        const floorNum = idx + 1;
        const wrap = document.createElement('div');
        wrap.id = `userFloor_${floorNum}`;
        wrap.style.display = (mall_info.jumlah_lantai === 2 && floorNum !== activeFloorUser) ? 'none' : 'block';

        let html = `
            <div class="corp-floor-bar">
                <span>${lt.nama}</span>
                <span>Gate In → Jalur Utama → Gate Out</span>
            </div>
            <div class="corp-parking-bay-wrap">
        `;

        if (mall_info.id === 'MALL_A') {
            html += `<div class="corp-bay-row-5">${lt.slots.slice(0, 5).map(renderBayButton).join('')}</div>`;
            html += `<div class="corp-drive-lane"><span>JALUR SIRKULASI KENDARAAN</span></div>`;
            html += `<div class="corp-bay-row-5">${lt.slots.slice(5, 10).map(renderBayButton).join('')}</div>`;
        } else {
            html += `<div class="corp-drive-lane" style="margin-bottom: 14px;"><span>JALUR MASUK UTAMA PLAZA SENTRAL</span></div>`;
            html += `<div class="corp-bay-row-4">${lt.slots.map(renderBayButton).join('')}</div>`;
        }

        html += `</div>`;
        wrap.innerHTML = html;
        mapContainer.appendChild(wrap);
    });

    // Render Booking Aktif Milik Sendiri
    document.getElementById('myBookingsCount').textContent = my_bookings.length;
    const listEl = document.getElementById('myBookingsList');
    if (my_bookings.length === 0) {
        listEl.innerHTML = `<div class="corp-empty">Anda belum memiliki reservasi aktif di ${mall_info.nama}. Pilih slot tersedia pada denah untuk memesan.</div>`;
    } else {
        listEl.innerHTML = my_bookings.map(item => {
            const itemStr = JSON.stringify(item).replace(/'/g, '&#39;');
            return `
                <div class="corp-list-row is-mine-row">
                    <div>
                        <strong>Slot ${item.kode_slot} • ${item.plat_nomor}</strong>
                        <p>${item.tarif} • Selesai ${item.jam_selesai} (${item.sisa_waktu})</p>
                    </div>
                    <div style="display:flex; gap:6px;">
                        <button type="button" class="corp-btn-outline-sm" onclick='bukaModalEtiket(${itemStr})'>E-Tiket</button>
                        ${item.waktu_habis
                            ? `<button type="button" class="corp-btn-primary-sm" onclick="rilisSlot(${item.id}, 'selesai')">Selesai</button>`
                            : `<button type="button" class="corp-btn-danger-sm" onclick='bukaModalBatal(${itemStr})'>Batal</button>`
                        }
                    </div>
                </div>
            `;
        }).join('');
    }

    // Render Riwayat & E-Tiket
    const histList = my_history || [];
    document.getElementById('myHistoryCount').textContent = histList.length;
    const histEl = document.getElementById('myHistoryContainer');
    if (histList.length === 0) {
        histEl.innerHTML = `<div class="corp-empty" style="grid-column: 1 / -1;">Belum ada riwayat transaksi parkir untuk akun ini.</div>`;
    } else {
        histEl.innerHTML = histList.map(h => {
            const hStr = JSON.stringify(h).replace(/'/g, '&#39;');
            const statusLabel = h.is_dibatalkan
                ? `<span class="badge-occ">Dibatalkan</span>`
                : `<span class="badge-avail">${h.sisa_waktu}</span>`;
            return `
                <div class="corp-list-row">
                    <div>
                        <strong>${h.kode_tiket} — ${h.mall_nama} (Slot ${h.kode_slot})</strong>
                        <p>Plat ${h.plat_nomor} • ${h.durasi_jam} Jam • ${h.tarif}</p>
                        <div style="margin-top:4px;">${statusLabel}</div>
                    </div>
                    <button type="button" class="corp-btn-outline-sm" onclick='bukaModalEtiket(${hStr})'>Lihat Tiket</button>
                </div>
            `;
        }).join('');
    }
}

function renderBayButton(slot) {
    if (slot.status === 'KOSONG') {
        return `
            <button type="button" class="corp-bay-btn is-avail" onclick="bukaModalParkir('${slot.kode}')">
                <span class="bay-code">${slot.kode}</span>
                <span class="bay-state">Tersedia</span>
            </button>
        `;
    }
    const mineCls = slot.is_owner ? 'is-mine' : '';
    const slotJson = JSON.stringify(slot).replace(/'/g, '&#39;');
    return `
        <button type="button" class="corp-bay-btn is-occ ${mineCls}" onclick='bukaModalDetailTerisi(${slotJson})'>
            <span class="bay-code">${slot.kode}</span>
            <span class="bay-state">Sudah Terisi</span>
            <span class="bay-time">${slot.sisa_waktu}</span>
        </button>
    `;
}

function pilihLantaiUser(nomorLantai) {
    activeFloorUser = nomorLantai;
    renderUserDashboard();
}

function hitungSimulasiTarif() {
    const jam = parseInt(document.getElementById('simDurasiRange').value, 10) || 1;
    const normal = jam <= 1 ? 5000 : 5000 + (jam - 1) * 3000;
    const member = normal - Math.floor(normal * 0.10);
    document.getElementById('simJamText').textContent = `${jam} Jam`;
    document.getElementById('simTarifTamu').textContent = formatRupiah(normal);
    document.getElementById('simTarifMember').textContent = formatRupiah(member);
}

// ==================== RENDER DASHBOARD ADMIN ====================
function renderAdminDashboard() {
    const { mall_info, lantai_data, stats, admin_data } = appState;
    if (!admin_data) return;

    document.getElementById('adminMallTitle').textContent = mall_info.nama;
    document.getElementById('adminMallSub').textContent = `${mall_info.subjudul} • ${mall_info.alamat}`;
    document.getElementById('adminTabMallA').classList.toggle('active', mall_info.id === 'MALL_A');
    document.getElementById('adminTabMallB').classList.toggle('active', mall_info.id === 'MALL_B');

    document.getElementById('adminPendapatan').textContent = admin_data.pendapatan_rp;
    document.getElementById('adminTransaksiSub').textContent = `${admin_data.total_aktif_semua_mall} aktif • ${admin_data.log_pembatalan.length} batal`;
    document.getElementById('adminOkupansi').textContent = `${stats.jumlah_terisi} / ${stats.total_slot}`;
    document.getElementById('adminKosongSub').textContent = `${stats.jumlah_kosong} slot tersedia`;
    document.getElementById('adminMemberTotal').textContent = admin_data.daftar_member.length;

    const banner = document.getElementById('adminCancelBanner');
    if (admin_data.log_pembatalan.length > 0) {
        banner.style.display = 'block';
        banner.innerHTML = `
            <div class="corp-notice-head">
                <div>
                    <strong>Laporan Pembatalan Booking (${admin_data.log_pembatalan.length})</strong>
                    <span>Dibatalkan sebelum durasi selesai (Non-Refundable)</span>
                </div>
                <button type="button" class="corp-btn-outline-sm" onclick="adminAksi('hapus_semua_notif')">Tandai Semua Dibaca</button>
            </div>
            <div class="corp-notice-list">
                ${admin_data.log_pembatalan.map(b => `
                    <div class="corp-notice-item">
                        <div>
                            <span class="corp-pill-neutral">${b.mall_nama} • Slot ${b.kode_slot}</span>
                            <strong>${b.nama}</strong> (${b.no_hp}) • Plat <strong>${b.plat_nomor}</strong>
                            <small>Dibatalkan ${b.waktu_batal} • Nominal ${b.tarif}</small>
                        </div>
                        <button type="button" class="corp-btn-ghost-sm" onclick="adminAksi('hapus_notif', ${b.id})">Tutup</button>
                    </div>
                `).join('')}
            </div>
        `;
    } else {
        banner.style.display = 'none';
    }

    const colsCls = (mall_info.id === 'MALL_B') ? 'cols-4' : 'cols-5';
    document.getElementById('adminSlotsContainer').innerHTML = lantai_data.map(lt => `
        <div class="corp-floor-block">
            <div class="corp-floor-bar">
                <span>${lt.nama}</span>
                <span>${lt.slots.length} Slot</span>
            </div>
            <div class="corp-admin-slots ${colsCls}">
                ${lt.slots.map(s => s.status === 'KOSONG' ? `
                    <div class="corp-slot-tile is-empty">
                        <div class="tile-top"><strong>${s.kode}</strong><span class="badge-avail">Kosong</span></div>
                        <div class="tile-mid">Tersedia</div>
                    </div>
                ` : `
                    <div class="corp-slot-tile is-occupied">
                        <div class="tile-top"><strong>${s.kode}</strong><span class="badge-occ">Terisi</span></div>
                        <div class="tile-mid">
                            <div class="tile-plat">${s.plat_nomor}</div>
                            <div class="tile-meta">${s.nama}</div>
                            <div class="tile-meta">${s.tarif} • ${s.sisa_waktu}</div>
                        </div>
                        <button type="button" class="corp-btn-tile-clear" onclick="rilisSlot(${s.id_data}, 'admin')">Kosongkan</button>
                    </div>
                `).join('')}
            </div>
        </div>
    `).join('');

    const aktifList = admin_data.daftar_aktif_mall;
    document.getElementById('adminAktifCount').textContent = aktifList.length;
    document.getElementById('adminAktifList').innerHTML = aktifList.length === 0
        ? `<div class="corp-empty">Belum ada kendaraan aktif di mall ini.</div>`
        : aktifList.map(item => `
            <div class="corp-list-row">
                <div>
                    <strong>${item.plat_nomor} — Slot ${item.kode_slot}</strong>
                    <p>${item.nama} (${item.no_hp}) • ${item.tarif} • Selesai ${item.jam_selesai}</p>
                </div>
                <button type="button" class="corp-btn-outline-sm" onclick="rilisSlot(${item.id}, 'admin')">Kosongkan</button>
            </div>
        `).join('');

    const mList = admin_data.daftar_member;
    document.getElementById('adminMemberCount').textContent = mList.length;
    document.getElementById('adminMemberList').innerHTML = mList.length === 0
        ? `<div class="corp-empty">Belum ada member terdaftar.</div>`
        : mList.map(m => `
            <div class="corp-list-row">
                <div>
                    <strong>${m.nama} (${m.plat_nomor})</strong>
                    <p>No. HP: ${m.no_hp}</p>
                </div>
                <button type="button" class="corp-btn-danger-sm" onclick="adminAksi('hapus_member', ${m.id}, '${m.nama}')">Hapus</button>
            </div>
        `).join('');
}

// ==================== MODAL & AKSI BOOKING ====================
function isiOpsiDurasi() {
    const sel = document.getElementById('durasi');
    if (!sel || sel.options.length > 0) return;
    for (let i = 1; i <= 24; i++) {
        const opt = document.createElement('option');
        opt.value = i;
        opt.textContent = `${i} Jam`;
        sel.appendChild(opt);
    }
}

function updateTarifModal() {
    const durasi = parseInt(document.getElementById('durasi').value, 10) || 1;
    const isMember = (appState.user.mode === 'member');
    const tarifNormal = durasi <= 1 ? 5000 : 5000 + (durasi - 1) * 3000;
    const diskon = isMember ? Math.floor(tarifNormal * 0.10) : 0;
    const totalAkhir = tarifNormal - diskon;

    document.getElementById('previewTarifNormal').textContent = formatRupiah(tarifNormal);
    document.getElementById('rowDiskonMember').style.display = isMember ? 'flex' : 'none';
    document.getElementById('previewDiskon').textContent = '- ' + formatRupiah(diskon);
    document.getElementById('previewHarga').textContent = formatRupiah(totalAkhir);
    document.getElementById('payTotalBig').textContent = formatRupiah(totalAkhir);
}

function pilihModePlat(mode) {
    const inputPlat = document.getElementById('plat_nomor');
    const btnLama = document.getElementById('btnPlatLama');
    const btnBaru = document.getElementById('btnPlatBaru');

    if (mode === 'lama') {
        inputPlat.value = appState.user.plat_member;
        inputPlat.readOnly = true;
        btnLama.classList.add('active');
        btnBaru.classList.remove('active');
    } else {
        inputPlat.value = '';
        inputPlat.readOnly = false;
        inputPlat.focus();
        btnLama.classList.remove('active');
        btnBaru.classList.add('active');
    }
}

function bukaModalParkir(kodeSlot) {
    isiOpsiDurasi();
    const isMember = (appState.user.mode === 'member');

    document.getElementById('slot_pilihan').value = kodeSlot;
    document.getElementById('modalTitle').textContent = 'Reservasi Slot ' + kodeSlot;
    document.getElementById('paySlotLabel').textContent = kodeSlot;

    const tabs = document.getElementById('memberPlatTabs');
    if (isMember) {
        document.getElementById('nama_pengendara').value = appState.user.nama;
        document.getElementById('no_hp_booking').value = appState.user.no_hp;
        tabs.style.display = 'inline-flex';
        document.getElementById('btnPlatLama').textContent = `Plat Terdaftar (${appState.user.plat_member})`;
        pilihModePlat('lama');
    } else {
        document.getElementById('nama_pengendara').value = '';
        document.getElementById('no_hp_booking').value = '';
        document.getElementById('plat_nomor').value = '';
        document.getElementById('plat_nomor').readOnly = false;
        tabs.style.display = 'none';
    }

    document.getElementById('durasi').value = '1';
    kembaliKeData();
    updateTarifModal();
    document.getElementById('modalParkir').classList.add('active');
}

function tutupModalParkir() {
    document.getElementById('modalParkir').classList.remove('active');
}

function lanjutKePembayaran() {
    const nama = document.getElementById('nama_pengendara').value.trim();
    const hp = document.getElementById('no_hp_booking').value.trim();
    const plat = document.getElementById('plat_nomor').value.trim();
    if (!nama || !hp || !plat) {
        alert('Harap lengkapi Nama, Nomor HP, dan Plat Kendaraan terlebih dahulu.');
        return;
    }
    updateTarifModal();
    document.getElementById('stepData').style.display = 'none';
    document.getElementById('stepPayment').style.display = 'block';
    document.getElementById('modalStepTag').textContent = 'Langkah 2 dari 2 • Pembayaran';
}

function kembaliKeData() {
    document.getElementById('stepData').style.display = 'block';
    document.getElementById('stepPayment').style.display = 'none';
    document.getElementById('modalStepTag').textContent = 'Langkah 1 dari 2 • Data Kendaraan';
}

function pilihMetodeBayar(metode) {
    document.getElementById('metode_bayar').value = metode;
    document.getElementById('cardQris').classList.toggle('active', metode === 'QRIS');
    document.getElementById('cardKasir').classList.toggle('active', metode === 'KASIR');
    document.getElementById('qrisBox').style.display = metode === 'QRIS' ? 'block' : 'none';
    document.getElementById('kasirBox').style.display = metode === 'KASIR' ? 'block' : 'none';
}

async function submitBooking(e) {
    e.preventDefault();
    const btn = document.getElementById('btnConfirmBooking');
    btn.disabled = true;
    btn.textContent = 'Memproses...';

    try {
        const payload = {
            slot_pilihan: document.getElementById('slot_pilihan').value,
            nama_pengendara: document.getElementById('nama_pengendara').value.trim(),
            no_hp: document.getElementById('no_hp_booking').value.trim(),
            plat_nomor: document.getElementById('plat_nomor').value.trim().toUpperCase(),
            durasi: parseInt(document.getElementById('durasi').value, 10),
            metode_bayar: document.getElementById('metode_bayar').value
        };

        const res = await fetch('/api/book', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(payload)
        });
        const out = await res.json();
        if (!out.ok) {
            alert(out.error || 'Gagal melakukan booking.');
        } else {
            tutupModalParkir();
            await muatStateAplikasi();
        }
    } finally {
        btn.disabled = false;
        btn.textContent = 'Konfirmasi Booking';
    }
}

// ==================== E-TIKET, DETAIL SLOT & PEMBATALAN ====================
function bukaModalEtiket(item) {
    document.getElementById('tiketKodeLabel').textContent = item.kode_tiket || 'SP-TICKET';
    document.getElementById('tiketMallNama').textContent = item.mall_nama || appState.mall_info.nama;
    document.getElementById('tiketSlotBadge').textContent = 'SLOT ' + (item.kode_slot || item.kode);
    document.getElementById('tiketPlat').textContent = item.plat_nomor || '-';
    document.getElementById('tiketNama').textContent = item.nama || appState.user.nama;
    document.getElementById('tiketMulai').textContent = item.jam_mulai || '-';
    document.getElementById('tiketSelesai').textContent = item.jam_selesai || '-';
    document.getElementById('tiketMetode').textContent = item.metode || 'LUNAS VIA QRIS';
    document.getElementById('tiketTotal').textContent = item.tarif || '-';
    document.getElementById('modalEtiket').classList.add('active');
}

function tutupModalEtiket() {
    document.getElementById('modalEtiket').classList.remove('active');
}

function bukaModalDetailTerisi(slot) {
    document.getElementById('detailSlotTitle').textContent = 'Slot Parkir ' + slot.kode;
    document.getElementById('detailSlotKode').textContent = slot.kode;
    document.getElementById('detailSlotSelesai').textContent = slot.jam_selesai;
    document.getElementById('detailSlotSisa').textContent = slot.sisa_waktu;

    const ownerSec = document.getElementById('detailOwnerSection');
    const otherSec = document.getElementById('detailOtherSection');

    if (slot.is_owner) {
        ownerSec.style.display = 'block';
        otherSec.style.display = 'none';
        document.getElementById('detailOwnerPlat').textContent = slot.plat_nomor;

        document.getElementById('btnLihatTiketDariDetail').onclick = () => {
            tutupModalDetailTerisi();
            bukaModalEtiket({
                kode_tiket: slot.kode_tiket,
                mall_nama: appState.mall_info.nama,
                kode_slot: slot.kode,
                plat_nomor: slot.plat_nomor,
                nama: slot.nama,
                jam_mulai: slot.jam_mulai,
                jam_selesai: slot.jam_selesai,
                metode: slot.metode,
                tarif: slot.tarif
            });
        };

        const btnSelesai = document.getElementById('btnOwnerSelesai');
        const btnBatal = document.getElementById('btnTriggerBatalDariDetail');

        if (slot.waktu_habis) {
            btnSelesai.style.display = 'block';
            btnSelesai.onclick = async () => {
                tutupModalDetailTerisi();
                await rilisSlot(slot.id_data, 'selesai');
            };
            btnBatal.style.display = 'none';
        } else {
            btnSelesai.style.display = 'none';
            btnBatal.style.display = 'block';
            btnBatal.onclick = () => {
                tutupModalDetailTerisi();
                bukaModalBatal({
                    id: slot.id_data,
                    kode_slot: slot.kode,
                    plat_nomor: slot.plat_nomor,
                    tarif: slot.tarif,
                    sisa_waktu: slot.sisa_waktu
                });
            };
        }
    } else {
        ownerSec.style.display = 'none';
        otherSec.style.display = 'block';
    }

    document.getElementById('modalDetailTerisi').classList.add('active');
}

function tutupModalDetailTerisi() {
    document.getElementById('modalDetailTerisi').classList.remove('active');
}

function bukaModalBatal(item) {
    document.getElementById('batalKodeSlot').textContent = item.kode_slot;
    document.getElementById('batalPlat').textContent = item.plat_nomor;
    document.getElementById('batalNominal').textContent = item.tarif;
    document.getElementById('batalSisaWaktu').textContent = item.sisa_waktu;

    document.getElementById('btnKonfirmasiBatalFinal').onclick = async () => {
        tutupModalBatal();
        await rilisSlot(item.id, 'batal');
    };

    document.getElementById('modalBatal').classList.add('active');
}

function tutupModalBatal() {
    document.getElementById('modalBatal').classList.remove('active');
}

async function rilisSlot(idData, jenisKeluar) {
    const res = await fetch('/api/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ keluar_id: idData, jenis_keluar: jenisKeluar })
    });
    const out = await res.json();
    if (!out.ok && out.error) alert(out.error);
    await muatStateAplikasi();
}

async function adminAksi(aksi, id = null, label = '') {
    if (aksi === 'reset_semua' && !confirm('Kosongkan semua slot di mall ini sekarang?')) return;
    if (aksi === 'hapus_member' && !confirm(`Hapus member ${label} secara permanen?`)) return;

    await fetch('/api/admin/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ aksi, id })
    });
    await muatStateAplikasi();
}

// ==================== TANGGAL & JAM REAL-TIME ====================
function updateLiveClock() {
    const now = new Date();
    const hari = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const bulan = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

    const tglStr = `${hari[now.getDay()]}, ${now.getDate()} ${bulan[now.getMonth()]} ${now.getFullYear()}`;
    const jamStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')} WIB`;

    ['liveDateUser', 'liveDateAdmin'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = tglStr;
    });
    ['liveClockUser', 'liveClockAdmin'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = jamStr;
    });
}

document.addEventListener('DOMContentLoaded', () => {
    updateLiveClock();
    setInterval(updateLiveClock, 1000);
    muatStateAplikasi();
});