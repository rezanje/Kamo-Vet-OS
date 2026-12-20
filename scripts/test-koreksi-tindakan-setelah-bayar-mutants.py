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
    ("and not exists (select 1 from public.invoice_items l where l.invoice_id = p_invoice_id and l.prescription_item_id = pi.id);", ";", 1))
add('M15 asal paket tidak dibawa ke baris tagihan (patch edit core)', ['paket'],
    ("nullif(v_line->>''package_item_id'','''')::uuid,nullif(v_line->>''package_qty'','''')::numeric);", "null,null);", 1))
add('M16 uang langsung di kepala tagihan dihitung nol', ['swap'], ("then v_inv.total\n                   else coalesce(v_inv.dp_amount, 0) end;", "then 0\n                   else coalesce(v_inv.dp_amount, 0) end;", 1))
add('M17 keadaan B: jumlah jejak tidak dicocokkan', ['b'], ("if v_recv <= 0 or v_recv is distinct from v_c.total_amount then", "if false then", 1))
add('M18 semua baris boleh dikosongkan', ['tolak'], ("if jsonb_array_length(v_lines) = 0 then", "if false then", 1))
add('M19 total nol/negatif tidak ditolak', ['tolak'], ("if v_subtotal <= 0 then", "if false then", 1))
MUTANTS = M

# Setara (bukan mutan): lapisan ganda yang saling menutup, dibuktikan di laporan, bukan dipaksa dengan tes:
#  - kunci idempotensi advisory 'koreksi-bayar:' (kunci koordinator tagihan di atasnya sudah menserialkan dua permintaan identik);
#  - M01 sendiri-sendiri (lapis sebelum kunci ATAU lapis sesudah kunci): lapisan ganda, mati hanya bila KEDUANYA dibuang (M01 gabungan);
#  - cek ulang peran/cabang sesudah kunci (hanya berarti bila izin dicabut saat menunggu);
#  - pemeriksaan hasil akhir `KOREKSI_JUMLAH` (pertahanan berlapis; fungsi dalam sudah menjamin);
#  - penolakan kwitansi yang mencakup tagihan lain (butuh kwitansi lintas-tagihan).
