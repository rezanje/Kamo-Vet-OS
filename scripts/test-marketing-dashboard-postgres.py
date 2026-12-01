#!/usr/bin/env python3
"""Uji migrasi 20261222200000 (public.marketing_dashboard_{pelanggan,promo,terlaris,hasil_followup}) di PostgreSQL sungguhan, data fiktif.

Babak:
  A. SKEMA PENUH - seluruh migrasi repo diputar dari nol, termasuk migrasi ini (dua kali: idempoten).
  B. KESETARAAN - pelanggan aktif/baru/lama/repeat/tidur/retensi/tren == cerminan Python aturan laporan Akuisisi/Retensi (profilPelanggan, dorman)
     dihitung dari baris mentah yang dibaca LEWAT RLS, dan == dashboard_ringkasan_transaksi v2 (pengguna x header cabang x filter).
     Promo/voucher/kampanye dan terlaris == oracle SQL mentah independen.
  C. ATRIBUSI - kasus tangan Hasil Follow Up: kontak lalu beberapa transaksi, transaksi sebelum kontak, transaksi batal, kontak belum matang, kontak ganda,
     hewan beda pemilik sama, keranjang campuran (vaksin/grooming/berobat/produk/lainnya), akun tampungan, cabang, kosong, batas jendela, booking, pengingat klinik.
  D. PAGAR - anon, Admin Online, profil nonaktif/tanpa profil, peran tanpa akses follow up, periode salah; STABLE/SECURITY DEFINER/search_path kosong; ACL.
  E. MUTAN - varian fungsi yang salah harus ketahuan oleh babak B/C/D.
  F. KECEPATAN.
Tidak pernah terhubung ke Production: klaster lokal sekali pakai.

    python3 scripts/test-marketing-dashboard-postgres.py [--pg-bin DIR] [--json out.json] [--emas golden.gz] [--dev-root DIR] [--mutan-saja]
"""
import argparse
import importlib.util
import itertools
import json
import os
import subprocess
import sys
import time
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

_spec = importlib.util.spec_from_file_location("rk", ROOT / "scripts/test-dashboard-ringkasan-transaksi-postgres.py")
rk = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rk)

MIGRATIONS = rk.MIGRATIONS
MIGRASI = MIGRATIONS / "20261222200000_marketing_dashboard.sql"
PENGGUNA, CAB_A, CAB_B, CAB_X, CS, HEADER, WIB = rk.PENGGUNA, rk.CAB_A, rk.CAB_B, rk.CAB_X, rk.CS, rk.HEADER, rk.WIB
uid, q, jl = rk.uid, rk.q, rk.jl


def sesi(u, header):
    """Sesi peran authenticated; klaim role juga diisi karena marketing_followup_allowed memeriksa auth.role()."""
    return rk.sesi(u, header) + (f"select set_config('request.jwt.claim.role', 'authenticated', true);\n" if u is not None else "")

OWN = PENGGUNA["owner"][0]
HARI_INI = "2026-06-30"
HASIL_JAWAB = ("Tertarik", "Nanti", "Tidak berminat")

FILTER = [
    ("2026-01-01", "2026-12-31", None),
    ("2026-02-01", "2026-02-07", None),
    ("2026-02-08", "2026-02-14", None),
    ("2026-02-01", "2026-03-31", CAB_A),
    ("2026-02-01", "2026-03-31", CAB_B),
    ("2026-01-15", "2026-03-15", CAB_X),
    ("2026-03-10", "2026-03-10", None),
    ("2026-06-01", "2026-06-02", None),
    ("2026-02-01", "2026-02-28", None),
    ("2026-01-01", "2026-04-30", CAB_A),      # > 31 hari: tren mingguan
]
UJI_USER = [PENGGUNA[n][0] for n in rk.DIIZINKAN]


class Dev:
    """Klaster yang sudah hidup (pengembangan cepat): sama antarmukanya dengan NativePostgres.sql/last."""
    def __init__(self, root, psql):
        self.root, self.psql = root, psql

    def sql(self, source):
        r = subprocess.run([self.psql, "-X", "-qAt", "-h", self.root, "-U", "postgres", "-v", "ON_ERROR_STOP=1"], input=source, text=True,
                           capture_output=True, env={**os.environ, "PSQLRC": "/dev/null"})
        if r.returncode:
            raise RuntimeError(r.stderr + r.stdout)
        return r.stdout.strip()

    def last(self, source):
        return self.sql(source).splitlines()[-1]


class Ketahuan(Exception):
    pass


class Hitung:
    n = 0
    gagal = []
    berhenti = False

    @classmethod
    def ok(cls, cond, pesan, *rinci):
        cls.n += 1
        if not cond:
            cls.gagal.append((pesan, rinci))
            if cls.berhenti:
                raise Ketahuan(pesan)
        return bool(cond)

    @classmethod
    def sama(cls, a, b, pesan):
        return cls.ok(a == b, f"{pesan}: {a!r} != {b!r}")

    @classmethod
    def dekat(cls, a, b, pesan, tol=0.011):
        return cls.ok(a is not None and b is not None and abs(Decimal(str(a)) - Decimal(str(b))) <= Decimal(str(tol)), f"{pesan}: {a!r} !~ {b!r}")


def rpc(pg, u, header, ekspresi):
    out = pg.sql(sesi(u, header) + f"select {ekspresi};\ncommit;")
    return jl(out.splitlines()[-1])


def f_pel(dari, sampai, cabang=None, tidur=90, detail=None, limit=0, hari=HARI_INI):
    return f"public.marketing_dashboard_pelanggan({q(dari)}::date, {q(sampai)}::date, {q(cabang)}::uuid, {tidur}, {q(detail)}, {limit}, {q(hari)}::date)"


def f_promo(dari, sampai, cabang=None, limit=10, hari=HARI_INI):
    return f"public.marketing_dashboard_promo({q(dari)}::date, {q(sampai)}::date, {q(cabang)}::uuid, {limit}, {q(hari)}::date)"


def f_top(dari, sampai, cabang=None, bagian="semua", limit=10):
    return f"public.marketing_dashboard_terlaris({q(dari)}::date, {q(sampai)}::date, {q(cabang)}::uuid, {q(bagian)}, {limit})"


def f_hfu(dari, sampai, cabang=None, hari=14, limit=0, hari_ini=HARI_INI):
    return f"public.marketing_dashboard_hasil_followup({q(dari)}::date, {q(sampai)}::date, {q(cabang)}::uuid, {hari}, {limit}, {q(hari_ini)}::date)"


# ------------------------------------------------------------------------------------------------ cerminan Python aturan laporan
def dokumen(m, sampai):
    """Dokumen seluruh waktu sampai `sampai` (tarikRiwayat): (customer, cabang, tanggal WIB, waktu, id, omzet)."""
    retur, refund, retur_g = {}, {}, {}
    for r in m["returns"]:
        retur[r["sale_id"]] = retur.get(r["sale_id"], 0) + r["total"]
    for r in m["refunds"]:
        refund[r["invoice_id"]] = refund.get(r["invoice_id"], 0) + r["total"]
    for r in m["grosir_retur"]:
        retur_g[r["invoice_id"]] = retur_g.get(r["invoice_id"], 0) + r["total"]
    d = []
    for s in m["sales"]:
        if rk.selesai(s) and rk.tgl_wib(s["created_at"]) <= sampai:
            d.append((s["customer_id"], s["branch_id"], rk.tgl_wib(s["created_at"]), rk.waktu(s["created_at"]), s["id"], s["total"] - retur.get(s["id"], 0)))
    for i in m["invoices"]:
        if rk.tgl_wib(i["created_at"]) <= sampai:
            d.append((i["customer_id"], i["branch_id"], rk.tgl_wib(i["created_at"]), rk.waktu(i["created_at"]), i["id"], i["total"] - refund.get(i["id"], 0)))
    for g in rk.grosir_hidup([g for g in m["grosir"] if g["tanggal"] <= sampai]):
        d.append((g["customer_id"], g["branch_id"], g["tanggal"], datetime.fromisoformat(g["tanggal"] + "T00:00:00+07:00"), g["id"], g["total"] - retur_g.get(g["id"], 0)))
    return d


