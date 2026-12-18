-- Template Pesan Pipeline v3 (brief Marketing + keputusan Andri 18 Des 2026): DRAF NONAKTIF + alat bantu. TIDAK dipasang di Production sebelum izin Reza.
-- Isi (semuanya TAMBAHAN; tidak ada fungsi/tabel/aturan yang sudah ada diganti atau diubah):
--   1. 16 baris draf di followup_template (kode D3_*, aktif = false, versi 1) + 16 baris riwayat v1 + 16 baris audit. Kartu memakai followup_segmen.template_kode, yang TIDAK diubah,
--      jadi tidak ada pesan pelanggan yang berubah. Draf tidak bisa disimpan lewat layar Template pesan (daftar variabel followup_template_simpan belum memuat {sapaan} dst.) = pagar terhadap salah nyala.
--   2. clinic_private.fu_sapaan(text): nama pemilik -> sapaan (Pak Heri / Bu Sari / Kak Budi / Kak). Kembaran SQL dari src/lib/followup-sapaan.ts; keduanya diuji pada contoh yang sama.
--   3. clinic_private.fu_unit(text, text) dan clinic_private.fu_render_v3(text, jsonb): pengisi variabel v3 yang tersedia sekarang (sapaan, unit, cabang, hewan, alamat, telepon, tanggal, bulan_tahun, jenis_vaksin, sisa, n_hari_teks).
--      Belum dipanggil siapa pun: penyambungan ke fu_naskah + daftar variabel followup_template_simpan/pratinjau + pemetaan followup_segmen.template_kode adalah migrasi AKTIVASI terpisah, per segmen, setelah go Andri.
--   4. public.followup_evaluasi_segmen(uuid): hitungan per segmen (terkirim, dibalas, booking, datang, STOP) dari followup_kontak + followup_kasus yang sudah ada. Hanya baca; hak Owner/Admin Umum/Admin pusat.
-- Variabel yang ditunda (keputusan Andri 18 Des): nama_cs, masa_berlaku, aturan_stempel, produk_terakhir, opsi_antar, promo: tidak ada di naskah draf.
-- Tanpa baris STOP (keputusan 11 Des). Prioritas segmen, jeda 7 hari, jam kirim, C3 mati, G8 ditahan: tidak disentuh.
-- Batal: docs/evidence/2026-12-18-template-pesan-v3/ROLLBACK.sql.

do $pre$
begin
  if to_regclass('public.followup_template') is null or to_regclass('public.followup_template_riwayat') is null or to_regclass('public.followup_audit') is null or to_regclass('public.followup_kasus') is null
     or to_regclass('public.followup_kontak') is null or to_regclass('public.followup_segmen') is null
     or to_regprocedure('clinic_private.fu_audit(text,uuid,uuid,uuid,jsonb)') is null or to_regprocedure('clinic_private.fu_gerbang(text[])') is null or to_regprocedure('clinic_private.fu_wajib_aktif()') is null
     or to_regprocedure('public.followup_template_simpan(text,text,boolean)') is null or to_regprocedure('admin_online_private.deny_admin_online()') is null then
    raise exception 'FU_PRECONDITION: Pipeline Follow-up belum terpasang lengkap (urutan migrasi)';
  end if;
  if exists (select 1 from public.followup_template where kode like 'D3\_%')
     or to_regprocedure('clinic_private.fu_sapaan(text)') is not null or to_regprocedure('clinic_private.fu_render_v3(text,jsonb)') is not null or to_regprocedure('clinic_private.fu_unit(text,text)') is not null
     or to_regprocedure('clinic_private.fu_bersih(text)') is not null or to_regprocedure('public.followup_evaluasi_segmen(uuid)') is not null then
    raise exception 'FU_PRECONDITION: Template Pesan v3 (draf) sudah terpasang';
  end if;
  if exists (select 1 from public.followup_template t where t.aktif is distinct from true and t.kode in (select s.template_kode from public.followup_segmen s)) then
    null; -- naskah nonaktif milik segmen tetap diperbolehkan (Owner yang menentukan); migrasi ini tidak menyentuhnya
  end if;
