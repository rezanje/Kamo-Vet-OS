#!/usr/bin/env python3
"""Uji migrasi 20261229100000 (public.pelanggan_transaksi_periode, saringan periode di CRM › Pelanggan) di PostgreSQL sungguhan, data fiktif.

  A. Seluruh migrasi repo diputar dari nol, termasuk migrasi ini.
  B. Kesetaraan: untuk tiap pengguna x header cabang x periode, hasil fungsi == hitungan ulang di Python dari baris mentah yang dibaca
     LEWAT RLS tabel (aturan laporan Pelanggan Teratas: struk selesai, tagihan klinik Lunas, faktur grosir hidup; tanggal WIB).
  C. Pagar: anon, Admin Online, akun nonaktif/tanpa profil, dan periode tidak sah ditolak.
  D. Mutan: varian fungsi yang salah harus ketahuan oleh B.
  E. Kecepatan pada puluhan ribu dokumen.

Tidak pernah terhubung ke Production: klaster lokal sekali pakai, socket unix, dibuang di akhir.

    python3 -I scripts/test-pelanggan-transaksi-periode-postgres.py [--pg-bin DIR]
"""
import argparse
import importlib.util
import json
import os
import sys
import time
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

_spec = importlib.util.spec_from_file_location("ringkasan", ROOT / "scripts/test-dashboard-ringkasan-transaksi-postgres.py")
rk = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rk)

MIGRASI = rk.MIGRATIONS / "20261229100000_pelanggan_transaksi_periode.sql"
WIB = timezone(timedelta(hours=7))
PERIODE = [("2026-01-01", "2026-12-31"), ("2026-02-01", "2026-02-07"), ("2026-02-08", "2026-02-08"), ("2026-03-10", "2026-03-10"), ("2026-06-01", "2026-06-02")]
MENTAH = """select json_build_object(
 'sales', (select coalesce(json_agg(json_build_object('c', customer_id, 't', total, 'w', created_at, 'plan', payment_plan, 'fin', payments_finalized_at, 'v', voided_at)), '[]') from public.sales),
 'inv', (select coalesce(json_agg(json_build_object('c', v.customer_id, 't', i.total, 'w', i.created_at)), '[]')
         from public.invoices i join public.visits v on v.id = i.visit_id where i.paid_status = 'Lunas' and i.voided_at is null),
 'fak', (select coalesce(json_agg(json_build_object('id', id, 'c', customer_id, 't', total, 'd', tanggal, 's', status, 'k', kategori, 'v', voided_on, 'b', opening_batch_id, 'r', replaces_invoice_id)), '[]') from public.sales_invoices))"""


def sesi(user, header=None, peran="authenticated"):
    klaim = json.dumps({"sub": user, "role": peran})
    return (f"begin;\nset local role {peran};\n"
            f"select set_config('request.jwt.claim.sub', {rk.q(user or '')}, true), set_config('request.jwt.claims', {rk.q(klaim if user else '')}, true), "
            f"set_config('request.jwt.claim.role', {rk.q(peran)}, true), set_config('request.headers', {rk.q(header or '')}, true);\n")


def terakhir(pg, awalan, perintah):
    return pg.sql(awalan + perintah + ";\ncommit;").splitlines()[-1]


def panggil(pg, user, header, dari, sampai):
    baris = json.loads(terakhir(pg, sesi(user, header),
        f"select coalesce(json_agg(json_build_object('id', id, 'n', jumlah, 't', total::text, 'w', terakhir)), '[]') from public.pelanggan_transaksi_periode('{dari}', '{sampai}')"))
    return {b["id"]: (b["n"], Decimal(b["t"]), datetime.fromisoformat(b["w"])) for b in baris}


def referensi(m, dari, sampai):
    a, b = date.fromisoformat(dari), date.fromisoformat(sampai)
    hasil = {}

    def catat(c, total, waktu):
        if not c or not a <= waktu.astimezone(WIB).date() <= b:
            return
        n, t, w = hasil.get(c, (0, Decimal(0), waktu))
        hasil[c] = (n + 1, t + Decimal(str(total)), max(w, waktu))

    for s in m["sales"]:
        if not s["v"] and (s["plan"] is None or s["fin"]):
            catat(s["c"], s["t"], datetime.fromisoformat(s["w"]))
    for i in m["inv"]:
        catat(i["c"], i["t"], datetime.fromisoformat(i["w"]))
    diganti = {f["r"] for f in m["fak"] if f["r"]}
    for f in m["fak"]:
        if f["s"] != "batal" and not f["v"] and not f["b"] and f["k"] != "selisih_stok" and f["id"] not in diganti:
            catat(f["c"], f["t"], datetime.fromisoformat(f["d"] + "T00:00:00+07:00"))
    return hasil


def matriks(pg, mentah):
    """Daftar kombinasi yang berbeda dari hitungan ulang."""
    beda = []
    for (nama, header), m in mentah.items():
        for dari, sampai in PERIODE:
            if panggil(pg, rk.PENGGUNA[nama][0], header, dari, sampai) != referensi(m, dari, sampai):
                beda.append((nama, header, dari, sampai))
    return beda


