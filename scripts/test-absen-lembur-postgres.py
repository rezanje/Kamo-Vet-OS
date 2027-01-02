#!/usr/bin/env python3
"""Absen lembur (28 Des 2026): masuk lembur → pulang lembur + catatan, keputusan HR (migrasi 20261231100000_absen_lembur.sql).

Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL, no network.

  python3 -I scripts/test-absen-lembur-postgres.py [--pg-bin DIR] [--json out.json]
"""
import argparse, importlib.util, json, os, sys, uuid
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

spec = importlib.util.spec_from_file_location("fixture", ROOT / "scripts/test-accurate-inventory-accounting-postgres.py")
fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
CANDIDATE = ROOT / "supabase/migrations/20261231100000_absen_lembur.sql"
# Mengganti absen_mandiri & lembur_lokasi, jadi dipasang sesudah CANDIDATE: absen hanya dari cabang bertitik.
WAJIB_TITIK = ROOT / "supabase/migrations/20270102110000_absen_wajib_titik_cabang.sql"
RESULTS = []

U = lambda n: f"c1000000-0000-4000-8000-{n:012d}"
OWNER, ADMIN_A, ADMIN_B, FINANCE, S1, S2, S3, S4, S5, S6, S7, S8 = (U(i) for i in range(1, 13))
E = lambda n: f"c1eeeeee-0000-4000-8000-{n:012d}"
E1, E2, E3, E4, E5, E6, E7, E_ADMIN, E8 = (E(i) for i in range(1, 10))
CAB_A, CAB_B, CAB_C = U(101), U(102), U(103)
SH_PAGI, SH_MALAM, SH_LIBUR, SH_PAGI_B = U(201), U(202), U(203), U(204)
LAT_A, LNG_A = -6.2, 106.8          # Cabang A, radius 200 m
LAT_B, LNG_B = -6.3, 106.9          # Cabang B, radius 200 m
NEAR_A = (LAT_A + 0.0009, LNG_A)    # ±100 m dari A
FAR_A = (LAT_A + 0.009, LNG_A)      # ±1 km dari A
D = "2026-11-20"                    # Jumat
D_KEMARIN, D_BESOK, D_LUSA = "2026-11-19", "2026-11-21", "2026-11-22"


def q(v): return "null" if v is None else "'" + str(v).replace("'", "''") + "'"


def check(name, ok, detail=None, kind="feature"):
    RESULTS.append(dict(case=name, kind=kind, status="PASS" if ok else "FAIL", detail=detail))
    print(RESULTS[-1]["status"], name, json.dumps(detail, default=str)[:300], flush=True)


# Migrasi 20261123084004 memeriksa akun beban yang hanya ada di COA hosted: dibuatkan akun fiktif untuk rantai sekali pakai.
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008','740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;\n")
# Migrasi koreksi data khusus hosted gagal di rantai kosong; ditoleransi dan tidak pernah menjadi bagian bukti.
DATA_FIX = [f.read_text() for f in (ROOT / "supabase/migrations").glob("*.sql")
            if any(k in f.name for k in ("koreksi_saldo_awal_fb", "ralat_saldo_awal", "sambung_jurnal_pengeluaran", "saldo_awal_kas_toko_ke_cabang"))]


class _HoldBack:
    """Shared fixture bootstrap, every migration except the candidate."""
    def __init__(self, db): self.db = db
    def sql(self, source):
        if source in ["begin;\n" + m.read_text() + "\ncommit;" for m in (CANDIDATE, WAJIB_TITIK)]: return ""
        if source.startswith("begin;\n-- Kategori pengeluaran rinci"): source = SEED + source
        if any(t in source for t in DATA_FIX):
            try: return self.db.sql(source)
            except RuntimeError: return ""
        return self.db.sql(source)


