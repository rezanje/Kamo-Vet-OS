-- Koreksi tindakan setelah bayar (klinik rawat jalan): SATU aksi untuk salah item / tindakan batal / item ditukar pada tagihan yang SUDAH dibayar.
--
-- Masalah (kasus Marco, INV-202612-1647): Batalkan penerimaan -> rekam medis tetap terkunci, Edit tagihan tidak bisa memilih paket (Grup),
-- baris yang dibuang dari tagihan tetap tercatat di rekam medis, refund ditolak sesudah tagihan dikoreksi, dan tagihan "Belum Lunas" hasil
-- pembatalan penerimaan bisa ditagih ulang tanpa peringatan.
--
-- Cara kerja (menyusun fungsi yang SUDAH teruji, tidak menulis ulang logika uang/stok/jurnal):
--   1. clinic_cancel_invoice_receipt  -> uang yang tercatat dibalik (hanya bila tagihan masih tercatat dibayar; keadaan A)
--   2. clinic_edit_invoice_with_record -> baris tagihan diganti pada tagihan YANG SAMA (nomor sama): pendapatan, HPP, stok dibalik/dibukukan ulang
--   3. clinic_receive_visit_payment   -> uang yang SUDAH diterima pelanggan dicatat ulang dengan metode aslinya. Bila total baru lebih kecil,
--                                        kelebihannya otomatis menjadi UANG MUKA pasien (314001, jalur yang ada: bisa dipakai tagihan berikutnya
--                                        atau dikembalikan lewat Refund Uang Muka). Bila lebih besar, tagihan tersisa piutang -> terima selisih lewat jalur biasa.
--   Keadaan B: penerimaan SUDAH dibatalkan lebih dulu (tagihan Belum Lunas, uang tercatat 0, tetapi pelanggan sudah membayar): langkah 1 dilewati,
--   jumlah dan metode uang diambil dari jejak pembatalan terakhir.
--   Semuanya dalam SATU transaksi dengan kunci koordinator tagihan, kunci idempotensi, dan satu baris jejak yang tidak bisa diubah.
--
-- Perubahan pada fungsi yang ada (dipasang dengan pg_get_functiondef + jangkar tepat-satu, gagal tertutup bila definisi berubah):
--   clinic_edit_invoice_core: (a) baris baru boleh membawa asal paket (package_item_id/package_qty) dan lolos penjaga H05 yang ada;
--   (b) baris resep rekam medis dari baris tagihan yang DIBUANG ditarik dari penagihan (billing_withdrawn_*) lewat satu pembantu berjejak,
--       sehingga 'Edit tagihan' biasa tidak lagi meninggalkan baris bayangan di rekam medis. Pilihan ini (tarik, bukan blokir) dipilih karena
--       membuang baris sebelum bayar adalah pekerjaan kasir sehari-hari; memblokirnya akan merusak alur itu.
--
-- Pemasangan: migrasi ini tidak membuat tabel yang menyimpan uang; hanya tabel jejak baru. ROLLBACK: lihat ROLLBACK.sql di bukti.
--
-- Revisi sesudah review independen (20 Des 2026):
--   B1  keadaan A: kwitansi yang membayar tagihan ini dan JUGA membuat uang muka (sisa uang, belum dipakai) ikut dibatalkan utuh oleh
--       clinic_cancel_invoice_receipt. Uang muka itu sekarang DICATAT ULANG bersama uang tagihan (metode+rekening aslinya), sehingga uang
--       pelanggan tidak pernah hilang: uang total = uang tagihan + uang muka kwitansi; tagihan dilunasi lebih dulu, sisanya uang muka baru.
--   M1  keadaan B: pembatalan penerimaan terdahulu yang juga membatalkan uang muka kwitansi -> ditolak (UANG_MUKA_BATAL), tidak ditebak.
--   M2  rekening asal tiap bagian uang harus sama dengan rekening yang dipakai pencatatan ulang (peta rekening sekarang) -> beda = KAS_BERBEDA.
--   M3  uang Tunai yang masih berada di laci shift kasir LAIN yang masih terbuka -> ditolak (TUNAI_SHIFT_LAIN); Tunai tanpa laci
--       (pelunasan piutang tanpa kwitansi) -> ditolak (TUNAI_TANPA_LACI). Uang laci tidak pernah berpindah shift.
--       Keadaan B (review ulang M3b): Tunai yang sudah dibatalkan hanya dicatat ulang bila laci tempat uang itu dikeluarkan = shift terbuka
--       pemanggil; tanpa laci (TUNAI_TANPA_LACI) atau laci shift yang sudah ditutup (TUNAI_SHIFT_TUTUP) ditolak.
--   M4  penarikan baris rekam medis oleh Edit tagihan TIDAK berlaku untuk tagihan rawat inap/tahap (baris kembali menunggu ditagih seperti dulu).
--   m1  kunjungan dikunci sebelum tagihan (urutan sama dengan edit/batal penerimaan); m3 baris yang masih ditagih di tagihan aktif LAIN
--       pada kunjungan yang sama tidak ditarik; m4 baris racikan tidak pernah ditarik oleh pembantu ini.

-- ============================================================== jejak
create table if not exists clinic_private.paid_invoice_corrections (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  actor_id uuid not null,
  actor_role text not null,
  visit_id uuid not null,
  invoice_id uuid not null,   -- tanpa FK: baris jejak tidak boleh menghalangi pekerjaan lain pada tagihan
  invoice_no text not null,
  state text not null check (state in ('A', 'B')),
  reason text not null,
  request_key text not null unique,
  request_hash text not null,
  removed_lines jsonb not null,
  added_lines jsonb not null,
  total_before numeric(15,2) not null,
  total_after numeric(15,2) not null,
  received numeric(15,2) not null,
  paid_to_invoice numeric(15,2) not null,
  advance_amount numeric(15,2) not null default 0,
  advance_carried numeric(15,2) not null default 0,   -- B1: uang muka kwitansi lama yang ikut dicatat ulang
  carried_advance_ids uuid[] not null default array[]::uuid[],
  still_due numeric(15,2) not null default 0,
  parts jsonb not null,
  cancellation_id uuid,
  receipt_id uuid,
  advance_id uuid,
  result jsonb not null
);
revoke all on clinic_private.paid_invoice_corrections from public, anon, authenticated, service_role;
alter table clinic_private.paid_invoice_corrections enable row level security;
create trigger paid_invoice_corrections_immutable before update or delete on clinic_private.paid_invoice_corrections
  for each row execute function public.clinic_record_correction_immutable();
create trigger paid_invoice_corrections_no_truncate before truncate on clinic_private.paid_invoice_corrections
  for each statement execute function public.clinic_record_correction_immutable();
create trigger zz_admin_online_write_fence before insert or update or delete or truncate on clinic_private.paid_invoice_corrections
  for each statement execute function admin_online_private.write_fence();