def ditolak(pg, awalan, perintah, kata):
    try:
        terakhir(pg, awalan, perintah)
    except RuntimeError as error:
        assert kata in str(error), str(error)[:300]
        return
    raise AssertionError(f"seharusnya ditolak ({kata}): {perintah}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/usr/lib/postgresql/16/bin"))
    args = parser.parse_args()
    with NativePostgres(args.pg_bin) as pg:
        pg.sql(rk.hris.PLATFORM)
        pg.sql(rk.hris.PERAN)
        semua = sorted(rk.MIGRATIONS.glob("*.sql"))
        assert MIGRASI in semua
        for berkas in semua:
            if berkas.name in rk.hris.SEBELUM:
                pg.sql(rk.hris.SEBELUM[berkas.name])
            if "kategori_pengeluaran_rinci" in berkas.name:
                pg.sql(rk.SEED)
            try:
                pg.sql("begin;\n" + berkas.read_text() + "\ncommit;")
            except RuntimeError as error:
                if any(k in berkas.name for k in rk.DATA_FIX_KEYS):
                    continue
                raise AssertionError(f"Migrasi {berkas.name} gagal:\n{str(error)[:2000]}") from None
        print(f"PASS A: {len(semua)} migrasi berjalan dari nol", flush=True)

        rk.data(pg)
        rk.isi_dokumen(pg, 700)
        pg.sql("set session_replication_role = replica; update public.invoices set paid_status = 'Lunas' where right(id::text, 1) not in ('3', '7');")
        mentah = {}
        for nama in ("owner", "admin", "finance", "admin_umum_a", "staff_a", "dokter"):
            for header in rk.HEADER:
                mentah[(nama, header)] = json.loads(terakhir(pg, sesi(rk.PENGGUNA[nama][0], header), MENTAH))
        beda = matriks(pg, mentah)
        assert not beda, beda
        owner, staf = (len(panggil(pg, rk.PENGGUNA[n][0], None, *PERIODE[0])) for n in ("owner", "staff_a"))
        jumlah = [sum(v[0] for v in referensi(mentah[(n, None)], *PERIODE[0]).values()) for n in ("owner", "staff_a")]
        assert owner > 30 and jumlah[0] > jumlah[1] > 0, (owner, staf, jumlah)
        print(f"PASS B: {len(mentah) * len(PERIODE)} kombinasi sama dengan hitungan ulang lewat RLS (transaksi Owner {jumlah[0]}, staf cabang A {jumlah[1]})", flush=True)

        panggilan = "select count(*) from public.pelanggan_transaksi_periode('2026-01-01', '2026-01-31')"
        ditolak(pg, sesi(None, peran="anon"), panggilan, "permission denied")
        ditolak(pg, sesi(rk.PENGGUNA["admin_online"][0]), panggilan, "ADMIN_ONLINE")
        ditolak(pg, sesi(rk.PENGGUNA["owner_nonaktif"][0]), panggilan, "PERIODE_DITOLAK")
        ditolak(pg, sesi(rk.TANPA_PROFIL), panggilan, "PERIODE_DITOLAK")
        for a, b in (("'2026-02-02'", "'2026-02-01'"), ("null", "'2026-02-01'"), ("'2026-02-02'", "null"), ("'1999-12-31'", "'2026-02-01'")):
            ditolak(pg, sesi(rk.PENGGUNA["owner"][0]), f"select count(*) from public.pelanggan_transaksi_periode({a}, {b})", "PERIODE_TANGGAL")
        print("PASS C: anon, Admin Online, akun nonaktif/tanpa profil, dan periode tidak sah ditolak", flush=True)

        asli = MIGRASI.read_text().replace("create function", "create or replace function")
        mutan = {
            "tanggal UTC": ("at time zone 'Asia/Jakarta';", "at time zone 'UTC';"),
            "struk batal ikut": ("and s.voided_at is null", ""),
            "bayar belum final ikut": ("or s.payments_finalized_at is not null", "or true"),
            "tagihan belum lunas ikut": ("i.paid_status = 'Lunas' and", ""),
            "semua cabang": ("where public.user_can_access_branch(b.id)", ""),
            "faktur diganti ikut": ("and not exists (select 1 from public.sales_invoices g where g.replaces_invoice_id = f.id)", ""),
            "selisih stok ikut": ("and coalesce(f.kategori, 'umum') <> 'selisih_stok'", ""),
        }
        for nama, (dari, ke) in mutan.items():
            assert dari in asli, nama
            pg.sql("begin;\n" + asli.replace(dari, ke) + "\ncommit;")
            assert matriks(pg, mentah), f"mutan lolos: {nama}"
        pg.sql("begin;\n" + asli + "\ncommit;")
        assert not matriks(pg, mentah)
        print(f"PASS D: {len(mutan)} mutan ketahuan; fungsi asli dipulihkan", flush=True)

        rk.isi_dokumen(pg, 30000, mulai=1000)
        pg.sql("analyze;")
        mulai = time.time()
        panggil(pg, rk.PENGGUNA["owner"][0], None, "2026-01-01", "2026-12-31")
        lama = time.time() - mulai
        assert lama < 2, lama
        print(f"PASS E: 60.000+ dokumen setahun dibaca dalam {lama * 1000:.0f} ms", flush=True)


if __name__ == "__main__":
    main()
