#!/usr/bin/env python3
"""Uji migrasi 20261225400000 (fungsi public.dashboard_target_omset) di PostgreSQL sungguhan, data fiktif.

Babak:
  A. SKEMA PENUH — seluruh migrasi repo diputar dari nol, termasuk migrasi ini (dua kali: idempoten).
  B. KESETARAAN OMZET — untuk tiap pengguna x header cabang operasional x tanggal, omzet total dan omzet/transaksi PER CABANG fungsi ini ==
     dashboard_ringkasan_transaksi(1 bulan itu .. tanggal, cabang) (fungsi kartu Ringkasan Transaksi yang sudah dibuktikan sama dengan laporan).
  C. TARGET — aturan target (kasus tangan): tanpa target, target cabang, target perusahaan menang untuk pemanggil semua-cabang, pemanggil
     terbatas hanya menjumlah cabangnya, baris karyawan/kategori/laba diabaikan, periode ikut bulan p_hari, batas WIB 28/29 Feb dan 1 Mar.
  D. PAGAR — anon, Admin Online, STAFF, DOCTOR, profil nonaktif/tanpa profil ditolak; STABLE, SECURITY DEFINER, search_path kosong;
     EXECUTE hanya authenticated; jalan di transaksi read-only; tidak menulis apa pun (hitungan baris semua tabel sumber + sales_targets sama).
  E. MUTAN — fungsi diganti varian yang salah; babak B+C harus gagal untuk tiap varian; fungsi asli dipulihkan.
  F. KECEPATAN — puluhan ribu dokumen dalam satu panggilan.

Tidak pernah terhubung ke Production: klaster lokal sekali pakai, socket unix, dibuang di akhir.

    python3 scripts/test-dashboard-target-omset-postgres.py [--pg-bin DIR] [--json out.json]
"""
import argparse
import importlib.util
import itertools
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

_spec = importlib.util.spec_from_file_location("rt", ROOT / "scripts/test-dashboard-ringkasan-transaksi-postgres.py")
rt = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rt)
hris = rt.hris

MIGRATIONS = ROOT / "supabase/migrations"
MIGRASI = MIGRATIONS / "20261225400000_dashboard_target_omset.sql"
FUNGSI = "public.dashboard_target_omset(date)"
PENGGUNA, CAB_A, CAB_B, CAB_X, HEADER = rt.PENGGUNA, rt.CAB_A, rt.CAB_B, rt.CAB_X, rt.HEADER
q, uid, sesi, jl = rt.q, rt.uid, rt.sesi, rt.jl
OWN = PENGGUNA["owner"][0]
DIIZINKAN = rt.DIIZINKAN
HARI_UJI = ["2026-01-15", "2026-02-07", "2026-02-14", "2026-02-28", "2026-03-01", "2026-03-10", "2026-03-31", "2026-04-20", "2026-06-02"]
EMP = "f0000000-0000-4000-8000-000000000001"
KAT = "f1000000-0000-4000-8000-000000000001"


def awal_bulan(h):
    return h[:8] + "01"


def panggil(pg, u, header, hari):
    arg = "null::date" if hari is None else f"{q(hari)}::date"
    out = pg.sql(sesi(u, header) + f"select public.dashboard_target_omset({arg});\ncommit;")
    return jl(out.splitlines()[-1])


def ringkasan(pg, u, header, dari, sampai, cabang):
    out = pg.sql(sesi(u, header) + f"select public.dashboard_ringkasan_transaksi({q(dari)}::date, {q(sampai)}::date, {q(cabang)}::uuid);\ncommit;")
    return jl(out.splitlines()[-1])


def semua_cabang_menurut_rls(pg, u, header):
    """Pemanggil boleh membaca semua cabang AKTIF? Dihitung sebagai superuser (tanpa RLS pada tabel branches) dengan identitas pemanggil di klaim JWT,
    lewat user_can_access_branch yang sama dengan RLS."""
    s = "begin;\n" + f"select set_config('request.jwt.claim.sub', '{u}', true);\n"
    if header is not None:
        s += f"select set_config('request.headers', {q(header)}, true);\n"
    out = pg.sql(s + "select not exists (select 1 from public.branches b where b.is_active and not public.user_can_access_branch(b.id));\ncommit;")
    return out.splitlines()[-1] == "t"


