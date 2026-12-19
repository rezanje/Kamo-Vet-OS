#!/usr/bin/env python3
"""Uji migrasi 20261226150000 (snapshot nilai stok harian + laporan Nilai Persediaan per Tanggal) di PostgreSQL sungguhan.

Data fiktif, klaster lokal sekali pakai (socket unix), tidak pernah terhubung ke Production.

Babak (tiap kasus dicatat PASS/FAIL; kasus yang melempar galat dicatat FAIL, bukan menghentikan uji):
  PRA   objek ada (RED di rantai tanpa migrasi ini), migrasi dua kali (idempoten), tidak ada objek lain yang berubah (digest).
  PAGAR hak tabel/fungsi, penjaga tulis (UPDATE/DELETE/INSERT/TRUNCATE), anon/authenticated/Admin Online ditolak.
  SNAP  isi snapshot == hitung tangan (nilai FIFO, pembulatan 4 desimal, stok tanpa lapis, lapis tanpa stok, stok minus),
        idempoten per tanggal, penggantian hari berjalan, hari lewat dibekukan, aturan tanggal/jam WIB (jam diinjeksi lewat _inti).
  RETEN retensi 400 hari, snapshot terakhir tiap bulan dipertahankan, baris run tetap.
  TAKSIR taksiran ke belakang dari stock_moves (qty pasti), tidak menimpa snapshot, batas awal/akhir/rentang.
  LAPOR matriks pengguna x header cabang x tanggal == hitung tangan (nilai snapshot vs saldo akun 170000 dan anak-anaknya),
        akun lain/jurnal batal/jurnal setelah tanggal tidak ikut, jurnal tanpa cabang hanya untuk akses semua cabang; rincian Excel.
  MUTAN varian salah dari fungsi/penjaga harus membuat minimal satu kasus GAGAL (kontrol tanpa perubahan harus 0 GAGAL).
  UKURAN 5.600 baris/hari: waktu pengambilan dan ukuran per baris (untuk perkiraan MB/bulan).

    python3 -I scripts/test-snapshot-nilai-stok-postgres.py [--pg-bin DIR] [--baseline] [--mutan] [--ukuran] [--json out.json]
    --baseline : rantai TANPA migrasi ini (RED). --attach DIR : klaster pengembangan berjalan (db tpl_base sudah berisi rantai).
"""
import argparse
import importlib.util
import json
import os
import re
import subprocess
import sys
import time
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

_spec = importlib.util.spec_from_file_location("hris", ROOT / "scripts/test-hris-cabang-postgres.py")
hris = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hris)

MIGRATIONS = ROOT / "supabase/migrations"
MIGRASI = MIGRATIONS / "20261226150000_snapshot_nilai_stok_harian.sql"

CAB_A = "a0000000-0000-4000-8000-00000000000a"
CAB_B = "b0000000-0000-4000-8000-00000000000b"
CAB_O = "c0000000-0000-4000-8000-00000000000c"   # kantor/transit
CAB_Z = "d0000000-0000-4000-8000-00000000000d"   # hanya ada jurnal
WA1, WA2, WB1, WT = ("e0000000-0000-4000-8000-00000000000%d" % i for i in (1, 2, 3, 4))
ITEM = {n: "f0000000-0000-4000-8000-0000000000%02d" % n for n in range(1, 9)}
PENGGUNA = {
    "owner": ("10000000-0000-4000-8000-000000000001", "OWNER", True),
    "finance": ("10000000-0000-4000-8000-000000000002", "FINANCE", True),
    "admin": ("10000000-0000-4000-8000-000000000003", "ADMIN", True),
    "staff": ("10000000-0000-4000-8000-000000000005", "STAFF", True),
    "dokter": ("10000000-0000-4000-8000-000000000007", "DOCTOR", True),
    "admin_umum": ("10000000-0000-4000-8000-00000000000a", "ADMIN_UMUM", True),
    "admin_online": ("10000000-0000-4000-8000-000000000009", "ADMIN_ONLINE", True),
    "owner_nonaktif": ("10000000-0000-4000-8000-000000000008", "OWNER", False),
}
TANPA_PROFIL = "10000000-0000-4000-8000-0000000000ff"
BOLEH_BACA = {"owner", "finance", "admin"}
HEADERS = {"semua": None, "A": CAB_A, "B": CAB_B, "O": CAB_O, "Z": CAB_Z}
D = Decimal

# ------------------------------------------------------------------ pencatat kasus
HASIL = []


def kasus(nama, fn, *a, **k):
    try:
        r = fn(*a, **k)
        if r is None or r is True:
            HASIL.append((nama, True, ""))
        else:
            HASIL.append((nama, False, str(r)[:400]))
    except Exception as e:  # noqa: BLE001
        HASIL.append((nama, False, "GALAT: " + str(e)[:300].replace("\n", " ")))


def harus(cond, pesan="kondisi salah"):
    if not cond:
        raise AssertionError(pesan)


def ditolak(pg, sql, potongan):
    try:
        pg.sql(sql)
    except RuntimeError as e:
        harus(potongan in str(e), f"diharapkan {potongan!r}, dapat {str(e)[:250]!r}")
        return
    raise AssertionError(f"seharusnya ditolak ({potongan})")


# ------------------------------------------------------------------ klaster
class Terpasang:
    """Klaster pengembangan yang sudah berjalan: satu database clone dari tpl_base per proses."""

    def __init__(self, sock, psql):
        self.sock, self.psql = sock, psql
        self.db = "t_snap_%d" % os.getpid()
        self.as_user = ["runuser", "-u", "postgres", "--"] if os.geteuid() == 0 else []
        self._psql("postgres", f"create database {self.db} template tpl_base;")

    def _psql(self, db, src):
        r = subprocess.run(self.as_user + [self.psql, "-X", "-qAt", "-h", self.sock, "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1"],
                           input=src, text=True, capture_output=True, env={**os.environ, "PSQLRC": "/dev/null"})
        if r.returncode:
            raise RuntimeError(r.stderr + r.stdout)
        return r.stdout.strip()

    def sql(self, src):
        return self._psql(self.db, src)

    def last(self, src):
        return self.sql(src).splitlines()[-1]

    def tutup(self):
        self._psql("postgres", f"drop database if exists {self.db};")


# 20261123084004 butuh 18 akun beban yang hanya ada di hosted; migrasi perbaikan data gagal-tertutup di basis kosong.
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
        "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")
DATA_FIX_KEYS = ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang")


def bangun_rantai(pg, dengan_kandidat):
    pg.sql(hris.PLATFORM)
    pg.sql(hris.PERAN)
    semua = sorted(MIGRATIONS.glob("*.sql"))
    harus(MIGRASI in semua, "migrasi kandidat tidak ada")
    n = 0
    for berkas in semua:
        if berkas == MIGRASI and not dengan_kandidat:
            continue
        # migrasi sesudah kandidat milik agen lain tidak ikut (rantai harus berhenti di kandidat)
        if berkas.name > MIGRASI.name:
            continue
        if berkas.name in hris.SEBELUM:
            pg.sql(hris.SEBELUM[berkas.name])
        if "kategori_pengeluaran_rinci" in berkas.name:
            pg.sql(SEED)
        try:
            pg.sql("begin;\n" + berkas.read_text() + "\ncommit;")
        except RuntimeError as e:
            if any(k in berkas.name for k in DATA_FIX_KEYS):
                continue   # migrasi perbaikan data hosted: gagal-tertutup di basis kosong (sama dengan pelari lain)
            raise AssertionError(f"Migrasi {berkas.name} gagal di klaster bersih:\n{str(e)[:1500]}") from None
        n += 1
    return n


# ------------------------------------------------------------------ fixture
REPL = "set session_replication_role = replica; "
IZIN = "select set_config('kamo.snapshot_stok_izin','1',false);"
TUTUP_IZIN = "select set_config('kamo.snapshot_stok_izin','0',false);"


def sesi(uid, header=None, role="authenticated"):
    s = f"begin; set local role {role};\n"
    if uid is not None:
        s += f"select set_config('request.jwt.claim.sub', '{uid}', true);\n"
    if header is not None:
        s += "select set_config('request.headers', '%s', true);\n" % ('{"x-kamo-operational-branch":"%s"}' % header)
    return s


