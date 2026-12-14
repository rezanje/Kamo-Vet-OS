#!/usr/bin/env python3
"""Paket cuti Kamo (10 Des 2026): jatah cuti tahunan proporsional, Izin → jatah/Alfa, Sakit wajib foto,
Cuti Khusus (migrasi 20261226100000_cuti_jatah_lampiran.sql).

Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL, no network.

  python3 -I scripts/test-cuti-jatah-postgres.py [--pg-bin DIR] [--json out.json]
"""
import argparse, importlib.util, json, os, sys, uuid
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

spec = importlib.util.spec_from_file_location("fixture", ROOT / "scripts/test-accurate-inventory-accounting-postgres.py")
fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
CANDIDATE = ROOT / "supabase/migrations/20261226100000_cuti_jatah_lampiran.sql"
RESULTS = []

U = lambda n: f"c7000000-0000-4000-8000-{n:012d}"
OWNER, ADMIN_A, ADMIN_B, S1, S2, S3, S4, S5, S6 = (U(i) for i in range(1, 10))
E = lambda n: f"c7eeeeee-0000-4000-8000-{n:012d}"
E_OFF, E_DOK, E_BARU, E_STAF, E_NULL, E_B, E_ADMIN = (E(i) for i in range(1, 8))
CAB_A, CAB_B = U(101), U(102)
SH_PAGI, SH_LIBUR = U(201), U(202)
HARI_INI = "2026-12-10"


def q(v): return "null" if v is None else "'" + str(v).replace("'", "''") + "'"


def check(name, ok, detail=None):
    RESULTS.append(dict(case=name, status="PASS" if ok else "FAIL", detail=detail))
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
        if source == "begin;\n" + CANDIDATE.read_text() + "\ncommit;": return ""
        if source.startswith("begin;\n-- Kategori pengeluaran rinci"): source = SEED + source
        if any(t in source for t in DATA_FIX):
            try: return self.db.sql(source)
            except RuntimeError: return ""
        return self.db.sql(source)


class H:
    def __init__(self, db): self.db = db
    def sql(self, s): return self.db.sql(s)

    def val(self, s, user=None, role="authenticated"):
        if user is None: out = self.db.sql(s)
        else:
            out = self.db.sql(f"begin;\nset local role {role};\n"
                              f"select set_config('request.jwt.claim.sub',{q(user)},true);\n"
                              f"select set_config('request.jwt.claims',{q(json.dumps(dict(sub=user, role=role)))},true);\n"
                              f"select set_config('request.jwt.claim.role',{q(role)},true);\n"
                              + s.rstrip().rstrip(";") + ";\ncommit;")
        lines = [x for x in out.splitlines() if x != ""]
        return lines[-1] if lines else ""

    def err(self, s, user=None):
        try: self.val(s, user); return None
        except RuntimeError as e: return str(e)


def arr(xs): return "array[" + ",".join(q(x) for x in xs) + "]::text[]" if xs else "'{}'::text[]"


def foto(h, user, emp, kind, upload=True):
    path = f"{emp}/{kind}-{uuid.uuid4()}.jpg"
    if upload: h.val(f"insert into storage.objects(bucket_id,name) values('cuti-lampiran',{q(path)});", user)
    return path


def ajukan(h, user, jenis, mulai, selesai=None, kategori=None, alasan=None, lampiran=(), emp=None):
    try:
        return None, h.val(f"select public.ajukan_cuti({q(jenis)},{q(mulai)}::date,{q(selesai)}::date,{q(kategori)},{q(alasan)},"
                           f"{arr(list(lampiran))},{q(emp)}::uuid);", user)
    except RuntimeError as e: return str(e), None


def putuskan(h, user, lid, setuju, catatan=None):
    try:
        return None, json.loads(h.val(f"select public.putuskan_cuti({q(lid)}::uuid,{str(setuju).lower()},{q(catatan)});", user))
    except RuntimeError as e: return str(e), None


def baris(h, lid):
    return json.loads(h.val(f"select to_jsonb(l) from public.leave_requests l where id={q(lid)}"))


def saldo(h, user, emp, tahun=2026):
    out = h.val(f"select coalesce((select to_jsonb(s) from public.saldo_cuti({tahun}) s where employee_id={q(emp)}),'null')", user)
    return json.loads(out)


