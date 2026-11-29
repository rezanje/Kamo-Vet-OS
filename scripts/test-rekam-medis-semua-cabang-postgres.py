#!/usr/bin/env python3
"""Uji migrasi 20261220000000 (rekam medis BACA di semua cabang untuk peran klinik) di PostgreSQL 17 sungguhan.

Data fiktif, tidak pernah terhubung ke Production. Rantai seluruh migrasi repo (tanpa kandidat) dibangun SEKALI,
fixture dipasang, lalu tiap skenario memakai klon `create database ... template tpl_dasar`:
  dasar   : klon TANPA kandidat -> sidik pandangan (acuan "tidak berubah") + RED (pelebaran belum ada).
  hijau   : klon + kandidat (2x, idempoten) -> semua kasus.
  mutan_* : klon + kandidat yang dimutasi -> wajib >= 1 kasus GAGAL.

Kasus (sebagai role authenticated + klaim JWT + request.headers seperti PostgREST):
  A. Matriks pandangan: 14 akun x 8 konteks (header, transaksi baca-saja/baca-tulis) x 10 tabel. Konteks pelebaran
     (header x-kamo-baca-rekam-medis=1, tanpa header cabang, transaksi READ ONLY) + akun klinik aktif -> SEMUA baris
     tabel klinis (visits, medical_records, inpatient_records, prescription_items, compounding_recipes, consents).
     Selain itu PERSIS sama dengan klon dasar. Tabel uang/cabang (invoices, invoice_items, visit_referrals,
     visit_operational_events) PERSIS sama dengan dasar di semua konteks.
  B. Penulisan tidak melebar: hasil UPDATE/DELETE/INSERT lintas cabang (header rekam medis, transaksi baca-tulis) sama
     dengan dasar (0 baris / ditolak RLS); di transaksi baca-saja penulisan + SELECT FOR UPDATE ditolak PostgreSQL.
  C. RPC daftar_rekam_medis_halaman: konteks pelebaran = semua kunjungan ber-rekam-medis tidak diarsipkan dari semua
     cabang + impor; konteks lain teks hasil identik dengan dasar (per akun x parameter).
  D. Fungsi predikat: SECURITY DEFINER, STABLE, search_path kosong, anon/PUBLIC tanpa EXECUTE.
  E. Tidak ada objek lain berubah: sidik fungsi (selain predikat), kebijakan (selain 4 yang dimaksud), WITH CHECK
     kebijakan yang diubah, trigger, kolom, grant tabel.
  F. Prasyarat: kebijakan yang berbeda dari bentuk teruji -> migrasi menolak dipasang.
  G. Kinerja indikatif (--kinerja): 10.000 kunjungan, 10 cabang; waktu RPC dokter (pelebaran) vs OWNER.

    flock /opt/data/kamo-heavy-test.lock python3 -I scripts/test-rekam-medis-semua-cabang-postgres.py \
        --pg-bin /opt/data/kamo-pg-harness/bin [--mutan] [--kinerja] [--json out.json] [--only m1,m2]
"""
import argparse
import importlib.util
import json
import os
import re
import sys
import time
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402


def muat(nama, berkas):
    spec = importlib.util.spec_from_file_location(nama, ROOT / "scripts" / berkas)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


lap = muat("lap", "test-laporan-operasional-penjualan-postgres.py")   # build_chain, PRELUDE

MIGRASI = ROOT / "supabase/migrations/20261220000000_rekam_medis_baca_semua_cabang.sql"
FN = "public.rekam_medis_baca_semua_cabang()"
HDR_RM = "x-kamo-baca-rekam-medis"
HDR_OP = "x-kamo-operational-branch"


def u(n):
    return f"30000000-0000-4000-8000-{n:012d}"


# ------------------------------------------------------------------------------------------------ fixture
CAB = {"KA": "3a000000-0000-4000-8000-00000000000a", "KB": "3b000000-0000-4000-8000-00000000000b",
       "KX": "3c000000-0000-4000-8000-00000000000c", "PS": "3d000000-0000-4000-8000-00000000000d",
       "BO": "3e000000-0000-4000-8000-00000000000e"}
CAB_DEF = [("KA", "RM-KA", "KLINIK", True), ("KB", "RM-KB", "KLINIK", True), ("KX", "RM-KX", "KLINIK", False),
           ("PS", "RM-PS", "PETSHOP", True), ("BO", "RM-BO", "BOTH", True)]
