#!/usr/bin/env python3
"""Metode bayar klinik tanpa bawaan Tunai (migrasi *_klinik_metode_bayar_tanpa_bawaan.sql) on a throwaway native PostgreSQL.

Rantai migrasi repo dari nol (shim auth/storage fiktif; akun beban fiktif disemai sebelum migrasi kategori pengeluaran;
migrasi koreksi data Production yang butuh data hosted dilewati bila gagal), lalu:
  * invoice_payments.metode tidak lagi punya DEFAULT dan tetap NOT NULL;
  * menulis pembayaran klinik tanpa metode DITOLAK (tidak diam-diam jadi Tunai);
  * menulis dengan metode eksplisit tetap bisa;
  * bawaan petshop (sales.metode_bayar, expenses.metode_bayar) tidak berubah.
  python3 -I scripts/test-klinik-metode-tanpa-bawaan-postgres.py [PG_BIN] [--baseline]
"""
import importlib.util
import os
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

spec = importlib.util.spec_from_file_location("fixture", ROOT / "scripts/test-accurate-inventory-accounting-postgres.py")
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)
MIGRATIONS = ROOT / "supabase/migrations"
CAND = sorted(MIGRATIONS.glob("*_klinik_metode_bayar_tanpa_bawaan.sql"))[0].name
args = [a for a in sys.argv[1:] if a != "--baseline"]
BASELINE = "--baseline" in sys.argv[1:]
BIN = Path(args[0] if args else os.environ.get("PG_BIN", "/usr/lib/postgresql/16/bin"))
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004',"
        "'740017','740005','720008','740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c "
        "on conflict(code) do update set is_active=true,is_header=false;\n")
DATA_FIX_KEYS = ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang")
DATA_FIX = [f.read_text() for f in MIGRATIONS.glob("*.sql") if any(k in f.name for k in DATA_FIX_KEYS)]


class Hook:
    def __init__(self, db): self.db = db
    def __getattr__(self, k): return getattr(self.db, k)
    def sql(self, source):
        if source.startswith("begin;\n-- Kategori pengeluaran rinci"): source = SEED + source
        if any(t in source for t in DATA_FIX):
            try: return self.db.sql(source)
            except RuntimeError: return ""
        return self.db.sql(source)


def build_chain(db):
    tmp = Path(tempfile.mkdtemp(prefix="kmtb.", dir="/opt/data"))
    try:
        (tmp / "supabase/migrations").mkdir(parents=True)
        (tmp / "supabase/tests/fixtures").mkdir(parents=True)
        fx = ROOT / "supabase/tests/fixtures/hosted_auth_uid.sql"
        if fx.exists(): (tmp / "supabase/tests/fixtures/hosted_auth_uid.sql").write_text(fx.read_text())
        for f in MIGRATIONS.glob("*.sql"):
            if not (BASELINE and f.name == CAND):
                (tmp / "supabase/migrations" / f.name).symlink_to(f)
        old = fixture.ROOT
        fixture.ROOT = tmp
        try: fixture.DisposablePostgres.bootstrap(Hook(db))
        finally: fixture.ROOT = old
    finally:
        for d in ("supabase/migrations", "supabase/tests/fixtures"):
            for f in (tmp / d).glob("*"): f.unlink()
        (tmp / "supabase/migrations").rmdir(); (tmp / "supabase/tests/fixtures").rmdir(); (tmp / "supabase/tests").rmdir(); (tmp / "supabase").rmdir(); tmp.rmdir()


def main():
    ok_all = True
    def check(name, ok, detail=""):
        nonlocal ok_all
        ok_all &= bool(ok)
        print(("PASS " if ok else "FAIL ") + name + (f" ({detail})" if detail and not ok else ""), flush=True)
    os.makedirs("/opt/data", exist_ok=True)
    with NativePostgres(BIN) as db:
        build_chain(db)
        col = db.last("select coalesce(column_default,'<none>')||'|'||is_nullable from information_schema.columns where table_schema='public' and table_name='invoice_payments' and column_name='metode';")
        check("invoice_payments.metode tanpa bawaan dan tetap wajib", col == "<none>|NO", col)
        try:
            db.sql("begin; set local session_replication_role=replica; insert into public.invoice_payments(invoice_id,amount) values(gen_random_uuid(),1); rollback;")
            check("pembayaran klinik tanpa metode ditolak", False, "diterima")
        except RuntimeError as e:
            check("pembayaran klinik tanpa metode ditolak", "metode" in str(e), str(e)[:200])
        try:
            db.sql("begin; set local session_replication_role=replica; insert into public.invoice_payments(invoice_id,amount,metode) values(gen_random_uuid(),1,'QRIS'); rollback;")
            check("pembayaran klinik dengan metode eksplisit tetap bisa", True)
        except RuntimeError as e:
            check("pembayaran klinik dengan metode eksplisit tetap bisa", False, str(e)[:200])
        petshop = db.last("select string_agg(table_name||'='||coalesce(column_default,'<none>'),',' order by table_name) from information_schema.columns where table_schema='public' and table_name in('sales','expenses') and column_name='metode_bayar';")
        check("bawaan petshop tidak diubah", petshop == "expenses='Tunai'::character varying,sales='Tunai'::character varying", petshop)
    if BASELINE:
        print("PASS RED (tanpa migrasi, cek gagal seperti seharusnya)" if not ok_all else "FAIL RED: lulus tanpa migrasi")
        return 0 if not ok_all else 1
    print("ALL PASS" if ok_all else "SOME FAILED")
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main())
