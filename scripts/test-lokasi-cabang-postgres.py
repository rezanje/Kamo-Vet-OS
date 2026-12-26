#!/usr/bin/env python3
"""Titik lokasi absen cabang hanya diubah Super Admin/Admin (aturan 16 Des 2026)
(migrasi 20261226300000_lokasi_cabang_terkunci.sql).

Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL, no network.

  python3 -I scripts/test-lokasi-cabang-postgres.py [--pg-bin DIR] [--json out.json]
"""
import argparse, importlib.util, json, os, sys, uuid
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

spec = importlib.util.spec_from_file_location("fixture", ROOT / "scripts/test-accurate-inventory-accounting-postgres.py")
fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
CANDIDATE = ROOT / "supabase/migrations/20261226300000_lokasi_cabang_terkunci.sql"
RESULTS = []

U = lambda n: f"c8000000-0000-4000-8000-{n:012d}"
OWNER, ADMIN, ADMIN_UMUM, STAFF, FINANCE = (U(i) for i in range(1, 6))
CAB = U(101)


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


def lokasi(h): return h.val(f"select lat||','||lng||','||radius_m from public.branches where id={q(CAB)}")


def prep(h):
    users = [(OWNER, "OWNER"), (ADMIN, "ADMIN"), (ADMIN_UMUM, "ADMIN_UMUM"), (STAFF, "STAFF"), (FINANCE, "FINANCE")]
    h.sql("insert into auth.users(id,raw_user_meta_data) values " + ",".join(f"({q(u)},'{{\"full_name\":\"Uji Lokasi\"}}'::jsonb)" for u, _ in users) + ";")
    h.sql("".join(f"update public.profiles set role={q(r)},is_active=true where id={q(u)};" for u, r in users))
    h.sql(f"insert into public.branches(id,code,name,type,is_active) values ({q(CAB)},'LK-A','Cabang Lokasi','KLINIK',true);"
          f"update public.branches set lat=-6.2,lng=106.8,radius_m=200 where id={q(CAB)};")


def run(h):
    awal = lokasi(h)
    e = h.err(f"update public.branches set lat=-6.9,lng=107.6 where id={q(CAB)};", STAFF)
    check("staf tidak bisa memindahkan titik lokasi lewat jalur langsung", bool(e) and "LOKASI_CABANG_AKSES" in e and lokasi(h) == awal, e)
    e = h.err(f"update public.branches set radius_m=99999 where id={q(CAB)};", STAFF)
    check("staf tidak bisa memperbesar radius lewat jalur langsung", bool(e) and lokasi(h) == awal, e)
    e = h.err(f"update public.branches set lat=-6.9 where id={q(CAB)};", OWNER)
    check("jalur langsung ditutup juga untuk Super Admin (wajib lewat layar)", bool(e) and lokasi(h) == awal, e)
    for user, nama in ((STAFF, "staf"), (FINANCE, "finance")):
        e = h.err(f"select public.atur_lokasi_cabang({q(CAB)},-6.9,107.6,300);", user)
        check(f"{nama} ditolak fungsi atur lokasi", bool(e) and "LOKASI_CABANG_AKSES" in e and lokasi(h) == awal, e)
    for user, nama, lat in ((OWNER, "Super Admin", "-6.3"), (ADMIN, "Admin", "-6.4"), (ADMIN_UMUM, "Admin Umum", "-6.5")):
        e = h.err(f"select public.atur_lokasi_cabang({q(CAB)},{lat},106.8,250);", user)
        check(f"{nama} bisa mengubah titik lokasi", e is None and lokasi(h).startswith(lat), e or lokasi(h))
    e = h.err(f"select public.atur_lokasi_cabang({q(CAB)},null,null,200);", ADMIN)
    check("Admin bisa mengosongkan titik (cek lokasi mati)", e is None and lokasi(h) == "", e or lokasi(h))
    e = h.err(f"select public.atur_lokasi_cabang({q(CAB)},-6.2,null,200);", ADMIN)
    check("lintang tanpa bujur ditolak", bool(e) and "LOKASI_CABANG_TITIK" in e, e)
    e = h.err(f"select public.atur_lokasi_cabang({q(CAB)},-6.2,106.8,0);", ADMIN)
    check("radius 0 ditolak", bool(e) and "LOKASI_CABANG_RADIUS" in e, e)
    e = h.err(f"select public.atur_lokasi_cabang({q(CAB)},120,106.8,200);", ADMIN)
    check("titik di luar jangkauan ditolak", bool(e) and "LOKASI_CABANG_TITIK" in e, e)
    e = h.err(f"update public.branches set name='Cabang Lokasi Baru' where id={q(CAB)};", ADMIN)
    n = h.val(f"select name from public.branches where id={q(CAB)}")
    check("ubahan kolom lain cabang tidak ikut terkunci pemicu lokasi", e is None or "LOKASI_CABANG" not in e, e or n)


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