# kunci: (uuid, peran, aktif, cabang penempatan, klinik? = harus melebar)
AKUN = {
    "owner": (u(1), "OWNER", True, [], True),
    "admin": (u(2), "ADMIN", True, ["KA"], True),
    "admin_umum": (u(3), "ADMIN_UMUM", True, ["KA"], True),
    "finance": (u(4), "FINANCE", True, [], False),
    "dokter_a": (u(5), "DOCTOR", True, ["KA"], True),
    "dokter_kosong": (u(6), "DOCTOR", True, [], True),
    "dokter_nonaktif": (u(7), "DOCTOR", False, ["KA"], False),
    "staff_a": (u(8), "STAFF", True, ["KA"], True),
    "staff_both": (u(9), "STAFF", True, ["BO"], True),
    "staff_ps": (u(10), "STAFF", True, ["PS"], False),
    "staff_kx": (u(11), "STAFF", True, ["KX"], False),
    "staff_nonaktif": (u(12), "STAFF", False, ["KA"], False),
    "admin_online": (u(13), "ADMIN_ONLINE", True, ["KA"], False),
    "anon": (None, None, None, [], False),
}
KUNJ = {  # kunci: (cabang, legacy?, arsip?)
    "va": ("KA", False, False), "vb": ("KB", False, False), "vb_arsip": ("KB", False, True),
    "vps": ("PS", False, False), "vbo": ("BO", False, False), "vkx": ("KX", False, False),
    "vimp": (None, True, False), "vnol": (None, False, False), "vb_tanpa_mr": ("KB", False, False),
}
VID = {k: f"3f000000-0000-4000-8000-{i:012d}" for i, k in enumerate(KUNJ, 1)}
MID = {k: f"3f100000-0000-4000-8000-{i:012d}" for i, k in enumerate(KUNJ, 1)}
CUST = "3f200000-0000-4000-8000-000000000001"
PET = "3f300000-0000-4000-8000-000000000001"


def fixture_sql():
    s = ["set session_replication_role = replica;"]
    s.append("insert into public.branches(id, code, name, type, is_active) values " + ", ".join(
        f"('{CAB[k]}', '{c}', 'Cabang uji {k}', '{t}', {str(a).lower()})" for k, c, t, a in CAB_DEF) + ";")
    for nama, (uid, peran, aktif, cabang, _) in AKUN.items():
        if uid is None:
            continue
        s.append(f"insert into auth.users(id) values ('{uid}') on conflict do nothing;")
        s.append(f"insert into public.profiles(id, role, is_active, full_name) values ('{uid}', '{peran}', {str(aktif).lower()}, 'Uji {nama}')"
                 " on conflict (id) do update set role = excluded.role, is_active = excluded.is_active;")
        for c in cabang:
            s.append(f"insert into public.user_branches(user_id, branch_id) values ('{uid}', '{CAB[c]}');")
    s.append(f"insert into public.customers(id, name, phone) values ('{CUST}', 'Pemilik Uji Lintas', '0899000111');")
    s.append(f"insert into public.pets(id, customer_id, name, species) values ('{PET}', '{CUST}', 'Kuro', 'Kucing');")
    for i, (k, (cab, legacy, arsip)) in enumerate(KUNJ.items(), 1):
        bid = f"'{CAB[cab]}'" if cab else "null"
        lk = f"'uji::lintas-{k}'" if legacy else "null"
        s.append(f"insert into public.visits(id, branch_id, customer_id, pet_id, created_at, dokter, keluhan, legacy_source_key) values"
                 f" ('{VID[k]}', {bid}, '{CUST}', '{PET}', '2026-02-{i:02d}T01:00:00Z', 'drh. {k}', 'Keluhan {k}', {lk});")
        if arsip:
            s.append(f"update public.visits set archived_at = '2026-03-01T00:00:00Z', archived_by = '{AKUN['owner'][0]}',"
                     f" archive_reason = 'Uji arsip lintas' where id = '{VID[k]}';")
        if k != "vb_tanpa_mr":
            s.append(f"insert into public.medical_records(id, visit_id, diagnosis, anamnesis) values ('{MID[k]}', '{VID[k]}', 'Dx {k}', 'Ana {k}');")
            s.append(f"insert into public.prescription_items(id, medical_record_id, nama_obat, qty, jenis) values"
                     f" ('3f400000-0000-4000-8000-{i:012d}', '{MID[k]}', 'Obat {k}', 1, 'obat');")
    for k in ("va", "vb"):
        s.append(f"insert into public.compounding_recipes(id, medical_record_id, recipe_name) values"
                 f" ('3f500000-0000-4000-8000-0000000000{ord(k[1]):02x}', '{MID[k]}', 'Racik {k}');")
        s.append(f"insert into public.consents(visit_id, tindakan, isi_snapshot) values ('{VID[k]}', 'Tindakan {k}', 'Isi {k}');")
        s.append(f"insert into public.invoices(id, visit_id, total) values ('3f600000-0000-4000-8000-0000000000{ord(k[1]):02x}', '{VID[k]}', 1000);")
        s.append(f"insert into public.invoice_items(invoice_id, deskripsi, qty, harga) values"
                 f" ('3f600000-0000-4000-8000-0000000000{ord(k[1]):02x}', 'Tagihan {k}', 1, 1000);")
        s.append(f"insert into public.visit_referrals(visit_id, branch_id, direction, facility, reason, created_by) values"
                 f" ('{VID[k]}', '{CAB[KUNJ[k][0]]}', 'keluar', 'RS uji', 'Uji', '{AKUN['owner'][0]}');")
    s.append(f"insert into public.inpatient_records(visit_id, branch_id, created_at, condition_status, discharged_at) values"
             f" ('{VID['va']}', '{CAB['KA']}', '2026-02-01T02:00:00Z', 'stabil', '2026-02-01T05:00:00Z'),"
             f" ('{VID['vb']}', '{CAB['KB']}', '2026-02-02T02:00:00Z', 'stabil', null);")
    return "\n".join(s) + "\nanalyze;"


