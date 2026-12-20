# Mutan kandidat 20261226800000_koreksi_tindakan_setelah_bayar.sql: (nama, bagian suite yang diulang, [(teks lama, teks baru, jumlah kemunculan)]).
# Tiap mutan harus MATI (>= 1 kasus gagal). Teks pemeriksaan pasca-pasang ($check$) dipertahankan di komentar supaya mutan tidak mati karena gagal dipasang.
M = []
def add(name, secs, *pairs): M.append((name, secs, list(pairs)))

add('M01 gerbang peran dibuang (kedua lapis: sebelum dan sesudah kunci)', ['tolak'], ("  if v_role is null then\n", "  if false then\n", 1),
    ("if not public.user_can_access_branch(v_vis.branch_id) or clinic_private.koreksi_bayar_actor() is null then", "if not public.user_can_access_branch(v_vis.branch_id) then -- koreksi_bayar_actor", 1))
add('M02 peran di luar daftar edit tagihan boleh (STAFF berizin lolos)', ['tolak'],
    ("if v_role = any (array['OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE']) then return v_role; end if;", "if true then return v_role; end if;", 1))
add('M03 izin Batalkan penerimaan tidak diperiksa', ['tolak'], ("if clinic_private.cancel_receipt_actor() is null then return null; end if;", "null; -- cancel_receipt_actor", 1))
add('M04 prasyarat/penolakan keadaan tagihan diabaikan', ['tolak'], ("if v_pre -> 'refuse' is not null and jsonb_typeof(v_pre -> 'refuse') = 'object' then", "if false then", 1))
add('M05 cek cabang di dalam kunci dibuang', ['tolak'], ("if not found or not public.user_can_access_branch(v_vis.branch_id) then\n    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: koreksi: tagihan", "if not found then\n    raise exception using errcode = 'P0001', message = 'ACCESS_DENIED: koreksi: tagihan", 1))
add('M06 koordinator tagihan tidak diambil lebih dulu', ['race'],
    ("perform clinic_private.billing_lock(clinic_private.billing_keys_invoice(p_invoice_id));\n  if not public.user_can_access_branch(v_vis.branch_id) or", "null; -- billing_lock\n  if not public.user_can_access_branch(v_vis.branch_id) or", 1))
add('M07 pemeriksaan kunci ulang (replay) dibuang', ['ulang'], ("return v_prior.result || jsonb_build_object('replayed', true);", "null;", 1))
add('M08 konflik kunci sama payload beda tidak ditolak', ['ulang'],
    ("if v_prior.actor_id is distinct from v_user or v_prior.invoice_id is distinct from p_invoice_id or v_prior.request_hash is distinct from v_hash then", "if false then", 1))
add('M09 pemeriksaan periode (dua lapis) dibuang', ['tolak'],
    ("  begin\n    perform public.inventory_assert_open_date(current_date);\n  exception when others then\n    raise exception using errcode = 'P0001', message = 'PERIOD_LOCKED: ' || sqlerrm;\n  end;\n  if exists (select 1 from public.accounting_locks l where l.id and l.closed_until is not null and l.closed_until >= v_today) then",
     "  if false then\n    perform public.inventory_assert_open_date(current_date);\n  end if;\n  if false and exists (select 1 from public.accounting_locks l where l.id and l.closed_until is not null and l.closed_until >= v_today) then", 1))
add('M10 pemeriksaan shift dibuang', ['tolak'],
    ("if not exists (select 1 from public.cashier_shifts s where s.branch_id = v_vis.branch_id and s.opened_by = v_user and s.shift_type = 'klinik' and s.status = 'open') then", "if false then", 1))
add('M11 kelengkapan paket tidak diperiksa', ['paket'], ("if abs(v_have - v_need) > 0.0001 then", "if false then", 1))
add('M12 baris rekam medis yatim tidak ditarik', ['b'],
    ("    perform clinic_private.koreksi_tarik_resep(p_invoice_id, v_vis.id, v_rm_rx, 'Koreksi tindakan setelah bayar: ' || v_reason);\n", "    null; -- koreksi_tarik_resep\n", 1))
add('M13 Edit tagihan tidak menarik baris yang dibuang (patch edit core)', ['swap', 'edit'],
    ("perform clinic_private.koreksi_tarik_resep(p_invoice_id,v_visit.id,v_old_rx,v_reason);", "null; -- koreksi_tarik_resep", 1))
