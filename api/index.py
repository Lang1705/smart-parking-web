import os
import re
import hmac
import time
import uuid
import traceback
from datetime import datetime, timedelta, timezone
from flask import Flask, request, session, jsonify
from flask_sqlalchemy import SQLAlchemy
from werkzeug.security import generate_password_hash, check_password_hash

app = Flask(__name__)
app.secret_key = os.environ.get('SECRET_KEY', 'smart-parking-esa-unggul-2026-secure-v2')
app.config['SESSION_COOKIE_HTTPONLY'] = True
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'

ADMIN_PASSWORD = os.environ.get('ADMIN_PASSWORD', 'admin123')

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

# Proteksi brute-force sederhana di memori server
FAILED_ADMIN_ATTEMPTS = {}

MALL_CONFIG = {
    'MALL_A': {
        'id': 'MALL_A',
        'nama': 'Mall A — Grand Central',
        'subjudul': 'Gedung Parkir 2 Lantai (Lantai 1 & Lantai 2)',
        'alamat': 'Jl. Jend. Sudirman Kav. 45, Jakarta Pusat',
        'jam_operasional': '06.00 – 24.00 WIB',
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
        'alamat': 'Jl. Letjen S. Parman No. 28, Jakarta Barat',
        'jam_operasional': '07.00 – 23.00 WIB',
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
        print("DB Warning:", e)

def extract_member_name_and_hash(raw_nama):
    if '::HASH::' in (raw_nama or ''):
        parts = raw_nama.split('::HASH::', 1)
        return parts[0].strip(), parts[1].strip()
    return (raw_nama or '').strip(), None

def get_current_owner_id():
    if session.get('mode') == 'member' and session.get('no_hp'):
        return f"MEM_{session.get('no_hp').strip()}"
    if not session.get('guest_uid'):
        session['guest_uid'] = f"GST_{uuid.uuid4().hex[:10]}"
    return session['guest_uid']

def hitung_tarif(durasi_jam, is_member=False):
    tarif_dasar = 5000 if durasi_jam <= 1 else 5000 + (durasi_jam - 1) * 3000
    if is_member:
        diskon = int(tarif_dasar * 0.10)
        return tarif_dasar, diskon, tarif_dasar - diskon
    return tarif_dasar, 0, tarif_dasar

def parse_booking(item, now_wib, current_owner=''):
    ket = item.keterangan or ''
    is_dibatalkan = ('STATUS: DIBATALKAN' in ket)

    mall_match = re.search(r'Mall:\s*(MALL_[AB])', ket)
    mall_id = mall_match.group(1) if mall_match else 'MALL_A'

    slot_match = re.search(r'Slot[:\s]+([ABP]\d{1,2})\b', ket, re.IGNORECASE)
    if not slot_match:
        slot_match = re.search(r'\b([ABP]\d{1,2})\b', ket, re.IGNORECASE)
    kode_slot = slot_match.group(1).upper() if slot_match else ''

    owner_match = re.search(r'OwnerID:\s*([^|\s]+)', ket)
    owner_id = owner_match.group(1).strip() if owner_match else ''

    tiket_match = re.search(r'Tiket:\s*([A-Z0-9-]+)', ket)
    kode_tiket = tiket_match.group(1) if tiket_match else f"SP-{item.id:05d}"

    nama_match = re.search(r'Nama:\s*([^(|]+)', ket)
    hp_match = re.search(r'Nama:\s*[^(]+\(([^)]+)\)', ket)
    tarif_match = re.search(r'Total:\s*(Rp[\d.]+)', ket)
    bayar_match = re.search(r'(LUNAS VIA QRIS|BAYAR DI KASIR[^|]*)', ket)
    durasi_match = re.search(r'Durasi:\s*(\d+)\s*Jam', ket)
    mulai_match = re.search(r'Mulai:\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})', ket)
    end_match = re.search(r'Selesai:\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})', ket)
    batal_match = re.search(r'WaktuBatal:\s*([^|]+)', ket)

    durasi_jam = int(durasi_match.group(1)) if durasi_match else 1
    waktu_habis = False
    sisa_waktu = f"{durasi_jam} Jam"
    jam_selesai = "-"
    jam_mulai = mulai_match.group(1) + " WIB" if mulai_match else "-"

    if end_match:
        jam_selesai = end_match.group(1).split(' ')[1] + " WIB"
        try:
            dt_end = datetime.strptime(end_match.group(1), "%Y-%m-%d %H:%M").replace(tzinfo=WIB)
            if now_wib >= dt_end:
                waktu_habis = True
                sisa_waktu = "Waktu Habis"
            else:
                diff = dt_end - now_wib
                total_menit = int(diff.total_seconds() // 60)
                jam_sisa = total_menit // 60
                menit_sisa = total_menit % 60
                sisa_waktu = f"{jam_sisa}j {menit_sisa}m lagi" if jam_sisa > 0 else f"{menit_sisa}m lagi"
        except Exception:
            waktu_habis = False

    no_hp_val = hp_match.group(1).strip() if hp_match else '-'
    owned_ids = session.get('owned_booking_ids', [])

    is_owner = (
        item.id in owned_ids
        or (current_owner and owner_id and current_owner == owner_id)
        or (session.get('mode') == 'member' and session.get('no_hp') and session.get('no_hp').strip() == no_hp_val)
    )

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
        'tarif': tarif_match.group(1).strip() if tarif_match else 'Rp5.000',
        'metode': bayar_match.group(1).strip() if bayar_match else 'LUNAS VIA QRIS',
        'durasi_jam': durasi_jam,
        'jam_mulai': jam_mulai,
        'jam_selesai': jam_selesai,
        'waktu_habis': waktu_habis,
        'sisa_waktu': sisa_waktu,
        'waktu_batal': batal_match.group(1).strip() if batal_match else '-'
    }

@app.route('/api/state', methods=['GET'])
def api_state():
    init_db_safe()
    mode = session.get('mode')
    if not mode:
        return jsonify({'authenticated': False})

    selected_mall = request.args.get('mall')
    if selected_mall in MALL_CONFIG:
        session['selected_mall'] = selected_mall
    else:
        selected_mall = session.get('selected_mall', 'MALL_A')

    mall_info = MALL_CONFIG[selected_mall]
    now_wib = datetime.now(WIB)
    current_owner = get_current_owner_id() if mode in ['member', 'guest'] else ''
    is_admin = (mode == 'admin')

    daftar_raw = DataParkir.query.order_by(DataParkir.id.desc()).all()
    total_pendapatan = 0
    parsed_aktif = []
    log_pembatalan = []
    terisi_map = {}
    all_user_history = []

    for item in daftar_raw:
        tarif_match = re.search(r'Total:\s*Rp([\d.]+)', item.keterangan or '')
        if tarif_match:
            angka = tarif_match.group(1).replace('.', '')
            if angka.isdigit():
                total_pendapatan += int(angka)

        info = parse_booking(item, now_wib, current_owner)
        if info['is_owner']:
            all_user_history.append(info)

        if info['is_dibatalkan']:
            if is_admin:
                log_pembatalan.append(info)
            continue

        if not info['kode_slot']:
            continue

        parsed_aktif.append(info)
        if info['mall_id'] == mall_info['id'] and info['kode_slot'] not in terisi_map:
            terisi_map[info['kode_slot']] = info

    lantai_payload = []
    for lt in mall_info['lantai']:
        slots_list = []
        for kode in lt['slots']:
            if kode in terisi_map:
                d = terisi_map[kode]
                slots_list.append({
                    'kode': kode,
                    'status': 'TERISI',
                    'id_data': d['id'] if (is_admin or d['is_owner']) else None,
                    'kode_tiket': d['kode_tiket'] if (is_admin or d['is_owner']) else None,
                    'is_owner': d['is_owner'],
                    'durasi_jam': d['durasi_jam'],
                    'jam_mulai': d['jam_mulai'],
                    'jam_selesai': d['jam_selesai'],
                    'waktu_habis': d['waktu_habis'],
                    'sisa_waktu': d['sisa_waktu'],
                    'tarif': d['tarif'] if (is_admin or d['is_owner']) else None,
                    'metode': d['metode'] if (is_admin or d['is_owner']) else None,
                    'plat_nomor': d['plat_nomor'] if (is_admin or d['is_owner']) else None,
                    'nama': d['nama'] if (is_admin or d['is_owner']) else None
                })
            else:
                slots_list.append({'kode': kode, 'status': 'KOSONG'})
        lantai_payload.append({'nama': lt['nama'], 'slots': slots_list})

    my_bookings = [p for p in parsed_aktif if p['mall_id'] == mall_info['id'] and p['is_owner']]

    response_data = {
        'authenticated': True,
        'user': {
            'mode': mode,
            'nama': session.get('nama', 'Pengunjung'),
            'no_hp': session.get('no_hp', ''),
            'plat_member': session.get('plat_member', '')
        },
        'mall_info': mall_info,
        'lantai_data': lantai_payload,
        'stats': {
            'total_slot': len(mall_info['semua_slot']),
            'jumlah_terisi': len(terisi_map),
            'jumlah_kosong': len(mall_info['semua_slot']) - len(terisi_map)
        },
        'my_bookings': my_bookings,
        'my_history': all_user_history
    }

    if is_admin:
        members = MemberParkir.query.order_by(MemberParkir.id.desc()).all()
        clean_members = []
        for m in members:
            clean_name, _ = extract_member_name_and_hash(m.nama)
            clean_members.append({
                'id': m.id,
                'nama': clean_name,
                'no_hp': m.no_hp,
                'plat_nomor': m.plat_nomor
            })

        response_data['admin_data'] = {
            'pendapatan_rp': f"Rp{total_pendapatan:,}".replace(",", "."),
            'total_aktif_semua_mall': len(parsed_aktif),
            'daftar_aktif_mall': [p for p in parsed_aktif if p['mall_id'] == mall_info['id']],
            'log_pembatalan': log_pembatalan,
            'daftar_member': clean_members
        }

    return jsonify(response_data)

@app.route('/api/login', methods=['POST'])
def api_login():
    init_db_safe()
    data = request.get_json(silent=True) or {}
    aksi = data.get('aksi', 'member')
    client_ip = request.headers.get('X-Forwarded-For', request.remote_addr or 'unknown')

    if aksi == 'admin_login':
        now_ts = time.time()
        record = FAILED_ADMIN_ATTEMPTS.get(client_ip, {'count': 0, 'lock_until': 0})
        if now_ts < record['lock_until']:
            sisa_detik = int(record['lock_until'] - now_ts)
            return jsonify({
                'ok': False,
                'error': f'Terlalu banyak percobaan gagal. Coba lagi dalam {sisa_detik} detik.'
            }), 429

        pw = str(data.get('admin_password', '')).strip()
        if pw and hmac.compare_digest(pw, ADMIN_PASSWORD):
            FAILED_ADMIN_ATTEMPTS.pop(client_ip, None)
            session['mode'] = 'admin'
            session['nama'] = 'Administrator Utama'
            return jsonify({'ok': True})

        record['count'] += 1
        if record['count'] >= 5:
            record['lock_until'] = now_ts + 300
            record['count'] = 0
            FAILED_ADMIN_ATTEMPTS[client_ip] = record
            return jsonify({'ok': False, 'error': 'Password salah 5x. Akses dikunci 5 menit.'}), 429

        FAILED_ADMIN_ATTEMPTS[client_ip] = record
        sisa_coba = 5 - record['count']
        return jsonify({'ok': False, 'error': f'Password Admin salah! Sisa percobaan: {sisa_coba}x.'}), 401

    if aksi == 'guest':
        session['mode'] = 'guest'
        session['nama'] = 'Pengunjung Tamu'
        session['no_hp'] = ''
        session['plat_member'] = ''
        session['guest_uid'] = f"GST_{uuid.uuid4().hex[:10]}"
        session['owned_booking_ids'] = []
        return jsonify({'ok': True})

    # Autentikasi Member dengan Password Hash
    no_hp = str(data.get('no_hp', '')).strip()
    nama = str(data.get('nama', '')).strip()
    plat = str(data.get('plat_nomor', '')).strip().upper()
    password_member = str(data.get('password_member', '')).strip()

    if not (no_hp and password_member):
        return jsonify({'ok': False, 'error': 'Nomor HP dan Password Member wajib diisi.'}), 400
    if len(password_member) < 4:
        return jsonify({'ok': False, 'error': 'Password member minimal 4 karakter.'}), 400

    member = MemberParkir.query.filter_by(no_hp=no_hp).first()
    if member:
        clean_name, saved_hash = extract_member_name_and_hash(member.nama)
        if saved_hash:
            if not check_password_hash(saved_hash, password_member):
                return jsonify({'ok': False, 'error': 'Password Member salah untuk Nomor HP ini!'}), 401
        else:
            # Migrasi akun member lama yang belum ber-password
            member.nama = f"{clean_name}::HASH::{generate_password_hash(password_member)}"
            db.session.commit()

        if plat:
            member.plat_nomor = plat
            db.session.commit()

        session['mode'] = 'member'
        session['nama'] = clean_name
        session['no_hp'] = member.no_hp
        session['plat_member'] = member.plat_nomor
        return jsonify({'ok': True})

    # Pendaftaran Member Baru
    if not (nama and plat):
        return jsonify({'ok': False, 'error': 'Nomor HP belum terdaftar. Lengkapi Nama Lengkap dan Plat Kendaraan untuk mendaftar.'}), 400

    hashed_pw = generate_password_hash(password_member)
    member_baru = MemberParkir(
        no_hp=no_hp,
        nama=f"{nama}::HASH::{hashed_pw}",
        plat_nomor=plat
    )
    db.session.add(member_baru)
    db.session.commit()

    session['mode'] = 'member'
    session['nama'] = nama
    session['no_hp'] = member_baru.no_hp
    session['plat_member'] = member_baru.plat_nomor
    return jsonify({'ok': True})

@app.route('/api/logout', methods=['POST'])
def api_logout():
    session.clear()
    return jsonify({'ok': True})

@app.route('/api/book', methods=['POST'])
def api_book():
    init_db_safe()
    mode = session.get('mode')
    if mode not in ['member', 'guest']:
        return jsonify({'ok': False, 'error': 'Silakan login terlebih dahulu.'}), 401

    data = request.get_json(silent=True) or {}
    is_member = (mode == 'member')
    mall_id = session.get('selected_mall', 'MALL_A')
    valid_slots = MALL_CONFIG[mall_id]['semua_slot']

    slot_pilihan = str(data.get('slot_pilihan', '')).strip().upper()
    nama_pengendara = str(data.get('nama_pengendara', '')).strip()
    no_hp = str(data.get('no_hp', '')).strip()
    plat = str(data.get('plat_nomor', '')).strip().upper()
    durasi = int(data.get('durasi', 1))
    metode_bayar = str(data.get('metode_bayar', 'QRIS')).strip()

    if slot_pilihan not in valid_slots:
        return jsonify({'ok': False, 'error': 'Kode slot tidak valid.'}), 400
    if not (nama_pengendara and no_hp and plat):
        return jsonify({'ok': False, 'error': 'Data pengendara belum lengkap.'}), 400
    if durasi < 1 or durasi > 24:
        return jsonify({'ok': False, 'error': 'Durasi parkir harus 1 sampai 24 jam.'}), 400

    now_wib = datetime.now(WIB)
    for row in DataParkir.query.all():
        info = parse_booking(row, now_wib)
        if not info['is_dibatalkan'] and info['mall_id'] == mall_id and info['kode_slot'] == slot_pilihan:
            return jsonify({'ok': False, 'error': f'Slot {slot_pilihan} baru saja terisi pengguna lain.'}), 409

    _, _, total_bayar = hitung_tarif(durasi, is_member)
    tarif_rp = f"Rp{total_bayar:,}".replace(",", ".")
    status_member = "MEMBER (Diskon 10%)" if is_member else "NON-MEMBER"
    status_bayar = "LUNAS VIA QRIS" if metode_bayar == "QRIS" else "BAYAR DI KASIR (TERVERIFIKASI)"
    waktu_mulai = now_wib.strftime("%Y-%m-%d %H:%M")
    waktu_selesai = (now_wib + timedelta(hours=durasi)).strftime("%Y-%m-%d %H:%M")
    owner_id = get_current_owner_id()
    kode_tiket = f"SP-{now_wib.strftime('%H%M')}-{uuid.uuid4().hex[:4].upper()}"

    ket_lengkap = (
        f"Mall: {mall_id} | Slot: {slot_pilihan} | Tiket: {kode_tiket} | OwnerID: {owner_id} | {status_member} | "
        f"Nama: {nama_pengendara} ({no_hp}) | Durasi: {durasi} Jam | Mulai: {waktu_mulai} | Selesai: {waktu_selesai} | "
        f"Total: {tarif_rp} | {status_bayar}"
    )
    data_baru = DataParkir(plat_nomor=plat, keterangan=ket_lengkap)
    db.session.add(data_baru)
    db.session.commit()

    owned = session.get('owned_booking_ids', [])
    owned.append(data_baru.id)
    session['owned_booking_ids'] = owned
    session.modified = True

    return jsonify({'ok': True, 'booking_id': data_baru.id, 'kode_tiket': kode_tiket})

@app.route('/api/release', methods=['POST'])
def api_release():
    init_db_safe()
    mode = session.get('mode')
    if not mode:
        return jsonify({'ok': False, 'error': 'Unauthorized'}), 401

    data = request.get_json(silent=True) or {}
    keluar_id = data.get('keluar_id')
    if not keluar_id:
        return jsonify({'ok': False, 'error': 'ID tidak ditemukan'}), 400

    row = DataParkir.query.get(int(keluar_id))
    if not row:
        return jsonify({'ok': True})

    if mode != 'admin':
        current_owner = get_current_owner_id()
        info = parse_booking(row, datetime.now(WIB), current_owner)
        if not info['is_owner']:
            return jsonify({'ok': False, 'error': 'Anda tidak memiliki akses ke slot ini.'}), 403

        jenis = data.get('jenis_keluar', 'selesai')
        if jenis == 'batal':
            waktu_batal_str = datetime.now(WIB).strftime("%d/%m/%Y %H:%M WIB")
            if 'STATUS: DIBATALKAN' not in (row.keterangan or ''):
                row.keterangan = f"STATUS: DIBATALKAN | WaktuBatal: {waktu_batal_str} | {row.keterangan}"
                db.session.commit()
            return jsonify({'ok': True})

        if not info['waktu_habis']:
            return jsonify({'ok': False, 'error': 'Durasi parkir belum habis.'}), 400

    db.session.delete(row)
    db.session.commit()
    return jsonify({'ok': True})

@app.route('/api/admin/action', methods=['POST'])
def api_admin_action():
    if session.get('mode') != 'admin':
        return jsonify({'ok': False, 'error': 'Hanya Admin yang diizinkan.'}), 403

    init_db_safe()
    data = request.get_json(silent=True) or {}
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
        member = MemberParkir.query.get(int(data.get('id')))
        if member:
            db.session.delete(member)
            db.session.commit()
    elif aksi == 'reset_semua':
        mall_target = session.get('selected_mall', 'MALL_A')
        for row in DataParkir.query.all():
            ket = row.keterangan or ''
            if 'STATUS: DIBATALKAN' not in ket:
                if f"Mall: {mall_target}" in ket or (mall_target == 'MALL_A' and 'Mall:' not in ket):
                    db.session.delete(row)
        db.session.commit()

    return jsonify({'ok': True})

@app.errorhandler(Exception)
def handle_exception(e):
    return jsonify({'ok': False, 'error': str(e), 'trace': traceback.format_exc()}), 500