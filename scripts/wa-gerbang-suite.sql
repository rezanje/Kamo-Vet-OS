-- Suite SQL PR-1 WA gerbang kirim (dijalankan oleh scripts/test-wa-gerbang-postgres.py setelah migrasi *_wa_gerbang_kirim.sql). Semua fiktif.
begin;
create function pg_temp.ok(v boolean, l text) returns void language plpgsql as $$begin if v is distinct from true then raise exception 'GAGAL: %', l; end if; raise notice 'BP_PASS %', l; end$$;
-- ditolak dengan pesan berisi p_pesan (setiap pagar punya pesannya sendiri)
create function pg_temp.tolak(stmt text, p_pesan text, l text) returns void language plpgsql as $$declare m text:=null;begin
 begin execute stmt; exception when others then m:=sqlerrm; end;
 if m is null then raise exception 'GAGAL (seharusnya ditolak): %', l; end if;
 if position(p_pesan in m)=0 then raise exception 'GAGAL (pesan salah: %): %', m, l; end if; raise notice 'BP_PASS %', l; end$$;
create function pg_temp.as_user(u text) returns void language plpgsql as $$begin
 perform set_config('request.jwt.claim.sub', u, true); perform set_config('request.jwt.claim.role','authenticated',true);
 execute 'set local role authenticated'; end$$;

insert into auth.users(id,email) select ('a7600000-0000-4000-8000-00000000000'||n)::uuid, 'u'||n||'@uji.example' from generate_series(1,8) n;
alter table profiles disable trigger user;
update profiles set role = case id::text
  when 'a7600000-0000-4000-8000-000000000001' then 'OWNER'::user_role   when 'a7600000-0000-4000-8000-000000000002' then 'STAFF'::user_role
  when 'a7600000-0000-4000-8000-000000000003' then 'DOCTOR'::user_role  when 'a7600000-0000-4000-8000-000000000004' then 'STAFF'::user_role
  when 'a7600000-0000-4000-8000-000000000005' then 'FINANCE'::user_role when 'a7600000-0000-4000-8000-000000000006' then 'ADMIN_ONLINE'::user_role
  when 'a7600000-0000-4000-8000-000000000007' then 'STAFF'::user_role   else 'ADMIN'::user_role end,
  is_active = (id::text <> 'a7600000-0000-4000-8000-000000000007') where id::text like 'a7600000%';
alter table profiles enable trigger user;
insert into branches(id,name,code,type) values('a7700000-0000-4000-8000-000000000001','Cabang uji G1','GW1','KLINIK'),('a7700000-0000-4000-8000-000000000002','Cabang uji G2','GW2','KLINIK');
insert into user_branches(user_id,branch_id) values
 ('a7600000-0000-4000-8000-000000000002','a7700000-0000-4000-8000-000000000001'),
 ('a7600000-0000-4000-8000-000000000003','a7700000-0000-4000-8000-000000000001'),
 ('a7600000-0000-4000-8000-000000000004','a7700000-0000-4000-8000-000000000002'),
 ('a7600000-0000-4000-8000-000000000007','a7700000-0000-4000-8000-000000000001'),
 ('a7600000-0000-4000-8000-000000000006','a7700000-0000-4000-8000-000000000001');
insert into customers(id,name,phone) values('a7800000-0000-4000-8000-000000000001','Pelanggan Uji A','081234567801'),('a7800000-0000-4000-8000-000000000002','Pelanggan Uji B','+62 812-3456-7802'),('a7800000-0000-4000-8000-000000000003','Pelanggan Uji C','081234567803');

-- 0. objek ada, bawaan aman
select pg_temp.ok(to_regclass('public.wa_stop_nomor') is not null and to_regprocedure('public.wa_cek_kirim(uuid,text,text)') is not null
  and to_regprocedure('public.wa_catat_stop(text,uuid,text,text)') is not null and to_regprocedure('public.wa_log_tandai(uuid,text,text,text,text,text)') is not null, 'objek baru ada');
select pg_temp.ok((select rip_enabled=false from wa_engine_settings), 'saklar WA duka bawaan MATI');
select pg_temp.ok((select count(*)=0 from wa_stop_nomor) and (select count(*)=0 from whatsapp_message_log), 'tidak ada baris bawaan');
select pg_temp.ok(public.wa_nomor_norm('0812-3456-7801')='6281234567801' and public.wa_nomor_norm('+62 812 3456 7801')='6281234567801' and public.wa_nomor_norm('6281234567801')='6281234567801'
  and public.wa_nomor_norm('021123')is null and public.wa_nomor_norm(null) is null, 'normalisasi nomor = nomorWa');

