import os
import re
import hmac
import uuid
import time
import traceback
from datetime import datetime, timedelta, timezone
from flask import Flask, request, session, jsonify
from flask_sqlalchemy import SQLAlchemy

app = Flask(__name__)
app.secret_key = os.environ.get('SECRET_KEY', 'smart-parking-esa-unggul-2026-secure-v2')
app.config['SESSION_COOKIE_HTTPONLY'] = True
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'

# Hanya menerima password valid ADM1#2026
VALID_ADMIN_PASSWORD = os.environ.get('ADMIN_PASSWORD', 'ADM1#2026').strip()
MAX_ADMIN_ATTEMPTS = 2
LOCKOUT_SECONDS = 300  # Kunci 5 menit setelah 2x salah

database_url = os.environ.get('DATABASE_URL', '').strip()
if not database_url:
    database_url = 'sqlite:////tmp/lokal.db'
elif database_url.startswith("postgres://"):
    database_url = database_url.replace("postgres://", "postgresql://", 1)

app.config['SQLALCHEMY_DATABASE_URI'] = database_url
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
app.config['SQLALCHEMY_ENGINE_OPTIONS'] = {
    "pool_pre_ping": True,
    "pool_recycle": 300,
}

db = SQLAlchemy(app)
WIB = timezone(timedelta(hours=7))

MALL_CONFIG = {
    'MALL_A': {
        'id': 'MALL_A',
        'nama': 'Mall A — Grand Central',
        'subjudul': 'Gedung Parkir 2 Lantai (Lantai 1 & Lantai 2)',
        'jumlah_lantai': 2,
        'lantai': [
            {'nama': 'Lantai 1 (Zona Utama)', 'slots': [f'A{i}' for i in range(1, 11)]},
            {'nama': 'Lantai 2 (Zona Atas)', 'slots': [f'B{i}' for i in range(1, 11)]}
        ],
        'semua_slot': [f'A{i}' for i in range(1, 11)] + [f'B{i}' for i in range(1, 11)]
    },
    'MALL_B': {
        'id': 'MALL_B',
        'nama': 'Mall B — Plaza Sentral',
        'subjudul': 'Area Parkir 1 Lantai (Wide Single-Deck)',
        'jumlah_lantai': 1,
        'lantai': [
            {'nama': 'Lantai Dasar (Single Deck)', 'slots': [f'P{i}' for i in range(1, 13)]}
        ],
        'semua_slot': [f'P{i}' for i in range(1, 13)]
    }
}

class DataParkir(db.Model):
    __tablename__ = 'data_parkir'
    id = db.Column(db.Integer, primary_key=True)
    plat_nomor = db.Column(db.String(20), nullable=False)
    keterangan = db.Column(db.Text, nullable=False)

class MemberParkir(db.Model):
    __tablename__ = 'member_parkir'
    id = db.Column(db.Integer, primary_key=True)
    no_hp = db.Column(db.String(25), unique=True, nullable=False)
    nama = db.Column(db.String(100), nullable=False)
    plat_nomor = db.Column(db.String(20), nullable=False)

def init_db_safe():
    try:
        db.create_all()
    except Exception as e:
        print("DB Init Warning:", e)

def normalize_plate(raw_plate):
    cleaned = re.sub(r'\s+', ' ', (raw_plate or '').strip().upper())
    match = re.match(r'^([A-Z]{1,2})\s*(\d{1,4})\s*([A-Z]{0,3})$', cleaned)
    if not match:
        return None
    parts = [p for p in match.groups() if p]
    return ' '.join(parts)

def get_current_owner_id():
    if session.get('mode') == 'member' and session.get('no_hp'):
        return f"MEM_{session.get('no_hp').strip()}"
    if not session.get('guest_uid'):
        session['guest_uid'] = f"GST_{uuid.uuid4().hex[:10]}"
    return session['guest_uid']

def hitung_tarif_akhir(durasi_jam, is_member=False):
    tarif_dasar = 5000 if durasi_jam <= 1 else 5000 + (durasi_jam - 1) * 3000
    if is_member:
        diskon = int(tarif_dasar * 0.10)
        return tarif_dasar, diskon, tarif_dasar - diskon
    return tarif_dasar, 0, tarif_dasar

