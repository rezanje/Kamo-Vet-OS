#!/usr/bin/env python3
"""Pengumuman fitur baru: siapa melihat, siapa mengatur, tandai paham
(migrasi 20261231200000_pengumuman_fitur.sql).

Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL, no network.

  python3 -I scripts/test-pengumuman-fitur-postgres.py [--pg-bin DIR] [--json out.json]
"""
import argparse, importlib.util, json, os, sys, uuid
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

spec = importlib.util.spec_from_file_location("fixture", ROOT / "scripts/test-accurate-inventory-accounting-postgres.py")
fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
CANDIDATE = ROOT / "supabase/migrations/20261231200000_pengumuman_fitur.sql"
RESULTS = []

U = lambda n: f"c9000000-0000-4000-8000-{n:012d}"
OWNER, ADMIN, ADMIN_UMUM, STAFF, FINANCE, NONAKTIF = (U(i) for i in range(1, 7))
PERTAMA = "5f0b6f0e-1226-4a00-8000-000000000001"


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


def prep(h):
    users = [(OWNER, "OWNER"), (ADMIN, "ADMIN"), (ADMIN_UMUM, "ADMIN_UMUM"), (STAFF, "STAFF"), (FINANCE, "FINANCE"), (NONAKTIF, "ADMIN")]
    h.sql("insert into auth.users(id,raw_user_meta_data) values " + ",".join(f"({q(u)},'{{\"full_name\":\"Uji Pengumuman\"}}'::jsonb)" for u, _ in users) + ";")
    h.sql("".join(f"update public.profiles set role={q(r)},is_active=true where id={q(u)};" for u, r in users))
    h.sql(f"update public.profiles set is_active=false where id={q(NONAKTIF)};")


def saya(h, user):
    """Judul yang tampil untuk akun ini, diapit [] karena val() membuang baris kosong."""
    return h.val("select '['||coalesce(string_agg(judul,'|' order by judul),'')||']' from public.pengumuman_fitur_saya()", user)[1:-1]


def simpan(h, user, judul="Uji", peran="array['STAFF']", langkah='[{"halaman":"/me","sasaran":"Absen","keterangan":"Tekan"}]', aktif="true", pid=None):
    return f"select public.simpan_pengumuman_fitur({q(pid)}::uuid,{q(judul)},'',{peran},{q(langkah)}::jsonb,{aktif});"


def run(h):
    for user, nama in ((OWNER, "Super Admin"), (ADMIN, "Admin"), (ADMIN_UMUM, "Admin Umum")):
        check(f"{nama} melihat pengumuman titik lokasi", "Titik lokasi" in saya(h, user))
    for user, nama in ((STAFF, "staf"), (FINANCE, "finance"), (NONAKTIF, "akun nonaktif")):
        check(f"{nama} tidak melihatnya", saya(h, user) == "", saya(h, user))
    check("3 langkah pada pengumuman pertama", h.val(f"select jsonb_array_length(langkah) from public.pengumuman_fitur where id={q(PERTAMA)}") == "3")

    e = h.err(f"select public.pahami_pengumuman_fitur({q(PERTAMA)});", ADMIN) or h.err(f"select public.pahami_pengumuman_fitur({q(PERTAMA)});", ADMIN)
    check("paham dicatat, aman ditekan dua kali", e is None and saya(h, ADMIN) == "", e)
    check("paham satu akun tidak menghilangkan banner akun lain", "Titik lokasi" in saya(h, OWNER))
    e = h.err(f"select public.pahami_pengumuman_fitur({q(PERTAMA)});", STAFF)
    check("staf tidak bisa menandai pengumuman bukan untuknya", bool(e) and "PENGUMUMAN_AKSES" in e, e)
    d = h.val(f"select jumlah_paham||'/'||jumlah_sasaran from public.pengumuman_fitur_daftar() where id={q(PERTAMA)}", OWNER)
    aktif = h.val("select count(*) from public.profiles where is_active and role in ('OWNER','ADMIN','ADMIN_UMUM')")
    check("hitungan paham hanya akun aktif berperan sesuai", d == f"1/{aktif}", d)

    for user, nama in ((STAFF, "staf"), (FINANCE, "finance"), (NONAKTIF, "akun nonaktif")):
        e = h.err(simpan(h, user), user); e2 = h.err("select * from public.pengumuman_fitur_daftar();", user)
        check(f"{nama} tidak bisa mengatur pengumuman", all(x and "PENGUMUMAN_AKSES" in x for x in (e, e2)), e)
    for tabel in ("pengumuman_fitur", "pengumuman_fitur_paham"):
        e = h.err(f"select * from public.{tabel};", OWNER)
        check(f"{tabel} tertutup dari jalur langsung", bool(e) and "permission denied" in e, e)

    pid = h.val(simpan(h, ADMIN_UMUM), ADMIN_UMUM)
    check("admin membuat pengumuman baru untuk staf", saya(h, STAFF) == "Uji" and "Uji" not in saya(h, FINANCE), pid)
    h.val(simpan(h, ADMIN, aktif="false", pid=pid), ADMIN)
    check("dimatikan = hilang dari staf", saya(h, STAFF) == "")
    e = h.err(simpan(h, ADMIN, pid=U(999)), ADMIN)
    check("mengubah id tak dikenal ditolak", bool(e) and "PENGUMUMAN_TIDAK_ADA" in e, e)
    buruk = {"judul kosong": dict(judul=" "), "peran kosong": dict(peran="array[]::text[]"), "peran tak dikenal": dict(peran="array['RAJA']"),
             "peran null": dict(peran="null"), "langkah bukan larik": dict(langkah="{}"), "langkah tanpa keterangan": dict(langkah='[{"halaman":"/me","sasaran":""}]'),
             "langkah bukan objek": dict(langkah="[1]"), "alamat luar": dict(langkah='[{"halaman":"//jahat.test","sasaran":"","keterangan":"x"}]'),
             "langkah pertama tanpa halaman": dict(langkah='[{"halaman":"","sasaran":"","keterangan":"x"}]')}
    for nama, x in buruk.items():
        e = h.err(simpan(h, ADMIN, **x), ADMIN)
        check(f"ditolak: {nama}", bool(e) and "constraint" in e, e)
    check("sub-menu terdaftar di katalog", h.val("select count(*) from role_settings_private.submenu_catalog where id='pengaturan.pengumuman'") == "1")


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
