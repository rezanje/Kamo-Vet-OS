#!/usr/bin/env python3
"""Nomor WA pengirim per cabang (migrasi *_wa_nomor_cabang.sql) on a throwaway native PostgreSQL.

Rantai migrasi repo dari nol (pemutar rantai dari test-klinik-metode-tanpa-bawaan-postgres.py), lalu:
  * tabel nomor pengirim KOSONG (tidak ada cabang yang tersambung tanpa scan barcode);
  * satu baris per cabang + satu baris pusat (branch_id kosong); id sesi tidak boleh dipakai dua baris;
  * batasan isian: nama sesi OpenWA, nomor HP angka saja;
  * hak: semua pengguna aktif boleh MEMBACA (kasir/dokter perlu memilih nomor cabangnya), hanya Owner/Admin/Admin Umum menulis;
  * riwayat WA punya kolom sesi pengirim; log aktivitas terpasang.
  python3 -I scripts/test-wa-nomor-cabang-postgres.py [PG_BIN] [--baseline]
"""
import importlib.util
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
spec = importlib.util.spec_from_file_location("chain", ROOT / "scripts/test-klinik-metode-tanpa-bawaan-postgres.py")
chain = importlib.util.module_from_spec(spec)
args = [a for a in sys.argv[1:] if a != "--baseline"]
BASELINE = "--baseline" in sys.argv[1:]
sys.argv = [sys.argv[0]]  # modul rantai membaca argv sendiri; kandidatnya diganti di bawah
spec.loader.exec_module(chain)
from native_postgres import NativePostgres  # noqa: E402

CAND = sorted((ROOT / "supabase/migrations").glob("*_wa_nomor_cabang.sql"))[0].name
chain.CAND = CAND
chain.BASELINE = BASELINE
BIN = Path(args[0] if args else os.environ.get("PG_BIN", "/usr/lib/postgresql/16/bin"))

SUITE = r"""
begin;
create function pg_temp.ok(v boolean, l text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'Assertion failed: %', l; end if; end$$;
create function pg_temp.reject(stmt text, l text) returns void language plpgsql as $$declare f boolean:=false;begin
 begin execute stmt; exception when others then f:=true; end; if not f then raise exception 'Expected rejection: %', l; end if; end$$;
insert into auth.users(id,email) values('a7300000-0000-4000-8000-000000000001','admin@uji.example'),('a7300000-0000-4000-8000-000000000002','kasir@uji.example'),('a7300000-0000-4000-8000-000000000003','nonaktif@uji.example');
alter table profiles disable trigger user;
update profiles set role=case id when 'a7300000-0000-4000-8000-000000000001' then 'ADMIN_UMUM'::user_role else 'STAFF'::user_role end,
  is_active=(id<>'a7300000-0000-4000-8000-000000000003') where id::text like 'a730%';
alter table profiles enable trigger user;
insert into branches(id,name,code,type) values('a7400000-0000-4000-8000-000000000001','Cabang uji WA 1','WN1','KLINIK'),('a7400000-0000-4000-8000-000000000002','Cabang uji WA 2','WN2','KLINIK');

select pg_temp.ok((select count(*)=0 from wa_senders), 'bawaan kosong: tidak ada nomor tersambung');
insert into wa_senders(branch_id,session_id,session_name,status) values(null,'s-pusat','kamo-pusat','ready');
insert into wa_senders(branch_id,session_id,session_name,status,phone) values('a7400000-0000-4000-8000-000000000001','s-c1','kamo-wn1','ready','6281111111111');
select pg_temp.reject($q$insert into wa_senders(branch_id,session_name) values(null,'kamo-pusat-2')$q$, 'hanya satu nomor pusat');
select pg_temp.reject($q$insert into wa_senders(branch_id) values('a7400000-0000-4000-8000-000000000001')$q$, 'satu nomor per cabang');
select pg_temp.reject($q$insert into wa_senders(branch_id,session_id) values('a7400000-0000-4000-8000-000000000002','s-c1')$q$, 'satu sesi tidak dipakai dua cabang');
select pg_temp.reject($q$insert into wa_senders(branch_id,session_name) values('a7400000-0000-4000-8000-000000000002','nama sesi/aneh')$q$, 'nama sesi OpenWA');
select pg_temp.reject($q$insert into wa_senders(branch_id,phone) values('a7400000-0000-4000-8000-000000000002','+62 811')$q$, 'nomor HP angka saja');
insert into whatsapp_message_log(trigger_key,idempotency_key,phone,message,sender_session_id) values('receipt','uji-nc-1','6281234567890','m','s-c1');

set role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000002',true);
select pg_temp.ok((select count(*)=2 from wa_senders), 'kasir aktif membaca nomor pengirim');
update wa_senders set session_id='dibajak' where branch_id is null;
select pg_temp.reject($q$insert into wa_senders(branch_id,session_name) values('a7400000-0000-4000-8000-000000000002','kamo-wn2')$q$, 'kasir tidak bisa menambah nomor');
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000003',true);
select pg_temp.ok((select count(*)=0 from wa_senders), 'pengguna nonaktif tidak membaca');
select set_config('request.jwt.claim.sub','a7300000-0000-4000-8000-000000000001',true);
insert into wa_senders(branch_id,session_name,status) values('a7400000-0000-4000-8000-000000000002','kamo-wn2','belum');
update wa_senders set is_active=false where branch_id='a7400000-0000-4000-8000-000000000001';
select pg_temp.ok((select count(*)=3 from wa_senders) and (select not is_active from wa_senders where branch_id='a7400000-0000-4000-8000-000000000001'), 'Admin Umum menambah & mengubah nomor');
reset role;
select pg_temp.ok((select session_id='s-pusat' from wa_senders where branch_id is null), 'kasir tidak bisa mengubah sesi pusat');
delete from branches where id='a7400000-0000-4000-8000-000000000002';
select pg_temp.ok((select count(*)=2 from wa_senders), 'nomor ikut terhapus bersama cabangnya');
select pg_temp.ok(exists(select 1 from activity_log_sources where entity='wa_senders') and exists(select 1 from pg_trigger where tgname='a01_activity_change' and tgrelid='public.wa_senders'::regclass), 'log aktivitas terpasang');
select 'WA NOMOR CABANG PASS';
rollback;
"""


def main():
    os.makedirs("/opt/data", exist_ok=True)
    with NativePostgres(BIN) as db:
        chain.build_chain(db)
        try:
            out = db.sql(SUITE)
            ok, detail = out.splitlines()[-1] == "WA NOMOR CABANG PASS", out.splitlines()[-1]
        except RuntimeError as error:
            ok, detail = False, " | ".join(str(error).strip().splitlines()[:3])[:600]
    if BASELINE:
        print(("PASS RED (tanpa migrasi, suite gagal seperti seharusnya): " if not ok else "FAIL RED: lulus tanpa migrasi: ") + detail)
        return 0 if not ok else 1
    print(("PASS " if ok else "FAIL ") + detail)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
