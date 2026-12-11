-- Naskah Pipeline Follow-up: baris 'Balas STOP bila tidak ingin menerima pesan.' TIDAK LAGI wajib dan dibuang dari 16 naskah bawaan.
-- Andri (Owner), 11 Des 2026: "isi bals STOP .... hapus aja gpp, ga perlu ada isi itu, karena targetnya buat ada call to action dan sudah jadi database kamo".
-- Isi migrasi:
--   1. followup_template_simpan: aturan "naskah wajib memuat STOP" dibuang. Semua pemeriksaan lain TETAP (peran Owner/Admin Umum, pagar Admin Online, kode dikenal,
--      30 sampai 1200 huruf, variabel hanya daftar putih, versi+1, baris riwayat, audit ubah_naskah). Tanda tangan, hak akses, SECURITY DEFINER, search_path sama.
--   2. 16 naskah bawaan: teks yang MASIH PERSIS sama dengan naskah bawaan diganti tanpa kalimat STOP (versi+1, satu baris riwayat dan satu baris audit per naskah,
--      pelaku NULL = sistem). Naskah yang sudah disunting siapa pun TIDAK disentuh. Menjalankan ulang tidak mengubah apa pun (0 baris).
-- TIDAK diubah: penanganan STOP pelanggan (followup_izin + STOP permanen, hasil 'stop' di Catat hasil, penolakan FU_STOP, penutupan kasus saat pelanggan membalas STOP).
-- Placeholder dan kata lain pada naskah tidak diubah. Batal: lihat docs/evidence/2026-12-11-followup-tanpa-stop/ROLLBACK.sql.

do $pre$
declare v_src text; v_md5 text;
begin
  if to_regclass('public.followup_template') is null or to_regclass('public.followup_template_riwayat') is null or to_regclass('public.followup_audit') is null then
    raise exception 'FU_PRECONDITION: tabel Pipeline Follow-up belum ada (pasang migrasi followup_pipeline dulu)'; end if;
  select p.prosrc into v_src from pg_proc p where p.oid = to_regprocedure('public.followup_template_simpan(text,text,boolean)');
  if v_src is null then raise exception 'FU_PRECONDITION: public.followup_template_simpan belum ada'; end if;
  v_md5 := md5(v_src);
  -- hanya dua keadaan yang dikenal: isi asli (dengan aturan STOP) atau isi baru (pemasangan ulang). Selain itu = ada yang mengubah fungsi: berhenti.
  if v_md5 not in ('5660163d6b9be3c4d3a8de52501e5a09', '4f4e43aaea018e99c1daa652f70ca295') then
    raise exception 'FU_PRECONDITION: isi followup_template_simpan berubah dari yang diharapkan (md5 %)', v_md5; end if;
end $pre$;

create or replace function public.followup_template_simpan(p_kode text, p_teks text, p_aktif boolean default true) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare t public.followup_template; v_tok text; v_ok text[] := array['{nama}', '{nama_pelanggan}', '{nama_hewan}', '{cabang}', '{alamat}', '{telepon}', '{jumlah_stempel}', '{sisa}', '{n_hari}', '{tanggal}', '{bulan_tahun}', '{petugas}', '{promo}'];
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);
  select * into t from public.followup_template where kode = p_kode for update;
  if not found then raise exception 'FU_PARAM: naskah % tidak dikenal', p_kode using errcode = 'P0001'; end if;
  if p_teks is null or length(btrim(p_teks)) < 30 or length(p_teks) > 1200 then raise exception 'FU_NASKAH: naskah 30 sampai 1200 huruf' using errcode = 'P0001'; end if;
  for v_tok in select m[1] from regexp_matches(p_teks, '(\{[^{}]*\})', 'g') as m loop
    if not (v_tok = any (v_ok)) then raise exception 'FU_NASKAH: variabel % tidak dikenal. Boleh: %', v_tok, array_to_string(v_ok, ' ') using errcode = 'P0001'; end if;
  end loop;
  update public.followup_template set teks = btrim(p_teks), aktif = coalesce(p_aktif, aktif), versi = versi + 1, diubah_oleh = auth.uid(), diubah_pada = now() where kode = p_kode;
  insert into public.followup_template_riwayat(kode, versi, teks, aktif, oleh) select kode, versi, teks, aktif, auth.uid() from public.followup_template where kode = p_kode;
  perform clinic_private.fu_audit('ubah_naskah', null, null, null, jsonb_build_object('kode', p_kode, 'versi', t.versi + 1));
  return jsonb_build_object('ok', true, 'kode', p_kode, 'versi', t.versi + 1);
