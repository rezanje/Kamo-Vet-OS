-- Suite SQL PR-2 Antrian Kirim WA (dijalankan setelah migrasi *_wa_gerbang_kirim.sql dan *_wa_antrian_kirim.sql). Semua fiktif, tidak ada WA nyata.
begin;
create function pg_temp.ok(v boolean, l text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'GAGAL: %', l; end if; raise notice 'BP_PASS %', l; end$$;
create function pg_temp.tolak(stmt text, p_pesan text, l text) returns void language plpgsql as $$declare m text:=null;begin
 begin execute stmt; exception when others then m:=sqlerrm; end;
 if m is null then raise exception 'GAGAL (seharusnya ditolak): %', l; end if;
 if position(p_pesan in m)=0 then raise exception 'GAGAL (pesan salah: %): %', m, l; end if; raise notice 'BP_PASS %', l; end$$;
create function pg_temp.as_user(u text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub', u, true); perform set_config('request.jwt.claim.role','authenticated',true); execute 'set local role authenticated'; end$$;
create function pg_temp.fin() returns void language plpgsql as $$begin execute 'reset role'; perform set_config('request.jwt.claim.sub','',true); perform set_config('request.jwt.claims','',true); end$$;
create function pg_temp.as_server() returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub', '', true); perform set_config('request.jwt.claims', '', true); execute 'set local role service_role'; end$$;
create function pg_temp.u(n int) returns text language sql as $$select ('a7a00000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))$$;
create function pg_temp.item(n int, p_branch text, p_jalur text default 'retensi', p_phone text default null) returns jsonb language sql as $$
 select jsonb_build_object('jalur',p_jalur,'trigger_key',case p_jalur when 'tagihan' then 'billing_reminder' when 'struk' then 'receipt' else 'post_treatment' end,
  'branch_id',p_branch,'customer_id',case n%3 when 0 then 'a7c00000-0000-4000-8000-000000000001' when 1 then 'a7c00000-0000-4000-8000-000000000002' else null end,
  'phone',coalesce(p_phone,'0812345'||lpad(n::text,5,'0')),'message','pesan uji '||n,'idempotency_key','uji:'||p_jalur||':'||n) $$;
create function pg_temp.st(i text) returns text language sql security definer as $$select status from wa_outbox where idempotency_key=i$$;
create function pg_temp.sch(i text) returns timestamptz language sql security definer as $$select dijadwalkan_pada from wa_outbox where idempotency_key=i$$;
create function pg_temp.id(i text) returns uuid language sql security definer as $$select id from wa_outbox where idempotency_key=i$$;

insert into auth.users(id,email) select pg_temp.u(n)::uuid, 'q'||n||'@uji.example' from generate_series(1,7) n;
alter table profiles disable trigger user;
update profiles set role = case id::text
  when pg_temp.u(1) then 'OWNER'::user_role when pg_temp.u(2) then 'ADMIN'::user_role when pg_temp.u(3) then 'ADMIN'::user_role when pg_temp.u(4) then 'ADMIN_UMUM'::user_role
  when pg_temp.u(5) then 'FINANCE'::user_role when pg_temp.u(6) then 'STAFF'::user_role else 'ADMIN_ONLINE'::user_role end, is_active=true where id::text like 'a7a00000%';
alter table profiles enable trigger user;
insert into branches(id,name,code,type) values('a7b00000-0000-4000-8000-000000000001','Cabang antrian 1','AN1','KLINIK'),('a7b00000-0000-4000-8000-000000000002','Cabang antrian 2','AN2','KLINIK');
insert into user_branches(user_id,branch_id) values (pg_temp.u(2)::uuid,'a7b00000-0000-4000-8000-000000000001'),(pg_temp.u(3)::uuid,'a7b00000-0000-4000-8000-000000000002'),(pg_temp.u(6)::uuid,'a7b00000-0000-4000-8000-000000000001'),(pg_temp.u(7)::uuid,'a7b00000-0000-4000-8000-000000000001');
-- Admin cabang = ADMIN dengan all_branches dimatikan Owner (bawaan ADMIN melihat semua cabang)
set local session_replication_role=replica; insert into role_capabilities(role,all_branches) values('ADMIN',false) on conflict(role) do update set all_branches=false; set local session_replication_role=origin;
insert into customers(id,name,phone) values('a7c00000-0000-4000-8000-000000000001','Pelanggan Antrian A','081111111101'),('a7c00000-0000-4000-8000-000000000002','Pelanggan Antrian B','081111111102');
insert into wa_senders(id,branch_id,session_id,session_name,phone,status,is_active) values
 ('a7d00000-0000-4000-8000-000000000000',null,'s-pusat','kamo-pusat','628110000000','ready',true),
 ('a7d00000-0000-4000-8000-000000000001','a7b00000-0000-4000-8000-000000000001','s-b1','kamo-b1','628110000001','ready',true),
 ('a7d00000-0000-4000-8000-000000000002','a7b00000-0000-4000-8000-000000000002','s-b2','kamo-b2','628110000002','belum',true);

-- 0. bawaan aman
select pg_temp.ok((select kuota_harian_bawaan=30 and jeda_min_menit=4 and jeda_maks_menit=7 and jam_mulai=9 and jam_selesai=19 and not hentikan_semua from wa_antrian_setting), 'bawaan: kuota 30, jeda 4-7, jam 09-19, tidak dihentikan');
select pg_temp.ok((select count(*)=0 from wa_outbox) and (select count(*)=0 from wa_antrian_riwayat_setting), 'antrian dan riwayat setting kosong');
select pg_temp.ok((select count(*)=3 from wa_senders where kuota_harian is null), 'kuota per nomor kosong = ikut bawaan');
-- batas keras di tabel
select pg_temp.tolak($q$update wa_antrian_setting set kuota_harian_bawaan=0$q$,'kuota_harian_bawaan','kuota 0 ditolak');
select pg_temp.tolak($q$update wa_antrian_setting set kuota_harian_bawaan=101$q$,'kuota_harian_bawaan','kuota > 100 ditolak');
select pg_temp.tolak($q$update wa_antrian_setting set jeda_min_menit=3$q$,'jeda_min_menit','jeda minimum di bawah 4 ditolak');
select pg_temp.tolak($q$update wa_antrian_setting set jeda_min_menit=4, jeda_maks_menit=5$q$,'wa_antrian_jeda_rata2','rata-rata jeda di bawah 5 ditolak');
select pg_temp.tolak($q$update wa_antrian_setting set jeda_min_menit=8, jeda_maks_menit=7$q$,'wa_antrian_jeda_urut','jeda maks < min ditolak');
select pg_temp.tolak($q$update wa_antrian_setting set jam_mulai=19, jam_selesai=9$q$,'wa_antrian_jam_urut','jam mulai >= selesai ditolak');
select pg_temp.tolak($q$update wa_senders set kuota_harian=101 where session_id='s-b1'$q$,'kuota_harian','kuota nomor > 100 ditolak');
select pg_temp.tolak($q$insert into wa_antrian_setting(id) values (false)$q$,'wa_antrian_setting','hanya satu baris setting');

-- jam kirim sepanjang hari untuk uji jeda/kuota (jam kirim diuji sendiri di bawah)
update wa_antrian_setting set jam_mulai=0, jam_selesai=24;
select pg_temp.ok((select count(*)=2 from wa_antrian_riwayat_setting where oleh is null and kolom in ('jam_mulai','jam_selesai')), 'perubahan lewat jalur database juga masuk riwayat (oleh kosong)');

-- 1. menyiapkan draf: hanya jalur server / admin; gerbang STOP dipakai
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(1,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(2,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(3,'a7b00000-0000-4000-8000-000000000001'),
   pg_temp.item(4,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(5,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(6,'a7b00000-0000-4000-8000-000000000002'),pg_temp.item(7,null),
   pg_temp.item(8,'a7b00000-0000-4000-8000-000000000001','tagihan'),pg_temp.item(11,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(9,'a7b00000-0000-4000-8000-000000000001','retensi','12345')))->>'dibuat')='9', 'cron menyiapkan 9 draf; nomor tidak valid ditahan');
select pg_temp.ok((public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(1,'a7b00000-0000-4000-8000-000000000001'))))->>'duplikat'='1', 'kunci sama: tidak dobel');
select pg_temp.fin();
select pg_temp.ok((select count(*)=9 and bool_and(status='draf') and bool_and(ditekan_oleh is null) from wa_outbox), 'semua baru berstatus draf, tidak ada yang menekan');
select pg_temp.ok((select count(*)=0 from whatsapp_message_log), 'menyiapkan draf tidak menulis riwayat WA dan tidak mengirim');
insert into wa_stop_nomor(nomor,sumber) values('6281299900004','uji');
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(4,'a7b00000-0000-4000-8000-000000000001','retensi','081234500041'), pg_temp.item(10,'a7b00000-0000-4000-8000-000000000001','retensi','081299900004')))->>'ditahan')='1', 'nomor STOP ditahan saat menyiapkan');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(6));
select pg_temp.tolak($$select public.wa_antrian_siapkan('[]'::jsonb)$$,'ACCESS_DENIED','kasir tidak bisa menyiapkan');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(3));
select pg_temp.tolak($q$select public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(50,'a7b00000-0000-4000-8000-000000000001')))$q$,'ACCESS_DENIED','admin cabang 2 tidak bisa menyiapkan untuk cabang 1');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(5));
select pg_temp.tolak($q$select public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(51,'a7b00000-0000-4000-8000-000000000001','retensi')))$q$,'ACCESS_DENIED','FINANCE hanya jalur tagihan');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(7));
select pg_temp.tolak($$select public.wa_antrian_siapkan('[]'::jsonb)$$,'ADMIN_ONLINE','Admin Online ditolak');
select pg_temp.fin();
-- kedaluwarsa: draf yang lewat hari berlakunya dibatalkan saat menyiapkan berikutnya
alter table wa_outbox disable trigger a00_wa_outbox_jaga; update wa_outbox set berlaku_sampai=current_date-5 where idempotency_key='uji:retensi:7'; alter table wa_outbox enable trigger a00_wa_outbox_jaga;
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_siapkan('[]'::jsonb))->>'kedaluwarsa'='1', 'draf kedaluwarsa dibatalkan');
select pg_temp.fin();
select pg_temp.ok(pg_temp.st('uji:retensi:7')='dibatalkan', 'status dibatalkan (kedaluwarsa)');

