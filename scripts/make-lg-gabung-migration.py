#!/usr/bin/env python3
"""Membangkitkan supabase/migrations/20261225300000_lg_voucher_berdiri_sendiri.sql dari teks fungsi di migrasi grooming loyalti (20261224100000)
dengan jangkar yang dihitung PERSIS satu kali. Dipakai pada pengembangan; migrasi hasil bangkitan adalah artefak yang di-commit."""
from pathlib import Path
import re, sys, hashlib

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / 'supabase/migrations/20261224100000_grooming_loyalti.sql').read_text()
OUT = ROOT / 'supabase/migrations/20261225300000_lg_voucher_berdiri_sendiri.sql'
ROLLBACK = Path('/opt/data/kamo-cost-missing-evidence/ship-lg-gabung/ROLLBACK.sql')


def fn(name_re):
    """Ambil blok 'create function <name> ... end $$;' dari migrasi sumber (tepat satu)."""
    m = list(re.finditer(r'^create function ' + name_re + r'.*?^end \$\$;', SRC, re.S | re.M))
    assert len(m) == 1, (name_re, len(m))
    return m[0].group(0)


def sub(text, old, new, n=1):
    assert text.count(old) == n, ('anchor', old[:80], text.count(old))
    return text.replace(old, new)


# ---- 1. penggolong: baris yang ditebus harus BERSIH (tanpa potongan lain), dipilih dari HARGA KOTOR termurah
k = fn(r'clinic_private\.lg_klasifikasi\(')
k = sub(k, 'create function clinic_private.lg_klasifikasi(', 'create or replace function clinic_private.lg_klasifikasi(')
k = sub(k, "     where p_tebus and u.bq >= 1 and u.bitem = any (st.item_gratis) and u.bharga > 0 and u.unet > 0.005\n     order by u.unet, u.bord, u.uunit limit 1)",
        "     where p_tebus and u.bq >= 1 and u.bitem = any (st.item_gratis) and u.bharga > 0 and u.unet > 0.005\n"
        "       and abs(u.bnet - u.bqty * u.bharga) <= 0.01   -- BERDIRI SENDIRI: baris yang ditebus tidak boleh membawa potongan lain (promo, diskon persen/barang)\n"
        "     order by u.bharga, u.bord, u.uunit limit 1)")

# ---- 2. pemeriksaan jumlah: p_baris + lantai 'tidak ada potongan lain di baris itu' + batas atas tanpa baris itu
n = fn(r'clinic_private\.lg_tebus_nilai_cek\(')
n = sub(n, 'create function clinic_private.lg_tebus_nilai_cek(p_lv public.loyalti_grooming_voucher, p_sumber text, p_dok uuid, p_customer uuid, p_branch uuid, p_dv numeric) returns void',
        'create function clinic_private.lg_tebus_nilai_cek(p_lv public.loyalti_grooming_voucher, p_sumber text, p_dok uuid, p_customer uuid, p_branch uuid, p_dv numeric, p_baris uuid) returns void')
n = sub(n, 'declare v_h numeric; v_sub numeric; v_vc text; v_cc text; v_lines jsonb; v_n integer; v_cap numeric; v_poin numeric;',
        'declare v_h numeric; v_sub numeric; v_vc text; v_cc text; v_lines jsonb; v_n integer; v_cap numeric; v_poin numeric; v_kotor numeric;')
n = sub(n, "from public.invoice_items ii where ii.invoice_id = p_dok;\n    v_poin :=",
        "from public.invoice_items ii where ii.invoice_id = p_dok and ii.id <> p_baris;\n"
        "    select coalesce(sum(ii.qty * ii.harga), 0) into v_kotor from public.invoice_items ii where ii.id = p_baris and ii.invoice_id = p_dok;\n    v_poin :=")