def fixture(pg):
    users = list(PENGGUNA.values())
    pg.sql("insert into auth.users(id) values " + ",".join(f"('{u[0]}')" for u in users) + f",('{TANPA_PROFIL}') on conflict do nothing;")
    pg.sql("delete from public.profiles where id in (" + ",".join(f"'{u[0]}'" for u in users) + ");")
    pg.sql("insert into public.profiles(id, role, is_active, full_name) values "
           + ",".join(f"('{u[0]}','{u[1]}',{str(u[2]).lower()},'Uji {n}')" for n, u in PENGGUNA.items()) + ";")
    pg.sql(f"""insert into public.branches(id, code, name, type, is_active) values
      ('{CAB_A}','UJI-A','Cabang Uji A','BOTH',true), ('{CAB_B}','UJI-B','Cabang Uji B','BOTH',true),
      ('{CAB_O}','UJI-O','Kantor Uji','BOTH',true), ('{CAB_Z}','UJI-Z','Cabang Uji Z','BOTH',true);""")
    pg.sql(f"""insert into public.warehouses(id, branch_id, code, name, type, is_active) values
      ('{WA1}','{CAB_A}','UJI-WA1','Gudang A1','RETAIL',true), ('{WA2}','{CAB_A}','UJI-WA2','Gudang A2','VET',true),
      ('{WB1}','{CAB_B}','UJI-WB1','Gudang B1','RETAIL',true), ('{WT}','{CAB_O}','UJI-WT','Transit','TRANSIT',true);""")
    pg.sql("set session_replication_role = replica; insert into public.items(id, code, name, unit) values "
           + ",".join(f"('{ITEM[n]}','UJI-I{n}','Barang Uji {n}','pcs')" for n in range(1, 9)) + ";")
    # (gudang, item, stok)
    stok = [(WA1, 1, 10), (WA1, 2, 5), (WA1, 3, 0), (WA1, 4, 3), (WA1, 7, -2), (WA2, 1, 4), (WB1, 1, 7), (WT, 1, 2)]
    pg.sql("set session_replication_role = replica; insert into public.stock(warehouse_id, item_id, qty) values "
           + ",".join(f"('{w}','{ITEM[i]}',{q})" for w, i, q in stok) + ";")
    # (gudang, item, qty_in, qty_left, biaya)
    lapis = [(WA1, 1, 6, 6, "1000.5"), (WA1, 1, 4, 4, "2000.25"), (WA1, 1, 3, 0, "999"), (WA1, 2, 5, 5, "333.33333"),
             (WA1, 5, 2, 2, "100"), (WA1, 6, 1, 0, "50"), (WA2, 1, 4, 4, "1100"), (WB1, 1, 7, 7, "900"), (WT, 1, 2, 2, "1500")]
    pg.sql("set session_replication_role = replica; insert into public.stock_layers(warehouse_id, item_id, tanggal, qty_in, qty_left, unit_cost, source) values "
           + ",".join(f"('{w}','{ITEM[i]}','2027-01-01',{qi},{ql},{c},'saldo-awal-accurate')" for w, i, qi, ql, c in lapis) + ";")
    # akun: pastikan 170000 (header) dan anak-anaknya ada; akun kontrol di luar 170000
    pg.sql("""do $$ declare h uuid; begin
      select id into h from public.coa_accounts where code='170000';
      if h is null then insert into public.coa_accounts(code,name,type,normal_balance,is_header) values ('170000','Persediaan','ASET','D',true) returning id into h; end if;
      insert into public.coa_accounts(code,name,type,normal_balance,parent_id) select c,'Uji '||c,'ASET','D',h from unnest(array['170001','170002','170003']) c
        where not exists (select 1 from public.coa_accounts a where a.code=c);
      update public.coa_accounts set parent_id=h where code in ('170001','170002','170003');
      insert into public.coa_accounts(code,name,type,normal_balance) select c,'Uji '||c,'ASET','D' from unnest(array['110001','110002']) c
        where not exists (select 1 from public.coa_accounts a where a.code=c);
    end $$;""")
    jurnal = [  # (hari, cabang|None, voided, [(akun, debit, kredit)])
        ("2027-03-01", CAB_A, False, [("170001", 25000, 0), ("110001", 0, 25000)]),
        ("2027-03-10", CAB_A, False, [("170001", 0, 3000), ("110001", 3000, 0)]),
        ("2027-03-11", CAB_A, False, [("170001", 999, 0), ("110001", 0, 999)]),
        ("2027-03-05", CAB_B, False, [("170002", 7000, 0), ("110001", 0, 7000)]),
        ("2027-03-05", CAB_Z, False, [("170003", 500, 0), ("110001", 0, 500)]),
        ("2027-03-02", CAB_A, True, [("170001", 100000, 0), ("110001", 0, 100000)]),
        ("2027-03-02", None, False, [("170001", 1234, 0), ("110001", 0, 1234)]),
        ("2027-03-02", CAB_A, False, [("110001", 77777, 0), ("110002", 0, 77777)]),
    ]
    sql = "set session_replication_role = replica;\n"
    for k, (hari, cab, batal, baris) in enumerate(jurnal):
        eid = "aa000000-0000-4000-8000-%012d" % (k + 1)
        sql += (f"insert into public.journal_entries(id, no_jurnal, tanggal, deskripsi, source, branch_id, voided_at, voided_by, void_reason) values "
                f"('{eid}','UJI-J{k + 1}','{hari}','uji','uji',{'null' if cab is None else repr(cab)},"
                f"{'now()' if batal else 'null'},{repr(PENGGUNA['owner'][0]) if batal else 'null'},{repr('uji') if batal else 'null'});\n")
        for kode, dr, cr in baris:
            sql += (f"insert into public.journal_lines(entry_id, account_id, debit, credit) "
                    f"select '{eid}', id, {dr}, {cr} from public.coa_accounts where code='{kode}';\n")
    pg.sql(sql)


# nilai snapshot yang diharapkan (hitung tangan): (gudang, item) -> (qty, layer_qty, nilai)
HARAPAN = {
    (WA1, 1): (D(10), D(10), D("14004")), (WA1, 2): (D(5), D(5), D("1666.6667")), (WA1, 4): (D(3), D(0), D(0)),
    (WA1, 5): (D(0), D(2), D(200)), (WA1, 7): (D(-2), D(0), D(0)), (WA2, 1): (D(4), D(4), D(4400)),
    (WB1, 1): (D(7), D(7), D(6300)), (WT, 1): (D(2), D(2), D(3000)),
}
CAB_HARAPAN = {CAB_A: (D("20270.6667"), D(0)), CAB_B: (D(6300), D(0)), CAB_O: (D(3000), D(3000))}   # nilai, transit
# saldo akun 170xxx per cabang pada 2027-03-10 dan 2027-03-11
GL_10 = {CAB_A: D(22000), CAB_B: D(7000), CAB_Z: D(500)}
GL_11 = {CAB_A: D(22999), CAB_B: D(7000), CAB_Z: D(500)}
TANPA_CABANG = D(1234)
T10 = "2027-03-10 16:30:00+00"   # 23:30 WIB 10 Mar 2027
T10b = "2027-03-10 17:30:00+00"  # 00:30 WIB 11 Mar
T11 = "2027-03-10 19:30:00+00"   # 02:30 WIB 11 Mar
T11b = "2027-03-11 16:30:00+00"  # 23:30 WIB 11 Mar


def bersih(pg):
    pg.sql(IZIN + "delete from public.stock_value_snapshots; delete from public.stock_value_snapshot_runs;" + TUTUP_IZIN)


def inti(pg, sekarang, tanggal=None, sumber="cron"):
    t = "null" if tanggal is None else f"'{tanggal}'"
    return json.loads(pg.last(f"select public.snapshot_nilai_stok_inti({t}::date, '{sumber}', '{sekarang}'::timestamptz);"), parse_float=D)


def baris_snap(pg, tgl):
    out = pg.sql(f"select warehouse_id, item_id, branch_id, qty, layer_qty, value from public.stock_value_snapshots where snapshot_date='{tgl}' order by 1,2;")
    return [tuple(x.split("|")) for x in out.splitlines() if x]


def md5_snap(pg, tgl):
    return pg.last(f"select coalesce(md5(string_agg(t::text, ',' order by t::text)),'-') from public.stock_value_snapshots t where snapshot_date='{tgl}';")


def ada_objek(pg):
    sig = ["public.snapshot_nilai_stok(date,text)", "public.snapshot_nilai_stok_inti(date,text,timestamptz)", "public.snapshot_nilai_stok_manual()",
           "public.snapshot_nilai_stok_taksir(date,date)", "public.laporan_nilai_persediaan(date,uuid)", "public.laporan_nilai_persediaan_rinci(date,uuid)"]
    for s in sig:
        kasus(f"PRA fungsi ada: {s}", lambda s=s: pg.last(f"select to_regprocedure('{s}') is not null;") == "t" or f"{s} belum ada")
    for t in ("stock_value_snapshots", "stock_value_snapshot_runs"):
        kasus(f"PRA tabel ada: {t}", lambda t=t: pg.last(f"select to_regclass('public.{t}') is not null;") == "t" or f"{t} belum ada")


# ------------------------------------------------------------------ babak
def sec_pagar(pg):
    def tabel_tertutup():
        for t in ("stock_value_snapshots", "stock_value_snapshot_runs"):
            for peran in ("anon", "authenticated", "service_role"):
                for hak in ("select", "insert", "update", "delete", "truncate"):
                    harus(pg.last(f"select has_table_privilege('{peran}','public.{t}','{hak}');") == "f", f"{peran} punya {hak} di {t}")
            harus(pg.last(f"select relrowsecurity from pg_class where oid='public.{t}'::regclass;") == "t", f"RLS mati di {t}")
    kasus("PAGAR tabel: tanpa hak bagi klien, RLS menyala", tabel_tertutup)

    def acl_fungsi():
        acl = lambda p, f: pg.last(f"select has_function_privilege('{p}','{f}','execute');")
        for f in ("public.snapshot_nilai_stok(date,text)", "public.snapshot_nilai_stok_taksir(date,date)"):
            harus(acl("service_role", f) == "t" and acl("authenticated", f) == "f" and acl("anon", f) == "f", f"ACL {f}")
        f = "public.snapshot_nilai_stok_inti(date,text,timestamptz)"
        harus(all(acl(p, f) == "f" for p in ("anon", "authenticated", "service_role")), "ACL inti terbuka")
        for f in ("public.snapshot_nilai_stok_manual()", "public.laporan_nilai_persediaan(date,uuid)", "public.laporan_nilai_persediaan_rinci(date,uuid)"):
            harus(acl("authenticated", f) == "t" and acl("anon", f) == "f" and acl("service_role", f) == "f", f"ACL {f}")
    kasus("PAGAR ACL fungsi: cron=service_role, layar=authenticated, inti=tertutup", acl_fungsi)
    kasus("PAGAR authenticated tidak bisa memanggil snapshot_nilai_stok", lambda: ditolak(
        pg, sesi(PENGGUNA["owner"][0]) + "select public.snapshot_nilai_stok();\ncommit;", "permission denied"))
    kasus("PAGAR anon tidak bisa memanggil laporan", lambda: ditolak(
        pg, "begin; set local role anon; select public.laporan_nilai_persediaan();\ncommit;", "permission denied"))
    kasus("PAGAR authenticated tidak bisa membaca tabel snapshot", lambda: ditolak(
        pg, sesi(PENGGUNA["owner"][0]) + "select * from public.stock_value_snapshots;\ncommit;", "permission denied"))
    kasus("PAGAR service_role tidak bisa menulis tabel langsung", lambda: ditolak(
        pg, "begin; set local role service_role; delete from public.stock_value_snapshots;\ncommit;", "permission denied"))
    kasus("PAGAR atribut laporan: SECURITY DEFINER, STABLE, search_path kosong", lambda: pg.last(
        "select bool_and(prosecdef and provolatile='s' and array_to_string(proconfig,',') like '%search_path=\"\"%') from pg_proc "
        "where oid in ('public.laporan_nilai_persediaan(date,uuid)'::regprocedure,'public.laporan_nilai_persediaan_rinci(date,uuid)'::regprocedure);") == "t" or "atribut salah")
    kasus("PAGAR laporan jalan di transaksi read-only", lambda: pg.sql(
        sesi(PENGGUNA["owner"][0]) + "set transaction read only;\nselect public.laporan_nilai_persediaan();\nselect public.laporan_nilai_persediaan_rinci('2027-03-10');\ncommit;") is not None)


