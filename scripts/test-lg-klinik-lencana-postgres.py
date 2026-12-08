#!/usr/bin/env python3
"""Uji migrasi 20261225600000 (fungsi public.loyalti_grooming_lencana) di PostgreSQL sungguhan, data fiktif.

Babak:
  A. SKEMA PENUH - seluruh migrasi repo (termasuk migrasi ini) diputar dari nol; migrasi ini idempoten (dua kali) dan hanya membuat satu fungsi baca.
  B. KESETARAAN dengan loyalti_grooming_status (fungsi layar pembayaran yang sudah ada): untuk tiap pelanggan fiksi x tiap pengguna, lencana == turunan status
     (voucher aktif -> 'voucher'; stempel > 0 dan menuju_voucher = 1 -> 'satu'; selain itu tidak ada), dibatasi kunjungan di cabang yang boleh dibaca pemanggil.
  C. KASUS TANGAN: 0 / 1 / 3 stempel, 4 stempel (satu), voucher aktif, voucher ditebus, voucher batal, voucher kedaluwarsa, voucher dibawa dokumen, kartu hangus,
     stempel dibatalkan, akun tampungan, kunjungan hanya di cabang lain.
  D. PAGAR: anon, Admin Online, akun nonaktif, tanpa profil ditolak; program mati = {}; > 300 ditolak; null/kosong = {}; STABLE + DEFINER + search_path kosong; ACL;
     jalan di transaksi read-only; tidak menulis apa pun (hitungan baris tabel loyalti + vouchers + campaign_codes + events sama).
  E. MUTAN - fungsi diganti varian yang salah; babak B/C/D harus gagal untuk tiap varian; fungsi asli dipulihkan.
  F. KECEPATAN - 300 pelanggan (200 baris antrian unik) dengan kartu berisi, satu panggilan; harus jauh di bawah batas 8 dtk.

Tidak pernah terhubung ke Production: klaster lokal sekali pakai, socket unix, dibuang di akhir.

    python3 -I scripts/test-lg-klinik-lencana-postgres.py [--pg-bin DIR] [--json out.json]
"""
import argparse
import importlib.util
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

_spec = importlib.util.spec_from_file_location("rt", ROOT / "scripts/test-dashboard-ringkasan-transaksi-postgres.py")
rt = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rt)
hris = rt.hris

MIGRATIONS = ROOT / "supabase/migrations"
MIGRASI = MIGRATIONS / "20261225600000_lg_klinik_lencana.sql"
FUNGSI = "public.loyalti_grooming_lencana(uuid[])"
PENGGUNA, CAB_A, CAB_B, CAB_X = rt.PENGGUNA, rt.CAB_A, rt.CAB_B, rt.CAB_X
q, sesi, jl = rt.q, rt.sesi, rt.jl
TAMP = "99516b73-4075-4a08-8a10-2c404fe71cac"
OWN = PENGGUNA["owner"][0]
BOLEH = ["owner", "admin", "finance", "admin_umum_a", "staff_a", "dokter"]   # akun aktif non Admin Online
ITEM_A, ITEM_B = "e1000000-0000-4000-8000-000000000001", "e1000000-0000-4000-8000-000000000002"


def cid(n):
    return f"c1000000-0000-4000-8000-{n:012d}"