n = sub(n, "from public.sale_items l where l.sale_id = p_dok;\n  end if;",
        "from public.sale_items l where l.sale_id = p_dok and l.id <> p_baris;\n"
        "    select coalesce(sum(l.qty * l.harga), 0) into v_kotor from public.sale_items l where l.id = p_baris and l.sale_id = p_dok;\n  end if;")
n = sub(n, "  v_h := coalesce(v_h, 0);\n  if v_h < p_dv - v_n - 1 then",
        "  v_h := coalesce(v_h, 0);\n"
        "  if p_baris is null or v_kotor <= 0 then raise exception 'LG_VOUCHER_TANPA_BARIS: baris grooming yang ditebus voucher loyalti % tidak ditemukan pada dokumen.', p_lv.kode using errcode = 'P0001'; end if;\n"
        "  if v_h < p_dv - v_n - 1 then")
n = sub(n, "v_cap := clinic_private.discount_explained_cap(p_branch, p_customer, v_vc, v_cc, coalesce(v_sub, 0), v_poin, v_lines,",
        "v_cap := clinic_private.discount_explained_cap(p_branch, p_customer, v_vc, v_cc, greatest(coalesce(v_sub, 0) - v_kotor, 0), v_poin, v_lines,")

n = sub(n, "    end if;\n  end if;\nend $$;",
        "    end if;\n  end if;\n"
        "  -- BERDIRI SENDIRI (Andri 8 Des 2026): tidak ada potongan lain (promo, golongan, poin, diskon manual) pada baris grooming yang ditebus. Yang harus dibayar nota (subtotal - diskon, sebelum pajak)\n"
        "  -- tidak boleh lebih kecil dari sisa baris itu (harga kotor baris - potongan voucher): potongan nota lain hanya boleh habis di baris lain. Berlaku untuk SEMUA peran (juga yang boleh diskon manual).\n"
        "  if coalesce(v_sub, 0) - v_h < (v_kotor - p_dv) - v_n - 1 then\n"
        "    raise exception 'LG_VOUCHER_DISKON_LAIN: voucher loyalti % berdiri sendiri: potongan lain (promo, golongan, poin, diskon) tidak boleh mengenai baris grooming yang ditebus (dibayar nota Rp%, sisa baris itu Rp%).', p_lv.kode, round(coalesce(v_sub, 0) - v_h), round(v_kotor - p_dv) using errcode = 'P0001';\n"
        "  end if;\n"
        "end $$;")

# ---- 3. lg_proses_dok meneruskan baris
p = fn(r'clinic_private\.lg_proses_dok\(')
p = sub(p, 'create function clinic_private.lg_proses_dok(', 'create or replace function clinic_private.lg_proses_dok(')
p = sub(p, 'v_tebus boolean := false; v_dv numeric;', 'v_tebus boolean := false; v_dv numeric; v_baris uuid;')
p = sub(p, "select (x ->> 'nilai_gratis')::numeric into v_dv from jsonb_array_elements(v_k) x where x ->> 'jenis' = 'tebus';",
        "select (x ->> 'nilai_gratis')::numeric, (x ->> 'baris')::uuid into v_dv, v_baris from jsonb_array_elements(v_k) x where x ->> 'jenis' = 'tebus';")
p = sub(p, "dokumen ini tidak memuat baris grooming yang layak (item daftar gratis, harga bersih > 0) untuk voucher loyalti %.", "dokumen ini tidak memuat baris grooming yang layak (item daftar gratis, harga > 0, TANPA promo atau diskon lain: voucher berdiri sendiri) untuk voucher loyalti %.")
p = sub(p, "dokumen ini tidak memuat baris grooming yang layak untuk voucher loyalti %.", "dokumen ini tidak memuat baris grooming yang layak (TANPA promo atau diskon lain: voucher berdiri sendiri) untuk voucher loyalti %.")
p = sub(p, 'perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv);', 'perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv, v_baris);', 2)