def pasang_target(pg, baris):
    """baris: (periode, branch|None, employee|None, category|None, basis, target)."""
    pg.sql("delete from public.sales_targets;")
    if baris:
        vals = ",".join(f"({q(p)},{q(b)}::uuid,{q(e)}::uuid,{q(c)}::uuid,{q(ba)},{t})" for p, b, e, c, ba, t in baris)
        pg.sql(f"insert into public.sales_targets(periode, branch_id, employee_id, category_id, basis, target) values {vals};")


def siapkan_data(pg):
    rt.data(pg)
    rt.isi_dokumen(pg, 700)
    rt.kasus_tepi(pg)
    rt.kasus_segmen(pg)
    rt.kasus_cs(pg)
    pg.sql(f"insert into public.employees(id, nama, status) values ('{EMP}', 'Karyawan Uji', 'Aktif') on conflict do nothing;"
           f"insert into public.item_categories(id, name) values ('{KAT}', 'Kategori Uji') on conflict do nothing;")
    # Kasus tangan batas WIB (tahun 2027, tanpa dokumen lain; total 1000 masing-masing): 23:59:59 WIB 28 Feb masuk Feb; 00:00:00 WIB 1 Mar hanya masuk Mar.
    pg.sql("set session_replication_role = replica;\n"
           f"insert into public.sales(id, branch_id, total, created_at) values "
           f"({uid('b9900000', 1)}, '{CAB_A}', 1000, timestamptz '2027-02-28 23:59:59+07'),"
           f"({uid('b9900000', 2)}, '{CAB_A}', 1000, timestamptz '2027-03-01 00:00:00+07'),"
           f"({uid('b9900000', 3)}, '{CAB_B}', 1000, timestamptz '2027-03-01 00:00:00+07');\n"
           "set session_replication_role = origin;")


def verifikasi_omzet(pg, uids, ringkas=False):
    """B: omzet == ringkasan per cabang. Mengembalikan daftar selisih (kosong = lolos)."""
    beda, kombinasi, tak_nol = [], 0, 0
    hari_daftar = HARI_UJI if not ringkas else ["2026-02-14", "2026-02-28", "2026-03-01", "2026-03-31"]
    headers = HEADER if not ringkas else HEADER[:2]
    for u, header, hari in itertools.product(uids, headers, hari_daftar):
        h = panggil(pg, u, header, hari)
        kombinasi += 1
        dari = awal_bulan(hari)
        total = ringkasan(pg, u, header, dari, hari, None)
        if h["omzet_total"] != total["omzet"]:
            beda.append((u, header, hari, "omzet_total", h["omzet_total"], total["omzet"]))
        jumlah_cabang = 0
        for c in h["cabang"]:
            r = ringkasan(pg, u, header, dari, hari, c["id"])
            jumlah_cabang += c["omzet"]
            if c["omzet"] != r["omzet"] or c["trx"] != r["trx"]:
                beda.append((u, header, hari, "cabang " + c["nama"], (c["omzet"], c["trx"]), (r["omzet"], r["trx"])))
            tak_nol += c["omzet"] != 0
        if jumlah_cabang + h["omzet_tanpa_cabang"] != h["omzet_total"]:
            beda.append((u, header, hari, "jumlah cabang + tanpa cabang", jumlah_cabang + h["omzet_tanpa_cabang"], h["omzet_total"]))
        if h["hari"] != hari or h["awal"] != dari or h["periode"] != hari[:7]:
            beda.append((u, header, hari, "identitas periode", h["hari"], h["awal"], h["periode"]))
    return beda, kombinasi, tak_nol