class H:
    def __init__(self, db): self.db = db
    def sql(self, s): return self.db.sql(s)

    def val(self, s, user=None, role="authenticated"):
        if user is None and role == "authenticated": out = self.db.sql(s)
        else:
            out = self.db.sql(f"begin;\nset local role {role};\n"
                              + (f"select set_config('request.jwt.claim.sub',{q(user)},true);\n"
                                 f"select set_config('request.jwt.claims',{q(json.dumps(dict(sub=user, role=role)))},true);\n"
                                 f"select set_config('request.jwt.claim.role',{q(role)},true);\n" if user else "")
                              + s + "\ncommit;")
        lines = [x for x in out.splitlines() if x != ""]
        return lines[-1] if lines else ""

    def err(self, s, user=None, role="authenticated"):
        try: self.val(s, user, role); return None
        except RuntimeError as e: return str(e)


def set_now(h, wib):
    """Pin the server clock used by the attendance functions (test seam private.absen_sekarang)."""
    h.sql("create or replace function private.absen_sekarang() returns timestamptz language sql stable set search_path='' "
          f"as $$ select {q(wib + '+07')}::timestamptz $$;")


def foto(h, user, emp, tgl, kind, upload=True):
    path = f"{emp}/{tgl}/{kind}-{uuid.uuid4()}.jpg"
    if upload:
        try: h.val(f"insert into storage.objects(bucket_id,name) values('absensi-foto',{q(path)});", user)
        except RuntimeError: pass  # baseline: policy unggah belum ada
    return path


def absen(h, user, jenis, pos, path):
    lat, lng = pos if pos else (None, None)
    try:
        return None, json.loads(h.val(f"select public.absen_mandiri({q(jenis)},{q(lat)}::float8,{q(lng)}::float8,{q(path)});", user))
    except RuntimeError as e: return str(e), None


def lembur(h, user, jenis, pos, path, catatan=None):
    lat, lng = pos if pos else (None, None)
    try:
        return None, json.loads(h.val(f"select public.absen_lembur({q(jenis)},{q(lat)}::float8,{q(lng)}::float8,{q(path)},{q(catatan)});", user))
    except RuntimeError as e: return str(e), None


def putuskan(h, user, lid, setuju, catatan=None, jam=None):
    try:
        return None, json.loads(h.val(f"select public.putuskan_lembur({q(lid)}::uuid,{str(setuju).lower()},{q(catatan)},{q(jam)}::time);", user))
    except RuntimeError as e: return str(e), None


def baris(h, lid):
    return json.loads(h.val(f"select to_jsonb(l) from public.overtime_requests l where id={q(lid)}"))


def att(h, emp, tgl):
    out = h.val("select coalesce((select to_jsonb(a) from public.attendance a where employee_id=" + q(emp) + " and tanggal=" + q(tgl) + "),'null')")
    return json.loads(out)


def nrows(h, emp): return int(h.val(f"select count(*) from public.attendance where employee_id={q(emp)}"))


