#!/usr/bin/env python3
"""Uji migrasi 20261224300000: public.laporan_promo_diskon + public.laporan_promo_kampanye (laporan "Promo, Voucher & Diskon" cepat) di PostgreSQL sungguhan, data fiktif.

Babak:
  A. SKEMA PENUH — seluruh migrasi repo diputar dari nol, termasuk migrasi ini (dua kali: idempoten).
  B. KESETARAAN DENGAN HALAMAN LAMA — untuk tiap pengguna x header cabang operasional x rentang, hasil kedua fungsi == agregasi halaman LAMA
     (cerminan satu-satu TypeScript lama: isCompletedSale, diskonSale/lineDiscount, kelompok per NAMA cabang, voucher, promo otomatis,
     ringkasKampanye) atas baris yang dibaca LEWAT RLS tabel langsung — persis yang diunduh halaman lama. TypeScript lama yang SESUNGGUHNYA
     diuji di src/lib/__tests__/laporan-promo-emas.test.tsx lewat berkas emas (--emas).
  C. PAGAR — anon, Admin Online ditolak; profil nonaktif / tanpa profil = kosong; rentang kosong = galat 22004; STABLE, SECURITY DEFINER,
     search_path kosong; EXECUTE hanya authenticated; jalan di transaksi read-only.
  D. MUTAN — fungsi diganti varian yang salah; matriks B / pagar C harus gagal untuk tiap varian; fungsi asli dipulihkan sesudahnya.
  E. KECEPATAN — puluhan ribu struk: satu panggilan, dibandingkan dengan membaca baris-baris yang sama.

Tidak pernah terhubung ke Production: klaster lokal sekali pakai, socket unix, dibuang di akhir.

    python3 scripts/test-laporan-promo-postgres.py [--pg-bin DIR] [--json out.json] [--emas golden.json.gz] [--tanpa-mutan] [--hanya "nama mutan,..."]
"""
import argparse
import importlib.util
import itertools
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

_spec = importlib.util.spec_from_file_location("hris", ROOT / "scripts/test-hris-cabang-postgres.py")
hris = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hris)

MIGRATIONS = ROOT / "supabase/migrations"
MIGRASI = MIGRATIONS / "20261224300000_laporan_promo_cepat.sql"
FN_D = "public.laporan_promo_diskon(timestamptz,timestamptz)"
FN_K = "public.laporan_promo_kampanye(timestamptz,timestamptz)"

CAB_A = "a0000000-0000-4000-8000-00000000000a"
CAB_B = "b0000000-0000-4000-8000-00000000000b"
CAB_X = "c0000000-0000-4000-8000-00000000000c"   # cabang nonaktif
CAB_K1 = "c1000000-0000-4000-8000-0000000000c1"  # dua cabang BERNAMA SAMA (halaman lama mengelompokkan per nama)
CAB_K2 = "c2000000-0000-4000-8000-0000000000c2"
PENGGUNA = {
    "owner": ("10000000-0000-4000-8000-000000000001", "OWNER", True, []),
    "admin": ("10000000-0000-4000-8000-000000000003", "ADMIN", True, [CAB_A]),
    "finance": ("10000000-0000-4000-8000-000000000004", "FINANCE", True, [CAB_B]),
    "admin_umum_a": ("10000000-0000-4000-8000-000000000010", "ADMIN_UMUM", True, [CAB_A]),
    "staff_a": ("10000000-0000-4000-8000-000000000005", "STAFF", True, [CAB_A]),
    "dokter": ("10000000-0000-4000-8000-000000000007", "DOCTOR", True, [CAB_A, CAB_K1]),
    "owner_nonaktif": ("10000000-0000-4000-8000-000000000008", "OWNER", False, []),
    "admin_online": ("10000000-0000-4000-8000-000000000009", "ADMIN_ONLINE", True, [CAB_A]),
}
DIBACA = ["owner", "admin", "finance", "admin_umum_a", "staff_a", "dokter", "owner_nonaktif"]
TANPA_PROFIL = "10000000-0000-4000-8000-0000000000ff"
HEADER = [None, '{"x-kamo-operational-branch":"%s"}' % CAB_A, '{"x-kamo-operational-branch":"%s"}' % CAB_B]
# (dari, sampai) tanggal WIB seperti isian halaman; batas persis "<dari>T00:00:00+07:00" .. "<sampai>T23:59:59+07:00"
KASUS = [
    ("2026-01-01", "2026-12-31"),
    ("2026-02-01", "2026-02-07"),            # struk 00:00 WIB ikut; 23:59:59.999999 WIB TIDAK (batas atas query lama = 23:59:59.000)
    ("2026-02-08", "2026-02-14"),
    ("2026-03-10", "2026-03-10"),
    ("2026-03-12", "2026-03-12"),            # kasus batas tangan: 23:59:59 ikut, 23:59:59.5 tidak, kampanye 23:59:59.000999 ikut (Date.parse milidetik)
    ("2026-06-01", "2026-06-02"),            # tanpa dokumen
    ("2026-03-01", "2026-02-01"),            # dari > sampai: kosong
    ("2026-03-01", "2026-03-31"),
    ("2026-02-01", "2026-03-15"),
    ("2026-05-20", "2026-05-20"),            # seri potongan sama (semua 0): urutan pertama muncul, bukan abjad
    ("2026-05-21", "2026-05-21"),            # dua promo dalam satu struk (urutan simpan), potongan promo negatif
    ("2026-05-22", "2026-05-22"),            # invoice pada kunjungan tanpa cabang membawa kode kampanye; kode kosong
]
WIB = timezone(timedelta(hours=7))
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
        "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")
