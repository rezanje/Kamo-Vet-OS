-- Bayar slip bulanan per karyawan / per kelompok. Arsip: docs/2026-12-25-payroll-gajihub.md.
--
-- Seluruhnya TAMBAHAN: satu kolom boleh kosong, satu fungsi, satu penjaga. Tidak ada baris yang diubah.
-- Dulu kasbon, reimburse, jurnal, dan kunci slip ditulis lewat permintaan terpisah untuk seluruh periode.
-- Begitu satu periode bisa dibayar bertahap, gagal di tengah bisa membuat jurnal dobel; karena itu semuanya
-- sekarang satu transaksi: berhasil semua atau tidak ada yang tertulis.

alter table public.payrolls add column if not exists jurnal_ref varchar(64);
comment on column public.payrolls.jurnal_ref is
  'source_ref jurnal payroll yang membayar slip ini. Null pada slip final = dibayar sekaligus sebelum fitur ini (source_ref = periode).';

create or replace function public.bayar_slip_gaji(
  p_periode text, p_ref text, p_tanggal date, p_deskripsi text, p_slip jsonb, p_kasbon jsonb, p_reimburse uuid[], p_lines jsonb
) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; v_n integer; v_jurnal uuid := gen_random_uuid(); v_debit numeric; v_kredit numeric; r record;
begin
  if not (select private.is_hris_owner()) then raise exception 'PAYROLL_AKSES: hanya pemilik usaha yang bisa membayar gaji' using errcode = '42501'; end if;
  if p_periode !~ '^\d{4}-(0[1-9]|1[0-2])$' or p_tanggal is null or not (p_ref = p_periode or p_ref like p_periode || ':%') then
    raise exception 'PAYROLL_DATA: data pembayaran tidak valid';
  end if;
  select array_agg(distinct (x->>'employee_id')::uuid) into v_ids from jsonb_array_elements(p_slip) x;
  if v_ids is null or cardinality(v_ids) <> jsonb_array_length(p_slip) then raise exception 'PAYROLL_DATA: pilih minimal satu slip'; end if;

  -- Kunci slip dulu, lalu cocokkan dengan angka yang dilihat saat menekan tombol.
  perform 1 from public.payrolls p where p.periode = p_periode and p.employee_id = any(v_ids) order by p.employee_id for update;
  if exists (select 1 from public.payrolls p where p.periode = p_periode and p.employee_id = any(v_ids) and p.status = 'final') then
    raise exception 'PAYROLL_FINAL: ada slip yang sudah dibayar. Muat ulang lalu pilih lagi';
  end if;
  select count(*) into v_n from public.payrolls p join jsonb_array_elements(p_slip) x on (x->>'employee_id')::uuid = p.employee_id
    where p.periode = p_periode and p.total = (x->>'total')::numeric and p.cicilan_kasbon = (x->>'cicilan_kasbon')::numeric and p.reimburse = (x->>'reimburse')::numeric
      and p.pph21 = (x->>'pph21')::numeric and p.bpjs_karyawan = (x->>'bpjs_karyawan')::numeric and p.dibayar_tunai = (x->>'dibayar_tunai')::numeric;
  if v_n <> cardinality(v_ids) then raise exception 'PAYROLL_BERUBAH: isi slip berubah sejak dibuka. Muat ulang lalu periksa lagi'; end if;

  -- Cicilan kasbon: satu baris per kasbon per periode, hanya milik karyawan yang dibayar.
  if (select coalesce(sum((k->>'jumlah')::numeric), 0) from jsonb_array_elements(p_kasbon) k) <> (select coalesce(sum(p.cicilan_kasbon), 0) from public.payrolls p where p.periode = p_periode and p.employee_id = any(v_ids)) then
    raise exception 'PAYROLL_BERUBAH: cicilan kasbon berubah sejak slip dihitung. Generate ulang dulu';
  end if;
  for r in select (k->>'id')::uuid id, (k->>'jumlah')::numeric jumlah from jsonb_array_elements(p_kasbon) k order by 1 loop
    perform 1 from public.cash_advances a where a.id = r.id and a.employee_id = any(v_ids) and a.status = 'Disetujui' for update;
    if not found or r.jumlah is null or r.jumlah <= 0 then raise exception 'PAYROLL_BERUBAH: kasbon berubah sejak slip dihitung. Generate ulang dulu'; end if;
    insert into public.cash_advance_installments(advance_id, periode, jumlah) values (r.id, p_periode, r.jumlah);
    update public.cash_advances a set status = 'Lunas'
      where a.id = r.id and a.jumlah <= (select sum(i.jumlah) from public.cash_advance_installments i where i.advance_id = r.id);
  end loop;

  -- Reimburse yang ikut dibayar.
  if (select coalesce(sum(x.jumlah), 0) from public.reimbursements x where x.id = any(p_reimburse) and x.employee_id = any(v_ids) and x.status = 'Disetujui' and x.paid_periode is null)
    <> (select coalesce(sum(p.reimburse), 0) from public.payrolls p where p.periode = p_periode and p.employee_id = any(v_ids)) then
    raise exception 'PAYROLL_BERUBAH: reimburse berubah sejak slip dihitung. Generate ulang dulu';
  end if;
  update public.reimbursements x set status = 'Dibayar', paid_periode = p_periode where x.id = any(p_reimburse) and x.employee_id = any(v_ids) and x.status = 'Disetujui' and x.paid_periode is null;

  -- Jurnal: seimbang, semua akun ada, dan bukan akun induk (penjaga tabel jurnal tetap berlaku, termasuk tutup buku).
  select sum((l->>'debit')::numeric), sum((l->>'credit')::numeric) into v_debit, v_kredit from jsonb_array_elements(p_lines) l;
  if coalesce(v_debit, 0) <= 0 or v_debit <> v_kredit or exists (select 1 from jsonb_array_elements(p_lines) l where (l->>'debit')::numeric < 0 or (l->>'credit')::numeric < 0) then
    raise exception 'PAYROLL_JURNAL: pembukuan gaji tidak seimbang';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where not exists (select 1 from public.coa_accounts c where c.code = l->>'code' and not coalesce(c.is_header, false))) then
    raise exception 'PAYROLL_JURNAL: ada akun yang tidak ditemukan di bagan akun';
  end if;
  if exists (select 1 from public.journal_entries e where e.source = 'payroll' and e.source_ref = p_ref) then
    raise exception 'PAYROLL_JURNAL: jurnal gaji periode ini sudah ada. Periksa Buku Besar dulu';
  end if;
  insert into public.journal_entries(id, no_jurnal, tanggal, deskripsi, source, source_ref)
    values (v_jurnal, public.sales_next_number('JRN', p_tanggal), p_tanggal, p_deskripsi, 'payroll', p_ref);
  insert into public.journal_lines(entry_id, account_id, debit, credit)
    select v_jurnal, c.id, (l->>'debit')::numeric, (l->>'credit')::numeric from jsonb_array_elements(p_lines) l join public.coa_accounts c on c.code = l->>'code'
    where (l->>'debit')::numeric > 0 or (l->>'credit')::numeric > 0;

  update public.payrolls p set status = 'final', disahkan_at = now(), disahkan_by = auth.uid(), jurnal_ref = p_ref where p.periode = p_periode and p.employee_id = any(v_ids);
  return cardinality(v_ids);
end $$;
revoke all on function public.bayar_slip_gaji(text, text, date, text, jsonb, jsonb, uuid[], jsonb) from public, anon, authenticated, service_role;
grant execute on function public.bayar_slip_gaji(text, text, date, text, jsonb, jsonb, uuid[], jsonb) to authenticated;

-- Generate/Koreksi yang sedang berjalan saat slip dibayar tidak boleh mengembalikannya jadi draft.
create or replace function public.guard_payroll_final_dibuka() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'PAYROLL_FINAL: slip ini sudah dibayar dan terkunci';
end $$;
revoke all on function public.guard_payroll_final_dibuka() from public, anon, authenticated, service_role;
create trigger payroll_final_dibuka_guard before update on public.payrolls
  for each row when (old.status = 'final' and new.status is distinct from 'final') execute function public.guard_payroll_final_dibuka();
