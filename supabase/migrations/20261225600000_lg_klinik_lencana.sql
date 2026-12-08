-- Grooming Loyalti: lencana di daftar klinik (permintaan Andri, 8 Des 2026: "di daftar pasien tidak muncul apa-apa").
-- Fungsi BARU, HANYA BACA: public.loyalti_grooming_lencana(p_customers uuid[]) returns jsonb. Tidak ada tabel / kebijakan / indeks / data / fungsi lain yang diubah.
-- Aplikasi lama tidak memanggilnya (aman dipasang lebih dulu); aplikasi baru menganggap PGRST202 (fungsi belum ada) sebagai "tidak ada lencana".
--
-- Mengapa bukan loyalti_grooming_status per pelanggan: fungsi itu VOLATILE (menyinkronkan buku besar dan bisa menerbitkan voucher) dan khusus SATU pelanggan; memanggilnya untuk tiap
-- baris antrian = N+1 dengan tulis + kunci per pemilik, di layar yang menyegarkan diri tiap 20 detik. Fungsi ini STABLE: tidak menyinkronkan, tidak menulis, satu panggilan untuk semua baris.
--
-- Jawaban: objek { "<customer_id>": "voucher" | "satu" } HANYA untuk pelanggan yang
--   * punya voucher gratis aktif (kondisi persis sama dengan daftar voucher di loyalti_grooming_status: status aktif, belum lewat tanggal berlaku, belum ditebus, tidak sedang dibawa dokumen lain)
--     -> "voucher"; atau
--   * punya >= 1 stempel dan tepat 1 grooming lagi sampai voucher terbit (menuju_voucher = ambang - 1 - stempel bebas = 1) -> "satu".
-- Pelanggan lain (tanpa stempel, masih jauh) tidak muncul. Program mati (flag/sakelar/nilai minimum) = objek kosong. Tidak ada kode voucher, riwayat, nama, atau nomor HP dalam jawaban.
-- Catatan: seperti kartu pada layar pembayaran, angka stempel dibaca dari buku besar yang sudah tercatat (dicatat saat tagihan lunas / sinkron); dokumen lunas lama yang belum disinkron baru terhitung
-- setelah sinkron (layar pembayaran/pendaftaran/CRM atau sinkron massal), tidak dipaksa oleh fungsi baca ini.
--
-- Hak baca: sama dengan loyalti_grooming_status (akun aktif; Admin Online ditolak lewat deny_admin_online; anon tanpa EXECUTE), DITAMBAH batas cabang: hanya pelanggan yang punya kunjungan
-- klinik di cabang yang boleh dibaca pemanggil (user_can_access_branch, dihitung SEKALI per cabang). Paling banyak 300 pelanggan per panggilan. SECURITY DEFINER, search_path kosong, STABLE.

create or replace function public.loyalti_grooming_lencana(p_customers uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  st public.loyalti_grooming_setting;
  v_hari date := clinic_private.lg_hari_ini();
  v_boleh uuid[];
  v_hasil jsonb;
begin
  perform admin_online_private.deny_admin_online();
  if auth.uid() is null or clinic_private.lg_peran() is null then
    raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501';
  end if;
  if p_customers is null or cardinality(p_customers) = 0 then
    return '{}'::jsonb;
  end if;
  if cardinality(p_customers) > 300 then
    raise exception 'LG_LENCANA_BATAS: paling banyak 300 pelanggan per panggilan' using errcode = '22023';
  end if;
  if not clinic_private.lg_aktif() then
    return '{}'::jsonb;
  end if;
  select * into st from public.loyalti_grooming_setting where id = 1;

  select coalesce(array_agg(b.id), '{}'::uuid[]) into v_boleh
    from public.branches b
   where public.user_can_access_branch(b.id);

  with c as (
    select distinct x.id
      from unnest(p_customers) as x(id)
     where x.id is not null
       and x.id <> clinic_private.lg_tamp()
       and exists (select 1 from public.visits v where v.customer_id = x.id and v.branch_id = any (v_boleh))
  ), vch as (
    select distinct lv.customer_id
      from public.loyalti_grooming_voucher lv
      join c on c.id = lv.customer_id
     where lv.status = 'aktif' and lv.berlaku_sampai >= v_hari
       and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))
       and not clinic_private.lg_dibawa_dok(lv)
  ), sat as (
    select c.id
      from c
      cross join lateral clinic_private.lg_kartu(c.id, v_hari) k
     where not exists (select 1 from vch where vch.customer_id = c.id)
       and k.stempel > 0
       and greatest(st.ambang - 1 - k.bebas, 0) = 1
  )
  select coalesce(jsonb_object_agg(r.id::text, r.jenis), '{}'::jsonb) into v_hasil
    from (select vch.customer_id as id, 'voucher'::text as jenis from vch
          union all
          select sat.id, 'satu'::text from sat) r;

  return v_hasil;
end;
$$;

comment on function public.loyalti_grooming_lencana(uuid[]) is
  'Grooming Loyalti: lencana daftar klinik. {customer_id: voucher|satu} hanya untuk pelanggan dengan voucher gratis aktif atau tepat 1 grooming lagi. Hanya baca; akun aktif; Admin Online ditolak; batas cabang.';

revoke all on function public.loyalti_grooming_lencana(uuid[]) from public, anon, service_role;
grant execute on function public.loyalti_grooming_lencana(uuid[]) to authenticated;