end $fn$;

-- Naskah bawaan -> tanpa kalimat STOP. Hanya baris yang teksnya MASIH PERSIS naskah bawaan (naskah yang sudah disunting tidak disentuh).
do $data$
declare v_n integer; v_suf constant text := ' Balas STOP bila tidak ingin menerima pesan.';
begin
  drop table if exists pg_temp.fu_seed_lama;
  create temp table fu_seed_lama(kode text primary key, teks_lama text not null);
  insert into fu_seed_lama(kode, teks_lama) values
 ('C1', 'Halo Kak {nama}, kami dari {cabang} 😊 Sudah beberapa minggu belum mampir ya, semoga {nama_hewan} sehat dan makannya lahap. Kalau butuh stok, kami bisa siapkan dulu supaya tinggal diambil di {alamat}. Balas STOP bila tidak ingin menerima pesan.'),
 ('C3', 'Halo Kak {nama}, kami dari {cabang}. Kami lihat Kakak sering membeli dalam jumlah besar, dan kami punya program Feeder Club untuk pembeli seperti ini. Boleh kami jelaskan singkat syarat dan keuntungannya? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.'),
 ('C4', 'Halo Kak {nama}, terima kasih sudah belanja di {cabang} 🙏 Bagaimana pembelian terakhirnya, cocok untuk {nama_hewan}? Kalau ada yang mau ditanyakan atau dicarikan, kabari kami ya. Balas STOP bila tidak ingin menerima pesan.'),
 ('G1', 'Halo Kak {nama}, kami dari {cabang} 🐾 Stempel grooming {nama_hewan} sudah penuh, jadi ada 1x grooming GRATIS menunggu. Mau kami bantu pilih jadwalnya? Cukup balas pesan ini, atau langsung datang ke {alamat} (telepon {telepon}). Balas STOP bila tidak ingin menerima pesan.'),
 ('G2G3', 'Halo Kak {nama}, kami dari {cabang} 🐾 Stempel grooming {nama_hewan} tinggal {sisa} lagi untuk dapat grooming gratis. Mau kami jadwalkan grooming berikutnya? Balas saja hari dan jam yang cocok. Kami di {alamat}, telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.'),
 ('G4', 'Halo Kak {nama}, kami dari {cabang} 🐾 Kartu stempel grooming {nama_hewan} sudah jalan, tinggal {sisa} lagi menuju grooming gratis. Mau kami bantu atur jadwal grooming berikutnya? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.'),
 ('G5', 'Halo Kak {nama}, kami dari {cabang} 🛁 Terakhir {nama_hewan} grooming sekitar {n_hari} hari lalu, sudah waktunya dimandikan dan dirapikan lagi. Mau kami carikan jadwalnya? Kami di {alamat}, telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.'),
 ('G6', 'Halo Kak {nama}, terima kasih sudah sering belanja di {cabang} 🙏 Kami juga melayani grooming untuk {nama_hewan}, dan ada kartu stempel yang bisa ditukar grooming gratis. Mau kami bantu atur jadwal pertamanya? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.'),
 ('G8', 'Halo Kak {nama}, kami dari {cabang} 🐾 Kalau {nama_hewan} sudah sehat dan nyaman, grooming bisa sekalian saat kontrol atau vaksin berikutnya. Mau diatur jadwalnya? Kami di {alamat}, telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.'),
 ('L_BARU', 'Halo Kak {nama}, terima kasih sudah mampir ke {cabang} 🙏 Bagaimana kabar {nama_hewan}? Kalau ada yang perlu ditanyakan atau dibantu, kabari kami ya. Balas STOP bila tidak ingin menerima pesan.'),
 ('L_GROOMING', 'Halo Kak {nama}, kami dari {cabang} 🛁 {nama_hewan} sudah waktunya grooming lagi. Mau kami jadwalkan? Balas saja hari dan jam yang cocok. Kami di {alamat}. Balas STOP bila tidak ingin menerima pesan.'),
 ('L_KLINIK', 'Halo Kak {nama}, kami dari {cabang} 🩺 Dokter menjadwalkan tindak lanjut untuk {nama_hewan} sekitar {tanggal}. Mau kami bantu booking jam datangnya? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.'),
 ('L_LAMA', 'Halo Kak {nama}, kami dari {cabang} 🐾 Sudah lama kami tidak bertemu {nama_hewan}, apa kabarnya? Kalau perlu cek kesehatan, vaksin, atau grooming, kami siap bantu. Mau kami bantu atur jadwal? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.'),
 ('V1', 'Halo Kak {nama}, kami dari {cabang} 💉 Dokter menjadwalkan vaksin untuk {nama_hewan} sekitar {tanggal}. Mau kami bantu booking jam datangnya? Kami di {alamat}, telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.'),
 ('V2', 'Halo Kak {nama}, kami dari {cabang} 💉 Menurut catatan kami, {nama_hewan} terakhir vaksin sekitar {bulan_tahun}, jadi mungkin sudah waktunya booster. Mau kami jadwalkan? (Kalau sudah vaksin di tempat lain, abaikan saja ya.) Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.'),
 ('V3', 'Halo Kak {nama}, kami dari {cabang} 💉 {nama_hewan} sudah vaksin pertama sekitar {bulan_tahun}. Vaksin lanjutan perlu dijadwalkan sesuai arahan dokter. Mau kami bantu booking? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.');
  if (select count(*) from fu_seed_lama) <> 16 then raise exception 'FU_CHECK: daftar naskah bawaan harus 16'; end if;
  if exists (select 1 from fu_seed_lama s where right(s.teks_lama, length(v_suf)) <> v_suf or position('STOP' in left(s.teks_lama, length(s.teks_lama) - length(v_suf))) > 0) then
    raise exception 'FU_CHECK: naskah bawaan tidak berakhir dengan kalimat STOP yang dikenal'; end if;
  with upd as (
    update public.followup_template t
       set teks = left(s.teks_lama, length(s.teks_lama) - length(v_suf)), versi = t.versi + 1, diubah_oleh = null, diubah_pada = now()
      from fu_seed_lama s where t.kode = s.kode and t.teks = s.teks_lama
    returning t.kode, t.versi, t.teks, t.aktif),
  rw as (
    insert into public.followup_template_riwayat(kode, versi, teks, aktif, oleh) select u.kode, u.versi, u.teks, u.aktif, null from upd u returning 1)
  insert into public.followup_audit(user_id, peran, aksi, rincian)
    select null, null, 'ubah_naskah', jsonb_build_object('kode', u.kode, 'versi', u.versi, 'sumber', 'migrasi 20261225800000: kalimat STOP dibuang dari naskah bawaan') from upd u;
  get diagnostics v_n = row_count;
  if exists (select 1 from public.followup_template t join fu_seed_lama s on s.kode = t.kode and s.teks_lama = t.teks) then
    raise exception 'FU_CHECK: ada naskah bawaan yang masih memuat kalimat STOP'; end if;
  drop table pg_temp.fu_seed_lama;
  raise notice 'FU_TANPA_STOP: % naskah bawaan diperbarui', v_n;