def verifikasi_target(pg):
    """C: aturan target dengan kasus tangan. Mengembalikan daftar selisih (kosong = lolos)."""
    beda = []

    def cek(nama, benar):
        if not benar:
            beda.append(nama)

    adm_a = PENGGUNA["admin_umum_a"][0]
    FEB, MAR = "2026-02-14", "2026-03-31"
    # 1. tanpa target sama sekali
    pasang_target(pg, [])
    h = panggil(pg, OWN, None, FEB)
    cek("tanpa target: dasar belum_ada", h["dasar"] == "belum_ada" and h["target"] is None and h["omzet_tanpa_target"] == 0 and h["omzet_dibandingkan"] == h["omzet_total"])
    cek("tanpa target: tiap cabang target null", all(c["target"] is None for c in h["cabang"]))
    # 2. target hanya cabang A dan B (Feb) + baris yang HARUS diabaikan (karyawan, kategori, basis laba, bulan lain)
    pasang_target(pg, [
        ("2026-02", CAB_A, None, None, "omzet", 1000), ("2026-02", CAB_B, None, None, "omzet", 500),
        ("2026-02", CAB_X, EMP, None, "omzet", 7777), ("2026-02", CAB_X, None, KAT, "omzet", 8888),   # karyawan / kategori: diabaikan
        ("2026-02", None, None, None, "laba", 9999),                                                  # laba perusahaan: diabaikan
        ("2026-03", CAB_A, None, None, "omzet", 4242),                                                 # bulan lain
    ])
    h = panggil(pg, OWN, None, FEB)
    cek("target cabang: dasar cabang, 1500", h["dasar"] == "cabang" and h["target"] == 1500)
    per = {c["id"]: c for c in h["cabang"]}
    cek("target cabang: A=1000 B=500 X=null", per[CAB_A]["target"] == 1000 and per[CAB_B]["target"] == 500 and per.get(CAB_X, {}).get("target") is None)
    cek("target cabang: pembanding = omzet A+B", h["omzet_dibandingkan"] == per[CAB_A]["omzet"] + per[CAB_B]["omzet"])
    cek("target cabang: tanpa target = total - pembanding > 0", h["omzet_tanpa_target"] == h["omzet_total"] - h["omzet_dibandingkan"] and h["omzet_tanpa_target"] > 0)
    # periode ikut bulan p_hari: Mar punya target A=4242 saja
    h = panggil(pg, OWN, None, MAR)
    cek("periode Mar: 4242 hanya A", h["dasar"] == "cabang" and h["target"] == 4242 and h["periode"] == "2026-03")
    # 3. + target perusahaan Feb 2000: pemanggil semua-cabang memakai target perusahaan; pembanding = seluruh omzet
    pasang_target(pg, [("2026-02", CAB_A, None, None, "omzet", 1000), ("2026-02", CAB_B, None, None, "omzet", 500), ("2026-02", None, None, None, "omzet", 2000)])
    h = panggil(pg, OWN, None, FEB)
    cek("perusahaan menang (owner semua cabang)", h["semua_cabang"] is True and h["dasar"] == "perusahaan" and h["target"] == 2000
        and h["omzet_dibandingkan"] == h["omzet_total"] and h["omzet_tanpa_target"] == 0)
    cek("perusahaan: per cabang tetap target cabang", {c["id"]: c["target"] for c in h["cabang"] if c["target"] is not None} == {CAB_A: 1000, CAB_B: 500})
    # pemanggil terbatas (admin umum hanya cabang A): tidak boleh memakai target perusahaan; hanya target cabang miliknya
    h = panggil(pg, adm_a, None, FEB)
    cek("terbatas: bukan semua cabang", h["semua_cabang"] is False)
    cek("terbatas: dasar cabang, target = A saja", h["dasar"] == "cabang" and h["target"] == 1000)
    cek("terbatas: hanya cabang A di daftar (tanpa B)", [c["id"] for c in h["cabang"]] == [CAB_A])
    cek("terbatas: tidak ada omzet B/tanpa cabang di total", h["omzet_total"] == h["cabang"][0]["omzet"] + h["omzet_tanpa_cabang"])
    # 4. hanya target perusahaan
    pasang_target(pg, [("2026-02", None, None, None, "omzet", 2000)])
    h = panggil(pg, OWN, None, FEB)
    cek("hanya perusahaan", h["dasar"] == "perusahaan" and h["target"] == 2000 and all(c["target"] is None for c in h["cabang"]))
    h = panggil(pg, adm_a, None, FEB)
    cek("hanya perusahaan, pemanggil terbatas: belum_ada", h["dasar"] == "belum_ada" and h["target"] is None)
    # 5. hanya baris yang diabaikan => belum_ada
    pasang_target(pg, [("2026-02", None, None, None, "laba", 100), ("2026-02", CAB_A, None, None, "laba", 100), ("2026-02", CAB_B, EMP, None, "omzet", 100), ("2026-02", CAB_B, None, KAT, "omzet", 100)])
    h = panggil(pg, OWN, None, FEB)
    cek("hanya baris diabaikan: belum_ada", h["dasar"] == "belum_ada" and h["target"] is None)
    # 6. Pemanggil FINANCE: semua_cabang sama dengan yang dihitung dari sisi RLS
    for nama in ("finance", "admin", "owner", "admin_umum_a"):
        for hi, header in enumerate(HEADER):
            u = PENGGUNA[nama][0]
            cek(f"semua_cabang {nama}/{hi} sesuai RLS", panggil(pg, u, header, FEB)["semua_cabang"] == semua_cabang_menurut_rls(pg, u, header))
    # 7. Batas WIB: struk 23:59:59 WIB 28 Feb masuk omzet 28 Feb (A); struk 00:00:00 WIB 1 Mar tidak; hari 1 Mar hanya struk 1 Mar (A=1000 + B=1000).
    pasang_target(pg, [])
    f28 = panggil(pg, OWN, None, "2027-02-28")
    m01 = panggil(pg, OWN, None, "2027-03-01")
    o28 = {c["id"]: c["omzet"] for c in f28["cabang"]}
    o01 = {c["id"]: c["omzet"] for c in m01["cabang"]}
    cek("WIB: 23:59:59 28 Feb masuk 28 Feb: total 1000 (A saja)", f28["omzet_total"] == 1000 and o28[CAB_A] == 1000 and o28[CAB_B] == 0)
    cek("WIB: 00:00:00 1 Mar hanya masuk Mar (A=1000, B=1000, total 2000), bukan Feb", m01["omzet_total"] == 2000 and o01[CAB_A] == 1000 and o01[CAB_B] == 1000)
    cek("WIB: 1 Mar 2027 memakai periode 2027-03", m01["periode"] == "2027-03" and m01["awal"] == "2027-03-01")
    # 8. p_hari null = hari ini WIB
    sekarang_wib = (datetime.now(timezone.utc) + timedelta(hours=7)).date().isoformat()
    h = panggil(pg, OWN, None, None)
    cek("p_hari null = hari ini WIB", h["hari"] in (sekarang_wib, (datetime.now(timezone.utc) + timedelta(hours=7)).date().isoformat()))
    return beda