insert into whatsapp_message_log(trigger_key,idempotency_key,phone,message) values('lapsed','lapsed:UJI-0','6281234567801','pengingat orang lain');
insert into whatsapp_message_log(trigger_key,idempotency_key,phone,message,branch_id,dibuat_oleh) values('lapsed','lapsed:UJI-00','6281234567801','pengingat dibuat kasir (ditanam)','a7700000-0000-4000-8000-000000000001','a7600000-0000-4000-8000-000000000002');
insert into whatsapp_message_log(trigger_key,idempotency_key,phone,message,branch_id,dibuat_oleh) values('receipt','receipt:UJI-ORANGLAIN','6281234567801','struk cabang sama, pembuat lain','a7700000-0000-4000-8000-000000000001','a7600000-0000-4000-8000-000000000003');
-- 1. hak struk kasir: STAFF cabang 1 mencatat struk cabangnya
select pg_temp.as_user('a7600000-0000-4000-8000-000000000002');
insert into whatsapp_message_log(id,customer_id,branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh)
 values('a7900000-0000-4000-8000-000000000001','a7800000-0000-4000-8000-000000000001','a7700000-0000-4000-8000-000000000001','receipt','receipt:UJI-1','6281234567801','struk uji',auth.uid());
select pg_temp.ok(true, 'kasir (STAFF) mencatat struk cabangnya');
select pg_temp.tolak($q$insert into whatsapp_message_log(branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh) values('a7700000-0000-4000-8000-000000000002','receipt','receipt:UJI-2','6281234567801','x',auth.uid())$q$, 'row-level security', 'kasir cabang lain ditolak');
select pg_temp.tolak($q$insert into whatsapp_message_log(branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh) values('a7700000-0000-4000-8000-000000000001','lapsed','lapsed:UJI-3','6281234567801','x',auth.uid())$q$, 'row-level security', 'kasir tidak boleh jenis pengingat');
select pg_temp.tolak($q$insert into whatsapp_message_log(branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh,status) values('a7700000-0000-4000-8000-000000000001','receipt','receipt:UJI-4','6281234567801','x',auth.uid(),'sent')$q$, 'row-level security', 'kasir tidak boleh langsung status sent');
select pg_temp.tolak($q$insert into whatsapp_message_log(branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh) values(null,'receipt','receipt:UJI-5','6281234567801','x',auth.uid())$q$, 'row-level security', 'kasir tanpa cabang ditolak');
select pg_temp.tolak($q$insert into whatsapp_message_log(branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh) values('a7700000-0000-4000-8000-000000000001','receipt','receipt:UJI-6','6281234567801','x','a7600000-0000-4000-8000-000000000003')$q$, 'row-level security', 'kasir tidak bisa mencatat atas nama orang lain');
select pg_temp.tolak($q$insert into whatsapp_message_log(branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh,provider_message_id) values('a7700000-0000-4000-8000-000000000001','receipt','receipt:UJI-7','6281234567801','x',auth.uid(),'pura-pura')$q$, 'row-level security', 'kasir tidak bisa mengisi id pesan palsu');
select pg_temp.ok((select count(*)=1 and bool_and(idempotency_key='receipt:UJI-1') from whatsapp_message_log), 'kasir hanya membaca baris struk buatannya sendiri (bukan riwayat lain)');
insert into whatsapp_message_log(id,branch_id,trigger_key,idempotency_key,phone,message) values(gen_random_uuid(),'a7700000-0000-4000-8000-000000000001','receipt','receipt:UJI-RET','6281234567801','x') returning id;
update whatsapp_message_log set status='sent';
delete from whatsapp_message_log;
reset role;
select pg_temp.ok((select status='queued' from whatsapp_message_log where id='a7900000-0000-4000-8000-000000000001'), 'kasir tidak bisa mengubah/menghapus baris langsung');