-- 2. hanya manusia yang bisa menekan
select pg_temp.as_server();
select pg_temp.tolak($$select public.wa_antrian_tekan(pg_temp.id('uji:retensi:1'))$$,'permission denied','service_role/cron tidak bisa menekan (hak panggil dicabut)');
select pg_temp.tolak($$select public.wa_antrian_tekan_banyak(array[pg_temp.id('uji:retensi:1')],1)$$,'permission denied','service_role tidak bisa menekan banyak (hak panggil dicabut)');
select pg_temp.fin();
select pg_temp.tolak($$select public.wa_antrian_tekan(pg_temp.id('uji:retensi:1'))$$,'WA_HARUS_MANUSIA','tanpa pengguna (superuser tanpa jwt) tidak bisa menekan');
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.ok((select count(*)=8 from wa_outbox), 'admin cabang 1 melihat pesan cabang 1 dan tanpa cabang, bukan cabang 2');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(6));
select pg_temp.ok((select count(*)=0 from wa_outbox), 'kasir tidak melihat antrian');
select pg_temp.ok((public.wa_antrian_tekan(pg_temp.id('uji:retensi:1')))->>'kode'='AKSES', 'kasir tidak bisa menekan');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(3));
select pg_temp.ok((public.wa_antrian_tekan(pg_temp.id('uji:retensi:1')))->>'kode'='AKSES', 'admin cabang 2 tidak bisa menekan pesan cabang 1');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(5));
select pg_temp.ok((select count(*)=1 from wa_outbox) and (public.wa_antrian_tekan(pg_temp.id('uji:retensi:1')))->>'kode'='AKSES', 'FINANCE hanya melihat/menekan jalur tagihan');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(7));
select pg_temp.tolak($$select public.wa_antrian_tekan(pg_temp.id('uji:retensi:1'))$$,'ADMIN_ONLINE','Admin Online tidak bisa menekan');
select pg_temp.fin();

