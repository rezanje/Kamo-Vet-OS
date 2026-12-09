-- Pipeline Follow-up Pelanggan, TAHAP 1 (CRM > Follow-up Pipeline). Andri, 9 Des 2026: "GO pipeline followup".
-- Isi: izin/STOP pelanggan, kasus follow-up per segmen dan cabang, penugasan ke admin cabang, catatan kontak + aturan kontak otomatis,
-- kelompok kontrol 20%, pelacakan "Datang" 14 hari, naskah (template) bisa diedit Owner, jejak audit.
-- Tombol 'Hubungi' (kirim lewat sistem WhatsApp) SENGAJA mati: saluran 'api_wa' ditolak database selama followup_setting.api_wa_aktif = false (Tahap 2, menunggu pengirim OpenWA).
-- Jalur manual: Salin naskah / Buka WhatsApp (wa.me dari WA admin sendiri) + Catat hasil.
-- WA Engine (wa_engine_settings) dan whatsapp_message_log TIDAK disentuh. Tidak ada kirim pesan dari database.
--
-- Hanya objek BARU (12 tabel, ~45 fungsi); tidak ada tabel/fungsi/trigger/kebijakan lama yang diubah. TIDAK ada tulis ke tabel uang/loyalti (lg_segmen_kartu hanya dibaca).
-- Flag rilis: followup_setting.aktif (bawaan MATI) menggantikan flag di promo_release_flags (tanpa melebarkan CHECK bersama). Selama MATI semua fungsi pekerja menolak (FU_NONAKTIF).
-- Privasi: tabel tertutup dari klien (RLS tanpa kebijakan + semua hak dicabut); nomor HP LENGKAP hanya lewat followup_buka_kartu (tercatat di audit) untuk
--   OWNER/ADMIN_UMUM, atau petugas terdaftar yang DITUGASKAN pada kasus itu di cabangnya (user_can_access_branch). FINANCE dan Admin Online ditolak. Daftar selalu memakai nomor tersamar (4 digit akhir).
-- Batal: lihat ROLLBACK.sql (drop objek baru; tidak ada objek lama yang berubah).

do $pre$
begin
  if to_regprocedure('clinic_private.lg_segmen_kartu(date)') is null or to_regclass('public.loyalti_grooming_setting') is null or to_regclass('public.loyalti_grooming_voucher') is null
     or to_regprocedure('public.marketing_normalisasi_hp(text)') is null or to_regclass('public.follow_ups') is null or to_regclass('public.customer_complaints') is null
     or to_regprocedure('public.user_can_access_branch(uuid)') is null or to_regprocedure('public.has_role_capability(text)') is null or to_regprocedure('public.marketing_followup_allowed()') is null
     or to_regprocedure('admin_online_private.deny_admin_online()') is null or to_regprocedure('admin_online_private.guard_all()') is null or to_regprocedure('admin_online_private.fence_all()') is null
     or to_regclass('public.sales') is null or to_regclass('public.invoices') is null or to_regclass('public.visits') is null or to_regclass('public.pets') is null or to_regclass('public.branches') is null then
    raise exception 'FU_PRECONDITION: prasyarat tidak lengkap (Segmen Grooming 20261225500000, Follow up pelanggan, Komplain, penjaga Admin Online); periksa urutan migrasi';
  end if;
  if to_regclass('public.followup_kasus') is not null or to_regclass('public.followup_izin') is not null or to_regprocedure('public.followup_status()') is not null then
    raise exception 'FU_PRECONDITION: Pipeline Follow-up sudah terpasang';
  end if;
end $pre$;

set local lock_timeout = '8s';

-- ───────────────────────── 1. Tabel (tertutup dari klien) ─────────────────────────
create table public.followup_setting (
  id smallint primary key default 1 check (id = 1),
  aktif boolean not null default false,                       -- flag rilis: MATI sampai Andri menyalakan
  izin_wajib boolean not null default false,                  -- true: hanya pelanggan berstatus 'izin' yang boleh dihubungi (keputusan Owner)
  api_wa_aktif boolean not null default false,                -- Tahap 2: saluran api_wa hanya boleh bila pengirim WhatsApp sudah siap (OpenWA)
  kontrol_persen integer not null default 20 check (kontrol_persen between 0 and 50),
  kontrol_seed text not null default 'kamo-followup-pilot-2026-12',
  jeda_hari integer not null default 7 check (jeda_hari between 1 and 60),
  maks_per_30_hari integer not null default 3 check (maks_per_30_hari between 1 and 10),
  jam_mulai integer not null default 9 check (jam_mulai between 0 and 23),
  jam_selesai integer not null default 19 check (jam_selesai between 1 and 24),
  maks_tidak_dibalas integer not null default 3 check (maks_tidak_dibalas between 1 and 10),
  tunda_tolak_hari integer not null default 90 check (tunda_tolak_hari between 1 and 365),
  tunda_tutup_hari integer not null default 30 check (tunda_tutup_hari between 1 and 365),
  tunda_datang_hari integer not null default 14 check (tunda_datang_hari between 0 and 90),
  jendela_datang_hari integer not null default 14 check (jendela_datang_hari between 1 and 60),
  diubah_oleh uuid, diubah_pada timestamptz not null default now(),
  check (jam_mulai < jam_selesai)
);
insert into public.followup_setting(id) values (1);

create table public.followup_aturan (
  kunci text primary key, nilai numeric, teks text, satuan text, catatan text not null,
  diubah_oleh uuid, diubah_pada timestamptz not null default now()
);
comment on table public.followup_aturan is 'Aturan segmen. nilai/teks NULL = BELUM ditetapkan (segmen yang bergantung padanya tidak menghasilkan kasus). Interval vaksin dan syarat Feeder Club milik Andri/dokter: tidak ditebak.';
insert into public.followup_aturan(kunci, nilai, teks, satuan, catatan) values
 ('g5a_min_hari', 30, null, 'hari', 'Grooming rutin telat: mulai hari ke-30 sejak grooming terakhir (Rencana 8 Des)'),
 ('g5b_min_hari', 45, null, 'hari', 'Grooming rutin telat berat: mulai hari ke-45'),
 ('g5_maks_hari', 365, null, 'hari', 'Lewat dari ini dianggap bukan pelanggan grooming aktif'),
 ('g6_min_nota_petshop', 3, null, 'nota', 'Belanja petshop berapa kali (tanpa pernah grooming) sebelum ditawari grooming'),
 ('v1_lewat_maks_hari', 60, null, 'hari', 'Jadwal vaksin dokter yang sudah lewat paling lama sekian hari masih diingatkan'),
 ('c4_min_hari', 14, null, 'hari', 'Pembeli baru: sekian hari sejak pembelian pertama'),
 ('c4_maks_hari', 45, null, 'hari', 'Pembeli baru: paling lama sekian hari'),
 ('c1_min_hari', 21, null, 'hari', 'Langganan berhenti: sekian hari tidak belanja (jeda belanja wajar 3-14 hari)'),
 ('c1_maks_hari', 120, null, 'hari', 'Langganan berhenti: lewat dari ini bukan lagi segmen ini'),
 ('c1_min_nota', 2, null, 'nota', 'Langganan = minimal sekian nota barang'),
 ('vaksin_booster_hari', null, null, 'hari', 'BELUM DITETAPKAN. Interval booster vaksin per jenis ditetapkan dokter/Andri. Usulan sementara (belum dipakai): 365. Selama kosong, segmen V2 (booster, perkiraan) mati.'),
 ('vaksin_lanjutan_min_hari', null, null, 'hari', 'BELUM DITETAPKAN. Vaksin lanjutan (seri anak hewan): paling cepat sekian hari sejak vaksin pertama. Selama kosong, segmen V3 mati.'),
 ('vaksin_lanjutan_maks_hari', null, null, 'hari', 'BELUM DITETAPKAN. Vaksin lanjutan: paling lama sekian hari sejak vaksin pertama.'),
 ('feeder_min_qty', null, null, 'qty', 'BELUM DITETAPKAN. Syarat Feeder Club (jumlah beli dalam satu struk) ditetapkan Andri. Selama kosong, segmen C3 mati.'),
 ('feeder_pola_nama', null, null, 'teks', 'BELUM DITETAPKAN. Kata kunci nama barang Feeder Club (ekspresi reguler, contoh: wet|kaleng|pouch). Selama kosong, segmen C3 mati.'),
 ('feeder_hari', 90, null, 'hari', 'Feeder Club: struk besar paling lama sekian hari lalu'),
 ('promo_teks', null, null, 'teks', 'Kalimat promo yang berlaku (diisi admin; dipakai variabel {promo} di naskah). Kosong = naskah tidak menyebut promo/harga apa pun.');

create table public.followup_segmen (
  kode text primary key, nama text not null, tujuan text not null check (tujuan in ('grooming', 'vaksin', 'petshop')),
  prioritas integer not null, kontrol_boleh boolean not null default false, perkiraan boolean not null default false,
  template_kode text not null, deskripsi text not null
);
comment on table public.followup_segmen is 'Satu pelanggan = satu segmen teratas (prioritas terkecil menang). Urutan dari Rencana Follow-up 8 Des 2026.';

create table public.followup_cabang (
  cabang_id uuid primary key references public.branches(id), situs text not null, aktif boolean not null default true,
  kontrol boolean not null default true, diubah_oleh uuid, diubah_pada timestamptz not null default now()
);
comment on table public.followup_cabang is 'Cabang yang ikut pipeline (pilot 14 Des - 12 Jan: Cimanggu + Ciawi). Kasus hanya dibuat untuk cabang aktif di sini.';

create table public.followup_petugas (
  user_id uuid primary key references public.profiles(id), aktif boolean not null default true, catatan text,
  ditambah_oleh uuid, diubah_pada timestamptz not null default now()
);
comment on table public.followup_petugas is 'Admin cabang / kepala toko yang boleh mengerjakan daftar follow-up. Cabang yang boleh dilihat = user_can_access_branch.';

create table public.followup_izin (
  customer_id uuid primary key, status text not null check (status in ('izin', 'stop', 'belum_ada')),
  sumber text not null check (length(btrim(sumber)) between 2 and 80), oleh uuid, waktu timestamptz not null default now()
);
comment on table public.followup_izin is 'Status izin pesan pengingat/promosi terkini per pelanggan (tidak ada baris = belum_ada). STOP permanen: tidak bisa diubah/dihapus. customer_id tanpa kunci asing (jejak tidak boleh menghalangi penggabungan pelanggan).';

create table public.followup_izin_log (
  id bigint generated always as identity primary key, customer_id uuid not null, status_lama text, status_baru text not null,
  sumber text not null, catatan text, oleh uuid, waktu timestamptz not null default now()
);