-- ============================================================== pembantu: tarik baris resep yang tidak ditagih lagi
create or replace function clinic_private.koreksi_tarik_resep(p_invoice_id uuid, p_visit_id uuid, p_rx uuid[], p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_n integer;
begin
  if v_user is null or p_rx is null or coalesce(array_length(p_rx, 1), 0) = 0 then return 0; end if;
  -- M4: tagihan rawat inap/tahap TIDAK menarik baris: baris yang dibuang kembali menunggu ditagih di tahap berikutnya (perilaku lama).
  if exists (select 1 from public.invoices i where i.id = p_invoice_id and i.stage_billing)
     or exists (select 1 from public.inpatient_records r where r.visit_id = p_visit_id) then
    return 0;
  end if;
  insert into clinic_private.record_edit_permits values (txid_current(), v_user, p_visit_id);
  update public.prescription_items pi set billing_withdrawn_at = clock_timestamp(), billing_withdrawn_by = v_user,
    billing_withdrawal_reason = left('Koreksi tagihan (baris dibuang): ' || coalesce(p_reason, ''), 1000)
  where pi.id = any (p_rx) and pi.billing_withdrawn_at is null and pi.compound_recipe_id is null
    and coalesce(pi.jenis, '') <> 'racikan'
    and exists (select 1 from public.medical_records m where m.id = pi.medical_record_id and m.visit_id = p_visit_id)
    -- m3: baris yang masih ditagih di tagihan AKTIF mana pun (bukan hanya tagihan ini) tidak ditarik
    and not exists (select 1 from public.invoice_items l join public.invoices i on i.id = l.invoice_id
                    where l.prescription_item_id = pi.id and i.voided_at is null);
  get diagnostics v_n = row_count;
  delete from clinic_private.record_edit_permits where transaction_id = txid_current();
  return v_n;
end $$;
revoke all on function clinic_private.koreksi_tarik_resep(uuid, uuid, uuid[], text) from public, anon, authenticated, service_role;

-- ============================================================== patch clinic_edit_invoice_core (jangkar tepat satu, gagal tertutup)
do $patch$
declare d text; sig regprocedure; p record;
begin
  sig := to_regprocedure('public.clinic_edit_invoice_core(uuid,text,jsonb,jsonb)');
  if sig is null then raise exception 'KOREKSI_BAYAR: clinic_edit_invoice_core tidak ada'; end if;
  d := pg_get_functiondef(sig);
  if position('koreksi_tarik_resep' in d) > 0 then return; end if;   -- sudah terpasang
  for p in select * from (values
    (E'  v_hdate date; -- B3_TANGGAL_ASLI', E'  v_old_rx uuid[]; -- KOREKSI_BAYAR\n  v_hdate date; -- B3_TANGGAL_ASLI'),
    (E'salesperson_id,promo_discount)\n    values(p_invoice_id', E'salesperson_id,promo_discount,package_item_id,package_qty)\n    values(p_invoice_id'),
    (E'and o.item_id is not distinct from v_item),null));\n  end loop;',
     E'and o.item_id is not distinct from v_item),null),\n      nullif(v_line->>''package_item_id'','''')::uuid,nullif(v_line->>''package_qty'','''')::numeric);\n  end loop;'),
    (E'  delete from public.invoice_items where invoice_id=p_invoice_id and id=any(v_service_old_ids);\n',
     E'  -- KOREKSI_BAYAR: baris resep dari baris tagihan yang dibuang ditarik dari penagihan (tetap terlihat di rekam medis, tidak ditagih lagi).\n'
     || E'  select coalesce(array_agg(distinct o.prescription_item_id),array[]::uuid[]) into v_old_rx from public.invoice_items o\n'
     || E'    where o.invoice_id=p_invoice_id and o.id=any(v_service_old_ids) and o.prescription_item_id is not null;\n'
     || E'  delete from public.invoice_items where invoice_id=p_invoice_id and id=any(v_service_old_ids);\n'
     || E'  perform clinic_private.koreksi_tarik_resep(p_invoice_id,v_visit.id,v_old_rx,v_reason);\n')
  ) as t(old_text, new_text) loop
    if (length(d) - length(replace(d, p.old_text, ''))) / length(p.old_text) <> 1 then
      raise exception 'KOREKSI_BAYAR: jangkar clinic_edit_invoice_core harus tepat satu: %', left(p.old_text, 60);
    end if;
    d := replace(d, p.old_text, p.new_text);
  end loop;
  execute d;
end $patch$;

-- ============================================================== prasyarat + keadaan (dipakai fungsi inti, konteks, dan banner)
-- Mengembalikan {state: 'A'|'B'|null, received, received_invoice, advance_carry, advance_carry_ids, parts[], sources[], refuse:{code,message}|null}.
-- A = uang masih tercatat; B = penerimaan sudah dibatalkan. received = SEMUA uang yang dicatat ulang (uang tagihan + uang muka kwitansi yang
-- ikut batal, B1); parts = per metode (dikirim ke clinic_receive_visit_payment); sources = per metode+rekening asal (untuk M2).
-- Pemeriksaan laci (M3) memakai shift klinik terbuka milik pemanggil (auth.uid()).
create or replace function clinic_private.koreksi_bayar_prasyarat(p_invoice_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_inv public.invoices%rowtype; v_vis public.visits%rowtype; v_state text; v_recv numeric(15,2); v_parts jsonb := '[]'::jsonb;
  v_src jsonb := '[]'::jsonb; v_direct numeric(15,2) := 0; v_c public.clinic_receipt_cancellations%rowtype; v_sum numeric(15,2);
  v_refuse jsonb := null; v_el jsonb; v_rid uuid; v_method text; v_scan jsonb; v_r jsonb; v_adv public.clinic_customer_advances%rowtype;
  v_carry numeric(15,2) := 0; v_carry_ids uuid[] := array[]::uuid[]; v_carry_nos text[] := array[]::text[]; v_rows jsonb; v_n numeric(15,2);
  v_my_shift uuid; v_code text; v_sh public.cashier_shifts%rowtype; v_inv_sum numeric(15,2);
begin
  select * into v_inv from public.invoices where id = p_invoice_id;
  if not found then return jsonb_build_object('state', null, 'refuse', jsonb_build_object('code', 'TAGIHAN', 'message', 'Tagihan tidak ditemukan.')); end if;
  select * into v_vis from public.visits where id = v_inv.visit_id;
  -- uang tercatat = penerimaan langsung di kepala tagihan (Lunas sekali bayar / DP) + baris pembayaran bersih
  v_direct := case when v_inv.paid_status = 'Lunas' and not exists (select 1 from public.invoice_payments where invoice_id = p_invoice_id) then v_inv.total
                   else coalesce(v_inv.dp_amount, 0) end;
  v_recv := v_direct + coalesce((select sum(p.amount) from public.invoice_payments p where p.invoice_id = p_invoice_id), 0);
  if v_inv.voided_at is not null then
    v_refuse := jsonb_build_object('code', 'TAGIHAN_BATAL', 'message', 'Tagihan ini sudah dibatalkan (void).');
  elsif v_inv.request_key is null or v_inv.invoice_no is null then
    v_refuse := jsonb_build_object('code', 'TAGIHAN_BELUM_TERBIT', 'message', 'Tagihan belum selesai tersimpan.');
  elsif v_inv.stage_billing or exists (select 1 from public.inpatient_records r where r.visit_id = v_inv.visit_id) then
    v_refuse := jsonb_build_object('code', 'RAWAT_INAP', 'message', 'Tagihan rawat inap/tahap dikoreksi lewat Tagihan rawat inap (Tarik baris), bukan dari sini.');
  elsif v_inv.correction_pending then
    v_refuse := jsonb_build_object('code', 'KOREKSI_BERJALAN', 'message', 'Tagihan sedang dalam koreksi (Void & Terbitkan Ulang). Selesaikan koreksinya lebih dulu.');
  elsif coalesce(v_inv.discount, 0) <> 0 or coalesce(v_inv.tax, 0) <> 0 or v_inv.voucher_code is not null or v_inv.campaign_code is not null
     or exists (select 1 from public.invoice_items i where i.invoice_id = p_invoice_id and (coalesce(i.diskon_persen, 0) <> 0 or coalesce(i.promo_discount, 0) <> 0)) then
    v_refuse := jsonb_build_object('code', 'DISKON', 'message', 'Tagihan memakai diskon, promo, voucher atau pajak. Versi ini belum menghitung ulang diskon; pakai Batalkan penerimaan + Edit tagihan atau minta bantuan.');
  elsif exists (select 1 from public.clinic_refunds where invoice_id = p_invoice_id)
     or exists (select 1 from public.clinic_refund_requests where invoice_id = p_invoice_id and status in ('pending', 'diproses')) then
    v_refuse := jsonb_build_object('code', 'SUDAH_REFUND', 'message', 'Tagihan ini sudah/sedang direfund. Selesaikan atau batalkan refund-nya lebih dulu.');
  elsif exists (select 1 from public.clinic_demo_invoice_snapshots where invoice_id = p_invoice_id) then
    v_refuse := jsonb_build_object('code', 'DEMO', 'message', 'Tagihan DEMO terkunci.');
  elsif exists (select 1 from public.clinic_payment_corrections c where c.invoice_id = p_invoice_id) then
    v_refuse := jsonb_build_object('code', 'METODE_DIKOREKSI', 'message', 'Metode bayar tagihan ini pernah dikoreksi; rekonsiliasi pembayaran asal diperlukan, tidak bisa otomatis.');
  elsif exists (select 1 from public.invoice_payments p where p.invoice_id = p_invoice_id and (p.metode = 'Uang Muka' or p.transferred_from is not null))
     or exists (select 1 from public.clinic_advance_applications a where a.invoice_id = p_invoice_id and a.released_at is null) then
    v_refuse := jsonb_build_object('code', 'UANG_MUKA', 'message', 'Tagihan dibayar dengan uang muka atau uang pindahan. Versi ini belum mendukungnya; batalkan penerimaan lebih dulu lewat jalur yang ada.');
  end if;
  -- shift klinik terbuka milik pemanggil di cabang ini (laci tujuan pencatatan ulang)
  select s.id into v_my_shift from public.cashier_shifts s
   where s.branch_id = v_vis.branch_id and s.opened_by = auth.uid() and s.shift_type = 'klinik' and s.status = 'open'
   order by s.opened_at desc nulls last, s.id limit 1;

  if v_recv > 0 then
    v_state := 'A';
    if v_refuse is null then
      -- Pembatalan memakai pemindaian yang SAMA; penolakannya diteruskan dengan pesan aslinya (tanpa menulis apa pun).
      v_scan := clinic_private.cancel_receipt_scan(p_invoice_id);
      if jsonb_typeof(v_scan -> 'refuse') = 'object' then
        v_refuse := jsonb_build_object('code', 'PENERIMAAN_' || (v_scan #>> '{refuse,code}'), 'message', v_scan #>> '{refuse,message}');
      end if;
    end if;
    if v_refuse is null then
      -- (a) uang tagihan: kepala tagihan (rekening dari jurnal, sama dengan yang dibalik pembatalan) + baris pembayaran bersih per metode+rekening
      if v_direct > 0 then
        v_src := jsonb_build_array(jsonb_build_object('method', v_inv.metode_bayar, 'amount', v_direct, 'kas_code', v_scan #>> '{direct,kas_code}', 'kind', 'tagihan'));
      end if;
      select v_src || coalesce(jsonb_agg(jsonb_build_object('method', t.metode, 'amount', t.s, 'kas_code', t.kas_code, 'kind', 'tagihan') order by t.metode, t.kas_code), '[]'::jsonb)
        into v_src
        from (select p.metode::text metode, p.kas_code::text kas_code, sum(p.amount) s from public.invoice_payments p
              where p.invoice_id = p_invoice_id group by 1, 2 having sum(p.amount) <> 0) t;
      -- (b) kwitansi: tidak boleh mencakup tagihan lain; uang muka sisa kwitansi (ikut dibatalkan utuh) dicatat ulang (B1)
      for v_r in select e from jsonb_array_elements(coalesce(v_scan -> 'receipts', '[]'::jsonb)) e loop
        if jsonb_array_length(coalesce(v_r -> 'other_invoices', '[]'::jsonb)) > 0 then
          v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'KWITANSI_GABUNGAN', 'message',
            format('Kwitansi %s juga membayar tagihan lain; koreksi dari sini akan membuat tagihan lain itu belum lunas. Batalkan penerimaannya lewat jalur yang ada.', v_r ->> 'no')));
        end if;
        if jsonb_typeof(v_r -> 'advance') = 'object' then
          select * into v_adv from public.clinic_customer_advances a where a.id = (v_r #>> '{advance,id}')::uuid;
          if not found or v_adv.status <> 'aktif' or coalesce(v_adv.applied, 0) <> 0 or coalesce(v_adv.refunded_amount, 0) <> 0 or coalesce(v_adv.refund_reserved, 0) <> 0 then
            v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'UANG_MUKA_KWITANSI', 'message',
              format('Uang muka %s dari kwitansi %s sudah dipakai/dikembalikan; tidak bisa dicatat ulang otomatis.', v_r #>> '{advance,no}', v_r ->> 'no')));
          else
            select coalesce(jsonb_agg(jsonb_build_object('method', t.metode, 'amount', t.sisa, 'kas_code', t.kas_code, 'kind', 'uang_muka') order by t.metode, t.kas_code), '[]'::jsonb),
                   coalesce(sum(t.sisa), 0)
              into v_rows, v_n
              from (select pt.metode::text metode, pt.kas_code::text kas_code,
                           sum(pt.amount) - coalesce((select sum(al.amount) from clinic_private.receipt_allocations(v_adv.receipt_id) al
                                                      where al.kas_code = pt.kas_code and al.metode = pt.metode), 0) sisa
                    from public.clinic_payment_receipt_parts pt where pt.receipt_id = v_adv.receipt_id group by 1, 2) t
             where t.sisa <> 0;
            if v_n is distinct from v_adv.amount or exists (select 1 from jsonb_array_elements(v_rows) e where (e ->> 'amount')::numeric < 0) then
              v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'UANG_MUKA_TIDAK_COCOK', 'message',
                format('Sisa uang kwitansi %s per rekening tidak sama dengan uang muka %s; tidak ditebak.', v_r ->> 'no', v_adv.no_uang_muka)));
            else
              v_src := v_src || v_rows; v_carry := v_carry + v_adv.amount;
              v_carry_ids := v_carry_ids || v_adv.id; v_carry_nos := v_carry_nos || v_adv.no_uang_muka::text;
            end if;
          end if;
        end if;
        -- M3: bagian Tunai kwitansi masih di laci shift lain yang terbuka
        if exists (select 1 from jsonb_array_elements(coalesce(v_r -> 'parts', '[]'::jsonb)) pt where pt ->> 'metode' = 'Tunai') and v_r ->> 'shift_id' is not null then
          select * into v_sh from public.cashier_shifts where id = (v_r ->> 'shift_id')::uuid;
          if found and v_sh.status = 'open' and v_sh.id is distinct from v_my_shift then
            v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_SHIFT_LAIN', 'message',
              format('Uang Tunai kwitansi %s masih di laci shift kasir lain yang belum ditutup. Tutup shift itu dulu (atau kasir itu yang mengoreksi), supaya uang laci tidak berpindah shift.', v_r ->> 'no')));
          end if;
        end if;
      end loop;
      -- M3: Tunai di kepala tagihan / bagian checkout ada di laci shift tagihan; shift lain yang masih terbuka = tolak
      if ((v_inv.metode_bayar = 'Tunai' and v_direct > 0)
          or exists (select 1 from jsonb_array_elements(coalesce(v_scan -> 'payments', '[]'::jsonb)) e where e ->> 'metode' = 'Tunai' and (e ->> 'checkout')::boolean))
         and v_inv.shift_id is not null then
        select * into v_sh from public.cashier_shifts where id = v_inv.shift_id;
        if found and v_sh.status = 'open' and v_sh.id is distinct from v_my_shift then
          v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_SHIFT_LAIN', 'message',
            'Uang Tunai tagihan ini masih di laci shift kasir lain yang belum ditutup. Tutup shift itu dulu (atau kasir itu yang mengoreksi), supaya uang laci tidak berpindah shift.'));
        end if;
      end if;
      -- M3: pelunasan Tunai tanpa kwitansi dan bukan checkout tidak pernah masuk laci mana pun; pencatatan ulang akan menambah laci pelaku
      if exists (select 1 from jsonb_array_elements(coalesce(v_scan -> 'payments', '[]'::jsonb)) e
                 where e ->> 'metode' = 'Tunai' and not coalesce((e ->> 'checkout')::boolean, false)) then
        v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_TANPA_LACI', 'message',
          'Sebagian uang Tunai tagihan ini dicatat sebagai pelunasan piutang tanpa laci kasir; pencatatan ulang akan menambah laci Anda tanpa uang fisik. Koreksi lewat Finance.'));
      end if;
    end if;
  else
    select * into v_c from public.clinic_receipt_cancellations c where c.invoice_id = p_invoice_id order by c.created_at desc, c.id desc limit 1;
    if found and v_inv.paid_status <> 'Lunas' then
      v_state := 'B';
      if v_refuse is null then
        if jsonb_array_length(coalesce(v_c.detail -> 'applications', '[]'::jsonb)) > 0 then
          v_refuse := jsonb_build_object('code', 'UANG_MUKA', 'message', 'Penerimaan yang dibatalkan memakai uang muka; versi ini belum mendukungnya.');
        elsif exists (select 1 from jsonb_array_elements(coalesce(v_c.detail -> 'receipts', '[]'::jsonb)) e where nullif(e ->> 'advance_cancelled', '') is not null) then
          -- M1: uang muka kwitansi ikut dibatalkan oleh pembatalan terdahulu; jumlah/statusnya tidak ditebak
          v_refuse := jsonb_build_object('code', 'UANG_MUKA_BATAL', 'message',
            'Pembatalan penerimaan terdahulu juga membatalkan uang muka dari kwitansi yang sama. Uang muka itu tidak dicatat ulang otomatis; periksa dengan Finance.');
        else
          if coalesce(v_c.direct_amount, 0) > 0 then
            v_src := jsonb_build_array(jsonb_build_object('method', coalesce(v_c.detail #>> '{direct,metode}', v_inv.metode_bayar), 'amount', v_c.direct_amount,
              'kas_code', v_c.detail #>> '{direct,kas_code}', 'kind', 'tagihan'));
          end if;
          for v_el in select e from jsonb_array_elements(coalesce(v_c.detail -> 'payments', '[]'::jsonb)) e loop
            v_src := v_src || jsonb_build_array(jsonb_build_object('method', v_el ->> 'metode', 'amount', (v_el ->> 'amount')::numeric, 'kas_code', v_el ->> 'kas_code', 'kind', 'tagihan'));
          end loop;
          for v_el in select e from jsonb_array_elements(coalesce(v_c.detail -> 'receipts', '[]'::jsonb)) e loop
            v_rid := (v_el ->> 'id')::uuid;
            v_src := v_src || coalesce((select jsonb_agg(jsonb_build_object('method', a.metode, 'amount', a.amount, 'kas_code', a.kas_code, 'kind', 'tagihan'))
              from clinic_private.receipt_allocations(v_rid) a where a.target_invoice_id = p_invoice_id), '[]'::jsonb);
            -- M3/M3b: Tunai kwitansi yang sudah dibatalkan hanya boleh dicatat ulang ke laci TEMPAT uang itu dikeluarkan (= shift terbuka pemanggil).
            -- Laci lain yang masih terbuka, laci yang sudah ditutup, atau tanpa laci (void_shift_id kosong) = ditolak: uang laci tidak berpindah shift.
            if exists (select 1 from jsonb_array_elements(coalesce(v_el -> 'parts', '[]'::jsonb)) pt where pt ->> 'metode' = 'Tunai')
               and (nullif(v_el ->> 'void_shift_id', '') is null or (v_el ->> 'void_shift_id')::uuid is distinct from v_my_shift) then
              select * into v_sh from public.cashier_shifts where id = nullif(v_el ->> 'void_shift_id', '')::uuid;
              if not found then
                v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_TANPA_LACI', 'message',
                  'Uang Tunai kwitansi yang dibatalkan tidak dikeluarkan dari laci mana pun; pencatatan ulang akan menambah laci Anda tanpa uang fisik. Koreksi lewat Finance.'));
              elsif v_sh.status = 'open' then
                v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_SHIFT_LAIN', 'message',
                  'Uang Tunai kwitansi yang dibatalkan dikeluarkan dari laci shift kasir lain yang belum ditutup. Tutup shift itu dulu (atau kasir itu yang mengoreksi).'));
              else
                v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_SHIFT_TUTUP', 'message',
                  'Uang Tunai kwitansi yang dibatalkan dikeluarkan dari laci shift yang sudah ditutup; pencatatan ulang akan menambah laci Anda tanpa uang fisik. Koreksi lewat Finance.'));
              end if;
            end if;
          end loop;
          -- M3/M3b: Tunai kepala/checkout dikeluarkan dari laci shift pembatalan (shift asal terbuka atau shift pelaku pembatalan, atau tanpa laci):
          -- hanya boleh dicatat ulang bila laci itu = shift terbuka pemanggil (saling meniadakan di laci yang sama).
          if coalesce(v_c.cash_amount, 0) > 0 and (v_c.cancel_shift_id is null or v_c.cancel_shift_id is distinct from v_my_shift) then
            select * into v_sh from public.cashier_shifts where id = v_c.cancel_shift_id;
            if not found then
              v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_TANPA_LACI', 'message',
                'Uang Tunai yang dibatalkan tidak dikeluarkan dari laci mana pun (pembatalan tanpa shift); pencatatan ulang akan menambah laci Anda tanpa uang fisik. Koreksi lewat Finance.'));
            elsif v_sh.status = 'open' then
              v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_SHIFT_LAIN', 'message',
                'Uang Tunai yang dibatalkan dikeluarkan dari laci shift kasir lain yang belum ditutup. Tutup shift itu dulu (atau kasir itu yang mengoreksi).'));
            else
              v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_SHIFT_TUTUP', 'message',
                'Uang Tunai yang dibatalkan dikeluarkan dari laci shift yang sudah ditutup; pencatatan ulang akan menambah laci Anda tanpa uang fisik. Koreksi lewat Finance.'));
            end if;
          end if;
          if exists (select 1 from jsonb_array_elements(coalesce(v_c.detail -> 'payments', '[]'::jsonb)) e
                 where e ->> 'metode' = 'Tunai' and not coalesce((e ->> 'checkout')::boolean, false)) then
            v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_TANPA_LACI', 'message',
              'Sebagian uang Tunai tagihan ini dicatat sebagai pelunasan piutang tanpa laci kasir; pencatatan ulang akan menambah laci Anda tanpa uang fisik. Koreksi lewat Finance.'));
          end if;
          v_recv := coalesce((select sum((e ->> 'amount')::numeric) from jsonb_array_elements(v_src) e), 0);
          if v_refuse is null and (v_recv <= 0 or v_recv is distinct from v_c.total_amount) then
            v_refuse := jsonb_build_object('code', 'JEJAK_TIDAK_COCOK', 'message', 'Jumlah uang pada jejak pembatalan penerimaan tidak dapat dipastikan; tidak ditebak. Periksa dengan Finance.');
          end if;
        end if;
      end if;
    elsif v_refuse is null then
      v_refuse := jsonb_build_object('code', 'BELUM_DIBAYAR', 'message', 'Tagihan ini belum pernah dibayar. Pakai Edit tagihan biasa.');
    end if;
  end if;
  if v_refuse is null then
    -- metode valid; rekening asal = rekening pencatatan ulang (M2); jumlah uang tagihan sama dengan uang tercatat
    for v_el in select e from jsonb_array_elements(v_src) e loop
      v_method := v_el ->> 'method';
      if v_method is null or v_method not in ('Tunai', 'Transfer', 'Debit', 'Kredit', 'QRIS', 'E-Wallet') then
        v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'METODE', 'message', 'Metode pembayaran tagihan tidak dikenal; tidak ditebak.'));
        continue;
      end if;
      if (v_el ->> 'amount')::numeric <= 0 then
        v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'JUMLAH', 'message', 'Rincian uang yang diterima tidak wajar (nol/negatif per rekening); tidak ditebak.'));
      end if;
      begin
        v_code := clinic_private.kas_code(v_method, v_vis.branch_id);
      exception when others then
        v_code := null;
      end;
      if v_code is null or v_code is distinct from (v_el ->> 'kas_code') then
        v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'KAS_BERBEDA', 'message',
          format('Uang %s %s dulu masuk rekening %s, sedangkan pencatatan ulang sekarang memakai rekening %s (peta rekening sudah berubah). Tidak ada yang diubah; koreksi lewat Finance.',
            v_method, to_char((v_el ->> 'amount')::numeric, 'FM999G999G999G990'), coalesce(v_el ->> 'kas_code', '?'), coalesce(v_code, '?'))));
      end if;
    end loop;
    select coalesce(sum((e ->> 'amount')::numeric), 0) into v_inv_sum from jsonb_array_elements(v_src) e where e ->> 'kind' = 'tagihan';
    if v_refuse is null and v_inv_sum is distinct from v_recv then
      v_refuse := jsonb_build_object('code', 'JUMLAH', 'message', 'Rincian uang yang diterima tidak sama dengan total tercatat; tidak ditebak.');
    end if;
    -- satu entri per metode (urut metode) untuk pencatatan ulang
    select coalesce(jsonb_agg(jsonb_build_object('method', t.m, 'amount', t.s) order by t.m), '[]'::jsonb) into v_parts
      from (select e ->> 'method' m, sum((e ->> 'amount')::numeric) s from jsonb_array_elements(v_src) e group by 1) t;
    select coalesce(sum((e ->> 'amount')::numeric), 0) into v_sum from jsonb_array_elements(v_parts) e;
    if v_refuse is null and v_sum is distinct from v_recv + v_carry then
      v_refuse := jsonb_build_object('code', 'JUMLAH', 'message', 'Rincian uang yang diterima tidak sama dengan total tercatat; tidak ditebak.');
    end if;
  end if;
  return jsonb_build_object('state', v_state, 'received', v_recv + v_carry, 'received_invoice', v_recv, 'advance_carry', v_carry,
    'advance_carry_ids', to_jsonb(v_carry_ids), 'advance_carry_nos', to_jsonb(v_carry_nos),
    'parts', case when v_refuse is null then v_parts else '[]'::jsonb end, 'sources', v_src, 'refuse', v_refuse, 'invoice_no', v_inv.invoice_no,
    'total', v_inv.total, 'visit_id', v_inv.visit_id, 'branch_id', v_vis.branch_id, 'customer_id', v_vis.customer_id);
