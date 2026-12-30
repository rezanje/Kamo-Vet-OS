#!/usr/bin/env python3
"""Uji migrasi 20261231300000 (laporan_penjualan_rinci, laporan_pelanggan_teratas) di PostgreSQL sungguhan, data fiktif.

  A. Seluruh migrasi repo diputar dari nol.
  B. Kesetaraan: untuk tiap pengguna x header cabang x periode x cabang, isi fungsi == select yang sama langsung ke tabel sebagai
     `authenticated` (lewat RLS); dan Pelanggan Teratas == pelanggan_transaksi_periode + golongan + tanggal WIB.
  C. Pagar: anon, Admin Online, akun nonaktif, dan periode kosong.
  D. Mutan harus ketahuan oleh B.
  E. Kecepatan: sebulan berisi puluhan ribu dokumen.

Klaster lokal sekali pakai, tidak pernah terhubung ke Production.
    python3 -I scripts/test-laporan-sebulan-postgres.py [--pg-bin DIR]
"""
import argparse
import importlib.util
import os
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

_spec = importlib.util.spec_from_file_location("periode", ROOT / "scripts/test-pelanggan-transaksi-periode-postgres.py")
pr = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pr)
rk = pr.rk
MIGRASI = rk.MIGRATIONS / "20261231300000_laporan_sebulan_cepat.sql"

# Select yang digantikan (bentuk embed PostgREST), dijalankan lewat RLS.
LANGSUNG = """select md5(jsonb_build_object(
 'n_sales', (select count(*) from public.sales s where {ws}),
 'n_invoices', (select count(*) from public.invoices i join public.visits v on v.id = i.visit_id where {wi}),
 'sales', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]') from (
   select s.id, s.branch_id, s.no_struk, s.cashier_name, s.cashier_id, s.total, s.merchant_fee_total, s.metode_bayar, s.channel, s.marketplace_status,
          s.created_at, s.payment_plan, s.payments_finalized_at, s.voided_at,
          coalesce((select jsonb_agg(jsonb_build_object('method', p.method, 'amount', p.amount, 'fee_percent', p.fee_percent, 'fee_amount', p.fee_amount) order by p.ctid)
                    from public.sale_payments p where p.sale_id = s.id), '[]') sale_payments,
          (select jsonb_build_object('name', b.name) from public.branches b where b.id = s.branch_id) branches,
          (select jsonb_build_object('name', c.name) from public.customers c where c.id = s.customer_id) customers
   from public.sales s where {ws}) x),
 'invoices', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]') from (
   select i.id, i.invoice_no, i.cashier_name, i.cashier_profile_id, i.total, i.metode_bayar, i.dp_amount, i.stage_billing, i.paid_status, i.created_at, i.visit_id,
          jsonb_build_object('branch_id', v.branch_id,
            'branches', (select jsonb_build_object('name', b.name) from public.branches b where b.id = v.branch_id),
            'customers', (select jsonb_build_object('name', c.name) from public.customers c where c.id = v.customer_id)) visits
   from public.invoices i join public.visits v on v.id = i.visit_id where {wi}) x)
)::text) || ' ' || (select count(*) from public.sales s where {ws}) || ' ' || (select count(*) from public.invoices i join public.visits v on v.id = i.visit_id where {wi})"""
TERATAS = """select md5(jsonb_build_object('n', count(*), 'rows', coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'nama', c.name, 'hp', c.phone,
 'golongan', (select k.nama from public.customer_categories k where k.id = c.category_id), 'trx', t.jumlah, 'total', t.total,
 'terakhir', to_char(t.terakhir + interval '7 hours', 'YYYY-MM-DD')) order by t.total desc, t.id), '[]'))::text) || ' ' || count(*)
 from public.pelanggan_transaksi_periode('{a}', '{b}') t join public.customers c on c.id = t.id"""


