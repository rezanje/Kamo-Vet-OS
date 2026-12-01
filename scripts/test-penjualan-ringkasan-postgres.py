#!/usr/bin/env python3
"""Uji migrasi 20261222100000: public.penjualan_ringkasan (halaman /penjualan "Rekap Penjualan" cepat) di PostgreSQL sungguhan, data fiktif.

Babak:
  A. SKEMA PENUH — seluruh migrasi repo diputar dari nol, termasuk migrasi ini (dua kali: idempoten).
  B. KESETARAAN DENGAN HALAMAN LAMA — untuk tiap pengguna x header cabang operasional x filter periode x hari-ini, hasil fungsi ==
     agregasi halaman LAMA (cerminan satu-satu TypeScript lama: semuaBaris + isCompletedSale + dalamPeriode + branchMap + prodMap) atas
     baris yang dibaca LEWAT RLS tabel langsung (sales/sale_items/invoices+visits+branches/invoice_items), yaitu persis yang diunduh halaman lama.
     Satu-satunya perbedaan yang disengaja: seri omzet sama diurut nama (dulu urutan id acak), daftar batal dibatasi 50 terbaru.
     TypeScript lama yang SESUNGGUHNYA diuji di src/lib/__tests__/penjualan-ringkasan-emas.test.ts lewat berkas emas (--emas).
  C. PAGAR — anon, Admin Online ditolak; profil nonaktif / tanpa profil = kosong (seperti RLS); STABLE, SECURITY DEFINER, search_path kosong;
     EXECUTE hanya authenticated; jalan di transaksi read-only.
  D. MUTAN — fungsi diganti varian yang salah; matriks B harus gagal untuk tiap varian; fungsi asli dipulihkan sesudahnya.
  E. KECEPATAN — puluhan ribu struk: satu panggilan, dibandingkan dengan membaca baris-baris yang sama.

Tidak pernah terhubung ke Production: klaster lokal sekali pakai, socket unix, dibuang di akhir.

    python3 scripts/test-penjualan-ringkasan-postgres.py [--pg-bin DIR] [--json out.json] [--emas golden.json.gz] [--tanpa-mutan]
"""
import argparse
import importlib.util
import itertools
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

_spec = importlib.util.spec_from_file_location("hris", ROOT / "scripts/test-hris-cabang-postgres.py")
hris = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hris)

MIGRATIONS = ROOT / "supabase/migrations"
MIGRASI = MIGRATIONS / "20261222100000_penjualan_ringkasan_cepat.sql"
FUNGSI = "public.penjualan_ringkasan(date,date,date)"

CAB_A = "a0000000-0000-4000-8000-00000000000a"
CAB_B = "b0000000-0000-4000-8000-00000000000b"
CAB_X = "c0000000-0000-4000-8000-00000000000c"   # cabang nonaktif
PENGGUNA = {
    "owner": ("10000000-0000-4000-8000-000000000001", "OWNER", True, []),
    "admin": ("10000000-0000-4000-8000-000000000003", "ADMIN", True, [CAB_A]),
    "finance": ("10000000-0000-4000-8000-000000000004", "FINANCE", True, [CAB_B]),
    "admin_umum_a": ("10000000-0000-4000-8000-000000000010", "ADMIN_UMUM", True, [CAB_A]),
    "staff_a": ("10000000-0000-4000-8000-000000000005", "STAFF", True, [CAB_A]),
    "dokter": ("10000000-0000-4000-8000-000000000007", "DOCTOR", True, [CAB_A]),
    "owner_nonaktif": ("10000000-0000-4000-8000-000000000008", "OWNER", False, []),
    "admin_online": ("10000000-0000-4000-8000-000000000009", "ADMIN_ONLINE", True, [CAB_A]),
}
DIBACA = ["owner", "admin", "finance", "admin_umum_a", "staff_a", "dokter", "owner_nonaktif"]
TANPA_PROFIL = "10000000-0000-4000-8000-0000000000ff"
HEADER = [None, '{"x-kamo-operational-branch":"%s"}' % CAB_A, '{"x-kamo-operational-branch":"%s"}' % CAB_B]
HARI = "2026-03-10"
# (dari, sampai, hari_ini)
KASUS = [
    (None, None, HARI),
    ("2026-02-01", "2026-02-07", HARI),            # batas persis: struk 00:00 WIB dan 23:59:59.999999 WIB ikut
    ("2026-02-08", "2026-02-14", HARI),
    ("2026-02-01", None, HARI),
    (None, "2026-02-14", HARI),
    ("2026-03-10", "2026-03-10", HARI),            # satu hari = hari ini
    ("2026-06-01", "2026-06-02", HARI),            # tanpa dokumen
    ("2026-03-01", "2026-02-01", HARI),            # dari > sampai: kosong
    ("2026-01-01", "2026-12-31", HARI),
    ("2026-02-01", "2026-02-28", HARI),
    ("2026-02-01", "2026-02-28", "2026-02-08"),    # hari ini = tepat sesudah batas WIB 07 Feb
    ("2026-03-01", "2026-03-10", "2026-03-20"),    # hari ini jauh sesudah akhir periode: struk/invoice tepat 00:00 WIB 11 Mar TIDAK ikut periode
    ("2026-03-05", "2026-03-12", "2026-03-20"),    # tepat 00:00 WIB 05 Mar ikut (batas awal inklusif)
    ("2026-01-01", "2026-04-30", "2026-02-01"),    # awal bulan
    (None, None, "2026-01-31"),                    # hari terakhir bulan
]
WIB = timezone(timedelta(hours=7))
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
        "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")