# nama -> (nomor, jumlah stempel impor, hari lalu stempel pertama, cabang kunjungan)
KASUS = {
    "nol": (1, 0, 2, CAB_A),
    "satu_stempel": (2, 1, 2, CAB_A),
    "tiga": (3, 3, 2, CAB_A),
    "empat": (4, 4, 2, CAB_A),
    "lima_voucher": (5, 5, 2, CAB_A),
    "voucher_ditebus": (6, 5, 3, CAB_A),
    "voucher_batal": (7, 5, 2, CAB_A),
    "voucher_kedaluwarsa": (8, 5, 2, CAB_A),
    "voucher_dibawa_dokumen": (9, 5, 2, CAB_A),
    "kartu_hangus": (10, 4, 200, CAB_A),
    "stempel_dibatalkan": (11, 4, 2, CAB_A),
    "empat_cabang_b": (12, 4, 2, CAB_B),
    "tampungan": (13, 4, 2, CAB_A),
    "lima_cabang_b": (14, 5, 2, CAB_B),
    "empat_dua_cabang": (15, 4, 2, CAB_B),
    "voucher_plus_empat": (16, 5, 3, CAB_A),             # voucher aktif DAN 4 stempel bebas baru (menuju = 1): voucher menang
    "voucher_lewat_plus_empat": (17, 5, 3, CAB_A),       # voucher kedaluwarsa, 4 stempel bebas baru: stempel total (9) != stempel bebas (4)
}
N = {k: cid(v[0]) for k, v in KASUS.items()}
N["tampungan"] = TAMP