def prep(h):
    users = [(OWNER, "OWNER"), (ADMIN_A, "ADMIN"), (ADMIN_B, "ADMIN")] + [(u, "STAFF") for u in (S1, S2, S3, S4, S5, S6)]
    h.sql("insert into auth.users(id,raw_user_meta_data) values " + ",".join(f"({q(u)},'{{\"full_name\":\"Uji Cuti\"}}'::jsonb)" for u, _ in users) + ";")
    h.sql("".join(f"update public.profiles set role={q(r)},is_active=true where id={q(u)};" for u, r in users))
    h.sql("delete from public.role_capabilities; insert into public.role_capabilities(role,all_branches,create_accounts) values"
          " ('OWNER',true,true),('ADMIN',false,false),('FINANCE',true,false),('STAFF',false,false),('DOCTOR',false,false);")
    h.sql(f"insert into public.branches(id,code,name,type,is_active) values ({q(CAB_A)},'CT-A','Cabang Cuti A','KLINIK',true),"
          f"({q(CAB_B)},'CT-B','Cabang Cuti B','KLINIK',true);")
    h.sql(f"insert into public.user_branches(user_id,branch_id) values ({q(ADMIN_A)},{q(CAB_A)}),({q(ADMIN_B)},{q(CAB_B)});")
    emps = [(E_OFF, S1, CAB_A, "2020-01-15", "Office"), (E_DOK, S2, CAB_A, "2025-02-10", "Dokter Hewan"),
            (E_BARU, S3, CAB_A, "2026-03-01", "Office"), (E_STAF, S4, CAB_A, "2020-01-15", "Groomer"),
            (E_NULL, S5, CAB_A, None, "Office"), (E_B, S6, CAB_B, "2020-01-15", "Office"),
            (E_ADMIN, ADMIN_A, CAB_A, "2020-01-15", "Office")]
    h.sql("insert into public.employees(id,nama,profile_id,branch_id,tgl_masuk,jabatan,status) values "
          + ",".join(f"({q(e)},'Karyawan Cuti {i}',{q(p)},{q(b)},{q(t)},{q(j)},'Aktif')" for i, (e, p, b, t, j) in enumerate(emps, 1)) + ";")
    h.sql("delete from public.employee_branch_assignments where employee_id in (" + ",".join(q(e) for e, *_ in emps) + ");"
          "insert into public.employee_branch_assignments(employee_id,branch_id,role,effective_date) values "
          + ",".join(f"({q(e)},{q(b)},'PRIMARY','2020-01-01')" for e, _, b, *_ in emps) + ";")
    h.sql(f"insert into public.work_shifts(id,nama,jam_masuk,jam_pulang,is_libur,branch_id) values"
          f" ({q(SH_PAGI)},'Pagi','08:00','17:00',false,null),({q(SH_LIBUR)},'Libur',null,null,true,null);")
    # E_DOK libur Selasa 15 Des; selebihnya masuk.
    h.sql(f"insert into public.employee_schedules(employee_id,tanggal,shift_id) values ({q(E_DOK)},'2026-12-15',{q(SH_LIBUR)}),"
          f"({q(E_DOK)},'2026-12-14',{q(SH_PAGI)}),({q(E_DOK)},'2026-12-16',{q(SH_PAGI)});")
    # Data lama sebelum fitur: cuti disetujui (2 hari) dan izin disetujui.
    h.sql(f"insert into public.leave_requests(employee_id,jenis,tanggal_mulai,tanggal_selesai,durasi,status) values"
          f" ({q(E_DOK)},'Cuti','2026-06-01','2026-06-02',2,'Disetujui'),({q(E_DOK)},'Izin','2026-07-01',null,1,'Disetujui');")
    h.sql("alter table storage.objects enable row level security; grant select, insert on storage.objects to authenticated;")