-- 2. wa_log_tandai: satu arah, baris sendiri
select pg_temp.as_user('a7600000-0000-4000-8000-000000000004');
select pg_temp.tolak($$select public.wa_log_tandai('a7900000-0000-4000-8000-000000000001','sent',null,'openwa','m1','s1')$$, 'ACCESS_DENIED', 'kasir cabang lain tidak bisa menandai');
reset role;
select pg_temp.as_user('a7600000-0000-4000-8000-000000000003');
select pg_temp.tolak($$select public.wa_log_tandai('a7900000-0000-4000-8000-000000000001','sent',null,'openwa','m1','s1')$$, 'ACCESS_DENIED', 'dokter tidak bisa menandai baris kasir');
reset role;
select pg_temp.as_user('a7600000-0000-4000-8000-000000000002');
select pg_temp.tolak($$select public.wa_log_tandai('a7900000-0000-4000-8000-000000000001','queued',null,null,null,null)$$, 'WA_LOG_STATUS', 'status harus sent/failed');
select pg_temp.tolak($$select public.wa_log_tandai('a7900000-0000-4000-8000-000000000001','sent',null,'wa-lain',null,null)$$, 'WA_LOG_STATUS', 'pengirim tidak dikenal');
select public.wa_log_tandai('a7900000-0000-4000-8000-000000000001','sent',null,'openwa','m-uji-1','s-uji');
select pg_temp.tolak($$select public.wa_log_tandai('a7900000-0000-4000-8000-000000000001','failed','x',null,null,null)$$, 'WA_LOG_SUDAH_FINAL', 'sudah final tidak bisa diubah lagi');
reset role;
select pg_temp.ok((select status='sent' and sent_at is not null and provider_message_id='m-uji-1' and sender_session_id='s-uji' and provider='openwa' and error is null from whatsapp_message_log where id='a7900000-0000-4000-8000-000000000001'), 'baris struk ditandai terkirim lengkap');

-- 3. dokter mencatat WA duka; tanda gagal
select pg_temp.as_user('a7600000-0000-4000-8000-000000000003');
insert into whatsapp_message_log(id,customer_id,branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh)
 values('a7900000-0000-4000-8000-000000000002','a7800000-0000-4000-8000-000000000002','a7700000-0000-4000-8000-000000000001','rip_condolence','rip:UJI-1','6281234567802','duka uji',auth.uid());
select public.wa_log_tandai('a7900000-0000-4000-8000-000000000002','failed','Server mati',null,null,null);
reset role;
select pg_temp.ok((select status='failed' and error='Server mati' and sent_at is null from whatsapp_message_log where id='a7900000-0000-4000-8000-000000000002'), 'dokter: WA duka tercatat lalu gagal tercatat');
select pg_temp.as_user('a7600000-0000-4000-8000-000000000002');
select pg_temp.tolak($q$insert into whatsapp_message_log(branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh) values('a7700000-0000-4000-8000-000000000001','rip_condolence','rip:UJI-1','6281234567802','dobel',auth.uid())$q$, 'duplicate key', 'kunci anti-ganda rip:<id> mencegah dobel');
reset role;
-- peran lain: ADMIN_ONLINE, nonaktif, FINANCE (lama: tetap boleh), OWNER
select pg_temp.as_user('a7600000-0000-4000-8000-000000000006');
select pg_temp.tolak($q$insert into whatsapp_message_log(branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh) values('a7700000-0000-4000-8000-000000000001','receipt','receipt:UJI-8','6281234567801','x',auth.uid())$q$, 'ADMIN_ONLINE_WRITE_DENIED', 'Admin Online ditolak (pagar tulis)');
reset role;
-- lapisan kebijakan sendiri (pagar tulis Admin Online dimatikan sementara, dibatalkan oleh rollback)
alter table whatsapp_message_log disable trigger zz_admin_online_write_fence;
select pg_temp.as_user('a7600000-0000-4000-8000-000000000006');
select pg_temp.tolak($q$insert into whatsapp_message_log(branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh) values('a7700000-0000-4000-8000-000000000001','receipt','receipt:UJI-8b','6281234567801','x',auth.uid())$q$, 'row-level security', 'Admin Online ditolak (kebijakan)');
reset role;
alter table whatsapp_message_log enable trigger zz_admin_online_write_fence;
-- pindah cabang setelah mencatat: tidak bisa menandai lagi; FINANCE tidak bisa memakai tandai untuk jenis lain
select pg_temp.as_user('a7600000-0000-4000-8000-000000000002');
insert into whatsapp_message_log(id,customer_id,branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh)
 values('a7900000-0000-4000-8000-000000000003',null,'a7700000-0000-4000-8000-000000000001','receipt','receipt:UJI-PINDAH','6281234567801','struk pindah',auth.uid());
