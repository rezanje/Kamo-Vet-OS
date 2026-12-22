#!/usr/bin/env python3
"""Koreksi harga faktur ditolak bila barang sudah dikirim lewat Permintaan: bukti native PG (tanpa Docker, tanpa URL DB).

Rantai migrasi dibangun SEKALI TANPA kandidat (20261226900000_koreksi_faktur_tolak_kirim_permintaan.sql) lalu dijadikan template.
  --baseline   RED: suite dijalankan tanpa kandidat (harus ada FAIL).
  (default)    GREEN: kandidat dipasang di klon, suite harus 0 FAIL; kandidat dipasang dua kali (idempoten) dan
               drift definisi (md5 beda) ditolak.
  --mutants    mutan in-place pada definisi fungsi hasil kandidat; tiap mutan harus >=1 FAIL.
Pakai: flock /opt/data/kamo-heavy-test.lock python3 -I scripts/test-...py --pg-bin /opt/data/kamo-pg-harness/bin --json out.json
"""
from pathlib import Path
import argparse, importlib.util, json, os, subprocess, sys, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
spec = importlib.util.spec_from_file_location('fixture', ROOT / 'scripts/test-accurate-inventory-accounting-postgres.py')
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)
from native_postgres import NativePostgres  # noqa: E402

CAND = '20261226900000_koreksi_faktur_tolak_kirim_permintaan.sql'
SUITE = ROOT / 'supabase/tests/purchase_invoice_correction_kirim_permintaan.sql'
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
        return [p for p in real_glob(self, pattern) if p.name != CAND]
    Path.glob = glob
    try:
        shim(Proxy())
    finally:
        Path.glob = real_glob


def parse(out):
    res = []
    for line in out.splitlines():
        if line.startswith('P3|'):
            p = line.split('|', 3)
            res.append({'status': p[1], 'name': p[2], 'detail': p[3] if len(p) > 3 else ''})
    return res


def run_suite(db, dbname):
    rc, out, err = psql(db, SUITE.read_text(), dbname)
    return rc, parse(out), (err or '')[-600:]


def clone(db, name):
    rc, _, err = psql(db, f'create database {name} template tpl_base;')
    assert rc == 0, err


def apply_cand(db, dbname, text=None):
    return psql(db, 'begin;\n' + (text if text is not None else (ROOT / 'supabase/migrations' / CAND).read_text()) + '\ncommit;', dbname)


MUTANTS = [
    ('M1 kirim-permintaan dihapus dari daftar', "'kirim-permintaan','retur-permintaan'", "'kirim-permintaanX','retur-permintaan'"),
    ('M2 retur-permintaan dihapus dari daftar', "'retur-permintaan','terima-permintaan'", "'retur-permintaanX','terima-permintaan'"),
    ('M3 jendela waktu tidak pernah cocok', 'and m.created_at>=inv.created_at', 'and false'),
    ('M4 jendela waktu > bukan >=', 'and m.created_at>=inv.created_at', 'and m.created_at>inv.created_at'),
    ('M5 arah mutasi dibalik (qty>0)', 'm.item_id=li.item_id and m.qty<0', 'm.item_id=li.item_id and m.qty>0'),
    ('M6 gudang faktur tidak dibatasi', 'm.warehouse_id=proof.warehouse_id and m.item_id=li.item_id and m.qty<0', 'm.item_id=li.item_id and m.qty<0'),
    ('M7 barang tidak dibatasi', 'm.warehouse_id=proof.warehouse_id and m.item_id=li.item_id and m.qty<0', 'm.warehouse_id=proof.warehouse_id and m.qty<0'),
    ('M8 penjaga hanya bila terjual > 0 dibuang (guard mati)', 'if v_sold>0 and exists(select 1 from public.stock_moves m', 'if false and exists(select 1 from public.stock_moves m'),
    ('M9 pesan penolakan generik', 'Sebagian barang ini sudah dikirim atau dipindah gudang (permintaan/transfer)', 'Koreksi ditolak (permintaan/transfer)'),
]