def run(h):
    h.sql("create or replace function private.cuti_hari_ini() returns date language sql stable set search_path='' "
          f"as $$ select {q(HARI_INI)}::date $$;")
    h.sql("".join(f"update public.employees set jatah_cuti_tahunan={j} where id={q(e)};"
                  for e, j in ((E_OFF, 12), (E_DOK, 15), (E_BARU, 12), (E_NULL, 12), (E_B, 12), (E_ADMIN, 12))))
    st = {}

    def bagian_rumus():
        cases = [(("2025-02-10", 12, 2026), (10, "2025-02-10")), (("2025-01-20", 12, 2026), (11, None)),
                 (("2025-12-05", 12, 2026), (0, None)), (("2020-01-15", 12, 2026), (12, None)),
                 (("2026-03-01", 12, 2026), (0, None)), (("2025-02-10", 15, 2026), (12, None)),
                 (("2025-02-10", 12, 2027), (12, None)), (("2020-01-15", 0, 2026), (0, None)), ((None, 12, 2026), (0, None))]
        for (tgl, jatah, tahun), (hak, _) in cases:
            got = h.val(f"select hak from private.cuti_hak({q(tgl)}::date,{jatah},{tahun})")
            check(f"rumus hak: masuk {tgl}, jatah {jatah}, tahun {tahun} = {hak}", got == str(hak), got)
        got = h.val("select berlaku_mulai from private.cuti_hak('2025-02-10',12,2026)")
        check("berhak mulai genap 1 tahun masa kerja", got == "2026-02-10", got)

    def bagian_akses():
        e = h.err(f"insert into public.leave_requests(employee_id,jenis,tanggal_mulai,status) values ({q(E_OFF)},'Sakit','2026-12-11','Menunggu');", S1)
        check("staf tidak bisa menulis pengajuan langsung (lewati aturan foto)", bool(e) and "permission denied" in e, e)
        lama = h.val(f"select id from public.leave_requests where employee_id={q(E_DOK)} and jenis='Izin'")
        h.err(f"update public.leave_requests set status='Ditolak' where id={q(lama)};", ADMIN_A)
        check("ADMIN tidak bisa mengubah status langsung (wajib lewat persetujuan)", baris(h, lama)["status"] == "Disetujui")
        r = json.loads(h.val(f"select to_jsonb(l) from public.leave_requests l where employee_id={q(E_DOK)} and jenis='Cuti'"))
        check("cuti lama yang sudah disetujui tetap memotong jatah (2 hari)", r["hari_jatah"] == 2 and r["hari_kerja"] == 2, r)
        check("izin lama yang sudah disetujui tidak memotong jatah dan tanpa Alfa",
              baris(h, lama)["hari_jatah"] == 0 and baris(h, lama)["tanggal_alfa"] == [], baris(h, lama))
        e, _ = ajukan(h, S1, "Lembur", "2026-12-11")
        check("jenis Lembur tidak lagi lewat cuti", bool(e) and "CUTI_JENIS" in e, e)

    def bagian_cuti():
        e, _ = ajukan(h, S4, "Cuti", "2026-12-11")
        check("tanpa jatah (bukan dokter/office): cuti ditolak, diarahkan ke Izin", bool(e) and "CUTI_TIDAK_ADA_JATAH" in e, e)
        e, _ = ajukan(h, S5, "Cuti", "2026-12-11")
        check("tanggal masuk kosong: cuti ditolak", bool(e) and "CUTI_TANGGAL_MASUK" in e, e)
        e, _ = ajukan(h, S3, "Cuti", "2026-12-21")
        check("belum genap 1 tahun: cuti ditolak", bool(e) and "CUTI_BELUM_BERHAK" in e and "01-03-2027" in e, e)
        e, lid = ajukan(h, S2, "Cuti", "2026-12-14", "2026-12-16")
        r = baris(h, lid) if lid else None
        check("dokter cuti 14-16 Des, 15 Des jadwal libur: dihitung 2 hari", e is None and r["hari_kerja"] == 2 and r["status"] == "Menunggu", e or r)
        st["dok_cuti"] = lid
        s = saldo(h, S2, E_DOK)
        check("saldo dokter (masuk Feb 2025, jatah 15): hak 12, terpakai 2 (cuti lama), menunggu 2, sisa 10",
              s and (s["hak"], s["terpakai"], s["menunggu"], s["sisa"]) == (12, 2, 2, 10), s)
        e, lid = ajukan(h, S1, "Cuti", "2026-12-01", "2026-12-05")
        check("office cuti 5 hari: diterima", e is None, e)
        st["off_cuti"] = lid
        e, _ = ajukan(h, S1, "Cuti", "2026-12-14", "2026-12-21")
        check("cuti 8 hari padahal sisa 12 − 5 menunggu: ditolak", bool(e) and "CUTI_JATAH_KURANG" in e and "7 hari" in e, e)
        e, _ = ajukan(h, S1, "Izin", "2026-12-03")
        check("tanggal bentrok dengan pengajuan lain: ditolak", bool(e) and "CUTI_BENTROK" in e, e)
        e, _ = ajukan(h, S1, "Izin", "2026-12-30", "2027-01-02")
        check("melewati pergantian tahun: ditolak", bool(e) and "CUTI_TANGGAL" in e, e)
        e, _ = ajukan(h, S1, "Izin", "2026-10-01")
        check("tanggal lebih dari 31 hari ke belakang: ditolak", bool(e) and "CUTI_TANGGAL" in e, e)

    def bagian_foto():
        e, _ = ajukan(h, S4, "Sakit", "2026-12-08")
        check("sakit tanpa foto: ditolak", bool(e) and "CUTI_FOTO_SAKIT" in e, e)
        surat = foto(h, S4, E_STAF, "surat")
        e, _ = ajukan(h, S4, "Sakit", "2026-12-08", lampiran=[surat])
        check("sakit hanya foto surat (tanpa foto obat): ditolak", bool(e) and "CUTI_FOTO_SAKIT" in e, e)
        e, _ = ajukan(h, S4, "Sakit", "2026-12-08", lampiran=[surat, f"{E_STAF}/obat-{uuid.uuid4()}.jpg"])
        check("foto obat belum terunggah: ditolak", bool(e) and "CUTI_FOTO" in e, e)
        lain = foto(h, S1, E_OFF, "obat")
        e, _ = ajukan(h, S4, "Sakit", "2026-12-08", lampiran=[surat, lain])
        check("foto milik karyawan lain: ditolak", bool(e) and "CUTI_FOTO" in e, e)
        e = h.err(f"insert into storage.objects(bucket_id,name) values('cuti-lampiran',{q(f'{E_OFF}/obat-{uuid.uuid4()}.jpg')});", S4)
        check("staf tidak bisa mengunggah ke folder karyawan lain", bool(e), e)
        obat = foto(h, S4, E_STAF, "obat")
        e, lid = ajukan(h, S4, "Sakit", "2026-12-08", "2026-12-09", alasan="demam", lampiran=[surat, obat])
        check("sakit dengan foto surat + obat: diterima", e is None and baris(h, lid)["lampiran"] == [surat, obat], e)
        st["staf_sakit"] = lid
        e, _ = ajukan(h, S4, "Izin", "2026-12-11", lampiran=[surat])
        check("foto yang sudah dipakai pengajuan lain: ditolak", bool(e) and "CUTI_FOTO" in e, e)
        n = h.val(f"select count(*) from storage.objects where bucket_id='cuti-lampiran' and name={q(surat)}", S1)
        check("karyawan lain tidak bisa melihat foto surat sakit", n == "0", n)
        n = h.val(f"select count(*) from storage.objects where bucket_id='cuti-lampiran' and name={q(surat)}", ADMIN_A)
        check("ADMIN pengelola cabang bisa melihat foto surat sakit", n == "1", n)
        n = h.val(f"select count(*) from storage.objects where bucket_id='cuti-lampiran' and name={q(surat)}", ADMIN_B)
        check("ADMIN cabang lain tidak bisa melihat foto surat sakit", n == "0", n)
        e, _ = ajukan(h, S4, "Cuti Khusus", "2026-12-21")
        check("cuti khusus tanpa keperluan: ditolak", bool(e) and "CUTI_KATEGORI" in e, e)
        e, lid = ajukan(h, S4, "Cuti Khusus", "2026-12-21", "2026-12-23", kategori="Menikah")
        check("cuti khusus menikah: diterima tanpa jatah", e is None and baris(h, lid)["kategori"] == "Menikah", e)
        st["staf_khusus"] = lid
        e, lid = ajukan(h, S4, "Izin", "2026-12-28", "2026-12-29", alasan="urusan keluarga")
        check("izin tanpa foto: diterima", e is None, e)
        st["staf_izin"] = lid

    def bagian_putuskan():
        e, _ = putuskan(h, ADMIN_B, st["off_cuti"], True)
        check("ADMIN cabang lain tidak bisa memutuskan", bool(e) and "CUTI_AKSES" in e, e)
        e, _ = putuskan(h, S4, st["off_cuti"], True)
        check("staf tidak bisa memutuskan", bool(e) and "CUTI_AKSES" in e, e)
        e, r = putuskan(h, ADMIN_A, st["off_cuti"], True, "selamat liburan")
        row = baris(h, st["off_cuti"])
        check("cuti office 5 hari disetujui: memotong jatah 5, tanpa Alfa",
              e is None and row["hari_jatah"] == 5 and row["tanggal_alfa"] == [] and row["approved_by"] == ADMIN_A
              and row["catatan_penyetuju"] == "selamat liburan", e or row)
        e, _ = putuskan(h, ADMIN_A, st["off_cuti"], False)
        check("memutuskan ulang: ditolak", bool(e) and "CUTI_SUDAH_DIPUTUSKAN" in e, e)
        s = saldo(h, S1, E_OFF)
        check("saldo office: hak 12, terpakai 5, sisa 7", s and (s["hak"], s["terpakai"], s["sisa"]) == (12, 5, 7), s)
        e, lid = ajukan(h, S1, "Izin", "2026-12-14", "2026-12-23", alasan="pulang kampung")
        e2, r = putuskan(h, ADMIN_A, lid, True)
        row = baris(h, lid) if lid else {}
        check("izin 10 hari, sisa jatah 7: 7 hari potong jatah, 3 hari terakhir Alfa",
              e is None and e2 is None and row["hari_jatah"] == 7 and row["tanggal_alfa"] == ["2026-12-21", "2026-12-22", "2026-12-23"]
              and r["hari_alfa"] == 3, e or e2 or row)
        s = saldo(h, S1, E_OFF)
        check("saldo office habis setelah izin", s and s["sisa"] == 0, s)
        e, r = putuskan(h, ADMIN_A, st["staf_izin"], True)
        row = baris(h, st["staf_izin"])
        check("izin karyawan tanpa jatah: semua hari Alfa (potong gaji)",
              e is None and row["hari_jatah"] == 0 and row["tanggal_alfa"] == ["2026-12-28", "2026-12-29"], e or row)
        e, _ = putuskan(h, ADMIN_A, st["staf_sakit"], True)
        row = baris(h, st["staf_sakit"])
        check("sakit disetujui: tidak potong jatah, tanpa Alfa", e is None and row["hari_jatah"] == 0 and row["tanggal_alfa"] == [], e or row)
        e, _ = putuskan(h, ADMIN_A, st["staf_khusus"], True)
        row = baris(h, st["staf_khusus"])
        check("cuti khusus disetujui: tidak potong jatah, tanpa Alfa", e is None and row["hari_jatah"] == 0 and row["tanggal_alfa"] == [], e or row)
        # Jatah diturunkan setelah pengajuan: persetujuan cuti memeriksa ulang.
        h.val(f"select public.atur_jatah_cuti({q(E_DOK)},1);", ADMIN_A)
        e, _ = putuskan(h, ADMIN_A, st["dok_cuti"], True)
        check("jatah tidak cukup saat disetujui: cuti ditolak sistem", bool(e) and "CUTI_JATAH_KURANG" in e, e)
        h.val(f"select public.atur_jatah_cuti({q(E_DOK)},15);", ADMIN_A)
        e, _ = putuskan(h, ADMIN_A, st["dok_cuti"], True)
        check("jatah dipulihkan: cuti dokter disetujui 2 hari", e is None and baris(h, st["dok_cuti"])["hari_jatah"] == 2, e)
        e, lid = ajukan(h, ADMIN_A, "Izin", "2026-12-11")
        e2, _ = putuskan(h, ADMIN_A, lid, True)
        check("ADMIN tidak bisa menyetujui pengajuan miliknya sendiri", e is None and bool(e2) and "CUTI_DIRI_SENDIRI" in e2, e or e2)
        e2, r = putuskan(h, OWNER, lid, True)
        check("OWNER bisa menyetujui pengajuan ADMIN", e2 is None and r["status"] == "Disetujui", e2 or r)
        e, lid = ajukan(h, S3, "Izin", "2026-12-11")
        e2, r = putuskan(h, ADMIN_A, lid, False, "tidak ada pengganti")
        check("ditolak: tidak potong jatah, tanpa Alfa, catatan tersimpan",
              e is None and e2 is None and baris(h, lid)["status"] == "Ditolak" and baris(h, lid)["catatan_penyetuju"] == "tidak ada pengganti", e or e2)

    def bagian_hr():
        e, _ = ajukan(h, ADMIN_A, "Izin", "2026-12-11", emp=E_B)
        check("ADMIN tidak bisa mengajukan atas nama karyawan cabang lain", bool(e) and "CUTI_AKSES" in e, e)
        e, _ = ajukan(h, ADMIN_A, "Sakit", "2026-12-11", emp=E_NULL)
        check("HR mengajukan sakit atas nama karyawan: tetap wajib foto", bool(e) and "CUTI_FOTO_SAKIT" in e, e)
        surat, obat = foto(h, ADMIN_A, E_NULL, "surat"), foto(h, ADMIN_A, E_NULL, "obat")
        e, lid = ajukan(h, ADMIN_A, "Sakit", "2026-12-11", lampiran=[surat, obat], emp=E_NULL)
        row = baris(h, lid) if lid else {}
        check("HR mengajukan sakit atas nama karyawan dengan foto: tercatat dengan pembuatnya",
              e is None and row["employee_id"] == E_NULL and row["created_by"] == ADMIN_A, e or row)
        e = h.err(f"select public.atur_jatah_cuti({q(E_OFF)},12);", S1)
        check("staf tidak bisa mengatur jatah", bool(e) and "CUTI_AKSES" in e, e)
        e = h.err(f"select public.atur_jatah_cuti({q(E_B)},12);", ADMIN_A)
        check("ADMIN tidak bisa mengatur jatah karyawan cabang lain", bool(e) and "CUTI_AKSES" in e, e)
        e = h.err(f"select public.atur_jatah_cuti({q(E_OFF)},31);", ADMIN_A)
        check("jatah lebih dari 30 hari: ditolak", bool(e) and "CUTI_JATAH" in e, e)
        n = h.val("select count(*) from public.saldo_cuti(2026)", S1)
        check("staf hanya melihat saldo dirinya sendiri", n == "1", n)
        check("ADMIN cabang lain tidak melihat saldo karyawan cabang A", saldo(h, ADMIN_B, E_OFF) is None)
        check("ADMIN pengelola melihat saldo karyawannya", saldo(h, ADMIN_A, E_OFF) is not None)
        n = int(h.val("select count(*) from public.activity_log where entity='leave_requests' or row_entity='leave_requests'"))
        check("Log Aktifitas mencatat pengajuan & keputusan cuti", n >= 10, n)

    for f in (bagian_rumus, bagian_akses, bagian_cuti, bagian_foto, bagian_putuskan, bagian_hr):
        try: f()
        except Exception as ex: check(f"{f.__name__} berjalan tuntas", False, str(ex)[:400])


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--json", type=Path); ap.add_argument("--pg-bin", default=os.environ.get("PG_BIN", "/usr/lib/postgresql/16/bin"))
    a = ap.parse_args()
    with NativePostgres(a.pg_bin) as db:
        fixture.DisposablePostgres.bootstrap(_HoldBack(db))
        h = H(db); prep(h)
        h.sql("begin;\n" + CANDIDATE.read_text() + "\ncommit;")
        try: run(h)
        except Exception as e: check("battery", False, str(e)[:300])
    ok = all(r["status"] == "PASS" for r in RESULTS)
    print(f"{sum(r['status'] == 'PASS' for r in RESULTS)}/{len(RESULTS)} PASS", flush=True)
    if a.json: a.json.write_text(json.dumps(dict(candidate=CANDIDATE.name, ok=ok, results=RESULTS), indent=1, default=str))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
