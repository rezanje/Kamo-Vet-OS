"""Uji migrasi poin beredar & tutup poin tahunan di PostgreSQL sementara (data fiktif, tanpa URL database).

Pakai: python3 scripts/test-poin-tutup-tahun-postgres.py [/usr/lib/postgresql/16/bin]
"""
import json
import sys
from pathlib import Path

from native_postgres import NativePostgres

ROOT = Path(__file__).resolve().parent.parent
MIGRASI = (ROOT / "supabase/migrations/20261229110000_poin_beredar_tutup_tahun.sql").read_text()
OWNER, STAF = "00000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-000000000002"

DASAR = f"""
create role anon; create role authenticated; create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
grant usage on schema auth to authenticated;
create table public.profiles(id uuid primary key, role text, is_active boolean default true);
insert into public.profiles values ('{OWNER}', 'OWNER'), ('{STAF}', 'STAFF');
create table public.tier_settings(id integer primary key, bronze_min integer);
insert into public.tier_settings values (1, 5000000);
create table public.customers(id uuid primary key default gen_random_uuid(), points integer);
create table public.point_ledger(id uuid primary key default gen_random_uuid(), customer_id uuid not null references public.customers(id),
  delta integer not null, saldo integer not null, ref varchar(50), description varchar(160), created_at timestamptz default now(),
  entry_type varchar(20) not null default 'transaction' check (entry_type in ('transaction','redeem','expiry','annual_close','adjustment')),
  created_by uuid);
create index on public.point_ledger(customer_id, created_at);
grant select on public.customers to authenticated;
insert into public.customers(points) select case when g <= 2300 then 10 when g = 2301 then null else 0 end from generate_series(1, 2400) g;
"""


def main():
    with NativePostgres(sys.argv[1] if len(sys.argv) > 1 else "/usr/lib/postgresql/16/bin") as db:
        db.sql(DASAR)
        db.sql(MIGRASI)
        db.sql(MIGRASI)  # aman dipasang ulang

        def sebagai(uid, perintah):
            return db.last(f"set app.uid = '{uid}'; set role authenticated; {perintah}")

        def ditolak(uid, tahun, pesan):
            try:
                sebagai(uid, f"select public.tutup_poin_tahunan({tahun})")
            except RuntimeError as e:
                assert pesan in str(e), e
            else:
                raise AssertionError(f"seharusnya ditolak: {pesan}")

        def tutup(tahun):
            return json.loads(sebagai(OWNER, f"select public.tutup_poin_tahunan({tahun}, 1000)"))

        assert sebagai(OWNER, "select * from public.poin_beredar()") == "23000|2300"
        ditolak(STAF, 2025, "Hanya OWNER")
        ditolak(OWNER, 2099, "tidak valid")

        # Terputus setelah kelompok pertama: buku poin dan saldo tetap cocok, lalu bisa dilanjutkan.
        assert tutup(2025) == {"pelanggan": 1000, "selesai": False}
        assert sebagai(OWNER, "select * from public.poin_beredar()") == "13000|1300"
        assert db.last("select count(*), sum(delta) from public.point_ledger") == "1000|-10000"
        # Pelanggan yang sudah ditutup lalu belanja lagi tidak ikut hangus waktu dilanjutkan.
        db.sql("update public.customers set points = 7 where id = (select customer_id from public.point_ledger limit 1)")
        assert tutup(2025) == {"pelanggan": 1000, "selesai": False}
        assert tutup(2025) == {"pelanggan": 300, "selesai": True}
        assert sebagai(OWNER, "select * from public.poin_beredar()") == "7|1"
        assert db.last("select count(*), count(distinct customer_id), sum(delta), min(entry_type), count(created_by) from public.point_ledger") \
            == "2300|2300|-23000|annual_close|2300"

        ditolak(OWNER, 2025, "sudah pernah ditutup")
        assert tutup(2026) == {"pelanggan": 1, "selesai": True}
        print("LULUS: poin beredar & tutup poin tahunan")


if __name__ == "__main__":
    main()