def sec_guard(pg):
    bersih(pg)
    pg.sql(IZIN + f"insert into public.stock_value_snapshot_runs values ('2027-03-09', now(), null, 'cron', 'snapshot', 0, 0);" + TUTUP_IZIN)
    pg.sql(IZIN + f"insert into public.stock_value_snapshots values ('2027-03-09','{WA1}','{ITEM[1]}','{CAB_A}',1,1,1);" + TUTUP_IZIN)
    for nama, sql, pesan in [
        ("INSERT snapshot tanpa izin", f"insert into public.stock_value_snapshots values ('2027-03-08','{WA1}','{ITEM[1]}','{CAB_A}',1,1,1);", "SNAPSHOT_STOK_TERKUNCI"),
        ("UPDATE snapshot tanpa izin", "update public.stock_value_snapshots set value = 999;", "SNAPSHOT_STOK_TERKUNCI"),
        ("DELETE snapshot tanpa izin", "delete from public.stock_value_snapshots;", "SNAPSHOT_STOK_TERKUNCI"),
        ("INSERT run tanpa izin", "insert into public.stock_value_snapshot_runs values ('2027-03-08', now(), null, 'cron', 'snapshot', 0, 0);", "SNAPSHOT_STOK_TERKUNCI"),
        ("UPDATE run tanpa izin", "update public.stock_value_snapshot_runs set total_value = 1;", "SNAPSHOT_STOK_TERKUNCI"),
        ("DELETE run tanpa izin", "delete from public.stock_value_snapshot_runs;", "SNAPSHOT_STOK_TERKUNCI"),
        ("TRUNCATE snapshot", "truncate public.stock_value_snapshots;", "SNAPSHOT_STOK_TRUNCATE"),
        ("TRUNCATE run", "truncate public.stock_value_snapshot_runs;", "SNAPSHOT_STOK_TRUNCATE"),
    ]:
        kasus(f"GUARD {nama} (pemilik pun ditolak)", lambda sql=sql, pesan=pesan: ditolak(pg, sql, pesan))
    kasus("GUARD izin tidak bocor sesudah fungsi selesai (satu transaksi)", lambda: ditolak(
        pg, f"begin; select public.snapshot_nilai_stok_inti(null,'cron','{T10}'::timestamptz);\n"
            f"insert into public.stock_value_snapshots values ('2027-03-08','{WA1}','{ITEM[1]}','{CAB_A}',1,1,1);\ncommit;", "SNAPSHOT_STOK_TERKUNCI"))
    pg.sql(REPL + f"insert into public.stock_moves(tanggal, warehouse_id, item_id, qty, unit_cost, source) values (current_date - 10,'{WA1}','{ITEM[1]}',1,1,'uji-taksir');")
    kasus("GUARD izin tidak bocor sesudah taksir (satu transaksi)", lambda: ditolak(
        pg, "begin; select public.snapshot_nilai_stok_taksir(current_date - 3, current_date - 3);\n"
            f"delete from public.stock_value_snapshots;\ncommit;", "SNAPSHOT_STOK_TERKUNCI"))
    pg.sql("delete from public.stock_moves where source = 'uji-taksir';")
    bersih(pg)


def sec_snap(pg):
    bersih(pg)

    def isi():
        h = inti(pg, T10)
        harus(h["tanggal"] == "2027-03-10" and h["row_count"] == 8 and h["sudah_ada"] is False and h["basis"] == "snapshot", h)
        harus(h["total_value"] == D("29570.6667"), h)
        rows = baris_snap(pg, "2027-03-10")
        harus(len(rows) == 8, f"{len(rows)} baris")
        got = {(r[0], r[1]): (D(r[3]), D(r[4]), D(r[5])) for r in rows}
        want = {(w, ITEM[i]): v for (w, i), v in HARAPAN.items()}
        harus(got == want, f"isi beda: {got} vs {want}")
        harus({r[2] for r in rows} == {CAB_A, CAB_B, CAB_O}, "branch_id salah")
        harus(all(r[2] == {WA1: CAB_A, WA2: CAB_A, WB1: CAB_B, WT: CAB_O}[r[0]] for r in rows), "cabang tidak sesuai gudang")
        run = pg.last("select source||'|'||basis||'|'||row_count||'|'||total_value::text||'|'||taken_at::text from public.stock_value_snapshot_runs where snapshot_date='2027-03-10';")
        harus(run.startswith("cron|snapshot|8|29570.6667|2027-03-10 16:30:00+00"), run)
    kasus("SNAP isi == hitung tangan (nilai FIFO, round 4 desimal, tanpa lapis, tanpa stok, stok minus, lapis habis tak muncul)", isi)

    def idem():
        bersih(pg)
        inti(pg, T10)
        m1 = md5_snap(pg, "2027-03-10")
        h2 = inti(pg, "2027-03-10 16:45:00+00")
        harus(h2["sudah_ada"] is True and h2["diganti"] is True and h2["row_count"] == 8, h2)
        harus(md5_snap(pg, "2027-03-10") == m1, "isi berubah padahal data sama")
        harus(pg.last("select count(*) from public.stock_value_snapshot_runs;") == "1", "run ganda")
        harus(pg.last("select count(*) from public.stock_value_snapshots;") == "8", "baris ganda")
        harus(pg.last("select taken_at::text from public.stock_value_snapshot_runs;").startswith("2027-03-10 16:45:00"), "taken_at tidak diperbarui")
    kasus("SNAP idempoten: panggilan ulang hari yang sama tidak menggandakan, memperbarui waktu", idem)

    def ganti_hari_ini():
        bersih(pg)
        inti(pg, T10)
        pg.sql(REPL + f"update public.stock_layers set qty_left = 5 where warehouse_id='{WA1}' and item_id='{ITEM[1]}' and unit_cost=2000.25; "
               f"update public.stock set qty = 11 where warehouse_id='{WA1}' and item_id='{ITEM[1]}';")
        try:
            h = inti(pg, "2027-03-10 16:50:00+00")
            harus(h["diganti"] is True and h["row_count"] == 8, h)
            qty, layer, nilai = [D(x) for x in pg.last(f"select qty||'|'||layer_qty||'|'||value from public.stock_value_snapshots where snapshot_date='2027-03-10' and warehouse_id='{WA1}' and item_id='{ITEM[1]}';").split("|")]
            harus((qty, layer, nilai) == (D(11), D(11), D("16004.25")), (qty, layer, nilai))
        finally:
            pg.sql(REPL + f"update public.stock_layers set qty_left = 4 where warehouse_id='{WA1}' and item_id='{ITEM[1]}' and unit_cost=2000.25; "
                   f"update public.stock set qty = 10 where warehouse_id='{WA1}' and item_id='{ITEM[1]}';")
    kasus("SNAP hari berjalan boleh diganti snapshot yang lebih baru (nilai ikut data terbaru)", ganti_hari_ini)

    def beku():
        bersih(pg)
        inti(pg, T10)
        m1 = md5_snap(pg, "2027-03-10")
        pg.sql(REPL + f"update public.stock set qty = 99 where warehouse_id='{WB1}' and item_id='{ITEM[1]}';")
        try:
            h = inti(pg, T10b)   # 00:30 WIB 11 Mar, tanpa tanggal => penutup 10 Mar, sudah ada & sudah lewat
            harus(h["tanggal"] == "2027-03-10" and h["sudah_ada"] is True and h["diganti"] is False, h)
            harus(md5_snap(pg, "2027-03-10") == m1, "hari lewat berubah")
            harus(pg.last("select taken_at::text from public.stock_value_snapshot_runs where snapshot_date='2027-03-10';").startswith("2027-03-10 16:30:00"), "run lewat berubah")
        finally:
            pg.sql(REPL + f"update public.stock set qty = 7 where warehouse_id='{WB1}' and item_id='{ITEM[1]}';")
    kasus("SNAP hari yang sudah lewat dibekukan (cron meleset lewat tengah malam tidak menimpa)", beku)

    def aturan_tanggal():
        bersih(pg)
        h = inti(pg, T10b)          # 00:30 WIB tanpa tanggal => kemarin
        harus(h["tanggal"] == "2027-03-10", h)
        h = inti(pg, T11)           # 02:30 WIB => hari ini
        harus(h["tanggal"] == "2027-03-11", h)
        h = inti(pg, "2027-03-10 17:59:59+00")   # 00:59:59 WIB masih kemarin
        harus(h["tanggal"] == "2027-03-10", h)
        h = inti(pg, "2027-03-10 18:00:00+00")   # 01:00 WIB masih kemarin? (jam<2) ya
        harus(h["tanggal"] == "2027-03-10", h)
        h = inti(pg, "2027-03-10 19:00:00+00")   # tepat 02:00 WIB => hari ini
        harus(h["tanggal"] == "2027-03-11", h)
    kasus("SNAP tanggal default: sebelum 02:00 WIB = kemarin, sesudahnya = hari ini (batas 01:59:59 / 02:00:00)", aturan_tanggal)
    for nama, tgl, waktu, pesan in [
        ("tanggal lampau (3 hari lalu) ditolak", "2027-03-07", T10, "SNAPSHOT_STOK_TANGGAL"),
        ("tanggal besok ditolak", "2027-03-11", T10, "SNAPSHOT_STOK_TANGGAL"),
        ("kemarin sesudah 02:00 WIB ditolak", "2027-03-10", T11, "SNAPSHOT_STOK_TANGGAL"),
        ("kemarin sebelum 02:00 WIB diterima", "2027-03-10", T10b, None),
    ]:
        def f(tgl=tgl, waktu=waktu, pesan=pesan):
            bersih(pg)
            if pesan is None:
                inti(pg, waktu, tgl)
            else:
                ditolak(pg, f"select public.snapshot_nilai_stok_inti('{tgl}'::date,'cron','{waktu}'::timestamptz);", pesan)
        kasus(f"SNAP {nama}", f)
    kasus("SNAP sumber tidak dikenal ditolak", lambda: ditolak(
        pg, f"select public.snapshot_nilai_stok_inti(null,'xyz','{T10}'::timestamptz);", "SNAPSHOT_STOK_SUMBER"))

    def pembungkus():
        bersih(pg)
        h = json.loads(pg.last("select public.snapshot_nilai_stok(null,'script');"), parse_float=D)
        harus(h["basis"] == "snapshot" and h["row_count"] == 8, h)
        harus(pg.last("select source from public.stock_value_snapshot_runs;") == "script", "sumber script")
    kasus("SNAP pembungkus publik (jam sungguhan, pemilik/cron) mengambil dan mencatat sumber", pembungkus)

    def manual():
        bersih(pg)
        for nama in ("owner", "finance"):
            bersih(pg)
            r = json.loads(pg.last(sesi(PENGGUNA[nama][0]) + "select public.snapshot_nilai_stok_manual();\ncommit;"), parse_float=D)
            harus(r["row_count"] == 8, (nama, r))
            harus(pg.last("select source||'|'||coalesce(taken_by::text,'-') from public.stock_value_snapshot_runs;") == f"manual|{PENGGUNA[nama][0]}", "taken_by/sumber")
    kasus("SNAP manual: OWNER dan FINANCE (semua cabang) boleh; tercatat sumber manual + pelaku", manual)
    for nama in ("admin", "staff", "dokter", "admin_umum", "owner_nonaktif"):
        kasus(f"SNAP manual ditolak untuk {nama}", lambda nama=nama: ditolak(
            pg, sesi(PENGGUNA[nama][0]) + "select public.snapshot_nilai_stok_manual();\ncommit;", "SNAPSHOT_STOK_AKSES"))
    kasus("SNAP manual ditolak untuk Admin Online dengan pesan Admin Online", lambda: ditolak(
        pg, sesi(PENGGUNA["admin_online"][0]) + "select public.snapshot_nilai_stok_manual();\ncommit;", "ADMIN_ONLINE_FUNCTION_DENIED"))
    kasus("SNAP manual ditolak tanpa profil / tanpa login", lambda: (ditolak(
        pg, sesi(TANPA_PROFIL) + "select public.snapshot_nilai_stok_manual();\ncommit;", "SNAPSHOT_STOK_AKSES"), ditolak(
        pg, sesi(None) + "select public.snapshot_nilai_stok_manual();\ncommit;", "SNAPSHOT_STOK_AKSES")) and None)
    kasus("SNAP manual ditolak bila pemilik memilih satu cabang operasional (data total semua cabang)", lambda: ditolak(
        pg, sesi(PENGGUNA["owner"][0], CAB_A) + "select public.snapshot_nilai_stok_manual();\ncommit;", "SNAPSHOT_STOK_AKSES"))
    bersih(pg)