HEAD = """-- VOUCHER GROOMING LOYALTI BERDIRI SENDIRI (keputusan Andri 8 Des 2026, opsi 1: "Voucher berdiri sendiri. Tidak ada potongan lain di baris grooming gratisnya.").
-- ATURAN (tingkat BARIS, bukan tingkat nota): pada baris grooming yang ditebus kode LYL TIDAK BOLEH ada potongan lain: bukan promo grooming (otomatis/pilihan/kode), bukan diskon golongan,
-- bukan poin, bukan diskon persen/barang/manual. Baris lain pada nota yang sama (produk) tetap mendapat promo, diskon golongan, dan poin seperti biasa.
-- Apa yang diubah (3 fungsi privat; tidak ada tabel/kolom/trigger/RPC publik baru; tidak ada data diubah; flag loyalti_grooming TIDAK disentuh):
--  1. clinic_private.lg_klasifikasi: baris yang ditebus dipilih dari HARGA KOTOR termurah di antara baris BERSIH (net = qty x harga; tanpa promo/diskon persen/diskon barang). Baris yang membawa potongan lain
--     tidak layak ditebus. Potongan voucher = min(nilai voucher, harga kotor satu unit).
--  2. clinic_private.lg_tebus_nilai_cek (+ parameter p_baris): (a) LANTAI untuk SEMUA peran: yang dibayar nota (subtotal - diskon) >= harga kotor baris tebus - potongan voucher, sehingga promo/golongan/poin/diskon
--     manual nota tidak dapat memakan baris itu (LG_VOUCHER_DISKON_LAIN); (b) batas atas peran tanpa izin diskon manual dihitung TANPA baris tebus (dasar golongan dan promo master tidak memuat baris itu).
--  3. clinic_private.lg_proses_dok meneruskan id baris tebus ke pemeriksaan itu.
-- boleh_gabung_promo tetap TRUE pada voucher loyalti (artinya: promo PRODUK lain tidak membatalkan voucher); larangan gabung berlaku di baris tebus dan ditegakkan fungsi di atas.
-- Apply as ONE transaction (tanpa begin/commit sendiri). ROLLBACK: ROLLBACK.sql memulihkan teks lama ketiga fungsi (disimpan dari migrasi 20261224100000).
set local lock_timeout = '5s';

do $guard$
declare v_f text;
begin
  if to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric)') is null
     or to_regprocedure('clinic_private.lg_klasifikasi(jsonb,date,boolean,numeric)') is null
     or to_regprocedure('clinic_private.lg_proses_dok(text,uuid,uuid,uuid,uuid,timestamp with time zone,boolean)') is null then
    raise exception 'LG_GABUNG_PRECONDITION: fungsi grooming loyalti (migrasi 20261224100000) belum terpasang atau sudah diganti';
  end if;
  if to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)') is not null then
    raise exception 'LG_GABUNG_PRECONDITION: migrasi ini sudah terpasang';
  end if;
  -- jangkar teks: setiap kalimat yang diganti harus ada (gagal tertutup bila definisi hosted tidak sama dengan yang diuji)
  v_f := pg_get_functiondef('clinic_private.lg_klasifikasi(jsonb,date,boolean,numeric)'::regprocedure);
  if position('order by u.unet, u.bord, u.uunit limit 1)' in v_f) = 0 then raise exception 'LG_GABUNG_PRECONDITION: lg_klasifikasi berbeda dari yang diuji'; end if;
  v_f := pg_get_functiondef('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric)'::regprocedure);
  if position('if v_h < p_dv - v_n - 1 then' in v_f) = 0 or position('LG_VOUCHER_POTONGAN_LEBIH' in v_f) = 0 then raise exception 'LG_GABUNG_PRECONDITION: lg_tebus_nilai_cek berbeda dari yang diuji'; end if;
  v_f := pg_get_functiondef('clinic_private.lg_proses_dok(text,uuid,uuid,uuid,uuid,timestamp with time zone,boolean)'::regprocedure);
  if position('lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv)' in v_f) = 0 then raise exception 'LG_GABUNG_PRECONDITION: lg_proses_dok berbeda dari yang diuji'; end if;
end $guard$;

"""