end $data$;

do $check$
declare v_src text; f constant regprocedure := 'public.followup_template_simpan(text,text,boolean)'::regprocedure;
begin
  select p.prosrc into v_src from pg_proc p where p.oid = f;
  if v_src ~* 'STOP' then raise exception 'FU_CHECK: aturan STOP masih ada di followup_template_simpan'; end if;
  -- semua pemeriksaan lain tetap
  if position('admin_online_private.deny_admin_online()' in v_src) = 0 or position('clinic_private.fu_gerbang(array[''owner'', ''admin_umum''])' in v_src) = 0
     or position('FU_PARAM: naskah % tidak dikenal' in v_src) = 0 or position('naskah 30 sampai 1200 huruf' in v_src) = 0 or position('variabel % tidak dikenal' in v_src) = 0
     or position('insert into public.followup_template_riwayat' in v_src) = 0 or position('fu_audit(''ubah_naskah''' in v_src) = 0 or position('versi = versi + 1' in v_src) = 0 then
    raise exception 'FU_CHECK: pemeriksaan lain followup_template_simpan hilang'; end if;
  if not exists (select 1 from pg_proc p where p.oid = f and p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=""%' and p.provolatile = 'v') then
    raise exception 'FU_CHECK: followup_template_simpan harus SECURITY DEFINER, VOLATILE, search_path kosong'; end if;
  if has_function_privilege('anon', f, 'execute') or has_function_privilege('service_role', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
    raise exception 'FU_CHECK: hak followup_template_simpan berubah'; end if;
  if (select count(*) from public.followup_template) <> 16 then raise exception 'FU_CHECK: jumlah naskah harus tetap 16'; end if;
end $check$;