reset role;
delete from user_branches where user_id='a7600000-0000-4000-8000-000000000002';
insert into user_branches(user_id,branch_id) values('a7600000-0000-4000-8000-000000000002','a7700000-0000-4000-8000-000000000002');
select pg_temp.as_user('a7600000-0000-4000-8000-000000000002');
select pg_temp.tolak($$select public.wa_log_tandai('a7900000-0000-4000-8000-000000000003','sent',null,'openwa','m','s')$$, 'ACCESS_DENIED', 'kasir yang sudah pindah cabang tidak bisa menandai baris cabang lama');
reset role;
delete from user_branches where user_id='a7600000-0000-4000-8000-000000000002';
insert into user_branches(user_id,branch_id) values('a7600000-0000-4000-8000-000000000002','a7700000-0000-4000-8000-000000000001');
select pg_temp.as_user('a7600000-0000-4000-8000-000000000007');
select pg_temp.tolak($q$insert into whatsapp_message_log(branch_id,trigger_key,idempotency_key,phone,message,dibuat_oleh) values('a7700000-0000-4000-8000-000000000001','receipt','receipt:UJI-9','6281234567801','x',auth.uid())$q$, 'row-level security', 'kasir nonaktif ditolak');
reset role;
select pg_temp.as_user('a7600000-0000-4000-8000-000000000005');
insert into whatsapp_message_log(trigger_key,idempotency_key,phone,message) values('billing_reminder','billing:UJI-1','6281234567803','tagih uji');
select pg_temp.ok((select count(*)=8 from whatsapp_message_log), 'FINANCE tetap bisa menulis & membaca seperti dulu');
select pg_temp.tolak($$select public.wa_log_tandai((select id from whatsapp_message_log where idempotency_key='billing:UJI-1'),'sent',null,'openwa','m','s')$$, 'WA_LOG_TIDAK_ADA', 'tandai hanya untuk struk/duka');
reset role;

