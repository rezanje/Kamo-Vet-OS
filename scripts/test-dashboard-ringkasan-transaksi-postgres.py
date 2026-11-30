#!/usr/bin/env python3
"""Uji migrasi 20261221100000 (public.dashboard_ringkasan_transaksi) di PostgreSQL sungguhan, data fiktif.

Babak:
  A. SKEMA PENUH — seluruh migrasi repo diputar dari nol, termasuk migrasi ini (dua kali: idempoten).
  B. KESETARAAN DENGAN DEFINISI LAPORAN — untuk tiap pengguna x header cabang operasional x filter (periode/cabang), angka fungsi ==
     angka yang dihitung ulang di Python dari baris mentah yang dibaca LEWAT RLS tabel langsung (seperti pembaca laporan), memakai aturan
     laporan Transaksi per Cabang (`rekap`/`tarikTransaksi`), Akuisisi (`profilPelanggan`/`baruVsLama`) dan rombongan. Python ini cerminan
     satu-satu fungsi TypeScript-nya; kesamaan TypeScript-nya diuji di src/lib/__tests__/dashboard-ringkasan-silang-laporan.test.ts
     lewat berkas emas yang dihasilkan babak ini (--emas).
  C. PAGAR — anon, Admin Online, STAFF, DOCTOR, profil nonaktif / tanpa profil ditolak; periode salah ditolak; STABLE, SECURITY DEFINER,
     search_path kosong; EXECUTE hanya authenticated; jalan di transaksi read-only.
  D. MUTAN — fungsi diganti varian yang salah; matriks B harus gagal untuk tiap varian; fungsi asli dipulihkan sesudahnya.
  E. KECEPATAN — puluhan ribu dokumen: satu panggilan, dibandingkan dengan membaca baris-baris yang sama.

Tidak pernah terhubung ke Production: klaster lokal sekali pakai, socket unix, dibuang di akhir.

    python3 scripts/test-dashboard-ringkasan-transaksi-postgres.py [--pg-bin DIR] [--json out.json] [--emas golden.json] [--mutan-saja]
"""
import argparse
import importlib.util
import itertools
import json
import os
import sys
import time
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

_spec = importlib.util.spec_from_file_location("hris", ROOT / "scripts/test-hris-cabang-postgres.py")
hris = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hris)

MIGRATIONS = ROOT / "supabase/migrations"
MIGRASI = MIGRATIONS / "20261221100000_dashboard_ringkasan_transaksi.sql"
FUNGSI = "public.dashboard_ringkasan_transaksi(date,date,uuid)"

CAB_A = "a0000000-0000-4000-8000-00000000000a"
CAB_B = "b0000000-0000-4000-8000-00000000000b"
CAB_X = "c0000000-0000-4000-8000-00000000000c"   # cabang nonaktif
PENGGUNA = {
    "owner": ("10000000-0000-4000-8000-000000000001", "OWNER", True, []),
    "admin": ("10000000-0000-4000-8000-000000000003", "ADMIN", True, [CAB_A]),
    "finance": ("10000000-0000-4000-8000-000000000004", "FINANCE", True, [CAB_B]),
    # ADMIN_UMUM dibatasi per cabang (role_capabilities all_branches=false) supaya pagar cabang benar-benar teruji.
    "admin_umum_a": ("10000000-0000-4000-8000-000000000010", "ADMIN_UMUM", True, [CAB_A]),
    "staff_a": ("10000000-0000-4000-8000-000000000005", "STAFF", True, [CAB_A]),
    "dokter": ("10000000-0000-4000-8000-000000000007", "DOCTOR", True, [CAB_A]),
    "owner_nonaktif": ("10000000-0000-4000-8000-000000000008", "OWNER", False, []),
    "admin_online": ("10000000-0000-4000-8000-000000000009", "ADMIN_ONLINE", True, [CAB_A]),
}
DIIZINKAN = ["owner", "admin", "finance", "admin_umum_a"]
DITOLAK = ["staff_a", "dokter", "owner_nonaktif"]
TANPA_PROFIL = "10000000-0000-4000-8000-0000000000ff"
HEADER = [None, '{"x-kamo-operational-branch":"%s"}' % CAB_A, '{"x-kamo-operational-branch":"%s"}' % CAB_B]
# (dari, sampai, cabang)
FILTER = [
    ("2026-01-01", "2026-12-31", None),
    ("2026-02-01", "2026-02-07", None),          # batas persis: dokumen di tepi harus ikut
    ("2026-02-08", "2026-02-14", None),
    ("2026-02-01", "2026-03-31", CAB_A),
    ("2026-02-01", "2026-03-31", CAB_B),
    ("2026-01-15", "2026-03-15", CAB_X),
    ("2026-03-10", "2026-03-10", None),          # satu hari: kedatangan rombongan di fixture
    ("2026-06-01", "2026-06-02", None),          # tanpa dokumen
    ("2026-02-01", "2026-02-28", None),          # baru vs lama di batas 1 Feb
]
WIB = timezone(timedelta(hours=7))
# 20261123084004 butuh 18 akun beban yang hanya ada di hosted; migrasi perbaikan data gagal-tertutup di basis kosong (sama dengan pelari promo-paket-gratis).
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
        "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")
DATA_FIX_KEYS = ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang")


def q(v):
    return "null" if v is None else "'" + v.replace("'", "''") + "'"


def uid(prefix, expr):
    return f"('{prefix}-0000-4000-8000-' || lpad(({expr})::text, 12, '0'))::uuid"