create table public.followup_kasus (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null, segmen text not null references public.followup_segmen(kode), cabang_id uuid not null references public.branches(id),
  pet_id uuid, hewan text, alasan jsonb not null default '{}'::jsonb, perkiraan boolean not null default false,
  status text not null default 'Terdeteksi' check (status in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji', 'Datang', 'Ulang', 'Ditolak', 'Ditutup')),
  ditugaskan_ke uuid, ditugaskan_pada timestamptz,
  is_kontrol boolean not null default false,
  jatuh_tempo date not null, gelombang text not null,
  jumlah_kontak integer not null default 0, jumlah_tidak_dibalas integer not null default 0,
  kontak_pertama_at timestamptz, kontak_terakhir_at timestamptz, janji_tanggal date,
  datang_at timestamptz, datang_dokumen text, datang_total numeric, ulang_at timestamptz,
  tunda_sampai date, ditutup_alasan text,
  dibuat_oleh uuid, dibuat_pada timestamptz not null default now(), diperbarui_pada timestamptz not null default now(),
  check (not is_kontrol or (ditugaskan_ke is null and jumlah_kontak = 0)),
  check (status not in ('Dihubungi', 'Tertarik/Janji', 'Datang', 'Ulang') or jumlah_kontak > 0)
);
-- Satu pelanggan = satu kasus TERBUKA (pagar tingkat tabel, di samping prioritas segmen).
create unique index followup_kasus_satu_terbuka on public.followup_kasus (customer_id) where status in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji');
create index followup_kasus_cabang_idx on public.followup_kasus (cabang_id, status, segmen);
create index followup_kasus_cust_idx on public.followup_kasus (customer_id, dibuat_pada desc);
create index followup_kasus_tugas_idx on public.followup_kasus (ditugaskan_ke) where ditugaskan_ke is not null;

create table public.followup_kontak (
  id uuid primary key default gen_random_uuid(),
  kasus_id uuid not null references public.followup_kasus(id), customer_id uuid not null, cabang_id uuid not null,
  jenis text not null check (jenis in ('kontak', 'balasan')),
  saluran text not null check (saluran in ('manual_wa', 'api_wa', 'telepon')),
  hasil text not null check (hasil in ('terkirim', 'tidak_dibalas', 'tertarik', 'janji_datang', 'nanti', 'tidak_berminat', 'nomor_salah', 'stop')),
  catatan text check (catatan is null or length(catatan) <= 500), janji_tanggal date, kode_template text,
  oleh uuid not null default auth.uid(), waktu timestamptz not null default now(), request_key uuid not null unique,
  check (jenis = 'kontak' or hasil not in ('terkirim', 'tidak_dibalas')),
  check (hasil <> 'janji_datang' or janji_tanggal is not null)
);
create index followup_kontak_cust_idx on public.followup_kontak (customer_id, waktu desc) where jenis = 'kontak';
create index followup_kontak_kasus_idx on public.followup_kontak (kasus_id, waktu desc);

create table public.followup_template (
  kode text primary key, segmen text not null, judul text not null, teks text not null check (length(teks) between 30 and 1200),
  catatan text, aktif boolean not null default true, versi integer not null default 1,
  diubah_oleh uuid, diubah_pada timestamptz not null default now()
);
create table public.followup_template_riwayat (
  id bigint generated always as identity primary key, kode text not null, versi integer not null, teks text not null, aktif boolean not null,
  oleh uuid, waktu timestamptz not null default now()
);
create table public.followup_audit (
  id bigint generated always as identity primary key, waktu timestamptz not null default now(), user_id uuid, peran text,
  aksi text not null, kasus_id uuid, customer_id uuid, cabang_id uuid, rincian jsonb not null default '{}'::jsonb
);
create index followup_audit_waktu_idx on public.followup_audit (waktu desc);

-- Tabel jejak: hanya bisa ditambah. UPDATE/DELETE/TRUNCATE ditolak untuk siapa pun (termasuk pemilik fungsi).
create function public.fu_guard_jejak() returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  raise exception using errcode = '42501', message = 'FU_JEJAK_TETAP: ' || tg_table_name || ' hanya bisa ditambah; tidak bisa diubah atau dihapus (' || tg_op || ').';
end $fn$;
create trigger followup_kontak_tetap before update or delete on public.followup_kontak for each row execute function public.fu_guard_jejak();
create trigger followup_izin_log_tetap before update or delete on public.followup_izin_log for each row execute function public.fu_guard_jejak();
create trigger followup_template_riwayat_tetap before update or delete on public.followup_template_riwayat for each row execute function public.fu_guard_jejak();
create trigger followup_audit_tetap before update or delete on public.followup_audit for each row execute function public.fu_guard_jejak();
create trigger followup_kontak_tr before truncate on public.followup_kontak for each statement execute function public.fu_guard_jejak();
create trigger followup_izin_log_tr before truncate on public.followup_izin_log for each statement execute function public.fu_guard_jejak();
create trigger followup_template_riwayat_tr before truncate on public.followup_template_riwayat for each statement execute function public.fu_guard_jejak();
create trigger followup_audit_tr before truncate on public.followup_audit for each statement execute function public.fu_guard_jejak();

-- Izin: tidak boleh dihapus; STOP permanen (tidak bisa kembali ke izin/belum_ada).
create function public.fu_guard_izin() returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then raise exception using errcode = '42501', message = 'FU_IZIN_TETAP: catatan izin tidak bisa dihapus.'; end if;
  if tg_op = 'UPDATE' and old.status = 'stop' and new.status is distinct from 'stop' then
    raise exception using errcode = '42501', message = 'FU_STOP_PERMANEN: pelanggan yang membalas STOP tidak pernah dihubungi lagi; status STOP tidak bisa diubah.';
  end if;
  if tg_op = 'UPDATE' and new.customer_id is distinct from old.customer_id then raise exception using errcode = '42501', message = 'FU_IZIN_TETAP: pelanggan pada catatan izin tidak bisa diganti.'; end if;
  return new;
end $fn$;
create trigger followup_izin_jaga before update or delete on public.followup_izin for each row execute function public.fu_guard_izin();
create trigger followup_izin_tr before truncate on public.followup_izin for each statement execute function public.fu_guard_jejak();

-- Kasus: tidak boleh dihapus (hanya status berubah, dengan jejak kontak/audit).
create function public.fu_guard_kasus() returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  if tg_op = 'DELETE' then raise exception using errcode = '42501', message = 'FU_KASUS_TETAP: kasus follow-up tidak bisa dihapus; tutup dengan status.'; end if;
  if new.customer_id is distinct from old.customer_id or new.segmen is distinct from old.segmen or new.cabang_id is distinct from old.cabang_id or new.is_kontrol is distinct from old.is_kontrol
     or new.dibuat_pada is distinct from old.dibuat_pada then
    raise exception using errcode = '42501', message = 'FU_KASUS_TETAP: pelanggan, segmen, cabang, dan status kelompok kontrol suatu kasus tidak bisa diubah.';
  end if;
  new.diperbarui_pada := now();
  return new;
end $fn$;
create trigger followup_kasus_jaga before update or delete on public.followup_kasus for each row execute function public.fu_guard_kasus();
create trigger followup_kasus_tr before truncate on public.followup_kasus for each statement execute function public.fu_guard_jejak();

alter table public.followup_setting enable row level security;
alter table public.followup_aturan enable row level security;
alter table public.followup_segmen enable row level security;
alter table public.followup_cabang enable row level security;
alter table public.followup_petugas enable row level security;
alter table public.followup_izin enable row level security;
alter table public.followup_izin_log enable row level security;
alter table public.followup_kasus enable row level security;
alter table public.followup_kontak enable row level security;
alter table public.followup_template enable row level security;
alter table public.followup_template_riwayat enable row level security;
alter table public.followup_audit enable row level security;
revoke all on table public.followup_setting, public.followup_aturan, public.followup_segmen, public.followup_cabang, public.followup_petugas, public.followup_izin, public.followup_izin_log,
  public.followup_kasus, public.followup_kontak, public.followup_template, public.followup_template_riwayat, public.followup_audit from public, anon, authenticated, service_role;
revoke all on function public.fu_guard_jejak(), public.fu_guard_izin(), public.fu_guard_kasus() from public, anon, authenticated, service_role;

revoke all on sequence public.followup_izin_log_id_seq, public.followup_template_riwayat_id_seq, public.followup_audit_id_seq from public, anon, authenticated, service_role;

-- ───────────────────────── 2. Benih: segmen, cabang pilot, naskah ─────────────────────────
insert into public.followup_segmen(kode, nama, tujuan, prioritas, kontrol_boleh, perkiraan, template_kode, deskripsi) values
 ('G1',  'Berhak grooming gratis', 'grooming', 20, false, false, 'G1',   'Kartu stempel penuh atau voucher aktif belum dipakai (Free Grooming Loyalti).'),
 ('V1',  'Jadwal vaksin dari dokter (lewat atau 14 hari)', 'vaksin', 30, false, false, 'V1', 'Pengingat klinik jenis Vaksin berstatus Menunggu, tanggal sudah lewat atau paling lama 14 hari ke depan. Sumber paling akurat (jadwal dokter).'),
 ('V3',  'Vaksin lanjutan (seri anak hewan)', 'vaksin', 40, false, true, 'V3', 'Hanya satu tanggal vaksin tercatat dan sudah lewat jeda lanjutan. PERKIRAAN: mati sampai interval ditetapkan dokter/Andri.'),
 ('V2a', 'Booster tahunan jatuh tempo (perkiraan)', 'vaksin', 50, false, true, 'V2', 'Vaksin terakhir + interval booster jatuh antara 30 hari lalu dan 14 hari ke depan. PERKIRAAN: mati sampai interval ditetapkan.'),
 ('G2',  'Kartu stempel tinggal 1', 'grooming', 60, false, false, 'G2G3', 'Pemilik kartu dengan sisa 1 stempel menuju grooming gratis.'),
 ('G3',  'Kartu stempel tinggal 2', 'grooming', 70, false, false, 'G2G3', 'Sisa 2 stempel.'),
 ('V1b', 'Jadwal vaksin dari dokter (15-30 hari lagi)', 'vaksin', 80, false, false, 'V1', 'Pengingat Vaksin Menunggu 15-30 hari ke depan: booking dini.'),
 ('G5a', 'Grooming rutin telat 30-44 hari', 'grooming', 90, false, false, 'G5', 'Pernah grooming, terakhir 30-44 hari lalu, belum ada lagi.'),
 ('G4',  'Kartu stempel tinggal 3', 'grooming', 100, false, false, 'G4', 'Sisa 3 stempel.'),
 ('V2b', 'Booster tahunan 15-30 hari lagi (perkiraan)', 'vaksin', 110, false, true, 'V2', 'Booster jatuh tempo 15-30 hari ke depan. PERKIRAAN.'),
 ('G5b', 'Grooming rutin telat 45 hari atau lebih', 'grooming', 120, false, false, 'G5', 'Grooming terakhir 45 hari lalu atau lebih (sampai batas aturan g5_maks_hari).'),
 ('V2c', 'Booster lewat 31-60 hari (perkiraan)', 'vaksin', 130, false, true, 'V2', 'Booster terlambat 31-60 hari. PERKIRAAN.'),
 ('C4',  'Pembeli baru belum kembali', 'petshop', 140, true, false, 'C4', 'Pelanggan baru (bukan hasil impor) dengan tepat satu nota barang 14-45 hari lalu dan tanpa kunjungan klinik.'),
 ('C1',  'Langganan berhenti', 'petshop', 150, true, false, 'C1', 'Minimal 2 nota barang, terakhir sudah 21 hari atau lebih.'),
 ('C3',  'Calon Feeder Club', 'petshop', 160, false, false, 'C3', 'Struk besar barang tertentu. Syarat Feeder Club BELUM ditetapkan Andri: segmen mati sampai diisi.'),
 ('G6',  'Belanja petshop 3x+ tapi belum pernah grooming', 'grooming', 180, true, false, 'G6', 'Pelanggan aktif, minimal 3 nota petshop, belum ada grooming di sistem/sheet.'),
 ('G8',  'Pasien klinik belum pernah grooming', 'grooming', 190, true, false, 'G8', 'Pelanggan aktif dengan kunjungan klinik, belum ada grooming. Jangan tawarkan bila hewan sedang sakit/rawat inap.');

insert into public.followup_cabang(cabang_id, situs)
select b.id, case when b.code in ('CMGG', 'VET_CMGG') then 'Cimanggu' else 'Ciawi' end
  from public.branches b where b.code in ('CMGG', 'VET_CMGG', 'CIAW', 'VET_CIAW');

-- Naskah bawaan (hangat, singkat, satu ajakan jelas). Variabel: {nama} {nama_pelanggan} {nama_hewan} {cabang} {alamat} {telepon} {jumlah_stempel} {sisa} {n_hari} {tanggal} {bulan_tahun} {petugas} {promo}.
-- {cabang} = nama cabang lengkap (bukan 'Kamo Pets' generik); {alamat}/{telepon} dari tabel branches; {promo} = teks yang diisi admin di aturan promo_teks (kosong bila belum diisi: naskah tidak menjanjikan harga/promo apa pun).
-- Semua memuat baris STOP (diwajibkan followup_template_simpan). Owner/Admin Umum dapat mengubahnya di layar Template pesan (riwayat tersimpan).
insert into public.followup_template(kode, segmen, judul, teks, catatan) values
 ('G1', 'G1', 'Berhak grooming gratis', 'Halo Kak {nama}, kami dari {cabang} 🐾 Stempel grooming {nama_hewan} sudah penuh, jadi ada 1x grooming GRATIS menunggu. Mau kami bantu pilih jadwalnya? Cukup balas pesan ini, atau langsung datang ke {alamat} (telepon {telepon}). Balas STOP bila tidak ingin menerima pesan.',
  'Tanggal 12 Des 2026 tidak menghitung stempel: jangan menjanjikan stempel/gratis pada tanggal itu tanpa cek program.'),
 ('G2G3', 'G2', 'Stempel hampir penuh (tinggal 1-2)', 'Halo Kak {nama}, kami dari {cabang} 🐾 Stempel grooming {nama_hewan} tinggal {sisa} lagi untuk dapat grooming gratis. Mau kami jadwalkan grooming berikutnya? Balas saja hari dan jam yang cocok. Kami di {alamat}, telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.',
  'Pakai kata stempel; jangan janjikan diskon lain.'),
 ('G4', 'G4', 'Kartu stempel berjalan (tinggal 3)', 'Halo Kak {nama}, kami dari {cabang} 🐾 Kartu stempel grooming {nama_hewan} sudah jalan, tinggal {sisa} lagi menuju grooming gratis. Mau kami bantu atur jadwal grooming berikutnya? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.', null),
 ('G5', 'G5a', 'Grooming rutin telat', 'Halo Kak {nama}, kami dari {cabang} 🛁 Terakhir {nama_hewan} grooming sekitar {n_hari} hari lalu, sudah waktunya dimandikan dan dirapikan lagi. Mau kami carikan jadwalnya? Kami di {alamat}, telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.',
  'Bila ada promo grooming cabang yang berlaku, isi aturan promo_teks lalu tambahkan {promo} di naskah.'),
 ('G6', 'G6', 'Kenalkan grooming (pembeli petshop)', 'Halo Kak {nama}, terima kasih sudah sering belanja di {cabang} 🙏 Kami juga melayani grooming untuk {nama_hewan}, dan ada kartu stempel yang bisa ditukar grooming gratis. Mau kami bantu atur jadwal pertamanya? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.',
  'Tanyakan jenis hewan (kucing/anjing) sambil menyapa dan catat.'),
 ('G8', 'G8', 'Sekalian grooming (pasien klinik)', 'Halo Kak {nama}, kami dari {cabang} 🐾 Kalau {nama_hewan} sudah sehat dan nyaman, grooming bisa sekalian saat kontrol atau vaksin berikutnya. Mau diatur jadwalnya? Kami di {alamat}, telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.',
  'Jangan kirim bila hewan sedang sakit atau rawat inap (tanya dokter).'),
 ('V1', 'V1', 'Jadwal vaksin dari dokter', 'Halo Kak {nama}, kami dari {cabang} 💉 Dokter menjadwalkan vaksin untuk {nama_hewan} sekitar {tanggal}. Mau kami bantu booking jam datangnya? Kami di {alamat}, telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.',
  'Sumber: pengingat klinik jenis Vaksin (jadwal dari dokter).'),
 ('V2', 'V2a', 'Booster vaksin (perkiraan)', 'Halo Kak {nama}, kami dari {cabang} 💉 Menurut catatan kami, {nama_hewan} terakhir vaksin sekitar {bulan_tahun}, jadi mungkin sudah waktunya booster. Mau kami jadwalkan? (Kalau sudah vaksin di tempat lain, abaikan saja ya.) Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.',
  'Data PERKIRAAN (interval belum ditetapkan dokter): kata menurut catatan dan abaikan bila sudah disengaja.'),
 ('V3', 'V3', 'Vaksin lanjutan (perkiraan)', 'Halo Kak {nama}, kami dari {cabang} 💉 {nama_hewan} sudah vaksin pertama sekitar {bulan_tahun}. Vaksin lanjutan perlu dijadwalkan sesuai arahan dokter. Mau kami bantu booking? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.',
  'Jangan menyebut jumlah minggu sebelum dokter menetapkan aturan interval.'),
 ('C4', 'C4', 'Terima kasih pembeli baru', 'Halo Kak {nama}, terima kasih sudah belanja di {cabang} 🙏 Bagaimana pembelian terakhirnya, cocok untuk {nama_hewan}? Kalau ada yang mau ditanyakan atau dicarikan, kabari kami ya. Balas STOP bila tidak ingin menerima pesan.', null),
 ('C1', 'C1', 'Langganan berhenti: tanya kabar', 'Halo Kak {nama}, kami dari {cabang} 😊 Sudah beberapa minggu belum mampir ya, semoga {nama_hewan} sehat dan makannya lahap. Kalau butuh stok, kami bisa siapkan dulu supaya tinggal diambil di {alamat}. Balas STOP bila tidak ingin menerima pesan.', null),
 ('C3', 'C3', 'Ajak Feeder Club', 'Halo Kak {nama}, kami dari {cabang}. Kami lihat Kakak sering membeli dalam jumlah besar, dan kami punya program Feeder Club untuk pembeli seperti ini. Boleh kami jelaskan singkat syarat dan keuntungannya? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.',
  'Syarat Feeder Club BELUM ditetapkan Andri: jangan sebut syarat/manfaat apa pun sebelum ditetapkan.'),
 ('L_LAMA', 'lama', 'Halaman lama: pasien lama tidak balik', 'Halo Kak {nama}, kami dari {cabang} 🐾 Sudah lama kami tidak bertemu {nama_hewan}, apa kabarnya? Kalau perlu cek kesehatan, vaksin, atau grooming, kami siap bantu. Mau kami bantu atur jadwal? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.',
  'Dipakai tombol WhatsApp di CRM > Follow up pelanggan (tab Lama tidak balik).'),
 ('L_GROOMING', 'lama', 'Halaman lama: pengingat grooming', 'Halo Kak {nama}, kami dari {cabang} 🛁 {nama_hewan} sudah waktunya grooming lagi. Mau kami jadwalkan? Balas saja hari dan jam yang cocok. Kami di {alamat}. Balas STOP bila tidak ingin menerima pesan.',
  'Dipakai tombol WhatsApp di CRM > Follow up pelanggan (tab Grooming).'),
 ('L_KLINIK', 'lama', 'Halaman lama: jadwal tindak lanjut dokter', 'Halo Kak {nama}, kami dari {cabang} 🩺 Dokter menjadwalkan tindak lanjut untuk {nama_hewan} sekitar {tanggal}. Mau kami bantu booking jam datangnya? Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.',
  'Dipakai tombol WhatsApp di CRM > Follow up pelanggan (tab Hari ini).'),
 ('L_BARU', 'lama', 'Halaman lama: pelanggan baru belum balik', 'Halo Kak {nama}, terima kasih sudah mampir ke {cabang} 🙏 Bagaimana kabar {nama_hewan}? Kalau ada yang perlu ditanyakan atau dibantu, kabari kami ya. Balas STOP bila tidak ingin menerima pesan.',
  'Dipakai tombol WhatsApp di CRM > Follow up pelanggan (tab Pelanggan baru).');
insert into public.followup_template_riwayat(kode, versi, teks, aktif) select kode, versi, teks, aktif from public.followup_template;
alter table public.followup_segmen add constraint followup_segmen_template_fk foreign key (template_kode) references public.followup_template(kode);

-- ───────────────────────── 3. Fungsi internal (clinic_private; tidak dapat dipanggil klien) ─────────────────────────
create function clinic_private.fu_hari() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Jakarta')::date $$;

create function clinic_private.fu_mask(p_hp text) returns text language sql immutable set search_path = '' as $$
  select '••••' || right(regexp_replace(coalesce(p_hp, ''), '\D', '', 'g'), 4) $$;

-- Peran aktif pemanggil (NULL = tidak masuk / tidak aktif).
create function clinic_private.fu_peran() returns text language sql stable security definer set search_path = '' as $$
  select p.role::text from public.profiles p where p.id = auth.uid() and p.is_active $$;

-- Tingkat akses: 'owner' | 'admin_umum' | 'admin_pusat' (ADMIN dengan akses semua cabang: ringkasan + penugasan, tanpa nomor penuh) | 'petugas' (terdaftar di followup_petugas) | NULL.
-- FINANCE, Admin Online, STAFF/DOCTOR yang tidak terdaftar: NULL.
create function clinic_private.fu_level() returns text language plpgsql stable security definer set search_path = '' as $fn$
declare v_role text := clinic_private.fu_peran(); v_petugas boolean;
begin
  if v_role is null then return null; end if;
  if v_role = 'OWNER' then return 'owner'; end if;
  if v_role = 'ADMIN_UMUM' then return 'admin_umum'; end if;
  v_petugas := exists (select 1 from public.followup_petugas fp where fp.user_id = auth.uid() and fp.aktif);
  if v_role = 'ADMIN' and public.has_role_capability('all_branches') then return 'admin_pusat'; end if;
  if v_role in ('ADMIN', 'STAFF', 'DOCTOR') and v_petugas then return 'petugas'; end if;
  return null;
end $fn$;

-- Pengguna lain (bukan pemanggil) boleh bekerja di cabang ini? Logika sama dengan public.user_can_access_branch (tanpa header cabang operasional).
create function clinic_private.fu_user_cabang(p_user uuid, p_cabang uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.role = 'OWNER' or coalesce(c.all_branches, p.role in ('ADMIN', 'ADMIN_UMUM', 'FINANCE'))
                          or exists (select 1 from public.user_branches u where u.user_id = p.id and u.branch_id = p_cabang)
                     from public.profiles p left join public.role_capabilities c on c.role = p.role where p.id = p_user and p.is_active), false) $$;