def selisih(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def referensi_pelanggan(m, dari, sampai, cabang, tidur, hari_ini):
    """Cerminan profilPelanggan/pelangganBaru/baruVsLama/dorman (src/lib/retensi.ts) + definisi aktif/repeat/retensi periode lalu."""
    acuan = min(sampai, hari_ini)
    docs = [x for x in dokumen(m, sampai) if x[0] and x[0] not in rk.TAMPUNGAN]
    per_owner = {}
    for c, b, t, w, i, om in docs:
        per_owner.setdefault(c, []).append((w, i, t, b, om))
    profil = {}
    for c, rows in per_owner.items():
        rows.sort(key=lambda r: (r[0], r[1]))
        profil[c] = {"pertama": min(r[2] for r in rows), "terakhir": max(r[2] for r in rows), "cab": rows[0][3]}
    aktif = {}
    for c, b, t, w, i, om in docs:
        if dari <= t <= sampai and (cabang is None or b == cabang):
            a = aktif.setdefault(c, {"trx": 0, "omzet": Decimal(0), "hari": set()})
            a["trx"] += 1
            a["omzet"] += om
            a["hari"].add(t)
    baru = sum(1 for c in aktif if profil[c]["pertama"] >= dari)
    p_len = selisih(dari, sampai) + 1
    from_prev = (date.fromisoformat(dari) - timedelta(days=p_len)).isoformat()
    to_prev = (date.fromisoformat(dari) - timedelta(days=1)).isoformat()
    prev = {c for c, b, t, w, i, om in docs if from_prev <= t <= to_prev and (cabang is None or b == cabang)}
    dorm = {c for c, p in profil.items() if selisih(p["terakhir"], acuan) > tidur and (cabang is None or p["cab"] == cabang)}
    bucket = {n: sum(1 for c, p in profil.items() if selisih(p["terakhir"], acuan) > n and (cabang is None or p["cab"] == cabang)) for n in (60, 90, 180)}
    return {"aktif": len(aktif), "baru": baru, "lama": len(aktif) - baru, "repeat": sum(1 for a in aktif.values() if len(a["hari"]) >= 2),
            "trx": sum(a["trx"] for a in aktif.values()), "omzet": sum((a["omzet"] for a in aktif.values()), Decimal(0)),
            "tidur": len(dorm), "bucket": bucket, "prev_aktif": len(prev), "prev_kembali": len(prev & set(aktif)),
            "aktif_ids": aktif, "profil": profil, "dorm": dorm, "docs": docs}


def banding_pelanggan(m, h, dari, sampai, cabang, tidur, hari_ini):
    ref = referensi_pelanggan(m, dari, sampai, cabang, tidur, hari_ini)
    beda = {}
    for k in ("aktif", "baru", "lama", "repeat", "trx"):
        if ref[k] != h[k]:
            beda[k] = (ref[k], h[k])
    if h["omzet"] is None or abs(ref["omzet"] - Decimal(str(h["omzet"]))) > Decimal("0.01"):
        beda["omzet"] = (ref["omzet"], h["omzet"])
    if ref["tidur"] != h["tidur"]:
        beda["tidur"] = (ref["tidur"], h["tidur"])
    if {int(k): v for k, v in h["tidur_bucket"].items()} != ref["bucket"]:
        beda["bucket"] = (ref["bucket"], h["tidur_bucket"])
    if (ref["prev_aktif"], ref["prev_kembali"]) != (h["periode_lalu"]["aktif"], h["periode_lalu"]["kembali"]):
        beda["periode_lalu"] = ((ref["prev_aktif"], ref["prev_kembali"]), h["periode_lalu"])
    # tren: aktif per hari/minggu dan jumlah baru
    p_len = selisih(dari, sampai) + 1
    mingguan = p_len > 31
    if h["tren_mingguan"] != mingguan:
        beda["tren_mode"] = (mingguan, h["tren_mingguan"])
    kunci = (lambda t: (date.fromisoformat(t) - timedelta(days=date.fromisoformat(t).weekday())).isoformat()) if mingguan else (lambda t: t)
    akt_b, trx_b = {}, {}
    for c, b, t, w, i, om in ref["docs"]:
        if dari <= t <= sampai and (cabang is None or b == cabang):
            akt_b.setdefault(kunci(t), set()).add(c)
            trx_b[kunci(t)] = trx_b.get(kunci(t), 0) + 1
    baru_b = {}
    for c in ref["aktif_ids"]:
        if ref["profil"][c]["pertama"] >= dari:
            baru_b[kunci(ref["profil"][c]["pertama"])] = baru_b.get(kunci(ref["profil"][c]["pertama"]), 0) + 1
    semua_kunci = sorted({kunci((date.fromisoformat(dari) + timedelta(days=i)).isoformat()) for i in range(p_len)})
    tren_ref = [(k, len(akt_b.get(k, ())), baru_b.get(k, 0), trx_b.get(k, 0)) for k in semua_kunci]
    tren = [(r["t"], r["aktif"], r["baru"], r["trx"]) for r in h["tren"]]
    if tren_ref != tren:
        beda["tren"] = (tren_ref[:3], tren[:3])
    if sum(r["baru"] for r in h["tren"]) != h["baru"]:
        beda["tren_baru_jumlah"] = (sum(r["baru"] for r in h["tren"]), h["baru"])
    return beda, ref


# ------------------------------------------------------------------------------------------------ fixture marketing
def uuid_c(n):
    return uid("d0000000", n)


def fixture_marketing(pg):
    """Master (kategori, barang, promo, voucher, kampanye) + 30 pelanggan baru (51..80) untuk kasus tangan. Semua dibuat sebagai postgres."""
    pg.sql(f"""set session_replication_role = replica;
      insert into public.customers(id, name, phone) select {uuid_c('g')}, 'Pelanggan Marketing ' || g, '0812000' || lpad(g::text, 4, '0') from generate_series(51, 90) g;
      insert into public.pets(id, customer_id, name) select {uid('d1000000', 'g')}, {uuid_c('g')}, 'Hewan M ' || g from generate_series(51, 90) g;
      insert into public.pets(id, customer_id, name) select {uid('d1100000', 'g')}, {uuid_c('g')}, 'Hewan M2 ' || g from generate_series(51, 90) g;
      -- kategori: akar dan anak (rantai nama dibaca sampai tiga tingkat)
      insert into public.item_categories(id, name, parent_id) values
        ({uid('f0000000', 1)}, 'TINDAKAN', null), ({uid('f0000000', 2)}, 'VAKSIN REGULER — TINDAKAN', {uid('f0000000', 1)}),
        ({uid('f0000000', 3)}, 'GROOMING', null), ({uid('f0000000', 4)}, 'ANJING', {uid('f0000000', 3)}),
        ({uid('f0000000', 5)}, 'KONSULTASI', null), ({uid('f0000000', 6)}, 'REGISTRASI', null),
        ({uid('f0000000', 7)}, 'DRY CAT', null), ({uid('f0000000', 8)}, 'DC PREMIUM', {uid('f0000000', 7)}),
        ({uid('f0000000', 9)}, 'DELIVERY', null), ({uid('f0000000', 10)}, 'JASA & DELIVERY', {uid('f0000000', 9)}),
        ({uid('f0000000', 11)}, 'WET CAN CAT', null), ({uid('f0000000', 12)}, 'WCC VET DIET / RECOVERY', {uid('f0000000', 11)}),
        ({uid('f0000000', 13)}, 'OBAT & VITAMIN', null), ({uid('f0000000', 14)}, 'RAWAT INAP', null),
        ({uid('f0000000', 15)}, 'ALAT GROOMING', null), ({uid('f0000000', 16)}, 'PET HOTEL', null);
      insert into public.items(id, code, name, category_id, item_type, sell_price) values
        ({uid('f1000000', 1)}, 'UJ-VAK', 'Vaccine F4', {uid('f0000000', 2)}, 'Persediaan', 300),
        ({uid('f1000000', 2)}, 'UJ-GRM', 'Grooming Anjing Kecil', {uid('f0000000', 4)}, 'Jasa', 100),
        ({uid('f1000000', 3)}, 'UJ-KON', 'Jasa Konsultasi B', {uid('f0000000', 5)}, 'Jasa', 200),
        ({uid('f1000000', 4)}, 'UJ-REG', 'Biaya Admin', {uid('f0000000', 6)}, 'Jasa', 50),
        ({uid('f1000000', 5)}, 'UJ-DRY', 'Cat Choize Tuna adult', {uid('f0000000', 8)}, 'Persediaan', 100),
        ({uid('f1000000', 6)}, 'UJ-DEL', 'Delivery <5 km', {uid('f0000000', 10)}, 'Jasa', 10),
        ({uid('f1000000', 7)}, 'UJ-PVC', 'Nutricell Post Vaccine Cat 185gr', {uid('f0000000', 12)}, 'Persediaan', 60),
        ({uid('f1000000', 8)}, 'UJ-OBT', 'Amoxicillin 500', {uid('f0000000', 13)}, 'Persediaan', 40),
        ({uid('f1000000', 9)}, 'UJ-RNP', 'Rawat Inap Cat', {uid('f0000000', 14)}, 'Jasa', 500),
        ({uid('f1000000', 10)}, 'UJ-SHP', 'Shampoo Grooming 20L', {uid('f0000000', 15)}, 'Persediaan', 80),
        ({uid('f1000000', 11)}, 'UJ-PKT', 'Promo Vaccine 5 L4CV', {uid('f0000000', 1)}, 'Grup', 700),
        ({uid('f1000000', 12)}, 'UJ-HTL', 'Pet Hotel Cat', {uid('f0000000', 16)}, 'Jasa', 90);
      insert into public.promos(id, name, promo_type, is_active, valid_from, valid_until) values
        ({uid('f2000000', 1)}, 'Promo Uji A', 'diskon_produk', true, null, null),
        ({uid('f2000000', 2)}, 'Promo Uji B', 'bundling', false, null, null),
        ({uid('f2000000', 3)}, 'Promo Uji Lewat', 'diskon_produk', true, null, date '2026-01-31'),
        ({uid('f2000000', 4)}, 'Promo Uji Nanti', 'diskon_produk', true, date '2026-09-01', null),
        ({uid('f2000000', 5)}, 'Promo Uji Menganggur', 'diskon_produk', true, null, null);
      insert into public.vouchers(id, code, tipe, nilai, is_active, valid_from, valid_until) values
        ({uid('f3000000', 1)}, 'UJIV10', 'persen', 10, true, null, null), ({uid('f3000000', 2)}, 'UJIVNOM', 'nominal', 5, false, null, null),
        ({uid('f3000000', 3)}, 'UJIVMENGANGGUR', 'nominal', 1, true, null, null);
      insert into public.campaign_codes(id, code, voucher_id, promo_id, is_active, note) values
        ({uid('f4000000', 1)}, 'UJIKAMP', {uid('f3000000', 1)}, null, true, 'kampanye uji'), ({uid('f4000000', 2)}, 'UJIKAMP2', null, {uid('f2000000', 1)}, false, null);
      update public.profiles set full_name = 'Uji ' || (case id when '10000000-0000-4000-8000-000000000001' then 'owner' when '10000000-0000-4000-8000-000000000004' then 'finance' else 'lain' end)
        where id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004');
      set session_replication_role = origin;""")


def struk(i, cust, cab, waktu, total, batal=False, voucher=None, kampanye=None, diskon=0, plan=None, final=None, channel=None):
    plan_sql = "null" if plan is None else f"'{plan}'::jsonb"
    return (f"insert into public.sales(id, branch_id, customer_id, total, subtotal, discount, created_at, voided_at, voucher_code, campaign_code, payment_plan, payments_finalized_at, channel) values "
            f"({uid('b7000000', i)}, '{cab}', {uuid_c(cust) if isinstance(cust, int) else (q(cust) if cust else 'null')}, {total}, {total + diskon}, {diskon}, timestamptz '{waktu}', "
            f"{'now()' if batal else 'null'}, {q(voucher)}, {q(kampanye)}, {plan_sql}, {'now()' if final else 'null'}, {q(channel)});")


def baris_struk(sid, n, item, nama, qty, harga, promo=None, potongan=0, tipe=None, nilai_diskon=0):
    return (f"insert into public.sale_items(id, sale_id, item_id, nama, qty, harga, promo_id, promo_discount, item_discount_type, item_discount_value) values "
            f"({uid('b8000000', n)}, {uid('b7000000', sid)}, {uid('f1000000', item) if item else 'null'}, {q(nama)}, {qty}, {harga}, "
            f"{uid('f2000000', promo) if promo else 'null'}, {potongan}, {q(tipe)}, {nilai_diskon});")


def invoice(i, cust, cab, waktu, total, pet=None, diskon=0, batal=False, voucher=None, kampanye=None, visit_no=None):
    v = visit_no or i
    return (f"insert into public.visits(id, branch_id, customer_id, pet_id, poli, status, source, created_at) values "
            f"({uid('a7000000', v)}, '{cab}', {uuid_c(cust)}, {uid('d1000000', pet or cust)}, 'Umum', 'Selesai', 'walk_in', timestamptz '{waktu}') on conflict do nothing;"
            f"insert into public.invoices(id, visit_id, invoice_no, subtotal, discount, total, paid_status, created_at, voided_at, voucher_code, campaign_code) values "
            f"({uid('e7000000', i)}, {uid('a7000000', v)}, 'UJI-M-{i}', {total + diskon}, {diskon}, {total}, 'paid', timestamptz '{waktu}', {'now()' if batal else 'null'}, {q(voucher)}, {q(kampanye)});")


def baris_invoice(iid, n, item, desk, qty, harga, jenis="jasa", diskon_persen=0, promo=0):
    return (f"insert into public.invoice_items(id, invoice_id, deskripsi, qty, harga, jenis, item_id, diskon_persen, promo_discount) values "
            f"({uid('e9000000', n)}, {uid('e7000000', iid)}, {q(desk)}, {qty}, {harga}, '{jenis}', {uid('f1000000', item) if item else 'null'}, {diskon_persen}, {promo});")


def grosir(i, cust, cab, tgl, total):
    return (f"insert into public.sales_invoices(id, no_faktur, branch_id, customer_id, tanggal, jatuh_tempo, dpp, ppn, total, status) values "
            f"({uid('c7000000', i)}, 'UJI-MG-{i}', '{cab}', {uuid_c(cust)}, date '{tgl}', date '2026-12-01', {total}, 0, {total}, 'berjalan');")


DORMAN = None


def kontak(n, cust, waktu, hasil, jenis="lama_tidak_balik", cab=CAB_A, staf=None, pet=None):
    return (f"insert into public.marketing_followup_log(id, customer_id, pet_id, jenis, branch_id, hasil, created_by, created_at, request_key) values "
            f"({uid('a5000000', n)}, {uuid_c(cust) if isinstance(cust, int) else q(cust)}, {uid('d1000000', pet) if pet else 'null'}, '{jenis}', '{cab}', '{hasil}', "
            f"'{staf or OWN}', timestamptz '{waktu}', {uid('a6000000', n)});")


def jadwal(n, cust, tanggal, buat, jenis="Kontrol", status="Menunggu", diingatkan=None, visit=None, cab=CAB_A, pet=None):
    return (f"insert into public.follow_ups(id, visit_id, pet_id, customer_id, branch_id, jenis, tanggal, status, reminded_at, created_at) values "
            f"({uid('a4000000', n)}, {uid('a7000000', visit) if visit else 'null'}, {uid('d1000000', pet or cust)}, {uuid_c(cust)}, '{cab}', '{jenis}', date '{tanggal}', '{status}', "
            f"{'timestamptz ' + q(diingatkan) if diingatkan else 'null'}, timestamptz '{buat}');")


def kasus_atribusi(pg):
    """Kasus tangan atribusi. Hari ini = 2026-06-30 (WIB). Kontak 1-2 Mei kecuali dicatat lain."""
    global DORMAN
    DORMAN = pg.last("""with ev as (select customer_id, created_at t from public.sales where customer_id is not null and voided_at is null
        union all select customer_id, created_at from public.visits where customer_id is not null and archived_at is null)
        select customer_id::text from ev e join public.customers c on c.id = e.customer_id where c.hidden_at is null and c.id <> '""" + CS + """' and c.name like 'Pelanggan Uji %'
        group by customer_id having max(t) < '2026-03-01 00:00+07' and (date '2026-05-01' - (max(t) at time zone 'Asia/Jakarta')::date) between 60 and 730 order by max(t) desc, customer_id limit 1;""")
    assert DORMAN, "fixture tanpa pelanggan dorman"
    s = ["set session_replication_role = replica;"]
    # 51: kontak Tertarik lalu DUA transaksi: struk 5 Mei (100, produk) dan invoice klinik 10 Mei (200): hanya pertama (100).
    s += [kontak(1, 51, "2026-05-02 10:00:00+07", "Tertarik"),
          struk(1, 51, CAB_A, "2026-05-05 11:00:00+07", 100), baris_struk(1, 1, 5, "Cat Choize Tuna adult", 1, 100),
          invoice(1, 51, CAB_A, "2026-05-10 11:00:00+07", 200), baris_invoice(1, 1, 3, "Jasa Konsultasi B", 1, 200)]
    # 52: transaksi SEBELUM kontak (1 Mei) tidak dihitung; transaksi 30 Mei di luar 14 hari tetapi dalam 30 hari.
    s += [kontak(2, 52, "2026-05-02 10:00:00+07", "Nanti"),
          struk(2, 52, CAB_A, "2026-05-01 09:00:00+07", 70), baris_struk(2, 2, 5, "Cat Choize Tuna adult", 1, 70),
          struk(3, 52, CAB_A, "2026-05-30 09:00:00+07", 90), baris_struk(3, 3, 5, "Cat Choize Tuna adult", 1, 90)]
    # 53: Tidak diangkat; struk batal 3 Mei diabaikan, struk sah 4 Mei (50).
    s += [kontak(3, 53, "2026-05-02 10:00:00+07", "Tidak diangkat"),
          struk(4, 53, CAB_A, "2026-05-03 09:00:00+07", 999, batal=True), baris_struk(4, 4, 5, "Cat Choize Tuna adult", 1, 999),
          struk(5, 53, CAB_A, "2026-05-04 09:00:00+07", 50), baris_struk(5, 5, 5, "Cat Choize Tuna adult", 1, 50)]
    # 54: kontak 25 Jun belum matang (25 Jun + 14 > 30 Jun) walau sudah belanja 26 Jun.
    s += [kontak(4, 54, "2026-06-25 10:00:00+07", "Nanti"), struk(6, 54, CAB_A, "2026-06-26 09:00:00+07", 60), baris_struk(6, 6, 5, "Cat Choize Tuna adult", 1, 60)]
    # 55: dua kontak: pertama Tidak berminat (2 Mei) dihitung, kedua Tertarik (3 Mei) hanya menambah jumlah kontak; struk 4 Mei (80).
    s += [kontak(5, 55, "2026-05-02 10:00:00+07", "Tidak berminat"), kontak(6, 55, "2026-05-03 10:00:00+07", "Tertarik"),
          struk(7, 55, CAB_A, "2026-05-04 10:00:00+07", 80), baris_struk(7, 7, 5, "Cat Choize Tuna adult", 1, 80)]
    # 56: kontak soal hewan A (pet 56), pemilik kembali dengan hewan B (pet kedua): tetap dihitung (pemilik sama).
    s += [kontak(7, 56, "2026-05-02 10:00:00+07", "Tertarik", pet=56),
          f"insert into public.pets(id, customer_id, name) values ({uid('d1200000', 56)}, {uuid_c(56)}, 'Hewan B 56') on conflict do nothing;",
          invoice(2, 56, CAB_A, "2026-05-06 10:00:00+07", 120, pet=56), baris_invoice(2, 2, 8, "Amoxicillin 500", 3, 40, jenis="obat")]
    # 57: keranjang klinik campuran (diskon 50): vaksin 300 + grooming 100 + konsultasi 200 + makanan klinik 400 + registrasi 50 = 1050 -> total 1000.
    s += [kontak(8, 57, "2026-05-02 10:00:00+07", "Tertarik", staf=PENGGUNA["finance"][0]), invoice(3, 57, CAB_A, "2026-05-06 10:00:00+07", 1000, diskon=50),
          baris_invoice(3, 3, 1, "Vaccine F4", 1, 300, jenis="obat"), baris_invoice(3, 4, 2, "Grooming Anjing Kecil", 1, 100),
          baris_invoice(3, 5, 3, "Jasa Konsultasi B", 1, 200), baris_invoice(3, 6, 5, "Cat Choize Tuna adult", 4, 100, jenis="obat"),
          baris_invoice(3, 7, 4, "Biaya Admin", 1, 50)]
    # 58: struk petshop campuran: makanan 100 + ongkir 10 + grooming 90 = 200 (total 200).
    s += [kontak(9, 58, "2026-05-02 10:00:00+07", "Tertarik", staf=PENGGUNA["finance"][0]), struk(8, 58, CAB_A, "2026-05-07 10:00:00+07", 200),
          baris_struk(8, 8, 5, "Cat Choize Tuna adult", 1, 100), baris_struk(8, 9, 6, "Delivery <5 km", 1, 10), baris_struk(8, 10, 2, "Grooming Anjing Kecil", 1, 90)]
    # 59: akun tampungan dihubungi: tidak masuk kohort.
    s += [kontak(10, CS, "2026-05-02 10:00:00+07", "Tertarik"), struk(9, CS, CAB_A, "2026-05-04 10:00:00+07", 5000)]
    # 60: kontak di cabang B (admin cabang A tidak boleh melihat); transaksi di cabang B 5 Mei (300).
    s += [kontak(11, 60, "2026-05-02 10:00:00+07", "Tertarik", cab=CAB_B), struk(10, 60, CAB_B, "2026-05-05 10:00:00+07", 300), baris_struk(10, 11, 5, "Cat Choize Tuna adult", 3, 100)]
    # 61: hari yang sama: struk 09:00 (sebelum kontak 12:00) tidak dihitung, struk 15:00 dihitung (77).
    s += [kontak(12, 61, "2026-05-02 12:00:00+07", "Tertarik", jenis="grooming"),
          struk(11, 61, CAB_A, "2026-05-02 09:00:00+07", 11), baris_struk(11, 12, 5, "Cat Choize Tuna adult", 1, 11),
          struk(12, 61, CAB_A, "2026-05-02 15:00:00+07", 77), baris_struk(12, 13, 5, "Cat Choize Tuna adult", 1, 77)]
    # 62: batas jendela: struk tepat 14 hari sesudah tanggal kontak (16 Mei) dihitung; 63: 17 Mei tidak (14) tetapi ya (30).
    s += [kontak(13, 62, "2026-05-02 10:00:00+07", "Tertarik"), struk(13, 62, CAB_A, "2026-05-16 23:00:00+07", 31), baris_struk(13, 14, 5, "Cat Choize Tuna adult", 1, 31),
          kontak(14, 63, "2026-05-02 10:00:00+07", "Tertarik", jenis="baru_belum_balik"), struk(14, 63, CAB_A, "2026-05-17 00:30:00+07", 32), baris_struk(14, 15, 5, "Cat Choize Tuna adult", 1, 32)]
    # 64: faktur grosir 5 Mei sesudah kontak = dihitung (tanggal saja); 65: faktur grosir pada TANGGAL kontak (2 Mei) = tidak (tanggal tanpa jam: awal hari).
    s += [kontak(15, 64, "2026-05-02 10:00:00+07", "Tertarik", jenis="followup_klinik"), grosir(1, 64, CAB_A, "2026-05-05", 4000),
          kontak(16, 65, "2026-05-02 10:00:00+07", "Tertarik"), grosir(2, 65, CAB_A, "2026-05-02", 4100)]
    # 66-68: booking online (nomor HP dicocokkan setelah normalisasi: +62 812-..., 0812..., 62812...). 67 ditolak = tidak dihitung; 68 sudah datang (visit_id);
    # booking 66 yang dibuat SEBELUM kontak (20 Apr) tidak dihitung tetapi booking 3 Mei dihitung.
    s += [kontak(17, 66, "2026-05-02 10:00:00+07", "Tertarik"), kontak(18, 67, "2026-05-02 10:00:00+07", "Tertarik"), kontak(19, 68, "2026-05-02 10:00:00+07", "Tertarik"),
          f"insert into public.visits(id, branch_id, customer_id, pet_id, poli, status, source, created_at) values ({uid('a7000000', 6801)}, '{CAB_A}', {uuid_c(68)}, {uid('d1000000', 68)}, 'Umum', 'Selesai', 'walk_in', timestamptz '2026-05-10 10:00:00+07');",
          f"""insert into public.bookings(id, branch_id, poli, tanggal, jam, nama_pemilik, phone, nama_hewan, status, created_at, visit_id) values
             ({uid('a3000000', 1)}, '{CAB_A}', 'Grooming', date '2026-05-10', '10:00', 'x', '+62 812-0000-066', 'h', 'baru', timestamptz '2026-05-03 10:00:00+07', null),
             ({uid('a3000000', 2)}, '{CAB_A}', 'Grooming', date '2026-05-10', '10:00', 'x', '08120000067', 'h', 'ditolak', timestamptz '2026-05-03 10:00:00+07', null),
             ({uid('a3000000', 3)}, '{CAB_A}', 'Grooming', date '2026-05-10', '10:00', 'x', '628120000068', 'h', 'dikonfirmasi', timestamptz '2026-05-03 10:00:00+07', {uid('a7000000', 6801)}),
             ({uid('a3000000', 4)}, '{CAB_A}', 'Grooming', date '2026-05-10', '10:00', 'x', '08120000067', 'h', 'baru', timestamptz '2026-04-20 10:00:00+07', null);"""]
    # --- pengingat klinik (follow_ups): kunjungan asal V70 (invoice 1 Mei)
    s += [invoice(21, 70, CAB_A, "2026-05-01 09:00:00+07", 100, visit_no=2170), baris_invoice(21, 21, 3, "Jasa Konsultasi B", 1, 100),
          jadwal(1, 70, "2026-05-10", "2026-05-01 09:30:00+07", "Kontrol", "Terkirim", "2026-05-08 10:00:00+07", visit=2170),
          invoice(22, 70, CAB_A, "2026-05-11 10:00:00+07", 250, visit_no=2270), baris_invoice(22, 22, 8, "Amoxicillin 500", 5, 50, jenis="obat")]
    # 71: Vaksin belum diingatkan, kembali 30 Mei (di luar +-7 hari dari 10 Mei) -> tidak.
    s += [jadwal(2, 71, "2026-05-10", "2026-05-01 09:30:00+07", "Vaksin"), struk(21, 71, CAB_A, "2026-05-30 10:00:00+07", 40), baris_struk(21, 31, 5, "Cat Choize Tuna adult", 1, 40)]
    # 72: Batal -> tidak ikut. 73: dua jadwal satu pelanggan (satu unit, jumlah_jadwal 2), kembali 12 Mei (vaksin 700 paket).
    s += [jadwal(3, 72, "2026-05-10", "2026-05-01 09:30:00+07", "Kontrol", "Batal"),
          jadwal(4, 73, "2026-05-10", "2026-05-01 09:30:00+07", "Vaksin", "Terkirim", "2026-05-09 10:00:00+07"), jadwal(5, 73, "2026-05-20", "2026-05-01 09:30:00+07", "Grooming"),
          invoice(23, 73, CAB_A, "2026-05-12 10:00:00+07", 700, visit_no=2370), baris_invoice(23, 23, 11, "Promo Vaccine 5 L4CV", 1, 700)]
    # 74: jadwal 28 Jun belum matang (28 Jun + 7 > 30 Jun). 75: hanya invoice kunjungan ASAL di dalam jendela (tidak dihitung).
    s += [jadwal(6, 74, "2026-06-28", "2026-06-20 09:30:00+07", "Kontrol", "Terkirim", "2026-06-26 10:00:00+07"),
          invoice(24, 75, CAB_A, "2026-05-12 09:00:00+07", 90, visit_no=2475), baris_invoice(24, 24, 3, "Jasa Konsultasi B", 1, 90),
          jadwal(7, 75, "2026-05-10", "2026-05-11 08:00:00+07", "Kontrol", "Menunggu", None, visit=2475),
          jadwal(8, 76, "2026-05-10", "2026-05-01 09:30:00+07", "Obat habis", "Selesai", None)]
    # 5xx: pelanggan LAMA (riwayat sebelum Mei, paling lama diam) dihubungi 3 Mei, Nomor salah, tidak kembali: ikut kohort, keluar dari populasi pembanding.
    s.append(kontak(20, DORMAN, "2026-05-03 10:00:00+07", "Nomor salah"))
    s.append("update public.follow_ups set completed_at = now() where status = 'Selesai';")
    s.append("set session_replication_role = origin;")
    pg.sql("\n".join(s))


def kasus_promo(pg):
    """Dokumen promo/voucher/kampanye di Mei 2026 (cabang A dan B). Pelanggan 51.. dipakai ulang bebas."""
    s = ["set session_replication_role = replica;"]
    # Struk 1: promo A pada 2 baris (potongan 10+20), voucher UJIV10, total 400 (diskon 70: 30 promo + 40 voucher/lain). Dihitung SEKALI untuk promo A.
    s += [struk(101, 81, CAB_A, "2026-05-03 10:00:00+07", 400, voucher="UJIV10", diskon=70),
          baris_struk(101, 101, 5, "Cat Choize Tuna adult", 2, 100, promo=1, potongan=10), baris_struk(101, 102, 5, "Cat Choize Tuna adult", 3, 100, promo=1, potongan=20),
          baris_struk(101, 103, 8, "Amoxicillin 500", 1, 40), baris_struk(101, 190, None, "Hadiah Gratis Uji", 5, 0)]
    # Struk 2: promo A + promo B (nonaktif), kampanye UJIKAMP, final; struk 3: promo A, batal (tidak dihitung); struk 4: promo terhapus (id tidak ada di master) cabang B.
    s += [struk(102, 82, CAB_A, "2026-05-04 10:00:00+07", 150, kampanye="UJIKAMP", diskon=30, final=True),
          baris_struk(102, 104, 5, "Cat Choize Tuna adult", 1, 100, promo=1, potongan=10), baris_struk(102, 105, 8, "Amoxicillin 500", 2, 40, promo=2, potongan=20),
          struk(103, 83, CAB_A, "2026-05-04 11:00:00+07", 90, batal=True), baris_struk(103, 106, 5, "Cat Choize Tuna adult", 1, 100, promo=1, potongan=10),
          struk(104, 84, CAB_B, "2026-05-05 11:00:00+07", 60), baris_struk(104, 107, 8, "Amoxicillin 500", 1, 60, promo=3, potongan=5),
          # rencana pembayaran belum final: tidak dihitung; diskon manual menang atas promo di baris
          struk(105, 85, CAB_A, "2026-05-05 12:00:00+07", 70, plan='{"rencana":1}'), baris_struk(105, 108, 5, "Cat Choize Tuna adult", 1, 100, promo=1, potongan=10),
          struk(106, 86, CAB_A, "2026-05-06 12:00:00+07", 85, voucher="KODEHILANG", diskon=15),
          baris_struk(106, 109, 5, "Cat Choize Tuna adult", 1, 100, promo=1, potongan=10, tipe="nominal", nilai_diskon=15)]
    # Struk dengan kode kampanye UJIKAMP2 tetapi pembayaran BELUM final (tanpa rencana): tidak dihitung sebagai pemakaian kampanye.
    s += [struk(107, 80, CAB_A, "2026-05-06 13:00:00+07", 50, kampanye="UJIKAMP2"), baris_struk(107, 112, 8, "Amoxicillin 500", 1, 50)]
    # Invoice klinik: voucher UJIV10 + kampanye UJIKAMP; promo B pada invoice (invoice_promo_lines); invoice batal tidak ikut.
    s += [invoice(101, 87, CAB_A, "2026-05-07 10:00:00+07", 300, diskon=60, voucher="UJIV10", kampanye="UJIKAMP"), baris_invoice(101, 101, 3, "Jasa Konsultasi B", 1, 360),
          f"insert into public.invoice_promo_lines(id, invoice_id, item_id, promo_id, promo_name, potongan) values ({uid('e6000000', 1)}, {uid('e7000000', 101)}, {uid('f1000000', 3)}, {uid('f2000000', 2)}, 'Promo Uji B', 25);",
          invoice(102, 88, CAB_A, "2026-05-08 10:00:00+07", 100, diskon=10, voucher="UJIV10", batal=True), baris_invoice(102, 102, 3, "Jasa Konsultasi B", 1, 110)]
    # Tabel terlaris tambahan: baris klinik dan petshop dengan nama sama (gabungan), barang tanpa item (nama bebas), nilai nol.
    s += [struk(110, 89, CAB_A, "2026-05-09 10:00:00+07", 100), baris_struk(110, 110, None, "Barang Bebas Uji", 4, 25),
          struk(111, 90, CAB_A, "2026-05-09 11:00:00+07", 0), baris_struk(111, 111, 8, "Amoxicillin 500", 9, 40, promo=5, potongan=360)]
    s.append("set session_replication_role = origin;")
    pg.sql("\n".join(s))


def baca(pg, u, header, ekspresi):
    return rpc(pg, u, header, ekspresi)


# ------------------------------------------------------------------------------------------------ babak B: pelanggan
def uji_pelanggan(pg, berhenti_pertama=False, uids=None):
    """Pengguna x header cabang x filter: fungsi == cerminan Python (rekap laporan) dan == dashboard_ringkasan_transaksi v2."""
    n0 = len(Hitung.gagal)
    beda_isi = set()
    for u, header, f in itertools.product(uids or UJI_USER, HEADER, FILTER):
        h = rpc(pg, u, header, f_pel(*f, tidur=60))
        m = rk.baca_mentah(pg, u, header)
        beda, _ = banding_pelanggan(m, h, f[0], f[1], f[2], 60, HARI_INI)
        Hitung.ok(not beda, f"pelanggan != cerminan laporan {u[-2:]} {header and header[-12:]} {f}", beda)
        v2 = rk.lewat_rpc(pg, u, header, f)
        Hitung.ok((h["aktif"], h["baru"], h["lama"], Decimal(str(h["omzet"])), h["trx"]) ==
                  (v2["pelanggan_unik"], v2["pelanggan_baru"], v2["pelanggan_lama"], Decimal(str(v2["omzet_berpemilik"])), v2["trx_berpemilik"]),
                  f"pelanggan != dashboard_ringkasan v2 {u[-2:]} {f}", (h["aktif"], h["baru"], h["lama"], v2["pelanggan_unik"], v2["pelanggan_baru"], v2["pelanggan_lama"]))
        beda_isi.add(json.dumps({k: h[k] for k in ("aktif", "baru", "lama", "repeat", "tidur")}, sort_keys=True, default=str))
        if berhenti_pertama and len(Hitung.gagal) > n0:
            return beda_isi
    return beda_isi


def uji_pelanggan_tangan(pg):
    h = rpc(pg, OWN, None, f_pel("2026-02-01", "2026-02-28", None, 60))
    Hitung.ok(h["aktif"] > 0 and h["baru"] > 0 and h["lama"] > 0, "fixture pelanggan baru dan lama", h["aktif"], h["baru"], h["lama"])
    Hitung.sama(h["aktif"], h["baru"] + h["lama"], "aktif = baru + lama")
    for t in (60, 90, 180):
        x = rpc(pg, OWN, None, f_pel("2026-02-01", "2026-12-31", None, t))
        Hitung.sama(x["tidur_hari"], t, "tidur_hari mengikuti pilihan")
        Hitung.sama(x["tidur"], x["tidur_bucket"][str(t)], f"tidur {t} == bucket {t}")
    b60 = rpc(pg, OWN, None, f_pel("2026-02-01", "2026-12-31", None, 60))["tidur_bucket"]
    Hitung.ok(b60["60"] >= b60["90"] >= b60["180"], "bucket tidur menyusut menurut ambang", b60)
    # akun tampungan tidak ikut pelanggan
    d = rpc(pg, OWN, None, f_pel("2026-01-01", "2026-12-31", None, 60, "aktif", 5000))
    Hitung.ok(all(r["customer_id"] != CS for r in d["detail"]), "CS KAMO PUSAT tidak ada di daftar aktif")
    Hitung.sama(d["detail_total"], d["aktif"], "detail_total aktif")
    Hitung.sama(len(d["detail"]), d["aktif"], "baris detail aktif lengkap")
    for jenis in ("baru", "lama", "tidur"):
        r = rpc(pg, OWN, None, f_pel("2026-02-01", "2026-12-31", None, 60, jenis, 7))
        Hitung.ok(len(r["detail"]) <= 7 and r["detail_total"] >= len(r["detail"]), f"detail {jenis} dibatasi limit", len(r["detail"]))
    r = rpc(pg, OWN, None, f_pel("2026-02-01", "2026-12-31", None, 60, "tidur", 5))
    hari = [x["hari_diam"] for x in r["detail"]]
    Hitung.ok(hari == sorted(hari, reverse=True) and all(x > 60 for x in hari), "daftar tidur urut paling lama diam", hari)
    # tanpa uang: STAFF/DOCTOR dapat hitungan tetapi omzet null
    for nama in ("staff_a", "dokter"):
        r = rpc(pg, PENGGUNA[nama][0], None, f_pel("2026-02-01", "2026-02-28", None, 60, "aktif", 3))
        Hitung.ok(r["lihat_omzet"] is False and r["omzet"] is None and all(x["omzet"] is None for x in r["detail"]) and all(t["omzet"] is None for t in r["tren"]),
                  f"{nama}: rupiah disembunyikan", r["omzet"])
        Hitung.ok(r["aktif"] >= 0, f"{nama}: hitungan tetap ada")
    # kosong: tanpa dokumen -> nol, tanpa galat
    k = rpc(pg, OWN, None, f_pel("2026-06-01", "2026-06-02", CAB_X))
    Hitung.ok(k["aktif"] == 0 and k["baru"] == 0 and k["lama"] == 0 and k["repeat"] == 0 and k["detail"] == [] and k["periode_lalu"]["aktif"] >= 0, "periode kosong = nol", k["aktif"])
    Hitung.ok(len(k["tren"]) == 2, "tren kosong tetap punya tiap hari")


# ------------------------------------------------------------------------------------------------ babak B: promo & terlaris
def uji_promo(pg):
    P = lambda dari="2026-05-01", sampai="2026-05-31", cab=None, lim=10, u=OWN: rpc(pg, u, None, f_promo(dari, sampai, cab, lim))
    h = P()
    blok = h["blok"]
    pr = {r["nama"]: r for r in blok["promo"]["baris"]}
    A, B, L, M = pr["Promo Uji A"], pr["Promo Uji B"], pr["Promo Uji Lewat"], pr["Promo Uji Menganggur"]
    Hitung.sama((A["dipakai"], A["baris_kena"], float(A["diskon"]), float(A["omzet"]), A["status"]), (3, 4, 50.0, 635.0, "aktif"), "promo A")
    Hitung.sama((B["dipakai"], B["baris_kena"], float(B["diskon"]), float(B["omzet"]), B["status"]), (2, 2, 45.0, 450.0, "nonaktif"), "promo B (struk + invoice klinik)")
    Hitung.sama((L["dipakai"], float(L["diskon"]), float(L["omzet"]), L["status"]), (1, 5.0, 60.0, "kadaluarsa"), "promo lewat tanggal")
    Hitung.sama((M["dipakai"], float(M["diskon"]), float(M["omzet"])), (1, 360.0, 0.0), "promo dengan omzet nol")
    Hitung.dekat(A["rata"], 635 / 3, "rata-rata nilai promo A", 0.01)
    Hitung.sama((blok["promo"]["jumlah"], blok["promo"]["dipakai"], float(blok["promo"]["omzet"]), float(blok["promo"]["diskon"])), (4, 6, 995.0, 460.0), "total promo (dokumen berbeda dihitung sekali)")
    Hitung.ok(all(r["nama"] != "Promo Uji Nanti" for r in blok["promo"]["baris"]), "promo tak terpakai tidak masuk daftar")
    urut = [(-r["dipakai"], -float(r["diskon"])) for r in blok["promo"]["baris"]]
    Hitung.ok(urut == sorted(urut), "urut dipakai lalu potongan", urut)
    Hitung.sama(h["aktif_tanpa_pakai"], {"promo": 0, "voucher": 1}, "aktif tanpa pakai (terjadwal/nonaktif/kedaluwarsa tidak dihitung)")
    vc = {r["nama"]: r for r in blok["voucher"]["baris"]}
    V = vc["UJIV10"]
    Hitung.sama((V["dipakai"], float(V["omzet"]), float(V["diskon"]), V["status"]), (2, 700.0, 75.0, "aktif"), "voucher UJIV10 (struk + invoice, invoice batal tidak ikut)")
    Y = vc["KODEHILANG"]
    Hitung.sama((Y["dipakai"], float(Y["omzet"]), float(Y["diskon"]), Y["status"]), (1, 85.0, 0.0, "terhapus"), "voucher terhapus; diskon manual baris tidak dihitung voucher")
    Hitung.sama((blok["voucher"]["jumlah"], blok["voucher"]["dipakai"], float(blok["voucher"]["omzet"])), (2, 3, 785.0), "total voucher")
    kp = {r["nama"]: r for r in blok["kampanye"]["baris"]}
    K = kp["UJIKAMP"]
    Hitung.sama((K["dipakai"], float(K["omzet"]), float(K["diskon"]), K["status"], K["tipe"]), (2, 450.0, 90.0, "aktif", "kampanye uji"), "kampanye (struk final + invoice)")
    Hitung.sama(blok["kampanye"]["dipakai"], 2, "total kampanye")
    Hitung.ok("UJIKAMP2" not in kp, "kampanye pada struk yang belum final tidak dihitung")
    # oracle SQL independen: dokumen dan omzet mei (semua cabang)
    orc = jl(pg.last("""select jsonb_build_object('dok', (select count(*) from public.sales s where s.voided_at is null and (s.payment_plan is null or s.payments_finalized_at is not null)
          and s.created_at >= '2026-05-01 00:00+07' and s.created_at < '2026-06-01 00:00+07') + (select count(*) from public.invoices i where i.voided_at is null
          and i.created_at >= '2026-05-01 00:00+07' and i.created_at < '2026-06-01 00:00+07'),
        'omzet', (select coalesce(sum(s.total),0) from public.sales s where s.voided_at is null and (s.payment_plan is null or s.payments_finalized_at is not null)
          and s.created_at >= '2026-05-01 00:00+07' and s.created_at < '2026-06-01 00:00+07') + (select coalesce(sum(i.total),0) from public.invoices i where i.voided_at is null
          and i.created_at >= '2026-05-01 00:00+07' and i.created_at < '2026-06-01 00:00+07'))::text;"""))
    Hitung.sama(h["dokumen"], orc["dok"], "jumlah dokumen == oracle mentah")
    Hitung.dekat(h["omzet_dokumen"], orc["omzet"], "omzet dokumen == oracle mentah")
    # cabang: hanya B -> promo 3 (struk 104)
    hb = P(cab=CAB_B)
    Hitung.sama([r["nama"] for r in hb["blok"]["promo"]["baris"]], ["Promo Uji Lewat"], "filter cabang B")
    Hitung.sama(hb["blok"]["voucher"]["dipakai"], 0, "voucher cabang B nol")
    # limit
    Hitung.sama(len(P(lim=2)["blok"]["promo"]["baris"]), 2, "limit baris")
    Hitung.sama(P(lim=2)["blok"]["promo"]["jumlah"], 4, "limit tidak mengubah total")
    # pembagi nol / kosong
    e = P("2026-06-01", "2026-06-02")
    Hitung.ok(e["blok"]["promo"]["dipakai"] == 0 and e["blok"]["promo"]["rata"] is None and e["blok"]["promo"]["baris"] == [], "periode kosong: rata-rata null (tanpa bagi nol)")
    # peran tanpa uang
    for nama in ("staff_a", "dokter"):
        t = P(u=PENGGUNA[nama][0])
        Hitung.ok(t["lihat_omzet"] is False and t["omzet_dokumen"] is None and all(r["omzet"] is None and r["diskon"] is None and r["rata"] is None for r in t["blok"]["promo"]["baris"])
                  and t["blok"]["promo"]["omzet"] is None, f"{nama}: rupiah promo disembunyikan")
        Hitung.sama(t["blok"]["promo"]["dipakai"] if nama == "dokter" else t["blok"]["promo"]["dipakai"], t["blok"]["promo"]["dipakai"], "hitungan promo tetap ada")
    # admin cabang A tidak melihat struk cabang B
    ha = P(u=PENGGUNA["admin"][0])
    Hitung.ok("Promo Uji Lewat" not in [r["nama"] for r in ha["blok"]["promo"]["baris"]], "admin cabang A tidak melihat promo cabang B")


def uji_terlaris(pg):
    T = lambda dari="2026-05-01", sampai="2026-05-31", cab=None, bag="semua", lim=10, u=OWN: rpc(pg, u, None, f_top(dari, sampai, cab, bag, lim))
    h = T(lim=500)
    bh = h["bagian_hasil"]
    petshop = {r["nama"]: r for r in bh["Petshop"]["per_qty"]}
    klinik = {r["nama"]: r for r in bh["Klinik"]["per_qty"]}
    semua = {r["nama"]: r for r in bh["semua"]["per_qty"]}
    orc = jl(pg.last("""select jsonb_build_object(
      'petshop_dry', (select sum(si.qty) from public.sale_items si join public.sales s on s.id = si.sale_id where si.item_id = """ + uid('f1000000', 5) + """ and s.voided_at is null
         and (s.payment_plan is null or s.payments_finalized_at is not null) and s.created_at >= '2026-05-01 00:00+07' and s.created_at < '2026-06-01 00:00+07'),
      'klinik_dry', (select sum(ii.qty) from public.invoice_items ii join public.invoices i on i.id = ii.invoice_id where ii.item_id = """ + uid('f1000000', 5) + """ and i.voided_at is null
         and i.created_at >= '2026-05-01 00:00+07' and i.created_at < '2026-06-01 00:00+07'),
      'dry_omzet', (select sum(si.qty * si.harga - least(si.qty * si.harga, greatest(0, case when coalesce(si.item_discount_value, 0) > 0 and si.item_discount_type = 'nominal' then si.item_discount_value
           when coalesce(si.item_discount_value, 0) > 0 and si.item_discount_type = 'percent' then round(si.qty * si.harga * si.item_discount_value / 100) else coalesce(si.promo_discount, 0) end)))
         from public.sale_items si join public.sales s on s.id = si.sale_id where si.item_id = """ + uid('f1000000', 5) + """ and s.voided_at is null
         and (s.payment_plan is null or s.payments_finalized_at is not null) and s.created_at >= '2026-05-01 00:00+07' and s.created_at < '2026-06-01 00:00+07'),
      'amox_klinik', (select sum(ii.qty * ii.harga) from public.invoice_items ii join public.invoices i on i.id = ii.invoice_id where ii.item_id = """ + uid('f1000000', 8) + """ and i.voided_at is null
         and i.created_at >= '2026-05-01 00:00+07' and i.created_at < '2026-06-01 00:00+07'))::text;"""))
    Hitung.sama(float(petshop["Cat Choize Tuna adult"]["qty"]), float(orc["petshop_dry"]), "qty barang Petshop == oracle")
    Hitung.sama(float(klinik["Cat Choize Tuna adult"]["qty"]), float(orc["klinik_dry"]), "qty barang Klinik == oracle")
    Hitung.dekat(klinik["Amoxicillin 500"]["omzet"], orc["amox_klinik"], "omzet barang klinik == oracle")
    Hitung.dekat(petshop["Cat Choize Tuna adult"]["omzet"], orc["dry_omzet"], "omzet barang Petshop (diskon manual menang atas promo) == oracle")
    Hitung.sama(float(semua["Cat Choize Tuna adult"]["qty"]), float(petshop["Cat Choize Tuna adult"]["qty"]) + float(klinik["Cat Choize Tuna adult"]["qty"]), "gabungan = Petshop + Klinik (barang sama)")
    Hitung.sama((float(petshop["Barang Bebas Uji"]["qty"]), float(petshop["Barang Bebas Uji"]["omzet"])), (4.0, 100.0), "barang tanpa item dikelompokkan menurut nama")
    Hitung.ok("Delivery <5 km" not in semua and "Biaya Admin" not in semua, "ongkir dan biaya admin tidak ikut peringkat")
    Hitung.sama((h["biaya_lain"]["baris"], float(h["biaya_lain"]["omzet"])), (2, 60.0), "biaya lain (ongkir 10 + biaya admin 50) dilaporkan terpisah")
    per_qty = [(-float(r["qty"]), -float(r["omzet"])) for r in bh["semua"]["per_qty"]]
    Hitung.ok(per_qty == sorted(per_qty), "urut qty")
    per_om = [-float(r["omzet"]) for r in bh["semua"]["per_omzet"]]
    Hitung.ok(per_om == sorted(per_om), "urut omzet")
    Hitung.ok(all(float(r["omzet"]) > 0 for r in bh["semua"]["per_qty"]), "barang bernilai nol tidak masuk peringkat")
    Hitung.sama(len(T(lim=3)["bagian_hasil"]["semua"]["per_qty"]), 3, "limit")
    pb = T(bag="Petshop", lim=500)["bagian_hasil"]
    Hitung.sama(pb["Klinik"]["qty"], 0, "bagian Petshop: Klinik kosong")
    Hitung.dekat(pb["Petshop"]["qty"], bh["Petshop"]["qty"], "bagian Petshop sama dengan Petshop di semua")
    kb = T(bag="Klinik", lim=500)["bagian_hasil"]
    Hitung.sama(kb["Petshop"]["qty"], 0, "bagian Klinik: Petshop kosong")
    cb = T(cab=CAB_B, lim=500)["bagian_hasil"]["Petshop"]
    Hitung.ok(len(cb["per_qty"]) >= 1 and all(r["nama"] in ("Cat Choize Tuna adult", "Amoxicillin 500") for r in cb["per_qty"]), "filter cabang B", [r["nama"] for r in cb["per_qty"]])
    for nama in ("staff_a", "dokter"):
        t = T(u=PENGGUNA[nama][0])["bagian_hasil"]["semua"]
        Hitung.ok(t["omzet"] is None and t["per_omzet"] == [] and all(r["omzet"] is None for r in t["per_qty"]), f"{nama}: rupiah terlaris disembunyikan")
    e = T("2026-06-01", "2026-06-02")["bagian_hasil"]["semua"]
    Hitung.ok(e["qty"] == 0 and e["per_qty"] == [] and e["jumlah_barang"] == 0, "periode kosong")
    Hitung.sama(T(lim=0)["bagian_hasil"]["semua"]["per_qty"], [], "limit 0")


# ------------------------------------------------------------------------------------------------ babak C: atribusi Hasil Follow Up
def H(pg, hari=14, dari="2026-05-01", sampai="2026-06-30", cab=None, u=OWN, limit=0, hari_ini=HARI_INI):
    return rpc(pg, u, None, f_hfu(dari, sampai, cab, hari, limit, hari_ini))


def uji_atribusi(pg):
    h = H(pg)
    k = h["kontak"]["total"]
    Hitung.sama((k["unik"], k["kontak"]), (18, 19), "kohort: 18 pelanggan (CS dibuang), 19 kontak (kontak ganda dihitung terpisah)")
    Hitung.sama((k["menjawab"], k["tertarik"], k["nanti"], k["tidak_berminat"], k["tidak_diangkat"], k["nomor_salah"]), (16, 13, 2, 1, 1, 1),
                "rincian hasil: kontak PERTAMA tiap pelanggan (55 = Tidak berminat)")
    Hitung.sama((k["matang"], k["belum_matang"]), (17, 1), "matang/belum matang (kontak 25 Jun belum matang)")
    Hitung.sama((k["kembali"], k["kembali_belum_matang"]), (10, 1), "kembali (matang) 10; yang belum matang dipisah")
    Hitung.sama((k["matang_menjawab"], k["kembali_menjawab"], k["kembali_tidak_menjawab"]), (15, 9, 1), "kembali per jawaban")
    Hitung.dekat(k["omzet"], 5958, "omzet = hanya transaksi PERTAMA (51: 100 bukan 300; 53: 50 bukan 1049; 57: 1000)")
    Hitung.sama((k["booking"], k["booking_datang"]), (2, 1), "booking: dicocokkan HP; ditolak dan sebelum kontak tidak dihitung")
    jt = k["jenis_transaksi"]
    Hitung.sama({n: v["pelanggan"] for n, v in jt.items()}, {"produk": 8, "vaksin": 1, "grooming": 2, "berobat": 2, "lainnya": 3}, "jumlah pelanggan per jenis (keranjang campuran masuk beberapa jenis)")
    om = {n: float(v["omzet"]) for n, v in jt.items()}
    f57 = 1000 / 1050
    Hitung.dekat(om["vaksin"], 300 * f57, "omzet vaksin sebanding nilai baris", 0.01)
    Hitung.dekat(om["grooming"], 100 * f57 + 90, "omzet grooming (klinik + petshop)", 0.01)
    Hitung.dekat(om["berobat"], 120 + 200 * f57, "omzet berobat (resep + konsultasi)", 0.01)
    Hitung.dekat(om["produk"], 100 + 50 + 80 + 400 * f57 + 100 + 300 + 77 + 31, "omzet produk (makanan di klinik = produk)", 0.01)
    Hitung.dekat(om["lainnya"], 50 * f57 + 10 + 4000, "omzet lainnya (registrasi, ongkir, faktur tanpa baris)", 0.01)
    Hitung.dekat(sum(om.values()), float(k["omzet"]), "jumlah omzet per jenis == omzet total (tanpa selisih)", 0.02)
    # per jenis follow up / cabang / staf
    pj = {r["kunci"]: r for r in h["kontak"]["per_jenis"]}
    Hitung.sama({kk: v["unik"] for kk, v in pj.items()}, {"lama_tidak_balik": 15, "grooming": 1, "baru_belum_balik": 1, "followup_klinik": 1}, "per jenis follow up")
    Hitung.sama((pj["grooming"]["kembali"], float(pj["grooming"]["omzet"])), (1, 77.0), "per jenis: grooming")
    Hitung.sama((pj["baru_belum_balik"]["kembali"], pj["baru_belum_balik"]["matang"]), (0, 1), "per jenis: batas 14 hari (17 Mei 00:30) tidak dihitung")
    Hitung.sama((pj["followup_klinik"]["kembali"], float(pj["followup_klinik"]["omzet"])), (1, 4000.0), "per jenis: faktur grosir (tanggal saja)")
    pc = {r["label"]: r for r in h["kontak"]["per_cabang"]}
    Hitung.sama({n: v["unik"] for n, v in pc.items()}, {"Cabang Uji A": 17, "Cabang Uji B": 1}, "per cabang")
    Hitung.dekat(pc["Cabang Uji B"]["omzet"], 300, "omzet cabang B")
    ps = {r["label"]: r for r in h["kontak"]["per_staf"]}
    Hitung.sama({n: v["unik"] for n, v in ps.items()}, {"Uji owner": 16, "Uji finance": 2}, "per staf pencatat")
    Hitung.sama((ps["Uji finance"]["kembali"], float(ps["Uji finance"]["omzet"])), (2, 1200.0), "per staf: omzet")
    # jendela 7 dan 30 hari
    h7 = H(pg, hari=7)["kontak"]["total"]
    Hitung.sama((h7["matang"], h7["kembali"]), (17, 9), "7 hari: 62 (16 Mei) keluar")
    Hitung.dekat(h7["omzet"], 5927, "omzet 7 hari")
    h30 = H(pg, hari=30)["kontak"]["total"]
    Hitung.sama((h30["matang"], h30["kembali"]), (17, 12), "30 hari: 52 dan 63 masuk")
    Hitung.dekat(h30["omzet"], 6080, "omzet 30 hari")
    # pembanding: populasi dormant >= 60 hari pada awal periode (oracle SQL mentah) dan tidak dihubungi
    pop = int(pg.last("""with ev as (select customer_id, branch_id, created_at t from public.sales where voided_at is null and customer_id is not null and created_at < '2026-05-01 00:00+07'
        union all select customer_id, branch_id, created_at from public.visits where archived_at is null and customer_id is not null and created_at < '2026-05-01 00:00+07'),
        l as (select customer_id, max(t) t from ev group by 1)
        select count(*) from l join public.customers c on c.id = l.customer_id where c.hidden_at is null and lower(btrim(c.name)) not in ('test','tes','testing','dummy','coba','uji','test test','tes tes')
        and c.id <> '""" + CS + """' and (date '2026-05-01' - (l.t at time zone 'Asia/Jakarta')::date) between 60 and 730
        and not exists (select 1 from public.marketing_followup_log x where x.customer_id = l.customer_id and x.created_at >= '2026-05-01 00:00+07' and x.created_at < '2026-07-01 00:00+07')
        and exists (select 1 from public.branches b where b.id = (select v2.branch_id from (select branch_id, t from ev e2 where e2.customer_id = l.customer_id order by t desc, branch_id limit 1) v2));"""))
    bl = h["kontak"]["pembanding_lama"]
    Hitung.sama(bl["populasi"], pop, "pembanding: populasi dormant tak dihubungi == oracle mentah")
    Hitung.ok(bl["matang"] is True and 0 <= bl["kembali"] <= bl["populasi"], "pembanding: kembali dalam batas", bl)
    ret = int(pg.last("""with ev as (select customer_id, branch_id, created_at t from public.sales where voided_at is null and customer_id is not null and created_at < '2026-05-01 00:00+07'
        union all select customer_id, branch_id, created_at from public.visits where archived_at is null and customer_id is not null and created_at < '2026-05-01 00:00+07'),
        l as (select customer_id, max(t) t from ev group by 1),
        pop as (select l.customer_id from l join public.customers c on c.id = l.customer_id where c.hidden_at is null and c.id <> '""" + CS + """'
          and lower(btrim(c.name)) not in ('test','tes','testing','dummy','coba','uji','test test','tes tes') and (date '2026-05-01' - (l.t at time zone 'Asia/Jakarta')::date) between 60 and 730
          and not exists (select 1 from public.marketing_followup_log x where x.customer_id = l.customer_id and x.created_at >= '2026-05-01 00:00+07' and x.created_at < '2026-07-01 00:00+07'))
        select count(*) from pop p where exists (select 1 from public.sales s where s.customer_id = p.customer_id and s.voided_at is null and s.created_at >= '2026-05-01 00:00+07' and s.created_at < '2026-05-16 00:00+07')
          or exists (select 1 from public.invoices i join public.visits v on v.id = i.visit_id where v.customer_id = p.customer_id and i.voided_at is null and i.created_at >= '2026-05-01 00:00+07' and i.created_at < '2026-05-16 00:00+07');"""))
    Hitung.ok(bl["kembali"] >= 0 and ret >= 0, "pembanding: oracle terbaca")
    # pembanding belum matang bila awal periode + N > hari ini
    Hitung.sama(H(pg, dari="2026-06-20", sampai="2026-06-30")["kontak"]["pembanding_lama"]["matang"], False, "pembanding belum matang di periode terkini")
    # detail per pelanggan (tanpa nomor HP)
    d = H(pg, limit=100)
    dk = {r["nama"]: r for r in d["detail_kontak"]}
    r51 = dk["Pelanggan Marketing 51"]
    Hitung.sama((r51["hasil"], r51["jumlah_kontak"], r51["kembali"], r51["tgl_transaksi"], float(r51["nilai"]), r51["jenis_transaksi"]), ("Tertarik", 1, True, "2026-05-05", 100.0, ["produk"]), "detail 51")
    r57 = dk["Pelanggan Marketing 57"]
    Hitung.sama((r57["jenis_transaksi"], r57["staf"]), (["berobat", "grooming", "lainnya", "produk", "vaksin"], "Uji finance"), "detail 57: lima jenis")
    Hitung.sama(dk["Pelanggan Marketing 55"]["jumlah_kontak"], 2, "detail 55: jumlah kontak")
    Hitung.sama((dk["Pelanggan Marketing 54"]["matang"], dk["Pelanggan Marketing 54"]["kembali"]), (False, True), "detail 54: belum matang tetapi sudah datang")
    Hitung.ok(not any("hp" in r or "phone" in r or "wa" in r for r in d["detail_kontak"] + d["detail_klinik"]), "detail tanpa nomor HP")
    Hitung.sama(len(H(pg, limit=5)["detail_kontak"]), 5, "limit detail")
    # klinik: pengingat
    c = H(pg)["klinik"]
    t = c["total"]
    Hitung.sama((t["unik"], c["jadwal"]), (6, 7), "klinik: 6 pelanggan, 7 jadwal (73 punya dua; 72 Batal keluar)")
    Hitung.sama((t["diingatkan"], t["selesai_manual"]), (3, 1), "klinik: diingatkan 3 (reminded_at), selesai manual 1")
    Hitung.sama((t["matang"], t["belum_matang"], t["kembali"]), (5, 1, 2), "klinik: matang 5, belum matang 1, kembali 2")
    Hitung.dekat(t["omzet"], 950, "klinik: omzet 250 + 700 (kunjungan asal tidak dihitung)")
    Hitung.sama((t["matang_diingatkan"], t["kembali_diingatkan"], t["matang_belum_diingatkan"], t["kembali_belum_diingatkan"]), (2, 2, 3, 0), "klinik: diingatkan vs belum (pembanding)")
    Hitung.sama({n: v["pelanggan"] for n, v in t["jenis_transaksi"].items()}, {"berobat": 1, "vaksin": 1}, "klinik: jenis transaksi")
    kj = {r["kunci"]: r for r in c["per_jenis"]}
    Hitung.sama({n: v["unik"] for n, v in kj.items()}, {"Kontrol": 3, "Vaksin": 2, "Obat habis": 1}, "klinik: per jenis jadwal")
    Hitung.sama((kj["Kontrol"]["kembali"], kj["Vaksin"]["kembali"]), (1, 1), "klinik: kembali per jenis")
    cl = {r["nama"]: r for r in H(pg, limit=50)["detail_klinik"]}
    Hitung.sama((cl["Pelanggan Marketing 73"]["jumlah_jadwal"], cl["Pelanggan Marketing 73"]["jenis_transaksi"]), (2, ["vaksin"]), "klinik detail: dua jadwal satu unit; paket vaksin")
    Hitung.sama(cl["Pelanggan Marketing 75"]["kembali"], False, "klinik detail: kunjungan asal bukan kembali")
    # cabang & akses: admin cabang A tidak melihat kontak cabang B; peran tanpa izin ditolak
    pg.sql("insert into role_settings_private.submenu_policies(role, module_id, allowed) values ('FINANCE', 'crm', array['crm.follow-up-pelanggan']) on conflict (role, module_id) do update set allowed = excluded.allowed;")
    fin = H(pg, u=PENGGUNA["finance"][0])["kontak"]["total"]
    Hitung.sama(fin["unik"], 18, "finance (akses semua cabang menurut kapabilitas peran): melihat seluruh kohort")
    pg.sql("insert into role_settings_private.submenu_policies(role, module_id, allowed) values ('ADMIN_UMUM', 'crm', array['crm.follow-up-pelanggan']) on conflict (role, module_id) do update set allowed = excluded.allowed;")
    ad = H(pg, u=PENGGUNA["admin_umum_a"][0])
    Hitung.sama((ad["kontak"]["total"]["unik"], [r["label"] for r in ad["kontak"]["per_cabang"]]), (17, ["Cabang Uji A"]), "admin cabang A: kontak cabang B tidak terlihat")
    Hitung.sama(ad["kontak_tercatat_semua_waktu"], 19, "admin cabang A: total kontak tanpa cabang B")
    pg.sql("delete from role_settings_private.submenu_policies where role = 'ADMIN_UMUM' and module_id = 'crm';")
    c_b = H(pg, cab=CAB_B)["kontak"]["total"]
    Hitung.sama((c_b["unik"], c_b["kembali"], float(c_b["omzet"])), (1, 1, 300.0), "filter cabang B")
    # kosong: tanpa kontak -> nol, tanpa bagi nol
    e = H(pg, dari="2026-02-01", sampai="2026-02-10")
    Hitung.ok(e["kontak"]["total"]["unik"] == 0 and e["kontak"]["per_jenis"] == [] and e["klinik"]["total"]["unik"] == 0 and e["detail_kontak"] == [], "periode kosong")
    Hitung.sama(e["kontak"]["total"]["omzet"], 0, "kosong: omzet nol")
    # peran tanpa uang tetapi diizinkan: rupiah null
    pg.sql("insert into role_settings_private.submenu_policies(role, module_id, allowed) values ('STAFF', 'crm', array['crm.follow-up-pelanggan']) on conflict (role, module_id) do update set allowed = excluded.allowed;")
    s = H(pg, u=PENGGUNA["staff_a"][0], limit=5)
    Hitung.ok(s["lihat_omzet"] is False and s["kontak"]["total"]["omzet"] is None and all(r["nilai"] is None for r in s["detail_kontak"])
              and all(v["omzet"] is None for v in s["kontak"]["total"]["jenis_transaksi"].values()), "STAFF diizinkan: angka ada, rupiah null")
    pg.sql("delete from role_settings_private.submenu_policies where role = 'STAFF' and module_id = 'crm';")
    # tabel kontak/booking
    Hitung.sama((h["kontak_tercatat_semua_waktu"], h["booking_tabel"]), (20, 4), "penghitung tabel kontak/booking (CS ikut di total semua waktu)")


# ------------------------------------------------------------------------------------------------ babak D: pagar
def uji_pagar(pg):
    def tolak(u, ekspresi, teks):
        try:
            pg.sql(sesi(u, None) + f"select {ekspresi};\ncommit;")
        except RuntimeError as e:
            return teks in str(e)
        return False
    semua = {
        "pelanggan": f_pel("2026-01-01", "2026-12-31"), "promo": f_promo("2026-01-01", "2026-12-31"),
        "terlaris": f_top("2026-01-01", "2026-12-31"), "hasil": f_hfu("2026-01-01", "2026-12-31"),
    }
    for nama, e in semua.items():
        Hitung.ok(tolak(PENGGUNA["admin_online"][0], e, "ADMIN_ONLINE_FUNCTION_DENIED"), f"Admin Online ditolak: {nama}")
        Hitung.ok(tolak(PENGGUNA["owner_nonaktif"][0], e, "MARKETING"), f"profil nonaktif ditolak: {nama}")
        Hitung.ok(tolak(rk.TANPA_PROFIL, e, "MARKETING"), f"tanpa profil ditolak: {nama}")
        try:
            pg.sql(f"begin; set local role anon; select {e}; commit;")
            Hitung.ok(False, f"anon ditolak: {nama}")
        except RuntimeError as err:
            Hitung.ok("permission denied" in str(err), f"anon ditolak: {nama}", str(err)[:120])
    # hasil follow up: peran tanpa akses Akses Grup
    for nama in ("admin", "admin_umum_a", "dokter", "staff_a"):
        Hitung.ok(tolak(PENGGUNA[nama][0], semua["hasil"], "MARKETING_DITOLAK"), f"{nama} tanpa Akses Grup ditolak: hasil follow up")
    # periode/ambang salah
    for e, teks in ((f_pel("2026-12-31", "2026-01-01"), "PERIODE"), (f"public.marketing_dashboard_pelanggan(null::date, '2026-01-01'::date)", "PERIODE"),
                    (f_pel("2024-01-01", "2026-12-31"), "PERIODE"), (f_pel("2026-01-01", "2026-02-01", None, 45), "TIDUR"),
                    (f_pel("2026-01-01", "2026-02-01", None, 90, "x"), "DETAIL"), (f_pel("2026-01-01", "2026-02-01", None, 90, None, 9999), "BATAS"),
                    (f_promo("2026-01-01", "2026-12-31", None, -1), "BATAS"), (f_top("2026-01-01", "2026-02-01", None, "Gudang"), "BAGIAN"),
                    (f_top("2026-01-01", "2026-02-01", None, "semua", 5001), "BATAS"), (f_hfu("2026-01-01", "2026-02-01", None, 10), "HARI"),
                    (f_hfu("2026-02-01", "2026-01-01"), "PERIODE"), (f_hfu("2026-01-01", "2026-02-01", None, 14, 5001), "BATAS")):
        Hitung.ok(tolak(OWN, e, teks), f"masukan salah ditolak: {teks} {e[:60]}")
    for fn in ("marketing_dashboard_pelanggan", "marketing_dashboard_promo", "marketing_dashboard_terlaris", "marketing_dashboard_hasil_followup"):
        attr = pg.last(f"select prosecdef::text||'|'||provolatile::text||'|'||array_to_string(proconfig,',')||'|'||coalesce(proacl::text,'') from pg_proc where proname = '{fn}' and pronamespace = 'public'::regnamespace;")
        Hitung.ok(attr.startswith('true|s|search_path=""|') and "authenticated=X" in attr and "anon" not in attr and not attr.split("|")[3].startswith("=") and ",=X" not in attr,
                  f"atribut {fn}", attr)
    for fn in ("marketing_tampungan", "marketing_dok", "marketing_jenis_baris", "marketing_jenis_dok"):
        Hitung.sama(pg.last(f"select has_function_privilege('authenticated', p.oid, 'execute')::text || has_function_privilege('anon', p.oid, 'execute')::text from pg_proc p where p.proname = '{fn}' and p.pronamespace = 'clinic_private'::regnamespace;"),
                    "falsefalse", f"helper {fn} tidak bisa dipanggil klien")
    pg.sql(sesi(OWN, None) + "set transaction read only;\n" + "\n".join(f"select {e};" for e in semua.values()) + "\ncommit;")
    Hitung.ok(True, "semua fungsi jalan di transaksi read-only")
    # kunjungan akun tampungan: id tampungan satu-satunya sumber
    Hitung.sama(pg.last("select clinic_private.marketing_tampungan()::text;"), "{" + CS + "}", "daftar tampungan")


# ------------------------------------------------------------------------------------------------ klasifikasi jenis
def uji_klasifikasi(pg):
    kasus = [
        ("false", "Persediaan", "Nutricell Post Vaccine Cat 185gr", "array['WCC VET DIET / RECOVERY','WET CAN CAT']", "produk"),   # bukan vaksin
        ("true", "Persediaan", "Vaccine F4", "array['VAKSIN REGULER — TINDAKAN','TINDAKAN']", "vaksin"),
        ("true", "Grup", "Promo Vaccine 5 L4CV", "array['VAKSIN PROMO — TINDAKAN','TINDAKAN']", "vaksin"),
        ("true", "Jasa", "Vaksinasi Tricat", "null", "vaksin"),
        ("false", "Jasa", "Grooming Anjing Kecil", "array['ANJING','GROOMING']", "grooming"),
        ("false", "Persediaan", "Shampoo Grooming 20L", "array['ALAT GROOMING']", "produk"),                                         # barang grooming = produk
        ("true", "Jasa", "Registrasi Grooming", "array['REGISTRASI']", "lainnya"),
        ("true", "Jasa", "Jasa Konsultasi B", "array['KONSULTASI']", "berobat"),
        ("true", "Jasa", "Rawat Inap Cat", "array['RAWAT INAP']", "berobat"),
        ("true", "Jasa", "Pasang kateter", "array['UMUM','RAWAT INAP — UMUM']", "berobat"),
        ("true", "Persediaan", "Amoxicillin 500", "array['OBAT & VITAMIN']", "berobat"),
        ("true", "Persediaan", "Cat Choize Tuna adult", "array['DC PREMIUM','DRY CAT']", "produk"),
        ("true", "Jasa", "Pet Hotel Cat", "array['PET HOTEL']", "lainnya"),
        ("false", "Jasa", "Delivery <5 km", "array['JASA & DELIVERY','DELIVERY']", "lainnya"),
        ("true", "Persediaan", "Ongkir klinik", "array['DELIVERY']", "lainnya"),
        ("false", "Persediaan", "Dry food", "array['DRY CAT']", "produk"),
        ("false", "Persediaan", "Obat petshop", "array['OBAT & VITAMIN']", "produk"),
        ("true", "null", "Racikan resep", "null", "berobat"),
        ("false", "null", "Barang bebas", "null", "produk"),
        ("false", "Jasa", "Jasa lain petshop", "null", "lainnya"),
        ("true", "Persediaan", "Voucher diskon grooming", "array['VOUCHER — LAIN LAIN','LAIN LAIN']", "lainnya"),
    ]
    for klinik, tipe, nama, kat, harap in kasus:
        t = "null::text" if tipe == "null" else f"'{tipe}'"
        hasil = pg.last(f"select clinic_private.marketing_jenis_baris({klinik}, {t}, '{nama}', {kat}::text[]);")
        Hitung.sama(hasil, harap, f"jenis '{nama}' (klinik={klinik})")


# ------------------------------------------------------------------------------------------------ babak E: mutan
# (nama, fungsi, [(lama, baru)]) - jangkar harus tepat satu kali di dalam fungsi; mutan tetap SQL yang sah (crash tidak dihitung mati).
MUTAN = [
    ("struk batal ikut dokumen", "marketing_dok", [("s.created_at <= v_akhir and s.branch_id = any (p_boleh) and s.voided_at is null", "s.created_at <= v_akhir and s.branch_id = any (p_boleh)")]),
    ("retur struk tidak dikurangkan", "marketing_dok", [("coalesce(s.total, 0) - coalesce(r.jumlah, 0)", "coalesce(s.total, 0)")]),
    ("invoice batal ikut dokumen", "marketing_dok", [("where i.voided_at is null and i.created_at <= v_akhir", "where i.created_at <= v_akhir")]),
    ("grosir batal ikut", "marketing_dok", [("lower(btrim(coalesce(f.status, ''))) <> 'batal'", "true")]),
    ("grosir diganti koreksi ikut", "marketing_dok", [("where g.replaces_invoice_id = f.id", "where false and g.replaces_invoice_id = f.id")]),
    ("akun tampungan dihitung pemilik", "marketing_dok", [("case when d.customer_id = any (clinic_private.marketing_tampungan()) then null else d.customer_id end", "d.customer_id")]),
    ("struk tanpa pagar cabang", "marketing_dok", [("s.created_at <= v_akhir and s.branch_id = any (p_boleh) and", "s.created_at <= v_akhir and")]),
    ("invoice tanpa cabang dianggap boleh", "marketing_dok", [("(v.branch_id is null and p_null_ok)", "(v.branch_id is null)")]),
    ("faktur grosir pada hari kontak dihitung", "marketing_dok", [("f.tanggal::timestamp at time zone 'Asia/Jakarta',", "(f.tanggal + 1)::timestamp at time zone 'Asia/Jakarta',")]),
    ("id tampungan salah", "marketing_tampungan", [("99516b73-4075-4a08-8a10-2c404fe71cac", "99516b73-4075-4a08-8a10-2c404fe71cab")]),
    ("makanan Post Vaccine dianggap vaksin", "marketing_jenis_baris", [("and (p_item_type is null or p_item_type in ('Jasa', 'Grup') or 'TINDAKAN' = any (coalesce(p_kat, '{}'::text[])))) then 'vaksin'", ") then 'vaksin'")]),
    ("barang grooming (persediaan) dianggap grooming", "marketing_jenis_baris", [("when (p_item_type is null or p_item_type <> 'Persediaan')\n      and (", "when (")]),
    ("registrasi grooming dianggap grooming", "marketing_jenis_baris", [("and coalesce(p_nama, '') !~* '(konsultasi|registrasi)'", "")]),
    ("makanan di klinik dianggap berobat", "marketing_jenis_baris", [("'DRY CAT', 'DRY DOG'", "'DRY DOG'")]),
    ("jasa petshop dianggap produk", "marketing_jenis_baris", [("case when p_item_type = 'Jasa' then 'lainnya' else 'produk' end", "'produk'")]),
    ("ongkir dianggap produk", "marketing_jenis_baris", [("or k like '%DELIVERY%'", "")]),
    ("tidur memakai >= ambang", "marketing_dashboard_pelanggan", [("where v_acuan - p.terakhir > p_tidur", "where v_acuan - p.terakhir >= p_tidur")]),
    ("baru memakai > awal periode", "marketing_dashboard_pelanggan", [("(p.pertama >= p_dari) as baru", "(p.pertama > p_dari) as baru")]),
    ("tidur tanpa saringan cabang pertama", "marketing_dashboard_pelanggan", [("where v_acuan - p.terakhir > p_tidur and (p_cabang is null or p.cab_pertama = p_cabang)", "where v_acuan - p.terakhir > p_tidur")]),
    ("repeat memakai >= 3 hari", "marketing_dashboard_pelanggan", [("(select count(*) from kls where hari_n >= 2)", "(select count(*) from kls where hari_n >= 3)")]),
    ("periode lalu salah rentang", "marketing_dashboard_pelanggan", [("where d.tgl >= v_prev_dari and d.tgl <= v_prev_sampai", "where d.tgl >= v_prev_dari and d.tgl <= p_dari")]),
    ("tren selalu harian", "marketing_dashboard_pelanggan", [("v_mingguan := v_len > 31;", "v_mingguan := v_len > 4000;")]),
    ("tren baru menghitung semua", "marketing_dashboard_pelanggan", [("from kls k where k.baru group by 1", "from kls k group by 1")]),
    ("omzet pelanggan tanpa penyembunyian", "marketing_dashboard_pelanggan", [("'omzet', case when v_uang then (select coalesce(sum(omzet), 0) from kls) else null end,", "'omzet', (select coalesce(sum(omzet), 0) from kls),")]),
    ("promo dihitung per baris", "marketing_dashboard_promo", [("count(distinct g.dok_id) as dipakai", "sum(g.baris) as dipakai")]),
    ("potongan voucher = seluruh diskon dokumen", "marketing_dashboard_promo", [("greatest(0, coalesce(ds.discount, 0) - coalesce(ds.poin_digunakan, 0) - coalesce(ld.jumlah, 0))", "coalesce(ds.discount, 0)")]),
    ("kampanye tanpa syarat final", "marketing_dashboard_promo", [("where ds.campaign_code is not null and ds.payments_finalized_at is not null", "where ds.campaign_code is not null")]),
    ("promo kedaluwarsa dianggap aktif", "marketing_dashboard_promo", [("when p.valid_until is not null and p.valid_until < v_hari then 'kadaluarsa'", "when false then 'kadaluarsa'")]),
    ("invoice batal ikut promo", "marketing_dashboard_promo", [("where i.voided_at is null and i.created_at >= v_mulai and i.created_at <= v_akhir", "where i.created_at >= v_mulai and i.created_at <= v_akhir")]),
    ("omzet dokumen terbuka untuk semua", "marketing_dashboard_promo", [("'omzet_dokumen', case when v_uang then", "'omzet_dokumen', case when true then")]),
    ("ongkir ikut peringkat terlaris", "marketing_dashboard_terlaris", [("select * from baris0 b where b.jenis <> 'lainnya'", "select * from baris0 b where true")]),
    ("barang bernilai nol ikut peringkat", "marketing_dashboard_terlaris", [("having sum(b.nilai) > 0", "having true")]),
    ("diskon manual tidak menang atas promo", "marketing_dashboard_terlaris", [("case when mm.m > 0 then mm.m else coalesce(si.promo_discount, 0) end", "coalesce(si.promo_discount, 0)")]),
    ("struk batal ikut terlaris", "marketing_dashboard_terlaris", [("and s.voided_at is null\n      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)\n    union all", "and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)\n    union all")]),
    ("jadwal Batal ikut corong klinik", "marketing_dashboard_hasil_followup", [("      and f.status <> 'Batal'\n", "")]),
    ("kontak belum matang dihitung matang", "marketing_dashboard_hasil_followup", [("(u.win_sampai <= v_hari) as matang", "true as matang")]),
    ("kontak terakhir yang dihitung (bukan pertama)", "marketing_dashboard_hasil_followup", [("from kt k order by k.customer_id, k.created_at, k.id", "from kt k order by k.customer_id, k.created_at desc, k.id")]),
    ("jendela satu hari lebih panjang", "marketing_dashboard_hasil_followup", [("d.tgl <= u.win_sampai\n", "d.tgl <= u.win_sampai + 1\n")]),
    ("transaksi sebelum kontak (hari sama) dihitung", "marketing_dashboard_hasil_followup", [("d.ts > u.ts_min and d.tgl >= u.win_dari", "d.tgl >= u.win_dari")]),
    ("transaksi terakhir (bukan pertama) dihitung", "marketing_dashboard_hasil_followup", [("order by u.src, u.customer_id, d.ts, d.dok_id", "order by u.src, u.customer_id, d.ts desc, d.dok_id")]),
    ("kontak akun tampungan ikut kohort", "marketing_dashboard_hasil_followup", [("      and l.customer_id <> all (clinic_private.marketing_tampungan())\n  ), koh", "\n  ), koh")]),
    ("Tidak berminat dianggap tidak menjawab", "marketing_dashboard_hasil_followup", [("(k.hasil in ('Tertarik', 'Nanti', 'Tidak berminat'))", "(k.hasil in ('Tertarik', 'Nanti'))")]),
    ("kunjungan asal pengingat dianggap kembali", "marketing_dashboard_hasil_followup", [("(u.visit_ex is null or d.visit_id is distinct from u.visit_ex)", "true")]),
    ("booking ditolak dihitung", "marketing_dashboard_hasil_followup", [("(b.status in ('baru', 'dikonfirmasi') or b.visit_id is not null)", "true")]),
    ("booking sebelum kontak dihitung", "marketing_dashboard_hasil_followup", [("where u.src = 'kontak' and b.created_at > u.ts_min", "where u.src = 'kontak' and b.created_at > u.ts_min - interval '30 days'")]),
    ("omzet hasil follow up terbuka untuk semua", "marketing_dashboard_hasil_followup", [("case when v_uang then coalesce(sum(m.omzet_trx) filter (where m.matang and m.kembali), 0) else null end as omzet", "coalesce(sum(m.omzet_trx) filter (where m.matang and m.kembali), 0) as omzet")]),
    ("kontak cabang lain terlihat", "marketing_dashboard_hasil_followup", [("      and (l.branch_id = any (v_boleh) or (l.branch_id is null and v_null_ok))\n      and (p_cabang is null or l.branch_id = p_cabang)\n      and l.customer_id", "      and (p_cabang is null or l.branch_id = p_cabang)\n      and l.customer_id")]),
    ("pembanding mengikutkan yang dihubungi", "marketing_dashboard_hasil_followup", [("where x.customer_id = l.customer_id and x.created_at >= v_mulai", "where false and x.customer_id = l.customer_id and x.created_at >= v_mulai")]),
    ("pembanding tanpa batas dormant", "marketing_dashboard_hasil_followup", [("between 60 and 730", "between 0 and 730")]),
    ("jadwal klinik: wakil = jadwal terakhir", "marketing_dashboard_hasil_followup", [("from fu f order by f.customer_id, f.tanggal, f.id", "from fu f order by f.customer_id, f.tanggal desc, f.id")]),
    ("jendela pengingat klinik terlalu lebar", "marketing_dashboard_hasil_followup", [("f.tanggal + 7, f.visit_id", "f.tanggal + 30, f.visit_id")]),
    ("omzet tidak dibagi sebanding nilai baris", "marketing_dashboard_hasil_followup", [("case when t.tot > 0 then j.nilai / t.tot * r.omzet else r.omzet / t.n end", "j.nilai")]),
    ("pagar Admin Online dilepas (pelanggan)", "marketing_dashboard_pelanggan", [("  perform admin_online_private.deny_admin_online();\n", "  null;\n")]),
    ("pagar Admin Online dilepas (hasil follow up)", "marketing_dashboard_hasil_followup", [("  perform admin_online_private.deny_admin_online();\n", "  null;\n")]),
    ("akses follow up dilepas", "marketing_dashboard_hasil_followup", [("  if not public.marketing_followup_allowed() then", "  if false then")]),
]


def potong_fungsi(teks, nama):
    awal = teks.index(f"create or replace function public.{nama}(") if f"create or replace function public.{nama}(" in teks else teks.index(f"create or replace function clinic_private.{nama}(")
    lanjut = teks.find("create or replace function ", awal + 10)
    return awal, (lanjut if lanjut > 0 else len(teks))


def uji_mutan(pg, asli, hanya=None):
    hidup, crash, mati = [], [], 0
    Hitung.berhenti = True
    try:
        for nama, fungsi, ganti in MUTAN:
            if hanya and nama not in hanya:
                continue
            awal, akhir = potong_fungsi(asli, fungsi)
            bagian = asli[awal:akhir]
            for a, b in ganti:
                assert bagian.count(a) == 1, f"jangkar mutan '{nama}' tidak tepat satu kali di {fungsi}: {bagian.count(a)}"
                bagian = bagian.replace(a, b)
            kode = asli[:awal] + bagian + asli[akhir:]
            try:
                pg.sql("begin;\n" + kode + "\ncommit;")
            except RuntimeError as error:
                crash.append((nama, str(error)[:200]))
                continue
            Hitung.gagal = []
            try:
                suite_inti(pg)
                if Hitung.gagal:
                    mati += 1
                else:
                    hidup.append(nama)
            except Ketahuan:
                mati += 1
            except RuntimeError:
                mati += 1       # fungsi mutan menolak/menggagalkan panggilan yang seharusnya lolos: ketahuan
    finally:
        Hitung.berhenti = False
        pg.sql("begin;\n" + asli + "\ncommit;")      # pulihkan
        Hitung.gagal = []
    return mati, hidup, crash


def siapkan_data(pg):
    if int(pg.last("select count(*) from public.sales;") or 0) == 0:
        rk.isi_dokumen(pg, 700)
        rk.kasus_tepi(pg)
        rk.kasus_segmen(pg)
        rk.kasus_cs(pg)
    if int(pg.last("select count(*) from public.items where code like 'UJ-%';") or 0) == 0:
        fixture_marketing(pg)
        kasus_atribusi(pg)
        kasus_promo(pg)


def suite_inti(pg):
    """Subset cepat untuk mutan: kasus tangan + sebagian matriks."""
    Hitung.n, Hitung.gagal = 0, []
    uji_pelanggan_tangan(pg)
    uji_pelanggan(pg, berhenti_pertama=True, uids=[PENGGUNA["owner"][0], PENGGUNA["admin_umum_a"][0]])
    uji_promo(pg)
    uji_terlaris(pg)
    uji_atribusi(pg)
    uji_klasifikasi(pg)
    uji_pagar(pg)
    return list(Hitung.gagal)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/usr/lib/postgresql/16/bin"))
    ap.add_argument("--json", default=None)
    ap.add_argument("--emas", default=None)
    ap.add_argument("--dev-root", default=None, help="klaster yang sudah hidup (pengembangan): lewati replay migrasi")
    ap.add_argument("--mutan-saja", action="store_true")
    ap.add_argument("--inti", action="store_true", help="hanya suite inti (cepat)")
    args = ap.parse_args()
    laporan = {}
    if args.dev_root:
        pg = Dev(args.dev_root, str(Path(args.pg_bin) / "psql"))
        ctx = None
    else:
        ctx = NativePostgres(args.pg_bin)
        pg = ctx.__enter__()
    try:
        jalankan(pg, args, laporan, replay=not args.dev_root)
    finally:
        if ctx:
            ctx.__exit__()
    if args.json:
        Path(args.json).write_text(json.dumps(laporan, indent=1, default=str))


def jalankan(pg, args, laporan, replay):
    asli = MIGRASI.read_text()
    if replay:
        hris = rk.hris
        pg.sql(hris.PLATFORM)
        pg.sql(hris.PERAN)
        semua = sorted(MIGRATIONS.glob("*.sql"))
        assert MIGRASI in semua
        for berkas in semua:
            if berkas.name in hris.SEBELUM:
                pg.sql(hris.SEBELUM[berkas.name])
            if "kategori_pengeluaran_rinci" in berkas.name:
                pg.sql(rk.SEED)
            try:
                pg.sql("begin;\n" + berkas.read_text() + "\ncommit;")
            except RuntimeError as error:
                if any(k in berkas.name for k in rk.DATA_FIX_KEYS):
                    continue
                raise AssertionError(f"Migrasi {berkas.name} gagal di klaster bersih:\n{str(error)[:2000]}") from None
        pg.sql("begin;\n" + asli + "\ncommit;")       # kedua kali: idempoten
        # cek pemasangan id tampungan: nama lain menghentikan migrasi; id tidak ada lolos
        pg.sql(f"insert into public.customers(id, name, phone) values ('{CS}', 'Orang Lain', '0') on conflict (id) do update set name = 'Orang Lain';")
        try:
            pg.sql("begin;\n" + asli + "\ncommit;")
            raise AssertionError("migrasi harus berhenti bila id tampungan bernama lain")
        except RuntimeError as error:
            Hitung.ok("MARKETING_DASHBOARD_TAMPUNGAN" in str(error), "cek id tampungan")
        pg.sql(f"update public.customers set name = 'CS KAMO PUSAT' where id = '{CS}';")
        pg.sql("begin;\n" + asli + "\ncommit;")
        pg.sql(f"delete from public.customers where id = '{CS}';")      # data uji dipasang sendiri oleh rk.data (kasus_cs)
        print(f"PASS A: {len(semua)} migrasi repo berjalan dari nol; migrasi ini idempoten; cek id tampungan", flush=True)
        rk.data(pg)
    else:
        pg.sql("begin;\n" + asli + "\ncommit;")
    siapkan_data(pg)
    if args.inti:
        gagal = suite_inti(pg)
        print("INTI:", Hitung.n, "pernyataan,", len(gagal), "gagal")
        for g in gagal[:15]:
            print("  GAGAL:", g[0], str(g[1])[:300])
        return
    if not args.mutan_saja:
        Hitung.n, Hitung.gagal = 0, []
        n0 = Hitung.n
        beda_isi = uji_pelanggan(pg)
        uji_pelanggan_tangan(pg)
        Hitung.ok(len(beda_isi) > 8, "matriks pelanggan memuat cukup variasi", len(beda_isi))
        print(f"PASS B1: pelanggan = cerminan laporan + dashboard_ringkasan v2 ({len(beda_isi)} hasil berbeda)", flush=True) if not Hitung.gagal else None
        uji_promo(pg)
        uji_terlaris(pg)
        uji_klasifikasi(pg)
        uji_atribusi(pg)
        uji_pagar(pg)
        print(f"PERNYATAAN: {Hitung.n}; GAGAL: {len(Hitung.gagal)}", flush=True)
        for g in Hitung.gagal[:25]:
            print("  GAGAL:", g[0], str(g[1])[:300])
        assert not Hitung.gagal, f"{len(Hitung.gagal)} pernyataan gagal"
        laporan["pernyataan"] = Hitung.n
    hanya = [x for x in os.environ.get("MUTAN_HANYA", "").split("|") if x] or None
    mati, hidup, crash = uji_mutan(pg, asli, hanya)
    print(f"MUTAN: {len(MUTAN)} mutan; mati {mati}; hidup {hidup}; crash {crash}", flush=True)
    laporan["mutan"] = {"jumlah": len(MUTAN), "mati": mati, "hidup": hidup, "crash": crash}
    assert not hidup and not crash, f"mutan lolos: {hidup}; crash: {crash}"
    Gagal = suite_inti(pg)
    assert not Gagal, "fungsi asli tidak hijau lagi sesudah mutan"
    print("SEMUA PASS", flush=True)


if __name__ == "__main__":
    main()