def mutate(db, i, title, a, b):
    name = f'mut{i}'
    clone(db, name)
    rc, _, err = apply_cand(db, name)
    assert rc == 0, 'kandidat gagal di klon: ' + err
    rc, _, err = psql(db, f"""do $m$declare d text:=pg_get_functiondef('{FN}'::regprocedure);a text:=$a${a}$a$;b text:=$b${b}$b$;n int;begin
 n:=(length(d)-length(replace(d,a,'')))/length(a);if n<>1 then raise exception 'ANCHOR % kali',n;end if;
 execute replace(d,a,b);end$m$;""", name)
    if rc:
        return {'mutant': title, 'killed': None, 'crash': err[-300:]}
    rc, res, err = run_suite(db, name)
    fails = [r['name'] for r in res if r['status'] == 'FAIL']
    if rc != 0 and not fails:  # galat harness saja bukan bukti mutan mati
        return {'mutant': title, 'killed': None, 'crash': err[-300:]}
    return {'mutant': title, 'killed': bool(fails), 'fails': fails, 'rc': rc}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True)
    ap.add_argument('--baseline', action='store_true')
    ap.add_argument('--mutants', action='store_true')
    ap.add_argument('--neighbour', action='store_true', help='suite lama purchase_invoice_line_correction.sql (fifo+average) pada klon dengan dan tanpa kandidat')
    ap.add_argument('--json')
    args = ap.parse_args()
    report = {'started': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}
    with NativePostgres(args.pg_bin) as db:
        t0 = time.time()
        build_chain(db)
        rc, out, err = psql(db, "select version(); select md5(pg_get_functiondef('%s'::regprocedure)), proacl::text from pg_proc where oid='%s'::regprocedure;" % (FN, FN))
        report['chain'] = out.strip().splitlines()
        report['chain_seconds'] = round(time.time() - t0)
        rc, _, err = psql(db, 'create database tpl_base template postgres;')
        assert rc == 0, err
        if args.baseline:
            clone(db, 'red')
            rc, res, err = run_suite(db, 'red')
            report['mode'] = 'baseline'
            report['rc'] = rc
            report['results'] = res
            report['stderr'] = err
        elif args.neighbour:
            import re
            old = (ROOT / 'supabase/tests/purchase_invoice_line_correction.sql').read_text()
            old = re.sub(r"(?m)^update profiles (.*);$", r"alter table profiles disable trigger guard_profile_privileges;\nupdate profiles \1;\nalter table profiles enable trigger guard_profile_privileges;", old)
            report['mode'] = 'neighbour'
            report['runs'] = []
            for label, with_cand in (('tanpa-kandidat', False), ('dengan-kandidat', True)):
                for mode in ('fifo', 'average'):
                    nm = f"nb_{label.replace('-', '_')}_{mode}"
                    clone(db, nm)
                    if with_cand:
                        rc, _, err = apply_cand(db, nm)
                        assert rc == 0, err
                    rc, out, err = psql(db, old.replace('__MODE__', mode), nm)
                    report['runs'].append({'label': label, 'mode': mode, 'rc': rc, 'err': err[-400:]})
        elif args.mutants:
            clone(db, 'ctl')
            apply_cand(db, 'ctl')
            rc, res, err = run_suite(db, 'ctl')
            report['control'] = {'rc': rc, 'fail': [r['name'] for r in res if r['status'] == 'FAIL'], 'n': len(res)}
            report['mutants'] = [mutate(db, i + 1, *m) for i, m in enumerate(MUTANTS)]
            report['mode'] = 'mutants'
        else:
            clone(db, 'green')
            rc, out, err = apply_cand(db, 'green')
            report['apply_rc'] = rc
            report['apply_err'] = err[-400:]
            rc, res, err = run_suite(db, 'green')
            report.update(mode='green', rc=rc, results=res, stderr=err)
            # idempoten
            rc2, out2, err2 = apply_cand(db, 'green')
            report['reapply_rc'] = rc2
            report['reapply_notice'] = 'sudah terpasang' in err2
            # drift ditolak: ubah definisi lalu pasang kandidat pada klon tanpa penjaga
            clone(db, 'drift')
            psql(db, f"""do $m$declare d text:=pg_get_functiondef('{FN}'::regprocedure);begin execute replace(d,'Koreksi harga faktur hanya oleh OWNER','Koreksi harga faktur hanya oleh OWNER!');end$m$;""", 'drift')
            rc3, _, err3 = apply_cand(db, 'drift')
            report['drift_rejected'] = rc3 != 0 and 'berubah dari yang diperiksa' in err3
            # migrasi tidak mengubah data: bandingkan sidik jari tabel uang/stok sebelum-sesudah pada klon
            clone(db, 'nodata')
            q = "select md5(coalesce((select string_agg(x::text,',' order by x::text) from stock_layers x),'')||coalesce((select string_agg(x::text,',' order by x::text) from stock_moves x),'')||coalesce((select string_agg(x::text,',' order by x::text) from journal_entries x),'')||coalesce((select string_agg(x::text,',' order by x::text) from journal_lines x),'')||coalesce((select string_agg(x::text,',' order by x::text) from purchase_invoice_corrections x),''))"
            _, before, _ = psql(db, q, 'nodata')
            apply_cand(db, 'nodata')
            _, after, _ = psql(db, q, 'nodata')
            report['no_data_change'] = before == after
    fails = [r for r in report.get('results', []) if r['status'] == 'FAIL']
    report['n_pass'] = sum(1 for r in report.get('results', []) if r['status'] == 'PASS')
    report['n_fail'] = len(fails)
    if args.json:
        Path(args.json).write_text(json.dumps(report, indent=1, ensure_ascii=False))
    print(json.dumps({k: v for k, v in report.items() if k not in ('results',)}, indent=1, ensure_ascii=False)[:6000])
    for r in report.get('results', []):
        print(r['status'], r['name'], r['detail'][:160])
    if args.baseline:
        sys.exit(0)
    if args.neighbour:
        sys.exit(0 if all(r['rc'] == 0 for r in report['runs'] if r['label'] == 'dengan-kandidat') else 1)
    if args.mutants:
        bad = [m for m in report['mutants'] if not m.get('killed')]
        sys.exit(1 if bad or report['control']['fail'] else 0)
    ok = (report['n_fail'] == 0 and report['rc'] == 0 and report['n_pass'] > 0 and report['apply_rc'] == 0 and report['reapply_rc'] == 0
          and report['drift_rejected'] and report['no_data_change'])
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