end $$;
revoke all on function clinic_private.koreksi_bayar_prasyarat(uuid) from public, anon, authenticated, service_role;

-- ============================================================== inti
create or replace function clinic_private.koreksi_bayar_actor() returns text language plpgsql stable security definer set search_path = '' as $$
declare v_role text;
begin
  -- Peran: Owner selalu; peran lain hanya bila Owner memberi izin 'klinik.batalkan_penerimaan' (Akses Grup) DAN termasuk daftar edit tagihan.
  if clinic_private.cancel_receipt_actor() is null then return null; end if;
  select p.role::text into v_role from public.profiles p where p.id = auth.uid() and p.is_active;
  if v_role = any (array['OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE']) then return v_role; end if;
  return null;
end $$;
revoke all on function clinic_private.koreksi_bayar_actor() from public, anon, authenticated, service_role;

create or replace function clinic_private.koreksi_bayar(p_invoice_id uuid, p_remove jsonb, p_add jsonb, p_reason text, p_request_key text, p_dry boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_min_reason constant int := 5; c_max_lines constant int := 50;
  v_user uuid := auth.uid(); v_role text;
  v_reason text := btrim(coalesce(p_reason, '')); v_key text := btrim(coalesce(p_request_key, ''));
  v_pre jsonb; v_state text; v_received numeric(15,2); v_parts jsonb;
  v_vis public.visits%rowtype; v_inv public.invoices%rowtype; v_after public.invoices%rowtype;
  v_hash text; v_prior clinic_private.paid_invoice_corrections%rowtype;
  v_row jsonb; v_id uuid; v_rm_inv uuid[] := array[]::uuid[]; v_rm_rx uuid[] := array[]::uuid[];
  v_line public.invoice_items%rowtype; v_rx public.prescription_items%rowtype;
  v_lines jsonb := '[]'::jsonb; v_removed jsonb := '[]'::jsonb; v_added jsonb := '[]'::jsonb; v_orphans jsonb := '[]'::jsonb;
  v_item public.items%rowtype; v_qty numeric; v_price numeric; v_unit text; v_new jsonb; v_pk uuid; v_pq numeric;
  v_subtotal numeric(15,2); v_total_before numeric(15,2); v_edit_key text; v_cancel jsonb; v_cancel_id uuid;
  v_receipt uuid; v_adv public.clinic_customer_advances%rowtype; v_paid_inv numeric(15,2); v_still numeric(15,2); v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_audit uuid := gen_random_uuid(); v_result jsonb; v_mrow jsonb; v_cnt int; v_n int; v_old_pi numeric; v_comp record; v_need numeric; v_have numeric;
  v_open_orphans uuid[]; v_received_inv numeric(15,2); v_carry numeric(15,2); v_carry_ids uuid[];
begin
  if coalesce(auth.role(), '') <> 'authenticated' or v_user is null then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: pengguna tidak terautentikasi';
  end if;
  v_role := clinic_private.koreksi_bayar_actor();
  if v_role is null then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: koreksi tindakan setelah bayar hanya untuk Owner (atau peran yang diberi izin "Batalkan penerimaan")';
  end if;
  if p_dry then
    v_key := 'dry-' || gen_random_uuid()::text; v_reason := 'pratinjau';
  end if;
  if not p_dry and (length(regexp_replace(v_reason, '\s', '', 'g')) < c_min_reason or length(v_reason) > 500) then
    raise exception using errcode = 'P0001', message = 'REASON_REQUIRED: alasan wajib diisi (minimal 5 huruf, maksimal 500)';
  end if;
  if not p_dry and (v_key = '' or length(v_key) > 80) then
    raise exception using errcode = 'P0001', message = 'REASON_REQUIRED: kunci permintaan wajib diisi (1-80 karakter)';
  end if;
  if jsonb_typeof(p_remove) is distinct from 'array' or jsonb_typeof(p_add) is distinct from 'array'
     or jsonb_array_length(p_remove) + jsonb_array_length(p_add) = 0
     or jsonb_array_length(p_remove) > c_max_lines or jsonb_array_length(p_add) > c_max_lines then
    raise exception using errcode = 'P0001', message = 'LINE_INVALID: pilih baris yang diganti/dibuang atau item pengganti';
  end if;
  select v.* into v_vis from public.visits v join public.invoices i on i.visit_id = v.id where i.id = p_invoice_id;
  if not found or not public.user_can_access_branch(v_vis.branch_id) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: koreksi: tagihan tidak ditemukan atau cabang tidak diizinkan';
  end if;
  -- koordinator tagihan kunjungan (sama dengan kasir, edit, batal penerimaan), lalu kunci idempotensi, baru baris
  perform clinic_private.billing_lock(clinic_private.billing_keys_invoice(p_invoice_id));
  if not public.user_can_access_branch(v_vis.branch_id) or clinic_private.koreksi_bayar_actor() is null then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: koreksi tindakan setelah bayar hanya untuk Owner (atau peran yang diberi izin "Batalkan penerimaan")';
  end if;
  v_hash := md5(jsonb_build_array(p_invoice_id::text, v_reason, p_remove, p_add)::text);
  if not p_dry then
    perform pg_advisory_xact_lock(hashtextextended('koreksi-bayar:' || v_key, 0));
    select * into v_prior from clinic_private.paid_invoice_corrections where request_key = v_key;
    if found then
      if v_prior.actor_id is distinct from v_user or v_prior.invoice_id is distinct from p_invoice_id or v_prior.request_hash is distinct from v_hash then
        raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT: kunci permintaan sudah dipakai untuk koreksi yang berbeda';
      end if;
      return v_prior.result || jsonb_build_object('replayed', true);
    end if;
  end if;
  v_pre := clinic_private.koreksi_bayar_prasyarat(p_invoice_id);
  if v_pre -> 'refuse' is not null and jsonb_typeof(v_pre -> 'refuse') = 'object' then
    raise exception using errcode = 'P0001', message = 'KOREKSI_' || (v_pre #>> '{refuse,code}') || ': ' || (v_pre #>> '{refuse,message}');
  end if;
  v_state := v_pre ->> 'state'; v_received := (v_pre ->> 'received')::numeric; v_parts := v_pre -> 'parts';
  -- B1: v_received = SEMUA uang yang dicatat ulang (uang tagihan + uang muka kwitansi yang ikut batal); v_received_inv = uang tagihan saja
  v_received_inv := (v_pre ->> 'received_invoice')::numeric; v_carry := coalesce((v_pre ->> 'advance_carry')::numeric, 0);
  select coalesce(array_agg(x::uuid), array[]::uuid[]) into v_carry_ids from jsonb_array_elements_text(coalesce(v_pre -> 'advance_carry_ids', '[]'::jsonb)) x;
  if v_received is distinct from v_received_inv + v_carry or v_parts is null or jsonb_array_length(v_parts) = 0 then
    raise exception using errcode = 'P0001', message = 'KOREKSI_JUMLAH: rincian uang tidak lengkap; tidak ada yang diubah';
  end if;

  -- Periode, shift: pesan jelas SEBELUM ada yang ditulis (fungsi dalam akan menolak juga).
  begin
    perform public.inventory_assert_open_date(current_date);
  exception when others then
    raise exception using errcode = 'P0001', message = 'PERIOD_LOCKED: ' || sqlerrm;
  end;
  if exists (select 1 from public.accounting_locks l where l.id and l.closed_until is not null and l.closed_until >= v_today) then
    raise exception using errcode = 'P0001', message = format('PERIOD_LOCKED: periode akuntansi sampai %s sudah ditutup; koreksi dibukukan hari ini', (select closed_until from public.accounting_locks where id));
  end if;
  if not exists (select 1 from public.cashier_shifts s where s.branch_id = v_vis.branch_id and s.opened_by = v_user and s.shift_type = 'klinik' and s.status = 'open') then
    raise exception using errcode = 'P0001', message = 'SHIFT_BELUM_DIBUKA: buka shift klinik Anda dulu; uang yang dicatat ulang masuk ke shift Anda';
  end if;

  -- m1: urutan kunci sama dengan edit tagihan / batal penerimaan: kunjungan -> tagihan -> baris
  perform 1 from public.visits where id = v_vis.id for update;
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  v_total_before := v_inv.total;

  -- Baris yang diminta: id valid, tidak dobel.
  for v_row in select value from jsonb_array_elements(p_remove) loop
    if jsonb_typeof(v_row) is distinct from 'object' then
      raise exception using errcode = 'P0001', message = 'LINE_INVALID: baris tidak valid';
    end if;
    begin
      v_id := nullif(v_row ->> 'invoice_item_id', '')::uuid;
      v_pk := nullif(v_row ->> 'prescription_item_id', '')::uuid;
    exception when others then
      raise exception using errcode = 'P0001', message = 'LINE_INVALID: baris tidak valid';
    end;
    if (v_id is null) = (v_pk is null) or v_id = any (v_rm_inv) or v_pk = any (v_rm_rx) then
      raise exception using errcode = 'P0001', message = 'LINE_INVALID: tiap baris diisi invoice_item_id ATAU prescription_item_id, tanpa dobel';
    end if;
    if v_id is not null then v_rm_inv := v_rm_inv || v_id; else v_rm_rx := v_rm_rx || v_pk; end if;
  end loop;

  -- Baris tagihan yang tetap: dibangun dari baris sekarang. Baris dibuang: wajib milik tagihan ini.
  for v_line in select * from public.invoice_items ii where ii.invoice_id = p_invoice_id order by ii.created_at, ii.id for update loop
    if v_line.id = any (v_rm_inv) then
      v_removed := v_removed || jsonb_build_array(jsonb_build_object('invoice_item_id', v_line.id, 'deskripsi', v_line.deskripsi, 'qty', v_line.qty, 'harga', v_line.harga,
        'jenis', v_line.jenis, 'item_id', v_line.item_id, 'prescription_item_id', v_line.prescription_item_id, 'package_item_id', v_line.package_item_id));
      continue;
    end if;
    if v_line.compound_recipe_id is not null or (v_line.jenis = 'obat' and v_line.item_id is null) then
      raise exception using errcode = 'P0001', message = format('RECIPE_LINKED: baris %s (racikan/tanpa master) tidak bisa ikut dikoreksi dari sini', v_line.deskripsi);
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'description', v_line.deskripsi, 'qty', v_line.qty, 'price', v_line.harga, 'kind', v_line.jenis, 'discount_percent', coalesce(v_line.diskon_persen, 0),
      'item_id', v_line.item_id, 'prescription_item_id', v_line.prescription_item_id, 'unit', v_line.satuan, 'service_performers', v_line.service_performers,
      'source_invoice_item_id', v_line.id, 'salesperson_id', v_line.salesperson_id, 'package_item_id', v_line.package_item_id, 'package_qty', v_line.package_qty)));
  end loop;
  if (select count(*) from unnest(v_rm_inv) x) <> jsonb_array_length(v_removed) then
    raise exception using errcode = 'P0001', message = 'LINE_INVALID: baris tidak ditemukan pada tagihan ini';
  end if;
  -- Baris rekam medis yatim (sudah tidak ada di tagihan, belum ditarik): boleh ditarik dari penagihan.
  for v_id in select x from unnest(v_rm_rx) x order by x loop
    select * into v_rx from public.prescription_items pi where pi.id = v_id for update;
    if not found or not exists (select 1 from public.medical_records m where m.id = v_rx.medical_record_id and m.visit_id = v_vis.id) then
      raise exception using errcode = 'P0001', message = 'LINE_INVALID: baris rekam medis tidak ditemukan pada kunjungan ini';
    end if;
    if v_rx.billing_withdrawn_at is not null then
      raise exception using errcode = 'P0001', message = format('LINE_WITHDRAWN: %s sudah ditarik dari penagihan', v_rx.nama_obat);
    end if;
    if v_rx.compound_recipe_id is not null or v_rx.jenis = 'racikan' then
      raise exception using errcode = 'P0001', message = format('RECIPE_LINKED: %s adalah racikan; koreksi lewat jalur racikan', v_rx.nama_obat);
    end if;
    if exists (select 1 from public.invoice_items l join public.invoices i on i.id = l.invoice_id
               where l.prescription_item_id = v_rx.id and i.voided_at is null) then
      raise exception using errcode = 'P0001', message = format('LINE_INVALID: %s masih ada di tagihan aktif; pilih barisnya di sisi tagihan', v_rx.nama_obat);
    end if;
    v_orphans := v_orphans || jsonb_build_array(jsonb_build_object('prescription_item_id', v_rx.id, 'nama', v_rx.nama_obat, 'qty', v_rx.qty));
  end loop;

  -- Item pengganti: master aktif Persediaan/Jasa; paket (Grup) datang sebagai baris isinya dengan asal paket, lengkap menurut resep master.
  for v_row in select value from jsonb_array_elements(p_add) loop
    begin
      v_qty := (v_row ->> 'qty')::numeric; v_price := (v_row ->> 'price')::numeric; v_pk := nullif(v_row ->> 'package_item_id', '')::uuid;
      v_pq := nullif(v_row ->> 'package_qty', '')::numeric;
      select * into v_item from public.items i where i.id = (v_row ->> 'item_id')::uuid for share;
    exception when others then
      raise exception using errcode = 'P0001', message = 'LINE_INVALID: item pengganti tidak valid';
    end;
    if jsonb_typeof(v_row) is distinct from 'object' or v_item.id is null or not v_item.is_active or v_item.item_type not in ('Persediaan', 'Jasa')
       or v_qty is null or v_qty <> trunc(v_qty) or v_qty <= 0 or v_qty > 10000 or v_price is null or v_price < 0 or v_price <> round(v_price, 2)
       or (v_pk is null) <> (v_pq is null) or (v_pq is not null and (v_pq <= 0 or v_pq <> trunc(v_pq))) then
      raise exception using errcode = 'P0001', message = 'LINE_INVALID: item pengganti harus barang/jasa aktif (paket dipilih lewat isinya), jumlah bulat, harga tidak negatif';
    end if;
    v_unit := nullif(btrim(v_row ->> 'unit'), '');
    v_new := jsonb_strip_nulls(jsonb_build_object('description', left(v_item.name, 160), 'qty', v_qty, 'price', v_price,
      'kind', case when v_item.item_type = 'Jasa' then 'jasa' else 'obat' end, 'discount_percent', 0, 'item_id', v_item.id, 'unit', v_unit,
      'package_item_id', v_pk, 'package_qty', v_pq));
    v_lines := v_lines || jsonb_build_array(v_new);
    v_added := v_added || jsonb_build_array(v_new || jsonb_build_object('master_price', v_item.sell_price));
  end loop;
  -- Kelengkapan paket: untuk tiap asal paket, isi persis = resep master x jumlah paket (satuan dasar) dan semua isi ada.
  for v_pk in select distinct (e ->> 'package_item_id')::uuid from jsonb_array_elements(p_add) e where nullif(e ->> 'package_item_id', '') is not null loop
    if not exists (select 1 from public.items g where g.id = v_pk and g.item_type = 'Grup' and g.is_active) then
      raise exception using errcode = 'P0001', message = 'LINE_INVALID: paket tidak aktif atau bukan paket';
    end if;
    select count(distinct (e ->> 'package_qty')::numeric) into v_cnt from jsonb_array_elements(p_add) e where (e ->> 'package_item_id')::uuid = v_pk;
    if v_cnt <> 1 then raise exception using errcode = 'P0001', message = 'LINE_INVALID: jumlah paket harus sama untuk semua isi paket'; end if;
    select (e ->> 'package_qty')::numeric into v_pq from jsonb_array_elements(p_add) e where (e ->> 'package_item_id')::uuid = v_pk limit 1;
    for v_comp in
      select c.component_item_id as item_id, sum(c.qty * c.factor) as per_pkg from public.item_group_components c
      join public.items ci on ci.id = c.component_item_id and ci.item_type in ('Persediaan', 'Jasa')
      where c.group_item_id = v_pk group by c.component_item_id
    loop
      select coalesce(sum((e ->> 'qty')::numeric * coalesce(
        (select case when coalesce(nullif(e ->> 'unit', ''), i2.unit) = i2.unit then 1 else (select iu.factor from public.item_units iu where iu.item_id = i2.id and iu.unit = e ->> 'unit') end
           from public.items i2 where i2.id = v_comp.item_id), 1)), 0)
        into v_have from jsonb_array_elements(p_add) e where (e ->> 'package_item_id')::uuid = v_pk and (e ->> 'item_id')::uuid = v_comp.item_id;
      v_need := v_pq * v_comp.per_pkg;
      if abs(v_have - v_need) > 0.0001 then
        raise exception using errcode = 'P0001', message = format('PACKAGE_INCOMPLETE: isi paket %s tidak sesuai resep (perlu %s, ada %s)',
          (select name from public.items where id = v_comp.item_id), trim_scale(v_need), trim_scale(v_have));
      end if;
    end loop;
    if exists (select 1 from jsonb_array_elements(p_add) e where (e ->> 'package_item_id')::uuid = v_pk
        and not exists (select 1 from public.item_group_components c where c.group_item_id = v_pk and c.component_item_id = (e ->> 'item_id')::uuid)) then
      raise exception using errcode = 'P0001', message = 'PACKAGE_INCOMPLETE: ada baris yang bukan isi paket yang dipilih';
    end if;
  end loop;
  if jsonb_array_length(v_lines) = 0 then
    raise exception using errcode = 'P0001', message = 'LAST_LINE: tidak boleh mengosongkan semua baris; untuk membatalkan seluruh tagihan pakai Batalkan tagihan';
  end if;
  v_subtotal := (select round(coalesce(sum((x.value ->> 'qty')::numeric * (x.value ->> 'price')::numeric * (1 - coalesce((x.value ->> 'discount_percent')::numeric, 0) / 100)), 0), 2)
                 from jsonb_array_elements(v_lines) x);
  if v_subtotal <= 0 then
    raise exception using errcode = 'P0001', message = 'LINE_INVALID: total tagihan baru harus lebih dari nol; untuk membatalkan seluruh tagihan pakai Batalkan tagihan';
  end if;
  if v_vis.customer_id is null and v_received > v_subtotal then
    raise exception using errcode = 'P0001', message = 'ADVANCE_INVALID: total baru lebih kecil dari uang diterima dan kunjungan tanpa data pemilik; kelebihan tidak bisa disimpan sebagai uang muka';
  end if;

  -- (1) Keadaan A: balik uang yang tercatat (jurnal, kwitansi, shift) lewat fungsi yang ada.
  if v_state = 'A' then
    v_cancel := public.clinic_cancel_invoice_receipt(p_invoice_id, left(v_key, 80) || ':batal', 'Koreksi tindakan setelah bayar: ' || v_reason, null);
    v_cancel_id := (v_cancel ->> 'cancellation_id')::uuid;
    if coalesce((v_cancel ->> 'amount')::numeric, -1) is distinct from v_received_inv
       or jsonb_array_length(coalesce(v_cancel -> 'other_invoices_unpaid', '[]'::jsonb)) > 0 then
      raise exception using errcode = 'P0001', message = 'KOREKSI_JUMLAH: pembatalan penerimaan tidak sama dengan uang yang dihitung (atau kwitansi mencakup tagihan lain); tidak ada yang diubah';
    end if;
    -- B1: uang muka kwitansi yang ikut dibatalkan harus persis yang dihitung (tidak lebih, tidak kurang); semuanya dicatat ulang di langkah (3)
    if (select count(*) from public.clinic_customer_advances a where a.id = any (v_carry_ids) and a.status = 'batal'
          and coalesce(a.applied, 0) = 0 and coalesce(a.refunded_amount, 0) = 0 and coalesce(a.refund_reserved, 0) = 0) <> cardinality(v_carry_ids)
       or exists (select 1 from public.clinic_customer_advances a join public.clinic_payment_receipts rc on rc.id = a.receipt_id
                  where rc.void_request_key = left(v_key, 80) || ':batal' and not (a.id = any (v_carry_ids))) then
      raise exception using errcode = 'P0001', message = 'KOREKSI_JUMLAH: uang muka kwitansi yang ikut dibatalkan tidak sama dengan yang dihitung; tidak ada yang diubah';
    end if;
  else
    select c.id into v_cancel_id from public.clinic_receipt_cancellations c where c.invoice_id = p_invoice_id order by c.created_at desc, c.id desc limit 1;
  end if;

  -- (2) Ganti baris pada tagihan YANG SAMA lewat jalur edit yang ada (stok, HPP, pendapatan, rekam medis).
  select * into v_inv from public.invoices where id = p_invoice_id;
  v_edit_key := left(v_key, 80) || ':edit';
  perform public.clinic_edit_invoice_with_record(p_invoice_id, v_edit_key, jsonb_build_object(
    'subtotal', v_subtotal, 'discount', 0, 'tax', 0, 'total', v_subtotal, 'paid_status', 'Belum Lunas', 'dp_amount', v_inv.dp_amount,
    'metode_bayar', v_inv.metode_bayar, 'voucher_code', '', 'reason', 'Koreksi tindakan setelah bayar: ' || v_reason), v_lines);
  -- baris rekam medis yatim ditarik dari penagihan (baris dari tagihan yang dibuang sudah ditarik oleh edit tagihan)
  if jsonb_array_length(v_orphans) > 0 then
    perform clinic_private.koreksi_tarik_resep(p_invoice_id, v_vis.id, v_rm_rx, 'Koreksi tindakan setelah bayar: ' || v_reason);
    if (select count(*) from public.prescription_items pi where pi.id = any (v_rm_rx) and pi.billing_withdrawn_at is not null) <> cardinality(v_rm_rx) then
      raise exception using errcode = 'P0001', message = 'LINE_INVALID: baris rekam medis tidak dapat ditarik; tidak ada yang diubah';
    end if;
  end if;

  -- (3) Catat ulang uang yang SUDAH diterima pelanggan dengan metode aslinya; kelebihan = uang muka otomatis.
  v_receipt := public.clinic_receive_visit_payment(v_vis.id, left(v_key, 80) || ':terima', v_today,
    (select jsonb_agg(jsonb_build_object('method', e ->> 'method', 'amount', (e ->> 'amount')::numeric) order by e ->> 'method') from jsonb_array_elements(v_parts) e),
    p_invoice_id, 'Koreksi tindakan setelah bayar ' || v_inv.invoice_no);
  select * into v_after from public.invoices where id = p_invoice_id;
  select * into v_adv from public.clinic_customer_advances a where a.receipt_id = v_receipt;
  v_paid_inv := least(v_received, v_subtotal);
  v_still := greatest(v_subtotal - v_received, 0);
  -- Pemeriksaan akhir: uang tercatat = yang dihitung; sisa sesuai; jurnal seimbang.
  if clinic_private.invoice_received(p_invoice_id) is distinct from v_paid_inv or v_after.total is distinct from v_subtotal
     or coalesce(v_adv.amount, 0) is distinct from greatest(v_received - v_subtotal, 0)
     or (v_still = 0 and v_after.paid_status is distinct from 'Lunas') or (v_still > 0 and v_after.paid_status = 'Lunas') then
    raise exception using errcode = 'P0001', message = 'KOREKSI_JUMLAH: hasil akhir tidak sama dengan hitungan (uang tercatat, uang muka, status); tidak ada yang diubah';
  end if;
  -- B1: uang pelanggan utuh = uang tagihan yang tercatat sekarang + uang muka baru dari kwitansi ini = semua uang yang diterima
  if clinic_private.invoice_received(p_invoice_id) + coalesce(v_adv.amount, 0) is distinct from v_received
     or coalesce((select sum(pt.amount) from public.clinic_payment_receipt_parts pt where pt.receipt_id = v_receipt), 0) is distinct from v_received then
    raise exception using errcode = 'P0001', message = 'KOREKSI_JUMLAH: uang pelanggan tidak utuh sesudah koreksi; tidak ada yang diubah';
  end if;
  if coalesce((select sum(l.debit - l.credit) from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
               where e.source_ref = v_inv.invoice_no and e.source like 'klinik%'), 0) <> 0 then
    raise exception using errcode = 'P0001', message = 'JOURNAL_UNBALANCED: jurnal koreksi tidak seimbang; tidak ada yang diubah';
  end if;

  v_result := jsonb_build_object('status', 'OK', 'dry', p_dry, 'state', v_state, 'invoice_id', p_invoice_id, 'invoice_no', v_inv.invoice_no, 'visit_id', v_vis.id,
    'total_before', v_total_before, 'total_after', v_subtotal, 'received', v_received, 'received_invoice', v_received_inv, 'paid_to_invoice', v_paid_inv,
    'advance_carried', case when v_carry > 0 then jsonb_build_object('amount', v_carry, 'ids', to_jsonb(v_carry_ids), 'nos', v_pre -> 'advance_carry_nos') else null end,
    'selisih', v_subtotal - v_received, 'still_due', v_still,
    'advance', case when v_adv.id is null then null else jsonb_build_object('id', v_adv.id, 'no_uang_muka', v_adv.no_uang_muka, 'amount', v_adv.amount) end,
    'paid_status', v_after.paid_status, 'receipt_id', v_receipt, 'cancellation_id', v_cancel_id, 'parts', v_parts,
    'removed', v_removed, 'orphans', v_orphans, 'added', v_added, 'audit_id', v_audit);
  if p_dry then
    raise exception using errcode = 'P0Z99', message = 'QUOTE', detail = v_result::text;
  end if;
  insert into clinic_private.paid_invoice_corrections(id, actor_id, actor_role, visit_id, invoice_id, invoice_no, state, reason, request_key, request_hash,
    removed_lines, added_lines, total_before, total_after, received, paid_to_invoice, advance_amount, advance_carried, carried_advance_ids, still_due, parts,
    cancellation_id, receipt_id, advance_id, result)
  values (v_audit, v_user, v_role, v_vis.id, p_invoice_id, v_inv.invoice_no, v_state, v_reason, v_key, v_hash,
    v_removed || v_orphans, v_added, v_total_before, v_subtotal, v_received, v_paid_inv, coalesce(v_adv.amount, 0), v_carry, v_carry_ids, v_still, v_parts,
    v_cancel_id, v_receipt, v_adv.id, v_result);
  return v_result;
