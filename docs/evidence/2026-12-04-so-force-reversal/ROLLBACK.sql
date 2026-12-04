-- ROLLBACK untuk 20261224300000_so_force_reversal.sql (jalankan sebagai SATU transaksi: begin; <isi file ini>; commit;).
-- Menghapus 5 fungsi baru (pintu depan, inti, dua pembantu hitung, penjaga audit). Tabel audit opname_force_reversal_lines HANYA dihapus bila kosong (bila sudah ada isi, dibiarkan sebagai jejak).
-- Koreksi yang sudah tersimpan (stock_document_corrections, jurnal SCV/SCR, mutasi stock-correct-reverse, stok/lapisan) adalah DATA dan tidak dibatalkan di sini.
drop function if exists public.reverse_opname_line_force(uuid,jsonb,text,text,text,boolean);
drop function if exists public.opname_force_run(uuid,jsonb,text,text,boolean);
drop function if exists public.opname_force_doc_sha(uuid,jsonb);
drop function if exists public.opname_force_eff_diff(uuid,uuid);
do $rb$ begin
 if to_regclass('public.opname_force_reversal_lines') is not null then
  if (select count(*) from public.opname_force_reversal_lines)=0 then
   drop table public.opname_force_reversal_lines;
   drop function if exists public.opname_force_guard_audit();
  else raise notice 'opname_force_reversal_lines berisi % baris audit: tabel dan fungsi penjaganya DIPERTAHANKAN',(select count(*) from public.opname_force_reversal_lines);
  end if;
 else drop function if exists public.opname_force_guard_audit();
 end if;
end $rb$;
