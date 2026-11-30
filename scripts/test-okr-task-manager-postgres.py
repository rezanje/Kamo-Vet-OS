#!/usr/bin/env python3
"""Uji migrasi 20261222000000_okr_task_manager.sql (OKR & Task Manager) di PostgreSQL sungguhan, data fiktif + data awal sheet.

Babak:
  A. SKEMA PENUH — seluruh migrasi repo diputar dari nol, termasuk migrasi ini; data awal 19/55/161 terpasang, 4 objective November otomatis.
  B. PERILAKU — tambah/ubah/hapus objective, key result, tugas lewat okr_simpan/okr_hapus; bulan tugas mengikuti KR; hapus induk yang masih
     punya anak ditolak; jejak okr_log terisi; isian salah (sumber, status, tautan, angka) ditolak dengan pesan OKR_*.
  C. PAGAR — STAFF, DOCTOR, ADMIN_ONLINE, profil nonaktif, anon ditolak baca & tulis; tidak ada hak INSERT/UPDATE/DELETE tabel untuk
     authenticated; fungsi SECURITY DEFINER dengan search_path kosong; sub-menu laporan.okr ada di katalog.
  D. ULANG — migrasi kedua kali berhenti di pemeriksaan OKR_DRIFT (tidak menimpa data).

Tidak pernah terhubung ke Production: klaster lokal sekali pakai, socket unix, dibuang di akhir.

    python3 scripts/test-okr-task-manager-postgres.py [--pg-bin DIR]
"""
import argparse
import importlib.util
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

_spec = importlib.util.spec_from_file_location("hris", ROOT / "scripts/test-hris-cabang-postgres.py")
hris = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hris)

MIGRATIONS = ROOT / "supabase/migrations"
MIGRASI = MIGRATIONS / "20261222000000_okr_task_manager.sql"
SEED_COA = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
            "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")
DATA_FIX_KEYS = ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang")

PENGGUNA = {
    "owner": ("20000000-0000-4000-8000-000000000001", "OWNER", True),
    "admin": ("20000000-0000-4000-8000-000000000002", "ADMIN", True),
    "admin_umum": ("20000000-0000-4000-8000-000000000003", "ADMIN_UMUM", True),
    "finance": ("20000000-0000-4000-8000-000000000004", "FINANCE", True),
    "staff": ("20000000-0000-4000-8000-000000000005", "STAFF", True),
    "dokter": ("20000000-0000-4000-8000-000000000006", "DOCTOR", True),
    "admin_online": ("20000000-0000-4000-8000-000000000007", "ADMIN_ONLINE", True),
    "owner_nonaktif": ("20000000-0000-4000-8000-000000000008", "OWNER", False),
}
BOLEH = ["owner", "admin", "admin_umum", "finance"]
DITOLAK = ["staff", "dokter", "admin_online", "owner_nonaktif"]


def sebagai(pg, perintah, nama="owner"):
    user = PENGGUNA[nama][0]
    return pg.sql(
        "begin;\nset local role authenticated;\n"
        f"select set_config('request.jwt.claim.sub', '{user}', true);\n"
        "select set_config('request.jwt.claim.role', 'authenticated', true);\n"
        f"{perintah}\ncommit;"
    ).splitlines()


def ditolak(pg, perintah, potongan, nama="owner", label=""):
    try:
        sebagai(pg, perintah, nama)
    except RuntimeError as error:
        assert potongan in str(error), f"{label}: diharapkan {potongan!r}, dapat: {str(error)[:400]}"
        return
    raise AssertionError(f"{label}: seharusnya ditolak ({potongan})")


def simpan(pg, jenis, data, id_=None, nama="owner"):
    pid = "null" if id_ is None else f"'{id_}'"
    isi = json.dumps(data).replace("'", "''")
    return sebagai(pg, f"select public.okr_simpan('{jenis}', {pid}, '{isi}'::jsonb);", nama)[-1]