TAIL = """
-- fungsi lama (6 argumen) diganti: hanya lg_proses_dok memanggilnya (plpgsql: tanpa ketergantungan katalog). Dibuang SESUDAH lg_proses_dok memakai tanda tangan baru.
drop function clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher, text, uuid, uuid, uuid, numeric);
revoke all on function clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher, text, uuid, uuid, uuid, numeric, uuid) from public, anon, authenticated, service_role;

do $check$
begin
  if to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric)') is not null then raise exception 'LG_GABUNG_CHECK: tanda tangan lama masih ada'; end if;
  if position('LG_VOUCHER_DISKON_LAIN' in pg_get_functiondef('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)'::regprocedure)) = 0 then raise exception 'LG_GABUNG_CHECK: lantai berdiri sendiri tidak terpasang'; end if;
  if position('abs(u.bnet - u.bqty * u.bharga)' in pg_get_functiondef('clinic_private.lg_klasifikasi(jsonb,date,boolean,numeric)'::regprocedure)) = 0 then raise exception 'LG_GABUNG_CHECK: penggolong tidak memilih baris bersih'; end if;
  if position('v_dv, v_baris)' in pg_get_functiondef('clinic_private.lg_proses_dok(text,uuid,uuid,uuid,uuid,timestamp with time zone,boolean)'::regprocedure)) = 0 then raise exception 'LG_GABUNG_CHECK: lg_proses_dok tidak meneruskan baris'; end if;
  if has_function_privilege('authenticated', 'clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)', 'execute')
     or has_function_privilege('anon', 'clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)', 'execute') then raise exception 'LG_GABUNG_CHECK: hak fungsi privat salah'; end if;
end $check$;

select admin_online_private.guard_all();
select admin_online_private.fence_all();
"""

# urutan: fungsi baru dulu (lg_tebus_nilai_cek 7 arg), lalu lg_proses_dok yang memanggilnya, lalu lg_klasifikasi.
body = '\n\n'.join([n, p, k]) + '\n'
OUT.write_text(HEAD + body + TAIL)
print('wrote', OUT, len(OUT.read_text()), 'bytes md5', hashlib.md5(OUT.read_bytes()).hexdigest())

# ---- ROLLBACK.sql: teks lama ketiga fungsi (persis dari migrasi 20261224100000)
k0 = fn(r'clinic_private\.lg_klasifikasi\(').replace('create function clinic_private.lg_klasifikasi(', 'create or replace function clinic_private.lg_klasifikasi(', 1)
n0 = fn(r'clinic_private\.lg_tebus_nilai_cek\(')
p0 = fn(r'clinic_private\.lg_proses_dok\(').replace('create function clinic_private.lg_proses_dok(', 'create or replace function clinic_private.lg_proses_dok(', 1)
RB = """-- ROLLBACK voucher grooming loyalti berdiri sendiri (20261225300000): memulihkan teks LAMA lg_klasifikasi, lg_tebus_nilai_cek (6 argumen), lg_proses_dok dari migrasi 20261224100000. Tidak ada data yang berubah.
begin;
set local lock_timeout = '5s';
do $rb$ begin
  if to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)') is null then raise exception 'LG_GABUNG_ROLLBACK: migrasi berdiri-sendiri tidak terpasang'; end if;
end $rb$;
""" + n0 + "\n\n" + p0 + "\n\n" + k0 + """

drop function clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher, text, uuid, uuid, uuid, numeric, uuid);
revoke all on function clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher, text, uuid, uuid, uuid, numeric) from public, anon, authenticated, service_role;
select admin_online_private.guard_all();
select admin_online_private.fence_all();
commit;
"""
ROLLBACK.parent.mkdir(parents=True, exist_ok=True)
ROLLBACK.write_text(RB)
print('wrote', ROLLBACK, len(RB))