def data(pg):
    users = list(PENGGUNA.values())
    pg.sql("insert into auth.users(id) values " + ",".join(f"('{u[0]}')" for u in users) + " on conflict do nothing;")
    pg.sql("insert into public.profiles(id, role, is_active, full_name) values "
           + ",".join(f"('{u[0]}','{u[1]}',{str(u[2]).lower()},'Uji {n}')" for n, u in PENGGUNA.items())
           + " on conflict (id) do update set role=excluded.role, is_active=excluded.is_active;")
    pg.sql("insert into public.role_capabilities(role, all_branches, create_accounts) values ('ADMIN_UMUM', false, false), ('ADMIN', false, false) "
           "on conflict (role) do update set all_branches = false;")
    pg.sql(f"""insert into public.branches(id, code, name, type, is_active) values
      ('{CAB_A}','UJI-A','Cabang Uji A','KLINIK',true), ('{CAB_B}','UJI-B','Cabang Uji B','BOTH',true),
      ('{CAB_X}','UJI-X','Cabang Uji X','KLINIK',false);""")
    pg.sql("insert into public.user_branches(user_id, branch_id) values "
           + ",".join(f"('{u[0]}','{b}')" for u in users for b in u[3]) + ";")
    pg.sql(f"""insert into public.customers(id, name, phone) select {uid('d0000000', 'g')}, 'Pelanggan Uji ' || g, '0800000' || g from generate_series(1, 50) g;
      insert into public.pets(id, customer_id, name) select {uid('d1000000', 'g')}, {uid('d0000000', 'g')}, 'Hewan Uji ' || g from generate_series(1, 50) g;""")


def isi_dokumen(pg, jumlah, mulai=1):
    """Struk (POS/Online, batal, bertahap, retur), invoice klinik (batal, refund, kunjungan diarsipkan/tanpa cabang), faktur grosir
    (batal, void, saldo awal, selisih stok, diganti koreksi, retur posted/draft) tersebar di 3 cabang, Jan-Apr 2026, tepi rentang ikut."""
    n = jumlah
    ng = n // 10
    pg.sql(f"""set session_replication_role = replica;
      insert into public.sales(id, branch_id, customer_id, total, channel, created_at, payment_plan, payments_finalized_at, voided_at)
      select {uid('b1000000', 'g')},
             (array['{CAB_A}','{CAB_B}','{CAB_X}','{CAB_A}','{CAB_B}']::uuid[])[1 + g % 5],
             case when g % 7 = 0 then null else {uid('d0000000', '1 + g % 40')} end,
             100 + g % 50 + (g % 3) * 0.25,
             case when g % 5 = 0 then 'Tokopedia' else null end,
             case when g % 10 = 0 then timestamptz '2026-02-01 00:00:00+07' + ((g / 10) % 3) * interval '7 day'
                  when g % 10 = 5 then timestamptz '2026-02-07 23:59:59.999999+07' + ((g / 10) % 3) * interval '7 day'
                  else timestamptz '2026-01-01 00:00:00+07' + (g % 120) * interval '1 day' + (g % 24) * interval '1 hour' end,
             case when g % 17 = 0 then '{{"rencana":1}}'::jsonb when g % 23 = 0 then 'null'::jsonb else null end,
             case when g % 19 = 0 then now() else null end,
             case when g % 13 = 0 then now() else null end
      from generate_series({mulai}, {mulai} + {n} - 1) g;
      insert into public.sales_returns(id, no_retur, sale_id, total, voided_at)
      select {uid('b2000000', 'g')}, 'UJI-RT-' || g, {uid('b1000000', 'g')}, 5 + g % 4, case when g % 18 = 0 then now() else null end
      from generate_series({mulai}, {mulai} + {n} - 1) g where g % 9 = 0;
      insert into public.visits(id, branch_id, customer_id, pet_id, poli, status, source, legacy_source_key, legacy_source_hash, created_at, archived_at, archived_by, archive_reason)
      select {uid('a1000000', 'g')},
             (array['{CAB_A}','{CAB_B}','{CAB_X}','{CAB_A}',null]::uuid[])[1 + g % 5],
             {uid('d0000000', '1 + g % 40')}, {uid('d1000000', '1 + g % 40')}, 'Umum', 'Selesai', 'walk_in',
             case when g % 5 = 4 then 'LEG-' || g else null end, case when g % 5 = 4 then 'h' || g else null end,
             timestamptz '2026-01-01 00:00:00+07' + (g % 120) * interval '1 day' + (g % 20) * interval '1 hour',
             case when g % 29 = 0 then now() else null end,
             case when g % 29 = 0 then '{PENGGUNA["owner"][0]}'::uuid else null end, case when g % 29 = 0 then 'kunjungan uji batal' else null end
      from generate_series({mulai}, {mulai} + {n} - 1) g;
      insert into public.invoices(id, visit_id, invoice_no, subtotal, discount, total, paid_status, created_at, voided_at)
      select {uid('e0000000', 'g')}, {uid('a1000000', 'g')}, 'UJI-I-' || g, 100 + g % 50, g % 7, 100 + g % 50 - g % 7, 'paid',
             case when g % 10 = 0 then timestamptz '2026-02-01 00:00:00+07' + ((g / 10) % 3) * interval '7 day'
                  when g % 10 = 5 then timestamptz '2026-02-07 23:59:59.999999+07' + ((g / 10) % 3) * interval '7 day'
                  else timestamptz '2026-01-01 00:00:00+07' + (g % 120) * interval '1 day' + (g % 24) * interval '1 hour' end,
             case when g % 17 = 0 then now() else null end
      from generate_series({mulai}, {mulai} + {n} - 1) g;
      insert into public.clinic_refunds(id, no_refund, invoice_id, visit_id, branch_id, tanggal, total, method, cash_account_id, account_snapshot, expense_id, request_id, created_by)
      select {uid('14000000', 'g')}, 'UJI-R-' || g, {uid('e0000000', 'g')}, {uid('a1000000', 'g')},
             coalesce((select v.branch_id from public.visits v where v.id = {uid('a1000000', 'g')}), '{CAB_A}'::uuid),
             date '2026-02-01' + g % 60, 10 + g % 5, 'Tunai', gen_random_uuid(), '{{}}'::jsonb, gen_random_uuid(), gen_random_uuid(), '{PENGGUNA["owner"][0]}'::uuid
      from generate_series({mulai}, {mulai} + {n} - 1) g where g % 19 = 0;
      insert into public.sales_invoices(id, no_faktur, branch_id, customer_id, tanggal, jatuh_tempo, dpp, ppn, total, status, kategori, voided_on, opening_batch_id, replaces_invoice_id)
      select {uid('c2000000', 'g')}, 'UJI-F-' || g, (array['{CAB_A}','{CAB_B}','{CAB_X}']::uuid[])[1 + g % 3],
             case when g % 8 = 0 then null else {uid('d0000000', '1 + g % 40')} end,
             date '2026-01-01' + g % 110, date '2026-06-01', 1000 + g, 0, 1000 + g,
             case when g % 9 = 0 then 'batal' when g % 6 = 0 then 'lunas' else 'berjalan' end,
             case when g % 15 = 0 then 'selisih_stok' else 'umum' end,
             case when g % 11 = 0 then date '2026-03-01' else null end,
             case when g % 13 = 0 then gen_random_uuid() else null end,
             case when g % 12 = 0 and g > 12 then {uid('c2000000', 'g - 1')} else null end
      from generate_series({mulai}, {mulai} + {ng} - 1) g;
      insert into public.wholesale_returns(id, no_retur, invoice_id, tanggal, alasan, gross, total, ar_reduction, customer_credit, journal_id, created_by, status,
                                           voided_at, voided_on, void_reason, reversal_journal_id)
      select {uid('c3000000', 'g')}, 'UJI-WR-' || g, {uid('c2000000', 'g')}, date '2026-02-10', 'uji', 20, 20, 20, 0, gen_random_uuid(), '{PENGGUNA["owner"][0]}'::uuid,
             case when g % 14 = 0 then 'batal' else 'posted' end,
             case when g % 14 = 0 then now() else null end, case when g % 14 = 0 then date '2026-02-11' else null end,
             case when g % 14 = 0 then 'uji batal' else null end, case when g % 14 = 0 then gen_random_uuid() else null end
      from generate_series({mulai}, {mulai} + {ng} - 1) g where g % 7 = 0;
      set session_replication_role = origin;""")