-- draf yang kedaluwarsa tidak bisa ditekan
select pg_temp.as_server();
select public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(700,'a7b00000-0000-4000-8000-000000000001')));
select pg_temp.fin();
alter table wa_outbox disable trigger a00_wa_outbox_jaga; update wa_outbox set berlaku_sampai=current_date-3 where idempotency_key='uji:retensi:700'; alter table wa_outbox enable trigger a00_wa_outbox_jaga;
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.ok((public.wa_antrian_tekan(pg_temp.id('uji:retensi:700')))->>'kode'='KEDALUWARSA', 'menekan draf kedaluwarsa ditolak');
select pg_temp.fin();
select pg_temp.ok(pg_temp.st('uji:retensi:700')='dibatalkan', 'draf kedaluwarsa dibatalkan saat ditekan');

-- 3. satu klik = satu pesan, terjadwal; jeda 4-7 menit per nomor; kuota
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.ok((public.wa_antrian_tekan(pg_temp.id('uji:retensi:1')))->>'ok'='true', 'admin cabang 1 menekan satu pesan');
select pg_temp.ok((public.wa_antrian_tekan(pg_temp.id('uji:retensi:1')))->>'kode'='STATUS', 'klik dua kali: tidak dijadwalkan dua kali');
select pg_temp.fin();
select pg_temp.ok((select status='menunggu' and ditekan_oleh=pg_temp.u(2)::uuid and ditekan_pada is not null and sender_id='a7d00000-0000-4000-8000-000000000001' and sender_session_id='s-b1' and dijadwalkan_pada is not null from wa_outbox where idempotency_key='uji:retensi:1'), 'dicatat siapa/kapan menekan + nomor cabang 1 dipilih');
select pg_temp.ok((select count(*)=1 from wa_outbox where status='menunggu'), 'hanya SATU pesan yang menunggu setelah satu klik (tidak ada pesan lain ikut)');
select pg_temp.ok((select count(*)=0 from whatsapp_message_log), 'menekan tidak mengirim dan tidak menulis riwayat WA');
select pg_temp.as_user(pg_temp.u(2));
select public.wa_antrian_tekan_banyak(array[pg_temp.id('uji:retensi:2'),pg_temp.id('uji:retensi:3'),pg_temp.id('uji:retensi:4'),pg_temp.id('uji:retensi:5')],4);
select pg_temp.fin();
select pg_temp.ok((select count(*)=5 from wa_outbox where status='menunggu' and sender_id='a7d00000-0000-4000-8000-000000000001'), '4 pesan dicentang -> 5 menunggu di nomor cabang 1');
select pg_temp.ok((select min(d)>=interval '4 minutes' and max(d)<=interval '7 minutes 1 second' from (select dijadwalkan_pada-lag(dijadwalkan_pada) over (order by dijadwalkan_pada) d from wa_outbox where status='menunggu' and sender_id='a7d00000-0000-4000-8000-000000000001') x where d is not null), 'jarak jadwal antar pesan satu nomor 4-7 menit');
select pg_temp.ok((select (max(dijadwalkan_pada)-min(dijadwalkan_pada))>=interval '16 minutes' from wa_outbox where status='menunggu'), '5 pesan butuh minimal 4 jeda (>=16 menit) sampai selesai');
-- jumlah konfirmasi harus sama dengan yang dipilih
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.tolak($$select public.wa_antrian_tekan_banyak(array[pg_temp.id('uji:retensi:7')],2)$$,'WA_JUMLAH','jumlah konfirmasi berbeda ditolak');
select pg_temp.tolak($$select public.wa_antrian_tekan_banyak(array[]::uuid[],0)$$,'WA_JUMLAH','kosong ditolak');
select pg_temp.tolak($$select public.wa_antrian_tekan_banyak(array(select gen_random_uuid() from generate_series(1,101)),101)$$,'WA_JUMLAH','lebih dari 100 ditolak');
select pg_temp.fin();
-- pesan cabang 2 (nomor cabang 2 belum tersambung) jatuh ke pusat; tanpa cabang -> pusat
select pg_temp.as_user(pg_temp.u(4));
select pg_temp.ok((public.wa_antrian_tekan(pg_temp.id('uji:retensi:6')))->>'ok'='true' and (public.wa_antrian_tekan(pg_temp.id('uji:retensi:10')))->>'kode' is not null, 'Admin Umum menekan pesan cabang 2');
select pg_temp.fin();
select pg_temp.ok((select sender_id='a7d00000-0000-4000-8000-000000000000' from wa_outbox where idempotency_key='uji:retensi:6'), 'cabang tanpa nomor tersambung memakai nomor pusat');
update wa_senders set is_active=false where branch_id is null;
select pg_temp.as_user(pg_temp.u(4));
select pg_temp.ok((public.wa_antrian_tekan(pg_temp.id('uji:tagihan:8')))->>'ok'='true', 'tagihan cabang 1 jalan lewat nomor cabang 1');
select pg_temp.fin();
update wa_senders set is_active=false where branch_id='a7b00000-0000-4000-8000-000000000001';
select pg_temp.as_user(pg_temp.u(4));
select pg_temp.ok((public.wa_antrian_tekan(pg_temp.id('uji:retensi:11')))->>'kode'='TANPA_PENGIRIM', 'tanpa nomor aktif tidak dijadwalkan');
select pg_temp.fin();
select pg_temp.ok(not exists(select 1 from wa_outbox where idempotency_key='uji:retensi:11' and status='menunggu'), 'tanpa nomor aktif: baris tetap draf');
update wa_senders set is_active=true;
update wa_outbox set status='dibatalkan', dibatalkan_pada=now(), alasan_batal='uji' where status='menunggu';
update wa_senders set boleh_kirim_lagi_pada=null;

