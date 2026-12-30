-- Mematikan dua promo 2027. Riwayat struk dan retur tidak terpengaruh. Barang kembali ke harga normal.
update public.promos set is_active = false
where id in ('b0270101-0000-4000-8000-000000000001', 'b0270101-0000-4000-8000-000000000002') and is_active
returning id, name, is_active;