def siapkan(pg):
    users = list(PENGGUNA.values())
    pg.sql("insert into auth.users(id) values " + ",".join(f"('{u[0]}')" for u in users) + " on conflict do nothing;")
    pg.sql("insert into public.profiles(id, role, is_active, full_name) values "
           + ",".join(f"('{u[0]}','{u[1]}',{str(u[2]).lower()},'Uji {n}')" for n, u in PENGGUNA.items())
           + " on conflict (id) do update set role=excluded.role, is_active=excluded.is_active;")
    pg.sql("insert into public.role_capabilities(role, all_branches, create_accounts) values ('ADMIN_UMUM', false, false), ('ADMIN', false, false) "
           "on conflict (role) do update set all_branches = false;")
    pg.sql(f"""insert into public.branches(id, code, name, type, is_active) values
      ('{CAB_A}','UJI-A','Cabang Uji A','KLINIK',true), ('{CAB_B}','UJI-B','Cabang Uji B','BOTH',true), ('{CAB_X}','UJI-X','Cabang Uji X','KLINIK',false);""")
    pg.sql("insert into public.user_branches(user_id, branch_id) values " + ",".join(f"('{u[0]}','{b}')" for u in users for b in u[3]) + ";")
    pg.sql(f"""insert into public.items(id, code, name, unit, item_type, buy_price, sell_price) values
      ('{ITEM_A}','LKG1','Grooming Uji Besar','jasa','Jasa',0,100000), ('{ITEM_B}','LKG2','Grooming Uji Kecil','jasa','Jasa',0,60000);
      update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 1, ambang = 6, kedaluwarsa_hari = 180,
        tanggal_mulai = current_date - 400, item_hitung = array['{ITEM_A}','{ITEM_B}']::uuid[], item_gratis = array['{ITEM_A}','{ITEM_B}']::uuid[];
      update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';""")
    # pelanggan + kunjungan + stempel impor (tanpa dokumen; sumber 'impor' sah tanpa baris dokumen)
    for nama, (n, jumlah, hari_lalu, cab) in KASUS.items():
        c = N[nama]
        pg.sql(f"""set session_replication_role = replica;
          insert into public.customers(id, name, phone) values ('{c}', 'Pelanggan {nama}', '0899{n:08d}') on conflict (id) do nothing;
          insert into public.visits(id, branch_id, customer_id, pet_id) values ('d2000000-0000-4000-8000-{n:012d}', '{cab}', '{c}', 'd3000000-0000-4000-8000-{n:012d}');
          set session_replication_role = origin;""")
        for i in range(jumlah):
            pg.sql(f"""insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor)
               values ('{c}', 'impor', current_date - {hari_lalu}, (current_date - {hari_lalu})::timestamptz + interval '{i + 1} hour', 'stempel', 'uji-{n}-{i}');""")
    # satu pelanggan dengan kunjungan di DUA cabang (A dan B)
    pg.sql(f"""set session_replication_role = replica;
      insert into public.visits(id, branch_id, customer_id, pet_id) values ('d2000000-0000-4000-8000-000000009915', '{CAB_A}', '{N['empat_dua_cabang']}', 'd3000000-0000-4000-8000-000000000015');
      set session_replication_role = origin;""")
    # terbitkan voucher lewat mesin sungguhan (sinkron + terbit) untuk tiap pelanggan
    for nama, c in N.items():
        pg.sql(f"select clinic_private.lg_sinkron('{c}');")
    # stempel tambahan sesudah voucher terbit (stempel bebas baru di atas yang sudah terikat voucher)
    for nama in ("voucher_plus_empat", "voucher_lewat_plus_empat"):
        n = KASUS[nama][0]
        for i in range(4):
            pg.sql(f"""insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor)
               values ('{N[nama]}', 'impor', current_date - 1, (current_date - 1)::timestamptz + interval '{i + 1} hour', 'stempel', 'uji-{n}-b{i}');""")
        pg.sql(f"select clinic_private.lg_sinkron('{N[nama]}');")
    # variasi voucher
    voucher = lambda nama: f"select id, kode, voucher_id from public.loyalti_grooming_voucher where customer_id = '{N[nama]}' and status='aktif' order by diterbitkan_at limit 1"
    # ditebus: event 'tebus' bervoucher (sah karena sumber impor)
    pg.sql(f"""insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, voucher_id, kunci_impor)
         select '{N['voucher_ditebus']}', 'impor', current_date, now(), 'tebus', v.id, 'uji-tebus-6' from ({voucher('voucher_ditebus')}) v;""")
    pg.sql(f"""alter table public.loyalti_grooming_voucher disable trigger guard_loyalti_grooming_voucher;
      update public.loyalti_grooming_voucher set berlaku_sampai = current_date - 1, berlaku_dari = current_date - 200 where id = (select id from ({voucher('voucher_lewat_plus_empat')}) v);
      alter table public.loyalti_grooming_voucher enable trigger guard_loyalti_grooming_voucher;""")
    # batal
    pg.sql(f"""update public.loyalti_grooming_voucher set status = 'batal', batal_at = now(), batal_alasan = 'uji' where id = (select id from ({voucher('voucher_batal')}) v);""")
    # kedaluwarsa (isi voucher dikunci pelindung; matikan sebentar sebagai superuser)
    pg.sql(f"""alter table public.loyalti_grooming_voucher disable trigger guard_loyalti_grooming_voucher;
      update public.loyalti_grooming_voucher set berlaku_sampai = current_date - 1, berlaku_dari = current_date - 200 where id = (select id from ({voucher('voucher_kedaluwarsa')}) v);
      alter table public.loyalti_grooming_voucher enable trigger guard_loyalti_grooming_voucher;""")
    # dibawa dokumen: invoice tidak batal yang memuat kode kampanye voucher itu
    pg.sql(f"""set session_replication_role = replica;
      insert into public.invoices(id, visit_id, subtotal, total, campaign_code)
        select 'd4000000-0000-4000-8000-000000000009', 'd2000000-0000-4000-8000-000000000009', 100000, 100000, v.kode from ({voucher('voucher_dibawa_dokumen')}) v;
      set session_replication_role = origin;""")
    # stempel dibatalkan: batalkan semua stempel pelanggan (kolom batal boleh berubah)
    pg.sql(f"""update public.loyalti_grooming_event set batal_at = now(), batal_alasan = 'uji' where customer_id = '{N['stempel_dibatalkan']}';""")


def lencana(pg, u, ids, header=None):
    arr = "array[" + ",".join(f"'{i}'" for i in ids) + "]::uuid[]" if ids else "'{}'::uuid[]"
    out = pg.sql(sesi(u, header) + f"select public.loyalti_grooming_lencana({arr});\ncommit;")
    return jl(out.splitlines()[-1])