create function clinic_private.fu_audit(p_aksi text, p_kasus uuid, p_customer uuid, p_cabang uuid, p_rincian jsonb) returns void language sql volatile security definer set search_path = '' as $$
  insert into public.followup_audit(user_id, peran, aksi, kasus_id, customer_id, cabang_id, rincian) values (auth.uid(), clinic_private.fu_peran(), p_aksi, p_kasus, p_customer, p_cabang, coalesce(p_rincian, '{}'::jsonb)) $$;

create function clinic_private.fu_aturan(p_kunci text) returns numeric language sql stable security definer set search_path = '' as $$
  select a.nilai from public.followup_aturan a where a.kunci = p_kunci $$;

-- Pelanggan yang BOLEH masuk antrean: tidak tersembunyi, bukan akun tampungan/tes, nomor HP sah, tanpa komplain terbuka (komplain = urusan CS, bukan promosi), bukan STOP.
create function clinic_private.fu_pelanggan_ok(p_cust uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.customers c
                  where c.id = p_cust and c.hidden_at is null and c.id <> '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid
                    and lower(btrim(c.name)) <> all (array['test', 'tes', 'testing', 'dummy', 'coba', 'uji', 'test test', 'tes tes'])
                    and public.marketing_normalisasi_hp(c.phone) is not null)
     and not exists (select 1 from public.customer_complaints cc where cc.customer_id = p_cust and cc.status not in ('Selesai', 'Ditolak'))
     and not exists (select 1 from public.followup_izin z where z.customer_id = p_cust and z.status = 'stop') $$;

-- Daftar dokumen LUNAS pelanggan setelah waktu tertentu (petshop = struk final tidak batal; klinik = invoice Lunas tidak batal). Dipakai pelacakan Datang.
create function clinic_private.fu_dok_setelah(p_cust uuid, p_dari timestamptz, p_sampai timestamptz) returns table(jenis text, dok uuid, waktu timestamptz, total numeric)
language sql stable security definer set search_path = '' as $$
  select 'petshop'::text, s.id, s.payments_finalized_at, s.total from public.sales s
   where s.customer_id = p_cust and s.voided_at is null and s.payments_finalized_at is not null and s.payments_finalized_at > p_dari and s.payments_finalized_at <= p_sampai
  union all
  select 'klinik'::text, i.id, coalesce(i.paid_at, i.created_at), i.total from public.invoices i join public.visits v on v.id = i.visit_id
   where v.customer_id = p_cust and i.voided_at is null and i.paid_status = 'Lunas' and coalesce(i.paid_at, i.created_at) > p_dari and coalesce(i.paid_at, i.created_at) <= p_sampai $$;