-- 4. kuota harian per nomor: sisa tetap menunggu untuk hari kirim berikutnya
select pg_temp.as_user(pg_temp.u(1));
select public.wa_pengirim_atur_kuota('a7d00000-0000-4000-8000-000000000001', 5);
select pg_temp.fin();
select pg_temp.as_server();
select public.wa_antrian_siapkan((select jsonb_agg(pg_temp.item(100+n,'a7b00000-0000-4000-8000-000000000001','retensi','0813'||lpad(n::text,8,'0'))) from generate_series(1,6) n));
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(1));
select public.wa_antrian_tekan_banyak((select array_agg(id) from wa_outbox where idempotency_key like 'uji:retensi:10_'),6);
select pg_temp.fin();
select pg_temp.ok((select count(*)=6 from wa_outbox where status='menunggu' and sender_id='a7d00000-0000-4000-8000-000000000001'), 'kuota kecil: semua 6 tetap menunggu (tidak ada yang hilang)');
select pg_temp.ok((select count(*) filter (where (dijadwalkan_pada at time zone 'Asia/Jakarta')::date=(now() at time zone 'Asia/Jakarta')::date)<=5 and count(*) filter (where (dijadwalkan_pada at time zone 'Asia/Jakarta')::date>(now() at time zone 'Asia/Jakarta')::date)>=1 from wa_outbox where status='menunggu' and sender_id='a7d00000-0000-4000-8000-000000000001'), 'maksimal kuota (5) dijadwalkan hari ini, sisanya hari berikutnya');
select pg_temp.ok((select count(*)>=1 from wa_antrian_riwayat_setting where objek='pengirim' and kolom='kuota_harian' and nilai_lama is null and nilai_baru='5' and oleh=pg_temp.u(1)::uuid), 'perubahan kuota nomor diaudit (siapa, lama, baru)');
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.ok((public.wa_antrian_pratinjau(array[pg_temp.id('uji:retensi:9')]))->>'jumlah_ok' is not null, 'pratinjau memberi jawaban');
select pg_temp.fin();
update wa_senders set kuota_harian=null;

-- 5. jam kirim dibaca dari pengaturan
update wa_antrian_setting set jam_mulai=0, jam_selesai=24;
do $$ declare h int := extract(hour from (now() at time zone 'Asia/Jakarta'))::int; begin
  if h <= 21 then update wa_antrian_setting set jam_mulai=h+1, jam_selesai=h+2; else update wa_antrian_setting set jam_mulai=0, jam_selesai=h; end if;
  perform set_config('uji.h', h::text, true); end $$;
update wa_outbox set status='dibatalkan', dibatalkan_pada=now(), alasan_batal='uji' where status='menunggu';
update wa_senders set boleh_kirim_lagi_pada=null;
select pg_temp.as_server();
select public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(200,'a7b00000-0000-4000-8000-000000000001')));
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(2));
select public.wa_antrian_tekan(pg_temp.id('uji:retensi:200'));
select pg_temp.fin();
select pg_temp.ok((select case when current_setting('uji.h')::int <= 21
   then dijadwalkan_pada = ((now() at time zone 'Asia/Jakarta')::date + make_interval(hours => current_setting('uji.h')::int + 1)) at time zone 'Asia/Jakarta'
   else dijadwalkan_pada = (((now() at time zone 'Asia/Jakarta')::date + 1)::timestamp) at time zone 'Asia/Jakarta' end
   from wa_outbox where idempotency_key='uji:retensi:200'), 'di luar jam kirim: dijadwalkan pada jam mulai berikutnya (dari pengaturan)');
-- sudah lewat jam selesai hari ini -> hari berikutnya pada jam mulai
do $$ declare h int := extract(hour from (now() at time zone 'Asia/Jakarta'))::int; begin
  if h >= 1 then update wa_antrian_setting set jam_mulai=0, jam_selesai=h; else update wa_antrian_setting set jam_mulai=0, jam_selesai=24; end if;
  perform set_config('uji.h', h::text, true); end $$;
update wa_senders set boleh_kirim_lagi_pada=null;
select pg_temp.as_server();
select public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(210,'a7b00000-0000-4000-8000-000000000001')));
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(2));
select public.wa_antrian_tekan(pg_temp.id('uji:retensi:210'));
select pg_temp.fin();
select pg_temp.ok(current_setting('uji.h')::int < 1 or pg_temp.sch('uji:retensi:210') = (((now() at time zone 'Asia/Jakarta')::date + 1)::timestamp) at time zone 'Asia/Jakarta', 'lewat jam selesai: dijadwalkan besok pada jam mulai');
update wa_antrian_setting set jam_mulai=0, jam_selesai=24;
-- jeda sejak pengiriman terakhir nomor itu dihormati saat menjadwalkan
update wa_outbox set status='dibatalkan', dibatalkan_pada=now(), alasan_batal='uji' where status='menunggu';
update wa_senders set boleh_kirim_lagi_pada=now()+interval '30 minutes' where session_id='s-b1';
select pg_temp.as_server();
select public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(211,'a7b00000-0000-4000-8000-000000000001')));
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(2));
select public.wa_antrian_tekan(pg_temp.id('uji:retensi:211'));
select pg_temp.fin();
select pg_temp.ok(pg_temp.sch('uji:retensi:211') >= now()+interval '30 minutes', 'jadwal tidak lebih awal dari jeda sejak kirim terakhir nomor itu');
update wa_senders set boleh_kirim_lagi_pada=null;