DATA_FIX_KEYS = ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang")


def q(v):
    return "null" if v is None else "'" + str(v).replace("'", "''") + "'"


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


TGL = """case when g % 10 = 0 then timestamptz '2026-02-01 00:00:00+07' + ((g / 10) % 3) * interval '7 day'
                  when g % 10 = 5 then timestamptz '2026-02-07 23:59:59.999999+07' + ((g / 10) % 3) * interval '7 day'
                  else timestamptz '2026-01-01 00:00:00+07' + (g % 120) * interval '1 day' + (g % 24) * interval '1 hour' end"""
NAMA = "'Barang ' || lpad(((g * 7 + k * 3) % 30)::text, 2, '0')"


def isi_dokumen(pg, jumlah, mulai=1):
    """Struk (POS channel null / online (constraint: Shopee, Tokopedia, TikTok Shop, WA), batal, rencana bayar belum final / final / json null), invoice klinik (batal, kunjungan tanpa cabang),
    item struk dan item invoice (nama barang bersama di kedua sisi), tersebar di 3 cabang Jan-Apr 2026; batal > 50 supaya batas 50 terbaru teruji."""
    n = jumlah
    pg.sql(f"""set session_replication_role = replica;
      insert into public.sales(id, no_struk, void_reason, branch_id, customer_id, total, channel, created_at, payment_plan, payments_finalized_at, voided_at)
      select {uid('b1000000', 'g')}, 'UJI-S-' || g, case when g % 6 = 0 then 'alasan ' || g else null end,
             (array['{CAB_A}','{CAB_B}','{CAB_X}','{CAB_A}','{CAB_B}']::uuid[])[1 + g % 5],
             {uid('d0000000', '1 + g % 40')},
             100 + g % 50 + (g % 3) * 0.25,
             case when g % 5 = 0 then (array['Tokopedia','Shopee','TikTok Shop','WA'])[1 + g % 4] else null end,
             {TGL},
             case when g % 17 = 0 then '{{"rencana":1}}'::jsonb when g % 23 = 0 then 'null'::jsonb else null end,
             case when g % 19 = 0 then now() else null end,
             case when g % 7 = 0 then timestamptz '2026-03-01' + g * interval '1 hour' else null end
      from generate_series({mulai}, {mulai} + {n} - 1) g;
      insert into public.sale_items(id, sale_id, nama, qty, harga)
      select gen_random_uuid(), {uid('b1000000', 'g')}, {NAMA},
             (array[1, 2, 0.5, 3, 2.25])[1 + (g + k) % 5], (array[10000, 5000, 7500, 2500, 12000])[1 + (g * k) % 5]
      from generate_series({mulai}, {mulai} + {n} - 1) g, generate_series(1, 3) k where k <= 1 + g % 3;
      insert into public.visits(id, branch_id, customer_id, pet_id, poli, status, source, legacy_source_key, legacy_source_hash, created_at)
      select {uid('a1000000', 'g')},
             (array['{CAB_A}','{CAB_B}','{CAB_X}','{CAB_A}',null]::uuid[])[1 + g % 5],
             {uid('d0000000', '1 + g % 40')}, {uid('d1000000', '1 + g % 40')}, 'Umum', 'Selesai', 'walk_in',
             case when g % 5 = 4 then 'LEG-' || g else null end, case when g % 5 = 4 then 'h' || g else null end,
             {TGL}
      from generate_series({mulai}, {mulai} + {n} - 1) g;
      insert into public.invoices(id, visit_id, invoice_no, subtotal, discount, total, paid_status, created_at, voided_at)
      select {uid('e0000000', 'g')}, {uid('a1000000', 'g')}, 'UJI-I-' || g, 100 + g % 50, g % 7, 100 + g % 50 - g % 7, 'paid', {TGL},
             case when g % 17 = 0 then now() else null end
      from generate_series({mulai}, {mulai} + {n} - 1) g;
      insert into public.invoice_items(id, invoice_id, deskripsi, qty, harga)
      select gen_random_uuid(), {uid('e0000000', 'g')}, case when k = 2 then 'Jasa ' || (g % 4) else {NAMA} end,
             (array[1, 2, 1, 3, 4])[1 + (g + k) % 5], (array[10000, 50000, 7500, 25000, 12000])[1 + (g * k) % 5]
      from generate_series({mulai}, {mulai} + {n} - 1) g, generate_series(1, 2) k where k <= 1 + g % 2;
      set session_replication_role = origin;""")