-- ───────────────────────── 4. Kandidat per segmen (HANYA BACA) ─────────────────────────
-- Grooming: kartu stempel dari clinic_private.lg_segmen_kartu (sumber yang sama dengan Segmen Grooming, PR #674) + dokumen lunas petshop/klinik.
create function clinic_private.fu_kand_grooming(p_hari date)
returns table(customer_id uuid, segmen text, cabang_id uuid, pet_id uuid, hewan text, alasan jsonb, jatuh_tempo date, perkiraan boolean)
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare v_g5a integer := coalesce(clinic_private.fu_aturan('g5a_min_hari'), 30); v_g5b integer := coalesce(clinic_private.fu_aturan('g5b_min_hari'), 45);
        v_g5max integer := coalesce(clinic_private.fu_aturan('g5_maks_hari'), 365); v_g6 integer := coalesce(clinic_private.fu_aturan('g6_min_nota_petshop'), 3);
begin
  return query
  with st as (select * from public.loyalti_grooming_setting where id = 1),
  kartu as (select * from clinic_private.lg_segmen_kartu(p_hari)),
  gi as (select it.id from public.items it cross join st where it.id = any (st.item_hitung) or (it.item_type = 'Jasa' and it.name ~* '(groom|cukur)' and it.name !~* '(registrasi|konsultasi)')),
  doc as (
    select s.customer_id, 'petshop'::text as kind, s.branch_id, s.payments_finalized_at as ts,
           exists (select 1 from public.sale_items si join gi on gi.id = si.item_id where si.sale_id = s.id) as groom
      from public.sales s where s.customer_id is not null and s.voided_at is null and s.payments_finalized_at is not null
    union all
    select v.customer_id, 'klinik'::text, v.branch_id, coalesce(i.paid_at, i.created_at),
           exists (select 1 from public.invoice_items ii join gi on gi.id = ii.item_id where ii.invoice_id = i.id)
      from public.invoices i join public.visits v on v.id = i.visit_id where v.customer_id is not null and i.voided_at is null and i.paid_status = 'Lunas'),
  dagg as (
    select d.customer_id, count(*) filter (where d.kind = 'petshop') as n_ps, count(*) filter (where d.kind = 'klinik') as n_kl,
           max((d.ts at time zone 'Asia/Jakarta')::date) filter (where d.groom) as g_terakhir, bool_or(d.groom) as g_ada
      from doc d group by d.customer_id),
  dlast as (select distinct on (d.customer_id) d.customer_id, d.branch_id from doc d order by d.customer_id, d.ts desc, d.kind),
  vo as (select distinct lv.customer_id from public.loyalti_grooming_voucher lv
          where lv.status = 'aktif' and lv.berlaku_sampai >= p_hari
            and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))),
  pt as (select p.customer_id, count(*) as n, (array_agg(p.id order by p.created_at, p.id))[1] as pid, (array_agg(p.name::text order by p.created_at, p.id))[1] as nm
           from public.pets p where coalesce(p.status, '') !~* '\m(mati|meninggal|deceased|pindah|nonaktif|non-aktif|tidak aktif|hilang)\M' group by p.customer_id),
  base as (
    select c.id, coalesce(k.stempel, 0) as stempel, k.mulai,
           greatest(st.ambang - 1 - coalesce(k.bebas, 0), 0) as menuju,
           (coalesce(k.bebas, 0) >= st.ambang - 1 or vo.customer_id is not null) as berhak,
           (k.customer_id is not null or coalesce(da.g_ada, false)) as pernah,
           greatest(da.g_terakhir, k.terakhir) as terakhir,
           coalesce(da.n_ps, 0) as n_ps, coalesce(da.n_kl, 0) as n_kl, (coalesce(da.n_ps, 0) + coalesce(da.n_kl, 0) > 0) as aktif,
           dl.branch_id as cabang_id, case when pt.n = 1 then pt.pid end as pid, case when pt.n = 1 then pt.nm end as nm
      from public.customers c cross join st
      left join kartu k on k.customer_id = c.id left join dagg da on da.customer_id = c.id left join dlast dl on dl.customer_id = c.id
      left join pt on pt.customer_id = c.id left join vo on vo.customer_id = c.id
     where c.hidden_at is null and c.id <> '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid and dl.branch_id is not null),
  seg as (
    select b.*, case
             when b.berhak then 'G1'
             when b.stempel > 0 and b.menuju = 1 then 'G2'
             when b.stempel > 0 and b.menuju = 2 then 'G3'
             when b.pernah and b.terakhir is not null and p_hari - b.terakhir >= v_g5a and p_hari - b.terakhir < v_g5b then 'G5a'
             when b.stempel > 0 and b.menuju = 3 then 'G4'
             when b.pernah and b.terakhir is not null and p_hari - b.terakhir between v_g5b and v_g5max then 'G5b'
             when b.aktif and not b.pernah and b.n_ps >= v_g6 then 'G6'
             when b.aktif and not b.pernah and b.n_kl >= 1 then 'G8'
           end as kode
      from base b)
  select s.id, s.kode, s.cabang_id, s.pid, s.nm,
         jsonb_build_object('stempel', s.stempel, 'sisa', case when s.berhak then 0 else s.menuju end, 'berhak', s.berhak, 'terakhir_grooming', s.terakhir,
                            'n_hari', case when s.terakhir is null then null else p_hari - s.terakhir end, 'nota_petshop', s.n_ps, 'nota_klinik', s.n_kl),
         p_hari, false
    from seg s where s.kode is not null;
end $fn$;

-- Vaksin: V1/V1b = jadwal dokter (follow_ups jenis Vaksin, Menunggu). V2/V3 = PERKIRAAN dari invoice vaksin; mati selama interval belum ditetapkan (aturan NULL).
create function clinic_private.fu_kand_vaksin(p_hari date)
returns table(customer_id uuid, segmen text, cabang_id uuid, pet_id uuid, hewan text, alasan jsonb, jatuh_tempo date, perkiraan boolean)
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare v_lewat integer := coalesce(clinic_private.fu_aturan('v1_lewat_maks_hari'), 60);
        v_boost numeric := clinic_private.fu_aturan('vaksin_booster_hari'); v_lmin numeric := clinic_private.fu_aturan('vaksin_lanjutan_min_hari'); v_lmax numeric := clinic_private.fu_aturan('vaksin_lanjutan_maks_hari');
begin
  return query
  -- V1 / V1b: jadwal dokter; satu pelanggan = jadwal terdekat
  select x.customer_id, case when x.tanggal <= p_hari + 14 then 'V1' else 'V1b' end, x.cabang_id, x.pet_id, x.hewan,
         jsonb_build_object('tanggal', x.tanggal, 'hari_ke_jadwal', x.tanggal - p_hari, 'sumber', 'jadwal dokter'), x.tanggal, false
    from (select distinct on (f.customer_id) f.customer_id, coalesce(f.branch_id, vv.branch_id) as cabang_id, f.pet_id, (select p.name::text from public.pets p where p.id = f.pet_id) as hewan, f.tanggal
            from public.follow_ups f left join public.visits vv on vv.id = f.visit_id
           where f.jenis = 'Vaksin' and f.status = 'Menunggu' and f.customer_id is not null and coalesce(f.branch_id, vv.branch_id) is not null
             and f.tanggal between p_hari - v_lewat and p_hari + 30
           order by f.customer_id, f.tanggal, f.created_at) x
  union all
  select y.customer_id, y.kode, y.cabang_id, y.pet_id, y.hewan,
         jsonb_build_object('terakhir_vaksin', y.terakhir, 'jatuh_tempo', y.tempo, 'hari_ke_jatuh_tempo', y.tempo - p_hari, 'bulan_tahun', to_char(y.terakhir, 'MM/YYYY'), 'perkiraan', true), y.tempo, true
    from (
      with vk as (
        select v.customer_id, v.pet_id, (array_agg(v.branch_id order by coalesce(i.paid_at, i.created_at) desc))[1] as cabang_id,
               max((coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date) as terakhir,
               count(distinct (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date) as n
          from public.invoice_items ii join public.invoices i on i.id = ii.invoice_id and i.voided_at is null and i.paid_status = 'Lunas'
          join public.visits v on v.id = i.visit_id and v.archived_at is null
         where v.customer_id is not null and v.pet_id is not null and v.branch_id is not null and ii.deskripsi ~* '(vaksin|vaccin)'
         group by v.customer_id, v.pet_id),
      k2 as (
        select vk.*, (select p.name::text from public.pets p where p.id = vk.pet_id) as hewan,
               case when v_boost is not null then vk.terakhir + v_boost::integer end as tempo,
               case when v_boost is not null and (vk.terakhir + v_boost::integer) - p_hari between -30 and 14 then 'V2a'
                    when v_boost is not null and (vk.terakhir + v_boost::integer) - p_hari between 15 and 30 then 'V2b'
                    when v_boost is not null and (vk.terakhir + v_boost::integer) - p_hari between -60 and -31 then 'V2c'
                    when v_lmin is not null and v_lmax is not null and vk.n = 1 and p_hari - vk.terakhir between v_lmin::integer and v_lmax::integer then 'V3' end as kode
          from vk)
      select distinct on (k2.customer_id) k2.customer_id, k2.kode, k2.cabang_id, k2.pet_id, k2.hewan, k2.terakhir, case when k2.kode = 'V3' then p_hari else k2.tempo end as tempo
        from k2 where k2.kode is not null order by k2.customer_id, case k2.kode when 'V3' then 1 when 'V2a' then 2 when 'V2b' then 3 else 4 end, k2.terakhir) y;
end $fn$;

-- Petshop: C4 pembeli baru, C1 langganan berhenti, C3 Feeder Club (mati sampai syarat ditetapkan).
create function clinic_private.fu_kand_petshop(p_hari date)
returns table(customer_id uuid, segmen text, cabang_id uuid, pet_id uuid, hewan text, alasan jsonb, jatuh_tempo date, perkiraan boolean)
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare v_c4a integer := coalesce(clinic_private.fu_aturan('c4_min_hari'), 14); v_c4b integer := coalesce(clinic_private.fu_aturan('c4_maks_hari'), 45);
        v_c1a integer := coalesce(clinic_private.fu_aturan('c1_min_hari'), 21); v_c1b integer := coalesce(clinic_private.fu_aturan('c1_maks_hari'), 120); v_c1n integer := coalesce(clinic_private.fu_aturan('c1_min_nota'), 2);
        v_fq numeric := clinic_private.fu_aturan('feeder_min_qty'); v_fp text := (select a.teks from public.followup_aturan a where a.kunci = 'feeder_pola_nama'); v_fh integer := coalesce(clinic_private.fu_aturan('feeder_hari'), 90);
begin
  return query
  with ps as (
    select s.customer_id, count(*) as n, min(s.payments_finalized_at) as pertama, max(s.payments_finalized_at) as terakhir,
           (array_agg(s.branch_id order by s.payments_finalized_at desc))[1] as cabang_id
      from public.sales s where s.customer_id is not null and s.voided_at is null and s.payments_finalized_at is not null and s.branch_id is not null group by s.customer_id),
  kl as (select distinct v.customer_id from public.visits v where v.customer_id is not null and v.archived_at is null),
  pt as (select p.customer_id, count(*) as n, (array_agg(p.id order by p.created_at, p.id))[1] as pid, (array_agg(p.name::text order by p.created_at, p.id))[1] as nm
           from public.pets p where coalesce(p.status, '') !~* '\m(mati|meninggal|deceased|pindah|nonaktif|non-aktif|tidak aktif|hilang)\M' group by p.customer_id)
  select c.id, case when ps.n = 1 then 'C4' else 'C1' end, ps.cabang_id, case when pt.n = 1 then pt.pid end, case when pt.n = 1 then pt.nm end,
         jsonb_build_object('nota_petshop', ps.n, 'terakhir_belanja', (ps.terakhir at time zone 'Asia/Jakarta')::date, 'n_hari', p_hari - (ps.terakhir at time zone 'Asia/Jakarta')::date),
         p_hari, false
    from ps join public.customers c on c.id = ps.customer_id left join pt on pt.customer_id = c.id
   where c.hidden_at is null
     and ((ps.n = 1 and c.imported_at is null and not exists (select 1 from kl where kl.customer_id = c.id) and p_hari - (ps.pertama at time zone 'Asia/Jakarta')::date between v_c4a and v_c4b)
          or (ps.n >= v_c1n and p_hari - (ps.terakhir at time zone 'Asia/Jakarta')::date between v_c1a and v_c1b))
  union all
  select x.customer_id, 'C3', x.cabang_id, null::uuid, null::text, jsonb_build_object('qty_terbesar', x.qty, 'struk', x.sale_id), p_hari, false
    from (select distinct on (s.customer_id) s.customer_id, s.branch_id as cabang_id, s.id as sale_id, sum(si.qty) as qty
            from public.sales s join public.sale_items si on si.sale_id = s.id
           where v_fq is not null and v_fp is not null and btrim(v_fp) <> '' and s.customer_id is not null and s.voided_at is null and s.payments_finalized_at is not null and s.branch_id is not null
             and (s.payments_finalized_at at time zone 'Asia/Jakarta')::date >= p_hari - v_fh and si.nama ~* v_fp
           group by s.customer_id, s.branch_id, s.id having sum(si.qty) >= v_fq
           order by s.customer_id, sum(si.qty) desc, s.id) x;
end $fn$;

-- Gabungan + saringan pelanggan layak + prioritas: satu pelanggan = satu baris (segmen aktif berprioritas teratas).
create function clinic_private.fu_kandidat(p_hari date)
returns table(customer_id uuid, segmen text, cabang_id uuid, pet_id uuid, hewan text, alasan jsonb, jatuh_tempo date, perkiraan boolean, prioritas integer)
language sql stable security definer set search_path = '' as $fn$
  with k as (select * from clinic_private.fu_kand_grooming(p_hari) union all select * from clinic_private.fu_kand_vaksin(p_hari) union all select * from clinic_private.fu_kand_petshop(p_hari))
  select distinct on (k.customer_id) k.customer_id, k.segmen, k.cabang_id, k.pet_id, k.hewan, k.alasan, k.jatuh_tempo, k.perkiraan, s.prioritas
    from k join public.followup_segmen s on s.kode = k.segmen
   where clinic_private.fu_pelanggan_ok(k.customer_id)
   order by k.customer_id, s.prioritas, k.jatuh_tempo
$fn$;

-- ───────────────────────── 5. Aturan kontak + naskah + pelacakan Datang (internal) ─────────────────────────
-- Ada di daftar roster aktif?
create function clinic_private.fu_di_roster() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.followup_petugas fp join public.profiles p on p.id = fp.user_id
                  where fp.user_id = auth.uid() and fp.aktif and p.is_active and p.role in ('ADMIN', 'STAFF', 'DOCTOR')) $$;

-- Pemeriksaan aturan kontak untuk satu kasus. Keluaran jsonb: {boleh, kode, pesan, peringatan}. Dipakai kartu (tombol aktif/mati) DAN pencatatan kontak (penegakan sebenarnya).
create function clinic_private.fu_cek(p_kasus uuid, p_saluran text, p_jenis text, p_waktu timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare k public.followup_kasus; s public.followup_setting; v_izin text; v_last timestamptz; v_n integer; v_jam integer; v_per text := null;
begin
  select * into k from public.followup_kasus where id = p_kasus;
  if not found then return jsonb_build_object('boleh', false, 'kode', 'FU_KASUS_TIDAK_ADA', 'pesan', 'Kasus tidak ditemukan.'); end if;
  select * into s from public.followup_setting where id = 1;
  if k.status not in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji') then
    return jsonb_build_object('boleh', false, 'kode', 'FU_KASUS_TUTUP', 'pesan', 'Kasus sudah ' || k.status || ': tidak dihubungi lagi.'); end if;
  if k.is_kontrol then
    return jsonb_build_object('boleh', false, 'kode', 'FU_KONTROL', 'pesan', 'Pelanggan ini kelompok kontrol pengukuran: tidak boleh dihubungi selama pilot.'); end if;
  select z.status into v_izin from public.followup_izin z where z.customer_id = k.customer_id;
  if v_izin = 'stop' then
    return jsonb_build_object('boleh', false, 'kode', 'FU_STOP', 'pesan', 'Pelanggan ini membalas STOP: tidak pernah dihubungi lagi.'); end if;
  if s.izin_wajib and coalesce(v_izin, 'belum_ada') <> 'izin' then
    return jsonb_build_object('boleh', false, 'kode', 'FU_IZIN_WAJIB', 'pesan', 'Aturan Owner: hanya pelanggan yang sudah memberi izin yang boleh dihubungi.'); end if;
  if not clinic_private.fu_pelanggan_ok(k.customer_id) then
    return jsonb_build_object('boleh', false, 'kode', 'FU_PELANGGAN', 'pesan', 'Pelanggan tidak layak dihubungi sekarang (nomor tidak sah, ada komplain terbuka, atau data disembunyikan).'); end if;
  if p_saluran = 'api_wa' and not s.api_wa_aktif then
    return jsonb_build_object('boleh', false, 'kode', 'FU_API_BELUM_AKTIF', 'pesan', 'Pengiriman WhatsApp belum aktif (menunggu pengirim resmi). Gunakan Buka WhatsApp manual.'); end if;
  if p_jenis = 'kontak' then
    select max(c.waktu) into v_last from public.followup_kontak c where c.customer_id = k.customer_id and c.jenis = 'kontak' and c.waktu <= p_waktu;
    if v_last is not null and p_waktu - v_last < make_interval(days => s.jeda_hari) then
      return jsonb_build_object('boleh', false, 'kode', 'FU_JEDA', 'pesan', format('Pelanggan ini sudah dihubungi %s. Jeda minimal %s hari antar kontak.', to_char(v_last at time zone 'Asia/Jakarta', 'DD-MM-YYYY HH24:MI'), s.jeda_hari)); end if;
    select count(*) into v_n from public.followup_kontak c where c.customer_id = k.customer_id and c.jenis = 'kontak' and c.waktu > p_waktu - interval '30 days' and c.waktu <= p_waktu;
    if v_n >= s.maks_per_30_hari then
      return jsonb_build_object('boleh', false, 'kode', 'FU_MAKS_30_HARI', 'pesan', format('Pelanggan ini sudah dihubungi %s kali dalam 30 hari (batas %s).', v_n, s.maks_per_30_hari)); end if;
    v_jam := extract(hour from p_waktu at time zone 'Asia/Jakarta')::integer;
    if v_jam < s.jam_mulai or v_jam >= s.jam_selesai then
      if p_saluran = 'api_wa' then
        return jsonb_build_object('boleh', false, 'kode', 'FU_JAM', 'pesan', format('Pengiriman otomatis hanya jam %s:00-%s:00 WIB.', lpad(s.jam_mulai::text, 2, '0'), lpad(s.jam_selesai::text, 2, '0'))); end if;
      v_per := format('Di luar jam kirim yang disarankan (%s:00-%s:00 WIB). Sebaiknya tunggu jam kerja.', lpad(s.jam_mulai::text, 2, '0'), lpad(s.jam_selesai::text, 2, '0'));
    end if;
  end if;
  return jsonb_build_object('boleh', true, 'kode', null, 'pesan', null, 'peringatan', v_per);
end $fn$;

-- Pengisi variabel naskah (satu tempat dipakai kartu, pratinjau, dan halaman lama). Variabel yang tidak punya nilai diganti kata biasa yang wajar, bukan dibiarkan kosong.
create function clinic_private.fu_render(p_teks text, p_nama text, p_hewan text, p_cabang text, p_alamat text, p_telepon text, p_alasan jsonb, p_tanggal date, p_petugas text) returns text
language plpgsql stable security definer set search_path = '' as $fn$
declare v text := p_teks; v_promo text := (select nullif(btrim(a.teks), '') from public.followup_aturan a where a.kunci = 'promo_teks');
begin
  v := replace(v, '{nama_pelanggan}', coalesce(nullif(btrim(p_nama), ''), 'Kakak'));
  v := replace(v, '{nama}', coalesce(nullif(btrim(p_nama), ''), 'Kakak'));
  v := replace(v, '{nama_hewan}', coalesce(nullif(btrim(p_hewan), ''), 'anabulnya'));
  v := replace(v, '{cabang}', coalesce(nullif(btrim(p_cabang), ''), 'kami'));
  v := replace(v, '{alamat}', coalesce(nullif(btrim(p_alamat), ''), 'cabang kami'));
  v := replace(v, '{telepon}', coalesce(nullif(btrim(p_telepon), ''), 'kami'));
  v := replace(v, '{jumlah_stempel}', coalesce(p_alasan ->> 'stempel', '-'));
  v := replace(v, '{sisa}', coalesce(p_alasan ->> 'sisa', '-'));
  v := replace(v, '{n_hari}', coalesce(p_alasan ->> 'n_hari', 'beberapa'));
  v := replace(v, '{tanggal}', coalesce(to_char(p_tanggal, 'DD-MM-YYYY'), '-'));
  v := replace(v, '{bulan_tahun}', coalesce(p_alasan ->> 'bulan_tahun', '-'));
  v := replace(v, '{petugas}', coalesce(nullif(btrim(p_petugas), ''), 'tim kami'));
  v := replace(v, '{promo}', coalesce(v_promo, ''));
  return btrim(regexp_replace(v, ' {2,}', ' ', 'g'));
end $fn$;

-- Naskah siap salin untuk satu kasus.
create function clinic_private.fu_naskah(p_kasus uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare k public.followup_kasus; t public.followup_template; b public.branches; v_nm text;
begin
  select * into k from public.followup_kasus where id = p_kasus;
  if not found then return null; end if;
  select t2.* into t from public.followup_template t2 join public.followup_segmen s on s.template_kode = t2.kode where s.kode = k.segmen;
  if not found or not t.aktif then return jsonb_build_object('kode', t.kode, 'teks', null, 'aktif', false); end if;
  select * into b from public.branches where id = k.cabang_id;
  select btrim(c.name) into v_nm from public.customers c where c.id = k.customer_id;
  return jsonb_build_object('kode', t.kode, 'aktif', true, 'catatan', t.catatan,
    'teks', clinic_private.fu_render(t.teks, v_nm, k.hewan, b.name, b.alamat, b.telepon, k.alasan, coalesce(nullif(k.alasan ->> 'tanggal', '')::date, k.jatuh_tempo),
                                      (select p.full_name from public.profiles p where p.id = auth.uid())));
end $fn$;

-- Datang + Ulang untuk satu pelanggan dari titik waktu tertentu: dokumen lunas PERTAMA setelah titik itu dalam jendela; Ulang = dokumen lunas lain pada tanggal WIB berikutnya dalam 30 hari.
create function clinic_private.fu_datang_kasus(p_cust uuid, p_anchor timestamptz, p_jendela integer) returns table(datang_at timestamptz, dok_jenis text, dok uuid, total numeric, ulang_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select f.waktu, f.jenis, f.dok, f.total,
         (select min(x.waktu) from clinic_private.fu_dok_setelah(p_cust, f.waktu, f.waktu + interval '30 days') x where (x.waktu at time zone 'Asia/Jakarta')::date > (f.waktu at time zone 'Asia/Jakarta')::date)
    from clinic_private.fu_dok_setelah(p_cust, p_anchor, p_anchor + make_interval(days => p_jendela)) f
   order by f.waktu, f.dok limit 1 $$;

-- Pintu gerbang bersama (semua fungsi publik): Admin Online ditolak, pemanggil dikenal, tingkat akses dihitung.
create function clinic_private.fu_gerbang(p_butuh text[]) returns text language plpgsql stable security definer set search_path = '' as $fn$
declare v_level text;
begin
  perform admin_online_private.deny_admin_online();
  v_level := clinic_private.fu_level();
  if auth.uid() is null or v_level is null or not (v_level = any (p_butuh)) then
    raise exception 'FU_AKSES: fitur Follow-up Pipeline hanya untuk Owner, Admin Umum, atau petugas follow-up yang terdaftar' using errcode = '42501';
  end if;
  return v_level;
end $fn$;

create function clinic_private.fu_wajib_aktif() returns void language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not coalesce((select aktif from public.followup_setting where id = 1), false) then
    raise exception 'FU_NONAKTIF: Pipeline Follow-up belum diaktifkan oleh Owner' using errcode = 'P0001'; end if;
end $fn$;

-- Pemanggil boleh membuka kasus ini? (cabang) dan boleh melihat NOMOR PENUH? (Owner/Admin Umum, atau petugas terdaftar yang ditugaskan pada kasus itu).
create function clinic_private.fu_boleh_cabang(p_cabang uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select clinic_private.fu_level() in ('owner', 'admin_umum', 'admin_pusat') or (clinic_private.fu_level() = 'petugas' and public.user_can_access_branch(p_cabang)) $$;
create function clinic_private.fu_nomor_penuh(p_kasus uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select clinic_private.fu_level() in ('owner', 'admin_umum')
      or exists (select 1 from public.followup_kasus k where k.id = p_kasus and k.ditugaskan_ke = auth.uid() and not k.is_kontrol and clinic_private.fu_di_roster() and public.user_can_access_branch(k.cabang_id)) $$;
-- Boleh MENGERJAKAN (mencatat kontak) kasus ini: Owner/Admin Umum, atau petugas terdaftar yang ditugaskan di cabang yang boleh diaksesnya.
create function clinic_private.fu_boleh_kerja(p_kasus uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select clinic_private.fu_nomor_penuh(p_kasus) $$;

-- Pemeliharaan status turunan: izin STOP menutup kasus terbuka milik pelanggan itu.
create function clinic_private.fu_tutup_karena_stop(p_cust uuid, p_kecuali uuid) returns integer language plpgsql volatile security definer set search_path = '' as $fn$
declare v_n integer;
begin
  update public.followup_kasus k set status = 'Ditolak', ditutup_alasan = 'stop', tunda_sampai = null
   where k.customer_id = p_cust and k.id is distinct from p_kecuali and k.status in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji');
  get diagnostics v_n = row_count;
  return v_n;
end $fn$;

create function clinic_private.fu_set_izin(p_cust uuid, p_status text, p_sumber text, p_catatan text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_lama text; v_ditutup integer := 0;
begin
  select z.status into v_lama from public.followup_izin z where z.customer_id = p_cust for update;
  if v_lama is not distinct from p_status then return jsonb_build_object('ok', true, 'tidak_berubah', true, 'status', p_status); end if;
  if v_lama = 'stop' then raise exception 'FU_STOP_PERMANEN: pelanggan yang membalas STOP tidak pernah dihubungi lagi; status STOP tidak bisa diubah.' using errcode = 'P0001'; end if;
  insert into public.followup_izin(customer_id, status, sumber, oleh, waktu) values (p_cust, p_status, p_sumber, auth.uid(), now())
    on conflict (customer_id) do update set status = excluded.status, sumber = excluded.sumber, oleh = excluded.oleh, waktu = excluded.waktu;
  insert into public.followup_izin_log(customer_id, status_lama, status_baru, sumber, catatan, oleh) values (p_cust, v_lama, p_status, p_sumber, nullif(btrim(coalesce(p_catatan, '')), ''), auth.uid());
  if p_status = 'stop' then v_ditutup := clinic_private.fu_tutup_karena_stop(p_cust, null); end if;
  perform clinic_private.fu_audit('atur_izin', null, p_cust, null, jsonb_build_object('lama', v_lama, 'baru', p_status, 'sumber', p_sumber, 'kasus_ditutup', v_ditutup));
  return jsonb_build_object('ok', true, 'tidak_berubah', false, 'status', p_status, 'kasus_ditutup', v_ditutup);
end $fn$;

revoke all on function clinic_private.fu_hari(), clinic_private.fu_mask(text), clinic_private.fu_peran(), clinic_private.fu_level(), clinic_private.fu_user_cabang(uuid, uuid),
  clinic_private.fu_audit(text, uuid, uuid, uuid, jsonb), clinic_private.fu_aturan(text), clinic_private.fu_pelanggan_ok(uuid), clinic_private.fu_dok_setelah(uuid, timestamptz, timestamptz),
  clinic_private.fu_kand_grooming(date), clinic_private.fu_kand_vaksin(date), clinic_private.fu_kand_petshop(date), clinic_private.fu_kandidat(date), clinic_private.fu_di_roster(),
  clinic_private.fu_cek(uuid, text, text, timestamptz), clinic_private.fu_render(text, text, text, text, text, text, jsonb, date, text), clinic_private.fu_naskah(uuid), clinic_private.fu_datang_kasus(uuid, timestamptz, integer), clinic_private.fu_gerbang(text[]),
  clinic_private.fu_wajib_aktif(), clinic_private.fu_boleh_cabang(uuid), clinic_private.fu_nomor_penuh(uuid), clinic_private.fu_boleh_kerja(uuid),
  clinic_private.fu_tutup_karena_stop(uuid, uuid), clinic_private.fu_set_izin(uuid, text, text, text) from public, anon, authenticated, service_role;

-- ───────────────────────── 6. Fungsi publik: status, konfigurasi (Owner), pembuatan kasus, penugasan ─────────────────────────
create function public.followup_status() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_level text; s public.followup_setting;
begin
  perform admin_online_private.deny_admin_online();
  v_level := clinic_private.fu_level();
  select * into s from public.followup_setting where id = 1;
  return jsonb_build_object('aktif', coalesce(s.aktif, false), 'level', v_level, 'peran', clinic_private.fu_peran(), 'api_wa_aktif', coalesce(s.api_wa_aktif, false),
    'izin_wajib', coalesce(s.izin_wajib, false), 'boleh_kelola', v_level in ('owner', 'admin_umum'), 'boleh_ringkasan', v_level in ('owner', 'admin_umum', 'admin_pusat'),
    'boleh_edit_naskah', v_level in ('owner', 'admin_umum'), 'nomor_penuh_semua', v_level in ('owner', 'admin_umum'), 'hari', clinic_private.fu_hari(),
    'jam_mulai', s.jam_mulai, 'jam_selesai', s.jam_selesai, 'jeda_hari', s.jeda_hari, 'maks_per_30_hari', s.maks_per_30_hari, 'kontrol_persen', s.kontrol_persen);
end $fn$;

create function public.followup_atur(p_aktif boolean default null, p_izin_wajib boolean default null) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare s public.followup_setting;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner']);
  select * into s from public.followup_setting where id = 1 for update;
  update public.followup_setting set aktif = coalesce(p_aktif, aktif), izin_wajib = coalesce(p_izin_wajib, izin_wajib), diubah_oleh = auth.uid(), diubah_pada = now() where id = 1;
  perform clinic_private.fu_audit('atur_setelan', null, null, null, jsonb_build_object('aktif_lama', s.aktif, 'aktif_baru', coalesce(p_aktif, s.aktif), 'izin_wajib_lama', s.izin_wajib, 'izin_wajib_baru', coalesce(p_izin_wajib, s.izin_wajib)));
  return public.followup_status();
end $fn$;

create function public.followup_konfigurasi() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);
  return jsonb_build_object(
    'setelan', (select to_jsonb(s) - 'diubah_oleh' from public.followup_setting s where s.id = 1),
    'aturan', (select coalesce(jsonb_agg(jsonb_build_object('kunci', a.kunci, 'nilai', a.nilai, 'teks', a.teks, 'satuan', a.satuan, 'catatan', a.catatan, 'ditetapkan', (a.nilai is not null or a.teks is not null)) order by a.kunci), '[]'::jsonb) from public.followup_aturan a),
    'segmen', (select coalesce(jsonb_agg(jsonb_build_object('kode', s.kode, 'nama', s.nama, 'tujuan', s.tujuan, 'prioritas', s.prioritas, 'kontrol_boleh', s.kontrol_boleh, 'perkiraan', s.perkiraan, 'template_kode', s.template_kode, 'deskripsi', s.deskripsi) order by s.prioritas), '[]'::jsonb) from public.followup_segmen s),
    'cabang', (select coalesce(jsonb_agg(jsonb_build_object('cabang_id', c.cabang_id, 'nama', b.name, 'kode', b.code, 'situs', c.situs, 'aktif', c.aktif, 'kontrol', c.kontrol) order by c.situs, b.code), '[]'::jsonb) from public.followup_cabang c join public.branches b on b.id = c.cabang_id),
    'petugas', (select coalesce(jsonb_agg(jsonb_build_object('user_id', fp.user_id, 'nama', p.full_name, 'peran', p.role, 'aktif', fp.aktif, 'catatan', fp.catatan,
                  'cabang', (select coalesce(jsonb_agg(b.code order by b.code), '[]'::jsonb) from public.user_branches ub join public.branches b on b.id = ub.branch_id where ub.user_id = fp.user_id)) order by p.full_name), '[]'::jsonb)
                  from public.followup_petugas fp join public.profiles p on p.id = fp.user_id),
    'template', (select coalesce(jsonb_agg(jsonb_build_object('kode', t.kode, 'judul', t.judul, 'segmen', t.segmen, 'teks', t.teks, 'catatan', t.catatan, 'aktif', t.aktif, 'versi', t.versi, 'diubah_pada', t.diubah_pada) order by t.kode), '[]'::jsonb) from public.followup_template t),
    'variabel', jsonb_build_array('{nama}', '{nama_pelanggan}', '{nama_hewan}', '{cabang}', '{alamat}', '{telepon}', '{jumlah_stempel}', '{sisa}', '{n_hari}', '{tanggal}', '{bulan_tahun}', '{petugas}', '{promo}'),
    'calon_petugas', (select coalesce(jsonb_agg(jsonb_build_object('user_id', p.id, 'nama', p.full_name, 'peran', p.role,
                  'cabang', (select coalesce(jsonb_agg(b.code order by b.code), '[]'::jsonb) from public.user_branches ub join public.branches b on b.id = ub.branch_id where ub.user_id = p.id)) order by p.full_name), '[]'::jsonb)
                  from public.profiles p where p.is_active and p.role in ('ADMIN', 'STAFF', 'DOCTOR') and not exists (select 1 from public.followup_petugas fp where fp.user_id = p.id)));
end $fn$;

create function public.followup_petugas_atur(p_user uuid, p_aktif boolean, p_catatan text default null) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_role text;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);
  select p.role::text into v_role from public.profiles p where p.id = p_user and p.is_active;
  if v_role is null or v_role not in ('ADMIN', 'STAFF', 'DOCTOR') then
    raise exception 'FU_PETUGAS: hanya akun aktif berperan Admin, Staff, atau Dokter yang bisa menjadi petugas follow-up (Finance dan Admin Online tidak)' using errcode = 'P0001'; end if;
  if p_aktif is null then raise exception 'FU_PARAM: aktif wajib diisi' using errcode = 'P0001'; end if;
  insert into public.followup_petugas(user_id, aktif, catatan, ditambah_oleh) values (p_user, p_aktif, nullif(btrim(coalesce(p_catatan, '')), ''), auth.uid())
    on conflict (user_id) do update set aktif = excluded.aktif, catatan = coalesce(excluded.catatan, public.followup_petugas.catatan), diubah_pada = now();
  perform clinic_private.fu_audit('atur_petugas', null, null, null, jsonb_build_object('user_id', p_user, 'aktif', p_aktif, 'peran', v_role));
  return jsonb_build_object('ok', true);
end $fn$;

create function public.followup_cabang_atur(p_cabang uuid, p_aktif boolean, p_situs text default null, p_kontrol boolean default null) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner']);
  if not exists (select 1 from public.branches b where b.id = p_cabang and b.is_active) then raise exception 'FU_PARAM: cabang tidak ditemukan atau tidak aktif' using errcode = 'P0001'; end if;
  if p_aktif is null then raise exception 'FU_PARAM: aktif wajib diisi' using errcode = 'P0001'; end if;
  insert into public.followup_cabang(cabang_id, situs, aktif, kontrol, diubah_oleh) values (p_cabang, coalesce(nullif(btrim(coalesce(p_situs, '')), ''), (select b.name from public.branches b where b.id = p_cabang)), p_aktif, coalesce(p_kontrol, true), auth.uid())
    on conflict (cabang_id) do update set aktif = excluded.aktif, situs = case when nullif(btrim(coalesce(p_situs, '')), '') is null then public.followup_cabang.situs else excluded.situs end,
      kontrol = coalesce(p_kontrol, public.followup_cabang.kontrol), diubah_oleh = auth.uid(), diubah_pada = now();
  perform clinic_private.fu_audit('atur_cabang', null, null, p_cabang, jsonb_build_object('aktif', p_aktif, 'kontrol', p_kontrol));
  return jsonb_build_object('ok', true);
end $fn$;

create function public.followup_aturan_set(p_kunci text, p_nilai numeric default null, p_teks text default null) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare a public.followup_aturan;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner']);
  select * into a from public.followup_aturan where kunci = p_kunci for update;
  if not found then raise exception 'FU_PARAM: aturan % tidak dikenal', p_kunci using errcode = 'P0001'; end if;
  if p_nilai is not null and (p_nilai < 0 or p_nilai > 100000) then raise exception 'FU_PARAM: nilai harus 0 sampai 100000' using errcode = 'P0001'; end if;
  if p_teks is not null and length(p_teks) > 200 then raise exception 'FU_PARAM: teks terlalu panjang (maks 200)' using errcode = 'P0001'; end if;
  if p_kunci = 'feeder_pola_nama' and p_teks is not null then
    begin perform 'x' ~* p_teks; exception when others then raise exception 'FU_PARAM: pola nama bukan ekspresi reguler yang sah' using errcode = 'P0001'; end;
  end if;
  if (a.satuan = 'teks') <> (p_nilai is null) and (p_nilai is not null or p_teks is not null) then raise exception 'FU_PARAM: aturan % memakai %', p_kunci, case when a.satuan = 'teks' then 'teks' else 'angka' end using errcode = 'P0001'; end if;
  update public.followup_aturan set nilai = p_nilai, teks = p_teks, diubah_oleh = auth.uid(), diubah_pada = now() where kunci = p_kunci;
  perform clinic_private.fu_audit('atur_aturan', null, null, null, jsonb_build_object('kunci', p_kunci, 'lama', coalesce(a.nilai::text, a.teks), 'baru', coalesce(p_nilai::text, p_teks)));
  return jsonb_build_object('ok', true, 'kunci', p_kunci);
end $fn$;

create function public.followup_template_simpan(p_kode text, p_teks text, p_aktif boolean default true) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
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

-- Layar Template pesan (Owner/Admin Umum menyunting; Admin pusat hanya melihat): pratinjau dengan data CONTOH, riwayat versi, dan teks untuk tombol WhatsApp halaman lama.
create function public.followup_template_pratinjau(p_kode text, p_teks text default null, p_cabang uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare t public.followup_template; b public.branches; v_teks text; v_tok text; v_ok text[] := array['{nama}', '{nama_pelanggan}', '{nama_hewan}', '{cabang}', '{alamat}', '{telepon}', '{jumlah_stempel}', '{sisa}', '{n_hari}', '{tanggal}', '{bulan_tahun}', '{petugas}', '{promo}'];
        v_asing text[] := '{}';
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);
  select * into t from public.followup_template where kode = p_kode;
  if not found then raise exception 'FU_PARAM: naskah % tidak dikenal', p_kode using errcode = 'P0001'; end if;
  v_teks := coalesce(p_teks, t.teks);
  if length(v_teks) > 1200 then raise exception 'FU_NASKAH: naskah maks 1200 huruf' using errcode = 'P0001'; end if;
  for v_tok in select m[1] from regexp_matches(v_teks, '(\{[^{}]*\})', 'g') as m loop
    if not (v_tok = any (v_ok)) and not (v_tok = any (v_asing)) then v_asing := v_asing || v_tok::text; end if;
  end loop;
  select * into b from public.branches where id = coalesce(p_cabang, (select fc.cabang_id from public.followup_cabang fc where fc.aktif order by fc.situs limit 1));
  return jsonb_build_object('kode', p_kode, 'contoh', true, 'variabel_asing', to_jsonb(v_asing), 'ada_stop', v_teks ~* 'STOP', 'panjang', length(v_teks),
    'teks', clinic_private.fu_render(v_teks, 'Wulan Juliana', 'Doby', coalesce(b.name, 'Kamo Pets Clinic Contoh'), coalesce(b.alamat, 'Jl. Contoh No. 1'), coalesce(b.telepon, '0251-000000'),
                                      jsonb_build_object('stempel', 4, 'sisa', 2, 'n_hari', 35, 'bulan_tahun', to_char(current_date - 330, 'MM/YYYY')), current_date + 7, (select p.full_name from public.profiles p where p.id = auth.uid())));
end $fn$;

create function public.followup_template_riwayat_daftar(p_kode text) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);
  if not exists (select 1 from public.followup_template t where t.kode = p_kode) then raise exception 'FU_PARAM: naskah % tidak dikenal', p_kode using errcode = 'P0001'; end if;
  return jsonb_build_object('kode', p_kode, 'baris', coalesce((select jsonb_agg(jsonb_build_object('versi', r.versi, 'teks', r.teks, 'aktif', r.aktif, 'waktu', r.waktu, 'oleh', (select p.full_name from public.profiles p where p.id = r.oleh)) order by r.versi desc)
    from public.followup_template_riwayat r where r.kode = p_kode), '[]'::jsonb));
end $fn$;

-- Teks untuk tombol WhatsApp halaman LAMA (CRM > Follow up pelanggan). Hak = hak halaman itu (marketing_followup_allowed). Naskah nonaktif tidak dikirim (halaman memakai teks lama sebagai cadangan).
-- Mengembalikan teks MENTAH berikut data cabang; pengisian variabel dikerjakan halaman dengan data barisnya (nama, hewan, cabang, tanggal).
create function public.followup_template_lama() returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or not public.marketing_followup_allowed() then raise exception 'FU_AKSES: hanya pemegang hak Follow up pelanggan' using errcode = '42501'; end if;
  return jsonb_build_object(
    'lama_tidak_balik', (select t.teks from public.followup_template t where t.kode = 'L_LAMA' and t.aktif), 'grooming', (select t.teks from public.followup_template t where t.kode = 'L_GROOMING' and t.aktif),
    'followup_klinik', (select t.teks from public.followup_template t where t.kode = 'L_KLINIK' and t.aktif), 'baru_belum_balik', (select t.teks from public.followup_template t where t.kode = 'L_BARU' and t.aktif),
    'promo', (select nullif(btrim(a.teks), '') from public.followup_aturan a where a.kunci = 'promo_teks'),
    'cabang', (select coalesce(jsonb_object_agg(b.id::text, jsonb_build_object('nama', b.name, 'alamat', b.alamat, 'telepon', b.telepon)), '{}'::jsonb) from public.branches b where b.is_active));
end $fn$;

-- Calon kasus untuk satu cabang (sesudah prioritas, saringan kasus terbuka/tunda/izin, dan batas jumlah). Dipakai uji-coba dan pembuatan asli (hasil sama).
create function clinic_private.fu_pilih(p_segmen text, p_cabang uuid, p_maks integer)
returns table(customer_id uuid, segmen text, cabang_id uuid, pet_id uuid, hewan text, alasan jsonb, perkiraan boolean, jatuh_tempo date, prioritas integer, is_kontrol boolean, kandidat_cabang bigint)
language plpgsql stable security definer set search_path = '' as $fn$
#variable_conflict use_column
declare s public.followup_setting; v_hari date := clinic_private.fu_hari();
begin
  select * into s from public.followup_setting where id = 1;
  return query
  with kand as (
    select c.customer_id, c.segmen, c.cabang_id, c.pet_id, c.hewan, c.alasan, c.perkiraan, c.jatuh_tempo, c.prioritas,
           (g.kontrol_boleh and fc.kontrol and s.kontrol_persen > 0 and (((hashtextextended(c.customer_id::text || s.kontrol_seed, 0) % 100) + 100) % 100) < s.kontrol_persen) as is_kontrol
      from clinic_private.fu_kandidat(v_hari) c
      join public.followup_segmen g on g.kode = c.segmen
      join public.followup_cabang fc on fc.cabang_id = c.cabang_id and fc.aktif
     where c.cabang_id = p_cabang and (p_segmen is null or c.segmen = p_segmen)),
  layak as (
    select k.* from kand k
     where not exists (select 1 from public.followup_kasus x join public.followup_segmen xg on xg.kode = x.segmen
                        where x.customer_id = k.customer_id
                          and (x.tunda_sampai > v_hari
                               or (x.status in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji')
                                   -- kasus terbuka yang belum disentuh sama sekali dan berprioritas LEBIH RENDAH dari kandidat baru boleh digantikan (satu pelanggan = satu segmen teratas)
                                   and not (x.status = 'Terdeteksi' and x.ditugaskan_ke is null and x.jumlah_kontak = 0 and xg.prioritas > k.prioritas))))
       and (not s.izin_wajib or exists (select 1 from public.followup_izin z where z.customer_id = k.customer_id and z.status = 'izin')))
  select l.customer_id, l.segmen, l.cabang_id, l.pet_id, l.hewan, l.alasan, l.perkiraan, l.jatuh_tempo, l.prioritas, l.is_kontrol, (select count(*) from kand)
    from layak l order by l.prioritas, l.jatuh_tempo, l.customer_id limit p_maks;
end $fn$;
revoke all on function clinic_private.fu_pilih(text, uuid, integer) from public, anon, authenticated, service_role;

-- Buat kasus dari segmen untuk SATU cabang (Owner/Admin Umum). Idempotent: pelanggan yang sudah punya kasus terbuka, masih ditunda, atau STOP dilewati; panggilan kedua membuat 0.
-- Kelompok kontrol: hash tetap (pelanggan + seed tersimpan) < kontrol_persen, hanya segmen besar (kontrol_boleh) dan cabang berkontrol; kasus kontrol tidak pernah ditugaskan/dihubungi.
create function public.followup_buat_kasus(p_segmen text default null, p_cabang uuid default null, p_maks integer default 500, p_uji boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = '' set statement_timeout = '120s' as $fn$
declare v_gel text; v_per jsonb; v_dibuat bigint; v_kontrol bigint; v_kand bigint; v_pil jsonb; v_ganti bigint;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);
  perform clinic_private.fu_wajib_aktif();
  if p_cabang is null or not exists (select 1 from public.followup_cabang fc where fc.cabang_id = p_cabang and fc.aktif) then
    raise exception 'FU_CABANG: cabang harus dipilih dan aktif di daftar cabang pilot' using errcode = 'P0001'; end if;
  if p_segmen is not null and not exists (select 1 from public.followup_segmen g where g.kode = p_segmen) then raise exception 'FU_PARAM: segmen tidak dikenal' using errcode = 'P0001'; end if;
  if p_maks is null or p_maks < 1 or p_maks > 3000 then raise exception 'FU_PARAM: jumlah maksimum 1 sampai 3000' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('followup_buat_kasus'));
  v_gel := to_char(clinic_private.fu_hari(), 'IYYY-"W"IW');
  if p_uji then
    select coalesce(jsonb_object_agg(x.segmen, x.n), '{}'::jsonb), coalesce(sum(x.n), 0), coalesce(sum(x.k), 0), coalesce(max(x.kc), 0) into v_per, v_dibuat, v_kontrol, v_kand
      from (select f.segmen, count(*) n, count(*) filter (where f.is_kontrol) k, max(f.kandidat_cabang) kc from clinic_private.fu_pilih(p_segmen, p_cabang, p_maks) f group by f.segmen) x;
    return jsonb_build_object('uji', true, 'kandidat_cabang', v_kand, 'akan_dibuat', v_dibuat, 'kontrol', v_kontrol, 'per_segmen', v_per);
  end if;
  select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb), coalesce(max(f.kandidat_cabang), 0) into v_pil, v_kand from clinic_private.fu_pilih(p_segmen, p_cabang, p_maks) f;
  -- kasus lama yang belum disentuh dan berprioritas lebih rendah digantikan (ditutup 'diganti_prioritas') sebelum kasus baru dibuat
  update public.followup_kasus x set status = 'Ditutup', ditutup_alasan = 'diganti_prioritas'
    from jsonb_to_recordset(v_pil) as p(customer_id uuid)
   where x.customer_id = p.customer_id and x.status = 'Terdeteksi' and x.ditugaskan_ke is null and x.jumlah_kontak = 0;
  get diagnostics v_ganti = row_count;
  with ins as (
    insert into public.followup_kasus(customer_id, segmen, cabang_id, pet_id, hewan, alasan, perkiraan, status, is_kontrol, jatuh_tempo, gelombang, dibuat_oleh)
      select f.customer_id, f.segmen, f.cabang_id, f.pet_id, f.hewan, f.alasan, f.perkiraan, 'Terdeteksi', f.is_kontrol, f.jatuh_tempo, v_gel, auth.uid()
        from jsonb_to_recordset(v_pil) as f(customer_id uuid, segmen text, cabang_id uuid, pet_id uuid, hewan text, alasan jsonb, perkiraan boolean, jatuh_tempo date, is_kontrol boolean)
      on conflict do nothing returning segmen, is_kontrol)
  select coalesce((select jsonb_object_agg(x.segmen, x.n) from (select i.segmen, count(*) n from ins i group by i.segmen) x), '{}'::jsonb), (select count(*) from ins), (select count(*) from ins where is_kontrol)
    into v_per, v_dibuat, v_kontrol;
  perform clinic_private.fu_audit('buat_kasus', null, null, p_cabang, jsonb_build_object('segmen', p_segmen, 'dibuat', v_dibuat, 'kontrol', v_kontrol, 'diganti', v_ganti, 'gelombang', v_gel));
  return jsonb_build_object('uji', false, 'kandidat_cabang', v_kand, 'dibuat', v_dibuat, 'kontrol', v_kontrol, 'diganti', v_ganti, 'per_segmen', v_per, 'gelombang', v_gel);
end $fn$;

-- Penugasan: Owner/Admin Umum/Admin pusat menugaskan (maks 500 kasus per panggilan) ke petugas terdaftar yang boleh mengakses cabang kasus itu; p_user null = batalkan penugasan.
create function public.followup_tugaskan(p_kasus uuid[], p_user uuid) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_n integer := 0; v_lewat integer := 0; k public.followup_kasus; v_aktif boolean;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);
  perform clinic_private.fu_wajib_aktif();
  if p_kasus is null or cardinality(p_kasus) = 0 or cardinality(p_kasus) > 500 then raise exception 'FU_PARAM: pilih 1 sampai 500 kasus' using errcode = 'P0001'; end if;
  if p_user is not null then
    select fp.aktif and p.is_active and p.role in ('ADMIN', 'STAFF', 'DOCTOR') into v_aktif from public.followup_petugas fp join public.profiles p on p.id = fp.user_id where fp.user_id = p_user;
    if not coalesce(v_aktif, false) then raise exception 'FU_PETUGAS: penerima bukan petugas follow-up aktif' using errcode = 'P0001'; end if;
  end if;
  for k in select * from public.followup_kasus x where x.id = any (p_kasus) order by x.id for update loop
    if k.is_kontrol or k.status not in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji') or (p_user is not null and not clinic_private.fu_user_cabang(p_user, k.cabang_id))
       or (p_user is null and k.jumlah_kontak > 0) then
      v_lewat := v_lewat + 1; continue;
    end if;
    update public.followup_kasus set ditugaskan_ke = p_user, ditugaskan_pada = case when p_user is null then null else now() end,
           status = case when p_user is not null and status = 'Terdeteksi' then 'Ditugaskan' when p_user is null and status = 'Ditugaskan' then 'Terdeteksi' else status end where id = k.id;
    v_n := v_n + 1;
  end loop;
  perform clinic_private.fu_audit('tugaskan', null, null, null, jsonb_build_object('user_id', p_user, 'diminta', cardinality(p_kasus), 'berhasil', v_n, 'dilewati', v_lewat));
  return jsonb_build_object('ok', true, 'berhasil', v_n, 'dilewati', v_lewat);
end $fn$;

-- Petugas mengambil SATU kasus yang belum ditugaskan di cabangnya (satu klik = satu pelanggan).
create function public.followup_ambil(p_kasus uuid) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare k public.followup_kasus;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['petugas', 'admin_pusat']);
  perform clinic_private.fu_wajib_aktif();
  if not clinic_private.fu_di_roster() then raise exception 'FU_AKSES: hanya petugas follow-up terdaftar yang bisa mengambil kasus' using errcode = '42501'; end if;
  select * into k from public.followup_kasus where id = p_kasus for update;
  if not found or k.is_kontrol or not public.user_can_access_branch(k.cabang_id) then raise exception 'FU_AKSES_CABANG: kasus tidak ditemukan di cabang yang boleh Anda akses' using errcode = '42501'; end if;
  if k.ditugaskan_ke = auth.uid() then return jsonb_build_object('ok', true, 'sudah_milik_saya', true); end if;
  if k.ditugaskan_ke is not null then raise exception 'FU_SUDAH_DITUGASKAN: kasus ini sudah dipegang petugas lain' using errcode = 'P0001'; end if;
  if k.status <> 'Terdeteksi' then raise exception 'FU_KASUS_TUTUP: kasus ini sudah % dan tidak bisa diambil', k.status using errcode = 'P0001'; end if;
  update public.followup_kasus set ditugaskan_ke = auth.uid(), ditugaskan_pada = now(), status = 'Ditugaskan' where id = k.id;
  perform clinic_private.fu_audit('ambil_kasus', k.id, k.customer_id, k.cabang_id, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'sudah_milik_saya', false);
end $fn$;

-- ───────────────────────── 7. Daftar kerja, kartu pelanggan, catat kontak ─────────────────────────
-- Daftar kerja (HANYA BACA, nomor selalu tersamar). Petugas: kasus non-kontrol di cabang yang boleh diaksesnya. Owner/Admin Umum/Admin pusat: semua cabang (+ kelompok kontrol bila diminta).
create function public.followup_daftar_kerja(p_cabang uuid default null, p_segmen text default null, p_status text default 'aktif', p_saya boolean default false,
                                             p_kontrol text default 'tanpa', p_halaman integer default 1, p_per integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '60s' as $fn$
declare v_level text; v_manajer boolean; v_hari date := clinic_private.fu_hari(); v_cab uuid[]; v_aktif text[] := array['Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji']; v_kontrol text;
        v_off integer; v_hasil jsonb; s public.followup_setting;
begin
  perform admin_online_private.deny_admin_online();
  v_level := clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat', 'petugas']);
  perform clinic_private.fu_wajib_aktif();
  v_manajer := v_level in ('owner', 'admin_umum', 'admin_pusat');
  if p_status is null or p_status not in ('aktif', 'semua', 'Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji', 'Datang', 'Ulang', 'Ditolak', 'Ditutup') then raise exception 'FU_PARAM: status tidak dikenal' using errcode = 'P0001'; end if;
  if p_kontrol is null or p_kontrol not in ('tanpa', 'saja', 'semua') then raise exception 'FU_PARAM: filter kontrol tidak dikenal' using errcode = 'P0001'; end if;
  if p_segmen is not null and not exists (select 1 from public.followup_segmen g where g.kode = p_segmen) then raise exception 'FU_PARAM: segmen tidak dikenal' using errcode = 'P0001'; end if;
  if p_halaman is null or p_halaman < 1 or p_halaman > 10000 or p_per is null or p_per < 1 or p_per > 100 then raise exception 'FU_PARAM: halaman/jumlah per halaman tidak valid (maks 100)' using errcode = 'P0001'; end if;
  v_kontrol := case when v_manajer then p_kontrol else 'tanpa' end;
  select * into s from public.followup_setting where id = 1;
  select coalesce(array_agg(b.id), '{}') into v_cab from public.branches b where (v_manajer or public.user_can_access_branch(b.id)) and exists (select 1 from public.followup_cabang fc where fc.cabang_id = b.id);
  if p_cabang is not null and not (p_cabang = any (v_cab)) then raise exception 'FU_AKSES_CABANG: cabang itu tidak boleh Anda akses' using errcode = '42501'; end if;
  v_off := (p_halaman - 1) * p_per;
  with f as (
    select k.* from public.followup_kasus k
     where k.cabang_id = any (v_cab) and (p_cabang is null or k.cabang_id = p_cabang) and (p_segmen is null or k.segmen = p_segmen)
       and (case v_kontrol when 'tanpa' then not k.is_kontrol when 'saja' then k.is_kontrol else true end)
       and (not coalesce(p_saya, false) or k.ditugaskan_ke = auth.uid())),
  sel as (select f.* from f where case p_status when 'aktif' then f.status = any (v_aktif) when 'semua' then true else f.status = p_status end),
  hal as (select x.*, row_number() over (order by g.prioritas, x.jatuh_tempo, x.id) as rn from sel x join public.followup_segmen g on g.kode = x.segmen),
  pg as (select h.* from hal h where h.rn > v_off and h.rn <= v_off + p_per)
  select jsonb_build_object(
    'hari', v_hari, 'level', v_level, 'total', (select count(*) from sel),
    'penghitung', jsonb_build_object(
      'terdeteksi', (select count(*) from f where f.status = 'Terdeteksi'), 'ditugaskan', (select count(*) from f where f.status = 'Ditugaskan'),
      'dihubungi', (select count(*) from f where f.status = 'Dihubungi'), 'tertarik_janji', (select count(*) from f where f.status = 'Tertarik/Janji'),
      'datang', (select count(*) from f where f.status = 'Datang'), 'ulang', (select count(*) from f where f.status = 'Ulang'),
      'ditolak', (select count(*) from f where f.status = 'Ditolak'), 'ditutup', (select count(*) from f where f.status = 'Ditutup'),
      'hari_ini', (select count(*) from f where f.status = any (v_aktif) and f.jatuh_tempo <= v_hari), 'milik_saya', (select count(*) from f where f.status = any (v_aktif) and f.ditugaskan_ke = auth.uid())),
    'per_segmen', (select coalesce(jsonb_object_agg(x.segmen, x.n), '{}'::jsonb) from (select f.segmen, count(*) n from f where f.status = any (v_aktif) group by f.segmen) x),
    'baris', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'customer_id', p.customer_id, 'nama', c.name, 'hp', clinic_private.fu_mask(c.phone), 'hewan', p.hewan, 'segmen', p.segmen, 'segmen_nama', g.nama, 'tujuan', g.tujuan, 'perkiraan', p.perkiraan,
        'alasan', p.alasan, 'cabang_id', p.cabang_id, 'cabang', b.name, 'status', p.status,
        'status_efektif', case when p.status in ('Dihubungi', 'Tertarik/Janji') and p.kontak_pertama_at is not null and exists (select 1 from clinic_private.fu_datang_kasus(p.customer_id, p.kontak_pertama_at, s.jendela_datang_hari)) then 'Datang' else p.status end,
        'ditugaskan_ke', p.ditugaskan_ke, 'ditugaskan_nama', (select pr.full_name from public.profiles pr where pr.id = p.ditugaskan_ke), 'milik_saya', coalesce(p.ditugaskan_ke = auth.uid(), false),
        'is_kontrol', case when v_manajer then p.is_kontrol else null end, 'jatuh_tempo', p.jatuh_tempo, 'jumlah_kontak', p.jumlah_kontak, 'kontak_terakhir_at', p.kontak_terakhir_at, 'janji_tanggal', p.janji_tanggal,
        'izin', coalesce((select z.status from public.followup_izin z where z.customer_id = p.customer_id), 'belum_ada'),
        'siap', clinic_private.fu_cek(p.id, 'manual_wa', 'kontak', now())) order by p.rn)
      from pg p join public.customers c on c.id = p.customer_id join public.followup_segmen g on g.kode = p.segmen join public.branches b on b.id = p.cabang_id), '[]'::jsonb))
  into v_hasil;
  return v_hasil;