# ------------------------------------------------------------------------------------------------ sesi
KONTEKS = {   # nama: (header json, baca-saja?)
    "polos_rw": ({}, False),
    "polos_ro": ({}, True),
    "rm_rw": ({HDR_RM: "1"}, False),
    "rm_ro": ({HDR_RM: "1"}, True),                       # satu-satunya konteks pelebaran
    "rm_op_ro": ({HDR_RM: "1", HDR_OP: CAB["KA"]}, True),
    "op_ro": ({HDR_OP: CAB["KA"]}, True),
    "rm_nol_ro": ({HDR_RM: "0"}, True),
    "rm_true_ro": ({HDR_RM: "true"}, True),
}
TABEL_KLINIS = ["visits", "medical_records", "inpatient_records", "prescription_items", "compounding_recipes", "consents"]
TABEL_TETAP = ["invoices", "invoice_items", "visit_referrals", "visit_operational_events"]


def awal_sesi(akun, konteks, baca_saja=None):
    header, ro = KONTEKS[konteks]
    ro = ro if baca_saja is None else baca_saja
    uid = AKUN[akun][0]
    s = "begin;\n"
    if uid is None:
        s += "set local role anon;\n"
    else:
        s += "set local role authenticated;\n"
        s += f"select set_config('request.jwt.claim.sub', '{uid}', true);\n"
        s += f"select set_config('request.jwt.claims', '{json.dumps({'sub': uid, 'role': 'authenticated'})}', true);\n"
    s += f"select set_config('request.headers', '{json.dumps(header)}', true);\n"
    if ro:
        s += "set transaction read only;\n"
    return s


def pandangan(pg, akun, konteks):
    """ID baris tiap tabel yang terlihat lewat SELECT biasa. Tanpa hak SELECT tabel (anon) = {'NOPRIV'}."""
    sql = awal_sesi(akun, konteks) + "do $p$ declare r text; begin\n"
    for t in TABEL_KLINIS + TABEL_TETAP:
        q = f"select coalesce(string_agg(id::text, ',' order by id::text), '') from public.{t}".replace("'", "''")
        sql += (f"  begin execute '{q}' into r; raise notice 'T|{t}|%', r;"
                f" exception when insufficient_privilege then raise notice 'T|{t}|NOPRIV'; end;\n")
    sql += "end $p$;\nrollback;"
    hasil = {}
    for t, ids in re.findall(r"T\|(\w+)\|([^\n]*)", pg.sql_with_notices(sql)):
        hasil[t] = frozenset(x for x in ids.strip().split(",") if x)
    assert set(hasil) == set(TABEL_KLINIS + TABEL_TETAP), hasil
    return hasil


def semua_baris(pg):
    return {t: frozenset(x for x in pg.last(f"select coalesce(string_agg(id::text, ',' order by id::text), '') from public.{t};").split(",") if x)
            for t in TABEL_KLINIS}


TULIS = [  # (label, sql); dijalankan di sub-blok yang selalu dibatalkan, hasil = jumlah baris atau kode galat
    ("update visits KB", f"update public.visits set keluhan = keluhan || '!' where id = '{VID['vb']}'"),
    ("delete visits KB", f"delete from public.visits where id = '{VID['vb']}'"),
    ("update visits impor", f"update public.visits set keluhan = keluhan || '!' where id = '{VID['vimp']}'"),
    ("update medical_records KB", f"update public.medical_records set diagnosis = 'x' where id = '{MID['vb']}'"),
    ("delete medical_records KB", f"delete from public.medical_records where id = '{MID['vb']}'"),
    ("insert medical_records KB", f"insert into public.medical_records(visit_id, diagnosis) values ('{VID['vb']}', 'x')"),
    ("update prescription_items KB", f"update public.prescription_items set qty = 9 where medical_record_id = '{MID['vb']}'"),
    ("delete prescription_items KB", f"delete from public.prescription_items where medical_record_id = '{MID['vb']}'"),
    ("insert prescription_items KB", f"insert into public.prescription_items(medical_record_id, nama_obat, qty, jenis) values ('{MID['vb']}', 'x', 1, 'obat')"),
    ("update inpatient_records KB", f"update public.inpatient_records set condition_status = 'x' where visit_id = '{VID['vb']}'"),
    ("update consents KB", f"update public.consents set tindakan = 'x' where visit_id = '{VID['vb']}'"),
    ("insert consents KB", f"insert into public.consents(visit_id, tindakan, isi_snapshot) values ('{VID['vb']}', 'x', 'x')"),
    ("update compounding_recipes KB", f"update public.compounding_recipes set recipe_name = 'x' where medical_record_id = '{MID['vb']}'"),
    ("insert visits KB", f"insert into public.visits(branch_id, customer_id, pet_id, keluhan) values ('{CAB['KB']}', '{CUST}', '{PET}', 'x')"),
]


