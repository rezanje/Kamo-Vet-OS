-- Mengembalikan tanggal akhir Chester 2 PCS ke 31 Des 2026.
update public.promos set valid_until = '2026-12-31'
where id = 'd086b412-830e-474a-9b5d-f8d134ed943b' and valid_until > '2026-12-31'
returning id, name, valid_until, is_active;