end $$;
revoke all on function clinic_private.koreksi_bayar(uuid, jsonb, jsonb, text, text, boolean) from public, anon, authenticated, service_role;

-- ============================================================== RPC publik
create or replace function public.clinic_correct_paid_invoice(p_invoice_id uuid, p_remove jsonb, p_add jsonb, p_reason text, p_request_key text)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '8s' as $$
begin
  perform admin_online_private.deny_admin_online();
  return clinic_private.koreksi_bayar(p_invoice_id, p_remove, p_add, p_reason, p_request_key, false);
end $$;
revoke all on function public.clinic_correct_paid_invoice(uuid, jsonb, jsonb, text, text) from public, anon, service_role;
grant execute on function public.clinic_correct_paid_invoice(uuid, jsonb, jsonb, text, text) to authenticated;

create or replace function public.clinic_correct_paid_invoice_quote(p_invoice_id uuid, p_remove jsonb, p_add jsonb)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '8s' as $$
declare v_detail text;
begin
  perform admin_online_private.deny_admin_online();
  begin
    perform clinic_private.koreksi_bayar(p_invoice_id, p_remove, p_add, null, null, true);
  exception when sqlstate 'P0Z99' then
    get stacked diagnostics v_detail = pg_exception_detail;
    return v_detail::jsonb;
  end;
  raise exception using errcode = 'P0001', message = 'LINE_INVALID: pratinjau tidak menghasilkan hasil';