def coba_tulis(pg, akun, konteks):
    """Tiap percobaan di blok DO sendiri: hasil = 'n=<baris>' atau 'E:<sqlstate>'. Selalu rollback."""
    hasil = {}
    for label, perintah in TULIS:
        isi = perintah.replace("'", "''")
        sql = awal_sesi(akun, konteks) + f"""do $t$ declare n bigint; begin
  begin execute '{isi}'; get diagnostics n = row_count; raise notice 'HASIL|n=%', n;
  exception when others then raise notice 'HASIL|E:%', sqlstate; end; end $t$;
select 'FU|' || coalesce((select string_agg(id::text, ',') from (select id from public.visits where id = '{VID['vb']}' for update) x), '');
rollback;"""
        try:
            out = pg.sql_with_notices(sql)
        except RuntimeError as error:
            # SELECT FOR UPDATE di transaksi baca-saja: galat seluruh sesi -> catat kode.
            m = re.search(r"HASIL\|([^\n]+)", str(error))
            fu = "E:read-only" if "read-only transaction" in str(error) else "E:" + str(error)[:80]
            hasil[label] = (m.group(1).strip() if m else "?") + " / FU " + fu
            continue
        m = re.search(r"HASIL\|([^\n]+)", out)
        fu = re.search(r"FU\|([^\n]*)", out)
        hasil[label] = (m.group(1).strip() if m else "?") + " / FU " + ("ok:" + fu.group(1) if fu else "?")
    return hasil


def rpc_teks(pg, akun, konteks, args):
    sql = awal_sesi(akun, konteks) + f"select 'R|' || public.daftar_rekam_medis_halaman({args})::text;\nrollback;"
    for baris in pg.sql(sql).splitlines():
        if baris.startswith("R|"):
            return baris[2:]
    raise AssertionError("RPC tanpa hasil")


RPC_ARGS = [
    "p_cabang => null, p_cari => null, p_tampilan => 'semua', p_pet => null, p_batas => 200, p_offset => 0",
    f"p_cabang => '{CAB['KA']}', p_cari => null, p_tampilan => 'semua', p_pet => null, p_batas => 200, p_offset => 0",
    "p_cabang => null, p_cari => null, p_tampilan => 'rawat-jalan', p_pet => null, p_batas => 200, p_offset => 0",
    f"p_cabang => null, p_cari => null, p_tampilan => 'semua', p_pet => '{PET}', p_batas => 200, p_offset => 0",
    "p_cabang => null, p_cari => 'kuro', p_tampilan => 'semua', p_pet => null, p_batas => 2, p_offset => 1",
    "p_cabang => null, p_cari => null, p_tampilan => 'semua', p_pet => null, p_batas => 200, p_offset => 0, p_obat => 'obat vkx'",
]

SIDIK = {
    "fungsi": f"""select md5(string_agg(p.oid::regprocedure::text || pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '')
                  || coalesce(array_to_string(p.proconfig, ','), '') || p.proowner::regrole::text, E'\\n' order by p.oid::regprocedure::text))
                  from pg_proc p where p.pronamespace not in ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
                  and p.prokind in ('f', 'p') and p.oid <> coalesce(to_regprocedure('{FN}'), 0)""",
    "kebijakan": """select md5(string_agg(pol.polrelid::regclass::text || '|' || pol.polname || '|' || pol.polcmd::text || '|' ||
                  pol.polpermissive::text || '|' || array_to_string(array(select r::regrole::text from unnest(pol.polroles) r order by 1), ',') || '|' ||
                  coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') || '|' || coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), ''),
                  E'\\n' order by pol.polrelid::regclass::text, pol.polname)) from pg_policy pol
                  where (pol.polrelid::regclass::text, pol.polname::text) not in (('visits', 'operational_branch_isolation'),
                  ('visits', 'visits_select'), ('medical_records', 'mr_select'), ('inpatient_records', 'rekam_medis_baca_semua_cabang'))""",
    "with_check": """select string_agg(pol.polrelid::regclass::text || '.' || pol.polname || '=' || pol.polcmd::text || pol.polpermissive::text || '|' ||
                  array_to_string(array(select r::regrole::text from unnest(pol.polroles) r order by 1), ',') || '|' ||
                  md5(coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '')), ',' order by pol.polrelid::regclass::text, pol.polname)
                  from pg_policy pol where (pol.polrelid::regclass::text, pol.polname::text) in (('visits', 'operational_branch_isolation'),
                  ('visits', 'visits_select'), ('medical_records', 'mr_select'))""",
    "trigger": """select md5(string_agg(tgrelid::regclass::text || tgname || pg_get_triggerdef(oid) || tgenabled::text, E'\\n' order by tgrelid::regclass::text, tgname))
                  from pg_trigger where not tgisinternal""",
    "kolom": """select md5(string_agg(table_schema || '.' || table_name || '.' || column_name || data_type || coalesce(column_default, '') || is_nullable, E'\\n'
                  order by table_schema, table_name, column_name)) from information_schema.columns
                  where table_schema not in ('pg_catalog', 'information_schema')""",
    "grant_tabel": """select md5(string_agg(c.oid::regclass::text || coalesce(c.relacl::text, '') || c.relrowsecurity::text || c.relforcerowsecurity::text, E'\\n'
                  order by c.oid::regclass::text)) from pg_class c where c.relnamespace not in ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
                  and c.relkind in ('r', 'v', 'm', 'p')""",
}