def kasus_tangan(pg):
    """Kasus tangan (cabang A, Mar 2026): dua barang dengan omzet SAMA (seri), nama beda huruf/spasi (tidak digabung), item struk+invoice senama (digabung)."""
    def struk(i, total, waktu, items, no=None):
        pg.sql(f"insert into public.sales(id, no_struk, branch_id, customer_id, total, created_at) values ({uid('b9000000', i)}, 'UJI-T-{i}', '{CAB_A}', {uid('d0000000', 1)}, {total}, timestamptz '{waktu}');"
               + "".join(f"insert into public.sale_items(id, sale_id, nama, qty, harga) values (gen_random_uuid(), {uid('b9000000', i)}, {q(n)}, {qty}, {h});" for n, qty, h in items))
    def invoice(i, total, waktu, items):
        pg.sql(f"insert into public.visits(id, branch_id, customer_id, pet_id, poli, status, source, created_at) values ({uid('a9000000', i)}, '{CAB_A}', {uid('d0000000', 1)}, {uid('d1000000', 1)}, 'Umum', 'Selesai', 'walk_in', timestamptz '{waktu}');"
               f"insert into public.invoices(id, visit_id, invoice_no, subtotal, discount, total, paid_status, created_at) values ({uid('e9000000', i)}, {uid('a9000000', i)}, 'UJI-TI-{i}', {total}, 0, {total}, 'paid', timestamptz '{waktu}');"
               + "".join(f"insert into public.invoice_items(id, invoice_id, deskripsi, qty, harga) values (gen_random_uuid(), {uid('e9000000', i)}, {q(n)}, {qty}, {h});" for n, qty, h in items))
    pg.sql("set session_replication_role = replica;")
    struk(1, 9_000_000, "2026-03-10 10:00:00+07", [("Seri Alfa", 3, 1_000_000), ("Seri Bravo", 1, 3_000_000), ("Merk Sama", 1, 500_000), ("merk sama", 1, 400_000), ("Merk Sama ", 1, 300_000)])
    invoice(1, 4_000_000, "2026-03-10 11:00:00+07", [("Merk Sama", 2, 500_000), ("Seri Charlie", 1, 3_000_000)])
    struk(2, 700, "2026-03-11 00:00:00+07", [("Batas Hari", 1, 700)])        # tepat awal 11 Mar WIB: di luar periode yang berakhir 10 Mar
    struk(3, 800, "2026-03-05 00:00:00+07", [("Batas Hari", 1, 800)])        # tepat awal 05 Mar WIB: ikut periode yang mulai 05 Mar
    invoice(2, 600, "2026-03-11 00:00:00+07", [("Batas Hari", 1, 600)])
    invoice(3, 500, "2026-03-05 00:00:00+07", [("Batas Hari", 1, 500)])
    pg.sql("set session_replication_role = origin;")


def sesi(u, header):
    s = "begin; set local role authenticated;\n"
    if u is not None:
        s += f"select set_config('request.jwt.claim.sub', '{u}', true);\n"
    if header is not None:
        s += f"select set_config('request.headers', {q(header)}, true);\n"
    return s


def jl(teks):
    return json.loads(teks, parse_float=Decimal, parse_int=Decimal)


def lewat_rpc(pg, u, header, k):
    dari, sampai, hari = k
    out = pg.sql(sesi(u, header) + f"select public.penjualan_ringkasan({q(dari)}::date, {q(sampai)}::date, {q(hari)}::date);\ncommit;")
    return jl(out.splitlines()[-1])


# ---------------------------------------------------------------------------------------------------- referensi (cerminan TypeScript LAMA)
# Persis yang diunduh halaman lama: kolom + embed yang sama, lewat RLS pemanggil.
MENTAH = """select jsonb_build_object(
 'sales', (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'no_struk',s.no_struk,'void_reason',s.void_reason,'branch_id',s.branch_id,'total',s.total,
     'created_at',s.created_at,'channel',s.channel,'payment_plan',s.payment_plan,'payments_finalized_at',s.payments_finalized_at,'voided_at',s.voided_at,
     'branches',(select jsonb_build_object('code',b.code,'name',b.name) from public.branches b where b.id = s.branch_id)) order by s.id),'[]'::jsonb) from public.sales s),
 'sale_items', (select coalesce(jsonb_agg(jsonb_build_object('sale_id',si.sale_id,'nama',si.nama,'qty',si.qty,'harga',si.harga) order by si.id),'[]'::jsonb) from public.sale_items si),
 'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'total',i.total,'paid_status',i.paid_status,'created_at',i.created_at,
     'visits',(select jsonb_build_object('branch_id',v.branch_id,'branches',(select jsonb_build_object('name',b.name) from public.branches b where b.id = v.branch_id))
               from public.visits v where v.id = i.visit_id)) order by i.id),'[]'::jsonb) from public.invoices i where i.voided_at is null),
 'invoice_items', (select coalesce(jsonb_agg(jsonb_build_object('invoice_id',x.invoice_id,'deskripsi',x.deskripsi,'qty',x.qty,'harga',x.harga) order by x.id),'[]'::jsonb) from public.invoice_items x));"""
_cache = {}


def baca_mentah(pg, u, header):
    k = (u, header)
    if k not in _cache:
        out = pg.sql(sesi(u, header) + MENTAH + "\ncommit;")
        _cache[k] = jl(out.splitlines()[-1])
    return _cache[k]


def waktu(s):
    return datetime.fromisoformat(s)