def kasus_tepi(pg):
    """Kasus tangan: rombongan (satu pemilik beberapa hewan), pergantian hari WIB, pelanggan baru/lama di batas 1 Feb, riwayat kanal lain."""
    def kunjungan(i, cust, cab, waktu, arsip=False):
        return (f"insert into public.visits(id, branch_id, customer_id, pet_id, poli, status, source, created_at, archived_at, archived_by, archive_reason) values "
                f"({uid('a9000000', i)}, '{cab}', {uid('d0000000', cust)}, {uid('d1000000', cust)}, 'Umum', 'Selesai', 'walk_in', timestamptz '{waktu}', "
                f"{'now()' if arsip else 'null'}, {chr(39) + PENGGUNA['owner'][0] + chr(39) + '::uuid' if arsip else 'null'}, {chr(39) + 'kunjungan uji batal' + chr(39) if arsip else 'null'});")
    def struk(i, cust, cab, waktu, total=100, batal=False):
        return (f"insert into public.sales(id, branch_id, customer_id, total, created_at, voided_at) values "
                f"({uid('b9000000', i)}, '{cab}', {uid('d0000000', cust)}, {total}, timestamptz '{waktu}', {'now()' if batal else 'null'});")
    def invoice(i, cust, cab, waktu, total=200):
        return (f"insert into public.visits(id, branch_id, customer_id, pet_id, poli, status, source, created_at) values "
                f"({uid('a8000000', i)}, '{cab}', {uid('d0000000', cust)}, {uid('d1000000', cust)}, 'Umum', 'Selesai', 'walk_in', timestamptz '{waktu}');"
                f"insert into public.invoices(id, visit_id, invoice_no, subtotal, discount, total, paid_status, created_at) values "
                f"({uid('e8000000', i)}, {uid('a8000000', i)}, 'UJI-T-{i}', {total}, 0, {total}, 'paid', timestamptz '{waktu}');")
    def faktur(i, cust, cab, tgl, total=1000):
        return (f"insert into public.sales_invoices(id, no_faktur, branch_id, customer_id, tanggal, jatuh_tempo, dpp, ppn, total, status) values "
                f"({uid('c8000000', i)}, 'UJI-FT-{i}', '{cab}', {uid('d0000000', cust)}, date '{tgl}', date '2026-06-01', {total}, 0, {total}, 'berjalan');")
    sql = ["set session_replication_role = replica;"]
    # Rombongan: pemilik 1 membawa 3 hewan pada 10 Mar di cabang A (= 1 kedatangan); pemilik 2 dua kunjungan di A dan B hari itu (= 2 kedatangan);
    # 23:30 WIB 10 Mar dan 00:30 WIB 11 Mar = DUA hari WIB (tetapi sama-sama 10 Mar UTC); kunjungan diarsipkan tidak ikut.
    for i, (cust, cab, waktu, arsip) in enumerate([
        (1, CAB_A, "2026-03-10 09:00:00+07", False), (1, CAB_A, "2026-03-10 10:00:00+07", False), (1, CAB_A, "2026-03-10 11:00:00+07", False),
        (2, CAB_A, "2026-03-10 09:30:00+07", False), (2, CAB_B, "2026-03-10 09:45:00+07", False),
        (3, CAB_A, "2026-03-10 23:30:00+07", False), (3, CAB_A, "2026-03-11 00:30:00+07", False),
        (4, CAB_A, "2026-03-10 12:00:00+07", True)], start=1):
        sql.append(kunjungan(i, cust, cab, waktu, arsip))
    # Baru vs lama di batas 1 Feb 2026 (periode 1-28 Feb):
    sql += [
        struk(1, 41, CAB_A, "2026-02-01 00:00:00+07"),                                    # transaksi pertama tepat di awal periode: BARU
        struk(2, 42, CAB_A, "2026-01-31 23:59:59.999999+07"), struk(3, 42, CAB_A, "2026-02-03 10:00:00+07"),   # sehari sebelum: LAMA
        invoice(1, 43, CAB_A, "2026-01-10 10:00:00+07"), struk(4, 43, CAB_A, "2026-02-05 10:00:00+07"),        # riwayat hanya klinik: LAMA
        faktur(1, 44, CAB_A, "2026-01-12"), struk(5, 44, CAB_A, "2026-02-06 10:00:00+07"),                     # riwayat hanya grosir: LAMA
        struk(6, 45, CAB_A, "2026-02-06 11:00:00+07"),                                    # hanya sekali: BARU
        struk(7, 46, CAB_A, "2026-01-15 10:00:00+07", batal=True), struk(8, 46, CAB_A, "2026-02-06 12:00:00+07"),  # riwayat batal tidak dihitung: BARU
        struk(9, 47, CAB_B, "2026-01-20 10:00:00+07"), struk(10, 47, CAB_A, "2026-02-08 10:00:00+07"),            # lama dari cabang lain: LAMA di cabang A
    ]
    sql.append("set session_replication_role = origin;")
    pg.sql("\n".join(sql))