-- 6. pengirim VPS: ambil satu, jeda, kuota, STOP, nomor putus, hentikan semua
update wa_outbox set status='dibatalkan', dibatalkan_pada=now(), alasan_batal='uji' where status in ('menunggu','draf');
update wa_senders set boleh_kirim_lagi_pada=null, kuota_harian=null;
select pg_temp.as_server();
select public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(300,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(301,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(302,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(304,'a7b00000-0000-4000-8000-000000000001'),
  pg_temp.item(303,'a7b00000-0000-4000-8000-000000000001','tagihan') || '{"tagihan":[{"source":"klinik","ref_id":"a7e00000-0000-4000-8000-000000000001","ref_no":"INV-UJI","sisa":1000}]}'::jsonb));
select pg_temp.fin();

select pg_temp.as_user(pg_temp.u(2));
select public.wa_antrian_tekan_banyak(array[pg_temp.id('uji:retensi:300'),pg_temp.id('uji:retensi:301'),pg_temp.id('uji:retensi:302'),pg_temp.id('uji:retensi:304'),pg_temp.id('uji:tagihan:303')],5);
select pg_temp.fin();
update wa_outbox set dijadwalkan_pada=now()-interval '1 minute' where status='menunggu';
update wa_outbox set dijadwalkan_pada=now()-interval '10 minutes' where idempotency_key='uji:tagihan:303';
update wa_senders set boleh_kirim_lagi_pada=null, terakhir_lapor_at=null;
-- hak panggil: pengguna biasa tidak bisa memakai jalur pengirim
select pg_temp.as_user(pg_temp.u(1));
select pg_temp.tolak($$select public.wa_antrian_ambil('x')$$,'permission denied','Owner (authenticated) tidak bisa mengambil pesan sebagai pengirim');
select pg_temp.tolak($$select public.wa_antrian_selesai(gen_random_uuid(),true,true,null,null)$$,'permission denied','authenticated tidak bisa menandai selesai');
select pg_temp.tolak($$select public.wa_pengirim_lapor('s-b1','ready',null)$$,'permission denied','authenticated tidak bisa melapor status nomor');
select pg_temp.fin();
-- pagar dalam: walau hak panggil diberikan keliru ke pengguna masuk, fungsi pengirim tetap menolak
grant execute on function public.wa_antrian_ambil(text), public.wa_pengirim_lapor(text,text,text), public.wa_antrian_selesai(uuid,boolean,boolean,text,text) to authenticated;
select pg_temp.as_user(pg_temp.u(1));
select pg_temp.tolak($$select public.wa_antrian_ambil('x')$$,'ACCESS_DENIED','pagar dalam: ambil menolak pengguna masuk');
select pg_temp.tolak($$select public.wa_pengirim_lapor('s-b1','ready',null)$$,'ACCESS_DENIED','pagar dalam: lapor menolak pengguna masuk');
select pg_temp.tolak($$select public.wa_antrian_selesai(gen_random_uuid(),true,true,null,null)$$,'ACCESS_DENIED','pagar dalam: selesai menolak pengguna masuk');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(7));
select pg_temp.tolak($$select public.wa_antrian_ambil('x')$$,'ADMIN_ONLINE','pagar dalam: Admin Online ditolak');
select pg_temp.fin();
revoke execute on function public.wa_antrian_ambil(text), public.wa_pengirim_lapor(text,text,text), public.wa_antrian_selesai(uuid,boolean,boolean,text,text) from authenticated;
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'kosong'='true', 'nomor belum pernah dilaporkan pengirim: tidak ada yang diambil');
select public.wa_pengirim_lapor('s-b1','ready',null); select public.wa_pengirim_lapor('s-pusat','ready',null);
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'kosong'='false', 'ambil pertama berhasil (pesan tagihan paling awal)');
select pg_temp.fin();
select pg_temp.ok((select count(*)=1 from wa_outbox where status='mengirim' and idempotency_key='uji:tagihan:303' and log_id is not null and mulai_kirim_pada is not null and percobaan=1), 'diambil SATU pesan (yang jatuh tempo paling awal), status mengirim');
select pg_temp.ok((select l.status='queued' and l.provider='openwa' and l.sender_session_id='s-b1' and l.trigger_key='billing_reminder' from whatsapp_message_log l join wa_outbox o on o.log_id=l.id), 'riwayat WA dibuat (queued) saat diambil');
select pg_temp.ok((select count(*)=1 from wa_billing_reminder_items where ref_no='INV-UJI' and sisa=1000), 'rincian tagihan tercatat saat diambil');
select pg_temp.ok((select boleh_kirim_lagi_pada between now()+interval '3 minutes 59 seconds' and now()+interval '7 minutes 1 second' from wa_senders where session_id='s-b1'), 'jeda berikut 4-7 menit dipasang di nomor itu');
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'kosong'='true', 'diambil lagi segera: kosong (masih ada yang dikirim + jeda)');
select public.wa_antrian_selesai(pg_temp.id('uji:tagihan:303'),true,true,null,'wamid-1');
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'kosong'='true', 'sesudah selesai pun menunggu jeda');
select pg_temp.fin();
select pg_temp.ok((select o.status='dikirim' and o.provider_message_id='wamid-1' and o.selesai_pada is not null and l.status='sent' and l.provider_message_id='wamid-1' from wa_outbox o join whatsapp_message_log l on l.id=o.log_id where o.idempotency_key='uji:tagihan:303'), 'selesai: antrian dikirim + riwayat sent');
select pg_temp.as_server();
select pg_temp.tolak($$select public.wa_antrian_selesai(pg_temp.id('uji:tagihan:303'),true,true,null,'dobel')$$,'WA_STATUS','selesai dua kali ditolak');
select pg_temp.fin();
update wa_senders set boleh_kirim_lagi_pada=now()-interval '1 second' where session_id='s-b1';
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'kosong'='false', 'setelah jeda lewat: pesan berikut diambil');
select public.wa_antrian_selesai((select id from wa_outbox where status='mengirim'),false,false,'koneksi putus',null);
select pg_temp.fin();
select pg_temp.ok((select count(*)=1 from wa_outbox where status='gagal' and hasil_tidak_pasti and error='koneksi putus') and (select count(*)=1 from whatsapp_message_log where status='failed'), 'hasil tidak pasti: gagal + ditandai tidak pasti, tidak dikirim ulang');
-- kuota nyata harian: kuota 3, sudah 2 dimulai hari ini
update wa_senders set kuota_harian=3, boleh_kirim_lagi_pada=null where session_id='s-b1';
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'kosong'='false', 'pesan ke-3 hari ini masih boleh');
select public.wa_antrian_selesai((select id from wa_outbox where status='mengirim'),true,true,null,'wamid-3');
select pg_temp.fin();
update wa_senders set boleh_kirim_lagi_pada=null where session_id='s-b1';
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'kosong'='true', 'kuota 3 habis: pesan ke-4 TIDAK diambil walau sudah jatuh tempo');
select pg_temp.fin();
select pg_temp.ok((select count(*)=2 from wa_outbox where status='menunggu'), 'sisa 2 pesan tetap menunggu (hari berikutnya)');
-- STOP sesudah klik tetapi sebelum terkirim
update wa_senders set kuota_harian=null, boleh_kirim_lagi_pada=null where session_id='s-b1';
insert into wa_stop_nomor(nomor,sumber) select phone,'uji' from wa_outbox where status='menunggu' order by dijadwalkan_pada, id limit 1;
select pg_temp.as_server();
select public.wa_pengirim_lapor('s-b1','ready',null);
select public.wa_antrian_ambil('w1');
select pg_temp.fin();
select pg_temp.ok((select count(*)=1 from wa_outbox where status='dibatalkan' and alasan_batal like 'ditahan gerbang: STOP%'), 'STOP sesudah klik: dibatalkan oleh gerbang saat diambil');
select pg_temp.ok((select count(*)=1 from wa_outbox where status='mengirim'), 'pesan lain yang tidak STOP tetap diambil');
select pg_temp.as_server();
select public.wa_antrian_selesai((select id from wa_outbox where status='mengirim'),true,true,null,'wamid-4');
select pg_temp.fin();
-- nomor putus / denyut basi
update wa_senders set is_active=false where session_id='s-b2';
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.as_server();
select public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(400,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(401,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(402,'a7b00000-0000-4000-8000-000000000001')));
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(2));
select public.wa_antrian_tekan_banyak(array[pg_temp.id('uji:retensi:400'),pg_temp.id('uji:retensi:401'),pg_temp.id('uji:retensi:402')],3);
select pg_temp.fin();
update wa_outbox set dijadwalkan_pada=now()-interval '1 minute' where status='menunggu';
update wa_senders set boleh_kirim_lagi_pada=null where session_id='s-b1';
select pg_temp.as_server();
select public.wa_pengirim_lapor('s-b1','disconnected','HP mati');
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'kosong'='true', 'nomor putus: pengirim berhenti mengambil');
select pg_temp.ok((select count(*)=1 and bool_and(nama='kamo-b1' and menunggu>=1) from public.wa_nomor_putus()), 'pemantauan: nomor putus + jumlah pesan menunggu terdaftar');
select public.wa_pengirim_lapor('s-b1','ready',null);
select pg_temp.fin();
update wa_senders set terakhir_lapor_at=now()-interval '20 minutes' where session_id='s-b1';
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'kosong'='true', 'denyut basi (>10 menit): tidak mengambil');
select pg_temp.ok((select count(*)=1 and bool_and(alasan like '%tidak melapor%') from public.wa_nomor_putus()), 'pemantauan: pengirim server tidak melapor > 15 menit');
select public.wa_pengirim_lapor('s-b1','ready',null);
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(5));
select pg_temp.ok((select count(*)=0 from public.wa_nomor_putus()), 'FINANCE membaca pemantauan (kosong saat sehat)');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(6));
select pg_temp.tolak($$select * from public.wa_nomor_putus()$$,'ACCESS_DENIED','kasir tidak membaca pemantauan');
select pg_temp.fin();
-- tersangkut di mengirim > 15 menit: dipulihkan sebagai gagal tidak pasti (tidak dikirim ulang)
select pg_temp.as_server();
select public.wa_antrian_ambil('w1');
select pg_temp.fin();
update wa_outbox set mulai_kirim_pada=now()-interval '20 minutes' where status='mengirim';
select pg_temp.as_server();
select public.wa_antrian_ambil('w1');
select pg_temp.fin();
select pg_temp.ok((select count(*)=1 from wa_outbox where status='gagal' and hasil_tidak_pasti and error like 'Hasil tidak pasti%' and percobaan=1), 'tersangkut mengirim > 15 menit: gagal tidak pasti, tidak dikirim ulang otomatis');
-- jam kirim dari pengaturan
update wa_outbox set dijadwalkan_pada=now()-interval '1 minute' where status='menunggu';
update wa_senders set boleh_kirim_lagi_pada=null;
do $$ declare h int := extract(hour from (now() at time zone 'Asia/Jakarta'))::int; begin
  if h <= 21 then update wa_antrian_setting set jam_mulai=h+1, jam_selesai=h+2; else update wa_antrian_setting set jam_mulai=0, jam_selesai=h; end if; end $$;
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'alasan'='DI_LUAR_JAM', 'di luar jam kirim: tidak mengambil');
select pg_temp.fin();
update wa_antrian_setting set jam_mulai=0, jam_selesai=24;
-- hentikan semua
select pg_temp.as_server();
select public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(500,'a7b00000-0000-4000-8000-000000000001')));
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(5));
select pg_temp.tolak($$select public.wa_antrian_hentikan('uji')$$,'ACCESS_DENIED','FINANCE tidak bisa menghentikan');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(4));
select public.wa_antrian_hentikan('uji hentikan');
select pg_temp.tolak($$select public.wa_antrian_lanjutkan()$$,'ACCESS_DENIED','Admin Umum tidak bisa melanjutkan');
select pg_temp.fin();
select pg_temp.as_server();
select pg_temp.ok((public.wa_antrian_ambil('w1'))->>'alasan'='DIHENTIKAN', 'hentikan semua: pengirim tidak mengambil apa pun');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.tolak($$select public.wa_antrian_tekan(pg_temp.id('uji:retensi:500'))$$,'WA_DIHENTIKAN','hentikan semua: klik Kirim ditolak');
select pg_temp.tolak($$select public.wa_antrian_tekan_banyak(array[pg_temp.id('uji:retensi:500')],1)$$,'WA_DIHENTIKAN','hentikan semua: kirim yang dicentang ditolak');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(1));
select public.wa_antrian_lanjutkan();
select pg_temp.fin();
select pg_temp.ok((select not hentikan_semua and hentikan_oleh is null from wa_antrian_setting) and (select count(*)>=2 from wa_antrian_riwayat_setting where kolom='hentikan_semua'), 'Owner melanjutkan; henti/lanjut tercatat di riwayat');