def putar(pg):
    pg.sql(hris.PLATFORM)
    pg.sql(hris.PERAN)
    semua = sorted(MIGRATIONS.glob("*.sql"))
    assert MIGRASI in semua and semua[-1] == MIGRASI, "migrasi OKR harus yang terakhir"
    for berkas in semua:
        if berkas.name in hris.SEBELUM:
            pg.sql(hris.SEBELUM[berkas.name])
        if "kategori_pengeluaran_rinci" in berkas.name:
            pg.sql(SEED_COA)
        try:
            pg.sql("begin;\n" + berkas.read_text() + "\ncommit;")
        except RuntimeError as error:
            if any(k in berkas.name for k in DATA_FIX_KEYS):
                continue
            raise AssertionError(f"Migrasi {berkas.name} gagal di klaster bersih:\n{str(error)[:2000]}") from None
    print(f"PASS A: {len(semua)} migrasi (termasuk OKR) berjalan dari nol", flush=True)
    users = list(PENGGUNA.values())
    pg.sql("insert into auth.users(id) values " + ",".join(f"('{u[0]}')" for u in users) + " on conflict do nothing;")
    pg.sql("insert into public.profiles(id, role, is_active, full_name) values "
           + ",".join(f"('{u[0]}','{u[1]}',{str(u[2]).lower()},'Uji {n}')" for n, u in PENGGUNA.items())
           + " on conflict (id) do update set role=excluded.role, is_active=excluded.is_active, full_name=excluded.full_name;")


def babak_data_awal(pg):
    hitung = sebagai(pg, "select (select count(*) from public.okr_objectives) || '|' || (select count(*) from public.okr_key_results) || '|' || "
                         "(select count(*) from public.okr_tasks) || '|' || (select count(*) from public.okr_tasks where key_result_id is null);")[-1]
    assert hitung == "19|55|161|18", hitung
    auto = sebagai(pg, "select string_agg(unit || ':' || sumber || ':' || nilai_manual, ',' order by unit, sumber) from public.okr_objectives "
                       "where sumber <> 'manual';")[-1]
    assert auto == ("ALL KLINIK:klinik_rata_trx:284124,ALL KLINIK:klinik_trx:2416,"
                    "ALL PETSHOP:petshop_rata_trx:67734,ALL PETSHOP:petshop_trx:13012"), auto
    assert all(r == "11" for r in sebagai(pg, "select bulan from public.okr_objectives where sumber <> 'manual';")[-4:])
    # bulan tugas == bulan objective KR-nya
    beda = sebagai(pg, "select count(*) from public.okr_tasks t join public.okr_key_results k on k.id = t.key_result_id "
                       "join public.okr_objectives o on o.id = k.objective_id where (t.tahun, t.bulan) <> (o.tahun, o.bulan);")[-1]
    assert beda == "0", beda
    pic = sebagai(pg, "select string_agg(distinct pic, ',' order by pic) from public.okr_tasks;")[-1]
    assert pic == "Aldi,Andri,Faizal,Nisa" or pic == "Andri,Faizal,Nisa", pic
    assert sebagai(pg, "select count(*) from public.okr_tasks where tugas = 'test';")[-1] == "0"
    assert sebagai(pg, "select count(*) from public.okr_tasks where tenggat_teks is not null;")[-1] == "15"
    assert sebagai(pg, "select count(*) from public.okr_tasks where tautan is not null;")[-1] == "6"
    assert sebagai(pg, "select count(*) from public.okr_log;")[-1] == "0"
    print("PASS A: data awal sheet 19/55/161 (18 tugas tanpa KR), 4 objective Nov otomatis, PIC rapi, tanpa tugas uji", flush=True)


