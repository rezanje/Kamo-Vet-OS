# Usulan: dua baris baru di laporan keanehan harian (BELUM dipasang)

Skrip hidup `/opt/data/scripts/kamo_laporan_harian.py` TIDAK diubah sebelum PR "transaksi tertunda" ditinjau.
Kedua pemeriksaan hanya membaca (SELECT) dan sudah dijalankan sekali pada 17 Des 2026 lewat `sb_read`
(nota menggantung = 0 baris; shift terbuka > 24 jam = 14 baris, 13 di antaranya tanpa nota).
Tempel sebelum blok `if errors:` (sesudah blok "transit_req"), memakai `q`, `rp`, `out`, `RAW` yang sudah ada.

```python
# 9) Nota menggantung > 1 jam: kepala struk tersimpan tetapi belum final (memblokir tutup shift). Kasir bisa membatalkannya di /kasir/tutup.
rows = q("nota_menggantung", """
select b.name cab, s.no_struk no, s.total::int tot, floor(extract(epoch from (now()-s.created_at))/3600)::int jam
from public.sales s join public.branches b on b.id=s.branch_id
where s.payment_plan is not null and s.payments_finalized_at is null and s.voided_at is null
  and s.created_at < now()-interval '1 hour'
order by s.created_at limit 25
""")
RAW["nota_menggantung"] = rows or []
if rows:
    out.append("NOTA MENGGANTUNG LEBIH DARI 1 JAM (belum final; shift cabang tidak bisa ditutup)\n" + "\n".join(
        f"- {r['cab']}: {r['no']} {rp(r['tot'])}, {r['jam']} jam" for r in rows))

# 10) Shift terbuka > 24 jam (lupa tutup shift)
rows = q("shift_lama", """
select b.name cab, cs.shift_type tipe, p.full_name kasir, floor(extract(epoch from (now()-cs.opened_at))/3600)::int jam,
       (select count(*) from public.sales x where x.shift_id=cs.id)::int n_nota
from public.cashier_shifts cs join public.branches b on b.id=cs.branch_id left join public.profiles p on p.id=cs.opened_by
where cs.status='open' and cs.opened_at < now()-interval '24 hours'
order by cs.opened_at limit 25
""")
RAW["shift_lama"] = rows or []
if rows:
    out.append("SHIFT TERBUKA LEBIH DARI 24 JAM (lupa tutup shift)\n" + "\n".join(
        f"- {r['cab']} ({r['tipe']}): {r['kasir']}, {r['jam']//24} hari, {r['n_nota']} nota" for r in rows))
```

Catatan: `blok_laporan()` (PDF) belum punya tabel untuk dua kunci ini; tambahkan satu `B.append(...)` per kunci bila ingin tampil di PDF
(pola sama dengan blok "transit"). Teks `out` sudah cukup untuk ringkasan.