DATA_FIX_KEYS = ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang")
PROMO = [f"f1000000-0000-4000-8000-00000000000{i}" for i in range(1, 6)]
VOUCHER = {"V-A": "f2000000-0000-4000-8000-00000000000a", "V-B": "f2000000-0000-4000-8000-00000000000b"}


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
      ('{CAB_X}','UJI-X','Cabang Uji X','KLINIK',false),
      ('{CAB_K1}','UJI-K1','Cabang Kembar','BOTH',true), ('{CAB_K2}','UJI-K2','Cabang Kembar','BOTH',true);""")
    pg.sql("insert into public.user_branches(user_id, branch_id) values "
           + ",".join(f"('{u[0]}','{b}')" for u in users for b in u[3]) + ";")
    pg.sql(f"""insert into public.customers(id, name, phone) select {uid('d0000000', 'g')}, 'Pelanggan Uji ' || g, '0800000' || g from generate_series(1, 50) g;
      insert into public.pets(id, customer_id, name) select {uid('d1000000', 'g')}, {uid('d0000000', 'g')}, 'Hewan Uji ' || g from generate_series(1, 50) g;""")
    pg.sql("set session_replication_role = replica;\n"
           "insert into public.promos(id, name, promo_type) values "
           + ",".join(f"('{pid}', {q(nm)}, 'diskon_produk')" for pid, nm in zip(PROMO, ["Promo Alfa", "Promo Bravo", "Promo Charlie", "Promo Delta", "Promo Echo"])) + ";\n"
           "insert into public.vouchers(id, code, tipe, nilai, is_active) values "
           + ",".join(f"('{i}', '{c}', 'nominal', 5000, true)" for c, i in VOUCHER.items()) + ";\n"
           "insert into public.campaign_codes(id, code, promo_id, voucher_id, max_uses, is_active) values "
           f"(gen_random_uuid(), 'KP-PROMO', '{PROMO[0]}', null, null, true), (gen_random_uuid(), 'KP-PROMO2', '{PROMO[1]}', null, 5, true),"
           f"(gen_random_uuid(), 'KP-VOUCHER', null, '{VOUCHER['V-A']}', 3, true), (gen_random_uuid(), 'KP-SEPI', null, '{VOUCHER['V-B']}', null, false);\n"
           "insert into public.sales_targets(id, periode, branch_id, basis, target) values "
           f"(gen_random_uuid(), '2026-03', '{CAB_A}', 'omzet', 8000000), (gen_random_uuid(), '2026-03', null, 'omzet', 20000000), "
           f"(gen_random_uuid(), '2026-02', '{CAB_B}', 'omzet', 5000000), (gen_random_uuid(), '2026-02', null, 'omzet', 9000000);\n"
           "set session_replication_role = origin;")


TGL = """case when g % 10 = 0 then timestamptz '2026-02-01 00:00:00+07' + ((g / 10) % 3) * interval '7 day'
                  when g % 10 = 5 then timestamptz '2026-02-07 23:59:59.999999+07' + ((g / 10) % 3) * interval '7 day'
                  else timestamptz '2026-01-01 00:00:00+07' + (g % 120) * interval '1 day' + (g % 24) * interval '1 hour' end"""


def isi_dokumen(pg, jumlah, mulai=1):
    """Struk (cabang A/B/X/kembar, batal, rencana belum final / final / json null, voucher, kode kampanye, diskon golongan/poin/transaksi),
    item struk (diskon manual persen/nominal/tanpa tipe, promo, qty pecahan), invoice klinik (batal, kunjungan tanpa cabang, voucher, kode kampanye)."""
    n = jumlah
    pg.sql(f"""set session_replication_role = replica;
      insert into public.sales(id, no_struk, branch_id, customer_id, subtotal, discount, diskon_kategori, poin_digunakan, total, voucher_code, campaign_code,
                               created_at, payment_plan, payments_finalized_at, voided_at)
      select {uid('b1000000', 'g')}, 'UJI-S-' || g,
             (array['{CAB_A}','{CAB_B}','{CAB_X}','{CAB_A}','{CAB_B}','{CAB_K1}','{CAB_K2}']::uuid[])[1 + g % 7],
             {uid('d0000000', '1 + g % 40')},
             1000 * (1 + g % 40) + (g % 3) * 250,
             (g % 9) * 100 + (g % 4) * 50,
             case when g % 11 = 3 then 500 else 0 end,
             (g % 5) * 100,
             900 + (g % 40) * 100,
             case when g % 6 = 0 then (array['V-A','V-B','ORFAN','','V-A'])[1 + (g / 6) % 5] else null end,
             case when g % 8 = 0 then (array['KP-PROMO','KP-VOUCHER','KP-LAMA','','KP-PROMO2','KP-PROMO'])[1 + (g / 8) % 6] else null end,
             {TGL},
             case when g % 17 = 0 then '{{"rencana":1}}'::jsonb when g % 23 = 0 then 'null'::jsonb else null end,
             case when g % 2 = 0 or g % 17 = 0 then now() else null end,
             case when g % 7 = 0 then timestamptz '2026-03-01' + g * interval '1 hour' else null end
      from generate_series({mulai}, {mulai} + {n} - 1) g;
      insert into public.sale_items(id, sale_id, nama, qty, harga, item_discount_type, item_discount_value, promo_id, promo_discount)
      select gen_random_uuid(), {uid('b1000000', 'g')}, 'Barang ' || lpad(((g * 7 + k * 3) % 30)::text, 2, '0'),
             (array[1, 2, 0.5, 3, 2.25])[1 + (g + k) % 5], (array[10000, 5000, 7500, 2500, 12000])[1 + (g * k) % 5],
             case (g + k) % 5 when 0 then 'percent' when 1 then 'nominal' else null end,
             case (g + k) % 5 when 0 then (g % 4) * 10 + (g % 3) * 3.5 when 1 then 500 * (1 + g % 3) when 2 then 700 else 0 end,
             case when (g + k) % 3 = 0 then (array['{PROMO[0]}','{PROMO[1]}','{PROMO[2]}','{PROMO[3]}'])[1 + g % 4]::uuid else null end,
             case when (g + k) % 3 = 0 then 250 * (1 + (g + k) % 5) when (g + k) % 7 = 0 then 100 else 0 end
      from generate_series({mulai}, {mulai} + {n} - 1) g, generate_series(1, 3) k where k <= 1 + g % 3;
      insert into public.visits(id, branch_id, customer_id, pet_id, poli, status, source, legacy_source_key, legacy_source_hash, created_at)
      select {uid('a1000000', 'g')},
             (array['{CAB_A}','{CAB_B}','{CAB_X}','{CAB_A}',null,'{CAB_K1}']::uuid[])[1 + g % 6],
             {uid('d0000000', '1 + g % 40')}, {uid('d1000000', '1 + g % 40')}, 'Umum', 'Selesai', 'walk_in',
             case when g % 6 = 4 then 'LEG-' || g else null end, case when g % 6 = 4 then 'h' || g else null end,
             {TGL}
      from generate_series({mulai}, {mulai} + {n} - 1) g;
      insert into public.invoices(id, visit_id, invoice_no, subtotal, discount, total, voucher_code, campaign_code, paid_status, created_at, voided_at)
      select {uid('e0000000', 'g')}, {uid('a1000000', 'g')}, 'UJI-I-' || g, 100 + g % 50, g % 7, 100 + g % 50 - g % 7,
             case when g % 9 = 0 then (array['V-A','V-B','ORFAN'])[1 + (g / 9) % 3] else null end,
             case when g % 10 = 1 then (array['KP-PROMO','KP-VOUCHER','KP-LAMA','KP-PROMO2'])[1 + (g / 10) % 4] else null end,
             'paid', {TGL},
             case when g % 17 = 0 then now() else null end
      from generate_series({mulai}, {mulai} + {n} - 1) g;
      set session_replication_role = origin;""")


def kasus_tangan(pg):
    """Kasus tangan (cabang A, Mar 2026) dengan angka yang dihitung dengan tangan + batas waktu."""
    def struk(i, waktu, subtotal, discount, kat, poin, total, items, voucher=None, kode=None, final=True, batal=False, plan=None, cab=CAB_A):
        pg.sql("set session_replication_role = replica;" + f"insert into public.sales(id, no_struk, branch_id, customer_id, subtotal, discount, diskon_kategori, poin_digunakan, total, voucher_code, campaign_code, created_at, payment_plan, payments_finalized_at, voided_at) "
               f"values ({uid('b9000000', i)}, 'UJI-T-{i}', '{cab}', {uid('d0000000', 1)}, {subtotal}, {discount}, {kat}, {poin}, {total}, {q(voucher)}, {q(kode)}, timestamptz '{waktu}', "
               f"{q(plan)}::jsonb, {'timestamptz ' + q(waktu) if final else 'null'}, {'timestamptz ' + q(waktu) if batal else 'null'});"
               + "".join(f"insert into public.sale_items(id, sale_id, nama, qty, harga, item_discount_type, item_discount_value, promo_id, promo_discount) "
                         f"values ({q(idx[0]) if idx else 'gen_random_uuid()'}, {uid('b9000000', i)}, {q(n)}, {qty}, {h}, {q(tp)}, {nv}, {q(pr)}, {pd});" for n, qty, h, tp, nv, pr, pd, *idx in items))

    def invoice(i, waktu, subtotal, discount, total, voucher=None, kode=None, batal=False, cab=CAB_A):
        pg.sql("set session_replication_role = replica;" + f"insert into public.visits(id, branch_id, customer_id, pet_id, poli, status, source, legacy_source_key, legacy_source_hash, created_at) values ({uid('a9000000', i)}, {q(cab)}, {uid('d0000000', 1)}, {uid('d1000000', 1)}, 'Umum', 'Selesai', 'walk_in', {q('LEG-T%s' % i) if cab is None else 'null'}, {q('hT%s' % i) if cab is None else 'null'}, timestamptz '{waktu}');"
               f"insert into public.invoices(id, visit_id, invoice_no, subtotal, discount, total, voucher_code, campaign_code, paid_status, created_at, voided_at) "
               f"values ({uid('e9000000', i)}, {uid('a9000000', i)}, 'UJI-TI-{i}', {subtotal}, {discount}, {total}, {q(voucher)}, {q(kode)}, 'paid', timestamptz '{waktu}', {'timestamptz ' + q(waktu) if batal else 'null'});")
    # Struk tangan (10 Mar): 3 item. a) qty 2 x 10000, 10% manual -> 2000 (promo tidak ikut); b) 5000 + promo 1500 -> 1500; c) 1000 dengan nominal 5000 -> dipagari 1000.
    # diskon item 4500; poin 200; golongan 300; discount 5000 -> lain = max(0, 5000-4500-200) = 300; total potongan 5300; kotor 26000; omzet 20700.
    struk(1, "2026-03-10 10:00:00+07", 26000, 5000, 300, 200, 20700,
          [("Tangan A", 2, 10000, "percent", 10, PROMO[2], 700), ("Tangan B", 1, 5000, None, 0, PROMO[0], 1500), ("Tangan C", 1, 1000, "nominal", 5000, None, 0)],
          kode="KP-PROMO")
    # Pembulatan setengah ke atas: 25 x 1 x 2% = 0,5 -> 1 ; 125 x 1 x 2% = 2,5 -> 3 ; tanpa tipe dengan nilai 70 -> 70 (nilai dihitung walau tipe kosong)
    struk(2, "2026-03-10 11:00:00+07", 300, 0, 0, 0, 300,
          [("Bulat 1", 1, 25, "percent", 2, None, 0), ("Bulat 2", 1, 125, "percent", 2, None, 0), ("Tanpa tipe", 1, 150, None, 70, PROMO[1], 40)])
    # lain tidak boleh negatif: discount 100 < item 0 + poin 300 -> lain 0 (bukan -200)
    struk(3, "2026-03-10 12:00:00+07", 5000, 100, 0, 300, 4700, [("Poin besar", 1, 5000, None, 0, None, 0)])
    invoice(1, "2026-03-10 13:00:00+07", 4500000, 250000, 4250000, voucher="V-B", kode="KP-VOUCHER")
    # Batas waktu (rentang 12 Mar): 00:00:00 ikut; 23:59:59.000 ikut; 23:59:59.5 TIDAK; 13 Mar 00:00:00 TIDAK
    struk(10, "2026-03-12 00:00:00+07", 1100, 0, 0, 0, 1100, [("B1", 1, 1100, None, 0, None, 0)], kode="KP-PROMO")
    struk(11, "2026-03-12 23:59:59+07", 1200, 0, 0, 0, 1200, [("B2", 1, 1200, None, 0, None, 0)], kode="KP-PROMO")
    struk(12, "2026-03-12 23:59:59.5+07", 1300, 0, 0, 0, 1300, [("B3", 1, 1300, None, 0, None, 0)], kode="KP-PROMO")
    struk(13, "2026-03-13 00:00:00+07", 1400, 0, 0, 0, 1400, [("B4", 1, 1400, None, 0, None, 0)], kode="KP-PROMO")
    # 23:59:59.000999: dilewati query utama (lebih besar dari 23:59:59.000) tetapi kampanye memakai Date.parse (milidetik) -> ikut
    struk(14, "2026-03-12 23:59:59.000999+07", 1500, 0, 0, 0, 1500, [("B5", 1, 1500, None, 0, PROMO[0], 300)], kode="KP-PROMO")
    invoice(10, "2026-03-12 23:59:59+07", 1000, 0, 1000, kode="KP-VOUCHER")
    invoice(11, "2026-03-12 23:59:59.5+07", 2000, 0, 2000, kode="KP-VOUCHER")
    invoice(12, "2026-03-12 23:59:59.000999+07", 3000, 0, 3000, kode="KP-VOUCHER")
    invoice(13, "2026-03-13 00:00:00+07", 4000, 0, 4000, kode="KP-VOUCHER")
    # Definisi satu pemakaian: batal / belum final tidak dihitung; JSON null = tanpa rencana; rencana belum final tidak dihitung
    struk(20, "2026-03-12 10:00:00+07", 700, 0, 0, 0, 700, [("K1", 1, 700, None, 0, None, 0)], kode="KP-PROMO2", batal=True)
    struk(21, "2026-03-12 10:00:00+07", 710, 0, 0, 0, 710, [("K2", 1, 710, None, 0, None, 0)], kode="KP-PROMO2", final=False)
    struk(22, "2026-03-12 10:00:00+07", 720, 0, 0, 0, 720, [("K3", 1, 720, None, 0, None, 0)], kode="KP-PROMO2", final=False, plan='{"rencana":1}')
    struk(23, "2026-03-12 10:00:00+07", 730, 0, 0, 0, 730, [("K4", 1, 730, None, 0, None, 0)], kode="KP-PROMO2", final=True, plan="null")
    invoice(20, "2026-03-12 10:00:00+07", 800, 0, 800, kode="KP-PROMO2", batal=True)
    # Seri (20 Mei, hari tanpa dokumen lain): empat struk tanpa diskon di tiga cabang (total potongan 0 semua); urutan pertama muncul menurut id struk
    # (Kembar, Kembar, Uji B, Uji A) BUKAN abjad (Kembar, Uji A, Uji B)
    struk(30, "2026-05-20 10:00:00+07", 900, 0, 0, 0, 900, [("S1", 1, 900, None, 0, None, 0)], cab=CAB_K2, voucher="V-B")
    struk(31, "2026-05-20 11:00:00+07", 900, 0, 0, 0, 900, [("S2", 1, 900, None, 0, None, 0)], cab=CAB_K1, voucher="V-B")
    struk(32, "2026-05-20 12:00:00+07", 900, 0, 0, 0, 900, [("S3", 1, 900, None, 0, None, 0)], cab=CAB_B, voucher="V-B")
    struk(33, "2026-05-20 13:00:00+07", 900, 0, 0, 0, 900, [("S4", 1, 900, None, 0, None, 0)], cab=CAB_A, voucher="V-B")
    # 21 Mei: satu struk dengan DUA promo yang urutan simpannya (letak di tabel) berlawanan dengan urutan id item: promo Delta (id item ffff) disimpan dulu, Echo (id 0000) sesudahnya;
    # urutan pertama muncul = urutan simpan. Struk kedua: potongan promo NEGATIF dihitung apa adanya di jumlah promo (diskon item tetap dipagari 0).
    struk(40, "2026-05-21 10:00:00+07", 2000, 500, 0, 0, 1500, [("P-d", 1, 1000, None, 0, PROMO[3], 200, "ffffffff-0000-4000-8000-000000000001"), ("P-e", 1, 1000, None, 0, PROMO[4], 300, "00000000-0000-4000-8000-000000000002")])
    struk(41, "2026-05-21 11:00:00+07", 1000, 0, 0, 0, 1000, [("Neg", 1, 1000, None, 0, PROMO[2], -100)])
    # 22 Mei: invoice klinik pembawa kode pada kunjungan TANPA cabang (hanya yang boleh membaca kunjungan tanpa cabang), dan invoice dengan kode kosong (diabaikan)
    invoice(40, "2026-05-22 10:00:00+07", 1000, 0, 1000, kode="KP-VOUCHER", cab=None)
    invoice(41, "2026-05-22 11:00:00+07", 1000, 0, 1000, kode="")


def sesi(u, header):
    s = "begin; set local role authenticated;\n"
    if u is not None:
        s += f"select set_config('request.jwt.claim.sub', '{u}', true);\n"
    if header is not None:
        s += f"select set_config('request.headers', {q(header)}, true);\n"
    return s


def jl(teks):
    return json.loads(teks, parse_float=Decimal, parse_int=Decimal)


def batas(dari, sampai):
    return f"{dari}T00:00:00+07:00", f"{sampai}T23:59:59+07:00"


def lewat_rpc(pg, u, header, k, fn="laporan_promo_diskon"):
    mulai, akhir = batas(*k)
    out = pg.sql(sesi(u, header) + f"select public.{fn}({q(mulai)}::timestamptz, {q(akhir)}::timestamptz);\ncommit;")
    return jl(out.splitlines()[-1])


# ---------------------------------------------------------------------------------------------------- referensi (cerminan TypeScript LAMA)
# Persis yang diunduh halaman lama: kolom + embed yang sama, lewat RLS pemanggil; periode disaring di query seperti halaman lama.
def mentah_sql(k):
    mulai, akhir = batas(*k)
    br = "(select jsonb_build_object('name', b.name) from public.branches b where b.id = {x})"
    items = ("(select coalesce(jsonb_agg(jsonb_build_object('qty',i.qty,'harga',i.harga,'item_discount_type',i.item_discount_type,'item_discount_value',i.item_discount_value,"
             "'promo_id',i.promo_id,'promo_discount',i.promo_discount) order by i.ctid), '[]'::jsonb) from public.sale_items i where i.sale_id = s.id)")
    vis = ("(select jsonb_build_object('branch_id', vv.branch_id, 'branches', (select jsonb_build_object('name', b.name) from public.branches b where b.id = vv.branch_id)) "
           "from public.visits vv where vv.id = i.visit_id)")

    def s_cols(extra):
        return (f"'id',s.id,'total',s.total,'discount',s.discount,'diskon_kategori',s.diskon_kategori,'poin_digunakan',s.poin_digunakan,'created_at',s.created_at,"
                f"'payment_plan',s.payment_plan,'payments_finalized_at',s.payments_finalized_at,'voided_at',s.voided_at,'branches',{br.format(x='s.branch_id')},'sale_items',{items}{extra}")
    return f"""select jsonb_build_object(
 'sales', (select coalesce(jsonb_agg(jsonb_build_object({s_cols(",'subtotal',s.subtotal,'voucher_code',s.voucher_code,'branch_id',s.branch_id")}) order by s.id), '[]'::jsonb)
           from public.sales s where s.created_at >= {q(mulai)} and s.created_at <= {q(akhir)}),
 'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'total',i.total,'subtotal',i.subtotal,'discount',i.discount,'voucher_code',i.voucher_code,'created_at',i.created_at,'visits',{vis}) order by i.id), '[]'::jsonb)
           from public.invoices i where i.voided_at is null and i.created_at >= {q(mulai)} and i.created_at <= {q(akhir)}),
 'ksales', (select coalesce(jsonb_agg(jsonb_build_object({s_cols(",'campaign_code',s.campaign_code")}) order by s.id), '[]'::jsonb) from public.sales s where s.campaign_code is not null),
 'kinvoices', (select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'total',i.total,'discount',i.discount,'created_at',i.created_at,'campaign_code',i.campaign_code,'voided_at',i.voided_at,'visits',{vis}) order by i.id), '[]'::jsonb)
           from public.invoices i where i.campaign_code is not null),
 'kode', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'voucher_id',voucher_id,'promo_id',promo_id,'max_uses',max_uses,'is_active',is_active,'note',note) order by id), '[]'::jsonb) from public.campaign_codes)
);"""


_cache = {}


def baca_mentah(pg, u, header, k):
    kunci = (u, header, k)
    if kunci not in _cache:
        out = pg.sql(sesi(u, header) + mentah_sql(k) + "\ncommit;")
        _cache[kunci] = jl(out.splitlines()[-1])
    return _cache[kunci]


def waktu(s):
    return datetime.fromisoformat(s)


def ms(s):
    """Date.parse di JavaScript: milidetik, bagian di bawahnya dibuang."""
    d = waktu(s)
    return d.replace(microsecond=d.microsecond // 1000 * 1000)


def tgl_wib(s):
    return waktu(s).astimezone(WIB).date().isoformat()


def selesai(s):
    """isCompletedSale: tidak batal dan (tanpa rencana pembayaran atau sudah final). JSON null = tanpa rencana."""
    return s["voided_at"] is None and (s["payment_plan"] is None or s["payments_finalized_at"] is not None)


def nz(x):
    return Decimal(0) if x is None else Decimal(x)


def diskon_baris(l):
    """lineDiscount (pos-calc.ts)."""
    qty, harga = nz(l["qty"]), nz(l["harga"])
    gross = qty * harga
    val = nz(l["item_discount_value"])
    manual = (gross * val / 100).quantize(Decimal(1), rounding=ROUND_HALF_UP) if l["item_discount_type"] == "percent" else val
    raw = manual if manual > 0 else max(Decimal(0), nz(l["promo_discount"]))
    return min(max(Decimal(0), raw), gross)


def diskon_sale(s):
    """diskonSale (laporan-kampanye.ts)."""
    item = sum((diskon_baris(l) for l in (s["sale_items"] or [])), Decimal(0))
    golongan, poin = nz(s["diskon_kategori"]), nz(s["poin_digunakan"])
    lain = max(Decimal(0), nz(s["discount"]) - item - poin)
    return item, golongan, poin, lain


def nama_cabang(rel):
    return (rel or {}).get("name") if (rel or {}).get("name") is not None else "—"


def lama_diskon(m):
    """Agregasi halaman lama (page.tsx sebelum perubahan), baris demi baris."""
    sales = [s for s in m["sales"] if selesai(s)]
    per, vouchers, promo = {}, {}, {}
    tercatat = Decimal(0)
    for s in sales:
        cab = nama_cabang(s["branches"])
        row = per.setdefault(cab, {"cabang": cab, "branch_id": s["branch_id"], "kotor": Decimal(0), "item": Decimal(0), "golongan": Decimal(0), "poin": Decimal(0),
                                   "lain": Decimal(0), "total": Decimal(0), "omzet": Decimal(0), "trx": 0})
        item, gol, poin, lain = diskon_sale(s)
        row["kotor"] += nz(s["subtotal"]); row["item"] += item; row["golongan"] += gol; row["poin"] += poin; row["lain"] += lain
        row["total"] += item + gol + poin + lain; row["omzet"] += nz(s["total"]); row["trx"] += 1
        for l in s["sale_items"] or []:
            nilai = nz(l["promo_discount"])
            tercatat += nilai
            if not l["promo_id"]:
                continue
            c = promo.setdefault(l["promo_id"], {"id": l["promo_id"], "baris": 0, "potongan": Decimal(0), "nilai_baris": Decimal(0)})
            c["baris"] += 1; c["potongan"] += nilai; c["nilai_baris"] += nz(l["qty"]) * nz(l["harga"])
        if s["voucher_code"]:
            v = vouchers.setdefault(s["voucher_code"], {"kode": s["voucher_code"], "trx": 0, "nilai": Decimal(0), "cabang": []})
            v["trx"] += 1; v["nilai"] += nz(s["total"])
            if cab not in v["cabang"]:
                v["cabang"].append(cab)
    for i in m["invoices"]:
        vis = i["visits"] or {}
        cab = nama_cabang(vis.get("branches"))
        row = per.setdefault(cab, {"cabang": cab, "branch_id": vis.get("branch_id"), "kotor": Decimal(0), "item": Decimal(0), "golongan": Decimal(0), "poin": Decimal(0),
                                   "lain": Decimal(0), "total": Decimal(0), "omzet": Decimal(0), "trx": 0})
        d = nz(i["discount"])
        row["kotor"] += nz(i["subtotal"]); row["lain"] += d; row["total"] += d; row["omzet"] += nz(i["total"]); row["trx"] += 1
        if i["voucher_code"]:
            v = vouchers.setdefault(i["voucher_code"], {"kode": i["voucher_code"], "trx": 0, "nilai": Decimal(0), "cabang": []})
            v["trx"] += 1; v["nilai"] += nz(i["total"])
            if cab not in v["cabang"]:
                v["cabang"].append(cab)
    terlama = min((tgl_wib(s["created_at"]) for s in sales), default=None)
    return {
        "sales_n": len(sales), "invoices_n": len(m["invoices"]), "struk_terlama": terlama, "promo_tercatat": tercatat,
        "cabang": sorted(per.values(), key=lambda r: -r["total"]),   # sort stabil = urutan pertama muncul untuk seri
        "voucher": list(vouchers.values()), "promo": list(promo.values()),
    }


def lama_kampanye(m, k):
    """kumpulKampanye (laporan-kampanye.ts): penjumlah per kode, seumur hidup + rentang (Date.parse = milidetik)."""
    mulai, akhir = batas(*k)
    t0, t1 = waktu(mulai), waktu(akhir)
    tujuan = {c["code"]: c["promo_id"] for c in m["kode"] if c["promo_id"]}
    acc = {}

    def ambil(code):
        return acc.setdefault(code, {"code": code, "semua": 0, "pos": 0, "klinik": 0, "tidak": 0, "omzet_pos": Decimal(0), "omzet_klinik": Decimal(0), "promo_pos": Decimal(0), "diskon": Decimal(0), "cabang": {}})
    for s in m["ksales"]:
        if not s["campaign_code"]:
            continue
        a = ambil(s["campaign_code"])
        hitung = selesai(s) and s["payments_finalized_at"] is not None
        if hitung:
            a["semua"] += 1
        if not (t0 <= ms(s["created_at"]) <= t1):
            continue
        if not hitung:
            a["tidak"] += 1
            continue
        a["pos"] += 1
        a["omzet_pos"] += nz(s["total"])
        it, gol, poin, lain = diskon_sale(s)
        a["diskon"] += it + gol + poin + lain
        pid = tujuan.get(s["campaign_code"])
        if pid:
            a["promo_pos"] += sum((nz(l["promo_discount"]) for l in s["sale_items"] or [] if l["promo_id"] == pid), Decimal(0))
        nm = nama_cabang(s["branches"])
        a["cabang"][nm] = a["cabang"].get(nm, 0) + 1
    for i in m["kinvoices"]:
        if not i["campaign_code"]:
            continue
        a = ambil(i["campaign_code"])
        hitung = i["voided_at"] is None
        if hitung:
            a["semua"] += 1
        if not (t0 <= ms(i["created_at"]) <= t1):
            continue
        if not hitung:
            a["tidak"] += 1
            continue
        a["klinik"] += 1
        a["omzet_klinik"] += nz(i["total"])
        a["diskon"] += nz(i["discount"])
        nm = nama_cabang((i["visits"] or {}).get("branches"))
        a["cabang"][nm] = a["cabang"].get(nm, 0) + 1
    return sorted(({**a, "cabang": sorted(({"nama": n, "n": c} for n, c in a["cabang"].items()), key=lambda x: (-x["n"], x["nama"]))} for a in acc.values()), key=lambda a: a["code"])


def baru_diskon(h):
    return {
        "sales_n": int(h["sales_n"]), "invoices_n": int(h["invoices_n"]), "struk_terlama": h["struk_terlama"], "promo_tercatat": Decimal(str(h["promo_tercatat"])),
        "cabang": [{**{k: Decimal(str(v)) for k, v in c.items() if k not in ("cabang", "branch_id", "trx")}, "cabang": c["cabang"], "branch_id": c["branch_id"], "trx": int(c["trx"])} for c in h["cabang"]],
        "voucher": [{"kode": v["kode"], "trx": int(v["trx"]), "nilai": Decimal(str(v["nilai"])), "cabang": v["cabang"]} for v in h["voucher"]],
        "promo": [{"id": p["id"], "baris": int(p["baris"]), "potongan": Decimal(str(p["potongan"])), "nilai_baris": Decimal(str(p["nilai_baris"]))} for p in h["promo"]],
    }


def baru_kampanye(h):
    """Urutan fungsi dipertahankan (harus menurut kode, seperti cerminan)."""
    return [{**{k: (Decimal(str(v)) if k in ("omzet_pos", "omzet_klinik", "promo_pos", "diskon") else int(v)) for k, v in a.items() if k not in ("code", "cabang")},
             "code": a["code"], "cabang": [{"nama": c["nama"], "n": int(c["n"])} for c in a["cabang"]]} for a in h]


def norm(o):
    """Bandingkan nilai Decimal sebagai angka (6.00 == 6)."""
    if isinstance(o, Decimal):
        return str(o.normalize()) if o != 0 else "0"
    if isinstance(o, dict):
        return {k: norm(v) for k, v in o.items()}
    if isinstance(o, list):
        return [norm(v) for v in o]
    return o


def cocok(pg, u, header, k, n=None):
    """(kosong?, beda: daftar bagian yang berbeda)"""
    m = baca_mentah(pg, u, header, k)
    out = pg.sql(sesi(u, header)
                 + f"select public.laporan_promo_diskon({q(batas(*k)[0])}::timestamptz, {q(batas(*k)[1])}::timestamptz);\n"
                 + f"select public.laporan_promo_kampanye({q(batas(*k)[0])}::timestamptz, {q(batas(*k)[1])}::timestamptz);\ncommit;").splitlines()
    sel = [l for l in out if l.startswith("{") or l.startswith("[")]
    d, kp = baru_diskon(jl(sel[-2])), baru_kampanye(jl(sel[-1]))
    od, ok = lama_diskon(m), lama_kampanye(m, k)
    beda = []
    if norm(d) != norm(od):
        beda += [key for key in od if norm(d[key]) != norm(od[key])]
    if norm(kp) != norm(ok):
        beda.append("kampanye")
    return (d["sales_n"] + d["invoices_n"] == 0 and not kp), beda, d, kp


def matriks(pg, personas, berhenti_pertama=False, kasus=KASUS):
    total, kosong, beda_isi, beda = 0, 0, set(), []
    for n, header, k in itertools.product(personas, HEADER, kasus):
        u = PENGGUNA[n][0]
        total += 1
        kos, b, d, kp = cocok(pg, u, header, k)
        if kos:
            kosong += 1
        else:
            beda_isi.add(json.dumps([d, kp], default=str, sort_keys=True))
        if b:
            beda.append((n, header, k, b))
            if berhenti_pertama:
                return total, kosong, beda_isi, beda
    return total, kosong, beda_isi, beda


def daftar_mutan(asli):
    """Mutan fungsi (nama -> daftar (jangkar, pengganti[, jumlah]))."""
    L = "      and s.branch_id = any (v_boleh)\n      and s.voided_at is null\n"
    plan = "      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)\n"
    manual2 = "case when manual > 0 then manual else greatest(0, pd) end"
    mutan = {
        # --- laporan_promo_diskon: definisi dokumen
        "rencana pembayaran belum final ikut": [(plan, "")],
        "json null dianggap rencana": [("s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or", "s.payment_plan is null or")],
        "struk batal ikut": [(L, "      and s.branch_id = any (v_boleh)\n")],
        "invoice batal ikut": [("    where i.voided_at is null\n      and i.created_at >= p_mulai", "    where true\n      and i.created_at >= p_mulai")],
        "awal rentang struk eksklusif": [("where s.created_at >= p_mulai and s.created_at <= p_akhir", "where s.created_at > p_mulai and s.created_at <= p_akhir")],
        "akhir rentang struk eksklusif": [("where s.created_at >= p_mulai and s.created_at <= p_akhir", "where s.created_at >= p_mulai and s.created_at < p_akhir")],
        "akhir rentang struk sampai akhir hari penuh": [("where s.created_at >= p_mulai and s.created_at <= p_akhir", "where s.created_at >= p_mulai and s.created_at < p_akhir + interval '1 second'")],
        "awal rentang invoice eksklusif": [("and i.created_at >= p_mulai and i.created_at <= p_akhir\n      and (v.branch_id", "and i.created_at > p_mulai and i.created_at <= p_akhir\n      and (v.branch_id")],
        "akhir rentang invoice eksklusif": [("and i.created_at >= p_mulai and i.created_at <= p_akhir\n      and (v.branch_id", "and i.created_at >= p_mulai and i.created_at < p_akhir\n      and (v.branch_id")],
        "tanpa pagar cabang struk": [(L, "      and s.voided_at is null\n")],
        "tanpa pagar cabang invoice": [("      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))\n  ), docs", "      and true\n  ), docs")],
        "invoice tanpa cabang selalu boleh": [("(v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))\n  ), docs", "(v.branch_id = any (v_boleh) or (v.branch_id is null))\n  ), docs")],
        "invoice tanpa cabang tidak pernah": [("(v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))\n  ), docs", "(v.branch_id = any (v_boleh))\n  ), docs")],
        # --- rumus diskon per struk (dua fungsi memakai rumus yang sama: dua jangkar diganti bersama)
        "diskon manual tidak menang atas promo": [(manual2, "case when pd > 0 then greatest(0, pd) else manual end", 2)],
        "diskon manual dan promo ditumpuk": [(manual2, "manual + greatest(0, pd)", 2)],
        "persen dibulatkan ke bawah": [("then round(coalesce(si.qty, 0) * coalesce(si.harga, 0) * coalesce(si.item_discount_value, 0) / 100, 0)", "then trunc(coalesce(si.qty, 0) * coalesce(si.harga, 0) * coalesce(si.item_discount_value, 0) / 100, 0)", 2)],
        "persen tanpa pembulatan": [("then round(coalesce(si.qty, 0) * coalesce(si.harga, 0) * coalesce(si.item_discount_value, 0) / 100, 0)", "then coalesce(si.qty, 0) * coalesce(si.harga, 0) * coalesce(si.item_discount_value, 0) / 100", 2)],
        "tanpa tipe nilai diabaikan": [("                else coalesce(si.item_discount_value, 0) end as manual", "                when si.item_discount_type = 'nominal' then coalesce(si.item_discount_value, 0) else 0 end as manual", 2)],
        "diskon item tidak dipagari harga kotor": [("least(greatest(0, case when manual > 0 then manual else greatest(0, pd) end), gross)", "greatest(0, case when manual > 0 then manual else greatest(0, pd) end)", 2)],
        "diskon item boleh negatif": [("least(greatest(0, case when manual > 0 then manual else greatest(0, pd) end), gross)", "least(case when manual > 0 then manual else greatest(0, pd) end, gross)", 2)],
        "promo negatif dipagari 0 dihapus": [("else greatest(0, pd) end", "else pd end", 2)],
        "persen memakai nilai tanpa pembagi 100": [("* coalesce(si.item_discount_value, 0) / 100, 0)", "* coalesce(si.item_discount_value, 0) / 10, 0)", 2)],
        "diskon item dari qty saja": [("coalesce(si.qty, 0) * coalesce(si.harga, 0) as gross,", "coalesce(si.qty, 0) as gross,", 2)],
        "lain tanpa mengurangi item": [("greatest(0, coalesce(s0.discount, 0) - coalesce(isum.item, 0) - coalesce(s0.poin_digunakan, 0)) as lain", "greatest(0, coalesce(s0.discount, 0) - coalesce(s0.poin_digunakan, 0)) as lain")],
        "lain tanpa mengurangi poin": [("greatest(0, coalesce(s0.discount, 0) - coalesce(isum.item, 0) - coalesce(s0.poin_digunakan, 0)) as lain", "greatest(0, coalesce(s0.discount, 0) - coalesce(isum.item, 0)) as lain")],
        "lain boleh negatif": [("greatest(0, coalesce(s0.discount, 0) - coalesce(isum.item, 0) - coalesce(s0.poin_digunakan, 0)) as lain", "(coalesce(s0.discount, 0) - coalesce(isum.item, 0) - coalesce(s0.poin_digunakan, 0)) as lain")],
        "golongan tidak ikut total potongan": [("sum(d.item + d.golongan + d.poin + d.lain) as total", "sum(d.item + d.poin + d.lain) as total")],
        "poin tidak ikut total potongan": [("sum(d.item + d.golongan + d.poin + d.lain) as total", "sum(d.item + d.golongan + d.lain) as total")],
        "kotor dari total": [("coalesce(s0.subtotal, 0) as kotor,", "coalesce(s0.total, 0) as kotor,")],
        "omzet struk dari subtotal": [("coalesce(s0.total, 0) as omzet,\n             s0.voucher_code", "coalesce(s0.subtotal, 0) as omzet,\n             s0.voucher_code")],
        "diskon invoice tidak masuk lain": [("coalesce(i0.subtotal, 0), 0, 0, 0,\n             coalesce(i0.discount, 0),", "coalesce(i0.subtotal, 0), 0, 0, 0,\n             0,")],
        "omzet invoice dari subtotal": [("coalesce(i0.total, 0),\n             i0.voucher_code", "coalesce(i0.subtotal, 0),\n             i0.voucher_code")],
        "kotor invoice nol": [("coalesce(i0.subtotal, 0), 0, 0, 0,", "0, 0, 0, 0,")],
        "tanpa struk di per cabang": [("      from s0\n      left join isum on isum.sale_id = s0.id\n      left join public.branches b on b.id = s0.branch_id\n      union all", "      from s0\n      left join isum on isum.sale_id = s0.id\n      left join public.branches b on b.id = s0.branch_id\n      where false\n      union all")],
        "tanpa invoice di per cabang": [("      from i0\n      left join public.branches b on b.id = i0.branch_id\n    ) x", "      from i0\n      left join public.branches b on b.id = i0.branch_id\n      where false\n    ) x")],
        "kelompok per id cabang bukan nama": [("    group by d.nama\n  ), vp as", "    group by d.nama, d.branch_id\n  ), vp as")],
        "cabang urut potongan naik": [("order by c.total desc, c.rn0)", "order by c.total asc, c.rn0)")],
        "cabang seri diurut nama": [("order by c.total desc, c.rn0)", "order by c.total desc, c.nama)")],
        "cabang seri urutan id acak terbalik": [("order by c.total desc, c.rn0)", "order by c.total desc, c.rn0 desc)")],
        "cabang tanpa nama bukan strip": [("coalesce(b.name, '—') as nama,\n             coalesce(s0.subtotal", "coalesce(b.name, 'Tanpa nama') as nama,\n             coalesce(s0.subtotal")],
        "cabang invoice tanpa nama bukan strip": [("coalesce(b.name, '—'),\n             coalesce(i0.subtotal", "coalesce(b.name, 'Tanpa nama'),\n             coalesce(i0.subtotal")],
        "branch_id baris cabang dari baris terakhir": [("(array_agg(d.branch_id order by d.rn))[1]", "(array_agg(d.branch_id order by d.rn desc))[1]")],
        "urutan struk menurut id terbalik": [("row_number() over (order by x.src, x.id) as rn", "row_number() over (order by x.src, x.id desc) as rn")],
        "urutan invoice sebelum struk": [("row_number() over (order by x.src, x.id) as rn", "row_number() over (order by x.src desc, x.id) as rn")],
        # --- voucher
        "voucher kosong ikut": [("    where d.voucher_code is not null and d.voucher_code <> ''\n    group by d.voucher_code\n  ), vc as", "    where d.voucher_code is not null\n    group by d.voucher_code\n  ), vc as")],
        "voucher nilai = jumlah transaksi": [("sum(d.omzet) as nilai, min(d.rn) as rn0", "count(*) as nilai, min(d.rn) as rn0")],
        "voucher hanya struk": [("    where d.voucher_code is not null and d.voucher_code <> ''\n    group by d.voucher_code\n  ), vc as", "    where d.voucher_code is not null and d.voucher_code <> '' and d.src = 0\n    group by d.voucher_code\n  ), vc as")],
        "voucher cabang diurut nama": [("order by v.rn) from vc v", "order by v.nama) from vc v")],
        "voucher urut kode": [("order by p.rn0) from vp p", "order by p.kode) from vp p")],
        "voucher trx menghitung cabang": [("select d.voucher_code as kode, count(*) as trx,", "select d.voucher_code as kode, count(distinct d.nama) as trx,")],
        # --- promo otomatis
        "promo baris tanpa promo_id ikut": [("    where t.promo_id is not null\n", "    where true\n")],
        "promo nilai baris dari potongan": [("sum(t.gross) as nilai_baris", "sum(t.pd) as nilai_baris")],
        "promo potongan dari diskon item": [("sum(t.pd) as potongan", "sum(t.disc) as potongan")],
        "promo tercatat hanya baris ber-promo": [("coalesce((select sum(pd) from itd), 0)", "coalesce((select sum(pd) from itd where promo_id is not null), 0)")],
        "promo urut id": [("order by q.urut0) from pp q", "order by q.promo_id) from pp q")],
        "promo urut terbalik": [("order by q.urut0) from pp q", "order by q.urut0 desc) from pp q")],
        "promo urut letak simpan diganti id item": [("order by itd.sale_id, itd.tid) as urut", "order by itd.sale_id, itd.id) as urut")],
        "struk terlama = terbaru": [("select to_char(min(created_at) at time zone", "select to_char(max(created_at) at time zone")],
        "struk terlama menurut UTC": [("at time zone 'Asia/Jakarta', 'YYYY-MM-DD') from s0", "at time zone 'UTC', 'YYYY-MM-DD') from s0")],
        "jumlah struk dari invoice": [("'sales_n', (select count(*) from s0)", "'sales_n', (select count(*) from i0)")],
        "jumlah invoice dari struk": [("'invoices_n', (select count(*) from i0)", "'invoices_n', (select count(*) from s0)")],
        # --- laporan_promo_kampanye
        "kampanye struk belum final dihitung": [("(s.voided_at is null and s.payments_finalized_at is not null) as hitung", "(s.voided_at is null) as hitung")],
        "kampanye struk batal dihitung": [("(s.voided_at is null and s.payments_finalized_at is not null) as hitung", "(s.payments_finalized_at is not null) as hitung")],
        "kampanye invoice batal dihitung": [("'klinik', (i.voided_at is null),", "'klinik', true,")],
        "kampanye rentang tanpa milidetik struk": [("date_trunc('milliseconds', s.created_at) >= p_mulai and date_trunc('milliseconds', s.created_at) <= p_akhir", "s.created_at >= p_mulai and s.created_at <= p_akhir")],
        "kampanye rentang tanpa milidetik invoice": [("date_trunc('milliseconds', i.created_at) >= p_mulai and date_trunc('milliseconds', i.created_at) <= p_akhir", "i.created_at >= p_mulai and i.created_at <= p_akhir")],
        "kampanye awal rentang eksklusif": [("date_trunc('milliseconds', s.created_at) >= p_mulai", "date_trunc('milliseconds', s.created_at) > p_mulai")],
        "kampanye akhir rentang eksklusif": [("date_trunc('milliseconds', i.created_at) <= p_akhir", "date_trunc('milliseconds', i.created_at) < p_akhir")],
        "kampanye kuota hanya di rentang": [("count(*) filter (where d.hitung) as semua", "count(*) filter (where d.hitung and d.dalam) as semua")],
        "kampanye tidak dihitung di luar rentang": [("count(*) filter (where d.dalam and not d.hitung) as tidak", "count(*) filter (where not d.hitung) as tidak")],
        "kampanye pos di luar rentang ikut": [("count(*) filter (where d.hitung and d.dalam and d.jenis = 'pos') as pos", "count(*) filter (where d.hitung and d.jenis = 'pos') as pos")],
        "kampanye klinik di luar rentang ikut": [("count(*) filter (where d.hitung and d.dalam and d.jenis = 'klinik') as klinik", "count(*) filter (where d.hitung and d.jenis = 'klinik') as klinik")],
        "kampanye omzet pos termasuk klinik": [("sum(d.omzet) filter (where d.hitung and d.dalam and d.jenis = 'pos'), 0) as omzet_pos", "sum(d.omzet) filter (where d.hitung and d.dalam), 0) as omzet_pos")],
        "kampanye omzet klinik termasuk batal": [("sum(d.omzet) filter (where d.hitung and d.dalam and d.jenis = 'klinik'), 0) as omzet_klinik", "sum(d.omzet) filter (where d.dalam and d.jenis = 'klinik'), 0) as omzet_klinik")],
        "kampanye promo pos semua promo": [("join itd on itd.sale_id = s0.id and itd.promo_id = kd.promo_id", "join itd on itd.sale_id = s0.id")],
        "kampanye promo pos termasuk klinik": [("sum(d.promo_pos) filter (where d.hitung and d.dalam and d.jenis = 'pos'), 0) as promo_pos", "sum(d.promo_pos) filter (where d.hitung and d.dalam), 0) as promo_pos")],
        "kampanye diskon tanpa golongan": [("coalesce(isum.item, 0) + coalesce(s0.diskon_kategori, 0) + coalesce(s0.poin_digunakan, 0)", "coalesce(isum.item, 0) + coalesce(s0.poin_digunakan, 0)")],
        "kampanye diskon tanpa poin": [("coalesce(isum.item, 0) + coalesce(s0.diskon_kategori, 0) + coalesce(s0.poin_digunakan, 0)", "coalesce(isum.item, 0) + coalesce(s0.diskon_kategori, 0)")],
        "kampanye diskon tanpa lain": [("             + greatest(0, coalesce(s0.discount, 0) - coalesce(isum.item, 0) - coalesce(s0.poin_digunakan, 0)) as diskon,", "             as diskon,")],
        "kampanye diskon invoice nol": [("coalesce(i.total, 0), coalesce(i.discount, 0), 0,", "coalesce(i.total, 0), 0, 0,")],
        "kampanye diskon termasuk yang di luar rentang": [("sum(d.diskon) filter (where d.hitung and d.dalam), 0) as diskon", "sum(d.diskon) filter (where d.hitung), 0) as diskon")],
        "kampanye diskon item hanya di rentang dihapus": [("join s0 on s0.id = si.sale_id and s0.hitung and s0.dalam", "join s0 on s0.id = si.sale_id")],
        "kampanye cabang termasuk tidak dihitung": [("    where d.hitung and d.dalam\n    group by d.code, d.nama", "    where d.dalam\n    group by d.code, d.nama")],
        "kampanye tanpa pagar cabang struk": [("      and s.branch_id = any (v_boleh)\n  ), it as", "      and true\n  ), it as")],
        "kampanye tanpa pagar cabang invoice": [("      and (v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))\n  ), per_kode", "      and true\n  ), per_kode")],
        "kampanye invoice tanpa cabang selalu boleh": [("(v.branch_id = any (v_boleh) or (v.branch_id is null and v_null_ok))\n  ), per_kode", "(v.branch_id = any (v_boleh) or (v.branch_id is null))\n  ), per_kode")],
        "kampanye kode kosong struk ikut": [("where s.campaign_code is not null and s.campaign_code <> ''", "where s.campaign_code is not null")],
        "kampanye kode kosong invoice ikut": [("where i.campaign_code is not null and i.campaign_code <> ''", "where i.campaign_code is not null")],
        "kampanye kode terikat voucher dihitung promo": [("select cc.code, cc.promo_id from public.campaign_codes cc where cc.promo_id is not null", "select cc.code, coalesce(cc.promo_id, cc.voucher_id) as promo_id from public.campaign_codes cc")],
        "kampanye cabang diurut abjad dihapus": [("order by c.n desc, c.nama collate \"C\")", "order by c.nama collate \"C\")")],
        "kampanye urut kode": [("order by k.code collate \"C\"), '[]'::jsonb)", "order by k.semua desc, k.code collate \"C\" desc), '[]'::jsonb)")],
    }
    return mutan


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/opt/data/kamo-pg-harness/bin"))
    ap.add_argument("--json")
    ap.add_argument("--emas")
    ap.add_argument("--tanpa-mutan", action="store_true")
    ap.add_argument("--cek-jangkar", action="store_true", help="hanya periksa jangkar mutan (tiap jangkar tepat sekali / sebanyak yang dinyatakan), tanpa klaster")
    ap.add_argument("--hanya", help="daftar nama mutan dipisah koma (jalankan hanya itu)")
    args = ap.parse_args()
    laporan = {}
    if args.cek_jangkar:
        asli = MIGRASI.read_text()
        salah = []
        for nama, ganti in daftar_mutan(asli).items():
            for g in ganti:
                jml = g[2] if len(g) > 2 else 1
                if asli.count(g[0]) != jml:
                    salah.append((nama, asli.count(g[0]), jml, g[0][:60]))
        print("JANGKAR SALAH:" if salah else "SEMUA JANGKAR TEPAT", *salah, sep="\n  ")
        sys.exit(1 if salah else 0)
    with NativePostgres(args.pg_bin) as pg:
        pg.sql(hris.PLATFORM)
        pg.sql(hris.PERAN)
        semua = sorted(MIGRATIONS.glob("*.sql"))
        assert MIGRASI in semua
        # Hak bawaan seperti Supabase supaya mutan GRANT/REVOKE bermakna.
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
        HARI_TANGAN = ("2026-03-10", "2026-03-10")
        sebelum = baru_diskon(lewat_rpc(pg, OWN, None, HARI_TANGAN))
        sebelum_12 = baru_kampanye(lewat_rpc(pg, OWN, None, ("2026-03-12", "2026-03-12"), "laporan_promo_kampanye"))
        sebelum_12d = baru_diskon(lewat_rpc(pg, OWN, None, ("2026-03-12", "2026-03-12")))
        kasus_tangan(pg)
        sesudah = baru_diskon(lewat_rpc(pg, OWN, None, HARI_TANGAN))
        fx = {t: int(pg.last(f"select count(*) from public.{t};")) for t in ("sales", "sale_items", "invoices", "visits")}

        # B. kesetaraan dengan halaman lama
        total, kosong, beda_isi, beda = matriks(pg, DIBACA)
        assert not beda, f"BEDA dengan halaman lama pada {len(beda)} kombinasi, mis. {beda[:3]}"
        assert 0 < kosong < total and len(beda_isi) > 20, "matriks tidak menguji cukup variasi"
        own_all = baru_diskon(lewat_rpc(pg, OWN, None, KASUS[0]))
        assert own_all["sales_n"] > 100 and own_all["invoices_n"] > 100 and len(own_all["voucher"]) >= 3 and len(own_all["promo"]) >= 4, "fixture kurang variasi"
        assert any(c["cabang"] == "—" for c in own_all["cabang"]), "fixture tanpa invoice kunjungan tanpa cabang"
        assert sum(1 for c in own_all["cabang"] if c["cabang"] == "Cabang Kembar") == 1, "dua cabang bernama sama harus satu baris"
        kamp_all = baru_kampanye(lewat_rpc(pg, OWN, None, KASUS[0], "laporan_promo_kampanye"))
        assert {a["code"] for a in kamp_all} >= {"KP-PROMO", "KP-PROMO2", "KP-VOUCHER", "KP-LAMA"}, "fixture kampanye kurang (kode tanpa master KP-LAMA)"
        assert any(a["tidak"] > 0 for a in kamp_all) and any(a["klinik"] > 0 for a in kamp_all) and any(a["pos"] > 0 for a in kamp_all)
        # kasus tangan, dihitung dengan tangan (selisih sebelum/sesudah pada 10 Mar)
        d = {k: sesudah[k] - sebelum[k] if isinstance(sebelum[k], (int, Decimal)) else None for k in ("sales_n", "invoices_n", "promo_tercatat")}
        assert d["sales_n"] == 3 and d["invoices_n"] == 1 and d["promo_tercatat"] == 700 + 1500 + 40, d

        def sel(a, b, cab):
            ca = {c["cabang"]: c for c in a["cabang"]}
            cb = {c["cabang"]: c for c in b["cabang"]}
            return {k: cb[cab][k] - (ca[cab][k] if cab in ca else 0) for k in ("kotor", "item", "golongan", "poin", "lain", "total", "omzet", "trx")}
        tangan = sel(sebelum, sesudah, "Cabang Uji A")
        # Struk 1: item 4500 (2000 persen + 1500 promo + 1000 dipagari), golongan 300, poin 200, lain 300 => 5300; kotor 26000; omzet 20700
        # Struk 2: item 1 + 3 (bulat: 25x2%=0,5->1; 125x2%=2,5->3) + 70 (tanpa tipe) = 74; golongan/poin 0; discount 0 -> lain 0; kotor 300; omzet 300
        # Struk 3: item 0; poin 300; discount 100 -> lain 0 (bukan -200); total potongan 300; kotor 5000; omzet 4700
        # Invoice 1: diskon 250000 -> lain; kotor 4.5 jt; omzet 4.25 jt
        assert tangan["item"] == 4500 + 74 + 0 and tangan["golongan"] == 300 and tangan["poin"] == 200 + 0 + 300, tangan
        assert tangan["lain"] == 300 + 0 + 0 + 250000, tangan
        assert tangan["total"] == (4500 + 300 + 200 + 300) + 74 + 300 + 250000, tangan
        assert tangan["kotor"] == 26000 + 300 + 5000 + 4_500_000 and tangan["omzet"] == 20700 + 300 + 4700 + 4_250_000 and tangan["trx"] == 4, tangan
        pr = {p["id"]: p for p in sesudah["promo"]}
        assert pr[PROMO[0]]["potongan"] >= 1500 and PROMO[2] in pr and PROMO[1] in pr
        vc = {v["kode"]: v for v in own_all["voucher"]}
        assert vc["V-A"]["trx"] >= 1 and vc["V-B"]["trx"] >= 1 and "ORFAN" in vc and "" not in vc, list(vc)
        # batas waktu 12 Mar (utama: 00:00:00 dan 23:59:59.000 ikut; 23:59:59.5, 23:59:59.000999 dan 13 Mar tidak)
        s12 = baru_diskon(lewat_rpc(pg, OWN, None, ("2026-03-12", "2026-03-12")))
        assert s12["sales_n"] - sebelum_12d["sales_n"] == 4, (s12["sales_n"], sebelum_12d["sales_n"])   # B1, B2, K2 (tanpa rencana, belum final = tetap struk selesai di laporan utama), K4 (json null final)
        assert s12["invoices_n"] - sebelum_12d["invoices_n"] == 1, "invoice 23:59:59 ikut; .5 / .000999 / 13 Mar tidak (invoice batal tidak ikut)"
        k12 = {a["code"]: a for a in baru_kampanye(lewat_rpc(pg, OWN, None, ("2026-03-12", "2026-03-12"), "laporan_promo_kampanye"))}
        k12_0 = {a["code"]: a for a in sebelum_12}
        # kampanye KP-PROMO 12 Mar: B1 00:00, B2 23:59:59, B5 23:59:59.000999 (ikut karena milidetik); B3 (.5) dan B4 (13 Mar) tidak
        assert k12["KP-PROMO"]["pos"] - (k12_0["KP-PROMO"]["pos"] if "KP-PROMO" in k12_0 else 0) == 3
        assert k12["KP-PROMO"]["promo_pos"] - (k12_0["KP-PROMO"]["promo_pos"] if "KP-PROMO" in k12_0 else 0) == 300
        # KP-VOUCHER klinik: 23:59:59 dan 23:59:59.000999 ikut, .5 dan 13 Mar tidak
        assert k12["KP-VOUCHER"]["klinik"] - (k12_0["KP-VOUCHER"]["klinik"] if "KP-VOUCHER" in k12_0 else 0) == 2
        # KP-PROMO2: batal (struk, invoice) dan belum final (dua struk) dihitung "tidak"; JSON null final dihitung
        p2, p2_0 = k12["KP-PROMO2"], k12_0.get("KP-PROMO2", {"pos": 0, "tidak": 0, "semua": 0, "klinik": 0})
        assert p2["pos"] - p2_0["pos"] == 1 and p2["tidak"] - p2_0["tidak"] == 4 and p2["klinik"] - p2_0["klinik"] == 0 and p2["semua"] - p2_0["semua"] == 1, (p2, p2_0)
        # seri: potongan 0 di semua cabang pada 20 Mei -> urutan pertama muncul (id struk), bukan abjad
        s20 = baru_diskon(lewat_rpc(pg, OWN, None, ("2026-05-20", "2026-05-20")))
        assert [c["cabang"] for c in s20["cabang"]] == ["Cabang Kembar", "Cabang Uji B", "Cabang Uji A"], [c["cabang"] for c in s20["cabang"]]
        assert s20["cabang"][0]["trx"] == 2 and all(c["total"] == 0 for c in s20["cabang"])
        assert s20["voucher"] == [{"kode": "V-B", "trx": 4, "nilai": Decimal(3600), "cabang": ["Cabang Kembar", "Cabang Uji B", "Cabang Uji A"]}], s20["voucher"]
        print(f"PASS B: {total} kombinasi (pengguna x header cabang x rentang) identik dengan agregasi halaman lama; {len(beda_isi)} hasil berbeda, {kosong} kosong; fixture {fx}", flush=True)
        laporan["B"] = {"kombinasi": total, "hasil_berbeda": len(beda_isi), "kosong": kosong, **fx}

        if args.emas:
            import gzip
            master = jl(pg.sql("select jsonb_build_object("
                               "'vouchers', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'tipe',tipe,'nilai',nilai,'is_active',is_active,'valid_from',valid_from,'valid_until',valid_until,'max_potongan',max_potongan,'min_belanja',min_belanja,'boleh_gabung_promo',boleh_gabung_promo,'customer_id',customer_id,'category_id',category_id) order by id), '[]'::jsonb) from public.vouchers),"
                               "'promos', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'promo_type',promo_type,'valid_until',valid_until) order by id), '[]'::jsonb) from public.promos),"
                               "'targets', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'periode',periode,'branch_id',branch_id,'basis',basis,'target',target) order by id), '[]'::jsonb) from public.sales_targets where employee_id is null and category_id is null));").splitlines()[-1])
            emas = {"master": master, "kasus": []}
            for n, hi in (("owner", 0), ("admin_umum_a", 0), ("staff_a", 1), ("finance", 2), ("dokter", 0)):
                for k in KASUS:
                    m = baca_mentah(pg, PENGGUNA[n][0], HEADER[hi], k)
                    emas["kasus"].append({"nama": f"{n}|{hi}|{k[0]}..{k[1]}", "dari": k[0], "sampai": k[1], "mentah": m,
                                          "diskon": lewat_rpc(pg, PENGGUNA[n][0], HEADER[hi], k), "kampanye": lewat_rpc(pg, PENGGUNA[n][0], HEADER[hi], k, "laporan_promo_kampanye")})
            isi = json.dumps(emas, default=str, separators=(",", ":")).encode()
            (gzip.open(args.emas, "wb") if args.emas.endswith(".gz") else open(args.emas, "wb")).write(isi)
            print(f"EMAS: {len(emas['kasus'])} kasus -> {args.emas} ({len(isi)} byte mentah)", flush=True)

        # C. pagar
        for fn in ("laporan_promo_diskon", "laporan_promo_kampanye"):
            try:
                pg.sql(f"begin; set local role anon; select public.{fn}(now(), now()); commit;")
                raise AssertionError("anon seharusnya ditolak")
            except RuntimeError as error:
                assert "permission denied" in str(error), str(error)[:300]
            try:
                pg.sql(sesi(PENGGUNA["admin_online"][0], None) + f"select public.{fn}(now(), now());\ncommit;")
                raise AssertionError("Admin Online seharusnya ditolak")
            except RuntimeError as error:
                assert "ADMIN_ONLINE_FUNCTION_DENIED" in str(error), str(error)[:300]
            for arg in ("null, now()", "now(), null"):
                try:
                    pg.sql(sesi(OWN, None) + f"select public.{fn}({arg});\ncommit;")
                    raise AssertionError("rentang kosong seharusnya galat")
                except RuntimeError as error:
                    assert "LAPORAN_PROMO_RENTANG" in str(error), str(error)[:300]
            pg.sql(sesi(OWN, None) + f"set transaction read only;\nselect public.{fn}(now() - interval '1 day', now());\ncommit;")
        for nama, u in (("owner_nonaktif", PENGGUNA["owner_nonaktif"][0]), ("tanpa profil", TANPA_PROFIL)):
            h = baru_diskon(lewat_rpc(pg, u, None, KASUS[0]))
            assert h["sales_n"] + h["invoices_n"] == 0 and not h["cabang"] and not h["voucher"] and not h["promo"], (nama, h["sales_n"])
            assert baru_kampanye(lewat_rpc(pg, u, None, KASUS[0], "laporan_promo_kampanye")) == [], nama
        for fn in (FN_D, FN_K):
            attr = pg.last(f"select prosecdef::text||'|'||provolatile::text||'|'||array_to_string(proconfig,',') from pg_proc where oid='{fn}'::regprocedure;")
            assert attr == 'true|s|search_path=""', attr
            acl = pg.last(f"select coalesce(proacl::text,'') from pg_proc where oid='{fn}'::regprocedure;")
            assert "authenticated=X" in acl and "anon" not in acl and not acl.startswith("=") and ",=X" not in acl, acl
        print("PASS C: anon dan Admin Online ditolak; rentang kosong = 22004; profil nonaktif/tanpa profil = kosong; SECURITY DEFINER, STABLE, search_path kosong; EXECUTE hanya authenticated; jalan di transaksi read-only", flush=True)

        # D. mutan
        asli = MIGRASI.read_text()
        mutan = daftar_mutan(asli)
        if args.hanya:
            dipilih = set(x.strip() for x in args.hanya.split(","))
            mutan = {k: v for k, v in mutan.items() if k in dipilih}
        # Mutan EKUIVALEN (terbukti tak mengubah hasil apa pun yang dapat diamati; bukan celah uji):
        EKUIVALEN = {
            "diskon item boleh negatif": "raw selalu >= 0 (manual > 0 atau greatest(0, pd)), jadi greatest(0, raw) luar redundan",
            "promo negatif dipagari 0 dihapus": "greatest(0, ...) luar di lineDiscount sudah memagari raw negatif jadi 0",
            "cabang tanpa nama bukan strip": "branches.name NOT NULL dan sales.branch_id FK: cabang struk selalu punya nama; kasus tanpa nama hanya invoice (mutan terpisah mati)",
            "kampanye promo pos termasuk klinik": "promo_pos dokumen klinik selalu 0",
            "kampanye diskon item hanya di rentang dihapus": "hanya menghitung item struk di luar rentang/belum final yang tidak pernah dipakai (optimasi)",
            "kampanye kode terikat voucher dihitung promo": "id voucher tak pernah sama dengan promo_id item (tabel berbeda)",
        }
        hidup, kebal, ekuivalen_terbukti = [], {}, []
        for nama, ganti in mutan.items():
            kode = asli
            for g in ganti:
                a, b = g[0], g[1]
                jml = g[2] if len(g) > 2 else 1
                assert asli.count(a) == jml, f"jangkar mutan '{nama}' harus {jml} kali, ada {asli.count(a)} :: {a[:70]!r}"
                kode = kode.replace(a, b)
            assert kode != asli, nama
            if args.tanpa_mutan:
                break
            pg.sql("begin;\n" + kode + "\ncommit;")
            try:
                _, _, _, beda_m = matriks(pg, DIBACA, berhenti_pertama=True)
            except Exception as error:   # mutan yang membuat fungsi galat dihitung MATI (hasilnya jelas salah), tetapi dicatat
                kebal[nama] = "galat: " + str(error)[:120].replace("\n", " ")
                beda_m = [("galat",)]
            if not beda_m and nama not in EKUIVALEN:
                hidup.append(nama)
            elif not beda_m:
                ekuivalen_terbukti.append(nama)
        if not args.tanpa_mutan:
            awal_k = asli.index("create or replace function public.laporan_promo_kampanye")
            akhir_k = asli.index("revoke all on function public.laporan_promo_diskon")
            bagian = {"d": (asli.index("create or replace function public.laporan_promo_diskon"), awal_k), "k": (awal_k, akhir_k)}

            def dalam(f, a, b):
                lo, hi = bagian[f]
                assert asli[lo:hi].count(a) == 1, (f, a, asli[lo:hi].count(a))
                return asli[:lo] + asli[lo:hi].replace(a, b) + asli[hi:]
            deny = "  perform admin_online_private.deny_admin_online();\n"
            cek = ("  if p_mulai is null or p_akhir is null then\n    raise exception 'LAPORAN_PROMO_RENTANG: rentang tanggal wajib diisi' using errcode = '22004';\n  end if;\n")
            sifat = (
                ("tanpa pagar Admin Online diskon", dalam("d", deny, "  null;\n"), "ao_d"),
                ("tanpa pagar Admin Online kampanye", dalam("k", deny, "  null;\n"), "ao_k"),
                ("SECURITY INVOKER diskon", dalam("d", "security definer\n", "security invoker\n"), "attr_d"),
                ("SECURITY INVOKER kampanye", dalam("k", "security definer\n", "security invoker\n"), "attr_k"),
                ("VOLATILE diskon", dalam("d", "stable\nsecurity definer", "volatile\nsecurity definer"), "attr_d"),
                ("VOLATILE kampanye", dalam("k", "stable\nsecurity definer", "volatile\nsecurity definer"), "attr_k"),
                ("search_path bawaan diskon", dalam("d", "set search_path = ''\n", ""), "attr_d"),
                ("search_path bawaan kampanye", dalam("k", "set search_path = ''\n", ""), "attr_k"),
                ("EXECUTE diskon untuk anon", asli.replace("to authenticated;\nrevoke all on function public.laporan_promo_kampanye", "to authenticated, anon;\nrevoke all on function public.laporan_promo_kampanye"), "acl_d"),
                ("EXECUTE kampanye untuk anon", asli[:asli.rindex("to authenticated;")] + "to authenticated, anon;\n", "acl_k"),
                ("rentang kosong tidak galat diskon", dalam("d", cek, ""), "rentang_d"),
                ("rentang kosong tidak galat kampanye", dalam("k", cek, ""), "rentang_k"),
            )
            for nama, kode, tes in sifat:
                if args.hanya and nama not in set(x.strip() for x in args.hanya.split(",")):
                    continue
                assert kode != asli, nama
                pg.sql("begin;\n" + kode + "\ncommit;")
                mati = False
                if tes.startswith("ao"):
                    fn = "laporan_promo_diskon" if tes == "ao_d" else "laporan_promo_kampanye"
                    try:
                        pg.sql(sesi(PENGGUNA["admin_online"][0], None) + f"select public.{fn}(now(), now());\ncommit;")
                    except RuntimeError as error:
                        mati = False if "ADMIN_ONLINE_FUNCTION_DENIED" in str(error) else True
                    else:
                        mati = True
                elif tes.startswith("attr"):
                    fn = FN_D if tes == "attr_d" else FN_K
                    mati = pg.last(f"select prosecdef::text||'|'||provolatile::text||'|'||coalesce(array_to_string(proconfig,','),'') from pg_proc where oid='{fn}'::regprocedure;") != 'true|s|search_path=""'
                elif tes.startswith("acl"):
                    fn = FN_D if tes == "acl_d" else FN_K
                    mati = "anon" in pg.last(f"select coalesce(proacl::text,'') from pg_proc where oid='{fn}'::regprocedure;")
                else:
                    fn = "laporan_promo_diskon" if tes == "rentang_d" else "laporan_promo_kampanye"
                    try:
                        pg.sql(sesi(OWN, None) + f"select public.{fn}(null, now());\ncommit;")
                    except RuntimeError:
                        mati = False
                    else:
                        mati = True
                if not mati:
                    hidup.append(nama)
        if not args.tanpa_mutan:
            pg.sql("begin;\n" + asli + "\ncommit;")   # pulihkan
            assert not hidup, f"mutan lolos: {hidup}"
            if not args.hanya:
                _, _, _, beda_pulih = matriks(pg, DIBACA[:3])
                assert not beda_pulih
            jumlah = len(mutan) + (0 if args.hanya else 12)
            print(f"PASS D: {jumlah} mutan semuanya ketahuan (matriks B / pagar C); {len(ekuivalen_terbukti)} ekuivalen terbukti (tak terlihat di hasil mana pun); {len(kebal)} di antaranya membuat fungsi galat; fungsi asli dipulihkan dan hijau lagi", flush=True)
            laporan["D"] = {"mutan": jumlah, "hidup": 0, "ekuivalen": ekuivalen_terbukti, "galat": kebal}

        # E. kecepatan
        isi_dokumen(pg, 20000, mulai=10000)
        owner_u = PENGGUNA["owner"][0]
        mulai_s, akhir_s = batas("2026-01-01", "2026-12-31")

        def ukur(sql, kali=2):
            hasil = []
            for _ in range(kali):
                mulai = time.perf_counter()
                pg.sql(sesi(owner_u, None) + sql + "\ncommit;")
                hasil.append(time.perf_counter() - mulai)
            return min(hasil)
        t_d = ukur(f"select public.laporan_promo_diskon({q(mulai_s)}, {q(akhir_s)});")
        t_k = ukur(f"select public.laporan_promo_kampanye({q(mulai_s)}, {q(akhir_s)});")
        t_baca = ukur("select length(m::text) from (" + mentah_sql(("2026-01-01", "2026-12-31")).rstrip(";") + ") t(m);")
        n_baris = {t: int(pg.last(f"select count(*) from public.{t};")) for t in ("sales", "sale_items", "invoices")}
        assert t_d < 8 and t_k < 8, f"terlalu lambat: {t_d:.2f}s {t_k:.2f}s"
        print(f"PASS E: {n_baris}: laporan_promo_diskon {t_d:.2f}s, laporan_promo_kampanye {t_k:.2f}s; membaca baris mentah yang sama saja (sekali, lewat RLS) {t_baca:.2f}s", flush=True)
        laporan["E"] = {**n_baris, "diskon_s": round(t_d, 3), "kampanye_s": round(t_k, 3), "baca_mentah_s": round(t_baca, 3)}
    if args.json:
        Path(args.json).write_text(json.dumps(laporan, indent=1))
    print("SEMUA PASS", flush=True)


if __name__ == "__main__":
    main()