end $$;
revoke all on function public.clinic_correct_paid_invoice_quote(uuid, jsonb, jsonb) from public, anon, service_role;
grant execute on function public.clinic_correct_paid_invoice_quote(uuid, jsonb, jsonb) to authenticated;

-- ============================================================== layar: konteks (hanya yang berhak) + keadaan untuk banner (semua yang boleh melihat tagihan)
create or replace function public.clinic_invoice_receipt_state(p_invoice_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_pre jsonb; v_c public.clinic_receipt_cancellations%rowtype; v_branch uuid;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null then return null; end if;
  select v.branch_id into v_branch from public.visits v join public.invoices i on i.visit_id = v.id where i.id = p_invoice_id;
  if v_branch is null or not public.user_can_access_branch(v_branch) then return null; end if;
  v_pre := clinic_private.koreksi_bayar_prasyarat(p_invoice_id);
  select * into v_c from public.clinic_receipt_cancellations c where c.invoice_id = p_invoice_id order by c.created_at desc, c.id desc limit 1;
  return jsonb_build_object(
    'state', v_pre ->> 'state',
    'cancelled_unpaid', (v_pre ->> 'state') = 'B',
    'cancelled_amount', case when (v_pre ->> 'state') = 'B' then v_c.total_amount end,
    'cancelled_at', case when (v_pre ->> 'state') = 'B' then v_c.created_at end,
    'cancel_reason', case when (v_pre ->> 'state') = 'B' then v_c.reason end,
    'can_correct', clinic_private.koreksi_bayar_actor() is not null,
    'refuse', v_pre -> 'refuse');
end $$;
revoke all on function public.clinic_invoice_receipt_state(uuid) from public, anon, service_role;
grant execute on function public.clinic_invoice_receipt_state(uuid) to authenticated;

create or replace function public.clinic_paid_correction_context(p_invoice_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_pre jsonb; v_vis public.visits%rowtype; v_inv public.invoices%rowtype;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null or clinic_private.koreksi_bayar_actor() is null then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: koreksi tindakan setelah bayar hanya untuk Owner (atau peran yang diberi izin "Batalkan penerimaan")';
  end if;
  select v.* into v_vis from public.visits v join public.invoices i on i.visit_id = v.id where i.id = p_invoice_id;
  if not found or not public.user_can_access_branch(v_vis.branch_id) then
    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: tagihan tidak ditemukan atau cabang tidak diizinkan';
  end if;
  select * into v_inv from public.invoices where id = p_invoice_id;
  v_pre := clinic_private.koreksi_bayar_prasyarat(p_invoice_id);
  return jsonb_build_object('invoice_id', p_invoice_id, 'invoice_no', v_inv.invoice_no, 'visit_id', v_vis.id, 'branch_id', v_vis.branch_id,
    'total', v_inv.total, 'paid_status', v_inv.paid_status, 'state', v_pre ->> 'state', 'received', v_pre -> 'received', 'parts', v_pre -> 'parts',
    'refuse', v_pre -> 'refuse', 'has_customer', v_vis.customer_id is not null,
    'received_invoice', v_pre -> 'received_invoice', 'advance_carry', v_pre -> 'advance_carry', 'advance_carry_nos', v_pre -> 'advance_carry_nos',
    'invoice_lines', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'deskripsi', l.deskripsi, 'qty', l.qty, 'harga', l.harga, 'jenis', l.jenis, 'item_id', l.item_id,
        'prescription_item_id', l.prescription_item_id, 'package_item_id', l.package_item_id,
        'package_name', (select g.name from public.items g where g.id = l.package_item_id),
        'locked', l.compound_recipe_id is not null or (l.jenis = 'obat' and l.item_id is null)) order by l.created_at, l.id)
      from public.invoice_items l where l.invoice_id = p_invoice_id), '[]'::jsonb),
    'record_rows', coalesce((select jsonb_agg(jsonb_build_object('id', pi.id, 'nama', pi.nama_obat, 'qty', pi.qty, 'harga', pi.harga, 'jenis', pi.jenis,
        'withdrawn', pi.billing_withdrawn_at is not null,
        'on_invoice', exists (select 1 from public.invoice_items l join public.invoices i on i.id = l.invoice_id
                              where l.prescription_item_id = pi.id and i.voided_at is null)) order by pi.created_at, pi.id)
      from public.prescription_items pi join public.medical_records m on m.id = pi.medical_record_id where m.visit_id = v_vis.id), '[]'::jsonb));