add('M14 penarikan juga menarik baris yang masih ditagih', ['edit'],
    ("    and not exists (select 1 from public.invoice_items l join public.invoices i on i.id = l.invoice_id\n                    where l.prescription_item_id = pi.id and i.voided_at is null);", ";", 1))
add('M15 asal paket tidak dibawa ke baris tagihan (patch edit core)', ['paket'],
    ("nullif(v_line->>''package_item_id'','''')::uuid,nullif(v_line->>''package_qty'','''')::numeric);", "null,null);", 1))
add('M16 uang langsung di kepala tagihan dihitung nol', ['swap'], ("then v_inv.total\n                   else coalesce(v_inv.dp_amount, 0) end;", "then 0\n                   else coalesce(v_inv.dp_amount, 0) end;", 1))
add('M17 keadaan B: jumlah jejak tidak dicocokkan', ['b'], ("if v_refuse is null and (v_recv <= 0 or v_recv is distinct from v_c.total_amount) then", "if false then", 1))
add('M18 semua baris boleh dikosongkan', ['tolak'], ("if jsonb_array_length(v_lines) = 0 then", "if false then", 1))
add('M19 total nol/negatif tidak ditolak', ['tolak'], ("if v_subtotal <= 0 then", "if false then", 1))
# --- temuan review independen (B1, M1-M4): tiap penjaga baru harus dibunuh oleh suite
add('M20 B1 uang muka kwitansi tidak ikut dicatat ulang (prasyarat)', ['um'],
    ("              v_src := v_src || v_rows; v_carry := v_carry + v_adv.amount;\n              v_carry_ids := v_carry_ids || v_adv.id;", "              null;", 1))
add('M21 B1 uang muka tidak dibawa DAN pemeriksaan pembatalan+kekekalan uang di inti dibuang (perilaku sebelum review)', ['um'],
    ("              v_src := v_src || v_rows; v_carry := v_carry + v_adv.amount;\n              v_carry_ids := v_carry_ids || v_adv.id;", "              null;", 1),
    ("    if (select count(*) from public.clinic_customer_advances a where a.id = any (v_carry_ids) and a.status = 'batal'\n          and coalesce(a.applied, 0) = 0 and coalesce(a.refunded_amount, 0) = 0 and coalesce(a.refund_reserved, 0) = 0) <> cardinality(v_carry_ids)\n       or exists", "    if false and exists", 1),
    ("  if clinic_private.invoice_received(p_invoice_id) + coalesce(v_adv.amount, 0) is distinct from v_received\n     or coalesce(", "  if false and coalesce(", 1))
add('M22 M2 rekening asal tidak dicocokkan dengan peta rekening sekarang', ['kas'],
    ("      if v_code is null or v_code is distinct from (v_el ->> 'kas_code') then", "      if false then", 1))
add('M23 M3 Tunai kepala tagihan di shift lain yang terbuka tidak diperiksa (A)', ['laci'],
    ("        select * into v_sh from public.cashier_shifts where id = v_inv.shift_id;\n        if found and v_sh.status = 'open' and v_sh.id is distinct from v_my_shift then",
     "        select * into v_sh from public.cashier_shifts where id = v_inv.shift_id;\n        if false then", 1))
add('M24 M3 kwitansi Tunai di shift lain yang terbuka tidak diperiksa (A)', ['laci'],
    ("          select * into v_sh from public.cashier_shifts where id = (v_r ->> 'shift_id')::uuid;\n          if found and v_sh.status = 'open' and v_sh.id is distinct from v_my_shift then",
     "          select * into v_sh from public.cashier_shifts where id = (v_r ->> 'shift_id')::uuid;\n          if false then", 1))
add('M25 M3 Tunai tanpa laci tidak ditolak (A)', ['laci'],
    ("      if exists (select 1 from jsonb_array_elements(coalesce(v_scan -> 'payments', '[]'::jsonb)) e\n                 where e ->> 'metode' = 'Tunai' and not coalesce((e ->> 'checkout')::boolean, false)) then",
     "      if false then", 1))
