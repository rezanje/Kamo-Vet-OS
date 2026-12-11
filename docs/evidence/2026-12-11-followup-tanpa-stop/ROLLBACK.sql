-- ROLLBACK untuk 20261225800000_followup_template_tanpa_stop.sql (Naskah Pipeline Follow-up tanpa kewajiban STOP).
-- Mengembalikan: (1) followup_template_simpan versi lama (STOP wajib), (2) naskah bawaan lama (dengan kalimat STOP) HANYA untuk naskah yang teksnya masih persis hasil migrasi
-- (naskah yang disunting sesudahnya tidak disentuh). Riwayat bersifat tetap: pemulihan menambah versi baru + satu baris riwayat + satu baris audit per naskah.
-- Catatan: sesudah rollback, naskah yang disunting tanpa STOP selama masa berlaku migrasi tetap tersimpan, tetapi penyimpanan berikutnya wajib memuat STOP lagi.
do $rb$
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
  with upd as (
    update public.followup_template t
       set teks = s.teks_lama, versi = t.versi + 1, diubah_oleh = null, diubah_pada = now()
      from fu_seed_lama s where t.kode = s.kode and t.teks = left(s.teks_lama, length(s.teks_lama) - length(v_suf))
    returning t.kode, t.versi, t.teks, t.aktif),
  rw as (
    insert into public.followup_template_riwayat(kode, versi, teks, aktif, oleh) select u.kode, u.versi, u.teks, u.aktif, null from upd u returning 1)
  insert into public.followup_audit(user_id, peran, aksi, rincian)
    select null, null, 'ubah_naskah', jsonb_build_object('kode', u.kode, 'versi', u.versi, 'sumber', 'rollback 20261225800000: kalimat STOP dikembalikan ke naskah bawaan') from upd u;
  get diagnostics v_n = row_count;
  drop table pg_temp.fu_seed_lama;
  raise notice 'FU_TANPA_STOP_ROLLBACK: % naskah dikembalikan', v_n;
end $rb$;

create or replace function public.followup_template_simpan(p_kode text, p_teks text, p_aktif boolean default true) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare t public.followup_template; v_tok text; v_ok text[] := array['{nama}', '{nama_pelanggan}', '{nama_hewan}', '{cabang}', '{alamat}', '{telepon}', '{jumlah_stempel}', '{sisa}', '{n_hari}', '{tanggal}', '{bulan_tahun}', '{petugas}', '{promo}'];
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);
  select * into t from public.followup_template where kode = p_kode for update;
  if not found then raise exception 'FU_PARAM: naskah % tidak dikenal', p_kode using errcode = 'P0001'; end if;
  if p_teks is null or length(btrim(p_teks)) < 30 or length(p_teks) > 1200 then raise exception 'FU_NASKAH: naskah 30 sampai 1200 huruf' using errcode = 'P0001'; end if;
  if p_teks !~* 'STOP' then raise exception 'FU_NASKAH: naskah promosi wajib memuat baris STOP (contoh: Balas STOP bila tidak ingin menerima pesan.)' using errcode = 'P0001'; end if;
  for v_tok in select m[1] from regexp_matches(p_teks, '(\{[^{}]*\})', 'g') as m loop
    if not (v_tok = any (v_ok)) then raise exception 'FU_NASKAH: variabel % tidak dikenal. Boleh: %', v_tok, array_to_string(v_ok, ' ') using errcode = 'P0001'; end if;
  end loop;
  update public.followup_template set teks = btrim(p_teks), aktif = coalesce(p_aktif, aktif), versi = versi + 1, diubah_oleh = auth.uid(), diubah_pada = now() where kode = p_kode;
  insert into public.followup_template_riwayat(kode, versi, teks, aktif, oleh) select kode, versi, teks, aktif, auth.uid() from public.followup_template where kode = p_kode;
  perform clinic_private.fu_audit('ubah_naskah', null, null, null, jsonb_build_object('kode', p_kode, 'versi', t.versi + 1));
  return jsonb_build_object('ok', true, 'kode', p_kode, 'versi', t.versi + 1);
end $fn$;