def sec_retensi(pg):
    bersih(pg)
    # plant: run + baris 1 baris per tanggal. 2026-12-15 (bukan akhir bulan), 2026-12-31 (terakhir bulan), 2027-01-20/25 (terakhir Jan = 25)
    tgl = ["2026-12-15", "2026-12-31", "2027-01-20", "2027-01-25"]
    pg.sql(IZIN + "".join(
        f"insert into public.stock_value_snapshot_runs values ('{t}', now(), null, 'cron', 'snapshot', 1, 5);"
        f"insert into public.stock_value_snapshots values ('{t}','{WA1}','{ITEM[1]}','{CAB_A}',1,1,5);" for t in tgl) + TUTUP_IZIN)

    def f():
        # 2028-02-01 09:00 WIB; batas = hari ini - 400 = 2026-12-28 => 15 Des dibuang; 31 Des (terakhir bulan) dan 20 Jan(?) ...
        inti(pg, "2028-02-01 02:00:00+00")
        sisa = pg.sql("select snapshot_date::text from public.stock_value_snapshots where snapshot_date < '2028-01-01' order by 1;").splitlines()
        # hari ini 2028-02-01 => batas 2026-12-28 => hanya baris < 2026-12-28 yang kandidat: 15 Des dibuang
        harus(sisa == ["2026-12-31", "2027-01-20", "2027-01-25"], sisa)
        harus(pg.last("select count(*) from public.stock_value_snapshot_runs where snapshot_date < '2028-01-01';") == "4", "baris run harus tetap")
    kasus("RETEN 400 hari: rincian lama di luar batas dibuang, run tetap", f)

    def g():
        inti(pg, "2028-03-01 02:00:00+00")   # batas = 2027-01-31 => 20 Jan dibuang, 25 Jan terakhir bulan dipertahankan
        sisa = pg.sql("select snapshot_date::text from public.stock_value_snapshots where snapshot_date < '2028-01-01' order by 1;").splitlines()
        harus(sisa == ["2026-12-31", "2027-01-25"], sisa)
    kasus("RETEN snapshot terakhir tiap bulan dipertahankan walau bukan tanggal akhir bulan", g)

    def h():
        bersih(pg)
        pg.sql(IZIN + "".join(
            f"insert into public.stock_value_snapshot_runs values ('{t}', now(), null, 'cron', 'snapshot', 1, 5);"
            f"insert into public.stock_value_snapshots values ('{t}','{WA1}','{ITEM[1]}','{CAB_A}',1,1,5);"
            for t in ("2027-02-10", "2027-02-11", "2027-02-12")) + TUTUP_IZIN)
        # hari ini 2028-03-15 => batas 2027-02-09 + ... tepat 400 hari: 2028-03-15 - 400 = 2027-02-09 => 10 Feb (399 hari) tetap, terakhir bulan = 12 Feb
        inti(pg, "2028-03-15 02:00:00+00")
        harus(pg.sql("select snapshot_date::text from public.stock_value_snapshots where snapshot_date < '2028-01-01' order by 1;").splitlines()
              == ["2027-02-10", "2027-02-11", "2027-02-12"], "hari 399 sudah dibuang")
        inti(pg, "2028-03-17 02:00:00+00")   # batas 2027-02-11: 10 Feb (401 hari) dibuang, 11 Feb tepat 401? batas eksklusif
        sisa = pg.sql("select snapshot_date::text from public.stock_value_snapshots where snapshot_date < '2028-01-01' order by 1;").splitlines()
        harus(sisa == ["2027-02-11", "2027-02-12"], sisa)
    kasus("RETEN batas persis (399 hari tetap, 401 hari dibuang)", h)
    bersih(pg)


