-- ROLLBACK Bahan Operasional Medis (migrasi 20261226200000). Hanya aman bila BELUM ada dokumen.
-- Bila sudah ada dokumen: JANGAN hapus tabel. Batalkan dokumen aktif lewat fungsi Batal (Owner), matikan fitur
-- (bahan_ops_medis_setel p_aktif=false), dan hubungi pengembang; jurnal & mutasi stok tidak boleh dihapus.
begin;
do $r$
begin
  if exists (select 1 from public.bahan_ops_medis_doc) then
    raise exception 'ROLLBACK_DITOLAK: sudah ada dokumen bahan operasional medis; matikan fitur dan batalkan dokumen, jangan hapus tabel';
  end if;
end $r$;
drop trigger if exists k03_bahan_ops_medis_bukan_bmhp on public.prescription_items;
drop function if exists public.bahan_ops_medis_bukan_bmhp();
drop function if exists public.bahan_ops_medis_bmhp_diblokir();
drop function if exists public.bahan_ops_medis_bmhp_blokir();
drop function if exists public.bahan_ops_medis_batal(uuid,text,text);
drop function if exists public.bahan_ops_medis_catat(text,uuid,date,text,jsonb);
drop function if exists public.bahan_ops_medis_item_set(uuid,boolean,boolean);
drop function if exists public.bahan_ops_medis_setel(boolean,text,text[],integer);
drop function if exists public.bahan_ops_medis_pelaku(uuid,boolean);
drop function if exists public.bahan_ops_medis_akun_ok(text);
drop table if exists public.bahan_ops_medis_request, public.bahan_ops_medis_line, public.bahan_ops_medis_doc, public.bahan_ops_medis_log,
  public.bahan_ops_medis_item, public.bahan_ops_medis_setelan cascade;
drop function if exists public.bahan_ops_medis_doc_jaga();
drop function if exists public.bahan_ops_medis_tak_boleh_ubah();
drop function if exists public.bahan_ops_medis_boleh_baca();
commit;