end $fn$;

-- Buka kartu satu pelanggan: nomor penuh + naskah. Satu-satunya jalan ke nomor lengkap; SETIAP pembukaan tercatat di audit.
-- Nomor lengkap hanya untuk Owner/Admin Umum atau petugas terdaftar yang DITUGASKAN pada kasus itu (cabangnya). Selain itu nomor tersamar.
create function public.followup_buka_kartu(p_kasus uuid) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_level text; k public.followup_kasus; c public.customers; b public.branches; v_penuh boolean; v_naskah jsonb; v_cek jsonb; v_izin text;
begin
  perform admin_online_private.deny_admin_online();
  v_level := clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat', 'petugas']);
  perform clinic_private.fu_wajib_aktif();
  select * into k from public.followup_kasus where id = p_kasus;
  if not found or not clinic_private.fu_boleh_cabang(k.cabang_id) or (k.is_kontrol and v_level not in ('owner', 'admin_umum', 'admin_pusat')) then
    raise exception 'FU_AKSES_CABANG: kasus tidak ditemukan di cabang yang boleh Anda akses' using errcode = '42501'; end if;
  select * into c from public.customers where id = k.customer_id;
  select * into b from public.branches where id = k.cabang_id;
  v_penuh := clinic_private.fu_nomor_penuh(p_kasus);
  v_naskah := clinic_private.fu_naskah(p_kasus);
  v_cek := clinic_private.fu_cek(p_kasus, 'manual_wa', 'kontak', now());
  select z.status into v_izin from public.followup_izin z where z.customer_id = k.customer_id;
  perform clinic_private.fu_audit('buka_kartu', k.id, k.customer_id, k.cabang_id, jsonb_build_object('nomor_penuh', v_penuh, 'segmen', k.segmen));
  return jsonb_build_object(
    'id', k.id, 'customer_id', k.customer_id, 'nama', c.name, 'hp', clinic_private.fu_mask(c.phone), 'nomor_penuh', case when v_penuh then c.phone end,
    'nomor_wa', case when v_penuh then public.marketing_normalisasi_hp(c.phone) end, 'nomor_penuh_boleh', v_penuh,
    'hewan', k.hewan, 'segmen', k.segmen, 'segmen_nama', (select g.nama from public.followup_segmen g where g.kode = k.segmen), 'perkiraan', k.perkiraan, 'alasan', k.alasan,
    'cabang_id', k.cabang_id, 'cabang', b.name, 'alamat', b.alamat, 'telepon_cabang', b.telepon, 'status', k.status, 'is_kontrol', k.is_kontrol,
    'ditugaskan_ke', k.ditugaskan_ke, 'milik_saya', coalesce(k.ditugaskan_ke = auth.uid(), false), 'jatuh_tempo', k.jatuh_tempo, 'jumlah_kontak', k.jumlah_kontak, 'jumlah_tidak_dibalas', k.jumlah_tidak_dibalas,
    'kontak_terakhir_at', k.kontak_terakhir_at, 'janji_tanggal', k.janji_tanggal, 'izin', coalesce(v_izin, 'belum_ada'),
    'naskah', v_naskah ->> 'teks', 'template_kode', v_naskah ->> 'kode', 'naskah_catatan', v_naskah ->> 'catatan', 'siap', v_cek,
    'api_wa_aktif', (select s.api_wa_aktif from public.followup_setting s where s.id = 1),
    'riwayat', (select coalesce(jsonb_agg(jsonb_build_object('waktu', r.waktu, 'jenis', r.jenis, 'saluran', r.saluran, 'hasil', r.hasil, 'catatan', r.catatan, 'oleh', (select p.full_name from public.profiles p where p.id = r.oleh)) order by r.waktu desc), '[]'::jsonb)
                  from (select * from public.followup_kontak x where x.kasus_id = k.id order by x.waktu desc limit 20) r));
