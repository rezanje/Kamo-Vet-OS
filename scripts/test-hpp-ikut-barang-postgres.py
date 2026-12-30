#!/usr/bin/env python3
"""HPP koreksi faktur ikut barang ke semua gudang: bukti native PG17."""
from pathlib import Path
import argparse, importlib.util, json, os, subprocess, sys, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
spec = importlib.util.spec_from_file_location('fixture', ROOT / 'scripts/test-accurate-inventory-accounting-postgres.py')
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)
from native_postgres import NativePostgres  # noqa: E402

CAND = '20261231910000_hpp_koreksi_ikut_barang.sql'
A = ROOT / 'supabase/tests/hpp_ikut_barang_a.sql'
B = ROOT / 'supabase/tests/hpp_ikut_barang_b.sql'
FN = "public.purchase_invoice_line_correction_run(uuid,numeric,numeric,date,text,text,jsonb,boolean,boolean)"


SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
        "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")



DATA_FIX_MARK = ('Diharapkan 13 pengeluaran disambungkan', 'koreksi_saldo_awal_fb', 'ralat_saldo_awal', 'saldo_awal_kas_toko_ke_cabang')


def psql(db, source, dbname='postgres'):
    r = subprocess.run(db.as_user + [db.psql, '-X', '-qAt', '-h', str(db.root), '-U', 'postgres', '-d', dbname, '-v', 'ON_ERROR_STOP=1'],
                       input=source, text=True, capture_output=True, env={**os.environ, 'PSQLRC': '/dev/null'})
    return r.returncode, r.stdout, r.stderr


def build_chain(db):
    # Sama dengan DisposablePostgres.bootstrap, tetapi tanpa migrasi kandidat.
    shim = fixture.DisposablePostgres.bootstrap
    # Jalankan bootstrap asli pada objek tiruan yang hanya menyaring daftar migrasi.
    class Proxy:
        def sql(self, s):
            if 'Akun beban untuk kategori pengeluaran belum ada/aktif' in s:  # migrasi 20261123084004 butuh akun beban fiktif
                db.sql(SEED)
            try:
                return db.sql(s)
            except RuntimeError:
                if any(k in s for k in DATA_FIX_MARK):  # migrasi koreksi data khusus produksi: tidak berlaku di rantai kosong
                    return ''
                raise
    real_glob = Path.glob
    def glob(self, pattern):
        return [p for p in real_glob(self, pattern) if p.name < CAND]
    Path.glob = glob
    try:
        shim(Proxy())
    finally:
        Path.glob = real_glob


def parse(out):
    res = []
    for line in out.splitlines():
        if line.startswith('IK|'):
            p = line.split('|', 3)
            res.append({'status': p[1], 'name': p[2], 'detail': p[3] if len(p) > 3 else ''})
    return res