end $$;
revoke all on function public.clinic_paid_correction_context(uuid) from public, anon, service_role;
grant execute on function public.clinic_paid_correction_context(uuid) to authenticated;

-- ============================================================== pemeriksaan pasca-pasang
do $check$
declare d text;
begin
  d := pg_get_functiondef('public.clinic_edit_invoice_core(uuid,text,jsonb,jsonb)'::regprocedure);
  if position('koreksi_tarik_resep' in d) = 0 or position('package_item_id' in d) = 0 or position('v_old_rx' in d) = 0 then
    raise exception 'KOREKSI_BAYAR: clinic_edit_invoice_core tidak sesuai setelah dipasang';
  end if;
  d := pg_get_functiondef('clinic_private.koreksi_bayar(uuid,jsonb,jsonb,text,text,boolean)'::regprocedure);
  if position('billing_lock' in d) = 0 or position('clinic_cancel_invoice_receipt' in d) = 0 or position('clinic_receive_visit_payment' in d) = 0
     or position('koreksi_bayar_actor' in d) = 0 or position('paid_invoice_corrections' in d) = 0 or position('accounting_locks' in d) = 0
     or position('v_received_inv' in d) = 0 or position('v_carry_ids' in d) = 0 then
    raise exception 'KOREKSI_BAYAR: definisi inti tidak sesuai setelah dipasang';
  end if;
  d := pg_get_functiondef('clinic_private.koreksi_bayar_prasyarat(uuid)'::regprocedure);
  if position('advance_carry' in d) = 0 or position('KAS_BERBEDA' in d) = 0 or position('TUNAI_SHIFT_LAIN' in d) = 0
     or position('UANG_MUKA_BATAL' in d) = 0 or position('TUNAI_TANPA_LACI' in d) = 0 or position('TUNAI_SHIFT_TUTUP' in d) = 0 then
    raise exception 'KOREKSI_BAYAR: prasyarat tidak sesuai setelah dipasang';
  end if;
  d := pg_get_functiondef('clinic_private.koreksi_tarik_resep(uuid,uuid,uuid[],text)'::regprocedure);
  if position('stage_billing' in d) = 0 or position('inpatient_records' in d) = 0 then
    raise exception 'KOREKSI_BAYAR: pembantu tarik resep tidak sesuai setelah dipasang';
  end if;
end $check$;
