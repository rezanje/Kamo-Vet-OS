#!/usr/bin/env python3
"""Blast tagihan WA + kolom pengirim (migrasi *_wa_openwa_blast_tagihan.sql) on a throwaway native PostgreSQL.

Rantai migrasi repo dari nol (pemutar rantai dari test-klinik-metode-tanpa-bawaan-postgres.py), lalu:
  * pengaturan blast satu baris, bawaan MATI dan semua aturan/template KOSONG; rekening kosong;
  * batasan isian (template, angka, hari kirim, nomor rekening) menolak nilai asal-asalan;
  * log WA menerima pemicu billing_reminder dan kolom provider (openwa/fonnte saja);
  * hak: Finance/Admin Umum/Admin/Owner aktif boleh baca & ubah; kasir (STAFF) tidak melihat apa pun dan tidak bisa menulis;
  * rincian pengingat terhapus bersama log-nya; log aktivitas tercatat untuk perubahan pengaturan.
  python3 -I scripts/test-wa-blast-tagihan-postgres.py [PG_BIN] [--baseline]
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

CAND = sorted((ROOT / "supabase/migrations").glob("*_wa_openwa_blast_tagihan.sql"))[0].name
chain.CAND = CAND
chain.BASELINE = BASELINE
BIN = Path(args[0] if args else os.environ.get("PG_BIN", "/usr/lib/postgresql/16/bin"))

SUITE = r"""
begin;
create function pg_temp.ok(v boolean, l text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'Assertion failed: %', l; end if; end$$;
create function pg_temp.reject(stmt text, l text) returns void language plpgsql as $$declare f boolean:=false;begin
 begin execute stmt; exception when others then f:=true; end; if not f then raise exception 'Expected rejection: %', l; end if; end$$;
insert into auth.users(id,email) values('a7100000-0000-4000-8000-000000000001','fin@uji.example'),('a7100000-0000-4000-8000-000000000002','kasir@uji.example');
alter table profiles disable trigger user;
update profiles set role=case id when 'a7100000-0000-4000-8000-000000000001' then 'FINANCE'::user_role else 'STAFF'::user_role end, is_active=true where id::text like 'a710%';
alter table profiles enable trigger user;
insert into branches(id,name,code,type) values('a7200000-0000-4000-8000-000000000001','Cabang uji WA','WAU','OFFICE');

select pg_temp.ok((select count(*)=1 from wa_billing_settings), 'pengaturan satu baris');
select pg_temp.ok((select not is_enabled and template is null and min_days_overdue is null and repeat_every_days is null and max_reminders is null and send_weekdays is null and min_amount is null from wa_billing_settings), 'bawaan MATI dan aturan/template kosong');
select pg_temp.ok((select count(*)=0 from wa_billing_accounts), 'rekening kosong');
select pg_temp.reject($q$insert into wa_billing_settings(id) values(false)$q$, 'hanya satu baris');
select pg_temp.reject($q$update wa_billing_settings set template='pendek'$q$, 'template terlalu pendek');
select pg_temp.reject($q$update wa_billing_settings set send_weekdays=array[0]::smallint[]$q$, 'hari kirim 1..7');
select pg_temp.reject($q$update wa_billing_settings set repeat_every_days=0$q$, 'ulang minimal 1 hari');
select pg_temp.reject($q$insert into wa_billing_accounts(branch_id,bank,account_no,account_name) values('a7200000-0000-4000-8000-000000000001','BCA','abc','PT')$q$, 'nomor rekening angka');
select pg_temp.reject($q$insert into whatsapp_message_log(trigger_key,idempotency_key,phone,message,provider) values('billing_reminder','x','62','m','lain')$q$, 'provider hanya openwa/fonnte');
insert into whatsapp_message_log(trigger_key,idempotency_key,phone,message,provider) values('billing_reminder','uji-1','6281234567890','m','openwa');
insert into wa_billing_reminder_items(log_id,source,ref_id,ref_no,sisa,reminded_on) select id,'klinik',gen_random_uuid(),'INV',1000,current_date from whatsapp_message_log where idempotency_key='uji-1';
select pg_temp.reject($q$insert into wa_billing_reminder_items(log_id,source,ref_id,sisa,reminded_on) select id,'lain',gen_random_uuid(),1,current_date from whatsapp_message_log where idempotency_key='uji-1'$q$, 'sumber tagihan dikenal');

set role authenticated;
select set_config('request.jwt.claim.sub','a7100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select pg_temp.ok((select count(*)=1 from wa_billing_settings) and (select count(*)>=1 from whatsapp_message_log), 'Finance membaca pengaturan & riwayat WA');
update wa_billing_settings set template='Halo {nama_pelanggan} {daftar_tagihan}', min_days_overdue=7, repeat_every_days=7, max_reminders=3, send_weekdays=array[1,3,5]::smallint[];
insert into wa_billing_accounts(branch_id,bank,account_no,account_name) values('a7200000-0000-4000-8000-000000000001','BCA','1234 567 890','PT Kamo Uji');
select pg_temp.ok((select max_reminders=3 from wa_billing_settings) and (select count(*)=1 from wa_billing_accounts), 'Finance mengisi aturan & rekening');
select set_config('request.jwt.claim.sub','a7100000-0000-4000-8000-000000000002',true);
select pg_temp.ok((select count(*)=0 from wa_billing_settings) and (select count(*)=0 from wa_billing_accounts) and (select count(*)=0 from whatsapp_message_log) and (select count(*)=0 from wa_billing_reminder_items), 'kasir tidak melihat apa pun');
select pg_temp.reject($q$insert into wa_billing_accounts(branch_id,bank,account_no,account_name) values(gen_random_uuid(),'BCA','12345','X')$q$, 'kasir tidak bisa menulis rekening');
update wa_billing_settings set is_enabled=true;
reset role;
select pg_temp.ok((select not is_enabled from wa_billing_settings), 'kasir tidak bisa menyalakan blast');
delete from whatsapp_message_log where idempotency_key='uji-1';
select pg_temp.ok((select count(*)=0 from wa_billing_reminder_items), 'rincian ikut terhapus bersama log');
select pg_temp.ok(exists(select 1 from activity_log_sources where entity='wa_billing_settings') and exists(select 1 from pg_trigger where tgname='a01_activity_change' and tgrelid='public.wa_billing_accounts'::regclass), 'log aktivitas terpasang');
select 'WA BLAST PASS';
rollback;
"""


def main():
    os.makedirs("/opt/data", exist_ok=True)
    with NativePostgres(BIN) as db:
        chain.build_chain(db)
        try:
            out = db.sql(SUITE)
            ok, detail = out.splitlines()[-1] == "WA BLAST PASS", out.splitlines()[-1]
        except RuntimeError as error:
            ok, detail = False, " | ".join(str(error).strip().splitlines()[:3])[:600]
    if BASELINE:
        print(("PASS RED (tanpa migrasi, suite gagal seperti seharusnya): " if not ok else "FAIL RED: lulus tanpa migrasi: ") + detail)
        return 0 if not ok else 1
    print(("PASS " if ok else "FAIL ") + detail)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