end $pre$;

set local lock_timeout = '8s';

-- ───────────────────────── 1. Pembantu murni ─────────────────────────
create function clinic_private.fu_bersih(p_x text) returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(coalesce(p_x, ''), '\s+', ' ', 'g')), '') $$;

-- Nama pemilik -> sapaan. Aturan sama dengan src/lib/followup-sapaan.ts (sapaan()); daftar kata disalin dan dijaga oleh tes sinkron di vitest.
create function clinic_private.fu_sapaan(p_nama text) returns text language plpgsql immutable set search_path = '' as $fn$
declare
  v_cab text[] := array['BANTAR KEMANG', 'SURYA KENCANA', 'BANTARKEMANG', 'SURYAKENCANA', 'CIAWI', 'BTKM', 'CIMANGGU', 'CMGG', 'GRANADA', 'GRND', 'PANDURAYA', 'PDRY', 'CIOMAS', 'SURKEN', 'SRKN', 'MUARA', 'MUAR', 'TKI', 'GERLONG', 'CMS'];
  v_gelar text[] := array['DRH', 'DR', 'DRG', 'PROF'];
  v_tak text[] := array['UMUM', 'CUSTOMER', 'CUST', 'CASH', 'ONLINE', 'SHOPEE', 'TOKOPEDIA', 'LAZADA', 'BLIBLI', 'TIKTOK', 'TANPA', 'NONAME', 'NN', 'TEST', 'TES', 'TESTING', 'DUMMY', 'COBA', 'UJI', 'PELANGGAN', 'WALKIN', 'GUEST'];
  v_usaha text[] := array['PT', 'CV', 'UD', 'TOKO', 'PETSHOP', 'KLINIK', 'APOTEK', 'KOPERASI', 'YAYASAN'];
  v_s text; v_tok text; v_hormat text := null; v_depan text; v_nama1 text := null; v_n integer := 0; v_hit boolean; f text;