def sec_taksir(pg):
    bersih(pg)
    pg.sql("delete from public.stock_moves where source = 'uji-taksir';")
    hr = lambda n: f"current_date - {n}"
    # mutasi fiktif: gudang WA1/item 1: +10 (hari -9), -3 (hari -6), -2 (hari -2); item 3: +5 (hari -4); item 8: -4 (hari -5) => minus
    pg.sql("set session_replication_role = replica; insert into public.stock_moves(tanggal, warehouse_id, item_id, qty, unit_cost, source) values "
           f"({hr(9)},'{WA1}','{ITEM[1]}',10,1,'uji-taksir'),({hr(6)},'{WA1}','{ITEM[1]}',-3,1,'uji-taksir'),({hr(2)},'{WA1}','{ITEM[1]}',-2,1,'uji-taksir'),"
           f"({hr(4)},'{WA1}','{ITEM[3]}',5,1,'uji-taksir'),({hr(5)},'{WA1}','{ITEM[8]}',-4,1,'uji-taksir');")
    awal = pg.last("select min(tanggal)::text from public.stock_moves;")
    harus(awal is not None)

    def hitung():
        # HPP rata-rata lapis sekarang item 1 (lintas gudang): (6*1000.5 + 4*2000.25 + 4*1100 + 7*900 + 2*1500)/(6+4+4+7+2) ; item 3 tidak punya lapis => 0
        rata = (D(6) * D("1000.5") + D(4) * D("2000.25") + D(4) * D(1100) + D(7) * D(900) + D(2) * D(1500)) / D(23)
        r = json.loads(pg.last(f"select public.snapshot_nilai_stok_taksir(current_date - 7, current_date - 1);"), parse_float=D)
        harus(r["dibuat"] == 7 and r["dilewati"] == 0 and r["basis"] == "estimasi", r)
        sql_q = lambda tgl, it: pg.sql(f"select qty||'|'||layer_qty||'|'||value from public.stock_value_snapshots where snapshot_date=current_date - {tgl} and warehouse_id='{WA1}' and item_id='{ITEM[it]}';")
        # hari -7: item1 +10 (hari -9) sudah masuk: qty 10; nilai = 10 * rata
        q, lq, v = [D(x) for x in sql_q(7, 1).split("|")]
        harus(q == 10 and lq == 10 and abs(v - (D(10) * rata).quantize(D("0.0001"))) < D("0.0002"), (q, lq, v))
        q, _, v = [D(x) for x in sql_q(5, 1).split("|")]       # sesudah -3 (hari -6): 7
        harus(q == 7 and abs(v - (D(7) * rata).quantize(D("0.0001"))) < D("0.0002"), (q, v))
        q, _, v = [D(x) for x in sql_q(1, 1).split("|")]       # sesudah -2 (hari -2): 5
        harus(q == 5, q)
        harus(sql_q(7, 3) == "", "item 3 belum ada pada hari -7")
        q, _, v = [D(x) for x in sql_q(4, 3).split("|")]       # item 3 +5 pada hari -4
        harus(q == 5 and v == 0, (q, v))
        q, _, v = [D(x) for x in sql_q(4, 8).split("|")]       # stok minus: qty terbawa apa adanya, nilai 0
        harus(q == -4 and v == 0, (q, v))
        run = pg.last("select source||'|'||basis||'|'||row_count from public.stock_value_snapshot_runs where snapshot_date=current_date - 7;")
        harus(run.startswith("estimasi|estimasi|"), run)
    kasus("TAKSIR qty pasti dari stock_moves, nilai = qty x HPP rata-rata lapis sekarang, minus => nilai 0, basis estimasi", hitung)

    def tak_timpa():
        h = json.loads(pg.last("select public.snapshot_nilai_stok_taksir(current_date - 7, current_date - 1);"), parse_float=D)
        harus(h["dibuat"] == 0 and h["dilewati"] == 7, h)
        bersih(pg)
        pg.sql(IZIN + "insert into public.stock_value_snapshot_runs values (current_date - 4, now(), null, 'cron', 'snapshot', 0, 0);" + TUTUP_IZIN)
        h = json.loads(pg.last("select public.snapshot_nilai_stok_taksir(current_date - 7, current_date - 1);"), parse_float=D)
        harus(h["dibuat"] == 6 and h["dilewati"] == 1, h)
        harus(pg.last("select source||'|'||basis from public.stock_value_snapshot_runs where snapshot_date=current_date - 4;") == "cron|snapshot", "snapshot asli tertimpa")
    kasus("TAKSIR tidak pernah menimpa snapshot yang sudah ada (asli maupun taksiran), ulang = 0 dibuat", tak_timpa)
    for nama, sql, pesan in [
        ("hari ini ditolak", "select public.snapshot_nilai_stok_taksir(current_date - 2, current_date);", "SNAPSHOT_TAKSIR_RENTANG"),
        ("rentang terbalik ditolak", "select public.snapshot_nilai_stok_taksir(current_date - 1, current_date - 3);", "SNAPSHOT_TAKSIR_RENTANG"),
        ("kosong ditolak", "select public.snapshot_nilai_stok_taksir(null, current_date - 3);", "SNAPSHOT_TAKSIR_RENTANG"),
        ("lebih dari 120 hari ditolak", "select public.snapshot_nilai_stok_taksir(current_date - 130, current_date - 1);", "SNAPSHOT_TAKSIR_RENTANG"),
        ("sebelum mutasi stok pertama ditolak", "select public.snapshot_nilai_stok_taksir(current_date - 11, current_date - 10);", "SNAPSHOT_TAKSIR_AWAL"),
    ]:
        kasus(f"TAKSIR {nama}", lambda sql=sql, pesan=pesan: (bersih(pg), ditolak(pg, sql, pesan)) and None)
    pg.sql("delete from public.stock_moves where source = 'uji-taksir';")
    bersih(pg)


def sedia_snapshot(pg):
    """Dua snapshot tetap untuk babak laporan: 10 Mar (isi fixture) dan 11 Mar (nilai dasar sama)."""
    bersih(pg)
    inti(pg, T10)
    inti(pg, T11b)


def selisih_cab(cab, nilai, gl):
    return nilai - gl


def harapan_laporan(tgl, header):
    """(cabang -> (nilai, transit, gl)), gl_tanpa_cabang, daftar baris tampak) dihitung tangan dari fixture."""
    gl = GL_10 if tgl == "2027-03-10" else GL_11
    semua = {CAB_A, CAB_B, CAB_O, CAB_Z}
    tampak = semua if header is None else {header}
    out = {}
    for c in tampak:
        nilai, transit = CAB_HARAPAN.get(c, (D(0), D(0)))
        g = gl.get(c, D(0))
        if nilai != 0 or g != 0 or c in CAB_HARAPAN:
            out[c] = (nilai, transit, g)
    tanpa = TANPA_CABANG if header is None else D(0)
    return out, tanpa


def panggil(pg, uid, header, sql):
    return json.loads(pg.last(sesi(uid, header) + sql + "\ncommit;"), parse_float=D)


def sec_lapor(pg):
    sedia_snapshot(pg)
    for nama, (uid, peran, aktif) in PENGGUNA.items():
        for hn, header in HEADERS.items():
            for tgl in ("2027-03-10", "2027-03-11", None):
                def f(nama=nama, uid=uid, header=header, tgl=tgl):
                    arg = "null" if tgl is None else f"'{tgl}'"
                    sql = f"select public.laporan_nilai_persediaan({arg}::date, null);"
                    if nama not in BOLEH_BACA:
                        ditolak(pg, sesi(uid, header) + sql + "\ncommit;",
                                "ADMIN_ONLINE_FUNCTION_DENIED" if nama == "admin_online" else "NILAI_PERSEDIAAN_AKSES")
                        return
                    r = panggil(pg, uid, header, sql)
                    efektif = tgl or "2027-03-11"
                    harus(r["ada"] is True and r["tanggal"] == efektif and r["basis"] == "snapshot", r)
                    want, tanpa = harapan_laporan(efektif, header)
                    got = {c["branch_id"]: (c["nilai_persediaan"], c["nilai_transit"], c["nilai_gl"]) for c in r["cabang"]}
                    harus(got == want, f"cabang beda: {got} vs {want}")
                    for c in r["cabang"]:
                        harus(c["selisih"] == c["nilai_persediaan"] - c["nilai_gl"], c)
                    harus(r["gl_tanpa_cabang"] == tanpa, (r["gl_tanpa_cabang"], tanpa))
                    n = sum(v[0] for v in want.values())
                    g = sum(v[2] for v in want.values()) + tanpa
                    harus(r["total"] == {"nilai_persediaan": n, "nilai_gl": g, "selisih": n - g}, (r["total"], n, g))
                    harus([c["branch_id"] for c in r["cabang"]] == sorted(want, key=lambda b: ({CAB_A: "Cabang Uji A", CAB_B: "Cabang Uji B", CAB_O: "Kantor Uji", CAB_Z: "Cabang Uji Z"}[b])), "urutan")
                    harus(r["daftar_tanggal"] == ["2027-03-11", "2027-03-10"], r["daftar_tanggal"])
                kasus(f"LAPOR laporan {nama} header={hn} tanggal={tgl}", f)

    def filter_cabang():
        r = panggil(pg, PENGGUNA["owner"][0], None, f"select public.laporan_nilai_persediaan('2027-03-10', '{CAB_B}');")
        harus([c["branch_id"] for c in r["cabang"]] == [CAB_B] and r["gl_tanpa_cabang"] == 0 and r["total"]["nilai_gl"] == 7000, r)
        r = panggil(pg, PENGGUNA["owner"][0], None, f"select public.laporan_nilai_persediaan('2027-03-10', '{CAB_Z}');")
        harus([c["branch_id"] for c in r["cabang"]] == [CAB_Z] and r["total"]["nilai_persediaan"] == 0 and r["total"]["nilai_gl"] == 500, r)
    kasus("LAPOR filter satu cabang (termasuk cabang yang hanya punya jurnal)", filter_cabang)
    kasus("LAPOR filter cabang di luar header ditolak", lambda: ditolak(
        pg, sesi(PENGGUNA["owner"][0], CAB_A) + f"select public.laporan_nilai_persediaan('2027-03-10', '{CAB_B}');\ncommit;", "NILAI_PERSEDIAAN_CABANG"))

    def tanggal_kosong():
        r = panggil(pg, PENGGUNA["owner"][0], None, "select public.laporan_nilai_persediaan('2027-03-09');")
        harus(r["ada"] is False and r["tanggal"] == "2027-03-09" and r["daftar_tanggal"] == ["2027-03-11", "2027-03-10"], r)
        bersih(pg)
        r = panggil(pg, PENGGUNA["owner"][0], None, "select public.laporan_nilai_persediaan();")
        harus(r["ada"] is False and r["tanggal"] is None and r["daftar_tanggal"] == [], r)
        sedia_snapshot(pg)
    kasus("LAPOR tanggal tanpa snapshot => ada=false (tidak mengarang angka); tanpa snapshot sama sekali", tanggal_kosong)

    def basis_estimasi():
        pg.sql(IZIN + "update public.stock_value_snapshot_runs set basis='estimasi', source='estimasi' where snapshot_date='2027-03-10';" + TUTUP_IZIN)
        try:
            r = panggil(pg, PENGGUNA["owner"][0], None, "select public.laporan_nilai_persediaan('2027-03-10');")
            harus(r["basis"] == "estimasi" and r["sumber"] == "estimasi", r)
        finally:
            sedia_snapshot(pg)
    kasus("LAPOR dasar 'estimasi' tampil di laporan (taksiran tidak menyamar sebagai snapshot)", basis_estimasi)

    # rincian
    def rinci_ok():
        for nama in BOLEH_BACA:
            r = panggil(pg, PENGGUNA[nama][0], None, "select public.laporan_nilai_persediaan_rinci('2027-03-10');")
            harus(r["ada"] is True and len(r["baris"]) == 8, (nama, len(r["baris"])))
            got = {(b["warehouse_id"], b["item_id"]): (b["qty"], b["layer_qty"], b["nilai"]) for b in r["baris"]}
            harus(got == {(w, ITEM[i]): v for (w, i), v in HARAPAN.items()}, got)
            kode = [(b["cabang"], b["gudang_kode"], b["kode"]) for b in r["baris"]]
            harus(kode == sorted(kode), kode)
            b1 = [b for b in r["baris"] if b["warehouse_id"] == WA1 and b["item_id"] == ITEM[1]][0]
            harus(b1["hpp_rata"] == D("1400.4") and b1["satuan"] == "pcs" and b1["gudang_tipe"] == "RETAIL" and b1["nama"] == "Barang Uji 1", b1)
            b4 = [b for b in r["baris"] if b["item_id"] == ITEM[4]][0]
            harus(b4["hpp_rata"] is None, "hpp_rata tanpa lapis harus null")
    kasus("LAPOR rincian == hitung tangan, urut cabang/gudang/kode, hpp_rata (null bila tanpa lapis)", rinci_ok)
    for hn in ("A", "B", "O", "Z"):
        def f(hn=hn):
            r = panggil(pg, PENGGUNA["finance"][0], HEADERS[hn], "select public.laporan_nilai_persediaan_rinci('2027-03-10');")
            want = {"A": 6, "B": 1, "O": 1, "Z": 0}[hn]
            harus(len(r["baris"]) == want and all(b["branch_id"] == HEADERS[hn] for b in r["baris"]), (hn, len(r["baris"])))
        kasus(f"LAPOR rincian dibatasi header cabang {hn}", f)
    kasus("LAPOR rincian filter cabang", lambda: harus(len(panggil(
        pg, PENGGUNA["owner"][0], None, f"select public.laporan_nilai_persediaan_rinci('2027-03-10', '{CAB_A}');")["baris"]) == 6))
    kasus("LAPOR rincian tanggal tanpa snapshot => ada=false", lambda: harus(panggil(
        pg, PENGGUNA["owner"][0], None, "select public.laporan_nilai_persediaan_rinci('2027-03-01');")["ada"] is False))
    kasus("LAPOR rincian tanggal wajib", lambda: ditolak(
        pg, sesi(PENGGUNA["owner"][0]) + "select public.laporan_nilai_persediaan_rinci(null);\ncommit;", "NILAI_PERSEDIAAN_TANGGAL"))
    kasus("LAPOR rincian filter cabang di luar header ditolak", lambda: ditolak(
        pg, sesi(PENGGUNA["owner"][0], CAB_A) + f"select public.laporan_nilai_persediaan_rinci('2027-03-10', '{CAB_B}');\ncommit;", "NILAI_PERSEDIAAN_CABANG"))
    for nama in ("staff", "dokter", "admin_umum", "owner_nonaktif"):
        kasus(f"LAPOR rincian ditolak untuk {nama}", lambda nama=nama: ditolak(
            pg, sesi(PENGGUNA[nama][0]) + "select public.laporan_nilai_persediaan_rinci('2027-03-10');\ncommit;", "NILAI_PERSEDIAAN_AKSES"))
    kasus("LAPOR rincian ditolak untuk Admin Online dengan pesan Admin Online", lambda: ditolak(
        pg, sesi(PENGGUNA["admin_online"][0]) + "select public.laporan_nilai_persediaan_rinci('2027-03-10');\ncommit;", "ADMIN_ONLINE_FUNCTION_DENIED"))
    kasus("LAPOR tidak menulis apa pun (md5 semua baris snapshot sebelum == sesudah)", lambda: _tak_menulis(pg))


