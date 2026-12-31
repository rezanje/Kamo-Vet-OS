-- Mematikan lima promo cadangan per varian (wajib sebelum APPLY.sql bila cadangan sempat dipakai).
update public.promos set is_active = false
where id in ('b0270101-0000-4000-8000-000000000011', 'b0270101-0000-4000-8000-000000000012', 'b0270101-0000-4000-8000-000000000013',
 'b0270101-0000-4000-8000-000000000014', 'b0270101-0000-4000-8000-000000000015') and is_active
returning id, name, is_active;