-- 7. batal dan kunci isi
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.ok((public.wa_antrian_batal((select id from wa_outbox where status='menunggu' limit 1),'salah sasaran'))->>'ok'='true', 'admin membatalkan pesan yang menunggu');
select pg_temp.tolak($$select public.wa_antrian_batal((select id from wa_outbox where status='dikirim' limit 1),'x')$$,'WA_STATUS','pesan terkirim tidak bisa dibatalkan');
select pg_temp.fin();
select pg_temp.ok((select count(*)>=1 from wa_outbox where status='dibatalkan' and dibatalkan_oleh=pg_temp.u(2)::uuid and alasan_batal='salah sasaran'), 'pembatalan tercatat siapa + alasan');
select pg_temp.as_user(pg_temp.u(3));
select pg_temp.tolak($$select public.wa_antrian_batal((select id from wa_outbox where branch_id='a7b00000-0000-4000-8000-000000000001' limit 1),'x')$$,'ACCESS_DENIED','admin cabang lain tidak bisa membatalkan');
select pg_temp.fin();
select pg_temp.tolak($q$update wa_outbox set message='diubah' where status='draf'$q$,'WA_ANTRIAN_ISI','isi pesan tidak bisa diubah');
select pg_temp.tolak($q$update wa_outbox set phone='6281999999999'$q$,'WA_ANTRIAN_ISI','nomor tidak bisa diubah');
select pg_temp.tolak($q$update wa_outbox set status='menunggu' where status='dikirim'$q$,'WA_ANTRIAN_STATUS','status akhir tidak bisa dihidupkan lagi');
select pg_temp.tolak($q$update wa_outbox set status='dikirim', selesai_pada=now(), mulai_kirim_pada=now() where status='draf'$q$,'WA_ANTRIAN_STATUS','draf tidak bisa loncat ke dikirim');
select pg_temp.tolak($q$update wa_outbox set error='x' where status='dikirim'$q$,'WA_ANTRIAN_STATUS','baris final tidak bisa diubah apa pun');
select pg_temp.tolak($q$delete from wa_outbox$q$,'WA_ANTRIAN_TETAP','antrian tidak bisa dihapus');
select pg_temp.tolak($q$truncate wa_outbox$q$,'WA_ANTRIAN_TETAP','antrian tidak bisa dikosongkan');
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.tolak($q$update wa_outbox set status='menunggu' where status='draf'$q$,'permission denied','klien tidak bisa menulis antrian langsung (UPDATE)');
select pg_temp.tolak($q$insert into wa_outbox(jalur,trigger_key,phone,message,idempotency_key,berlaku_sampai) values('retensi','lapsed','6281234567890','x','langsung:1',current_date)$q$,'permission denied','klien tidak bisa menulis antrian langsung (INSERT)');
select pg_temp.fin();
-- hapus pelanggan tidak merusak antrian
delete from customers where id='a7c00000-0000-4000-8000-000000000001';
select pg_temp.ok((select count(*)>=1 from wa_outbox where status='dikirim'), 'menghapus pelanggan tidak menghapus/menghalangi antrian (kolom jadi kosong)');