def hitungan_tabel(pg):
    return pg.last("select (select count(*) from public.sales)||'/'||(select count(*) from public.sales_returns)||'/'||(select count(*) from public.invoices)"
                   "||'/'||(select count(*) from public.clinic_refunds)||'/'||(select count(*) from public.sales_invoices)||'/'||(select count(*) from public.visits)"
                   "||'/'||(select count(*) from public.sales_targets)||'/'||(select count(*) from public.branches);")


def pagar(pg):
    for nama in rt.DITOLAK:
        try:
            pg.sql(sesi(PENGGUNA[nama][0], None) + "select public.dashboard_target_omset('2026-02-14');\ncommit;")
            raise AssertionError(f"{nama} seharusnya ditolak")
        except RuntimeError as error:
            assert "DASHBOARD_TARGET_PERAN" in str(error), (nama, str(error)[:300])
    try:
        pg.sql(sesi(rt.TANPA_PROFIL, None) + "select public.dashboard_target_omset('2026-02-14');\ncommit;")
        raise AssertionError("tanpa profil seharusnya ditolak")
    except RuntimeError as error:
        assert "DASHBOARD_TARGET_PERAN" in str(error), str(error)[:300]
    try:
        pg.sql("begin; set local role anon; select public.dashboard_target_omset('2026-02-14'); commit;")
        raise AssertionError("anon seharusnya ditolak")
    except RuntimeError as error:
        assert "permission denied" in str(error), str(error)[:300]
    try:
        pg.sql(sesi(PENGGUNA["admin_online"][0], None) + "select public.dashboard_target_omset('2026-02-14');\ncommit;")
        raise AssertionError("Admin Online seharusnya ditolak")
    except RuntimeError as error:
        assert "ADMIN_ONLINE_FUNCTION_DENIED" in str(error), str(error)[:300]
    for salah in ("'1999-12-31'", "'2101-01-01'"):
        try:
            pg.sql(sesi(OWN, None) + f"select public.dashboard_target_omset({salah});\ncommit;")
            raise AssertionError(f"tanggal salah {salah} seharusnya ditolak")
        except RuntimeError as error:
            assert "DASHBOARD_TARGET_TANGGAL" in str(error), (salah, str(error)[:300])
    attr = pg.last(f"select prosecdef::text||'|'||provolatile::text||'|'||array_to_string(proconfig,',') from pg_proc where oid='{FUNGSI}'::regprocedure;")
    assert attr == 'true|s|search_path=""', attr
    acl = pg.last(f"select coalesce(proacl::text,'') from pg_proc where oid='{FUNGSI}'::regprocedure;")
    assert "authenticated=X" in acl and "anon" not in acl and not acl.startswith("=") and ",=X" not in acl, acl
    sebelum = hitungan_tabel(pg)
    pg.sql(sesi(OWN, None) + "set transaction read only;\nselect public.dashboard_target_omset('2026-02-14');\ncommit;")
    assert hitungan_tabel(pg) == sebelum, "fungsi mengubah data"
    jumlah = int(pg.last("select count(*) from pg_proc where proname = 'dashboard_target_omset';"))
    assert jumlah == 1, f"harus satu fungsi, ada {jumlah}"