def status_turunan(pg, u, c):
    """Turunan dari loyalti_grooming_status (fungsi layar pembayaran) untuk satu pelanggan sebagai pengguna u."""
    out = pg.sql(sesi(u, None) + f"select public.loyalti_grooming_status('{c}');\ncommit;")
    s = jl(out.splitlines()[-1])
    if not s.get("aktif"):
        return None
    if len(s["voucher"]) > 0:
        return "voucher"
    if s["stempel"] > 0 and s["menuju_voucher"] == 1:
        return "satu"
    return None


def cabang_boleh(pg, u):
    s = "begin;\n" + f"select set_config('request.jwt.claim.sub', '{u}', true);\n"
    out = pg.sql(s + "select coalesce(string_agg(b.id::text, ',' order by b.id), '') from public.branches b where public.user_can_access_branch(b.id);\ncommit;")
    return set(filter(None, out.splitlines()[-1].split(",")))


def kunjungan_cabang(pg):
    out = pg.sql("select customer_id::text || '|' || branch_id::text from public.visits;")
    peta = {}
    for baris in out.splitlines():
        c, b = baris.split("|")
        peta.setdefault(c, set()).add(b)
    return peta


# Turunan status dihitung sebagai superuser-ish pengguna OWNER (status tidak dibatasi cabang untuk stempel/voucher): satu kali per pelanggan.
def harapan(pg):
    return {nama: status_turunan(pg, OWN, c) for nama, c in N.items()}


HARAPAN_TANGAN = {
    "nol": None, "satu_stempel": None, "tiga": None, "empat": "satu", "lima_voucher": "voucher", "voucher_ditebus": None, "voucher_batal": None,
    "voucher_kedaluwarsa": None, "voucher_dibawa_dokumen": None, "kartu_hangus": None, "stempel_dibatalkan": None,
    "empat_cabang_b": "satu", "tampungan": None, "lima_cabang_b": "voucher", "empat_dua_cabang": "satu",
    "voucher_plus_empat": "voucher", "voucher_lewat_plus_empat": "satu",
}


def verifikasi(pg, ringkas=False):
    """B + C. Mengembalikan daftar selisih (kosong = lolos)."""
    beda = []
    ide = harapan(pg)
    visit = kunjungan_cabang(pg)
    semua_id = list(N.values())
    penguji = BOLEH if not ringkas else ["owner", "staff_a", "finance"]
    for nama in penguji:
        u = PENGGUNA[nama][0]
        boleh = cabang_boleh(pg, u)
        hasil = lencana(pg, u, semua_id)
        for k, c in N.items():
            terlihat = bool(visit.get(c, set()) & boleh) and c != TAMP
            harap = ide[k] if terlihat else None
            dapat = hasil.get(c)
            if dapat != harap:
                beda.append((nama, k, "dapat", dapat, "harap", harap))
        extra = set(hasil) - set(semua_id)
        if extra:
            beda.append((nama, "id asing", extra))
    # kasus tangan (nilai bawaan sesudah mesin nyata): dipin supaya turunan status tidak diam-diam berubah arti
    for k, h in HARAPAN_TANGAN.items():
        if ide[k] != h:
            beda.append(("kasus tangan", k, "status", ide[k], "harap", h))
    return beda


def tabel_hitung(pg):
    return pg.last("select (select count(*) from public.loyalti_grooming_event)||','||(select count(*) from public.loyalti_grooming_voucher)||','||"
                   "(select count(*) from public.loyalti_grooming_voucher_stempel)||','||(select count(*) from public.vouchers)||','||(select count(*) from public.campaign_codes)||','||"
                   "(select count(*) from public.loyalti_grooming_audit)")