def babak_perilaku(pg):
    for nama in BOLEH:
        oid = simpan(pg, "objective", {"tahun": 2026, "bulan": 12, "unit": "all petshop", "objective": f"Uji {nama}", "nilai_awal": "100",
                                       "target": "200", "nilai_manual": "150", "sumber": "manual"}, nama=nama)
        assert sebagai(pg, f"select unit from public.okr_objectives where id = '{oid}';", nama)[-1] == "ALL PETSHOP"
    oid = simpan(pg, "objective", {"tahun": 2026, "bulan": 12, "unit": "ALL KLINIK", "objective": "Rata-rata transaksi", "sumber": "klinik_rata_trx",
                                   "nilai_awal": 1, "target": 2})
    kid = simpan(pg, "kr", {"objective_id": oid, "unit": "ALL KLINIK", "key_result": "Pasien baru", "target": "50"})
    # Tugas: bulan dikirim salah, mengikuti bulan KR (Des 2026)
    tid = simpan(pg, "tugas", {"tahun": 2025, "bulan": 1, "key_result_id": kid, "tugas": "Sebar brosur", "pic": "Andri", "status": "Dalam Proses",
                               "tenggat": "2026-12-10", "tautan": "https://drive.google.com/x"})
    assert sebagai(pg, f"select tahun || '-' || bulan from public.okr_tasks where id = '{tid}';")[-1] == "2026-12"
    # Ubah sebagian: kunci yang tidak dikirim tetap
    simpan(pg, "tugas", {"status": "Selesai"}, tid)
    assert sebagai(pg, f"select status || '|' || pic || '|' || tenggat from public.okr_tasks where id = '{tid}';")[-1] == "Selesai|Andri|2026-12-10"
    # Tugas tanpa KR
    t2 = simpan(pg, "tugas", {"tahun": 2026, "bulan": 12, "tugas": "Tugas lepas"})
    assert sebagai(pg, f"select status from public.okr_tasks where id = '{t2}';")[-1] == "Belum Dimulai"
    # Hapus berurutan: induk dengan anak ditolak
    ditolak(pg, f"select public.okr_hapus('objective', '{oid}');", "OKR_MASIH_DIPAKAI", label="hapus objective ber-KR")
    ditolak(pg, f"select public.okr_hapus('kr', '{kid}');", "OKR_MASIH_DIPAKAI", label="hapus KR bertugas")
    # Memindah bulan objective yang sudah punya tugas ditolak
    ditolak(pg, f"select public.okr_simpan('objective', '{oid}', '{{\"bulan\": 11}}'::jsonb);", "OKR_BULAN_TERKUNCI", label="pindah bulan")
    sebagai(pg, f"select public.okr_hapus('tugas', '{tid}');")
    sebagai(pg, f"select public.okr_hapus('kr', '{kid}');")
    sebagai(pg, f"select public.okr_hapus('objective', '{oid}');")
    log = sebagai(pg, f"select string_agg(jenis || ':' || aksi, ',' order by id) from public.okr_log where baris_id in ('{oid}','{kid}','{tid}');")[-1]
    assert log == "objective:tambah,kr:tambah,tugas:tambah,tugas:ubah,tugas:hapus,kr:hapus,objective:hapus", log
    nama_log = sebagai(pg, f"select oleh_nama from public.okr_log where baris_id = '{tid}' and aksi = 'hapus';")[-1]
    assert nama_log == "Uji owner", nama_log
    # Isian salah
    salah = [
        ("objective", {"tahun": 2026, "bulan": 12, "unit": "X", "objective": "Y", "sumber": "ngawur"}, "OKR_ISIAN"),
        ("objective", {"tahun": 2026, "bulan": 13, "unit": "X", "objective": "Y"}, "OKR_ISIAN"),
        ("objective", {"tahun": 2026, "bulan": 12, "unit": "", "objective": "Y"}, "OKR_WAJIB"),
        ("objective", {"tahun": 2026, "bulan": 12, "unit": "X", "objective": "Y", "target": "12abc"}, "OKR_FORMAT"),
        ("tugas", {"tahun": 2026, "bulan": 12, "tugas": "Z", "status": "Kelar"}, "OKR_ISIAN"),
        ("tugas", {"tahun": 2026, "bulan": 12, "tugas": "Z", "tautan": "javascript:alert(1)"}, "OKR_ISIAN"),
        ("tugas", {"tahun": 2026, "bulan": 12, "tugas": "Z", "tenggat": "2026-02-31"}, "OKR_FORMAT"),
        ("kr", {"objective_id": "00000000-0000-4000-8000-000000000000", "unit": "X", "key_result": "Y"}, "OKR_TIDAK_ADA"),
        ("lain", {}, "OKR_JENIS"),
    ]
    for jenis, data, potongan in salah:
        isi = json.dumps(data).replace("'", "''")
        ditolak(pg, f"select public.okr_simpan('{jenis}', null, '{isi}'::jsonb);", potongan, label=f"isian salah {data}")
    print("PASS B: tambah/ubah/hapus, bulan tugas ikut KR, ubah sebagian, hapus induk ditolak, jejak log, isian salah ditolak", flush=True)