MUTAN = {
    "retur struk tidak dikurangkan": [("coalesce(s.total, 0) - coalesce(r.jumlah, 0)", "coalesce(s.total, 0)")],
    "retur struk batal ikut": [("from public.sales_returns x where x.sale_id = s.id and x.voided_at is null", "from public.sales_returns x where x.sale_id = s.id")],
    "refund klinik tidak dikurangkan": [("coalesce(i.total, 0) - coalesce(rf.jumlah, 0)", "coalesce(i.total, 0)")],
    "retur grosir draft ikut": [(" and x.status = 'posted'", "")],
    "struk batal ikut": [("      and s.voided_at is null\n      and (s.payment_plan", "      and (s.payment_plan")],
    "rencana pembayaran belum final ikut": [("      and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)\n    union all", "    union all")],
    "invoice batal ikut": [("    where i.voided_at is null\n      and i.created_at >= v_mulai", "    where i.created_at >= v_mulai")],
    "batas awal eksklusif": [("s.created_at >= v_mulai and s.created_at <= v_akhir\n      and s.branch_id", "s.created_at > v_mulai and s.created_at <= v_akhir\n      and s.branch_id")],
    "batas akhir eksklusif": [("i.created_at >= v_mulai and i.created_at <= v_akhir", "i.created_at >= v_mulai and i.created_at < v_akhir")],
    "hari menurut UTC (awal)": [("v_mulai := v_awal::timestamp at time zone 'Asia/Jakarta';", "v_mulai := v_awal::timestamp at time zone 'UTC';")],
    "hari menurut UTC (akhir)": [("v_akhir := (v_hari + 1)::timestamp at time zone 'Asia/Jakarta'", "v_akhir := (v_hari + 1)::timestamp at time zone 'UTC'")],
    "awal bulan = 30 hari terakhir": [("v_awal := date_trunc('month', v_hari::timestamp)::date;", "v_awal := v_hari - 29;")],
    "tanpa pagar cabang struk": [("      and s.branch_id = any (v_boleh)\n      and s.voided_at is null", "      and s.voided_at is null")],
    "invoice kunjungan tanpa cabang dianggap boleh": [("(v.branch_id is null and v_null_ok))", "(v.branch_id is null))")],
    "grosir batal ikut": [("\n      and lower(btrim(coalesce(f.status, ''))) <> 'batal'", "\n      and true")],
    "grosir void ikut": [("\n      and f.voided_on is null", "\n      and true")],
    "grosir saldo awal ikut": [("\n      and f.opening_batch_id is null", "\n      and true")],
    "grosir selisih stok ikut": [("\n      and coalesce(f.kategori, 'umum') <> 'selisih_stok'", "\n      and true")],
    "grosir diganti koreksi ikut": [("where g.replaces_invoice_id = f.id", "where false and g.replaces_invoice_id = f.id")],
    "grosir tanggal tanpa batas akhir": [("f.tanggal >= v_awal and f.tanggal <= v_hari\n      and f.branch_id", "f.tanggal >= v_awal\n      and f.branch_id")],
    "target semua basis (laba ikut)": [("t.periode = v_periode and t.basis = 'omzet' and", "t.periode = v_periode and")],
    "target karyawan ikut": [("t.employee_id is null and t.category_id is null and t.target > 0", "t.category_id is null and t.target > 0")],
    "target kategori ikut": [("t.employee_id is null and t.category_id is null and t.target > 0", "t.employee_id is null and t.target > 0")],
    "target periode tidak dicek": [("where t.periode = v_periode and", "where true and")],
    "target perusahaan tidak menang": [("when v_semua and r.target_perusahaan is not null then 'perusahaan'", "when false then 'perusahaan'")],
    "target perusahaan dipakai pemanggil terbatas": [("when v_semua and r.target_perusahaan is not null then 'perusahaan'", "when r.target_perusahaan is not null then 'perusahaan'")],
    "target cabang di luar izin ikut": [("where b.id = any (v_boleh)\n      and (b.is_active", "where (b.is_active")],
    "pembanding = seluruh omzet walau cabang tanpa target": [("when r.target_cabang is not null then r.omzet_cabang_bertarget\n                               else r.omzet_total end", "else r.omzet_total end")],
    "semua_cabang selalu benar": [("  v_semua := not exists (", "  v_semua := true or not exists (")],
    "peran FINANCE ditolak": [("v_peran not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE')", "v_peran not in ('OWNER', 'ADMIN', 'ADMIN_UMUM')")],
    "peran STAFF diizinkan": [("v_peran not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE')", "v_peran not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE', 'STAFF')")],
    "Admin Online tidak ditolak": [("  perform admin_online_private.deny_admin_online();\n", "")],
}
# Mutan yang setara dengan fungsi asli oleh pagar lain (dicatat, bukan disembunyikan): kosong saat ini.
SETARA = {}