def matriks(pg, pengguna, cabang):
    beda, terbanyak = [], [0, 0, 0]
    for nama in pengguna:
        for header in rk.HEADER:
            awalan = pr.sesi(rk.PENGGUNA[nama][0], header) + "set local time zone 'UTC';\n"
            for a, b in pr.PERIODE:
                for cab in cabang:
                    def syarat(alias, kolom):
                        return (f"{alias}.created_at >= '{a}T00:00:00+07:00' and {alias}.created_at <= '{b}T23:59:59.999999+07:00'"
                                + (f" and {kolom} = '{cab}'" if cab else ""))
                    acuan = pr.terakhir(pg, awalan, LANGSUNG.format(ws=syarat("s", "s.branch_id"), wi="i.voided_at is null and " + syarat("i", "v.branch_id")))
                    fungsi = pr.terakhir(pg, awalan, "select md5(d::text) || ' ' || (d->>'n_sales') || ' ' || (d->>'n_invoices') from public.laporan_penjualan_rinci("
                                         f"'{a}T00:00:00+07:00', '{b}T23:59:59.999999+07:00', {rk.q(cab) if cab else 'null'}) d")
                    if acuan != fungsi:
                        beda.append((nama, header, a, b, cab))
                    _, s, i = acuan.split()
                    terbanyak = [max(terbanyak[0], int(s)), max(terbanyak[1], int(i)), terbanyak[2]]
                acuan = pr.terakhir(pg, awalan, TERATAS.format(a=a, b=b))
                fungsi = pr.terakhir(pg, awalan, f"select md5(d::text) || ' ' || (d->>'n') from public.laporan_pelanggan_teratas('{a}', '{b}') d")
                if acuan != fungsi:
                    beda.append((nama, header, a, b, "teratas"))
                terbanyak[2] = max(terbanyak[2], int(acuan.split()[1]))
    return beda, terbanyak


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
        pg.sql("""set session_replication_role = replica;
          update public.invoices set paid_status = 'Lunas' where right(id::text, 1) not in ('3', '7');
          insert into public.sale_payments (sale_id, method, amount, coa_code, account_snapshot) select id, m, 1, (select code from public.coa_accounts order by code limit 1), '{}' from public.sales, unnest(array['Tunai', 'QRIS']) m where right(id::text, 1) in ('1', '2') on conflict do nothing;
          insert into public.customer_categories (nama) values ('Reseller Uji');
          update public.customers set category_id = (select id from public.customer_categories where nama = 'Reseller Uji') where right(id::text, 1) in ('1', '2', '3');""")
        cabang = [None] + pg.sql("select id from public.branches order by id").split()[:2]
        semua_pengguna = ("owner", "admin", "finance", "admin_umum_a", "staff_a", "dokter")
        beda, banyak = matriks(pg, semua_pengguna, cabang)
        assert not beda, beda[:5]
        assert min(banyak) > 30, banyak
        print(f"PASS B: {len(semua_pengguna) * len(rk.HEADER) * len(pr.PERIODE) * (len(cabang) + 1)} kombinasi sama dengan bacaan lewat RLS (terbanyak {banyak})", flush=True)

        rinci = "select public.laporan_penjualan_rinci('2026-01-01', '2026-01-31')"
        teratas = "select public.laporan_pelanggan_teratas('2026-01-01', '2026-01-31')"
        for perintah in (rinci, teratas):
            pr.ditolak(pg, pr.sesi(None, peran="anon"), perintah, "permission denied")
            pr.ditolak(pg, pr.sesi(rk.PENGGUNA["admin_online"][0]), perintah, "ADMIN_ONLINE")
        pr.ditolak(pg, pr.sesi(rk.PENGGUNA["owner_nonaktif"][0]), teratas, "PERIODE_DITOLAK")
        nonaktif = pr.terakhir(pg, pr.sesi(rk.PENGGUNA["owner_nonaktif"][0]), "select d->>'n_sales' from public.laporan_penjualan_rinci('2026-01-01', '2026-12-31') d")
        assert nonaktif == "0", nonaktif
        pr.ditolak(pg, pr.sesi(rk.PENGGUNA["owner"][0]), "select public.laporan_penjualan_rinci(null, now())", "LAPORAN_RINCI_PERIODE")
        print("PASS C: anon, Admin Online, akun nonaktif, periode kosong", flush=True)

        asli = MIGRASI.read_text().replace("create function", "create or replace function")
        mutan = {
            "semua cabang": ("where public.user_can_access_branch(b.id)", ""),
            "invoice batal ikut": ("and i.voided_at is null", ""),
            "saringan cabang struk hilang": ("and (p_cabang is null or s.branch_id = p_cabang)", ""),
            "saringan cabang invoice hilang": ("and (p_cabang is null or v.branch_id = p_cabang)", ""),
            "batas akhir tidak ikut": ("s.created_at <= p_akhir", "s.created_at < p_akhir - interval '1 day'"),
            "tanggal terakhir UTC": ("at time zone 'Asia/Jakarta'", "at time zone 'UTC'"),
            "golongan hilang": ("'golongan', k.nama", "'golongan', null"),
        }
        for nama, (dari, ke) in mutan.items():
            assert dari in asli, nama
            pg.sql("begin;\n" + asli.replace(dari, ke) + "\ncommit;")
            assert matriks(pg, ("owner", "staff_a"), cabang)[0], f"mutan lolos: {nama}"
        pg.sql("begin;\n" + asli + "\ncommit;")
        assert not matriks(pg, ("owner", "staff_a"), cabang)[0]
        print(f"PASS D: {len(mutan)} mutan ketahuan; fungsi asli dipulihkan", flush=True)

        rk.isi_dokumen(pg, 30000, mulai=1000)
        pg.sql("analyze;")
        for nama, perintah in (("rinci setahun", "select length(public.laporan_penjualan_rinci('2026-01-01', '2026-12-31')::text)"),
                               ("teratas setahun", "select length(public.laporan_pelanggan_teratas('2026-01-01', '2026-12-31')::text)")):
            mulai = time.time()
            pr.terakhir(pg, pr.sesi(rk.PENGGUNA["owner"][0]), perintah)
            lama = time.time() - mulai
            assert lama < 6, (nama, lama)
            print(f"PASS E: {nama}, 60.000+ dokumen, {lama * 1000:.0f} ms", flush=True)


if __name__ == "__main__":
    main()