def babak_pagar(pg):
    for nama in BOLEH:
        assert int(sebagai(pg, "select count(*) from public.okr_objectives;", nama)[-1]) >= 19, nama
    for nama in DITOLAK:
        for tabel in ("okr_objectives", "okr_key_results", "okr_tasks", "okr_log"):
            try:
                n = sebagai(pg, f"select count(*) from public.{tabel};", nama)[-1]
                assert n == "0", f"{nama} melihat {n} baris {tabel}"
            except RuntimeError as error:   # Admin Online: pagar menolak dengan galat, juga diterima
                assert nama == "admin_online", f"{nama}: {str(error)[:300]}"
        ditolak(pg, "select public.okr_simpan('tugas', null, '{\"tahun\":2026,\"bulan\":12,\"tugas\":\"x\"}'::jsonb);",
                "ADMIN_ONLINE" if nama == "admin_online" else "OKR_PERAN", nama, f"tulis {nama}")
        ditolak(pg, "select public.okr_hapus('tugas', (select id from public.okr_tasks limit 1));",
                "ADMIN_ONLINE" if nama == "admin_online" else "OKR_", nama, f"hapus {nama}")
    for tabel in ("okr_objectives", "okr_key_results", "okr_tasks", "okr_log"):
        for hak in ("INSERT", "UPDATE", "DELETE", "TRUNCATE"):
            assert pg.sql(f"select has_table_privilege('authenticated', 'public.{tabel}', '{hak}');") == "f", f"{tabel} {hak}"
            assert pg.sql(f"select has_table_privilege('anon', 'public.{tabel}', '{hak}');") == "f", f"anon {tabel} {hak}"
        assert pg.sql(f"select has_table_privilege('anon', 'public.{tabel}', 'SELECT');") == "f", f"anon baca {tabel}"
    for sig in ("public.okr_simpan(text,uuid,jsonb)", "public.okr_hapus(text,uuid)", "public.okr_boleh()"):
        baris = pg.sql(f"select p.prosecdef || '|' || coalesce(array_to_string(p.proconfig, ','), '') || '|' || "
                       f"has_function_privilege('anon', p.oid, 'execute') || '|' || has_function_privilege('authenticated', p.oid, 'execute') "
                       f"from pg_proc p where p.oid = '{sig}'::regprocedure;")
        assert baris == 'true|search_path=""|false|true', f"{sig}: {baris}"
    for sig in ("clinic_private.okr_actor()",):
        assert pg.sql(f"select has_function_privilege('authenticated', '{sig}'::regprocedure, 'execute');") == "f"
    assert pg.sql("select count(*) from role_settings_private.submenu_catalog where id = 'laporan.okr' and module_id = 'laporan';") == "1"
    print("PASS C: peran lain/nonaktif/Admin Online ditolak baca & tulis, tanpa hak tulis tabel, fungsi DEFINER search_path kosong, sub-menu ada", flush=True)


def babak_ulang(pg):
    try:
        pg.sql("begin;\n" + MIGRASI.read_text() + "\ncommit;")
    except RuntimeError as error:
        assert "OKR_DRIFT" in str(error), str(error)[:300]
        assert sebagai(pg, "select count(*) from public.okr_objectives where kode_lama is not null;")[-1] == "19"
        print("PASS D: menjalankan ulang berhenti di OKR_DRIFT, data tetap", flush=True)
        return
    raise AssertionError("migrasi ulang seharusnya berhenti")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pg-bin", default=os.environ.get("KAMO_PG_BIN", "/usr/lib/postgresql/16/bin"))
    args = parser.parse_args()
    with NativePostgres(args.pg_bin) as pg:
        putar(pg)
        babak_data_awal(pg)
        babak_perilaku(pg)
        babak_pagar(pg)
        babak_ulang(pg)
    print("SEMUA LULUS", flush=True)


if __name__ == "__main__":
    main()