def jalankan_semua(pg, ringkas):
    """Jalankan babak B, C, D; galat database (mis. peran sah ditolak oleh mutan) dihitung sebagai terdeteksi."""
    hasil = []
    for langkah in (lambda: verifikasi_omzet(pg, [PENGGUNA[n][0] for n in DIIZINKAN], ringkas=ringkas)[0], lambda: verifikasi_target(pg), lambda: pagar(pg)):
        try:
            hasil.append(langkah() or [])
        except (AssertionError, RuntimeError) as error:
            hasil.append([str(error)[:200]])
    return tuple(hasil)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/opt/data/kamo-pg-harness/bin"))
    parser.add_argument("--json", default=None)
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
                pg.sql(rt.SEED)
            try:
                pg.sql("begin;\n" + berkas.read_text() + "\ncommit;")
            except RuntimeError as error:
                if any(k in berkas.name for k in rt.DATA_FIX_KEYS):
                    continue
                raise AssertionError(f"Migrasi {berkas.name} gagal di klaster bersih:\n{str(error)[:2000]}") from None
        pg.sql("begin;\n" + MIGRASI.read_text() + "\ncommit;")
        n_fungsi_sebelum = pg.last("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public';")
        pg.sql("begin;\n" + MIGRASI.read_text() + "\ncommit;")
        assert pg.last("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public';") == n_fungsi_sebelum
        text = MIGRASI.read_text().lower()
        for terlarang in ("insert into", "update public.", "delete from", "drop ", "alter table", "create table", "create policy"):
            assert terlarang not in text, f"migrasi hanya boleh membuat fungsi baca: {terlarang}"
        print(f"PASS A: {len(semua)} migrasi repo berjalan dari nol; migrasi ini idempoten (dua kali), hanya CREATE FUNCTION + comment + grant", flush=True)

        siapkan_data(pg)
        pasang_target(pg, [])
        uids = [PENGGUNA[n][0] for n in DIIZINKAN]
        beda_b, kombinasi, tak_nol = verifikasi_omzet(pg, uids)
        assert not beda_b, f"omzet BEDA dari kartu Ringkasan Transaksi: {beda_b[:3]}"
        assert tak_nol > 50, f"fixture kurang variasi ({tak_nol})"
        print(f"PASS B: {kombinasi} kombinasi (pengguna x header x tanggal) omzet+transaksi per cabang == dashboard_ringkasan_transaksi; {tak_nol} cabang-hari tidak nol", flush=True)
        beda_c = verifikasi_target(pg)
        assert not beda_c, f"aturan target salah: {beda_c}"
        print("PASS C: aturan target (tanpa target, cabang, perusahaan menang, pemanggil terbatas, baris diabaikan, periode, batas WIB, p_hari null)", flush=True)
        pagar(pg)
        print("PASS D: anon/Admin Online/STAFF/DOCTOR/nonaktif/tanpa profil ditolak; tanggal gila ditolak; SECURITY DEFINER STABLE search_path kosong; ACL; read-only; tidak menulis", flush=True)
        laporan.update({"A": len(semua), "B": kombinasi, "mutan": {}})

        # E. mutan
        asli = MIGRASI.read_text()
        hidup, mati = [], []
        for nama, ganti in MUTAN.items():
            sql = asli
            for a, b in ganti:
                assert sql.count(a) == 1, f"jangkar mutan '{nama}' tidak unik ({sql.count(a)}x)"
                sql = sql.replace(a, b)
            pg.sql("begin;\n" + sql + "\ncommit;")
            pasang_target(pg, [])
            gb, gc, gp = jalankan_semua(pg, ringkas=True)
            terdeteksi = bool(gb or gc or gp)
            (mati if terdeteksi else hidup).append(nama)
            laporan["mutan"][nama] = "terdeteksi" if terdeteksi else "HIDUP"
            print(f"  mutan {'MATI' if terdeteksi else 'HIDUP'}: {nama}", flush=True)
        pg.sql("begin;\n" + asli + "\ncommit;")
        pasang_target(pg, [])
        gb, gc, gp = jalankan_semua(pg, ringkas=False)
        assert not (gb or gc or gp), "fungsi asli tidak pulih sesudah mutan"
        diterima = [n for n in hidup if n in SETARA]
        assert not [n for n in hidup if n not in SETARA], f"mutan HIDUP: {[n for n in hidup if n not in SETARA]}"
        print(f"PASS E: {len(mati)}/{len(MUTAN)} mutan terdeteksi ({len(diterima)} setara-terdokumentasi); fungsi asli pulih dan hijau", flush=True)

        # F. kecepatan
        rt.isi_dokumen(pg, 30000, mulai=100000)
        mulai = time.monotonic()
        h = panggil(pg, OWN, None, "2026-03-31")
        dt = time.monotonic() - mulai
        pasang_target(pg, [])
        assert dt < 10, f"terlalu lambat: {dt:.1f}s"
        laporan["kecepatan_detik"] = round(dt, 2)
        print(f"PASS F: 30.700 dokumen, satu panggilan {dt:.2f} dtk ({len(h['cabang'])} cabang)", flush=True)
    if args.json:
        Path(args.json).write_text(json.dumps(laporan, indent=1, default=str))
    print("SEMUA BABAK LOLOS", flush=True)


if __name__ == "__main__":
    main()