def _tak_menulis(pg):
    a = pg.last("select md5(coalesce((select string_agg(t::text,',' order by t::text) from public.stock_value_snapshots t),'')||coalesce((select string_agg(t::text,',' order by t::text) from public.stock_value_snapshot_runs t),''));")
    panggil(pg, PENGGUNA["owner"][0], None, "select public.laporan_nilai_persediaan('2027-03-10');")
    panggil(pg, PENGGUNA["owner"][0], None, "select public.laporan_nilai_persediaan_rinci('2027-03-10');")
    b = pg.last("select md5(coalesce((select string_agg(t::text,',' order by t::text) from public.stock_value_snapshots t),'')||coalesce((select string_agg(t::text,',' order by t::text) from public.stock_value_snapshot_runs t),''));")
    harus(a == b, "laporan mengubah snapshot")


SECTIONS = {"pagar": sec_pagar, "guard": sec_guard, "snap": sec_snap, "retensi": sec_retensi, "taksir": sec_taksir, "lapor": sec_lapor}


def jalankan_semua(pg, sections=None):
    HASIL.clear()
    for nama, fn in SECTIONS.items():
        if sections is None or nama in sections:
            fn(pg)
    return list(HASIL)


# ------------------------------------------------------------------ mutan
def ganti(teks, jangkar, baru, jumlah=1, nth=None):
    harus(teks.count(jangkar) == jumlah, f"jangkar muncul {teks.count(jangkar)}x (diharapkan {jumlah}): {jangkar[:70]!r}")
    if nth is None:
        return teks.replace(jangkar, baru)
    parts = teks.split(jangkar)
    return jangkar.join(parts[:nth]) + baru + jangkar.join(parts[nth:]) if False else _ganti_ke(teks, jangkar, baru, nth)


def _ganti_ke(teks, jangkar, baru, nth):
    idx = -1
    for _ in range(nth + 1):
        idx = teks.index(jangkar, idx + 1)
    return teks[:idx] + baru + teks[idx + len(jangkar):]