def prep(h):
    users = [(OWNER, "OWNER"), (ADMIN_A, "ADMIN"), (ADMIN_B, "ADMIN"), (FINANCE, "FINANCE")] + [(u, "STAFF") for u in (S1, S2, S3, S4, S5, S6, S7, S8)]
    h.sql("insert into auth.users(id,raw_user_meta_data) values " + ",".join(f"({q(u)},'{{\"full_name\":\"Uji C1\"}}'::jsonb)" for u, _ in users) + ";")
    h.sql("".join(f"update public.profiles set role={q(r)},is_active=true where id={q(u)};" for u, r in users))
    h.sql("delete from public.role_capabilities; insert into public.role_capabilities(role,all_branches,create_accounts) values"
          " ('OWNER',true,true),('ADMIN',false,false),('FINANCE',true,false),('STAFF',false,false),('DOCTOR',false,false);")
    h.sql(f"insert into public.branches(id,code,name,type,is_active) values ({q(CAB_A)},'C1-A','Cabang Uji A','KLINIK',true),"
          f"({q(CAB_B)},'C1-B','Cabang Uji B','BOTH',true),({q(CAB_C)},'C1-C','Cabang Uji C','PETSHOP',true);"
          f"update public.branches set lat={LAT_A},lng={LNG_A},radius_m=200 where id={q(CAB_A)};"
          f"update public.branches set lat={LAT_B},lng={LNG_B},radius_m=200 where id={q(CAB_B)};")
    h.sql(f"insert into public.user_branches(user_id,branch_id) values ({q(ADMIN_A)},{q(CAB_A)}),({q(ADMIN_B)},{q(CAB_B)});")
    emps = [(E1, S1, CAB_A, "Aktif"), (E2, S2, CAB_B, "Aktif"), (E3, S3, CAB_B, "Aktif"), (E4, S4, CAB_A, "Aktif"),
            (E5, S5, CAB_A, "Aktif"), (E6, S6, None, "Aktif"), (E7, S7, CAB_A, "Nonaktif"), (E_ADMIN, ADMIN_A, CAB_A, "Aktif"),
            (E8, S8, CAB_C, "Aktif")]
    h.sql("insert into public.employees(id,nama,profile_id,branch_id,status) values "
          + ",".join(f"({q(e)},'Karyawan Uji {i}',{q(p)},{q(b)},{q(s)})" for i, (e, p, b, s) in enumerate(emps, 1)) + ";")
    # Penugasan: E3 cabang utama (data lama) = B, tapi penugasan berjalan hanya A; penugasan B sudah berakhir.
    h.sql("delete from public.employee_branch_assignments where employee_id in (" + ",".join(q(e) for e, *_ in emps) + ");"
          "insert into public.employee_branch_assignments(employee_id,branch_id,role,effective_date) values "
          + ",".join(f"({q(e)},{q(b)},'PRIMARY','2026-01-01')" for e, _, b, _ in emps if b and e != E3)
          + f",({q(E3)},{q(CAB_A)},'SECONDARY','2026-01-01'),({q(E3)},{q(CAB_B)},'PRIMARY','2026-01-01');"
          f"update public.employee_branch_assignments set end_date='2026-10-31',ended_at=now(),ended_by={q(OWNER)},ended_reason='pindah cabang uji'"
          f" where employee_id={q(E3)} and branch_id={q(CAB_B)};")
    h.sql(f"insert into public.work_shifts(id,nama,jam_masuk,jam_pulang,is_libur,branch_id) values"
          f" ({q(SH_PAGI)},'Pagi','08:00','17:00',false,null),({q(SH_MALAM)},'Malam','22:00','06:00',false,{q(CAB_A)}),"
          f" ({q(SH_LIBUR)},'Libur',null,null,true,null),({q(SH_PAGI_B)},'Pagi B','08:00','17:00',false,{q(CAB_B)});")
    sched = [(E1, D, SH_PAGI), (E1, D_LUSA, SH_PAGI), (E2, D, SH_PAGI), (E3, D, SH_PAGI), (E4, D, SH_MALAM), (E4, D_BESOK, SH_LIBUR),
             (E5, D, SH_MALAM), (E8, D, SH_PAGI), (E_ADMIN, D, SH_PAGI)]
    h.sql("insert into public.employee_schedules(employee_id,tanggal,shift_id) values " + ",".join(f"({q(e)},{q(t)},{q(s)})" for e, t, s in sched) + ";")
    # Storage Supabase asli: RLS menyala dan role authenticated boleh SELECT/INSERT (dibatasi policy). Shim uji tidak.
    h.sql("alter table storage.objects enable row level security; grant select, insert on storage.objects to authenticated;")