def sesi(u, header):
    s = "begin; set local role authenticated;\n"
    if u is not None:
        s += f"select set_config('request.jwt.claim.sub', '{u}', true);\n"
    if header is not None:
        s += f"select set_config('request.headers', {q(header)}, true);\n"
    return s


# ---------------------------------------------------------------------------------------------------- referensi (cerminan TypeScript)
MENTAH = """select jsonb_build_object(
 'sales', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'branch_id',branch_id,'customer_id',customer_id,'total',total,'channel',channel,
     'created_at',created_at,'payment_plan',payment_plan,'payments_finalized_at',payments_finalized_at,'voided_at',voided_at)),'[]'::jsonb) from public.sales),
 'returns', (select coalesce(jsonb_agg(jsonb_build_object('sale_id',sale_id,'total',total)),'[]'::jsonb) from public.sales_returns where voided_at is null),
 'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'total',i.total,'created_at',i.created_at,'customer_id',v.customer_id,'branch_id',v.branch_id)),'[]'::jsonb)
     from public.invoices i join public.visits v on v.id = i.visit_id where i.voided_at is null),
 'refunds', (select coalesce(jsonb_agg(jsonb_build_object('invoice_id',invoice_id,'total',total)),'[]'::jsonb) from public.clinic_refunds),
 'grosir', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'branch_id',branch_id,'customer_id',customer_id,'tanggal',tanggal,'total',total,'status',status,
     'kategori',kategori,'voided_on',voided_on,'opening_batch_id',opening_batch_id,'replaces_invoice_id',replaces_invoice_id)),'[]'::jsonb) from public.sales_invoices),
 'grosir_retur', (select coalesce(jsonb_agg(jsonb_build_object('invoice_id',invoice_id,'total',total)),'[]'::jsonb) from public.wholesale_returns where status = 'posted'),
 'visits', (select coalesce(jsonb_agg(jsonb_build_object('customer_id',customer_id,'branch_id',branch_id,'created_at',created_at)),'[]'::jsonb) from public.visits where archived_at is null),
 'nama', (select coalesce(jsonb_object_agg(id, name),'{}'::jsonb) from public.customers));"""

_cache_mentah = {}


def jl(teks):
    return json.loads(teks, parse_float=Decimal, parse_int=Decimal)


def baca_mentah(pg, u, header):
    k = (u, header)
    if k not in _cache_mentah:
        out = pg.sql(sesi(u, header) + MENTAH + "\ncommit;")
        _cache_mentah[k] = jl(out.splitlines()[-1])
    return _cache_mentah[k]


def waktu(s):
    return datetime.fromisoformat(s)


def tgl_wib(s):
    return (waktu(s).astimezone(WIB)).date().isoformat()


def selesai(s):
    """isCompletedSale: tidak batal dan (tanpa rencana pembayaran atau sudah final). JSON null (jsonb 'null') = tanpa rencana."""
    return s["voided_at"] is None and (s["payment_plan"] is None or s["payments_finalized_at"] is not None)


def grosir_hidup(rows):
    """fakturGrosirOmzet: hanya dari baris yang ikut dibaca (rentang)."""
    diganti = {r["replaces_invoice_id"] for r in rows if r["replaces_invoice_id"]}
    return [r for r in rows if (r["status"] or "").strip().lower() != "batal" and not r["voided_on"] and not r["opening_batch_id"]
            and (r["kategori"] or "umum") != "selisih_stok" and r["id"] not in diganti]