def sidik(pg):
    return {k: pg.last(v) for k, v in SIDIK.items()}


# ------------------------------------------------------------------------------------------------ kasus
class Lapor:
    def __init__(self, nama):
        self.nama, self.lulus, self.gagal = nama, 0, []

    def cek(self, kondisi, label):
        if kondisi:
            self.lulus += 1
        else:
            self.gagal.append(label)


def lebar(akun, konteks):
    return AKUN[akun][4] and konteks == "rm_ro"


def jalankan_kasus(pg, lap_, acuan, semua, migrasi_terpasang):
    # A. Matriks pandangan
    for akun in AKUN:
        for konteks in KONTEKS:
            p = pandangan(pg, akun, konteks)
            for t in TABEL_KLINIS + TABEL_TETAP:
                if t in TABEL_KLINIS and lebar(akun, konteks):
                    harap = semua[t]
                else:
                    harap = acuan[(akun, konteks)][t]
                lap_.cek(p[t] == harap, f"A {akun} {konteks} {t}: +{sorted(p[t] - harap)[:3]} -{sorted(harap - p[t])[:3]}")
    # Sanity: pelebaran benar-benar menambah baris bagi dokter_a & staff_a (bukan kasus kosong).
    for akun in ("dokter_a", "staff_a", "staff_both", "dokter_kosong"):
        lap_.cek(VID["vb"] in pandangan(pg, akun, "rm_ro")["visits"] or not migrasi_terpasang, f"A+ {akun} melihat kunjungan KB")
        lap_.cek(VID["vb"] not in pandangan(pg, akun, "polos_ro")["visits"], f"A- {akun} tanpa header tidak melihat KB")
    # B. Penulisan
    for akun in ("dokter_a", "staff_a", "staff_both", "admin_umum"):
        for konteks in ("rm_rw", "polos_rw", "rm_ro"):
            hasil = coba_tulis(pg, akun, konteks)
            for label, h in hasil.items():
                lap_.cek(h == acuan[("tulis", akun, konteks)][label], f"B {akun} {konteks} {label}: {h} vs {acuan[('tulis', akun, konteks)][label]}")
                if konteks == "rm_ro":
                    lap_.cek(h.startswith("E:25006") and h.endswith("FU E:read-only"), f"B {akun} rm_ro {label} ditolak baca-saja: {h}")
    # C. RPC
    harap_lebar = sorted(VID[k] for k in KUNJ if k not in ("vb_arsip", "vb_tanpa_mr"))
    for akun in AKUN:
        if akun == "anon":
            continue
        for konteks in ("polos_rw", "polos_ro", "rm_rw", "rm_ro", "op_ro"):
            for i, args in enumerate(RPC_ARGS):
                teks = rpc_teks(pg, akun, konteks, args)
                if lebar(akun, konteks) and akun != "admin_online":
                    if i == 0:
                        ids = sorted(b["id"] for b in json.loads(teks)["baris"])
                        lap_.cek(ids == harap_lebar, f"C {akun} {konteks} semua cabang: {len(ids)} vs {len(harap_lebar)}")
                    if i == 5:
                        ids = [b["id"] for b in json.loads(teks)["baris"]]
                        lap_.cek(ids == [VID["vkx"]], f"C {akun} cari obat lintas cabang (resep cabang lain): {ids}")
                else:
                    lap_.cek(teks == acuan[("rpc", akun, konteks, i)], f"C {akun} {konteks} rpc#{i} sama dengan dasar")
    # P. Tabel kebenaran predikat per akun x konteks (FINANCE / ADMIN_ONLINE yang lewat tabel tak teramati tetap diuji).
    for akun in AKUN:
        for konteks in KONTEKS:
            sql = awal_sesi(akun, konteks) + ("do $p$ begin raise notice 'P|%', public.rekam_medis_baca_semua_cabang();"
                                              " exception when undefined_function then raise notice 'P|tidak-ada';"
                                              " when insufficient_privilege then raise notice 'P|NOPRIV'; end $p$;\nrollback;")
            m = re.search(r"P\|(\S+)", pg.sql_with_notices(sql))
            nilai = {"t": "true", "f": "false"}.get(m.group(1), m.group(1)) if m else "?"
            harap = "NOPRIV" if akun == "anon" else ("true" if lebar(akun, konteks) else "false")
            lap_.cek(nilai == harap, f"P predikat {akun} {konteks}: {nilai} vs {harap}")
    # D. Atribut fungsi
    atr = pg.last(f"""select coalesce((select prosecdef::text || '|' || provolatile::text || '|' || array_to_string(proconfig, ',') || '|' ||
        has_function_privilege('anon', oid, 'execute')::text || '|' || has_function_privilege('public', oid, 'execute')::text || '|' ||
        has_function_privilege('authenticated', oid, 'execute')::text from pg_proc where oid = to_regprocedure('{FN}')), 'tidak-ada')""")
    lap_.cek(atr == 'true|s|search_path=""|false|false|true', f"D atribut predikat: {atr}")
    # E. sidik
    s = sidik(pg)
    for k in SIDIK:
        lap_.cek(s[k] == acuan["sidik"][k], f"E sidik {k} sama dengan dasar")


