-- Batal migrasi 20261226600000_followup_template_v3_draf.sql (hanya selama draf BELUM diaktifkan).
-- Menghapus 16 draf D3_* dan 5 fungsi baru. Riwayat dan audit bersifat hanya-tambah (FU_JEJAK_TETAP): barisnya tetap ada; rollback menambah satu baris audit batal_template_v3.
begin;
do $rb$
begin
  if exists (select 1 from public.followup_segmen where template_kode like 'D3\_%') then
    raise exception 'FU_PRECONDITION: ada segmen yang sudah menunjuk draf D3_*; kembalikan pemetaan segmen dulu (migrasi aktivasi) sebelum rollback'; end if;
  if exists (select 1 from public.followup_template where kode like 'D3\_%' and (aktif or versi <> 1)) then
    raise exception 'FU_PRECONDITION: draf D3_* sudah diaktifkan atau diubah; rollback harus dilakukan manual'; end if;
end $rb$;
delete from public.followup_template where kode like 'D3\_%';
drop function public.followup_evaluasi_segmen(uuid);
drop function clinic_private.fu_render_v3(text, jsonb);
drop function clinic_private.fu_unit(text, text);
drop function clinic_private.fu_sapaan(text);
drop function clinic_private.fu_bersih(text);
select clinic_private.fu_audit('batal_template_v3', null, null, null, jsonb_build_object('catatan', 'rollback migrasi template v3: draf D3_* dan 5 fungsi dihapus; riwayat/audit lama tetap'));
commit;