def referensi(m, dari, sampai, cabang):
    retur = {}
    for r in m["returns"]:
        retur[r["sale_id"]] = retur.get(r["sale_id"], 0) + r["total"]
    refund = {}
    for r in m["refunds"]:
        refund[r["invoice_id"]] = refund.get(r["invoice_id"], 0) + r["total"]
    retur_g = {}
    for r in m["grosir_retur"]:
        retur_g[r["invoice_id"]] = retur_g.get(r["invoice_id"], 0) + r["total"]

    def diperiode(t):
        return dari <= t <= sampai

    trx = []   # (tanggal, cabang, customer, omzet, kanal)
    for s in m["sales"]:
        if selesai(s) and diperiode(tgl_wib(s["created_at"])) and (cabang is None or s["branch_id"] == cabang):
            trx.append((s["branch_id"], s["customer_id"], s["total"] - retur.get(s["id"], 0), "Online" if s["channel"] else "POS"))
    for i in m["invoices"]:
        if diperiode(tgl_wib(i["created_at"])) and (cabang is None or i["branch_id"] == cabang):
            trx.append((i["branch_id"], i["customer_id"], i["total"] - refund.get(i["id"], 0), "Klinik"))
    grosir_rentang = [g for g in m["grosir"] if diperiode(g["tanggal"])]
    for g in grosir_hidup(grosir_rentang):
        if cabang is None or g["branch_id"] == cabang:
            trx.append((g["branch_id"], g["customer_id"], g["total"] - retur_g.get(g["id"], 0), "Grosir"))
    kanal = {k: {"trx": 0, "omzet": Decimal(0)} for k in ("POS", "Online", "Klinik", "Grosir")}
    for _, _, om, k in trx:
        kanal[k]["trx"] += 1
        kanal[k]["omzet"] += om
    ber = [t for t in trx if t[1]]
    tanpa = [t for t in trx if not t[1]]
    per = {}
    for _, c, om, _ in ber:
        a = per.setdefault(c, [0, Decimal(0)])
        a[0] += 1
        a[1] += om

    # Riwayat seluruh waktu sampai akhir periode (tarikRiwayat): tanggal transaksi pertama per pemilik.
    pertama = {}
    def catat(c, t):
        if c and (c not in pertama or t < pertama[c]):
            pertama[c] = t
    for s in m["sales"]:
        if selesai(s) and tgl_wib(s["created_at"]) <= sampai:
            catat(s["customer_id"], tgl_wib(s["created_at"]))
    for i in m["invoices"]:
        if tgl_wib(i["created_at"]) <= sampai:
            catat(i["customer_id"], tgl_wib(i["created_at"]))
    for g in grosir_hidup([g for g in m["grosir"] if g["tanggal"] <= sampai]):
        catat(g["customer_id"], g["tanggal"])
    baru = sum(1 for c in per if pertama.get(c, dari) >= dari)

    # Kedatangan: pemilik + cabang + hari WIB (kunjungan tidak diarsipkan di periode).
    kv = [v for v in m["visits"] if diperiode(tgl_wib(v["created_at"])) and (cabang is None or v["branch_id"] == cabang)]
    kedatangan = len({(v["customer_id"], v["branch_id"], tgl_wib(v["created_at"])) for v in kv if v["customer_id"]}) + sum(1 for v in kv if not v["customer_id"])
    top = sorted(per.items(), key=lambda kv_: (-kv_[1][1], kv_[0]))[:5]
    return {
        "kanal": kanal,
        "trx": len(trx), "omzet": sum((t[2] for t in trx), Decimal(0)),
        "trx_berpemilik": len(ber), "omzet_berpemilik": sum((t[2] for t in ber), Decimal(0)),
        "trx_tanpa_pemilik": len(tanpa), "omzet_tanpa_pemilik": sum((t[2] for t in tanpa), Decimal(0)),
        "pelanggan_unik": len(per), "pelanggan_baru": baru, "pelanggan_lama": len(per) - baru,
        "kunjungan_klinik": kedatangan, "kunjungan_hewan": len(kv),
        "top": [{"customer_id": c, "nama": m["nama"].get(c), "trx": a[0], "omzet": a[1]} for c, a in top],
    }


def lewat_rpc(pg, u, header, f):
    dari, sampai, cabang = f
    out = pg.sql(sesi(u, header) + f"select public.dashboard_ringkasan_transaksi({q(dari)}::date, {q(sampai)}::date, {q(cabang)}::uuid);\ncommit;")
    return jl(out.splitlines()[-1])


def inti(h):
    """Bagian yang dibandingkan (tanpa kunci identitas periode)."""
    return {k: v for k, v in h.items() if k not in ("dari", "sampai", "cabang")}