def dasar(pg):
    """Pandangan semua akun x konteks + tulis + RPC pada klon tanpa kandidat."""
    acuan = {}
    for akun in AKUN:
        for konteks in KONTEKS:
            acuan[(akun, konteks)] = pandangan(pg, akun, konteks)
    for akun in ("dokter_a", "staff_a", "staff_both", "admin_umum"):
        for konteks in ("rm_rw", "polos_rw", "rm_ro"):
            for label, h in coba_tulis(pg, akun, konteks).items():
                acuan.setdefault(("tulis", akun, konteks), {})[label] = h
    for akun in AKUN:
        if akun == "anon":
            continue
        for konteks in ("polos_rw", "polos_ro", "rm_rw", "rm_ro", "op_ro"):
            for i, args in enumerate(RPC_ARGS):
                acuan[("rpc", akun, konteks, i)] = rpc_teks(pg, akun, konteks, args)
    acuan["sidik"] = sidik(pg)
    # Sebelum migrasi, pandangan tidak bergantung mode transaksi (dasar probe hosted: acuan RW = acuan RO).
    for akun in AKUN:
        assert acuan[(akun, "polos_rw")] == acuan[(akun, "polos_ro")], ("dasar RW != RO", akun)
        assert acuan[(akun, "rm_rw")] == acuan[(akun, "rm_ro")], ("dasar rm RW != RO", akun)
    return acuan


# ------------------------------------------------------------------------------------------------ mutan
ASLI = MIGRASI.read_text()
MUTAN = {
    "m01_tanpa_cek_baca_saja": ("if coalesce(current_setting('transaction_read_only', true), 'off') <> 'on' then", "if false then"),
    "m02_tanpa_header_rm": ("coalesce(v_header->>'x-kamo-baca-rekam-medis', '') <> '1'", "false"),
    "m03_header_rm_nilai_bebas": ("coalesce(v_header->>'x-kamo-baca-rekam-medis', '') <> '1'", "coalesce(v_header->>'x-kamo-baca-rekam-medis', '') = ''"),
    "m04_abaikan_header_cabang": ("if nullif(v_header->>'x-kamo-operational-branch', '') is not null then", "if false then"),
    "m05_tambah_finance": ("p.role in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'DOCTOR')", "p.role in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'DOCTOR', 'FINANCE')"),
    "m06_tanpa_dokter": ("p.role in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'DOCTOR')", "p.role in ('OWNER', 'ADMIN', 'ADMIN_UMUM')"),
    "m07_tanpa_is_active": ("       and p.is_active\n", "\n"),
    "m08_staff_petshop": ("b.type in ('KLINIK', 'BOTH')", "b.type in ('KLINIK', 'BOTH', 'PETSHOP')"),
    "m09_staff_tanpa_both": ("b.type in ('KLINIK', 'BOTH')", "b.type in ('KLINIK')"),
    "m10_staff_cabang_nonaktif": ("                               and b.is_active)))", "                               )))"),
    "m11_staff_tanpa_penempatan": ("(p.role = 'STAFF'\n                and exists", "(p.role = 'STAFF'\n                or exists"),
    "m12_tambah_admin_online": ("p.role in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'DOCTOR')", "p.role in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'DOCTOR', 'ADMIN_ONLINE')"),
    "m13_restriktif_tidak_lebar": ("alter policy operational_branch_isolation on public.visits\n  using ((select public.rekam_medis_baca_semua_cabang())",
                                   "alter policy operational_branch_isolation on public.visits\n  using (((select public.rekam_medis_baca_semua_cabang()) and false)"),
    "m14_visits_select_tidak_lebar": ("alter policy visits_select on public.visits\n  using ((select public.rekam_medis_baca_semua_cabang())",
                                      "alter policy visits_select on public.visits\n  using (((select public.rekam_medis_baca_semua_cabang()) and false)"),
    "m15_mr_select_tidak_lebar": ("alter policy mr_select on public.medical_records\n  using ((select public.rekam_medis_baca_semua_cabang())",
                                  "alter policy mr_select on public.medical_records\n  using (((select public.rekam_medis_baca_semua_cabang()) and false)"),
    "m16_ranap_tidak_lebar": ("as permissive for select to authenticated\n  using ((select public.rekam_medis_baca_semua_cabang()));",
                              "as permissive for select to authenticated\n  using ((select public.rekam_medis_baca_semua_cabang()) and false);"),
    "m19_anon_execute": ("revoke all on function public.rekam_medis_baca_semua_cabang() from public, anon;",
                         "revoke all on function public.rekam_medis_baca_semua_cabang() from public;\n"
                         "grant execute on function public.rekam_medis_baca_semua_cabang() to anon;"),
    "m20_invoker": ("stable\nsecurity definer\nset search_path = ''\nas $$\n-- Predikat", "stable\nsecurity invoker\nset search_path = ''\nas $$\n-- Predikat"),
    "m21_lebar_tagihan": ("drop policy if exists rekam_medis_baca_semua_cabang on public.inpatient_records;",
                          "drop policy if exists rekam_medis_baca_semua_cabang on public.inpatient_records;\n"
                          "create policy zz_mutan_tagihan on public.invoices as permissive for select to authenticated using ((select public.rekam_medis_baca_semua_cabang()));"),
    "m22_role_langsung_benar": ("  -- 3. Akun aktif berperan klinik.\n  return exists (", "  -- 3. Akun aktif berperan klinik.\n  return auth.uid() is not null or exists ("),
}
# Pemeriksaan pasang di migrasi (post-check) menolak sebagian mutan saat APPLY; agar mutan diuji oleh KASUS, baris
# pemeriksaan terkait dinetralkan tanpa menghapus token yang diperiksa (lihat skill kamo-native-pg-guard-proof).
NETRAL = {
    "m19_anon_execute": [("     or has_function_privilege('anon', v_fn, 'execute')\n", "     or false /* has_function_privilege anon */\n")],
    "m20_invoker": [("     or not (select prosecdef from pg_proc where oid = v_fn)\n", "     or false /* prosecdef */\n")],
}