def pagar(pg):
    def ditolak(sql, teks, mengapa):
        try:
            pg.sql(sql)
        except RuntimeError as error:
            assert teks in str(error), (mengapa, str(error)[:300])
            return
        raise AssertionError(f"{mengapa} seharusnya ditolak")
    arr = f"array['{N['empat']}']::uuid[]"
    ditolak("begin; set local role anon; select public.loyalti_grooming_lencana(" + arr + "); commit;", "permission denied", "anon")
    ditolak(sesi(PENGGUNA["admin_online"][0], None) + f"select public.loyalti_grooming_lencana({arr});\ncommit;", "ADMIN_ONLINE_FUNCTION_DENIED", "Admin Online")
    ditolak(sesi(PENGGUNA["owner_nonaktif"][0], None) + f"select public.loyalti_grooming_lencana({arr});\ncommit;", "LG_AKSES", "akun nonaktif")
    ditolak(sesi(rt.TANPA_PROFIL, None) + f"select public.loyalti_grooming_lencana({arr});\ncommit;", "LG_AKSES", "tanpa profil")
    ditolak(sesi(None, None) + f"select public.loyalti_grooming_lencana({arr});\ncommit;", "LG_AKSES", "tanpa login")
    besar = "array(select ('c2000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 301) g)"
    ditolak(sesi(OWN, None) + f"select public.loyalti_grooming_lencana({besar});\ncommit;", "LG_LENCANA_BATAS", "301 pelanggan")
    # persis 300 boleh
    ok300 = "array(select ('c2000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 300) g)"
    assert pg.sql(sesi(OWN, None) + f"select public.loyalti_grooming_lencana({ok300});\ncommit;").splitlines()[-1] == "{}"
    assert lencana(pg, OWN, []) == {}
    assert jl(pg.sql(sesi(OWN, None) + "select public.loyalti_grooming_lencana(null);\ncommit;").splitlines()[-1]) == {}
    # id null di dalam daftar diabaikan
    out = pg.sql(sesi(OWN, None) + f"select public.loyalti_grooming_lencana(array[null, '{N['empat']}']::uuid[]);\ncommit;")
    assert jl(out.splitlines()[-1]) == {N["empat"]: "satu"}, out
    attr = pg.last(f"select prosecdef::text||'|'||provolatile::text||'|'||array_to_string(proconfig,',') from pg_proc where oid='{FUNGSI}'::regprocedure;")
    assert attr == 'true|s|search_path=""', attr
    acl = pg.last(f"select coalesce(proacl::text,'') from pg_proc where oid='{FUNGSI}'::regprocedure;")
    assert "authenticated=X" in acl and "anon" not in acl and "service_role" not in acl and not acl.startswith("=") and ",=X" not in acl, acl
    sebelum = tabel_hitung(pg)
    pg.sql(sesi(OWN, None) + f"set transaction read only;\nselect public.loyalti_grooming_lencana(array[{','.join(repr(v) for v in N.values())}]::uuid[]);\ncommit;")
    assert tabel_hitung(pg) == sebelum, "fungsi mengubah data"
    assert int(pg.last("select count(*) from pg_proc where proname = 'loyalti_grooming_lencana';")) == 1
    # ambang 2: pelanggan TANPA stempel punya menuju_voucher = 1 tetapi tidak boleh diberi lencana (tidak ada stempel); tanpa sinkron (hanya baca) kartu 1 stempel belum berhak
    pg.sql("update public.loyalti_grooming_setting set ambang = 2;")
    try:
        assert lencana(pg, OWN, [N["nol"]]) == {}, "ambang 2: nol stempel tidak boleh berlencana"
    finally:
        pg.sql("update public.loyalti_grooming_setting set ambang = 6;")
    # program mati (tiga cara): flag, sakelar, nilai minimum 0 -> {}
    for matikan, nyalakan in (
        ("update public.promo_release_flags set enabled = false where flag = 'loyalti_grooming';", "update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';"),
        ("update public.loyalti_grooming_setting set aktif = false;", "update public.loyalti_grooming_setting set aktif = true;"),
        ("update public.loyalti_grooming_setting set nilai_min_stempel = 0;", "update public.loyalti_grooming_setting set nilai_min_stempel = 1;"),
    ):
        pg.sql(matikan)
        try:
            assert lencana(pg, OWN, list(N.values())) == {}, matikan
        finally:
            pg.sql(nyalakan)