def matriks(pg, uids, berhenti_pertama=False):
    total, kosong, beda_isi, beda = 0, 0, set(), []
    for u, header, f in itertools.product(uids, HEADER, FILTER):
        ref = referensi(baca_mentah(pg, u, header), *f)
        rpc = lewat_rpc(pg, u, header, f)
        total += 1
        kosong += rpc["trx"] == 0
        beda_isi.add(json.dumps(rpc, sort_keys=True, default=str)[:4000])
        if ref != inti(rpc):
            beda.append((u, header, f, {k: (ref[k], inti(rpc)[k]) for k in ref if ref[k] != inti(rpc)[k]}))
            if berhenti_pertama:
                break
    return total, kosong, beda_isi, beda


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/usr/lib/postgresql/16/bin"))
    parser.add_argument("--json", default=None)
    parser.add_argument("--emas", default=None, help="tulis berkas emas (baris mentah + hasil fungsi) untuk uji silang TypeScript")
    parser.add_argument("--mutan-saja", action="store_true")
    args = parser.parse_args()
    laporan = {}
    with NativePostgres(args.pg_bin) as pg:
        pg.sql(hris.PLATFORM)
        pg.sql(hris.PERAN)
        semua = sorted(MIGRATIONS.glob("*.sql"))
        assert MIGRASI in semua
        for berkas in semua:
            if berkas.name in hris.SEBELUM:
                pg.sql(hris.SEBELUM[berkas.name])
            if "kategori_pengeluaran_rinci" in berkas.name:
                pg.sql(SEED)
            try:
                pg.sql("begin;\n" + berkas.read_text() + "\ncommit;")
            except RuntimeError as error:
                if any(k in berkas.name for k in DATA_FIX_KEYS):
                    continue   # migrasi perbaikan data hosted: gagal-tertutup di basis kosong (sama dengan pelari lain)
                raise AssertionError(f"Migrasi {berkas.name} gagal di klaster bersih:\n{str(error)[:2000]}") from None
        pg.sql("begin;\n" + MIGRASI.read_text() + "\ncommit;")
        print(f"PASS A: {len(semua)} migrasi repo berjalan dari nol; migrasi ini idempoten (dua kali)", flush=True)

        data(pg)
        isi_dokumen(pg, 700)
        sebelum_hari = lewat_rpc(pg, PENGGUNA["owner"][0], None, ("2026-03-10", "2026-03-10", None))
        sebelum_feb = lewat_rpc(pg, PENGGUNA["owner"][0], None, ("2026-02-01", "2026-02-28", CAB_A))
        kasus_tepi(pg)
        fx = {t: int(pg.last(f"select count(*) from public.{t};")) for t in ("sales", "sales_returns", "invoices", "clinic_refunds", "sales_invoices", "wholesale_returns", "visits")}
        uids = [PENGGUNA[n][0] for n in DIIZINKAN]

        # B. kesetaraan dengan definisi laporan
        total, kosong, beda_isi, beda = matriks(pg, uids)
        assert not beda, f"BEDA dengan definisi laporan pada {len(beda)} kombinasi, mis. {beda[:2]}"
        assert 0 < kosong < total and len(beda_isi) > 20, "matriks tidak menguji cukup variasi"
        owner = lewat_rpc(pg, PENGGUNA["owner"][0], None, ("2026-01-01", "2026-12-31", None))
        assert all(owner["kanal"][k]["trx"] > 0 for k in owner["kanal"]), owner["kanal"]
        feb_semua = lewat_rpc(pg, PENGGUNA["owner"][0], None, ("2026-02-01", "2026-02-28", None))
        assert owner["trx_tanpa_pemilik"] > 0 and feb_semua["pelanggan_baru"] > 0 and feb_semua["pelanggan_lama"] > 0, (owner, feb_semua)
        assert owner["kunjungan_klinik"] < owner["kunjungan_hewan"], "fixture tanpa rombongan"
        # kasus tangan: selisih sebelum/sesudah kasus_tepi (angka dihitung dengan tangan, bukan dari Python di atas)
        sesudah_hari = lewat_rpc(pg, PENGGUNA["owner"][0], None, ("2026-03-10", "2026-03-10", None))
        sesudah_feb = lewat_rpc(pg, PENGGUNA["owner"][0], None, ("2026-02-01", "2026-02-28", CAB_A))
        # rombongan 10 Mar: pemilik 1 (3 hewan, 1 cabang) = 1; pemilik 2 (cabang A dan B) = 2; pemilik 3 (23:30 WIB 10 Mar) = 1; pemilik 4 diarsipkan = 0
        assert sesudah_hari["kunjungan_klinik"] - sebelum_hari["kunjungan_klinik"] == 4, (sebelum_hari, sesudah_hari)
        assert sesudah_hari["kunjungan_hewan"] - sebelum_hari["kunjungan_hewan"] == 6, (sebelum_hari, sesudah_hari)
        # Feb cabang A, pelanggan 41..47: baru = 41, 45, 46; lama = 42, 43, 44, 47 (riwayat klinik, grosir, cabang lain; struk batal bukan riwayat)
        assert sesudah_feb["pelanggan_baru"] - sebelum_feb["pelanggan_baru"] == 3, (sebelum_feb, sesudah_feb)
        assert sesudah_feb["pelanggan_lama"] - sebelum_feb["pelanggan_lama"] == 4, (sebelum_feb, sesudah_feb)
        assert sesudah_feb["pelanggan_unik"] - sebelum_feb["pelanggan_unik"] == 7
        print(f"PASS B: {total} kombinasi (pengguna x header cabang x filter) identik dengan definisi laporan; {len(beda_isi)} hasil berbeda, {kosong} kosong; fixture {fx}", flush=True)
        laporan["B"] = {"kombinasi": total, "hasil_berbeda": len(beda_isi), "kosong": kosong, **fx}

        if args.emas:
            import gzip
            emas = {"fungsi": {}, "mentah": {}}
            for n, hi in (("owner", 0), ("admin_umum_a", 1)):
                header = HEADER[hi]
                emas["mentah"][f"{n}|{hi}"] = baca_mentah(pg, PENGGUNA[n][0], header)
                for fi, f in enumerate(FILTER):
                    emas["fungsi"][f"{n}|{hi}|{fi}"] = {"filter": list(f), "hasil": lewat_rpc(pg, PENGGUNA[n][0], header, f)}
            isi = json.dumps(emas, default=str, separators=(",", ":")).encode()
            (gzip.open(args.emas, "wb") if args.emas.endswith(".gz") else open(args.emas, "wb")).write(isi)
            print(f"EMAS: {len(emas['fungsi'])} hasil fungsi + {len(emas['mentah'])} bacaan mentah -> {args.emas}", flush=True)

        # C. pagar
        for nama in DITOLAK:
            try:
                pg.sql(sesi(PENGGUNA[nama][0], None) + "select public.dashboard_ringkasan_transaksi('2026-01-01','2026-12-31');\ncommit;")
                raise AssertionError(f"{nama} seharusnya ditolak")
            except RuntimeError as error:
                assert "DASHBOARD_RINGKASAN_PERAN" in str(error), (nama, str(error)[:300])
        try:
            pg.sql(sesi(TANPA_PROFIL, None) + "select public.dashboard_ringkasan_transaksi('2026-01-01','2026-12-31');\ncommit;")
            raise AssertionError("tanpa profil seharusnya ditolak")
        except RuntimeError as error:
            assert "DASHBOARD_RINGKASAN_PERAN" in str(error), str(error)[:300]
        try:
            pg.sql("begin; set local role anon; select public.dashboard_ringkasan_transaksi('2026-01-01','2026-01-02'); commit;")
            raise AssertionError("anon seharusnya ditolak")
        except RuntimeError as error:
            assert "permission denied" in str(error), str(error)[:300]
        attr = pg.last(f"select prosecdef::text||'|'||provolatile::text||'|'||array_to_string(proconfig,',') from pg_proc where oid='{FUNGSI}'::regprocedure;")
        assert attr == 'true|s|search_path=""', attr
        acl = pg.last(f"select coalesce(proacl::text,'') from pg_proc where oid='{FUNGSI}'::regprocedure;")
        assert "authenticated=X" in acl and "anon" not in acl and not acl.startswith("=") and ",=X" not in acl, acl
        try:
            pg.sql(sesi(PENGGUNA["admin_online"][0], None) + "select public.dashboard_ringkasan_transaksi('2026-01-01','2026-12-31');\ncommit;")
            raise AssertionError("Admin Online seharusnya ditolak")
        except RuntimeError as error:
            assert "ADMIN_ONLINE_FUNCTION_DENIED" in str(error), str(error)[:300]
        for salah in ("(null,'2026-12-31')", "('2026-12-31','2026-01-01')", "('2024-01-01','2026-12-31')"):
            try:
                pg.sql(sesi(PENGGUNA["owner"][0], None) + f"select public.dashboard_ringkasan_transaksi{salah.replace('(', '(', 1)};\ncommit;")
                raise AssertionError(f"periode salah {salah} seharusnya ditolak")
            except RuntimeError as error:
                assert "DASHBOARD_RINGKASAN_PERIODE" in str(error), (salah, str(error)[:300])
        pg.sql(sesi(PENGGUNA["owner"][0], None) + "set transaction read only;\nselect public.dashboard_ringkasan_transaksi('2026-01-01','2026-12-31');\ncommit;")
        print("PASS C: anon, Admin Online, STAFF, DOCTOR, profil nonaktif/tanpa profil ditolak; periode salah ditolak; SECURITY DEFINER, STABLE, search_path kosong; "
              "EXECUTE hanya authenticated; jalan di transaksi read-only", flush=True)

        # D. mutan
        asli = MIGRASI.read_text()
        mutan = {
            "retur struk tidak dikurangkan": [("coalesce(s.total, 0) - coalesce(r.jumlah, 0)", "coalesce(s.total, 0)")],
            "retur struk batal ikut": [("from public.sales_returns x where x.sale_id = s.id and x.voided_at is null", "from public.sales_returns x where x.sale_id = s.id")],
            "refund klinik tidak dikurangkan": [("coalesce(i.total, 0) - coalesce(rf.jumlah, 0)", "coalesce(i.total, 0)")],
            "retur grosir draft ikut": [(" and x.status = 'posted'", "")],
            "rencana pembayaran belum final ikut": [("      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)\n    union all", "    union all")],
            "struk batal ikut": [("      and s.voided_at is null\n      and (s.payment_plan", "      and (s.payment_plan")],
            "invoice batal ikut": [("    where i.voided_at is null\n      and i.created_at >= v_mulai", "    where i.created_at >= v_mulai")],
            "batas awal eksklusif": [("s.created_at >= v_mulai and s.created_at <= v_akhir\n      and s.branch_id", "s.created_at > v_mulai and s.created_at <= v_akhir\n      and s.branch_id")],
            "batas akhir eksklusif": [("i.created_at >= v_mulai and i.created_at <= v_akhir", "i.created_at >= v_mulai and i.created_at < v_akhir")],
            "tanpa pagar cabang struk": [("      and s.branch_id = any (v_boleh)\n      and (p_cabang is null or s.branch_id = p_cabang)", "      and (p_cabang is null or s.branch_id = p_cabang)")],
            "invoice kunjungan tanpa cabang dianggap boleh": [("(v.branch_id is null and v_null_ok))\n    union all", "(v.branch_id is null))\n    union all")],
            "kunjungan tanpa cabang dianggap boleh": [("(v.branch_id is null and v_null_ok))\n  )\n  select", "(v.branch_id is null))\n  )\n  select")],
            "filter cabang grosir diabaikan": [("      and (p_cabang is null or f.branch_id = p_cabang)\n", "")],
            "grosir batal ikut": [("\n      and lower(btrim(coalesce(f.status, ''))) <> 'batal'", "\n      and true")],
            "grosir void ikut": [("\n      and f.voided_on is null", "\n      and true")],
            "grosir diganti koreksi ikut": [("where g.replaces_invoice_id = f.id and g.tanggal >= p_dari", "where false and g.replaces_invoice_id = f.id and g.tanggal >= p_dari")],
            "grosir saldo awal ikut": [("\n      and f.opening_batch_id is null", "\n      and true")],
            "grosir selisih stok ikut": [("\n      and coalesce(f.kategori, 'umum') <> 'selisih_stok'", "\n      and true")],
            "dokumen tanpa pemilik dihitung pelanggan": [("    from dok d\n    where d.customer_id is not null\n    group by d.customer_id", "    from dok d\n    group by d.customer_id")],
            "lama hanya dari struk (klinik diabaikan)": [("            or exists (select 1 from public.visits v join public.invoices i on i.visit_id = v.id", "            or false and exists (select 1 from public.visits v join public.invoices i on i.visit_id = v.id")],
            "lama hanya dari struk (grosir diabaikan)": [("            or exists (select 1 from public.sales_invoices f\n                       where f.customer_id = p.customer_id", "            or false and exists (select 1 from public.sales_invoices f\n                       where f.customer_id = p.customer_id")],
            "riwayat struk batal dihitung lama": [("                      and s.voided_at is null\n                      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null))\n            or exists", "                      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null))\n            or exists")],
            "batas awal riwayat inklusif": [("s.customer_id = p.customer_id and s.created_at < v_mulai", "s.customer_id = p.customer_id and s.created_at <= v_mulai")],
            "kunjungan hitung per hewan": [("count(distinct (k.customer_id, k.cabang, k.hari)) filter (where k.customer_id is not null)", "count(*) filter (where k.customer_id is not null)")],
            "kunjungan lintas cabang digabung": [("count(distinct (k.customer_id, k.cabang, k.hari))", "count(distinct (k.customer_id, k.hari))")],
            "kunjungan hari menurut UTC": [("(v.created_at at time zone 'Asia/Jakarta')::date as hari", "(v.created_at at time zone 'UTC')::date as hari")],
            "kunjungan diarsipkan ikut": [("    where v.archived_at is null\n      and v.created_at", "    where v.created_at")],
            "top lima terkecil": [("order by t.omzet desc, t.customer_id), '[]'::jsonb)", "order by t.omzet asc, t.customer_id), '[]'::jsonb)")],
            "top tanpa nama": [("'nama', c.name", "'nama', null")],
        }
        hidup = []
        for nama, ganti in mutan.items():
            kode = asli
            for a, b in ganti:
                assert asli.count(a) == 1, f"jangkar mutan '{nama}' tidak tepat satu kali: {asli.count(a)}"
                kode = kode.replace(a, b)
            pg.sql("begin;\n" + kode + "\ncommit;")
            _, _, _, beda_m = matriks(pg, uids, berhenti_pertama=True)
            if not beda_m:
                hidup.append(nama)
        for nama, a, b, siapa, teks in (
                ("tanpa pagar Admin Online", "  perform admin_online_private.deny_admin_online();\n", "  null;\n", "admin_online", "ADMIN_ONLINE_FUNCTION_DENIED"),
                ("tanpa pagar peran", "  if v_peran is null or v_peran not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then", "  if false then", "staff_a", "DASHBOARD_RINGKASAN_PERAN")):
            assert asli.count(a) == 1
            pg.sql("begin;\n" + asli.replace(a, b) + "\ncommit;")
            try:
                pg.sql(sesi(PENGGUNA[siapa][0], None) + "select public.dashboard_ringkasan_transaksi('2026-01-01','2026-12-31');\ncommit;")
            except RuntimeError as error:
                if teks in str(error):
                    hidup.append(nama + " (penolakan yang diharapkan masih muncul)")   # pagar dilepas tetapi tidak ketahuan
        pg.sql("begin;\n" + asli + "\ncommit;")  # pulihkan
        assert not hidup, f"mutan lolos: {hidup}"
        _, _, _, beda_pulih = matriks(pg, uids[:2])
        assert not beda_pulih
        print(f"PASS D: {len(mutan) + 2} mutan semuanya ketahuan (matriks B / pagar C); fungsi asli dipulihkan dan hijau lagi", flush=True)
        laporan["D"] = {"mutan": len(mutan) + 2, "hidup": 0}

        # E. kecepatan
        isi_dokumen(pg, 20000, mulai=10000)
        owner_u = PENGGUNA["owner"][0]
        besar = ("2026-01-01", "2026-12-31")

        def ukur(sql, kali=2):
            hasil = []
            for _ in range(kali):
                mulai = time.perf_counter()
                pg.sql(sesi(owner_u, None) + sql + "\ncommit;")
                hasil.append(time.perf_counter() - mulai)
            return min(hasil)
        t_rpc = ukur(f"select public.dashboard_ringkasan_transaksi('{besar[0]}', '{besar[1]}', null);")
        t_baca = ukur("select count(*) from (select s.id, s.branch_id, s.customer_id, s.total, s.channel, s.created_at, s.payment_plan, s.payments_finalized_at, s.voided_at from public.sales s) x;"
                      " select count(*) from (select i.id, i.total, i.created_at, v.customer_id, v.branch_id from public.invoices i join public.visits v on v.id = i.visit_id) y;")
        n_dok = int(pg.last("select (select count(*) from public.sales) + (select count(*) from public.invoices);"))
        t_bulan = ukur("select public.dashboard_ringkasan_transaksi('2026-02-01', '2026-02-28', null);")
        assert t_rpc < 8, f"terlalu lambat: {t_rpc:.2f}s"
        print(f"PASS E: {n_dok} dokumen (struk + invoice): fungsi setahun {t_rpc:.2f}s, satu bulan {t_bulan:.2f}s dalam 1 query; membaca baris mentah yang sama saja {t_baca:.2f}s", flush=True)
        laporan["E"] = {"dokumen": n_dok, "rpc_tahun_s": round(t_rpc, 3), "rpc_bulan_s": round(t_bulan, 3), "baca_mentah_s": round(t_baca, 3)}
    if args.json:
        Path(args.json).write_text(json.dumps(laporan, indent=1))
    print("SEMUA PASS", flush=True)


if __name__ == "__main__":
    main()