-- 8. setting: hanya Owner/Admin, terkunci batas, diaudit
select pg_temp.as_user(pg_temp.u(2));
select public.wa_antrian_atur('{"kuota_harian_bawaan": 40, "jam_mulai": 8}'::jsonb);
select pg_temp.tolak($$select public.wa_antrian_atur('{"kuota_harian_bawaan": 101}'::jsonb)$$,'WA_ATUR','kuota 101 ditolak lewat fungsi');
select pg_temp.tolak($$select public.wa_antrian_atur('{"jeda_min_menit": 3}'::jsonb)$$,'WA_ATUR','jeda minimum 3 ditolak lewat fungsi');
select pg_temp.tolak($$select public.wa_antrian_atur('{"jeda_min_menit": 4, "jeda_maks_menit": 5}'::jsonb)$$,'WA_ATUR','rata-rata jeda < 5 ditolak lewat fungsi');
select pg_temp.tolak($$select public.wa_antrian_atur('{"hentikan_semua": true}'::jsonb)$$,'tidak dikenal','kunci tak dikenal ditolak');
select pg_temp.tolak($$select public.wa_antrian_atur('{"kuota_harian_bawaan": "30"}'::jsonb)$$,'WA_ATUR','bukan angka ditolak');
select pg_temp.tolak($$select public.wa_antrian_atur('{}'::jsonb)$$,'WA_ATUR','tanpa perubahan ditolak');
select pg_temp.tolak($q$update wa_antrian_setting set kuota_harian_bawaan=99$q$,'permission denied','klien tidak bisa menulis setting langsung');
select pg_temp.fin();
select pg_temp.ok((select kuota_harian_bawaan=40 and jam_mulai=8 and diubah_oleh=pg_temp.u(2)::uuid from wa_antrian_setting), 'setting berubah dan tercatat pengubahnya');
select pg_temp.ok((select count(*)=1 from wa_antrian_riwayat_setting where kolom='kuota_harian_bawaan' and nilai_lama='30' and nilai_baru='40' and oleh=pg_temp.u(2)::uuid) and (select count(*)=1 from wa_antrian_riwayat_setting where kolom='jam_mulai' and nilai_lama='0' and nilai_baru='8' and oleh=pg_temp.u(2)::uuid), 'riwayat: siapa, lama, baru untuk tiap kolom');
select pg_temp.as_user(pg_temp.u(4));
select pg_temp.tolak($$select public.wa_antrian_atur('{"kuota_harian_bawaan": 20}'::jsonb)$$,'ACCESS_DENIED','Admin Umum tidak mengubah angka (Owner/Admin saja)');
select pg_temp.tolak($$select public.wa_pengirim_atur_kuota('a7d00000-0000-4000-8000-000000000001', 10)$$,'ACCESS_DENIED','Admin Umum tidak mengubah kuota nomor via fungsi');
select pg_temp.tolak($q$update wa_senders set kuota_harian=10 where session_id='s-b1'$q$,'WA_KUOTA_PERAN','Admin Umum tidak mengubah kuota nomor langsung');
select pg_temp.tolak($q$update wa_senders set boleh_kirim_lagi_pada=now()-interval '1 day' where session_id='s-b1'$q$,'WA_KOLOM_SERVER','klien tidak bisa mengosongkan jeda nomor');
select pg_temp.tolak($q$update wa_senders set terakhir_lapor_at=now()+interval '1 day' where session_id='s-b1'$q$,'WA_KOLOM_SERVER','klien tidak bisa memalsukan denyut pengirim');
select pg_temp.tolak($q$insert into wa_senders(branch_id,session_name,kuota_harian) values(null,'kamo-x',50)$q$,'','Admin Umum tidak menambah nomor dengan kuota');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(2));
select public.wa_pengirim_atur_kuota('a7d00000-0000-4000-8000-000000000001', 12);
select pg_temp.tolak($$select public.wa_pengirim_atur_kuota('a7d00000-0000-4000-8000-000000000001', 101)$$,'WA_ATUR','kuota nomor 101 ditolak');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(5));
select pg_temp.ok((select count(*)>=3 from wa_antrian_riwayat_setting), 'FINANCE membaca riwayat setting');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(6));
select pg_temp.ok((select count(*)=0 from wa_antrian_riwayat_setting) and (select count(*)=0 from wa_antrian_setting), 'kasir tidak membaca setting/riwayat');
select pg_temp.fin();
select pg_temp.tolak($q$update wa_antrian_riwayat_setting set kolom='x'$q$,'WA_ANTRIAN_TETAP','riwayat setting tidak bisa diubah');
select pg_temp.tolak($q$delete from wa_antrian_riwayat_setting$q$,'WA_ANTRIAN_TETAP','riwayat setting tidak bisa dihapus');