def mutasi(nama):
    lama, baru = MUTAN[nama]
    assert ASLI.count(lama) == 1, f"jangkar mutan {nama} muncul {ASLI.count(lama)}x"
    teks = ASLI.replace(lama, baru)
    for a, b in NETRAL.get(nama, []):
        assert teks.count(a) == 1, f"jangkar netral {nama}"
        teks = teks.replace(a, b)
    return teks


# ------------------------------------------------------------------------------------------------ main
def klon(pg, nama):
    os.environ["PGDATABASE"] = "postgres"
    pg.sql(f"drop database if exists {nama};")
    pg.sql(f"create database {nama} template tpl_dasar;")
    os.environ["PGDATABASE"] = nama


def pasang(pg, teks):
    pg.sql("begin;\n" + teks + "\ncommit;")


def kinerja(pg, laporan):
    """10.000 kunjungan x 10 cabang: waktu RPC (EXPLAIN ANALYZE) dokter pelebaran vs OWNER tanpa header."""
    pg.sql(f"""set session_replication_role = replica;
      insert into public.branches(id, code, name, type, is_active)
        select ('3a9' || lpad(g::text, 5, '0') || '-0000-4000-8000-000000000000')::uuid, 'PERF' || g, 'Perf ' || g, 'KLINIK', true
          from generate_series(1, 10) g;
      insert into public.visits(id, branch_id, customer_id, pet_id, created_at, keluhan)
        select ('3a8' || lpad(g::text, 5, '0') || '-0000-4000-8000-000000000000')::uuid,
               ('3a9' || lpad((1 + g % 10)::text, 5, '0') || '-0000-4000-8000-000000000000')::uuid, '{CUST}', '{PET}',
               '2025-01-01'::timestamptz + g * interval '1 hour', 'perf'
          from generate_series(1, 10000) g;
      insert into public.medical_records(visit_id, diagnosis)
        select ('3a8' || lpad(g::text, 5, '0') || '-0000-4000-8000-000000000000')::uuid, 'perf' from generate_series(1, 10000) g;
      analyze;""")
    args = RPC_ARGS[0].replace("p_batas => 200", "p_batas => 50")
    hasil = {}
    for label, akun, konteks in (("dokter_a_rm_ro", "dokter_a", "rm_ro"), ("owner_polos_ro", "owner", "polos_ro"),
                                 ("dokter_a_polos_ro", "dokter_a", "polos_ro"), ("staff_a_rm_ro", "staff_a", "rm_ro")):
        waktu = []
        for _ in range(3):
            out = pg.sql(awal_sesi(akun, konteks) + f"explain (analyze, format json) select public.daftar_rekam_medis_halaman({args});\nrollback;")
            plan = json.loads(out[out.index("["):])
            waktu.append(plan[0]["Execution Time"])
        jumlah = json.loads(rpc_teks(pg, akun, konteks, args))["jumlah"]
        hasil[label] = {"ms_min": round(min(waktu), 1), "ms_maks": round(max(waktu), 1), "jumlah": jumlah}
    laporan["kinerja"] = hasil
    print("KINERJA", json.dumps(hasil), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/usr/lib/postgresql/16/bin"))
    parser.add_argument("--mutan", action="store_true")
    parser.add_argument("--kinerja", action="store_true")
    parser.add_argument("--json", default=None)
    parser.add_argument("--only", default="")
    args = parser.parse_args()
    laporan = {"migrasi": MIGRASI.name}
    ok = True
    t0 = time.time()
    with NativePostgres(args.pg_bin) as pg:
        # psql dengan NOTICE ikut ditangkap (stderr) untuk percobaan tulis.
        def sql_with_notices(source):
            import subprocess
            r = subprocess.run(pg.as_user + [pg.psql, "-X", "-qAt", "-h", str(pg.root), "-U", "postgres", "-v", "ON_ERROR_STOP=1"],
                               input=source, text=True, capture_output=True, env={**os.environ, "PSQLRC": "/dev/null"})
            if r.returncode:
                raise RuntimeError(r.stderr + r.stdout)
            return r.stdout + "\n" + r.stderr
        pg.sql_with_notices = sql_with_notices
        lap.build_chain(pg, {MIGRASI.name})
        pg.sql(lap.PRELUDE)
        pg.sql(fixture_sql())
        pg.sql("create database tpl_dasar template postgres;")
        print(f"rantai + fixture siap ({time.time() - t0:.0f} dtk)", flush=True)

        # Dasar (tanpa kandidat): acuan + RED
        klon(pg, "v_dasar")
        acuan = dasar(pg)
        semua = semua_baris(pg)
        red = Lapor("red")
        jalankan_kasus(pg, red, acuan, semua, migrasi_terpasang=False)
        laporan["red"] = {"lulus": red.lulus, "gagal": len(red.gagal), "contoh_gagal": red.gagal[:8]}
        print(f"RED (tanpa kandidat): {red.lulus} lulus, {len(red.gagal)} gagal (harus > 0)", flush=True)
        ok &= len(red.gagal) > 0

        # F. Prasyarat: kebijakan yang menyimpang -> migrasi ditolak
        klon(pg, "v_prasyarat")
        try:
            pg.sql("begin;\nalter policy visits_select on public.visits using (true);\n" + ASLI + "\ncommit;")
            laporan["prasyarat"] = "TIDAK DITOLAK"
            ok = False
        except RuntimeError as error:
            laporan["prasyarat"] = "ditolak" if "berbeda dari yang diuji" in str(error) else str(error)[:200]
            ok &= laporan["prasyarat"] == "ditolak"
        try:
            pg.sql("begin;\ncreate policy zz_ranap_lain on public.inpatient_records for select to authenticated using (true);\n" + ASLI + "\ncommit;")
            laporan["prasyarat_ranap"] = "TIDAK DITOLAK"
            ok = False
        except RuntimeError as error:
            laporan["prasyarat_ranap"] = "ditolak" if "inpatient_records berbeda" in str(error) else str(error)[:200]
            ok &= laporan["prasyarat_ranap"] == "ditolak"
        print("PRASYARAT", laporan["prasyarat"], laporan["prasyarat_ranap"], flush=True)

        # GREEN
        klon(pg, "v_hijau")
        pasang(pg, ASLI)
        pasang(pg, ASLI)  # idempoten
        hijau = Lapor("hijau")
        jalankan_kasus(pg, hijau, acuan, semua, migrasi_terpasang=True)
        laporan["hijau"] = {"lulus": hijau.lulus, "gagal": len(hijau.gagal), "contoh_gagal": hijau.gagal[:20]}
        print(f"GREEN: {hijau.lulus} lulus, {len(hijau.gagal)} gagal", flush=True)
        for g in hijau.gagal[:20]:
            print("  GAGAL", g, flush=True)
        ok &= not hijau.gagal and hijau.lulus > 0
        laporan["sidik_sesudah"] = pg.last(SIDIK["with_check"])

        if args.kinerja:
            kinerja(pg, laporan)

        if args.mutan:
            hasil_m = {}
            pilih = [m for m in MUTAN if not args.only or m in args.only.split(",")]
            for nama in ["kontrol"] + pilih:
                klon(pg, "v_m")
                try:
                    pasang(pg, ASLI if nama == "kontrol" else mutasi(nama))
                except RuntimeError as error:
                    hasil_m[nama] = {"status": "crash-apply", "galat": str(error)[:300]}
                    print(f"MUTAN {nama}: CRASH saat pasang: {str(error)[:200]}", flush=True)
                    continue
                lp = Lapor(nama)
                try:
                    jalankan_kasus(pg, lp, acuan, semua, migrasi_terpasang=True)
                except Exception as error:  # noqa: BLE001
                    hasil_m[nama] = {"status": "crash-kasus", "galat": traceback.format_exc()[-400:]}
                    print(f"MUTAN {nama}: CRASH kasus {error}", flush=True)
                    continue
                status = ("mati" if lp.gagal else "HIDUP") if nama != "kontrol" else ("ok" if not lp.gagal else "KONTROL GAGAL")
                hasil_m[nama] = {"status": status, "gagal": len(lp.gagal), "contoh": lp.gagal[:3]}
                print(f"MUTAN {nama}: {status} ({len(lp.gagal)} gagal) {lp.gagal[:1]}", flush=True)
            laporan["mutan"] = hasil_m
            ok &= hasil_m["kontrol"]["status"] == "ok"
            ok &= all(v["status"] == "mati" for k, v in hasil_m.items() if k != "kontrol")
    laporan["ok"] = bool(ok)
    laporan["detik"] = round(time.time() - t0)
    if args.json:
        Path(args.json).write_text(json.dumps(laporan, indent=1, default=str))
    print("SELESAI", "LULUS" if ok else "GAGAL", f"{laporan['detik']} dtk", flush=True)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