def check_admin_lockout():
    lock_until = session.get('admin_lock_until', 0)
    now_ts = time.time()
    if lock_until > now_ts:
        return True, int(lock_until - now_ts)
    if lock_until and lock_until <= now_ts:
        session.pop('admin_lock_until', None)
        session['admin_failed_attempts'] = 0
    return False, 0

def parse_booking_info(item, now_wib, current_owner=''):
    ket = item.keterangan or ''
    is_dibatalkan = ('STATUS: DIBATALKAN' in ket)

    mall_match = re.search(r'Mall:\s*(MALL_[AB])', ket)
    mall_id = mall_match.group(1) if mall_match else 'MALL_A'

    slot_match = re.search(r'Slot[:\s]+([ABP]\d{1,2})\b', ket, re.IGNORECASE)
    if not slot_match:
        slot_match = re.search(r'\b([ABP]\d{1,2})\b', ket, re.IGNORECASE)
    kode_slot = slot_match.group(1).upper() if slot_match else ''

    tiket_match = re.search(r'Tiket:\s*(SPK-[A-Z0-9]+)', ket)
    kode_tiket = tiket_match.group(1) if tiket_match else f"SPK-{item.id:04d}"

    owner_match = re.search(r'OwnerID:\s*([^|\s]+)', ket)
    owner_id = owner_match.group(1).strip() if owner_match else ''

    nama_match = re.search(r'Nama:\s*([^(|]+)', ket)
    hp_match = re.search(r'Nama:\s*[^(]+\(([^)]+)\)', ket)
    tarif_match = re.search(r'Total:\s*(Rp[\d.]+)', ket)
    bayar_match = re.search(r'(LUNAS VIA QRIS|BAYAR DI KASIR[^|]*)', ket)
    durasi_match = re.search(r'Durasi:\s*(\d+)\s*Jam', ket)
    end_match = re.search(r'Selesai:\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})', ket)
    batal_time_match = re.search(r'WaktuBatal:\s*([^|]+)', ket)

    durasi_jam = int(durasi_match.group(1)) if durasi_match else 1
    waktu_habis = False
    overtime_menit = 0
    sisa_waktu_teks = f"{durasi_jam} Jam"
    jam_selesai_teks = "-"

    if end_match:
        jam_selesai_teks = end_match.group(1).split(' ')[1] + " WIB"
        try:
            dt_end = datetime.strptime(end_match.group(1), "%Y-%m-%d %H:%M").replace(tzinfo=WIB)
            if now_wib >= dt_end:
                waktu_habis = True
                overtime_menit = int((now_wib - dt_end).total_seconds() // 60)
                sisa_waktu_teks = f"Habis (+{overtime_menit}m)" if overtime_menit > 0 else "Waktu Habis"
            else:
                diff = dt_end - now_wib
                total_menit = int(diff.total_seconds() // 60)
                jam_sisa = total_menit // 60
                menit_sisa = total_menit % 60
                sisa_waktu_teks = f"{jam_sisa}j {menit_sisa}m lagi" if jam_sisa > 0 else f"{menit_sisa}m lagi"
        except Exception:
            waktu_habis = False

    no_hp_val = hp_match.group(1).strip() if hp_match else '-'
    owned_ids = session.get('owned_booking_ids', [])

    is_owner = False
    if item.id in owned_ids:
        is_owner = True
    elif current_owner and owner_id and current_owner == owner_id:
        is_owner = True
    elif session.get('mode') == 'member' and session.get('no_hp') and session.get('no_hp').strip() == no_hp_val:
        is_owner = True

    tarif_str = tarif_match.group(1).strip() if tarif_match else 'Rp5.000'
    angka_tarif = int(re.sub(r'[^\d]', '', tarif_str) or 0)

    return {
        'id': item.id,
        'kode_tiket': kode_tiket,
        'is_dibatalkan': is_dibatalkan,
        'is_owner': is_owner,
        'mall_id': mall_id,
        'mall_nama': MALL_CONFIG[mall_id]['nama'],
        'kode_slot': kode_slot,
        'plat_nomor': item.plat_nomor,
        'nama': nama_match.group(1).strip() if nama_match else '-',
        'no_hp': no_hp_val,
        'tarif': tarif_str,
        'angka_tarif': angka_tarif,
        'metode': bayar_match.group(1).strip() if bayar_match else 'TERBOOKING',
        'durasi_jam': durasi_jam,
        'jam_selesai': jam_selesai_teks,
        'waktu_habis': waktu_habis,
        'overtime_menit': overtime_menit,
        'sisa_waktu': sisa_waktu_teks,
        'waktu_batal': batal_time_match.group(1).strip() if batal_time_match else '-'
    }

def build_state_payload():
    init_db_safe()
    selected_mall = session.get('selected_mall', 'MALL_A')
    if selected_mall not in MALL_CONFIG:
        selected_mall = 'MALL_A'

    mode = session.get('mode')
    is_locked, lock_remaining = check_admin_lockout()

    if not mode:
        return {
            'authenticated': False,
            'admin_lockout': {'locked': is_locked, 'remaining_seconds': lock_remaining},
            'failed_attempts': session.get('admin_failed_attempts', 0),
            'max_attempts': MAX_ADMIN_ATTEMPTS
        }

    now_wib = datetime.now(WIB)
    current_owner = get_current_owner_id() if mode in ['member', 'guest'] else ''
    daftar_raw = DataParkir.query.order_by(DataParkir.id.desc()).all()
    daftar_member = MemberParkir.query.order_by(MemberParkir.id.desc()).all()

    total_pendapatan = 0
    pendapatan_qris = 0
    pendapatan_kasir = 0
    parsed_aktif = []
    log_pembatalan = []
    terisi_per_mall = {'MALL_A': {}, 'MALL_B': {}}

    for item in daftar_raw:
        info = parse_booking_info(item, now_wib, current_owner)
        total_pendapatan += info['angka_tarif']
        if 'QRIS' in info['metode']:
            pendapatan_qris += info['angka_tarif']
        else:
            pendapatan_kasir += info['angka_tarif']

        if info['is_dibatalkan']:
            if mode == 'admin':
                log_pembatalan.append(info)
            continue

        if not info['kode_slot']:
            continue

        parsed_aktif.append(info)
        m_id = info['mall_id']
        k_slot = info['kode_slot']
        if m_id in terisi_per_mall and k_slot not in terisi_per_mall[m_id]:
            terisi_per_mall[m_id][k_slot] = info

    mall_info = MALL_CONFIG[selected_mall]
    slot_map = terisi_per_mall[mall_info['id']]

    lantai_data = []
    for lt in mall_info['lantai']:
        slot_items = []
        for kode in lt['slots']:
            if kode in slot_map:
                d = slot_map[kode]
                # Sembunyikan detail pribadi pengguna lain jika bukan admin & bukan pemilik
                visible_nama = d['nama'] if (mode == 'admin' or d['is_owner']) else 'Pengguna Terdaftar'
                visible_tiket = d['kode_tiket'] if (mode == 'admin' or d['is_owner']) else '***'
                slot_items.append({
                    'kode': kode,
                    'status': 'TERISI',
                    'id_data': d['id'] if (mode == 'admin' or d['is_owner']) else None,
                    'kode_tiket': visible_tiket,
                    'is_owner': d['is_owner'],
                    'plat_nomor': d['plat_nomor'],
                    'nama': visible_nama,
                    'tarif': d['tarif'],
                    'metode': d['metode'],
                    'jam_selesai': d['jam_selesai'],
                    'waktu_habis': d['waktu_habis'],
                    'sisa_waktu': d['sisa_waktu']
                })
            else:
                slot_items.append({
                    'kode': kode,
                    'status': 'KOSONG',
                    'id_data': None,
                    'kode_tiket': '-',
                    'is_owner': False,
                    'plat_nomor': '-',
                    'nama': '-',
                    'tarif': '-',
                    'metode': '-',
                    'jam_selesai': '-',
                    'waktu_habis': True,
                    'sisa_waktu': '-'
                })
        lantai_data.append({'nama': lt['nama'], 'slots': slot_items})

    total_slot = len(mall_info['semua_slot'])
    jumlah_terisi = len(slot_map)
    jumlah_kosong = total_slot - jumlah_terisi
    okupansi_persen = round((jumlah_terisi / total_slot) * 100) if total_slot else 0

    payload = {
        'authenticated': True,
        'mode': mode,
        'is_member': (mode == 'member'),
        'user': {
            'nama': session.get('nama', 'Pengunjung'),
            'no_hp': session.get('no_hp', ''),
            'plat_member': session.get('plat_member', '')
        },
        'mall_info': mall_info,
        'lantai_data': lantai_data,
        'stats': {
            'total_slot': total_slot,
            'jumlah_kosong': jumlah_kosong,
            'jumlah_terisi': jumlah_terisi,
            'okupansi_persen': okupansi_persen,
            'pendapatan_rp': f"Rp{total_pendapatan:,}".replace(",", "."),
            'pendapatan_qris_rp': f"Rp{pendapatan_qris:,}".replace(",", "."),
            'pendapatan_kasir_rp': f"Rp{pendapatan_kasir:,}".replace(",", "."),
            'total_aktif': len(parsed_aktif),
            'total_batal': len(log_pembatalan),
            'total_member': len(daftar_member)
        }
    }

    if mode == 'admin':
        payload['daftar_data'] = [p for p in parsed_aktif if p['mall_id'] == mall_info['id']]
        payload['log_pembatalan'] = log_pembatalan
        payload['daftar_member'] = [
            {'id': m.id, 'nama': m.nama, 'no_hp': m.no_hp, 'plat_nomor': m.plat_nomor}
            for m in daftar_member
        ]
    else:
        payload['my_bookings'] = [p for p in parsed_aktif if p['is_owner']]

    return payload

@app.route('/api/state', methods=['GET'])
def api_state():
    return jsonify(build_state_payload())

@app.route('/api/select-mall', methods=['POST'])
def api_select_mall():
    data = request.get_json() or {}
    mall = data.get('mall')
    if mall in MALL_CONFIG:
        session['selected_mall'] = mall
    return jsonify(build_state_payload())

@app.route('/api/logout', methods=['POST'])
def api_logout():
    # Pertahankan status lockout admin jika sedang terblokir
    lock_until = session.get('admin_lock_until')
    failed = session.get('admin_failed_attempts')
    session.clear()
    if lock_until:
        session['admin_lock_until'] = lock_until
    if failed:
        session['admin_failed_attempts'] = failed
    return jsonify(build_state_payload())

@app.route('/api/auth/admin', methods=['POST'])
def api_auth_admin():
    is_locked, remaining = check_admin_lockout()
    if is_locked:
        return jsonify({
            'success': False,
            'locked': True,
            'remaining_seconds': remaining,
            'message': f'Akses Admin dikunci sementara karena 2x salah password. Coba lagi dalam {remaining} detik.'
        }), 429

    data = request.get_json() or {}
    pw = (data.get('password') or '').strip()

    # Validasi ketat menggunakan constant-time comparison
    if pw and hmac.compare_digest(pw, VALID_ADMIN_PASSWORD):
        session.pop('admin_failed_attempts', None)
        session.pop('admin_lock_until', None)
        session['mode'] = 'admin'
        session['nama'] = 'Administrator Utama'
        return jsonify({'success': True, 'state': build_state_payload()})

    attempts = session.get('admin_failed_attempts', 0) + 1
    session['admin_failed_attempts'] = attempts

    if attempts >= MAX_ADMIN_ATTEMPTS:
        session['admin_lock_until'] = time.time() + LOCKOUT_SECONDS
        return jsonify({
            'success': False,
            'locked': True,
            'remaining_seconds': LOCKOUT_SECONDS,
            'message': 'Password salah 2x! Akses Admin ditolak dan dikunci selama 5 menit.'
        }), 429

    sisa = MAX_ADMIN_ATTEMPTS - attempts
    return jsonify({
        'success': False,
        'locked': False,
        'failed_attempts': attempts,
        'message': f'Password Admin ditolak! Sisa kesempatan percobaan: {sisa}x lagi.'
    }), 401

@app.route('/api/auth/user', methods=['POST'])
def api_auth_user():
    init_db_safe()
    data = request.get_json() or {}
    aksi = data.get('aksi', 'member')

    if aksi == 'guest':
        session['mode'] = 'guest'
        session['nama'] = 'Pengunjung Tamu'
        session['no_hp'] = ''
        session['plat_member'] = ''
        session['guest_uid'] = f"GST_{uuid.uuid4().hex[:10]}"
        session['owned_booking_ids'] = []
        return jsonify({'success': True, 'state': build_state_payload()})

    no_hp = (data.get('no_hp') or '').strip()
    nama = (data.get('nama') or '').strip()
    plat_raw = (data.get('plat_nomor') or '').strip()
    plat = normalize_plate(plat_raw)

    if not no_hp or not nama or not plat_raw:
        return jsonify({'success': False, 'message': 'Wajib mengisi No. HP, Nama, dan Plat Kendaraan!'}), 400
    if not re.match(r'^08\d{8,12}$', no_hp):
        return jsonify({'success': False, 'message': 'Format Nomor HP tidak valid (gunakan awalan 08, 10–14 digit).'}), 400
    if not plat:
        return jsonify({'success': False, 'message': 'Format Plat Nomor tidak valid (contoh: B 1234 XYZ).'}), 400

    member = MemberParkir.query.filter_by(no_hp=no_hp).first()
    if member:
        member.nama = nama
        member.plat_nomor = plat
    else:
        member = MemberParkir(no_hp=no_hp, nama=nama, plat_nomor=plat)
        db.session.add(member)
    db.session.commit()

    session['mode'] = 'member'
    session['nama'] = member.nama
    session['no_hp'] = member.no_hp
    session['plat_member'] = member.plat_nomor
    return jsonify({'success': True, 'state': build_state_payload()})

@app.route('/api/book', methods=['POST'])
def api_book():
    mode = session.get('mode')
    if mode not in ['member', 'guest']:
        return jsonify({'success': False, 'message': 'Silakan login sebagai pengunjung/member terlebih dahulu.'}), 401

    init_db_safe()
    data = request.get_json() or {}
    nama_pengendara = (data.get('nama_pengendara') or '').strip()
    no_hp = (data.get('no_hp') or '').strip()
    plat = normalize_plate(data.get('plat_nomor'))
    slot_pilihan = (data.get('slot_pilihan') or '').strip().upper()
    durasi = max(1, min(24, int(data.get('durasi') or 1)))
    metode_bayar = (data.get('metode_bayar') or 'QRIS').strip().upper()
    mall_id = session.get('selected_mall', 'MALL_A')
    owner_id = get_current_owner_id()
    is_member = (mode == 'member')

    if not nama_pengendara or not no_hp or not plat:
        return jsonify({'success': False, 'message': 'Nama, Nomor HP, dan format Plat Nomor yang valid wajib diisi.'}), 400

    valid_slots = MALL_CONFIG.get(mall_id, MALL_CONFIG['MALL_A'])['semua_slot']
    if slot_pilihan not in valid_slots:
        return jsonify({'success': False, 'message': 'Kode slot tidak valid untuk mall ini.'}), 400

    # Cek double booking & apakah slot sudah terisi
    now_wib = datetime.now(WIB)
    for row in DataParkir.query.all():
        info = parse_booking_info(row, now_wib)
        if info['is_dibatalkan']:
            continue
        if info['plat_nomor'] == plat:
            return jsonify({
                'success': False,
                'message': f"Kendaraan {plat} masih tercatat aktif di {info['mall_nama']} (Slot {info['kode_slot']})."
            }), 400
        if info['mall_id'] == mall_id and info['kode_slot'] == slot_pilihan:
            return jsonify({'success': False, 'message': f'Slot {slot_pilihan} baru saja terisi oleh kendaraan lain.'}), 400

    _, diskon, total_bayar = hitung_tarif_akhir(durasi, is_member)
    tarif_rp = f"Rp{total_bayar:,}".replace(",", ".")
    status_member = "MEMBER (Diskon 10%)" if is_member else "NON-MEMBER"
    status_bayar = "LUNAS VIA QRIS" if metode_bayar == "QRIS" else "BAYAR DI KASIR (TERVERIFIKASI)"
    kode_tiket = f"SPK-{uuid.uuid4().hex[:6].upper()}"
    waktu_selesai_dt = now_wib + timedelta(hours=durasi)
    waktu_selesai = waktu_selesai_dt.strftime("%Y-%m-%d %H:%M")

    ket_lengkap = (
        f"Mall: {mall_id} | Slot: {slot_pilihan} | Tiket: {kode_tiket} | OwnerID: {owner_id} | {status_member} | "
        f"Nama: {nama_pengendara} ({no_hp}) | Durasi: {durasi} Jam | Selesai: {waktu_selesai} | "
        f"Total: {tarif_rp} | {status_bayar}"
    )
    data_baru = DataParkir(plat_nomor=plat, keterangan=ket_lengkap)
    db.session.add(data_baru)
    db.session.commit()

    owned = session.get('owned_booking_ids', [])
    owned.append(data_baru.id)
    session['owned_booking_ids'] = owned
    session.modified = True

    receipt = {
        'kode_tiket': kode_tiket,
        'mall_nama': MALL_CONFIG[mall_id]['nama'],
        'kode_slot': slot_pilihan,
        'plat_nomor': plat,
        'nama': nama_pengendara,
        'durasi': durasi,
        'waktu_masuk': now_wib.strftime("%d/%m/%Y %H:%M WIB"),
        'waktu_selesai': waktu_selesai_dt.strftime("%d/%m/%Y %H:%M WIB"),
        'total_bayar': tarif_rp,
        'status_bayar': status_bayar
    }
    return jsonify({'success': True, 'receipt': receipt, 'state': build_state_payload()})

@app.route('/api/release', methods=['POST'])
def api_release():
    mode = session.get('mode')
    if not mode:
        return jsonify({'success': False, 'message': 'Sesi tidak valid.'}), 401

    init_db_safe()
    data = request.get_json() or {}
    keluar_id = data.get('keluar_id')
    jenis = data.get('jenis_keluar', 'selesai')

    row = DataParkir.query.get(int(keluar_id)) if keluar_id else None
    if not row:
        return jsonify({'success': False, 'message': 'Data parkir tidak ditemukan.'}), 404

    if mode != 'admin':
        current_owner = get_current_owner_id()
        info_cek = parse_booking_info(row, datetime.now(WIB), current_owner)
        if not info_cek['is_owner']:
            return jsonify({'success': False, 'message': 'Anda tidak memiliki akses ke slot ini.'}), 403

        if jenis == 'batal':
            waktu_batal_str = datetime.now(WIB).strftime("%d/%m/%Y %H:%M WIB")
            if 'STATUS: DIBATALKAN' not in row.keterangan:
                row.keterangan = f"STATUS: DIBATALKAN | WaktuBatal: {waktu_batal_str} | {row.keterangan}"
                db.session.commit()
            return jsonify({'success': True, 'state': build_state_payload()})

        if not info_cek['waktu_habis']:
            return jsonify({'success': False, 'message': 'Durasi parkir belum selesai.'}), 400

    db.session.delete(row)
    db.session.commit()
    return jsonify({'success': True, 'state': build_state_payload()})

@app.route('/api/admin/action', methods=['POST'])
def api_admin_action():
    if session.get('mode') != 'admin':
        return jsonify({'success': False, 'message': 'Akses ditolak. Hanya untuk Administrator.'}), 403

    init_db_safe()
    data = request.get_json() or {}
    aksi = data.get('aksi')

    if aksi == 'hapus_notif':
        row = DataParkir.query.get(int(data.get('id')))
        if row:
            db.session.delete(row)
            db.session.commit()
    elif aksi == 'hapus_semua_notif':
        for row in DataParkir.query.all():
            if 'STATUS: DIBATALKAN' in (row.keterangan or ''):
                db.session.delete(row)
        db.session.commit()
    elif aksi == 'hapus_member':
        m = MemberParkir.query.get(int(data.get('id')))
        if m:
            db.session.delete(m)
            db.session.commit()
    elif aksi == 'reset_semua':
        mall_target = session.get('selected_mall', 'MALL_A')
        for row in DataParkir.query.all():
            if 'STATUS: DIBATALKAN' not in (row.keterangan or ''):
                if f"Mall: {mall_target}" in (row.keterangan or '') or (mall_target == 'MALL_A' and 'Mall:' not in (row.keterangan or '')):
                    db.session.delete(row)
        db.session.commit()

    return jsonify({'success': True, 'state': build_state_payload()})

@app.errorhandler(Exception)
def handle_exception(e):
    return jsonify({'success': False, 'message': 'Server Error', 'detail': traceback.format_exc()}), 500