def tgl_wib(s):
    return waktu(s).astimezone(WIB).date().isoformat()


def selesai(s):
    """isCompletedSale: tidak batal dan (tanpa rencana pembayaran atau sudah final). JSON null = tanpa rencana."""
    return s["voided_at"] is None and (s["payment_plan"] is None or s["payments_finalized_at"] is not None)


def lama(m, dari, sampai, hari):
    """Agregasi halaman lama (page.tsx sebelum perubahan), baris demi baris. Pembeda yang disengaja: seri diurut nama, batal 50 terbaru."""
    bulan = hari[:7] + "-01"
    sales_all = [s for s in m["sales"] if selesai(s)]

    def dalam(iso):
        d = tgl_wib(iso)
        return not (dari and d < dari) and not (sampai and d > sampai)

    sales = [s for s in sales_all if dalam(s["created_at"])]
    ids = {s["id"] for s in sales}
    items = [si for si in m["sale_items"] if si["sale_id"] in ids]
    invoices_all = m["invoices"]
    invoices = [i for i in invoices_all if dalam(i["created_at"])]
    iids = {i["id"] for i in invoices}
    iitems = [x for x in m["invoice_items"] if x["invoice_id"] in iids]
    pos = [s for s in sales if not s["channel"]]
    online = [s for s in sales if s["channel"]]

    def dr(t, a, b):
        return a <= tgl_wib(t) <= b

    kartu = {
        "pos_hari_ini": sum((s["total"] for s in sales_all if dr(s["created_at"], hari, hari)), Decimal(0)),
        "pos_bulan_ini": sum((s["total"] for s in sales_all if dr(s["created_at"], bulan, hari)), Decimal(0)),
        "klinik_hari_ini": sum((i["total"] for i in invoices_all if dr(i["created_at"], hari, hari)), Decimal(0)),
        "klinik_bulan_ini": sum((i["total"] for i in invoices_all if dr(i["created_at"], bulan, hari)), Decimal(0)),
    }
    cab = {}
    for s in sales:
        kunci = s["branch_id"] or "__unknown__"
        nama = (s["branches"] or {}).get("name") or "Cabang tidak diketahui"
        o = cab.get(kunci, {"nama": nama, "omzet": Decimal(0), "trx": 0})
        cab[kunci] = {"nama": nama, "omzet": o["omzet"] + s["total"], "trx": o["trx"] + 1}
    for i in invoices:
        v = i["visits"] or {}
        kunci = v.get("branch_id") or "__unknown__"
        nama = ((v.get("branches") or {}).get("name")) or "Cabang tidak diketahui"
        o = cab.get(kunci, {"nama": nama, "omzet": Decimal(0), "trx": 0})
        cab[kunci] = {"nama": nama, "omzet": o["omzet"] + i["total"], "trx": o["trx"] + 1}
    prod = {}
    for si in items:
        o = prod.get(si["nama"], {"qty": Decimal(0), "omzet": Decimal(0)})
        prod[si["nama"]] = {"qty": o["qty"] + si["qty"], "omzet": o["omzet"] + si["qty"] * si["harga"]}
    for x in iitems:
        o = prod.get(x["deskripsi"], {"qty": Decimal(0), "omzet": Decimal(0)})
        prod[x["deskripsi"]] = {"qty": o["qty"] + x["qty"], "omzet": o["omzet"] + x["qty"] * x["harga"]}
    batal = sorted((s for s in m["sales"] if s["voided_at"]), key=lambda s: (-waktu(s["voided_at"]).timestamp(), s["id"]))
    return {
        "kartu": kartu,
        "pos": (len(pos), sum((s["total"] for s in pos), Decimal(0))),
        "online": (len(online), sum((s["total"] for s in online), Decimal(0))),
        "klinik": (len(invoices), sum((i["total"] for i in invoices), Decimal(0))),
        "cabang": sorted(((k, v["nama"], v["trx"], v["omzet"]) for k, v in cab.items()), key=lambda r: (-r[3], r[1], r[0])),
        "barang": sorted(((n, v["qty"], v["omzet"]) for n, v in prod.items()), key=lambda r: (-r[2], r[0]))[:20],
        "batal_jumlah": len(batal),
        "batal": [s["id"] for s in batal[:50]],
    }


def baru(h):
    return {
        "kartu": {k: Decimal(str(v)) for k, v in h["kartu"].items()},
        "pos": (int(h["pos"]["trx"]), Decimal(str(h["pos"]["omzet"]))),
        "online": (int(h["online"]["trx"]), Decimal(str(h["online"]["omzet"]))),
        "klinik": (int(h["klinik"]["trx"]), Decimal(str(h["klinik"]["omzet"]))),
        "cabang": [(c["kunci"], c["nama"], int(c["trx"]), Decimal(str(c["omzet"]))) for c in h["cabang"]],
        "barang": [(b["nama"], Decimal(str(b["qty"])), Decimal(str(b["omzet"]))) for b in h["barang"]],
        "batal_jumlah": int(h["batal_jumlah"]),
        "batal": [b["id"] for b in h["batal"]],
    }