DENY = "  perform admin_online_private.deny_admin_online();\n"
MUTAN = {
    # name: (list of (anchor, replacement, total_count, nth|None), sections)
    "nilai pakai qty_in (bukan qty_left)": ([("round(sum(ly.qty_left * ly.unit_cost), 4) as v", "round(sum(ly.qty_in * ly.unit_cost), 4) as v", 1, None)], {"snap", "lapor"}),
    "baris nol ikut disimpan": ([("where x.qty <> 0 or x.layer_qty <> 0 or x.nilai <> 0;", "where true;", 1, None)], {"snap", "lapor"}),
    "lapis tanpa baris stok hilang (left join)": ([("    full join (select ly.warehouse_id", "    left join (select ly.warehouse_id", 1, None)], {"snap", "lapor"}),
    "tanpa hapus-sebelum-isi (idempoten rusak)": ([("  delete from public.stock_value_snapshots where snapshot_date = v_tgl;\n  insert into public.stock_value_snapshots (snapshot_date, warehouse_id, item_id, branch_id, qty, layer_qty, value)\n  select v_tgl",
                                                   "  insert into public.stock_value_snapshots (snapshot_date, warehouse_id, item_id, branch_id, qty, layer_qty, value)\n  select v_tgl", 1, None)], {"snap"}),
    "hari lewat tidak dibekukan": ([("if v_ada and v_tgl < v_hari then", "if false then", 1, None)], {"snap"}),
    "default kemarin sampai 03:00": ([("case when extract(hour from v_wib) < 2 then v_hari - 1 else v_hari end", "case when extract(hour from v_wib) < 3 then v_hari - 1 else v_hari end", 1, None)], {"snap"}),
    "default tidak pernah kemarin": ([("case when extract(hour from v_wib) < 2 then v_hari - 1 else v_hari end", "v_hari", 1, None)], {"snap"}),
    "izin kemarin sampai 03:00": ([("v_tgl = v_hari - 1 and extract(hour from v_wib) < 2", "v_tgl = v_hari - 1 and extract(hour from v_wib) < 3", 1, None)], {"snap"}),
    "aturan tanggal dicabut": ([("if v_tgl <> v_hari and not (v_tgl = v_hari - 1 and extract(hour from v_wib) < 2) then", "if false then", 1, None)], {"snap"}),
    "sumber tidak diperiksa": ([("if p_sumber is null or p_sumber not in ('cron', 'manual', 'script') then", "if false then", 1, None)], {"snap"}),
    "taken_at memakai now() bukan jam masukan": ([("values (v_tgl, p_sekarang, auth.uid(), p_sumber", "values (v_tgl, now(), auth.uid(), p_sumber", 1, None)], {"snap"}),
    "total_value run salah (0)": ([("v_n, v_total);\n  on conflict", "v_n, 0);\n  on conflict", 0, None)], {"snap"}),  # placeholder, diganti di bawah
    "retensi dimatikan": ([("  where s.snapshot_date < v_hari - c_retensi_hari\n", "  where false and s.snapshot_date < v_hari - c_retensi_hari\n", 1, None)], {"retensi"}),
    "retensi 800 hari": ([("c_retensi_hari constant integer := 400;", "c_retensi_hari constant integer := 800;", 1, None)], {"retensi"}),
    "retensi 100 hari": ([("c_retensi_hari constant integer := 400;", "c_retensi_hari constant integer := 100;", 1, None)], {"retensi"}),
    "retensi tanpa perlindungan snapshot akhir bulan": ([("    and not exists (select 1 from (select max(r.snapshot_date) as d from public.stock_value_snapshot_runs r\n                                   group by date_trunc('month', r.snapshot_date)) m where m.d = s.snapshot_date);",
                                                          "    ;", 1, None)], {"retensi"}),
    "izin tulis tidak dicabut (inti)": ([("  perform set_config('kamo.snapshot_stok_izin', '0', true);\n\n  return jsonb_build_object('tanggal', v_tgl, 'sudah_ada'", "\n  return jsonb_build_object('tanggal', v_tgl, 'sudah_ada'", 1, None)], {"guard"}),
    "izin tulis tidak dicabut (taksir)": ([("  perform set_config('kamo.snapshot_stok_izin', '0', true);\n  return jsonb_build_object('dari'", "  return jsonb_build_object('dari'", 1, None)], {"guard"}),
    "penjaga tulis tanpa pemeriksaan izin": ([("<> '1' then", "<> '1' and false then", 1, None)], {"guard"}),
    "penjaga TRUNCATE dicabut": ([("if tg_op = 'TRUNCATE' then", "if false then", 1, None)], {"guard"}),
    "manual: peran longgar (STAFF boleh)": ([("v_role not in ('OWNER', 'FINANCE')", "v_role not in ('OWNER', 'FINANCE', 'STAFF', 'DOCTOR', 'ADMIN', 'ADMIN_UMUM')", 1, None)], {"snap"}),
    "manual: tanpa syarat akses semua cabang": ([("\n     or exists (select 1 from public.branches b where not public.user_can_access_branch(b.id)) then\n    raise exception 'SNAPSHOT_STOK_AKSES", " then\n    raise exception 'SNAPSHOT_STOK_AKSES", 1, None)], {"snap"}),
    "manual: tanpa penjaga Admin Online": ([(DENY, "  null; -- deny_admin_online\n", 3, 0)], {"snap"}),
    "laporan: tanpa penjaga Admin Online": ([(DENY, "  null; -- deny_admin_online\n", 3, 1)], {"lapor"}),
    "rincian: tanpa penjaga Admin Online": ([(DENY, "  null; -- deny_admin_online\n", 3, 2)], {"lapor"}),
    "laporan: ADMIN tidak boleh (c_admin_boleh=false)": ([("c_admin_boleh constant boolean := true;", "c_admin_boleh constant boolean := false;", 2, 0)], {"lapor"}),
    "rincian: ADMIN tidak boleh": ([("c_admin_boleh constant boolean := true;", "c_admin_boleh constant boolean := false;", 2, 1)], {"lapor"}),
    "laporan: STAFF boleh": ([("or (c_admin_boleh and v_role = 'ADMIN')", "or v_role = 'STAFF' or (c_admin_boleh and v_role = 'ADMIN')", 2, 0)], {"lapor"}),
    "rincian: STAFF boleh": ([("or (c_admin_boleh and v_role = 'ADMIN')", "or v_role = 'STAFF' or (c_admin_boleh and v_role = 'ADMIN')", 2, 1)], {"lapor"}),
    "laporan: profil nonaktif boleh": ([("where p.id = auth.uid() and p.is_active;\n  if v_role is null or not (v_role in ('OWNER', 'FINANCE') or (c_admin_boleh and v_role = 'ADMIN')) then", "where p.id = auth.uid();\n  if v_role is null or not (v_role in ('OWNER', 'FINANCE') or (c_admin_boleh and v_role = 'ADMIN')) then", 2, 0)], {"lapor"}),
    "laporan: cabang tidak dibatasi (semua titik)": ([("s.branch_id = any(v_boleh) and (p_cabang is null or s.branch_id = p_cabang)\n    group by s.branch_id", "(p_cabang is null or s.branch_id = p_cabang)\n    group by s.branch_id", 1, None),
                                                      ("and e.branch_id = any(v_boleh) and (p_cabang is null or e.branch_id = p_cabang)", "and (p_cabang is null or e.branch_id = p_cabang)", 1, None),
                                                      ("  where b.id = any(v_boleh) and (p_cabang is null or b.id = p_cabang)\n    and (snap.branch_id", "  where (p_cabang is null or b.id = p_cabang)\n    and (snap.branch_id", 1, None)], {"lapor"}),
    "rincian: cabang tidak dibatasi": ([("where s.snapshot_date = p_tanggal and s.branch_id = any(v_boleh) and", "where s.snapshot_date = p_tanggal and", 1, None)], {"lapor"}),
    "laporan: filter cabang di luar akses tidak ditolak": ([("if p_cabang is not null and not (p_cabang = any(v_boleh)) then\n    raise exception 'NILAI_PERSEDIAAN_CABANG", "if false then\n    raise exception 'NILAI_PERSEDIAAN_CABANG", 2, 0)], {"lapor"}),
    "rincian: filter cabang di luar akses tidak ditolak": ([("if p_cabang is not null and not (p_cabang = any(v_boleh)) then\n    raise exception 'NILAI_PERSEDIAAN_CABANG", "if false then\n    raise exception 'NILAI_PERSEDIAAN_CABANG", 2, 1)], {"lapor"}),
    "GL: jurnal batal ikut": ([("e.tanggal <= v_tgl and e.voided_at is null and e.branch_id = any(v_boleh)", "e.tanggal <= v_tgl and e.branch_id = any(v_boleh)", 1, None)], {"lapor"}),
    "GL tanpa cabang: jurnal batal ikut": ([("e.tanggal <= v_tgl and e.voided_at is null and e.branch_id is null", "e.tanggal <= v_tgl and e.branch_id is null", 1, None)], {"lapor"}),
    "GL: batas tanggal eksklusif": ([("e.tanggal <= v_tgl and e.voided_at is null and e.branch_id = any(v_boleh)", "e.tanggal < v_tgl and e.voided_at is null and e.branch_id = any(v_boleh)", 1, None)], {"lapor"}),
    "GL: tanpa batas tanggal": ([("e.tanggal <= v_tgl and e.voided_at is null and e.branch_id = any(v_boleh)", "e.voided_at is null and e.branch_id = any(v_boleh)", 1, None)], {"lapor"}),
    "GL: semua akun (bukan hanya anak 170000)": ([("join public.coa_accounts g on g.id = a.parent_id and g.code = '170000'\n    where e.tanggal <= v_tgl and e.voided_at is null and e.branch_id = any(v_boleh)", "left join public.coa_accounts g on g.id = a.parent_id and g.code = '170000'\n    where e.tanggal <= v_tgl and e.voided_at is null and e.branch_id = any(v_boleh)", 1, None)], {"lapor"}),
    "GL tanpa cabang: semua akun": ([("join public.coa_accounts g on g.id = a.parent_id and g.code = '170000'\n    where e.tanggal <= v_tgl and e.voided_at is null and e.branch_id is null", "left join public.coa_accounts g on g.id = a.parent_id and g.code = '170000'\n    where e.tanggal <= v_tgl and e.voided_at is null and e.branch_id is null", 1, None)], {"lapor"}),
    "GL tanpa cabang bocor ke pengguna satu cabang": ([("if p_cabang is null and v_semua then", "if p_cabang is null then", 1, None)], {"lapor"}),
    "GL tanpa cabang selalu 0": ([("if p_cabang is null and v_semua then", "if false then", 1, None)], {"lapor"}),
    "nilai transit salah tipe": ([("filter (where w.type::text = 'TRANSIT')", "filter (where w.type::text = 'RETAIL')", 1, None)], {"lapor"}),
    "selisih dibalik": ([("coalesce(snap.nilai, 0) - coalesce(gl.saldo, 0))", "coalesce(gl.saldo, 0) - coalesce(snap.nilai, 0))", 1, None)], {"lapor"}),
    "total selisih salah (tanpa GL tanpa cabang)": ([("'selisih', v_nilai - (v_gl + v_tanpa)", "'selisih', v_nilai - v_gl", 1, None)], {"lapor"}),
    "daftar tanggal urut naik": ([("jsonb_agg(t.d order by t.d desc)", "jsonb_agg(t.d order by t.d)", 1, None)], {"lapor"}),
    "tanggal default bukan yang terbaru": ([("v_tgl := coalesce(p_tanggal, (select max(r.snapshot_date)", "v_tgl := coalesce(p_tanggal, (select min(r.snapshot_date)", 1, None)], {"lapor"}),
    "cabang tanpa snapshot (hanya GL) hilang": ([("and (snap.branch_id is not null or coalesce(gl.saldo, 0) <> 0)", "and snap.branch_id is not null", 1, None)], {"lapor"}),
    "urutan cabang tidak stabil": ([("order by b.name collate \"C\", b.id), '[]'::jsonb),\n         coalesce(sum", "order by b.id), '[]'::jsonb),\n         coalesce(sum", 1, None)], {"lapor"}),
    "rincian: hpp_rata dari qty bukan layer_qty": ([("case when s.layer_qty > 0 then round(s.value / s.layer_qty, 4) else null end", "case when s.qty > 0 then round(s.value / s.qty, 4) else null end", 1, None)], {"lapor"}),
    "rincian: urutan kode dibuang": ([("order by b.name collate \"C\", w.code collate \"C\", i.code collate \"C\", s.item_id)", "order by s.item_id)", 1, None)], {"lapor"}),
    "rincian: dasar tidak ditampilkan (ada=false saat snapshot kosong dihapus)": ([("if v_run.snapshot_date is null then\n    return jsonb_build_object('ada', false, 'tanggal', p_tanggal", "if false then\n    return jsonb_build_object('ada', false, 'tanggal', p_tanggal", 1, None)], {"lapor"}),
    "taksir: snapshot yang ada ditimpa/diulang": ([("if exists (select 1 from public.stock_value_snapshot_runs r where r.snapshot_date = d) then", "if false then", 1, None)], {"taksir"}),
    "taksir: minus ikut bernilai": ([("round(greatest(q.qty, 0) * coalesce(c.biaya, 0), 4)", "round(q.qty * coalesce(c.biaya, 0), 4)", 1, None)], {"taksir"}),
    "taksir: mutasi pada hari itu tidak ikut": ([("where m.tanggal <= d group by", "where m.tanggal < d group by", 1, None)], {"taksir"}),
    "taksir: batas awal dicabut": ([("if v_awal is null or p_dari < v_awal then", "if false then", 1, None)], {"taksir"}),
    "taksir: hari ini boleh": ([("if p_sampai >= v_hari then", "if p_sampai > v_hari then", 1, None)], {"taksir"}),
    "taksir: tanpa batas panjang": ([("if p_sampai - p_dari + 1 > c_maks_hari then", "if false then", 1, None)], {"taksir"}),
    "taksir: basis tertulis snapshot": ([("values (d, now(), auth.uid(), 'estimasi', 'estimasi', v_n, v_total);", "values (d, now(), auth.uid(), 'estimasi', 'snapshot', v_n, v_total);", 1, None)], {"taksir", "lapor"}),
    "taksir: HPP dari lapis habis ikut (qty_left > 0 dihapus)": ([("from public.stock_layers ly where ly.qty_left > 0 group by ly.item_id) c", "from public.stock_layers ly group by ly.item_id) c", 1, None)], {"taksir"}),
}
# mutan placeholder (jangkar tidak ada) dibuang
MUTAN.pop("total_value run salah (0)")
MUTAN["total_value run salah (0)"] = ([("insert into public.stock_value_snapshot_runs (snapshot_date, taken_at, taken_by, source, basis, row_count, total_value)\n  values (v_tgl, p_sekarang, auth.uid(), p_sumber, 'snapshot', v_n, v_total)",
                                        "insert into public.stock_value_snapshot_runs (snapshot_date, taken_at, taken_by, source, basis, row_count, total_value)\n  values (v_tgl, p_sekarang, auth.uid(), p_sumber, 'snapshot', v_n, 0)", 1, None)], {"snap"})