begin
  v_s := translate(coalesce(p_nama, ''), 'ÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÇÑáàâäãåéèêëíìîïóòôöõúùûüçñ', 'AAAAAAEEEEIIIIOOOOOUUUUCNAAAAAAEEEEIIIIOOOOOUUUUCN');
  v_s := upper(v_s);
  v_s := regexp_replace(v_s, '[’‘`]', '''', 'g');
  v_s := regexp_replace(v_s, '[^A-Z'' ]+', ' ', 'g');
  v_s := regexp_replace(v_s, '''{2,}', '''', 'g');
  v_s := btrim(regexp_replace(v_s, '\s+', ' ', 'g'));
  while v_s ~ '(^| )''( |$)' loop v_s := btrim(regexp_replace(regexp_replace(v_s, '(^| )''( |$)', ' ', 'g'), '\s+', ' ', 'g')); end loop;
  loop
    v_n := v_n + 1;
    exit when v_n > 12 or v_s = '';
    v_hit := false;
    foreach f in array v_cab loop
      if v_s = f then v_s := ''; v_hit := true; exit;
      elsif right(v_s, length(f) + 1) = ' ' || f then v_s := left(v_s, length(v_s) - length(f) - 1); v_hit := true; exit; end if;
    end loop;
    if v_hit then continue; end if;
    foreach f in array v_cab loop
      if v_s = f then v_s := ''; v_hit := true; exit;
      elsif left(v_s, length(f) + 1) = f || ' ' then v_s := substr(v_s, length(f) + 2); v_hit := true; exit; end if;
    end loop;
    if v_hit then continue; end if;
    v_tok := split_part(v_s, ' ', 1);
    if v_tok = any (v_gelar) then v_s := substr(v_s, length(v_tok) + 2); continue; end if;
    if v_hormat is null and v_tok in ('PAK', 'BAPAK', 'BPK', 'IBU', 'IBUK', 'BU', 'MAS', 'MBAK', 'MBA', 'KAK', 'KA') then
      v_hormat := case v_tok when 'PAK' then 'Pak' when 'BAPAK' then 'Pak' when 'BPK' then 'Pak' when 'IBU' then 'Bu' when 'IBUK' then 'Bu' when 'BU' then 'Bu'
                              when 'MAS' then 'Mas' when 'MBAK' then 'Mbak' when 'MBA' then 'Mbak' else 'Kak' end;
      v_s := substr(v_s, length(v_tok) + 2); continue;
    end if;
    exit;
  end loop;
  v_depan := split_part(v_s, ' ', 1);
  if length(replace(v_depan, '''', '')) >= 2 and not (v_depan = any (v_tak)) and not (v_depan = any (v_usaha)) and v_depan ~ '[A-Z]' then
    v_nama1 := upper(left(v_depan, 1)) || lower(substr(v_depan, 2));
  end if;
  if v_hormat is not null then return case when v_nama1 is null then v_hormat else v_hormat || ' ' || v_nama1 end; end if;
  return case when v_nama1 is null then 'Kak' else 'Kak ' || v_nama1 end;
end $fn$;

-- Pengirim lengkap: "Kamo Klinik Hewan Ciawi" / "Kamo Petshop Ciawi". Nama cabang kosong = "Kamo".
create function clinic_private.fu_unit(p_cabang text, p_jenis text) returns text language plpgsql immutable set search_path = '' as $fn$
declare v_kota text;
begin
  if p_jenis is null or p_jenis not in ('klinik', 'petshop') then raise exception 'FU_PARAM: jenis unit harus klinik atau petshop' using errcode = 'P0001'; end if;
  if btrim(coalesce(p_cabang, '')) = '' then return 'Kamo'; end if;
  v_kota := btrim(regexp_replace(regexp_replace(p_cabang, '^\s*(kamo|hpy)?\s*(pets?\s*clinic|pet\s*shop|petshop|klinik\s*hewan)\M\s*', '', 'i'), '\s+', ' ', 'g'));
  return case when p_jenis = 'klinik' then 'Kamo Klinik Hewan' else 'Kamo Petshop' end || case when v_kota <> '' then ' ' || v_kota else '' end;
end $fn$;

-- Pengisi naskah v3. p_ctx: sapaan, unit, cabang, hewan, alamat, telepon, tanggal ('YYYY-MM-DD'), bulan_tahun ('MM/YYYY' atau tanggal), jenis_vaksin, sisa (angka), n_hari (angka).
-- Keluaran: {teks, kurang[], asing[]}. kurang = variabel WAJIB (alamat, tanggal, bulan_tahun, sisa, n_hari_teks) yang datanya kosong: pesan jangan dikirim bolong. asing = variabel bukan milik v3 (dibiarkan).
create function clinic_private.fu_render_v3(p_teks text, p_ctx jsonb) returns jsonb language plpgsql immutable set search_path = '' as $fn$
declare
  v_bln text[] := array['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  v_ctx jsonb := coalesce(p_ctx, '{}'::jsonb);
  v_val jsonb := '{}'::jsonb; v_x text; v_d date; v_n numeric; v_jv text;
  v_rest text := coalesce(p_teks, ''); v_out text := ''; v_tok text; v_pos integer; v_kurang jsonb := '[]'::jsonb; v_asing jsonb := '[]'::jsonb; v_isi text;
begin
  v_val := v_val || jsonb_build_object('{sapaan}', coalesce(clinic_private.fu_bersih(v_ctx ->> 'sapaan'), 'Kak'), '{unit}', coalesce(clinic_private.fu_bersih(v_ctx ->> 'unit'), 'Kamo'),
    '{cabang}', coalesce(clinic_private.fu_bersih(v_ctx ->> 'cabang'), 'kami'), '{hewan}', coalesce(clinic_private.fu_bersih(v_ctx ->> 'hewan'), 'anabulnya'),
    '{telepon}', coalesce(clinic_private.fu_bersih(v_ctx ->> 'telepon'), '0811 1034 110'));
  v_x := clinic_private.fu_bersih(v_ctx ->> 'alamat');
  v_val := v_val || jsonb_build_object('{alamat}', v_x);          -- NULL jsonb = kosong (wajib)
  -- tanggal 'YYYY-MM-DD' sah -> '12 Januari 2027'
  v_d := null; v_x := v_ctx ->> 'tanggal';
  if v_x ~ '^\d{4}-\d{2}-\d{2}$' then begin v_d := v_x::date; exception when others then v_d := null; end; end if;
  v_val := v_val || jsonb_build_object('{tanggal}', case when v_d is null then null else extract(day from v_d)::integer || ' ' || v_bln[extract(month from v_d)::integer] || ' ' || extract(year from v_d)::integer end);
  -- bulan_tahun: 'MM/YYYY' atau tanggal
  v_x := v_ctx ->> 'bulan_tahun'; v_d := null; v_isi := null;
  if v_x ~ '^\d{2}/\d{4}$' then
    if substr(v_x, 1, 2)::integer between 1 and 12 then v_isi := v_bln[substr(v_x, 1, 2)::integer] || ' ' || substr(v_x, 4, 4); end if;
  elsif v_x ~ '^\d{4}-\d{2}-\d{2}$' then
    begin v_d := v_x::date; v_isi := v_bln[extract(month from v_d)::integer] || ' ' || extract(year from v_d)::integer; exception when others then v_isi := null; end;
  end if;
  v_val := v_val || jsonb_build_object('{bulan_tahun}', v_isi);
  -- jenis vaksin: buang kata "vaksin" di depan; kosong/terlalu panjang/aneh = kosong
  v_jv := btrim(regexp_replace(coalesce(v_ctx ->> 'jenis_vaksin', ''), '\s+', ' ', 'g'));
  v_jv := btrim(regexp_replace(v_jv, '^vaksin(asi)?\M\s*', '', 'i'));
  if v_jv = '' or length(v_jv) > 40 or v_jv !~ '^[A-Za-z0-9 +/.,()-]+$' then v_jv := ''; end if;
  v_val := v_val || jsonb_build_object('{jenis_vaksin}', v_jv);
  v_x := v_ctx ->> 'sisa';
  v_val := v_val || jsonb_build_object('{sisa}', case when v_x ~ '^\d+$' then v_x::bigint::text else null end);
  v_x := v_ctx ->> 'n_hari'; v_isi := null;
  if v_x ~ '^\d+(\.\d+)?$' then
    v_n := v_x::numeric;
    v_isi := case when v_n < 60 then 'sekitar ' || greatest(1, round(v_n / 7)) || ' minggu' else 'sekitar ' || greatest(1, round(v_n / 30)) || ' bulan' end;
  end if;
  v_val := v_val || jsonb_build_object('{n_hari_teks}', v_isi);

  -- satu kali lewat: nilai yang disisipkan tidak dibaca ulang sebagai variabel
  while v_rest ~ '\{[^{}]*\}' loop
    v_tok := substring(v_rest from '\{[^{}]*\}');
    v_pos := strpos(v_rest, v_tok);
    v_out := v_out || left(v_rest, v_pos - 1);
    v_rest := substr(v_rest, v_pos + length(v_tok));
    if not (v_val ? v_tok) then
      if not (v_asing ? v_tok) then v_asing := v_asing || to_jsonb(v_tok); end if;
      v_out := v_out || v_tok;
    elsif jsonb_typeof(v_val -> v_tok) = 'null' then
      if not (v_kurang ? v_tok) then v_kurang := v_kurang || to_jsonb(v_tok); end if;
      v_out := v_out || v_tok;
    else
      v_out := v_out || (v_val ->> v_tok);
    end if;
  end loop;
  v_out := v_out || v_rest;
  v_out := btrim(regexp_replace(regexp_replace(v_out, '[ \t]{2,}', ' ', 'g'), ' +([.,?!;])', '\1', 'g'));
  return jsonb_build_object('teks', v_out, 'kurang', v_kurang, 'asing', v_asing);
end $fn$;

-- ───────────────────────── 2. Evaluasi per segmen (hanya baca) ─────────────────────────
-- terkirim = kasus yang pernah dikontak lewat WhatsApp (manual_wa/api_wa); dibalas = kasus dengan catatan balasan; booking = kasus dengan hasil janji_datang; datang = kasus berstatus Datang/Ulang yang pernah dikontak;
-- stop = kasus dengan hasil stop. Satuan SAMA (kasus = satu pelanggan) supaya tingkat = hitungan / terkirim. Kelompok kontrol tidak ikut. Penilaian (batas STOP 2 persen, minimal 30) dikerjakan aplikasi.
create function public.followup_evaluasi_segmen(p_cabang uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' set statement_timeout = '60s' as $fn$
declare v_cab uuid[]; v_hasil jsonb;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);
  perform clinic_private.fu_wajib_aktif();
  select coalesce(array_agg(fc.cabang_id), '{}') into v_cab from public.followup_cabang fc where p_cabang is null or fc.cabang_id = p_cabang;
  with a as (
    select k.segmen,
           count(distinct k.id) filter (where exists (select 1 from public.followup_kontak c where c.kasus_id = k.id and c.jenis = 'kontak' and c.saluran in ('manual_wa', 'api_wa'))) as terkirim,
           count(distinct k.id) filter (where exists (select 1 from public.followup_kontak c where c.kasus_id = k.id and c.jenis = 'balasan')) as dibalas,
           count(distinct k.id) filter (where exists (select 1 from public.followup_kontak c where c.kasus_id = k.id and c.hasil = 'janji_datang')) as booking,
           count(distinct k.id) filter (where k.status in ('Datang', 'Ulang') and k.jumlah_kontak > 0) as datang,
           count(distinct k.id) filter (where exists (select 1 from public.followup_kontak c where c.kasus_id = k.id and c.hasil = 'stop')) as stop,
           (select count(*) from public.followup_kontak c join public.followup_kasus k2 on k2.id = c.kasus_id where k2.segmen = k.segmen and k2.cabang_id = any (v_cab) and not k2.is_kontrol and c.jenis = 'kontak' and c.saluran in ('manual_wa', 'api_wa')) as pesan
      from public.followup_kasus k where k.cabang_id = any (v_cab) and not k.is_kontrol group by k.segmen)
  select jsonb_build_object('hari', clinic_private.fu_hari(), 'catatan', 'Satuan = kasus (satu pelanggan). Kelompok pembanding tidak ikut dihitung.',
    'baris', coalesce(jsonb_agg(jsonb_build_object('segmen', a.segmen, 'segmen_nama', g.nama, 'terkirim', a.terkirim, 'dibalas', a.dibalas, 'booking', a.booking, 'datang', a.datang, 'stop', a.stop, 'pesan', a.pesan) order by g.prioritas), '[]'::jsonb))
    into v_hasil from a join public.followup_segmen g on g.kode = a.segmen;
  return v_hasil;
end $fn$;

-- ───────────────────────── 3. Draf naskah (NONAKTIF) ─────────────────────────
insert into public.followup_template(kode, segmen, judul, teks, catatan, aktif) select v.kode, v.segmen, v.judul, v.teks, v.catatan, false from (values
 ('D3_G1', 'G1', '[DRAF v3] Berhak grooming gratis', 'Halo {sapaan}, kami dari {unit} 🐾 Stempel grooming {hewan} sudah penuh, jadi ada 1x grooming GRATIS. Mau kami bantu pilih jadwalnya? Balas saja hari dan jam yang cocok, atau datang ke {alamat} (telepon {telepon}).', 'Stempel dicek manual sebelum kirim; hanya cabang yang menjalankan program stempel. Tanggal 12 Des 2026 tidak menghitung stempel: jangan menjanjikan gratis tanpa cek program. Tanpa kalimat masa berlaku (ditunda). DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: G1.'),
 ('D3_V1', 'V1', '[DRAF v3] Jadwal vaksin dari dokter (lewat atau 14 hari)', 'Halo {sapaan}, kami dari {unit} 💉 Dokter menjadwalkan vaksin {jenis_vaksin} untuk {hewan} sekitar {tanggal}. Mau kami bantu booking jam datangnya? Kami di {alamat}, telepon {telepon}.', 'Kata lama dipertahankan (keputusan Andri 18 Des): V1 mencakup jadwal yang sudah lewat DAN 0-14 hari lagi, jadi ''sudah lewat'' (V1a) tidak benar untuk jadwal yang belum tiba. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: V1.'),
 ('D3_V3', 'V3', '[DRAF v3] Vaksin lanjutan (perkiraan)', 'Halo {sapaan}, kami dari {unit} 💉 Menurut catatan kami, {hewan} vaksin pertama sekitar {bulan_tahun}. Vaksin lanjutan perlu dijadwalkan sesuai arahan dokter. Mau kami bantu booking? (Kalau sudah vaksin lanjutan di tempat lain, abaikan saja ya.) Telepon {telepon}.', 'Data perkiraan. Jangan menyebut jumlah minggu sebelum dokter menetapkan aturan interval. Segmen mati selama interval belum ditetapkan. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: V3.'),
 ('D3_V2a', 'V2a', '[DRAF v3] Booster vaksin jatuh tempo (perkiraan)', 'Halo {sapaan}, kami dari {unit} 💉 Menurut catatan kami, {hewan} terakhir vaksin sekitar {bulan_tahun}, jadi mungkin sudah waktunya booster. Mau kami jadwalkan? (Kalau sudah vaksin di tempat lain, abaikan saja ya.) Telepon {telepon}.', 'Data perkiraan; pakai kata menurut catatan dan mungkin. Segmen mati selama interval booster belum ditetapkan. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: V2.'),
 ('D3_G2', 'G2', '[DRAF v3] Stempel hampir penuh (tinggal 1)', 'Halo {sapaan}, kami dari {unit} 🐾 Stempel grooming {hewan} tinggal {sisa}x lagi untuk dapat grooming gratis. Mau kami jadwalkan grooming berikutnya? Balas saja hari dan jam yang cocok. Kami di {alamat}, telepon {telepon}.', 'Pakai kata stempel; jangan janjikan diskon lain. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: G2G3.'),
 ('D3_G3', 'G3', '[DRAF v3] Stempel hampir penuh (tinggal 2)', 'Halo {sapaan}, kami dari {unit} 🐾 Stempel grooming {hewan} tinggal {sisa}x lagi untuk dapat grooming gratis. Mau kami jadwalkan grooming berikutnya? Balas saja hari dan jam yang cocok. Kami di {alamat}, telepon {telepon}.', 'Teks sama dengan G2; kode dipisah agar hasil bisa dibandingkan. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: G2G3.'),
 ('D3_V1b', 'V1b', '[DRAF v3] Jadwal vaksin dari dokter (15-30 hari lagi)', 'Halo {sapaan}, kami dari {unit} 💉 Vaksin {jenis_vaksin} {hewan} dijadwalkan dokter pada {tanggal}. Kalau sudah tahu kapan bisa datang, balas saja, nanti kami atur jamnya. Telepon {telepon}.', 'Memakai kata V1c v3 (15-30 hari lagi) = segmen V1b saat ini. Segmen ini sekarang berbagi naskah V1 dengan V1; draf ini memisahkannya. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: V1.'),
 ('D3_G5a', 'G5a', '[DRAF v3] Grooming rutin telat 30-44 hari', 'Halo {sapaan}, kami dari {unit} 🛁 Terakhir {hewan} grooming {n_hari_teks} lalu, sudah waktunya dirapikan lagi. Mau kami carikan jadwalnya? Kami di {alamat}, telepon {telepon}.', 'Tanpa kalimat promo (aturan promo_teks kosong). Ambang telat kucing dan anjing belum dibedakan. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: G5.'),
 ('D3_G4', 'G4', '[DRAF v3] Kartu stempel berjalan (tinggal 3)', 'Halo {sapaan}, kami dari {unit} 🐾 Kartu stempel grooming {hewan} sudah jalan, tinggal {sisa}x lagi menuju grooming gratis. Mau kami bantu atur jadwal berikutnya? Telepon {telepon}.', 'DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: G4.'),
 ('D3_V2b', 'V2b', '[DRAF v3] Booster vaksin sebentar lagi (perkiraan)', 'Halo {sapaan}, kami dari {unit} 💉 Menurut catatan kami, {hewan} terakhir vaksin sekitar {bulan_tahun}, jadi booster tahunannya sepertinya sebentar lagi. Mau kami catat jadwalnya dari sekarang? (Kalau sudah vaksin di tempat lain, abaikan saja ya.) Telepon {telepon}.', 'Data perkiraan. Jangan bilang sudah waktunya. Segmen mati selama interval booster belum ditetapkan. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: V2.'),
 ('D3_G5b', 'G5b', '[DRAF v3] Grooming rutin telat 45 hari atau lebih', 'Halo {sapaan}, kami dari {unit} 🛁 Sudah {n_hari_teks} sejak grooming terakhir {hewan}. Biar bulunya tetap bersih dan nyaman, mau kami carikan jadwal minggu ini? Kami di {alamat}, telepon {telepon}.', 'Tanpa kalimat promo (aturan promo_teks kosong). Ambang telat kucing dan anjing belum dibedakan. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: G5.'),
 ('D3_V2c', 'V2c', '[DRAF v3] Booster vaksin lewat (perkiraan)', 'Halo {sapaan}, kami dari {unit} 💉 Menurut catatan kami, {hewan} terakhir vaksin sekitar {bulan_tahun}, jadi booster tahunannya mungkin sudah lewat sebulan lebih. Mau kami jadwalkan minggu ini? (Kalau sudah vaksin di tempat lain, abaikan saja ya.) Telepon {telepon}.', 'Data perkiraan. Booster lewat lebih dari 60 hari bukan segmen ini. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: V2.'),
 ('D3_C4', 'C4', '[DRAF v3] Terima kasih pembeli baru', 'Halo {sapaan}, kami dari {unit} 🙏 Terima kasih sudah belanja belum lama ini. Bagaimana, cocok untuk {hewan}? Kalau mau ganti ukuran atau ada yang dicari, balas saja, kami cek stoknya. Telepon {telepon}.', 'Aturan kirim SAAT INI tetap 14-45 hari setelah transaksi pertama; catatan Excel ''3 sampai 7 hari'' tidak dipakai (itu perubahan aturan, bukan naskah). DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: C4.'),
 ('D3_C1', 'C1', '[DRAF v3] Langganan berhenti: tanya kabar', 'Halo {sapaan}, kami dari {unit} 😊 Sudah beberapa minggu belum mampir ya. Semoga {hewan} sehat dan makannya lahap. Kalau mau disiapkan stoknya dulu, kabari saja, bisa diambil di {alamat}.', 'Tanpa nama produk terakhir dan tanpa opsi antar (ditunda). DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: C1.'),
 ('D3_G6', 'G6', '[DRAF v3] Kenalkan grooming (pembeli petshop)', 'Halo {sapaan}, kami dari {unit} 🙏 Terima kasih sudah sering belanja di sini. Kami juga melayani grooming, dan ada kartu stempel yang bisa ditukar grooming gratis. Anabulnya kucing atau anjing, Kak? Nanti kami bantu atur jadwal pertamanya. Telepon {telepon}.', 'Tidak memakai {hewan}: data hewan pembeli petshop biasanya kosong. Hanya cabang yang punya layanan grooming. Tanpa kalimat aturan stempel (ditunda). DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: G6.'),
 ('D3_L_LAMA', 'lama', '[DRAF v3] Pasien lama tidak balik', 'Halo {sapaan}, kami dari {unit} 🐾 Sudah lama kami tidak bertemu {hewan}, apa kabarnya? Kalau perlu cek kesehatan, vaksin, atau grooming, kami siap bantu. Mau kami bantu atur jadwal? Telepon {telepon}.', 'L_LAMA saat ini TETAP. Batas hari ''lama tidak balik'' belum ditetapkan Andri. Unit (klinik/petshop) mengikuti kunjungan terakhir: halaman lama belum punya data itu. DRAF NONAKTIF Template Pesan v3: tidak dipakai kartu sampai Andri memberi go per segmen. Naskah saat ini: L_LAMA.')
) as v(kode, segmen, judul, teks, catatan);
insert into public.followup_template_riwayat(kode, versi, teks, aktif, oleh) select kode, versi, teks, aktif, null from public.followup_template where kode like 'D3\_%';
select clinic_private.fu_audit('ubah_naskah', null, null, null, jsonb_build_object('kode', kode, 'versi', 1, 'sumber', 'migrasi template v3 (draf nonaktif)')) from public.followup_template where kode like 'D3\_%' order by kode;

-- ───────────────────────── 4. Hak ─────────────────────────
revoke all on function clinic_private.fu_bersih(text), clinic_private.fu_sapaan(text), clinic_private.fu_unit(text, text), clinic_private.fu_render_v3(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.followup_evaluasi_segmen(uuid) from public, anon, service_role;
grant execute on function public.followup_evaluasi_segmen(uuid) to authenticated;

do $check$
declare f regprocedure;
begin
  f := 'public.followup_evaluasi_segmen(uuid)'::regprocedure;
  if has_function_privilege('anon', f, 'execute') or has_function_privilege('service_role', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then raise exception 'FU_CHECK: hak fungsi salah: %', f; end if;
  if not exists (select 1 from pg_proc p where p.oid = f and p.prosecdef and p.provolatile = 's' and array_to_string(p.proconfig, ',') like '%search_path=""%') then raise exception 'FU_CHECK: % harus SECURITY DEFINER STABLE dengan search_path kosong', f; end if;
  if position('deny_admin_online' in pg_get_functiondef(f)) = 0 then raise exception 'FU_CHECK: % tanpa penjaga Admin Online', f; end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'clinic_private' and p.proname in ('fu_bersih', 'fu_sapaan', 'fu_unit', 'fu_render_v3')
             and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))) then
    raise exception 'FU_CHECK: fungsi internal v3 dapat dipanggil klien'; end if;
  if (select count(*) from public.followup_template where kode like 'D3\_%') <> 16 or exists (select 1 from public.followup_template where kode like 'D3\_%' and (aktif or versi <> 1)) then
    raise exception 'FU_CHECK: 16 draf nonaktif versi 1 diharapkan'; end if;
  if exists (select 1 from public.followup_template where kode like 'D3\_%' and (teks ~* 'stop' or teks ~ '\{(nama_cs|masa_berlaku|aturan_stempel|produk_terakhir|opsi_antar|promo)\}')) then raise exception 'FU_CHECK: draf memuat STOP atau variabel yang ditunda'; end if;
  if exists (select 1 from public.followup_segmen s join public.followup_template t on t.kode = s.template_kode where t.kode like 'D3\_%') then raise exception 'FU_CHECK: tidak ada segmen yang boleh menunjuk draf'; end if;
end $check$;