end $fn$;

-- Catat aksi ringan di kartu (Salin naskah / Buka WhatsApp) supaya jejak tidak bergantung pada kemauan petugas mencatat hasil.
create function public.followup_catat_aksi(p_kasus uuid, p_aksi text) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare k public.followup_kasus;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat', 'petugas']);
  perform clinic_private.fu_wajib_aktif();
  if p_aksi is null or p_aksi not in ('salin_naskah', 'buka_wa') then raise exception 'FU_PARAM: aksi harus salin_naskah atau buka_wa' using errcode = 'P0001'; end if;
  select * into k from public.followup_kasus where id = p_kasus;
  if not found or not clinic_private.fu_boleh_kerja(p_kasus) then raise exception 'FU_AKSES_CABANG: hanya petugas yang ditugaskan (atau Owner/Admin Umum) yang bisa melakukan ini' using errcode = '42501'; end if;
  perform clinic_private.fu_audit(p_aksi, k.id, k.customer_id, k.cabang_id, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $fn$;

-- Catat hasil kontak. Aturan ditegakkan di sini (bukan hanya di layar): kasus terbuka, bukan kontrol, bukan STOP, izin bila diwajibkan, jeda 7 hari, maks 3 per 30 hari,
-- jam 09-19 WIB (api_wa: ditolak; manual: peringatan), api_wa ditolak selama pengirim belum aktif. 'stop' selalu dicatat. 3x tidak dibalas menutup kasus. Idempotent lewat p_request_key.
create function public.followup_catat_kontak(p_kasus uuid, p_saluran text, p_hasil text, p_jenis text default 'kontak', p_catatan text default null, p_janji date default null,
                                             p_kode_template text default null, p_request_key uuid default gen_random_uuid()) returns jsonb
language plpgsql volatile security definer set search_path = '' as $fn$
declare k public.followup_kasus; s public.followup_setting; v_cek jsonb; v_prior public.followup_kontak; v_kid uuid; v_status text; v_tdb integer; v_tunda date; v_alasan text; v_per text; v_hari date := clinic_private.fu_hari();
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat', 'petugas']);
  perform clinic_private.fu_wajib_aktif();
  if p_request_key is null then raise exception 'FU_PARAM: kunci permintaan wajib' using errcode = 'P0001'; end if;
  select * into v_prior from public.followup_kontak where request_key = p_request_key;
  if found then
    if v_prior.kasus_id <> p_kasus then raise exception 'FU_KUNCI_DIPAKAI: kunci permintaan sudah dipakai kasus lain' using errcode = 'P0001'; end if;
    return jsonb_build_object('ok', true, 'idempotent', true, 'kontak_id', v_prior.id, 'status', (select kk.status from public.followup_kasus kk where kk.id = p_kasus));
  end if;
  if p_saluran is null or p_saluran not in ('manual_wa', 'api_wa', 'telepon') then raise exception 'FU_PARAM: saluran harus manual_wa, api_wa, atau telepon' using errcode = 'P0001'; end if;
  if p_hasil is null or p_hasil not in ('terkirim', 'tidak_dibalas', 'tertarik', 'janji_datang', 'nanti', 'tidak_berminat', 'nomor_salah', 'stop') then raise exception 'FU_PARAM: hasil tidak dikenal' using errcode = 'P0001'; end if;
  if p_jenis is null or p_jenis not in ('kontak', 'balasan') then raise exception 'FU_PARAM: jenis harus kontak atau balasan' using errcode = 'P0001'; end if;
  if p_jenis = 'balasan' and p_hasil in ('terkirim', 'tidak_dibalas') then raise exception 'FU_PARAM: balasan pelanggan harus berisi tanggapan (tertarik, janji, nanti, tidak berminat, nomor salah, stop)' using errcode = 'P0001'; end if;
  if p_catatan is not null and length(p_catatan) > 500 then raise exception 'FU_PARAM: catatan maks 500 huruf' using errcode = 'P0001'; end if;
  if p_hasil = 'janji_datang' and (p_janji is null or p_janji < v_hari) then raise exception 'FU_JANJI: tanggal janji datang wajib diisi dan tidak boleh sudah lewat' using errcode = 'P0001'; end if;
  if p_kode_template is not null and not exists (select 1 from public.followup_template t where t.kode = p_kode_template) then raise exception 'FU_PARAM: kode naskah tidak dikenal' using errcode = 'P0001'; end if;
  select * into k from public.followup_kasus where id = p_kasus for update;
  if not found or not clinic_private.fu_boleh_kerja(p_kasus) then
    raise exception 'FU_AKSES_CABANG: hanya petugas yang ditugaskan di cabangnya (atau Owner/Admin Umum) yang bisa mencatat kontak kasus ini' using errcode = '42501'; end if;
  select * into s from public.followup_setting where id = 1;
  if p_hasil <> 'stop' then
    v_cek := clinic_private.fu_cek(p_kasus, p_saluran, p_jenis, now());
    if p_jenis = 'balasan' and (v_cek ->> 'kode') in ('FU_JEDA', 'FU_MAKS_30_HARI', 'FU_JAM') then v_cek := jsonb_build_object('boleh', true); end if;
    if not (v_cek ->> 'boleh')::boolean then raise exception '%: %', v_cek ->> 'kode', v_cek ->> 'pesan' using errcode = 'P0001'; end if;
    v_per := v_cek ->> 'peringatan';
    if p_jenis = 'balasan' and k.jumlah_kontak < 1 then raise exception 'FU_BALASAN: belum ada kontak yang dibalas; catat sebagai kontak' using errcode = 'P0001'; end if;
  end if;
  insert into public.followup_kontak(kasus_id, customer_id, cabang_id, jenis, saluran, hasil, catatan, janji_tanggal, kode_template, oleh, waktu, request_key)
    values (k.id, k.customer_id, k.cabang_id, p_jenis, p_saluran, p_hasil, nullif(btrim(coalesce(p_catatan, '')), ''), case when p_hasil = 'janji_datang' then p_janji end, p_kode_template, auth.uid(), now(), p_request_key)
    returning id into v_kid;
  v_status := k.status; v_tdb := k.jumlah_tidak_dibalas; v_tunda := k.tunda_sampai; v_alasan := k.ditutup_alasan;
  if p_hasil = 'terkirim' then
    if v_status in ('Terdeteksi', 'Ditugaskan') then v_status := 'Dihubungi'; end if;
  elsif p_hasil = 'tidak_dibalas' then
    v_tdb := v_tdb + 1;
    if v_status in ('Terdeteksi', 'Ditugaskan') then v_status := 'Dihubungi'; end if;
    if v_tdb >= s.maks_tidak_dibalas then v_status := 'Ditutup'; v_alasan := 'tidak_menjawab'; v_tunda := v_hari + s.tunda_tutup_hari; end if;
  elsif p_hasil in ('tertarik', 'janji_datang', 'nanti') then
    v_status := 'Tertarik/Janji'; v_tdb := 0;
  elsif p_hasil in ('tidak_berminat', 'nomor_salah') then
    v_status := 'Ditolak'; v_alasan := p_hasil; v_tunda := v_hari + s.tunda_tolak_hari;
  elsif p_hasil = 'stop' then
    v_status := 'Ditolak'; v_alasan := 'stop'; v_tunda := null;
  end if;
  update public.followup_kasus set status = v_status, jumlah_tidak_dibalas = v_tdb, tunda_sampai = v_tunda, ditutup_alasan = v_alasan,
         jumlah_kontak = jumlah_kontak + case when p_jenis = 'kontak' then 1 else 0 end,
         kontak_pertama_at = case when p_jenis = 'kontak' then coalesce(kontak_pertama_at, now()) else kontak_pertama_at end,
         kontak_terakhir_at = case when p_jenis = 'kontak' then now() else kontak_terakhir_at end,
         janji_tanggal = case when p_hasil = 'janji_datang' then p_janji else janji_tanggal end
   where id = k.id;
  if p_hasil = 'stop' then perform clinic_private.fu_set_izin(k.customer_id, 'stop', case when p_saluran = 'telepon' then 'telepon' else 'wa_balasan' end, p_catatan); end if;
  perform clinic_private.fu_audit('catat_kontak', k.id, k.customer_id, k.cabang_id, jsonb_build_object('saluran', p_saluran, 'hasil', p_hasil, 'jenis', p_jenis, 'status', v_status));
  return jsonb_build_object('ok', true, 'idempotent', false, 'kontak_id', v_kid, 'status', v_status, 'peringatan', v_per);
end $fn$;

-- ───────────────────────── 8. Izin / STOP ─────────────────────────
create function public.followup_izin_set(p_customer uuid, p_status text, p_sumber text, p_catatan text default null) returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$
declare v_level text;
begin
  perform admin_online_private.deny_admin_online();
  v_level := clinic_private.fu_gerbang(array['owner', 'admin_umum', 'petugas']);
  if p_status is null or p_status not in ('izin', 'stop', 'belum_ada') then raise exception 'FU_PARAM: status harus izin, stop, atau belum_ada' using errcode = 'P0001'; end if;
  if p_sumber is null or length(btrim(p_sumber)) < 2 or length(p_sumber) > 80 then raise exception 'FU_PARAM: sumber izin wajib diisi (contoh: kasir, wa_balasan, lisan)' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.customers c where c.id = p_customer) then raise exception 'FU_PARAM: pelanggan tidak ditemukan' using errcode = 'P0001'; end if;
  if v_level = 'petugas' then
    perform clinic_private.fu_wajib_aktif();
    if p_status = 'belum_ada' or not exists (select 1 from public.followup_kasus k where k.customer_id = p_customer and not k.is_kontrol and k.ditugaskan_ke = auth.uid() and clinic_private.fu_boleh_kerja(k.id)) then
      raise exception 'FU_AKSES: petugas hanya bisa mencatat izin atau STOP pelanggan dari kasus yang ditugaskan kepadanya' using errcode = '42501'; end if;
  end if;
  return clinic_private.fu_set_izin(p_customer, p_status, btrim(p_sumber), p_catatan);