-- 4. STOP + gerbang
select pg_temp.as_user('a7600000-0000-4000-8000-000000000003');
select pg_temp.ok(public.wa_cek_kirim(null,'081234567803','struk')->>'boleh'='true', 'sebelum STOP: boleh');
select pg_temp.tolak($$select public.wa_catat_stop('081234567803',null,'balasan','x')$$, 'ACCESS_DENIED', 'dokter tidak bisa mencatat STOP');
select pg_temp.tolak($$select public.wa_cek_kirim(null,'081234567803','promosi')$$, 'WA_JALUR', 'jalur tidak dikenal ditolak');
select pg_temp.ok(public.wa_cek_kirim(null,'12345','struk')->>'kode'='NOMOR_TIDAK_VALID', 'nomor tidak valid ditolak gerbang');
select pg_temp.tolak($q$insert into wa_stop_nomor(nomor,sumber) values('6281234567899','langsung')$q$, 'permission denied', 'tidak bisa menulis daftar STOP langsung');
reset role;
select pg_temp.as_user('a7600000-0000-4000-8000-000000000002');
select public.wa_catat_stop('0812-3456-7803','a7800000-0000-4000-8000-000000000003','balasan STOP','pelanggan membalas STOP');
select public.wa_catat_stop('081234567803',null,'balasan STOP ulang','dobel'); -- idempoten
reset role;
select pg_temp.ok((select count(*)=1 from wa_stop_nomor where nomor='6281234567803'), 'STOP dicatat sekali per nomor (idempoten)');
select pg_temp.ok((select status='stop' from followup_izin where customer_id='a7800000-0000-4000-8000-000000000003'), 'STOP juga masuk izin Pipeline');
select pg_temp.as_user('a7600000-0000-4000-8000-000000000002');
select pg_temp.ok((select count(*)=0 from wa_stop_nomor), 'kasir tidak membaca daftar STOP (nomor pelanggan)');
reset role;
select pg_temp.as_user('a7600000-0000-4000-8000-000000000005');
select pg_temp.ok((select count(*)=1 from wa_stop_nomor), 'FINANCE membaca daftar STOP');
reset role;
select pg_temp.as_user('a7600000-0000-4000-8000-000000000006');
select pg_temp.tolak($$select public.wa_cek_kirim(null,'081234567803','struk')$$, 'ADMIN_ONLINE', 'Admin Online ditolak di gerbang');
reset role;
select pg_temp.as_user('a7600000-0000-4000-8000-000000000003');
select pg_temp.ok(public.wa_cek_kirim(null,'+62 812-3456-7803','struk')->>'kode'='STOP_NOMOR', 'STOP menahan struk (format nomor berbeda)');
select pg_temp.ok(public.wa_cek_kirim(null,'081234567803','retensi')->>'boleh'='false' and public.wa_cek_kirim(null,'081234567803','tagihan')->>'boleh'='false' and public.wa_cek_kirim(null,'081234567803','duka')->>'boleh'='false', 'STOP menahan semua jalur');
select pg_temp.ok(public.wa_cek_kirim('a7800000-0000-4000-8000-000000000003','081299999999','retensi')->>'kode'='STOP_PELANGGAN', 'STOP pelanggan (Pipeline) menahan walau nomor beda');
reset role;
select pg_temp.tolak($q$update wa_stop_nomor set sumber='ubah'$q$, 'WA_STOP_PERMANEN', 'STOP tidak bisa diubah');
select pg_temp.tolak($q$delete from wa_stop_nomor$q$, 'WA_STOP_PERMANEN', 'STOP tidak bisa dihapus');
select pg_temp.tolak($q$truncate wa_stop_nomor$q$, 'WA_STOP_PERMANEN', 'STOP tidak bisa dikosongkan');
-- STOP lewat izin Pipeline saja (pelanggan A) -> nomornya ikut tertahan walau tidak ada di wa_stop_nomor
select clinic_private.fu_set_izin('a7800000-0000-4000-8000-000000000001','stop','uji','x');
select pg_temp.ok(public.wa_cek_kirim(null,'081234567801','struk')->>'kode'='STOP_PELANGGAN', 'STOP Pipeline menahan nomor pelanggan itu di jalur lain');
-- izin_wajib hanya untuk pengingat
select pg_temp.ok(public.wa_cek_kirim('a7800000-0000-4000-8000-000000000002','081234567802','retensi')->>'boleh'='true', 'izin_wajib mati: pengingat boleh');
update followup_setting set izin_wajib=true;
select pg_temp.ok(public.wa_cek_kirim('a7800000-0000-4000-8000-000000000002','081234567802','retensi')->>'kode'='BELUM_IZIN', 'izin_wajib nyala: pengingat tanpa izin ditahan');
select pg_temp.ok(public.wa_cek_kirim('a7800000-0000-4000-8000-000000000002','081234567802','struk')->>'boleh'='true', 'izin_wajib tidak menahan struk');
select clinic_private.fu_set_izin('a7800000-0000-4000-8000-000000000002','izin','uji','x');
select pg_temp.ok(public.wa_cek_kirim('a7800000-0000-4000-8000-000000000002','081234567802','retensi')->>'boleh'='true', 'dengan izin: pengingat boleh');
-- hak eksekusi
select pg_temp.ok(not has_function_privilege('anon','public.wa_cek_kirim(uuid,text,text)','execute') and not has_function_privilege('anon','public.wa_catat_stop(text,uuid,text,text)','execute')
  and not has_function_privilege('anon','public.wa_log_tandai(uuid,text,text,text,text,text)','execute') and not has_function_privilege('authenticated','public.wa_pemanggil_sah()','execute')
  and has_function_privilege('service_role','public.wa_cek_kirim(uuid,text,text)','execute'), 'hak eksekusi: anon tidak, service_role ya');
-- jalur server (service_role tanpa jwt) boleh memeriksa
select set_config('request.jwt.claim.sub','',true); select set_config('request.jwt.claims','',true);
set local role service_role;
select pg_temp.ok(public.wa_cek_kirim(null,'081234567803','retensi')->>'kode'='STOP_NOMOR', 'jalur server (service_role) memeriksa gerbang');
reset role;
set local role authenticated; select set_config('request.jwt.claim.sub','',true);
select pg_temp.tolak($$select public.wa_cek_kirim(null,'081234567803','struk')$$, 'ACCESS_DENIED', 'authenticated tanpa jwt ditolak');
reset role;
select 'WA GERBANG PASS';
rollback;
