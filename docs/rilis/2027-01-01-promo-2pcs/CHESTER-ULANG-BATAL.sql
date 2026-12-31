-- Mematikan promo Chester berulang 2027 (pilihan B). Struk yang sudah terjual tidak terpengaruh.
update public.promos set is_active = false where id = 'b0270101-0000-4000-8000-000000000021' and is_active
returning id, name, is_active;