def run(h):
    n = lambda emp: int(h.val(f"select count(*) from public.overtime_requests where employee_id={q(emp)}"))
    f = lambda u, e, t, k: foto(h, u, e, t, k)

    def alur_utama():  # contoh klien: 08.00-17.01 lalu lembur 17.01-20.00
        set_now(h, f"{D} 08:00:00")
        e, _ = absen(h, S1, "masuk", NEAR_A, f(S1, E1, D, "in"))
        check("absen biasa tetap jalan setelah migrasi", e is None, e)
        set_now(h, f"{D} 17:01:00")
        e, _ = lembur(h, S1, "masuk", NEAR_A, f(S1, E1, D, "lin"))
        check("masih tercatat masuk kerja: masuk lembur ditolak", bool(e) and "LEMBUR_BELUM_PULANG" in e and n(E1) == 0, e)
        absen(h, S1, "pulang", NEAR_A, f(S1, E1, D, "out"))
        e, _ = lembur(h, S1, "pulang", NEAR_A, f(S1, E1, D, "lout"), "stok opname")
        check("pulang lembur tanpa masuk lembur: ditolak", bool(e) and "LEMBUR_BELUM_MASUK" in e, e)
        e, _ = lembur(h, S1, "masuk", NEAR_A, None)
        check("tanpa selfie: ditolak", bool(e) and "LEMBUR_FOTO" in e, e)
        e, _ = lembur(h, S1, "masuk", NEAR_A, f(S1, E1, D, "in"))
        check("foto absen biasa tidak bisa dipakai untuk lembur", bool(e) and "LEMBUR_FOTO" in e, e)
        e, _ = lembur(h, S1, "masuk", FAR_A, f(S1, E1, D, "lin"))
        check("di luar radius cabang: ditolak dengan jarak", bool(e) and "LEMBUR_DI_LUAR_RADIUS" in e and "Cabang Uji A" in e, e)
        e, _ = lembur(h, S1, "masuk", None, f(S1, E1, D, "lin"))
        check("lokasi HP kosong: ditolak", bool(e) and "LEMBUR_LOKASI_KOSONG" in e and n(E1) == 0, e)
        e, r = lembur(h, S1, "masuk", NEAR_A, f(S1, E1, D, "lin"))
        l = baris(h, r["id"]) if r else {}
        check("masuk lembur: Berjalan, jam kosong, lokasi & foto tercatat", e is None and l["status"] == "Berjalan" and l["jam"] is None
              and l["branch_id"] == CAB_A and 80 <= l["jarak_mulai_m"] <= 120 and l["foto_mulai"] and l["tanggal"] == D, e or l)
        e, _ = lembur(h, S1, "masuk", NEAR_A, f(S1, E1, D, "lin"))
        check("masuk lembur dua kali: ditolak", bool(e) and "LEMBUR_SUDAH_MASUK" in e and "17:01" in e, e)
        e, _ = putuskan(h, ADMIN_A, l["id"], True, jam="19:00")
        check("HR tidak bisa memutuskan lembur yang masih jalan", bool(e) and "LEMBUR_MASIH_JALAN" in e, e)
        set_now(h, f"{D} 20:00:30")
        e, _ = lembur(h, S1, "pulang", NEAR_A, f(S1, E1, D, "lout"), "  ")
        check("pulang lembur tanpa catatan: ditolak", bool(e) and "LEMBUR_CATATAN" in e, e)
        e, r = lembur(h, S1, "pulang", NEAR_A, f(S1, E1, D, "lout"), "Bantu stok opname")
        l = baris(h, l["id"])
        check("pulang lembur: 179 menit = 2,98 jam, Menunggu, catatan tersimpan", e is None and r["menit"] == 179 and float(l["jam"]) == 2.98
              and l["status"] == "Menunggu" and l["alasan"] == "Bantu stok opname" and l["foto_selesai"], e or l)
        check("absen biasa hari itu tidak berubah", att(h, E1, D)["jam_pulang"] == "17:01:00")

        # Akses
        e = h.err(f"insert into public.overtime_requests(employee_id,tanggal,jam) values ({q(E1)},{q(D)},9);", S1)
        check("staf tidak bisa mengetik lembur langsung", bool(e) and "row-level security" in e, e)
        h.val(f"update public.overtime_requests set jam=20,status='Disetujui' where id={q(l['id'])};", ADMIN_A)
        check("ADMIN tidak bisa mengubah jam/status langsung", baris(h, l["id"])["status"] == "Menunggu" and float(baris(h, l["id"])["jam"]) == 2.98)
        check("staf melihat lemburnya sendiri, tidak punya orang lain", h.val("select count(*) from public.overtime_requests", S1) == "1"
              and h.val("select count(*) from public.overtime_requests", S2) == "0")
        e, _ = putuskan(h, S1, l["id"], True)
        check("staf tidak bisa memutuskan", bool(e) and "LEMBUR_AKSES" in e, e)
        e, _ = putuskan(h, ADMIN_B, l["id"], True)
        check("ADMIN cabang lain tidak bisa memutuskan", bool(e) and "LEMBUR_AKSES" in e, e)
        e, r = putuskan(h, ADMIN_A, l["id"], True, "ok")
        l = baris(h, l["id"])
        check("ADMIN pengelola menyetujui: jam tetap, penyetuju tercatat", e is None and l["status"] == "Disetujui" and float(l["jam"]) == 2.98 and l["approved_by"] == ADMIN_A, e or l)
        e, _ = putuskan(h, ADMIN_A, l["id"], False)
        check("memutuskan ulang: ditolak", bool(e) and "LEMBUR_SUDAH_DIPUTUSKAN" in e, e)
        see = lambda u: int(h.val(f"select count(*) from storage.objects where name={q(l['foto_mulai'])};", u))
        check("foto lembur: hanya pemilik, ADMIN pengelola, OWNER", (see(S1), see(ADMIN_A), see(OWNER), see(ADMIN_B), see(S2)) == (1, 1, 1, 0, 0))
        set_now(h, f"{D} 21:00:00")
        e, r = lembur(h, S1, "masuk", NEAR_A, f(S1, E1, D, "lin"))
        check("lembur kedua di tanggal yang sama: boleh", e is None and n(E1) == 2, e)

    def shift_malam():
        h.sql(f"insert into public.attendance(employee_id,tanggal,jam_masuk,jam_pulang,status,waktu_masuk,waktu_pulang) values"
              f" ({q(E5)},{q(D)},'16:00','00:10','Hadir','{D} 16:00+07','{D_BESOK} 00:10+07');")
        set_now(h, f"{D_BESOK} 00:15:00")
        e, r = lembur(h, S5, "masuk", NEAR_A, f(S5, E5, D_BESOK, "lin"))
        check("lanjut lembur lewat tengah malam: ikut tanggal kerja shift-nya", e is None and r["tanggal"] == D, e or r)
        set_now(h, f"{D_BESOK} 02:15:00")
        e, r = lembur(h, S5, "pulang", NEAR_A, f(S5, E5, D_BESOK, "lout"), "jaga rawat inap")
        check("lembur malam 2 jam", e is None and r["menit"] == 120, e or r)

    def lupa_pulang():
        set_now(h, f"{D} 18:00:00")
        e, r = lembur(h, S3, "masuk", NEAR_A, f(S3, E3, D, "lin"))
        check("tanpa absen biasa (hari libur): boleh lembur, cabang dari penugasan berjalan", e is None and baris(h, r["id"])["branch_id"] == CAB_A, e)
        lid = r["id"]
        set_now(h, f"{D_BESOK} 08:00:00")
        e, _ = absen(h, S3, "masuk", NEAR_A, f(S3, E3, D_BESOK, "in"))
        check("lupa pulang lembur tidak menghalangi absen besoknya", e is None, e)
        e, _ = lembur(h, S3, "pulang", NEAR_A, f(S3, E3, D_BESOK, "lout"), "lupa kemarin")
        check("sesi lupa tidak bisa ditutup staf jadi 14 jam", bool(e) and "LEMBUR_LUPA_PULANG" in e, e)
        e, _ = putuskan(h, ADMIN_A, lid, True)
        check("HR menyetujui sesi lupa tanpa jam pulang: ditolak", bool(e) and "LEMBUR_JAM" in e, e)
        e, _ = putuskan(h, ADMIN_A, lid, True, jam="17:00")
        check("jam pulang tidak wajar (besok sore): ditolak", bool(e) and "LEMBUR_JAM" in e, e)
        e, r = putuskan(h, ADMIN_A, lid, True, jam="20:30")
        check("HR mengisi jam pulang 20:30: 2,5 jam disetujui", e is None and float(r["jam"]) == 2.5 and baris(h, lid)["waktu_selesai"] is None, e or r)
        set_now(h, f"{D} 18:00:00")
        h.sql(f"update public.branches set lat={LAT_B},lng={LNG_B} where id={q(CAB_C)};")
        e, r = lembur(h, S8, "masuk", (LAT_B, LNG_B), f(S8, E8, D, "lin"))
        lid = r["id"]
        set_now(h, f"{D_BESOK} 10:30:00")
        e, r = lembur(h, S8, "masuk", (LAT_B, LNG_B), f(S8, E8, D_BESOK, "lin"))
        check("sesi lupa (>16 jam) tidak menghalangi lembur baru", e is None and n(E8) == 2, e)
        e, r = putuskan(h, OWNER, lid, False, "tidak ada bukti")
        check("sesi lupa ditolak: jam tetap kosong", e is None and baris(h, lid)["status"] == "Ditolak" and baris(h, lid)["jam"] is None, e or r)

    def diri_sendiri():
        set_now(h, f"{D} 18:00:00")
        e, r = lembur(h, ADMIN_A, "masuk", NEAR_A, f(ADMIN_A, E_ADMIN, D, "lin"))
        set_now(h, f"{D} 19:00:00")
        lembur(h, ADMIN_A, "pulang", NEAR_A, f(ADMIN_A, E_ADMIN, D, "lout"), "rekap kas")
        e, _ = putuskan(h, ADMIN_A, r["id"], True)
        check("ADMIN tidak bisa menyetujui lemburnya sendiri", bool(e) and "LEMBUR_DIRI_SENDIRI" in e, e)
        e, r = putuskan(h, OWNER, r["id"], True)
        check("OWNER bisa", e is None and float(r["jam"]) == 1, e or r)
        e, _ = lembur(h, S7, "masuk", NEAR_A, f(S7, E7, D, "lin"))
        check("karyawan nonaktif: ditolak", bool(e) and "LEMBUR_KARYAWAN" in e, e)
        e = h.err("select public.absen_lembur('masuk');", None, "anon")
        check("anon tidak bisa memanggil absen_lembur", bool(e) and "permission denied" in e, e)
        c = int(h.val("select count(*) from public.activity_log where row_entity='overtime_requests' or entity='overtime_requests'"))
        check("Log Aktifitas mencatat lembur & keputusannya", c >= 6, c)

    def wajib_titik():
        """Satu cabang tanpa titik tidak boleh membuka absen dari mana saja (laporan 29 Des 2026)."""
        h.sql(f"update public.branches set lat=null,lng=null where id={q(CAB_C)};"
              f"insert into public.employee_branch_assignments(employee_id,branch_id,role,effective_date) values({q(E2)},{q(CAB_C)},'SECONDARY','2026-01-01');")
        set_now(h, f"{D} 07:50:00")
        for nama, fn, u, emp, a, b in (("absen", absen, S2, E2, "in", "ABSEN"), ("lembur", lembur, S2, E2, "lin", "LEMBUR")):
            e, _ = fn(h, u, "masuk", FAR_A, f(u, emp, D, a))
            check(f"{nama}: di luar radius ditolak walau salah satu cabangnya tanpa titik", bool(e) and b + "_DI_LUAR_RADIUS" in e and "Titik lokasi Cabang Uji C belum diisi" in e, e)
            e, _ = fn(h, u, "masuk", None, f(u, emp, D, a))
            check(f"{nama}: lokasi HP kosong ditolak walau salah satu cabangnya tanpa titik", bool(e) and b + "_LOKASI_KOSONG" in e, e)
            e, _ = fn(h, S8, "masuk", FAR_A, f(S8, E8, D, a))
            check(f"{nama}: semua cabangnya tanpa titik ditolak, pesannya menyebut cabangnya", bool(e) and b + "_TITIK_KOSONG" in e and "Cabang Uji C" in e, e)
            e, _ = fn(h, S6, "masuk", NEAR_A, f(S6, E6, D, a))
            check(f"{nama}: karyawan tanpa cabang ditolak", bool(e) and b + "_TANPA_CABANG" in e, e)
        h.sql(f"update public.profiles set role='ADMIN_ONLINE' where id={q(S2)};")
        e, _ = absen(h, S2, "masuk", (LAT_B, LNG_B), f(S2, E2, D, "in"))
        check("pagar Admin Online di absen_mandiri tetap ada sesudah fungsinya diganti", bool(e) and "ADMIN_ONLINE_FUNCTION_DENIED" in e, e)
        h.sql(f"update public.profiles set role='STAFF' where id={q(S2)};")
        check("semua yang ditolak tidak meninggalkan baris absen", nrows(h, E2) == 0 and nrows(h, E6) == 0, [nrows(h, E2), nrows(h, E6)])
        e, r = absen(h, S2, "masuk", (LAT_B, LNG_B), f(S2, E2, D, "in"))
        check("absen: di dalam radius cabang bertitik diterima", e is None and r["cabang"] == "Cabang Uji B", e or r)
        set_now(h, f"{D} 17:00:00")
        e, _ = absen(h, S2, "pulang", FAR_A, f(S2, E2, D, "out"))
        check("absen pulang di luar radius ditolak", bool(e) and "ABSEN_DI_LUAR_RADIUS" in e and att(h, E2, D)["jam_pulang"] is None, e)
        e, _ = absen(h, S2, "pulang", (LAT_B, LNG_B), f(S2, E2, D, "out"))
        check("absen pulang di cabang diterima", e is None, e)
        h.sql(f"update public.branches set lat={LAT_A},lng={LNG_A} where id={q(CAB_C)};")
        e, r = absen(h, S8, "masuk", NEAR_A, f(S8, E8, D, "in"))
        check("begitu titik diisi, staf cabang itu langsung bisa absen", e is None and r["cabang"] == "Cabang Uji C", e or r)
        h.sql(f"delete from public.attendance where employee_id in ({q(E2)},{q(E8)});")  # bagian berikutnya mulai bersih

    for g in (wajib_titik, alur_utama, shift_malam, lupa_pulang, diri_sendiri):
        try: g()
        except Exception as ex: check(f"{g.__name__} berjalan tuntas", False, str(ex)[:400])


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--json", type=Path); ap.add_argument("--pg-bin", default=os.environ.get("PG_BIN", "/usr/lib/postgresql/16/bin"))
    a = ap.parse_args()
    with NativePostgres(a.pg_bin) as db:
        fixture.DisposablePostgres.bootstrap(_HoldBack(db))
        h = H(db); prep(h)
        for m in (CANDIDATE, WAJIB_TITIK): h.sql("begin;\n" + m.read_text() + "\ncommit;")
        try: run(h)
        except Exception as e: check("battery", False, str(e)[:300])
    ok = all(r["status"] == "PASS" for r in RESULTS)
    print(f"{sum(r['status'] == 'PASS' for r in RESULTS)}/{len(RESULTS)} PASS", flush=True)
    if a.json: a.json.write_text(json.dumps(dict(candidate=CANDIDATE.name, ok=ok, results=RESULTS), indent=1, default=str))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