def terapkan(teks, perubahan):
    for jangkar, baru, jumlah, nth in perubahan:
        teks = ganti(teks, jangkar, baru, jumlah, nth)
    return teks


def cek_jangkar():
    asli = MIGRASI.read_text()
    for nama, (perubahan, _) in MUTAN.items():
        terapkan(asli, perubahan)
    print(f"jangkar {len(MUTAN)} mutan tepat", flush=True)


def jalankan_mutan(pg, hanya=None):
    asli = MIGRASI.read_text()
    kontrol = {n for n, ok, _ in jalankan_semua(pg) if not ok}
    harus(not kontrol, f"kontrol (tanpa perubahan) GAGAL: {sorted(kontrol)[:5]}")
    hidup, mati, crash = [], 0, []
    for nama, (perubahan, sections) in MUTAN.items():
        if hanya and nama not in hanya:
            continue
        teks = terapkan(asli, perubahan)
        try:
            pg.sql("begin;\n" + teks + "\ncommit;")
        except RuntimeError as e:
            crash.append((nama, str(e)[:200]))
            pg.sql("begin;\n" + asli + "\ncommit;")
            continue
        gagal = [n for n, ok, _ in jalankan_semua(pg, sections) if not ok]
        pg.sql("begin;\n" + asli + "\ncommit;")
        if gagal:
            mati += 1
            print(f"  mati  {nama}  ({len(gagal)} kasus gagal, mis. {gagal[0][:70]})", flush=True)
        else:
            hidup.append(nama)
            print(f"  HIDUP {nama}", flush=True)
    return mati, hidup, crash


# ------------------------------------------------------------------ digest & ukuran
DIGEST = """select md5(coalesce(string_agg(x, ',' order by x), '')) from (
  select 'f:' || p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') as x
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'clinic_private', 'admin_online_private', 'role_settings_private') and p.prokind = 'f'
     and p.proname !~ '^(snapshot_nilai_stok|laporan_nilai_persediaan|guard_stock_value_snapshot)'
  union all
  select 't:' || c.relname || ':' || g.tgname || ':' || md5(pg_get_triggerdef(g.oid)) from pg_trigger g join pg_class c on c.oid = g.tgrelid
   join pg_namespace n on n.oid = c.relnamespace where not g.tgisinternal and n.nspname in ('public', 'clinic_private') and c.relname !~ '^stock_value_snapshot'
  union all
  select 'p:' || tablename || ':' || policyname || ':' || coalesce(qual, '') || coalesce(with_check, '') from pg_policies where tablename !~ '^stock_value_snapshot'
  union all
  select 'c:' || table_name || ':' || column_name || ':' || data_type from information_schema.columns
   where table_schema in ('public', 'clinic_private') and table_name !~ '^stock_value_snapshot'
) q;"""


def babak_ukuran(pg, n=5600):
    pg.sql("set session_replication_role = replica; insert into public.items(id, code, name, unit) "
           "select ('99000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'UJI-BESAR-' || g, 'Barang besar ' || g, 'pcs' from generate_series(1, 560) g on conflict do nothing;")
    pg.sql("set session_replication_role = replica; insert into public.warehouses(id, branch_id, code, name, type, is_active) "
           "select ('98000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '%s', 'UJI-BSR-' || g, 'Gudang besar ' || g, 'RETAIL', true from generate_series(1, 10) g;" % CAB_A)
    pg.sql("set session_replication_role = replica; insert into public.stock(warehouse_id, item_id, qty) "
           "select ('98000000-0000-4000-8000-' || lpad(w::text, 12, '0'))::uuid, ('99000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 5 + (w + i) % 9 "
           "from generate_series(1, 10) w, generate_series(1, 560) i;")
    pg.sql("set session_replication_role = replica; insert into public.stock_layers(warehouse_id, item_id, tanggal, qty_in, qty_left, unit_cost, source) "
           "select warehouse_id, item_id, '2027-01-01', qty, qty, 1000 + (qty * 37) % 5000 + 0.3333, 'saldo-awal-accurate' from public.stock where item_id::text like '99000000%';")
    bersih(pg)
    t0 = time.perf_counter()
    h = inti(pg, T10)
    dt = time.perf_counter() - t0
    inti(pg, T11b)
    ukuran = int(pg.last("select pg_total_relation_size('public.stock_value_snapshots');"))
    baris = int(pg.last("select count(*) from public.stock_value_snapshots;"))
    per_baris = ukuran / baris
    return {"baris_per_hari": h["row_count"], "detik_ambil": round(dt, 2), "byte_per_baris_termasuk_indeks": round(per_baris, 1),
            "MB_per_bulan_30_hari": round(per_baris * h["row_count"] * 30 / 1e6, 1), "MB_per_tahun_retensi_400h_plus_akhir_bulan":
            round((per_baris * h["row_count"] * 400 + per_baris * h["row_count"] * 12 * 3) / 1e6, 0)}


def utama():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/opt/data/kamo-pg-harness/bin"))
    ap.add_argument("--baseline", action="store_true", help="rantai tanpa migrasi ini (RED)")
    ap.add_argument("--mutan", action="store_true")
    ap.add_argument("--only", default=None, help="mutan tertentu (pisah ;)")
    ap.add_argument("--ukuran", action="store_true")
    ap.add_argument("--cek-jangkar", action="store_true")
    ap.add_argument("--attach", default=None, help="socket klaster pengembangan (db tpl_base berisi rantai tanpa kandidat)")
    ap.add_argument("--json", default=None)
    a = ap.parse_args()
    if a.cek_jangkar:
        cek_jangkar()
        return 0
    lap = {}
    if a.attach:
        pg = Terpasang(a.attach, str(Path(a.pg_bin) / "psql"))
        ctx = None
    else:
        ctx = NativePostgres(a.pg_bin)
        pg = ctx.__enter__()
    try:
        if not a.attach:
            n = bangun_rantai(pg, dengan_kandidat=False)
            print(f"rantai: {n} migrasi (tanpa kandidat)", flush=True)
        ada_objek(pg) if a.baseline else None
        if a.baseline:
            fixture_ok = True
            try:
                fixture(pg)
            except Exception as e:  # noqa: BLE001
                fixture_ok = False
                HASIL.append(("PRA fixture", False, str(e)[:300]))
            digest_awal = pg.last(DIGEST)
            if fixture_ok:
                for nama, fn in SECTIONS.items():
                    try:
                        fn(pg)
                    except Exception as e:  # noqa: BLE001
                        HASIL.append((f"BABAK {nama}", False, "GALAT: " + str(e)[:200].replace("\n", " ")))
        else:
            # guard_all()/fence_all() di akhir migrasi (pola repo) menyapu objek lama yang belum terpagari (wa_*, cuti); sapu dulu
            # supaya digest hanya menangkap perubahan yang dibuat migrasi ini sendiri.
            pg.sql("select admin_online_private.guard_all(); select admin_online_private.fence_all();")
            digest_awal = pg.last(DIGEST)
            pg.sql("begin;\n" + MIGRASI.read_text() + "\ncommit;")
            pg.sql("begin;\n" + MIGRASI.read_text() + "\ncommit;")
            HASIL.append(("PRA migrasi dipasang dua kali tanpa galat (idempoten)", True, ""))
            ada_objek(pg)
            kasus("PRA tidak ada objek lain yang berubah (digest fungsi/trigger/kebijakan/kolom sebelum == sesudah)", lambda: pg.last(DIGEST) == digest_awal or "digest berubah")
            kasus("PRA kebijakan pagar Admin Online terpasang di kedua tabel baru", lambda: pg.last(
                "select count(*) from pg_policies where policyname='admin_online_fence_r' and tablename in ('stock_value_snapshots','stock_value_snapshot_runs');") == "2" or "kebijakan fence hilang")
            kasus("PRA fixture", lambda: fixture(pg))
            for nama, fn in SECTIONS.items():
                try:
                    fn(pg)
                except Exception as e:  # noqa: BLE001
                    HASIL.append((f"BABAK {nama}", False, "GALAT: " + str(e)[:200].replace("\n", " ")))
        total, gagal = len(HASIL), [h for h in HASIL if not h[1]]
        for nama, ok, det in HASIL:
            print(("PASS " if ok else "FAIL ") + nama + ("" if ok else f"  -> {det}"), flush=True)
        print(f"\nRINGKAS: {total - len(gagal)} PASS, {len(gagal)} FAIL dari {total} kasus ({'BASELINE' if a.baseline else 'KANDIDAT'})", flush=True)
        lap["ringkas"] = {"pass": total - len(gagal), "fail": len(gagal), "total": total}
        lap["gagal"] = [[n, d] for n, _, d in gagal]
        if a.mutan and not a.baseline:
            mati, hidup, crash = jalankan_mutan(pg, set(a.only.split(";")) if a.only else None)
            print(f"MUTAN: {mati} mati, {len(hidup)} hidup, {len(crash)} crash saat dipasang", flush=True)
            for n, e in crash:
                print(f"  CRASH {n}: {e}", flush=True)
            lap["mutan"] = {"mati": mati, "hidup": hidup, "crash": crash}
            if hidup or crash:
                gagal.append(("mutan", False, "mutan hidup/crash"))
        if a.ukuran and not a.baseline:
            u = babak_ukuran(pg)
            print("UKURAN:", json.dumps(u), flush=True)
            lap["ukuran"] = u
        if a.json:
            Path(a.json).write_text(json.dumps(lap, indent=1, default=str))
        return 0 if (not gagal) != a.baseline else (1 if not a.baseline else 0)
    finally:
        if ctx:
            ctx.__exit__()
        else:
            pg.tutup()


if __name__ == "__main__":
    sys.exit(utama())