add('M26 M3 keadaan B: laci shift pembatalan (kepala tagihan) tidak diperiksa sama sekali', ['laci', 'lacib'],
    ("          if coalesce(v_c.cash_amount, 0) > 0 and (v_c.cancel_shift_id is null or v_c.cancel_shift_id is distinct from v_my_shift) then",
     "          if false then", 1))
add('M27 M3 keadaan B: laci shift pembatalan (kwitansi) tidak diperiksa sama sekali', ['laci', 'lacib'],
    ("               and (nullif(v_el ->> 'void_shift_id', '') is null or (v_el ->> 'void_shift_id')::uuid is distinct from v_my_shift) then",
     "               and false then", 1))
add('M30 M3b keadaan B: pembatalan Tunai tanpa laci lolos (kepala tagihan + kwitansi; hanya laci berisi yang diperiksa = versi 756051ba)', ['lacib'],
    ("          if coalesce(v_c.cash_amount, 0) > 0 and (v_c.cancel_shift_id is null or v_c.cancel_shift_id is distinct from v_my_shift) then",
     "          if coalesce(v_c.cash_amount, 0) > 0 and (v_c.cancel_shift_id is not null and v_c.cancel_shift_id is distinct from v_my_shift) then", 1),
    ("               and (nullif(v_el ->> 'void_shift_id', '') is null or (v_el ->> 'void_shift_id')::uuid is distinct from v_my_shift) then",
     "               and (nullif(v_el ->> 'void_shift_id', '') is not null and (v_el ->> 'void_shift_id')::uuid is distinct from v_my_shift) then", 1))
add('M31 M3b keadaan B: laci shift yang sudah ditutup diterima (kepala tagihan)', ['lacib'],
    ("              v_refuse := coalesce(v_refuse, jsonb_build_object('code', 'TUNAI_SHIFT_TUTUP', 'message',\n                'Uang Tunai yang dibatalkan dikeluarkan",
     "              v_refuse := coalesce(v_refuse, null::jsonb); perform jsonb_build_object('code', 'TUNAI_SHIFT_TUTUP', 'message',\n                'Uang Tunai yang dibatalkan dikeluarkan", 1))
add('M28 M1 keadaan B dengan uang muka kwitansi yang ikut batal tidak ditolak', ['bum'],
    ("        elsif exists (select 1 from jsonb_array_elements(coalesce(v_c.detail -> 'receipts', '[]'::jsonb)) e where nullif(e ->> 'advance_cancelled', '') is not null) then",
     "        elsif false then", 1))
add('M29 M4 tagihan tahap rawat inap tetap menarik baris rekam medis', ['ranapedit'],
    ("  if exists (select 1 from public.invoices i where i.id = p_invoice_id and i.stage_billing)\n     or exists (select 1 from public.inpatient_records r where r.visit_id = p_visit_id) then\n    return 0;",
     "  if false then -- stage_billing inpatient_records\n    return 0;", 1))
MUTANTS = M

# Setara (bukan mutan): lapisan ganda yang saling menutup, dibuktikan di laporan, bukan dipaksa dengan tes:
#  - kunci idempotensi advisory 'koreksi-bayar:' (kunci koordinator tagihan di atasnya sudah menserialkan dua permintaan identik);
#  - M01 sendiri-sendiri (lapis sebelum kunci ATAU lapis sesudah kunci): lapisan ganda, mati hanya bila KEDUANYA dibuang (M01 gabungan);
#  - cek ulang peran/cabang sesudah kunci (hanya berarti bila izin dicabut saat menunggu);
#  - pemeriksaan hasil akhir `KOREKSI_JUMLAH` (pertahanan berlapis; fungsi dalam sudah menjamin);
#  - penolakan kwitansi yang mencakup tagihan lain (butuh kwitansi lintas-tagihan; lapisan kedua: other_invoices_unpaid di inti).
#  - M21 tanpa M20: pemeriksaan pembatalan uang muka + kekekalan uang di inti adalah lapisan kedua di belakang prasyarat (setara bila prasyarat benar);
#    M21 membuang KEDUANYA bersama prasyarat (= perilaku sebelum review) dan harus mati.
#  - m1 kunci kunjungan lebih dulu: koordinator tagihan sudah menserialkan semua penulis tagihan; tidak teramati tanpa penulis kunjungan liar.