def matriks(pg, personas, berhenti_pertama=False, kasus=KASUS):
    total, kosong, beda_isi, beda = 0, 0, set(), []
    for n, header, k in itertools.product(personas, HEADER, kasus):
        u = PENGGUNA[n][0]
        total += 1
        h = lewat_rpc(pg, u, header, k)
        b = baru(h)
        m = baca_mentah(pg, u, header)
        o = lama(m, k[0], k[1], k[2])
        if b["pos"][0] + b["online"][0] + b["klinik"][0] == 0:
            kosong += 1
        else:
            beda_isi.add(json.dumps(b, default=str, sort_keys=True))
        if b != o:
            salah = [key for key in o if b[key] != o[key]]
            beda.append((n, header, k, salah))
            if berhenti_pertama:
                return total, kosong, beda_isi, beda
    return total, kosong, beda_isi, beda


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/opt/data/kamo-pg-harness/bin"))
    ap.add_argument("--json")
    ap.add_argument("--emas")
    ap.add_argument("--tanpa-mutan", action="store_true")
    args = ap.parse_args()
    laporan = {}
    with NativePostgres(args.pg_bin) as pg:
        pg.sql(hris.PLATFORM)
        pg.sql(hris.PERAN)
        semua = sorted(MIGRATIONS.glob("*.sql"))
        assert MIGRASI in semua
        # Tiap pembaca yang tak ber-RLS bawaan di klaster telanjang: pasang hak bawaan seperti Supabase supaya mutan GRANT/REVOKE bermakna.
        pg.sql("alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;"
               "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;")
        for berkas in semua:
            if berkas.name in hris.SEBELUM:
                pg.sql(hris.SEBELUM[berkas.name])
            if "kategori_pengeluaran_rinci" in berkas.name:
                pg.sql(SEED)
            try:
                pg.sql("begin;\n" + berkas.read_text() + "\ncommit;")
            except RuntimeError as error:
                if any(k in berkas.name for k in DATA_FIX_KEYS):
                    continue
                raise AssertionError(f"Migrasi {berkas.name} gagal di klaster bersih:\n{str(error)[:2000]}") from None
        pg.sql("begin;\n" + MIGRASI.read_text() + "\ncommit;")   # idempoten
        print(f"PASS A: {len(semua)} migrasi repo berjalan dari nol; migrasi ini idempoten (dua kali)", flush=True)

        data(pg)
        isi_dokumen(pg, 700)
        OWN = PENGGUNA["owner"][0]
        HARI_KASUS = ("2026-03-10", "2026-03-10", HARI)
        sebelum = lewat_rpc(pg, OWN, None, HARI_KASUS)
        kasus_tangan(pg)
        sesudah = lewat_rpc(pg, OWN, None, HARI_KASUS)
        fx = {t: int(pg.last(f"select count(*) from public.{t};")) for t in ("sales", "sale_items", "invoices", "invoice_items", "visits")}
        fx["batal"] = int(pg.last("select count(*) from public.sales where voided_at is not null;"))

        # B. kesetaraan dengan halaman lama
        total, kosong, beda_isi, beda = matriks(pg, DIBACA)
        assert not beda, f"BEDA dengan halaman lama pada {len(beda)} kombinasi, mis. {beda[:3]}"
        assert 0 < kosong < total and len(beda_isi) > 20, "matriks tidak menguji cukup variasi"
        assert fx["batal"] > 50, "fixture batal harus lebih dari 50 (batas daftar)"
        owner = baru(lewat_rpc(pg, OWN, None, (None, None, HARI)))
        assert owner["batal_jumlah"] > 50 and len(owner["batal"]) == 50
        assert owner["pos"][0] > 0 and owner["online"][0] > 0 and owner["klinik"][0] > 0
        assert any(c[0] == "__unknown__" for c in owner["cabang"]), "fixture tanpa invoice kunjungan tanpa cabang"
        assert len(owner["barang"]) == 20
        # kasus tangan (angka dihitung dengan tangan): selisih sebelum/sesudah pada 10 Mar
        d = lambda f: f(baru(sesudah)) - f(baru(sebelum))
        bs, bb = baru(sebelum), baru(sesudah)
        assert bb["pos"][0] - bs["pos"][0] == 1 and bb["pos"][1] - bs["pos"][1] == 9_000_000, (bs["pos"], bb["pos"])
        assert bb["klinik"][0] - bs["klinik"][0] == 1 and bb["klinik"][1] - bs["klinik"][1] == 4_000_000
        top = {n: (qty, om) for n, qty, om in bb["barang"]}
        # Seri Alfa 3x1jt = 3jt; Seri Bravo 1x3jt = 3jt; Seri Charlie (invoice) 3jt -> seri tiga; 'Merk Sama' struk 500rb + invoice 2x500rb = 1.5jt digabung;
        # 'merk sama' (huruf kecil) 400rb dan 'Merk Sama ' (spasi) 300rb TIDAK digabung
        assert top["Seri Alfa"][1] == 3_000_000 and top["Seri Bravo"][1] == 3_000_000 and top["Seri Charlie"][1] == 3_000_000
        urut = [n for n, _, _ in bb["barang"]]
        assert urut.index("Seri Alfa") < urut.index("Seri Bravo") < urut.index("Seri Charlie"), "seri diurut nama naik"
        assert top["Merk Sama"] == (3, 1_500_000) and top["merk sama"][1] == 400_000 and top["Merk Sama "][1] == 300_000, (top["Merk Sama"], top.get("merk sama"), top.get("Merk Sama "))
        print(f"PASS B: {total} kombinasi (pengguna x header cabang x periode x hari-ini) identik dengan agregasi halaman lama; {len(beda_isi)} hasil berbeda, {kosong} kosong; fixture {fx}", flush=True)
        laporan["B"] = {"kombinasi": total, "hasil_berbeda": len(beda_isi), "kosong": kosong, **fx}

        if args.emas:
            import gzip
            emas = {"hari": HARI, "kasus": []}
            for n, hi in (("owner", 0), ("admin_umum_a", 0), ("staff_a", 1), ("finance", 2)):
                m = baca_mentah(pg, PENGGUNA[n][0], HEADER[hi])
                emas["kasus"].append({"nama": f"{n}|{hi}", "mentah": m, "hasil": {json.dumps(k): lewat_rpc(pg, PENGGUNA[n][0], HEADER[hi], k) for k in KASUS}})
            isi = json.dumps(emas, default=str, separators=(",", ":")).encode()
            (gzip.open(args.emas, "wb") if args.emas.endswith(".gz") else open(args.emas, "wb")).write(isi)
            print(f"EMAS: {len(emas['kasus'])} persona x {len(KASUS)} kasus -> {args.emas} ({len(isi)} byte mentah)", flush=True)

        # C. pagar
        try:
            pg.sql("begin; set local role anon; select public.penjualan_ringkasan(null, null); commit;")
            raise AssertionError("anon seharusnya ditolak")
        except RuntimeError as error:
            assert "permission denied" in str(error), str(error)[:300]
        try:
            pg.sql(sesi(PENGGUNA["admin_online"][0], None) + "select public.penjualan_ringkasan(null, null);\ncommit;")
            raise AssertionError("Admin Online seharusnya ditolak")
        except RuntimeError as error:
            assert "ADMIN_ONLINE_FUNCTION_DENIED" in str(error), str(error)[:300]
        for nama, u in (("owner_nonaktif", PENGGUNA["owner_nonaktif"][0]), ("tanpa profil", TANPA_PROFIL)):
            h = baru(lewat_rpc(pg, u, None, (None, None, HARI)))
            assert h["pos"][0] + h["online"][0] + h["klinik"][0] == 0 and not h["cabang"] and not h["barang"] and h["batal_jumlah"] == 0, (nama, h["pos"])
        attr = pg.last(f"select prosecdef::text||'|'||provolatile::text||'|'||array_to_string(proconfig,',') from pg_proc where oid='{FUNGSI}'::regprocedure;")
        assert attr == 'true|s|search_path=""', attr
        acl = pg.last(f"select coalesce(proacl::text,'') from pg_proc where oid='{FUNGSI}'::regprocedure;")
        assert "authenticated=X" in acl and "anon" not in acl and not acl.startswith("=") and ",=X" not in acl, acl
        pg.sql(sesi(OWN, None) + "set transaction read only;\nselect public.penjualan_ringkasan(null, null);\ncommit;")
        # hasil default (tanpa p_hari_ini) memakai hari ini WIB: kartu terisi dari jam sekarang
        pg.sql(sesi(OWN, None) + "select public.penjualan_ringkasan();\ncommit;")
        print("PASS C: anon dan Admin Online ditolak; profil nonaktif/tanpa profil = kosong; SECURITY DEFINER, STABLE, search_path kosong; EXECUTE hanya authenticated; jalan di transaksi read-only", flush=True)

        # D. mutan
        asli = MIGRASI.read_text()
        sp_ = "select * from sj where created_at >= v_awal and created_at < v_akhir\n  ), ij as"
        ip_ = "select * from ij where created_at >= v_awal and created_at < v_akhir\n  ), cabang as"
        plan = "      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)\n"
        mutan = {
            "rencana pembayaran belum final ikut": [(plan, "")],
            "json null dianggap rencana": [("s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or", "s.payment_plan is null or")],
            "struk batal ikut": [("      and s.branch_id = any (v_boleh)\n      and s.voided_at is null\n", "      and s.branch_id = any (v_boleh)\n")],
            "invoice batal ikut": [("    where i.voided_at is null\n", "    where true\n")],
            "awal periode struk eksklusif": [(sp_, sp_.replace("created_at >= v_awal", "created_at > v_awal"))],
            "akhir periode struk inklusif": [(sp_, sp_.replace("created_at < v_akhir", "created_at <= v_akhir"))],
            "awal periode invoice eksklusif": [(ip_, ip_.replace("created_at >= v_awal", "created_at > v_awal"))],
            "akhir periode invoice inklusif": [(ip_, ip_.replace("created_at < v_akhir", "created_at <= v_akhir"))],
            "awal periode menurut UTC": [("else p_dari::timestamp at time zone 'Asia/Jakarta' end;", "else p_dari::timestamp at time zone 'UTC' end;")],
            "akhir periode tanpa +1 hari": [("(p_sampai + 1)::timestamp at time zone 'Asia/Jakarta' end;", "p_sampai::timestamp at time zone 'Asia/Jakarta' end;")],
            "online = channel Tokopedia saja": [("coalesce(s.channel, '') = '' as pos", "coalesce(s.channel, '') <> 'Tokopedia' as pos")],
            "kartu POS ikut filter periode": [("'pos_hari_ini', coalesce((select sum(total) from sj where", "'pos_hari_ini', coalesce((select sum(total) from sp where")],
            "kartu POS bulan ikut filter periode": [("'pos_bulan_ini', coalesce((select sum(total) from sj where", "'pos_bulan_ini', coalesce((select sum(total) from sp where")],
            "kartu klinik bulan ikut filter periode": [("'klinik_bulan_ini', coalesce((select sum(total) from ij where", "'klinik_bulan_ini', coalesce((select sum(total) from ip where")],
            "kartu klinik hari ikut filter periode": [("'klinik_hari_ini', coalesce((select sum(total) from ij where", "'klinik_hari_ini', coalesce((select sum(total) from ip where")],
            "batas hari ini sampai lusa": [("v_hari_akhir := (v_hari + 1)::timestamp", "v_hari_akhir := (v_hari + 2)::timestamp")],
            "awal bulan = awal pekan": [("date_trunc('month', v_hari)", "date_trunc('week', v_hari)")],
            "hari ini abaikan parameter": [("v_hari := coalesce(p_hari_ini, (now() at time zone 'Asia/Jakarta')::date);", "v_hari := (now() at time zone 'Asia/Jakarta')::date;")],
            "tanpa pagar cabang struk": [("      and s.branch_id = any (v_boleh)\n      and s.voided_at is null\n", "      and s.voided_at is null\n")],
            "tanpa pagar cabang invoice": [("      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))", "      and true")],
            "invoice kunjungan tanpa cabang selalu boleh": [("(v.branch_id is null and v_null_ok)", "(v.branch_id is null)")],
            "invoice cabang aktif saja": [("(v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))", "(v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok)) and v.branch_id is distinct from null")],
            "batal tanpa pagar cabang": [("where s.voided_at is not null\n      and s.branch_id = any (v_boleh)", "where s.voided_at is not null")],
            "batal 49": [("limit 50) t", "limit 49) t")],
            "batal terlama dulu": [("from (select * from batal order by voided_at desc, id limit 50) t", "from (select * from batal order by voided_at asc, id limit 50) t")],
            "jumlah batal hanya yang tampil": [("'batal_jumlah', (select count(*) from batal)", "'batal_jumlah', (select count(*) from (select * from batal limit 50) z)")],
            "barang tanpa item invoice": [("      union all\n      select ii.deskripsi::text, ii.qty, ii.harga from public.invoice_items ii join ip on ip.id = ii.invoice_id\n", "")],
            "barang tanpa item struk": [("join sp on sp.id = si.sale_id", "join sp on false and sp.id = si.sale_id")],
            "item struk tidak ikut periode": [("join sp on sp.id = si.sale_id", "join sj on sj.id = si.sale_id")],
            "item invoice tidak ikut periode": [("join ip on ip.id = ii.invoice_id", "join ij on ij.id = ii.invoice_id")],
            "omzet barang tanpa qty": [("sum(x.qty * x.harga) as omzet", "sum(x.harga) as omzet"), ("order by sum(x.qty * x.harga) desc", "order by sum(x.harga) desc")],
            "qty barang tidak dijumlah": [("select x.nama, sum(x.qty) as qty,", "select x.nama, max(x.qty) as qty,")],
            "barang 19 teratas": [("    limit 20\n", "    limit 19\n")],
            "barang seri omzet nama menurun": [("order by g.omzet desc, g.nama)", "order by g.omzet desc, g.nama desc)")],
            "barang digabung tanpa membedakan huruf": [("    select x.nama, sum(x.qty) as qty,", "    select min(x.nama) as nama, sum(x.qty) as qty,"),
                                                       ("    group by x.nama\n    order by sum(x.qty * x.harga) desc, x.nama\n", "    group by lower(x.nama)\n    order by sum(x.qty * x.harga) desc, min(x.nama)\n")],
            "barang digabung tanpa spasi akhir": [("    select x.nama, sum(x.qty) as qty,", "    select min(x.nama) as nama, sum(x.qty) as qty,"),
                                                  ("    group by x.nama\n    order by sum(x.qty * x.harga) desc, x.nama\n", "    group by btrim(x.nama)\n    order by sum(x.qty * x.harga) desc, min(x.nama)\n")],
            "cabang tanpa invoice": [("from (select branch_id, total from sp union all select branch_id, total from ip) x", "from (select branch_id, total from sp) x")],
            "cabang tanpa struk": [("from (select branch_id, total from sp union all select branch_id, total from ip) x", "from (select branch_id, total from ip) x")],
            "cabang urut naik": [("order by c.omzet desc, c.nama, c.kunci)", "order by c.omzet asc, c.nama, c.kunci)")],
            "cabang tanpa kunci tidak diketahui": [("coalesce(x.branch_id::text, '__unknown__')", "coalesce(x.branch_id::text, 'tanpa-kunci')")],
            "nama cabang tidak diketahui berubah": [("coalesce(b.name, 'Cabang tidak diketahui')", "coalesce(b.name, 'Tanpa cabang')")],
            "online menghitung semua struk": [("'online', jsonb_build_object('trx', (select count(*) from sp where not pos)", "'online', jsonb_build_object('trx', (select count(*) from sp where true)")],
            "omzet klinik dari kartu bukan periode": [("'omzet', coalesce((select sum(total) from ip), 0)", "'omzet', coalesce((select sum(total) from ij), 0)")],
            "trx klinik dari kartu bukan periode": [("'klinik', jsonb_build_object('trx', (select count(*) from ip)", "'klinik', jsonb_build_object('trx', (select count(*) from ij)")],
        }
        hidup = []
        for nama, ganti in mutan.items():
            kode = asli
            for a, b in ganti:
                assert asli.count(a) == 1, f"jangkar mutan '{nama}' tidak tepat satu kali: {asli.count(a)} :: {a[:60]!r}"
                kode = kode.replace(a, b)
            assert kode != asli, nama
            if args.tanpa_mutan:
                break
            pg.sql("begin;\n" + kode + "\ncommit;")
            _, _, _, beda_m = matriks(pg, DIBACA, berhenti_pertama=True)
            if not beda_m:
                hidup.append(nama)
        if not args.tanpa_mutan:
            for nama, a, b, tes in (
                    ("tanpa pagar Admin Online", "  perform admin_online_private.deny_admin_online();\n", "  null;\n", "ao"),
                    ("SECURITY INVOKER", "security definer\n", "security invoker\n", "attr"),
                    ("VOLATILE", "stable\nsecurity definer", "volatile\nsecurity definer", "attr"),
                    ("search_path bawaan", "set search_path = ''\n", "", "attr"),
                    ("EXECUTE untuk anon", "to authenticated;\n", "to authenticated, anon;\n", "acl")):
                assert asli.count(a) == 1, (nama, asli.count(a))
                pg.sql("begin;\n" + asli.replace(a, b) + "\ncommit;")
                mati = False
                if tes == "ao":
                    try:
                        pg.sql(sesi(PENGGUNA["admin_online"][0], None) + "select public.penjualan_ringkasan(null, null);\ncommit;")
                    except RuntimeError as error:
                        mati = False if "ADMIN_ONLINE_FUNCTION_DENIED" in str(error) else True
                    else:
                        mati = True   # panggilan berhasil = pagar hilang = mutan ketahuan oleh cek C
                elif tes == "attr":
                    mati = pg.last(f"select prosecdef::text||'|'||provolatile::text||'|'||coalesce(array_to_string(proconfig,','),'') from pg_proc where oid='{FUNGSI}'::regprocedure;") != 'true|s|search_path=""'
                else:
                    acl_m = pg.last(f"select coalesce(proacl::text,'') from pg_proc where oid='{FUNGSI}'::regprocedure;")
                    mati = "anon" in acl_m
                if not mati:
                    hidup.append(nama)
            pg.sql("begin;\n" + asli + "\ncommit;")   # pulihkan
            assert not hidup, f"mutan lolos: {hidup}"
            _, _, _, beda_pulih = matriks(pg, DIBACA[:3])
            assert not beda_pulih
            print(f"PASS D: {len(mutan) + 5} mutan semuanya ketahuan (matriks B / pagar C); fungsi asli dipulihkan dan hijau lagi", flush=True)
            laporan["D"] = {"mutan": len(mutan) + 5, "hidup": 0}

        # E. kecepatan
        isi_dokumen(pg, 20000, mulai=10000)
        owner_u = PENGGUNA["owner"][0]

        def ukur(sql, kali=2):
            hasil = []
            for _ in range(kali):
                mulai = time.perf_counter()
                pg.sql(sesi(owner_u, None) + sql + "\ncommit;")
                hasil.append(time.perf_counter() - mulai)
            return min(hasil)
        t_rpc = ukur(f"select public.penjualan_ringkasan(null, null, '{HARI}');")
        t_bulan = ukur(f"select public.penjualan_ringkasan('2026-02-01', '2026-02-28', '{HARI}');")
        t_baca = ukur("select length(m::text) from (" + MENTAH.rstrip(";") + ") t(m);")
        n_baris = {t: int(pg.last(f"select count(*) from public.{t};")) for t in ("sales", "sale_items", "invoices", "invoice_items")}
        assert t_rpc < 8, f"terlalu lambat: {t_rpc:.2f}s"
        print(f"PASS E: {n_baris}: fungsi seluruh periode {t_rpc:.2f}s, satu bulan {t_bulan:.2f}s dalam 1 query; membaca baris mentah yang sama saja (satu kali, lewat RLS) {t_baca:.2f}s", flush=True)
        laporan["E"] = {**n_baris, "rpc_semua_s": round(t_rpc, 3), "rpc_bulan_s": round(t_bulan, 3), "baca_mentah_s": round(t_baca, 3)}
    if args.json:
        Path(args.json).write_text(json.dumps(laporan, indent=1))
    print("SEMUA PASS", flush=True)


if __name__ == "__main__":
    main()