end $fn$;

create function public.followup_cari_pelanggan(p_cari text) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_q text; v_d text;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);
  v_q := nullif(btrim(coalesce(p_cari, '')), '');
  if v_q is null or char_length(v_q) < 3 or char_length(v_q) > 60 then raise exception 'FU_PARAM: pencarian 3 sampai 60 huruf (nama atau 4 digit akhir nomor)' using errcode = 'P0001'; end if;
  v_d := regexp_replace(v_q, '\D', '', 'g');
  return jsonb_build_object('baris', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nama', x.name, 'hp', clinic_private.fu_mask(x.phone), 'izin', coalesce((select z.status from public.followup_izin z where z.customer_id = x.id), 'belum_ada')) order by x.name)
    from (select c.id, c.name, c.phone from public.customers c
           where c.hidden_at is null and c.id <> '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid
             and (lower(c.name) like '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\' or (char_length(v_d) = 4 and right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 4) = v_d))
           order by c.name limit 20) x), '[]'::jsonb));
end $fn$;

create function public.followup_izin_daftar(p_status text default null, p_halaman integer default 1, p_per integer default 50) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_off integer;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);
  if p_status is not null and p_status not in ('izin', 'stop') then raise exception 'FU_PARAM: status harus izin atau stop' using errcode = 'P0001'; end if;
  if p_halaman is null or p_halaman < 1 or p_halaman > 10000 or p_per is null or p_per < 1 or p_per > 100 then raise exception 'FU_PARAM: halaman/jumlah per halaman tidak valid (maks 100)' using errcode = 'P0001'; end if;
  v_off := (p_halaman - 1) * p_per;
  return jsonb_build_object('jumlah_izin', (select count(*) from public.followup_izin where status = 'izin'), 'jumlah_stop', (select count(*) from public.followup_izin where status = 'stop'),
    'total', (select count(*) from public.followup_izin z where p_status is null or z.status = p_status),
    'baris', coalesce((select jsonb_agg(jsonb_build_object('customer_id', z.customer_id, 'nama', c.name, 'hp', clinic_private.fu_mask(c.phone), 'status', z.status, 'sumber', z.sumber, 'waktu', z.waktu, 'oleh', (select p.full_name from public.profiles p where p.id = z.oleh)) order by z.waktu desc)
       from (select * from public.followup_izin zz where p_status is null or zz.status = p_status order by zz.waktu desc offset v_off limit p_per) z left join public.customers c on c.id = z.customer_id), '[]'::jsonb));
end $fn$;

-- ───────────────────────── 9. Pelacakan Datang + ringkasan manajer ─────────────────────────
-- Tandai Datang/Ulang secara permanen (idempotent). Dihitung malas dari struk petshop + invoice klinik lunas; TIDAK ada trigger di tabel uang.
create function public.followup_sinkron_datang() returns jsonb language plpgsql volatile security definer set search_path = '' set statement_timeout = '120s' as $fn$
declare s public.followup_setting; k record; d record; v_datang integer := 0; v_ulang integer := 0;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);
  perform clinic_private.fu_wajib_aktif();
  select * into s from public.followup_setting where id = 1;
  for k in select x.* from public.followup_kasus x where not x.is_kontrol and x.kontak_pertama_at is not null and x.status in ('Dihubungi', 'Tertarik/Janji', 'Datang') order by x.id for update loop
    select * into d from clinic_private.fu_datang_kasus(k.customer_id, k.kontak_pertama_at, s.jendela_datang_hari);
    if d.datang_at is null then continue; end if;
    if k.status in ('Dihubungi', 'Tertarik/Janji') then
      update public.followup_kasus set status = case when d.ulang_at is not null then 'Ulang' else 'Datang' end, datang_at = d.datang_at, datang_dokumen = d.dok_jenis || ':' || d.dok::text, datang_total = d.total, ulang_at = d.ulang_at,
             tunda_sampai = greatest(coalesce(tunda_sampai, (d.datang_at at time zone 'Asia/Jakarta')::date), (d.datang_at at time zone 'Asia/Jakarta')::date + s.tunda_datang_hari) where id = k.id;
      v_datang := v_datang + 1; if d.ulang_at is not null then v_ulang := v_ulang + 1; end if;
    elsif k.status = 'Datang' and d.ulang_at is not null then
      update public.followup_kasus set status = 'Ulang', ulang_at = d.ulang_at where id = k.id;
      v_ulang := v_ulang + 1;
    end if;
  end loop;
  perform clinic_private.fu_audit('sinkron_datang', null, null, null, jsonb_build_object('datang_baru', v_datang, 'ulang_baru', v_ulang));
  return jsonb_build_object('ok', true, 'datang_baru', v_datang, 'ulang_baru', v_ulang);
end $fn$;