def jalankan_semua(pg, ringkas):
    try:
        beda = verifikasi(pg, ringkas)
    except (RuntimeError, AssertionError) as e:
        beda = [("galat", str(e)[:300])]
    try:
        pagar(pg)
        gp = []
    except (RuntimeError, AssertionError) as e:
        gp = [str(e)[:300]]
    return beda, gp


MUTAN = {
    "tanpa batas cabang": [("and exists (select 1 from public.visits v where v.customer_id = x.id and v.branch_id = any (v_boleh))", "and true")],
    "batas cabang semua kunjungan (tanpa cabang pemanggil)": [("v.branch_id = any (v_boleh)", "v.branch_id is not null")],
    "satu = nol stempel boleh": [("       and k.stempel > 0\n", "")],
    "satu = 2 lagi": [("greatest(st.ambang - 1 - k.bebas, 0) = 1", "greatest(st.ambang - 1 - k.bebas, 0) = 2")],
    "satu = sampai 2 lagi": [("greatest(st.ambang - 1 - k.bebas, 0) = 1", "greatest(st.ambang - 1 - k.bebas, 0) between 1 and 2")],
    "satu memakai stempel total bukan bebas": [("greatest(st.ambang - 1 - k.bebas, 0) = 1", "greatest(st.ambang - 1 - k.stempel, 0) = 1")],
    "voucher kedaluwarsa ikut": [("lv.status = 'aktif' and lv.berlaku_sampai >= v_hari", "lv.status = 'aktif'")],
    "voucher batal ikut": [("lv.status = 'aktif' and lv.berlaku_sampai >= v_hari", "lv.berlaku_sampai >= v_hari")],
    "voucher ditebus ikut": [("       and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))\n", "")],
    "voucher dibawa dokumen ikut": [("       and not clinic_private.lg_dibawa_dok(lv)\n", "")],
    "tampungan ikut": [("       and x.id <> clinic_private.lg_tamp()\n", "")],
    "kartu pada tanggal jauh (hangus ikut diabaikan)": [("clinic_private.lg_kartu(c.id, v_hari)", "clinic_private.lg_kartu(c.id, v_hari - 1000)")],
    "voucher dan satu bersamaan": [("     where not exists (select 1 from vch where vch.customer_id = c.id)\n       and k.stempel > 0", "     where k.stempel > 0")],
    "program mati tetap menjawab": [("  if not clinic_private.lg_aktif() then\n    return '{}'::jsonb;\n  end if;\n", "")],
    "tanpa pagar Admin Online": [("  perform admin_online_private.deny_admin_online();\n", "")],
    "tanpa pagar login": [("  if auth.uid() is null or clinic_private.lg_peran() is null then\n    raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501';\n  end if;\n", "")],
    "tanpa batas 300": [("  if cardinality(p_customers) > 300 then\n    raise exception 'LG_LENCANA_BATAS: paling banyak 300 pelanggan per panggilan' using errcode = '22023';\n  end if;\n", "")],
    "batas 400": [("cardinality(p_customers) > 300", "cardinality(p_customers) > 400")],
    "VOLATILE": [("language plpgsql\nstable\nsecurity definer", "language plpgsql\nvolatile\nsecurity definer")],
    "tanpa SECURITY DEFINER": [("stable\nsecurity definer\nset search_path = ''", "stable\nset search_path = ''")],
    "anon boleh": [("revoke all on function public.loyalti_grooming_lencana(uuid[]) from public, anon, service_role;", "revoke all on function public.loyalti_grooming_lencana(uuid[]) from public, service_role;")],
    "voucher_ditebus: tebus tidak sah dihitung (lg_sah dibuang)": [("t.jenis = 'tebus' and clinic_private.lg_sah(t)", "t.jenis = 'tebus' and false")],
}
# Mutan yang setara secara perilaku, dicatat apa adanya (kosong bila tidak ada).
SETARA = {}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/opt/data/kamo-pg-harness/bin"))
    parser.add_argument("--json", default=None)
    args = parser.parse_args()
    laporan = {"mutan": {}}
    with NativePostgres(args.pg_bin) as pg:
        pg.sql(hris.PLATFORM)
        pg.sql(hris.PERAN)
        semua = sorted(MIGRATIONS.glob("*.sql"))
        assert MIGRASI in semua
        for berkas in semua:
            if berkas.name in hris.SEBELUM:
                pg.sql(hris.SEBELUM[berkas.name])
            if "kategori_pengeluaran_rinci" in berkas.name:
                pg.sql(rt.SEED)
            try:
                pg.sql("begin;\n" + berkas.read_text() + "\ncommit;")
            except RuntimeError as error:
                if any(k in berkas.name for k in rt.DATA_FIX_KEYS):
                    continue
                raise AssertionError(f"Migrasi {berkas.name} gagal di klaster bersih:\n{str(error)[:2000]}") from None
        n_sebelum = pg.last("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public';")
        pg.sql("begin;\n" + MIGRASI.read_text() + "\ncommit;")
        assert pg.last("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public';") == n_sebelum
        teks = MIGRASI.read_text().lower()
        for terlarang in ("insert into", "update public.", "delete from", "drop ", "alter table", "create table", "create policy", "begin;", "commit;"):
            assert terlarang not in teks, f"migrasi hanya boleh membuat satu fungsi baca: {terlarang}"
        print(f"PASS A: {len(semua)} migrasi repo berjalan dari nol; migrasi ini idempoten (dua kali), hanya CREATE FUNCTION + comment + grant", flush=True)

        siapkan(pg)
        ide = harapan(pg)
        print("  status per kasus (turunan loyalti_grooming_status):", json.dumps(ide), flush=True)
        beda, gp = jalankan_semua(pg, ringkas=False)
        assert not beda, f"lencana BEDA dari status/kasus tangan: {beda[:6]}"
        print(f"PASS B/C: {len(BOLEH)} pengguna x {len(N)} pelanggan: lencana == turunan loyalti_grooming_status (dibatasi cabang); kasus tangan terpin", flush=True)
        assert not gp, f"pagar gagal: {gp}"
        print("PASS D: anon/Admin Online/nonaktif/tanpa profil/tanpa login ditolak; program mati = {}; 301 ditolak, 300 boleh; null/kosong; STABLE DEFINER search_path kosong; ACL; read-only; tidak menulis", flush=True)
        tak_kosong = sum(1 for v in ide.values() if v)
        assert tak_kosong >= 4, f"fixture kurang variasi ({tak_kosong})"
        laporan.update({"A": len(semua), "kasus": ide})

        # E. mutan
        asli = MIGRASI.read_text()
        hidup, mati = [], []
        for nama, ganti in MUTAN.items():
            sql = asli
            for a, b in ganti:
                assert sql.count(a) == 1, f"jangkar mutan '{nama}' tidak unik ({sql.count(a)}x)"
                sql = sql.replace(a, b)
            pg.sql("drop function public.loyalti_grooming_lencana(uuid[]);")
            pg.sql("begin;\n" + sql + "\ncommit;")
            gb, gp2 = jalankan_semua(pg, ringkas=False)
            terdeteksi = bool(gb or gp2)
            (mati if terdeteksi else hidup).append(nama)
            laporan["mutan"][nama] = "terdeteksi" if terdeteksi else "HIDUP"
            print(f"  mutan {'MATI' if terdeteksi else 'HIDUP'}: {nama}", flush=True)
        pg.sql("drop function public.loyalti_grooming_lencana(uuid[]);")
        pg.sql("begin;\n" + asli + "\ncommit;")
        gb, gp3 = jalankan_semua(pg, ringkas=False)
        assert not (gb or gp3), "fungsi asli tidak pulih sesudah mutan"
        tak_ada = [n for n in hidup if n not in SETARA]
        assert not tak_ada, f"mutan HIDUP: {tak_ada}"
        print(f"PASS E: {len(mati)}/{len(MUTAN)} mutan terdeteksi ({len(hidup)} setara-terdokumentasi); fungsi asli pulih dan hijau", flush=True)

        # F. kecepatan: 300 pelanggan, kartu berisi (4-5 stempel), kunjungan di cabang A; 200 id antrian unik + 300
        pg.sql(f"""set session_replication_role = replica;
          insert into public.customers(id, name, phone) select ('c2000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'Beban ' || g, '0877' || lpad(g::text, 8, '0') from generate_series(1, 300) g;
          insert into public.visits(id, branch_id, customer_id, pet_id)
            select ('d5000000-0000-4000-8000-' || lpad((g * 3 + k)::text, 12, '0'))::uuid, case when g % 10 = 0 then '{CAB_B}'::uuid else '{CAB_A}'::uuid end,
                   ('c2000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('d6000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid
              from generate_series(1, 300) g, generate_series(0, 2) k;
          set session_replication_role = origin;
          insert into public.loyalti_grooming_event(customer_id, sumber, tanggal, waktu, jenis, kunci_impor)
            select ('c2000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'impor', current_date - 5, (current_date - 5)::timestamptz + (e || ' minute')::interval, 'stempel', 'beban-' || g || '-' || e
              from generate_series(1, 300) g, generate_series(1, case when g % 3 = 0 then 5 else 4 end) e;""")
        pg.sql("select clinic_private.lg_sinkron(('c2000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid) from generate_series(1, 300) g;")
        semua_id = [f"c2000000-0000-4000-8000-{g:012d}" for g in range(1, 301)]
        dua_ratus = semua_id[:200]
        waktu_maks = 0.0
        for u in (OWN, PENGGUNA["staff_a"][0]):
            for ids in (dua_ratus, semua_id):
                mulai = time.monotonic()
                h = lencana(pg, u, ids)
                dt = time.monotonic() - mulai
                waktu_maks = max(waktu_maks, dt)
                assert dt < 4, f"terlalu lambat: {dt:.2f}s untuk {len(ids)} pelanggan"
                assert len(h) > 50, len(h)
        # kebenaran pada beban: pelanggan ke-3,6,9... punya 5 stempel -> voucher; selain itu 4 stempel -> satu; cabang B (g % 10 = 0) hanya terlihat bila punya kunjungan di B juga
        h = lencana(pg, OWN, semua_id)
        assert all(h[f"c2000000-0000-4000-8000-{g:012d}"] == ("voucher" if g % 3 == 0 else "satu") for g in range(1, 301)), "isi lencana beban salah"
        laporan["kecepatan_detik_maks"] = round(waktu_maks, 3)
        print(f"PASS F: 300 pelanggan (200 baris unik) satu panggilan: terlama {waktu_maks:.3f} dtk (batas statement 8 dtk); isi benar untuk 300 pelanggan", flush=True)
        # G. rollback: ROLLBACK.sql menghapus fungsi; tepat satu fungsi public hilang; pasang ulang hijau
        rb = (ROOT / "docs/rollback/2026-12-08-lg-klinik-lencana-ROLLBACK.sql").read_text()
        pg.sql("begin;\n" + rb + "\ncommit;")
        assert pg.last("select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public';") == str(int(n_sebelum) - 1), "rollback tidak menghapus tepat satu fungsi"
        assert pg.last("select count(*) from pg_proc where proname = 'loyalti_grooming_lencana';") == "0"
        pg.sql("begin;\n" + MIGRASI.read_text() + "\ncommit;")
        assert not any(jalankan_semua(pg, ringkas=True)), "pasang ulang sesudah rollback tidak hijau"
        print("PASS G: ROLLBACK.sql menghapus fungsi (tepat satu fungsi public hilang); pasang ulang hijau", flush=True)
    if args.json:
        Path(args.json).write_text(json.dumps(laporan, indent=1, default=str))
    print("SEMUA BABAK LOLOS", flush=True)


if __name__ == "__main__":
    main()