-- 9. ringkasan kuota untuk layar
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.ok((select (r->>'kuota')::int=12 and (r->>'terkirim_hari_ini')::int>=3 from jsonb_array_elements(public.wa_antrian_ringkasan()->'pengirim') r where r->>'nama'='kamo-b1'), 'ringkasan: kuota 12, terkirim hari ini dihitung');
select pg_temp.ok((public.wa_antrian_ringkasan()->'setting'->>'jam_mulai')='8', 'ringkasan memuat setting');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(6));
select pg_temp.tolak($$select public.wa_antrian_ringkasan()$$,'ACCESS_DENIED','kasir tidak membaca ringkasan');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(7));
select pg_temp.tolak($$select public.wa_antrian_ringkasan()$$,'ADMIN_ONLINE','Admin Online ditolak di ringkasan');
select pg_temp.fin();
-- 10. pratinjau dialog konfirmasi: kode sama dengan menekan, tidak menyimpan apa pun
update wa_senders set is_active=true, kuota_harian=null where session_id in ('s-b1','s-pusat');
insert into customers(id,name,phone) values('a7c00000-0000-4000-8000-000000000001','Pelanggan Antrian A (baru)','081111111101');
select pg_temp.as_server();
select public.wa_antrian_siapkan(jsonb_build_array(pg_temp.item(600,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(601,'a7b00000-0000-4000-8000-000000000001'),pg_temp.item(602,'a7b00000-0000-4000-8000-000000000001','retensi','081299900777')));
select pg_temp.fin();
insert into wa_stop_nomor(nomor,sumber) values('6281299900777','uji pratinjau');
create temp table snap as select md5(coalesce(string_agg(o::text,'|' order by o.id),'')) h from wa_outbox o;
grant all on snap to authenticated;
select pg_temp.as_user(pg_temp.u(2));
create temp table prev as select public.wa_antrian_pratinjau(array[pg_temp.id('uji:retensi:600'),pg_temp.id('uji:retensi:601'),pg_temp.id('uji:retensi:602')]) j;
select pg_temp.fin();
select pg_temp.ok((select (j->>'jumlah_ok')::int=2 and (j->>'jumlah_ditolak')::int=1 and j->'ditolak'->0->>'kode'='STOP_NOMOR' and (j->'pengirim'->0->>'jumlah')::int=2 and (j->'pengirim'->0->>'kuota')::int=40 and j->'pengirim'->0->>'terakhir' is not null from prev), 'pratinjau: 2 akan dijadwalkan, 1 ditolak STOP, ada nomor/jumlah/waktu selesai/kuota');
select pg_temp.ok((select h=(select md5(coalesce(string_agg(o::text,'|' order by o.id),'')) from wa_outbox o) from snap), 'pratinjau tidak mengubah satu baris pun');
select pg_temp.as_user(pg_temp.u(2));
select pg_temp.tolak($$select public.wa_antrian_pratinjau(array[]::uuid[])$$,'WA_JUMLAH','pratinjau kosong ditolak');
select pg_temp.fin();
select pg_temp.as_user(pg_temp.u(6));
select pg_temp.tolak($$select public.wa_antrian_pratinjau(array[pg_temp.id('uji:retensi:600')])$$,'ACCESS_DENIED','pratinjau: kasir tidak boleh') ;
select pg_temp.fin();
select 'WA ANTRIAN PASS';
rollback;