-- Ringkasan manajer: corong per cabang/segmen + kontrol vs dihubungi. Persentase hanya dari kasus MATANG (jendela 14 hari sudah lewat dari titik acuan).
-- Perbandingan adil: kontrol diukur dari saat kasus dibuat; "dihubungi" diukur dari kontak pertama; ITT = semua kasus non-kontrol dari saat dibuat.
create function public.followup_ringkasan(p_cabang uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' set statement_timeout = '120s' as $fn$
declare s public.followup_setting; v_hasil jsonb; v_cab uuid[];
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);
  perform clinic_private.fu_wajib_aktif();
  select * into s from public.followup_setting where id = 1;
  select coalesce(array_agg(fc.cabang_id), '{}') into v_cab from public.followup_cabang fc where p_cabang is null or fc.cabang_id = p_cabang;
  with kk as (
    select k.*, (k.dibuat_pada + make_interval(days => s.jendela_datang_hari) <= now()) as matang_dibuat,
           (k.kontak_pertama_at is not null and k.kontak_pertama_at + make_interval(days => s.jendela_datang_hari) <= now()) as matang_kontak,
           (select exists (select 1 from clinic_private.fu_datang_kasus(k.customer_id, k.dibuat_pada, s.jendela_datang_hari))) as datang_dibuat,
           (select exists (select 1 from clinic_private.fu_datang_kasus(k.customer_id, k.kontak_pertama_at, s.jendela_datang_hari)) where k.kontak_pertama_at is not null) as datang_kontak,
           (select d.ulang_at is not null from clinic_private.fu_datang_kasus(k.customer_id, k.kontak_pertama_at, s.jendela_datang_hari) d where k.kontak_pertama_at is not null) as ulang_kontak,
           exists (select 1 from public.followup_kontak c where c.kasus_id = k.id and c.hasil in ('tertarik', 'janji_datang', 'nanti')) as pernah_tertarik
      from public.followup_kasus k where k.cabang_id = any (v_cab)),
  agg as (
    select kk.cabang_id, kk.segmen,
      count(*) filter (where not kk.is_kontrol) as terdeteksi, count(*) filter (where kk.ditugaskan_ke is not null) as ditugaskan,
      count(*) filter (where kk.jumlah_kontak > 0) as dihubungi, count(*) filter (where kk.pernah_tertarik) as tertarik_janji,
      count(*) filter (where kk.jumlah_kontak > 0 and coalesce(kk.datang_kontak, false)) as datang, count(*) filter (where kk.jumlah_kontak > 0 and coalesce(kk.ulang_kontak, false)) as ulang,
      count(*) filter (where kk.status = 'Ditolak') as ditolak, count(*) filter (where kk.status = 'Ditutup') as ditutup,
      count(*) filter (where kk.is_kontrol) as kontrol_n, count(*) filter (where kk.is_kontrol and kk.matang_dibuat) as kontrol_matang, count(*) filter (where kk.is_kontrol and kk.matang_dibuat and kk.datang_dibuat) as kontrol_datang,
      count(*) filter (where kk.jumlah_kontak > 0 and kk.matang_kontak) as kontak_matang, count(*) filter (where kk.jumlah_kontak > 0 and kk.matang_kontak and coalesce(kk.datang_kontak, false)) as kontak_datang,
      count(*) filter (where not kk.is_kontrol and kk.matang_dibuat) as itt_matang, count(*) filter (where not kk.is_kontrol and kk.matang_dibuat and kk.datang_dibuat) as itt_datang
      from kk group by kk.cabang_id, kk.segmen)
  select jsonb_build_object(
    'hari', clinic_private.fu_hari(), 'jendela_hari', s.jendela_datang_hari,
    'catatan', 'Persentase hanya dari kasus matang (sudah lewat ' || s.jendela_datang_hari || ' hari dari titik acuan). Kontrol diukur dari saat kasus dibuat; Dihubungi dari kontak pertama; ITT = semua kasus non-kontrol dari saat dibuat.',
    'baris', coalesce((select jsonb_agg(jsonb_build_object('cabang_id', a.cabang_id, 'cabang', b.name, 'segmen', a.segmen, 'segmen_nama', g.nama, 'kontrol_boleh', g.kontrol_boleh,
        'terdeteksi', a.terdeteksi, 'ditugaskan', a.ditugaskan, 'dihubungi', a.dihubungi, 'tertarik_janji', a.tertarik_janji, 'datang', a.datang, 'ulang', a.ulang, 'ditolak', a.ditolak, 'ditutup', a.ditutup,
        'kontrol', jsonb_build_object('n', a.kontrol_n, 'matang', a.kontrol_matang, 'datang', a.kontrol_datang, 'persen', case when a.kontrol_matang > 0 then round(100.0 * a.kontrol_datang / a.kontrol_matang, 1) end),
        'dihubungi_matang', jsonb_build_object('n', a.kontak_matang, 'datang', a.kontak_datang, 'persen', case when a.kontak_matang > 0 then round(100.0 * a.kontak_datang / a.kontak_matang, 1) end),
        'itt', jsonb_build_object('n', a.itt_matang, 'datang', a.itt_datang, 'persen', case when a.itt_matang > 0 then round(100.0 * a.itt_datang / a.itt_matang, 1) end)) order by b.name, g.prioritas)
        from agg a join public.branches b on b.id = a.cabang_id join public.followup_segmen g on g.kode = a.segmen), '[]'::jsonb),
    'total', (select jsonb_build_object('terdeteksi', coalesce(sum(a.terdeteksi), 0), 'ditugaskan', coalesce(sum(a.ditugaskan), 0), 'dihubungi', coalesce(sum(a.dihubungi), 0), 'tertarik_janji', coalesce(sum(a.tertarik_janji), 0),
        'datang', coalesce(sum(a.datang), 0), 'ulang', coalesce(sum(a.ulang), 0), 'kontrol_n', coalesce(sum(a.kontrol_n), 0), 'kontrol_matang', coalesce(sum(a.kontrol_matang), 0), 'kontrol_datang', coalesce(sum(a.kontrol_datang), 0),
        'kontak_matang', coalesce(sum(a.kontak_matang), 0), 'kontak_datang', coalesce(sum(a.kontak_datang), 0), 'itt_matang', coalesce(sum(a.itt_matang), 0), 'itt_datang', coalesce(sum(a.itt_datang), 0),
        'stop', (select count(*) from public.followup_izin z where z.status = 'stop')) from agg a))
  into v_hasil;
  return v_hasil;
end $fn$;

-- Ekspor daftar (Owner dan Admin Umum; petugas cabang TIDAK). Admin Umum: nomor tersamar; hanya Owner memperoleh nomor penuh. Maks 5000 baris; tercatat di audit.
create function public.followup_ekspor(p_cabang uuid default null, p_segmen text default null, p_status text default 'aktif') returns jsonb language plpgsql volatile security definer set search_path = '' set statement_timeout = '120s' as $fn$
declare v_level text; v_penuh boolean; v_baris jsonb; v_n integer; v_aktif text[] := array['Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji'];
begin
  perform admin_online_private.deny_admin_online();
  v_level := clinic_private.fu_gerbang(array['owner', 'admin_umum']);
  perform clinic_private.fu_wajib_aktif();
  if p_status is null or p_status not in ('aktif', 'semua', 'Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji', 'Datang', 'Ulang', 'Ditolak', 'Ditutup') then raise exception 'FU_PARAM: status tidak dikenal' using errcode = 'P0001'; end if;
  if p_segmen is not null and not exists (select 1 from public.followup_segmen g where g.kode = p_segmen) then raise exception 'FU_PARAM: segmen tidak dikenal' using errcode = 'P0001'; end if;
  v_penuh := v_level = 'owner';
  select coalesce(jsonb_agg(x.j order by x.o1, x.o2, x.o3), '[]'::jsonb), count(*) into v_baris, v_n from (
    select jsonb_build_object('cabang', b.name, 'segmen', k.segmen, 'segmen_nama', g.nama, 'nama', c.name, 'hp', case when v_penuh then c.phone else clinic_private.fu_mask(c.phone) end, 'hewan', k.hewan,
                              'status', k.status, 'kelompok', case when k.is_kontrol then 'kontrol' else 'kerja' end, 'petugas', (select p.full_name from public.profiles p where p.id = k.ditugaskan_ke),
                              'jatuh_tempo', k.jatuh_tempo, 'jumlah_kontak', k.jumlah_kontak, 'kontak_terakhir', k.kontak_terakhir_at) as j, b.name as o1, g.prioritas as o2, c.name as o3
      from public.followup_kasus k join public.customers c on c.id = k.customer_id join public.branches b on b.id = k.cabang_id join public.followup_segmen g on g.kode = k.segmen
     where (p_cabang is null or k.cabang_id = p_cabang) and (p_segmen is null or k.segmen = p_segmen)
       and case p_status when 'aktif' then k.status = any (v_aktif) when 'semua' then true else k.status = p_status end
     order by b.name, g.prioritas, c.name limit 5000) x;
  perform clinic_private.fu_audit('ekspor', null, null, p_cabang, jsonb_build_object('baris', v_n, 'nomor_penuh', v_penuh, 'segmen', p_segmen, 'status', p_status));
  return jsonb_build_object('nomor_penuh', v_penuh, 'jumlah', v_n, 'baris', v_baris);
end $fn$;

create function public.followup_audit_daftar(p_aksi text default null, p_halaman integer default 1, p_per integer default 50) returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare v_off integer;
begin
  perform admin_online_private.deny_admin_online();
  perform clinic_private.fu_gerbang(array['owner']);
  if p_halaman is null or p_halaman < 1 or p_halaman > 10000 or p_per is null or p_per < 1 or p_per > 100 then raise exception 'FU_PARAM: halaman/jumlah per halaman tidak valid (maks 100)' using errcode = 'P0001'; end if;
  v_off := (p_halaman - 1) * p_per;
  return jsonb_build_object('total', (select count(*) from public.followup_audit a where p_aksi is null or a.aksi = p_aksi),
    'baris', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'waktu', a.waktu, 'user', (select p.full_name from public.profiles p where p.id = a.user_id), 'peran', a.peran, 'aksi', a.aksi, 'kasus_id', a.kasus_id, 'customer_id', a.customer_id, 'rincian', a.rincian) order by a.id desc)
       from (select * from public.followup_audit x where p_aksi is null or x.aksi = p_aksi order by x.id desc offset v_off limit p_per) a), '[]'::jsonb));
end $fn$;

-- ───────────────────────── 10. Hak panggil + pemeriksaan pemasangan + pagar Admin Online ─────────────────────────
revoke all on function public.followup_status(), public.followup_atur(boolean, boolean), public.followup_konfigurasi(), public.followup_petugas_atur(uuid, boolean, text),
  public.followup_cabang_atur(uuid, boolean, text, boolean), public.followup_aturan_set(text, numeric, text), public.followup_template_simpan(text, text, boolean),
  public.followup_buat_kasus(text, uuid, integer, boolean), public.followup_tugaskan(uuid[], uuid), public.followup_ambil(uuid),
  public.followup_daftar_kerja(uuid, text, text, boolean, text, integer, integer), public.followup_buka_kartu(uuid), public.followup_catat_aksi(uuid, text),
  public.followup_catat_kontak(uuid, text, text, text, text, date, text, uuid), public.followup_izin_set(uuid, text, text, text), public.followup_cari_pelanggan(text),
  public.followup_izin_daftar(text, integer, integer), public.followup_sinkron_datang(), public.followup_ringkasan(uuid), public.followup_ekspor(uuid, text, text),
  public.followup_audit_daftar(text, integer, integer), public.followup_template_pratinjau(text, text, uuid), public.followup_template_riwayat_daftar(text), public.followup_template_lama() from public, anon, service_role;
grant execute on function public.followup_status(), public.followup_atur(boolean, boolean), public.followup_konfigurasi(), public.followup_petugas_atur(uuid, boolean, text),
  public.followup_cabang_atur(uuid, boolean, text, boolean), public.followup_aturan_set(text, numeric, text), public.followup_template_simpan(text, text, boolean),
  public.followup_buat_kasus(text, uuid, integer, boolean), public.followup_tugaskan(uuid[], uuid), public.followup_ambil(uuid),
  public.followup_daftar_kerja(uuid, text, text, boolean, text, integer, integer), public.followup_buka_kartu(uuid), public.followup_catat_aksi(uuid, text),
  public.followup_catat_kontak(uuid, text, text, text, text, date, text, uuid), public.followup_izin_set(uuid, text, text, text), public.followup_cari_pelanggan(text),
  public.followup_izin_daftar(text, integer, integer), public.followup_sinkron_datang(), public.followup_ringkasan(uuid), public.followup_ekspor(uuid, text, text),
  public.followup_audit_daftar(text, integer, integer), public.followup_template_pratinjau(text, text, uuid), public.followup_template_riwayat_daftar(text), public.followup_template_lama() to authenticated;

do $check$
declare f regprocedure; v_pub regprocedure[] := array[
    'public.followup_status()', 'public.followup_atur(boolean,boolean)', 'public.followup_konfigurasi()', 'public.followup_petugas_atur(uuid,boolean,text)', 'public.followup_cabang_atur(uuid,boolean,text,boolean)',
    'public.followup_aturan_set(text,numeric,text)', 'public.followup_template_simpan(text,text,boolean)', 'public.followup_buat_kasus(text,uuid,integer,boolean)', 'public.followup_tugaskan(uuid[],uuid)',
    'public.followup_ambil(uuid)', 'public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)', 'public.followup_buka_kartu(uuid)', 'public.followup_catat_aksi(uuid,text)',
    'public.followup_catat_kontak(uuid,text,text,text,text,date,text,uuid)', 'public.followup_izin_set(uuid,text,text,text)', 'public.followup_cari_pelanggan(text)', 'public.followup_izin_daftar(text,integer,integer)',
    'public.followup_sinkron_datang()', 'public.followup_ringkasan(uuid)', 'public.followup_ekspor(uuid,text,text)', 'public.followup_audit_daftar(text,integer,integer)', 'public.followup_template_pratinjau(text,text,uuid)', 'public.followup_template_riwayat_daftar(text)', 'public.followup_template_lama()']::regprocedure[];
  t text;
begin
  foreach f in array v_pub loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('service_role', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then raise exception 'FU_CHECK: hak fungsi publik salah: %', f; end if;
    if not exists (select 1 from pg_proc p where p.oid = f and p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=""%') then raise exception 'FU_CHECK: % harus SECURITY DEFINER dengan search_path kosong', f; end if;
    if position('deny_admin_online' in pg_get_functiondef(f)) = 0 then raise exception 'FU_CHECK: % tanpa penjaga Admin Online', f; end if;
  end loop;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'clinic_private' and (p.proname like 'fu\_%') and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))) then
    raise exception 'FU_CHECK: fungsi internal fu_* dapat dipanggil klien'; end if;
  foreach t in array array['followup_setting', 'followup_aturan', 'followup_segmen', 'followup_cabang', 'followup_petugas', 'followup_izin', 'followup_izin_log', 'followup_kasus', 'followup_kontak', 'followup_template', 'followup_template_riwayat', 'followup_audit'] loop
    if not (select c.relrowsecurity from pg_class c where c.oid = ('public.' || t)::regclass) or has_table_privilege('authenticated', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'select')
       or has_table_privilege('authenticated', 'public.' || t, 'insert') or has_table_privilege('authenticated', 'public.' || t, 'update') or has_table_privilege('authenticated', 'public.' || t, 'delete') or has_table_privilege('service_role', 'public.' || t, 'select') then
      raise exception 'FU_CHECK: tabel % harus RLS dan tertutup dari klien', t; end if;
  end loop;
  if (select aktif from public.followup_setting where id = 1) or (select api_wa_aktif from public.followup_setting where id = 1) then raise exception 'FU_CHECK: flag aktif dan api_wa_aktif harus MATI saat dipasang'; end if;
  if (select count(*) from public.followup_segmen) <> 17 or (select count(*) from public.followup_template) <> 16 then raise exception 'FU_CHECK: benih segmen/naskah tidak lengkap'; end if;
  if exists (select 1 from public.followup_template t2 where t2.teks !~* 'Balas STOP bila tidak ingin menerima pesan') then raise exception 'FU_CHECK: naskah tanpa baris STOP'; end if;
  if exists (select 1 from pg_proc p where p.oid in ('public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure, 'public.followup_ringkasan(uuid)'::regprocedure, 'public.followup_status()'::regprocedure, 'public.followup_cari_pelanggan(text)'::regprocedure,
       'public.followup_izin_daftar(text,integer,integer)'::regprocedure, 'public.followup_konfigurasi()'::regprocedure, 'public.followup_audit_daftar(text,integer,integer)'::regprocedure, 'public.followup_template_pratinjau(text,text,uuid)'::regprocedure, 'public.followup_template_riwayat_daftar(text)'::regprocedure, 'public.followup_template_lama()'::regprocedure) and p.provolatile <> 's') then
    raise exception 'FU_CHECK: fungsi baca harus STABLE'; end if;
  if pg_get_functiondef('public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure) ~* '\m(insert\s+into|update\s+public|delete\s+from)' then raise exception 'FU_CHECK: daftar kerja tidak boleh menulis'; end if;
  if pg_get_functiondef('clinic_private.fu_kand_grooming(date)'::regprocedure) || pg_get_functiondef('clinic_private.fu_kand_vaksin(date)'::regprocedure) || pg_get_functiondef('clinic_private.fu_kand_petshop(date)'::regprocedure) ~* '\m(insert\s+into|update\s+public|delete\s+from|lg_sinkron|lg_proses_dok|lg_kartu)' then
    raise exception 'FU_CHECK: penghitung segmen tidak boleh menulis atau memanggil jalur tulis loyalti'; end if;
  if position('FU_API_BELUM_AKTIF' in pg_get_functiondef('clinic_private.fu_cek(uuid,text,text,timestamptz)'::regprocedure)) = 0 then raise exception 'FU_CHECK: penolakan api_wa (FU_API_BELUM_AKTIF) hilang'; end if;
end $check$;

select admin_online_private.guard_all();
select admin_online_private.fence_all();
