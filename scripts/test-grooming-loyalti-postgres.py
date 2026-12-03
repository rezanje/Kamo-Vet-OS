#!/usr/bin/env python3
"""Grooming Loyalti (migrasi *_grooming_loyalti.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-grooming-loyalti-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations [--only M01,M02] | --digest] [--attach]
  (default)   rantai (semua migrasi KECUALI kandidat) + kandidat: suite supabase/tests/grooming_loyalti.sql (>= 120 asersi) harus 0 gagal; pemasangan kedua gagal tertutup.
  --baseline  rantai TANPA kandidat: suite harus GAGAL tanpa satu pun asersi lulus (RED) dan tidak ada objek okr_*.
  --digest    'nothing else changed': md5 fungsi (+ACL), trigger, kolom, constraint, policy, index di luar objek baru identik sebelum/sesudah kandidat;
              baris data lama tidak berubah selain 2 baris katalog aksi Akses Grup.
  --mutations tiap mutan teks migrasi pada klon harus dibunuh oleh suite (atau gagal terpasang karena pemeriksaan pemasangan).
  --attach    pakai klaster dev yang sudah berjalan (scratch/lg_root.txt, database 'postgres' = rantai tanpa kandidat) alih-alih membangun rantai baru.
Heavy: bungkus dengan `flock /opt/data/kamo-heavy-test.lock` (kecuali --attach).
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = sorted(p.name for p in MIGRATIONS.glob('*_grooming_loyalti.sql'))[0]
SUITE = ROOT / 'supabase/tests/grooming_loyalti.sql'
E2E = ROOT / 'supabase/tests/grooming_loyalti_e2e.sql'
RESULTS = []
SCRATCH = Path('/opt/data/cache/scratch')

SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008','740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;\n")
DATA_FIX_KEYS = ('koreksi_saldo_awal_fb', 'ralat_saldo_awal', 'sambung_jurnal_pengeluaran', 'saldo_awal_kas_toko_ke_cabang')
PRELUDE = ("alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;"
           "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;")


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


class Cluster:
    def __init__(self, root, psql, as_user=None):
        self.root, self.psql, self.as_user = root, psql, as_user or []

    def raw(self, sql, dbname='postgres'):
        env = {**os.environ, 'PSQLRC': '/dev/null', 'PGDATABASE': dbname, 'PGTZ': 'Asia/Jakarta'}
        r = subprocess.run(self.as_user + [self.psql, '-X', '-qAt', '-h', str(self.root), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True, env=env)
        return r.returncode, r.stdout, r.stderr

    def clone(self, name, template='postgres'):
        self.raw('drop database if exists %s' % name); rc, o, e = self.raw('create database %s template %s' % (name, template))
        if rc: raise RuntimeError(e)

    def apply(self, name, text):
        rc, out, err = self.raw('begin;\n' + text + '\ncommit;', name)
        if rc: raise RuntimeError((err + out)[-600:])

    def suite(self, name, text=None):
        rc, out, err = self.raw(text if text is not None else SUITE.read_text(), name)
        passes = [l.split('\t', 1)[1] for l in out.splitlines() if l.startswith('PASS\t')]
        fails = [l for l in out.splitlines() if l.startswith('FAIL\t')]
        why = ''
        if rc:
            errs = [l for l in err.splitlines() if l.startswith('ERROR')]
            why = (errs[0] if errs else (err.strip().splitlines()[-1] if err.strip() else 'error'))[:400]
        return rc == 0 and not fails, passes, fails, why


def cand_text(): return (MIGRATIONS / CAND).read_text()


def build_chain():
    """Bangun rantai (semua migrasi tracked KECUALI kandidat) pada klaster baru; kembalikan (context manager NativePostgres, Cluster)."""
    sys.path.insert(0, str(ROOT / 'scripts'))
    spec = importlib.util.spec_from_file_location('fixture', ROOT / 'scripts/test-accurate-inventory-accounting-postgres.py')
    fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
    from native_postgres import NativePostgres
    data_fix = [f.read_text() for f in MIGRATIONS.glob('*.sql') if any(k in f.name for k in DATA_FIX_KEYS)]

    class Hook:
        def __init__(self, db): self.db = db
        def __getattr__(self, k): return getattr(self.db, k)
        def sql(self, source):
            if source.startswith('begin;\n-- Kategori pengeluaran rinci'): source = SEED + source
            if any(t in source for t in data_fix):
                try: return self.db.sql(source)
                except RuntimeError: return ''
            return self.db.sql(source)

    tracked = subprocess.run(['git', '-C', str(ROOT), 'ls-files', 'supabase/migrations'], capture_output=True, text=True, check=True).stdout.split()
    return fixture, NativePostgres, Hook, tracked


def with_cluster(a, fn):
    if a.attach:
        root = Path((SCRATCH / 'lg_root.txt').read_text().strip())
        return fn(Cluster(root, str(Path(a.pg_bin) / 'psql')))
    fixture, NativePostgres, Hook, tracked = build_chain()
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        with NativePostgres(a.pg_bin) as db:
            tmp = Path(tempfile.mkdtemp(prefix='lgchain.', dir=str(SCRATCH)))
            (tmp / 'supabase/migrations').mkdir(parents=True)
            for f in tracked:
                if f.endswith('.sql') and not f.endswith('99999999999999_none.sql') and Path(f).name != CAND:
                    (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
            fixture.ROOT = tmp
            fixture.DisposablePostgres.bootstrap(Hook(db))
            db.sql(PRELUDE)
            fcntl.flock(lock, fcntl.LOCK_UN)
            return fn(Cluster(db.root, db.psql, db.as_user))
    finally:
        try: fcntl.flock(lock, fcntl.LOCK_UN)
        except Exception: pass


# ------------------------------------------------------------------------------------------------ modes
MIN_ASSERT = 150
MIN_E2E = 15
NEW_TABLES = "('loyalti_grooming_setting','loyalti_grooming_event','loyalti_grooming_audit')"


def run_green(c, a):
    c.clone('cand'); c.apply('cand', cand_text())
    ok, passes, fails, why = c.suite('cand')
    check('GREEN suite grooming loyalti pada kandidat (%d asersi lulus, %d gagal)' % (len(passes), len(fails)), ok and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    ok2, passes2, fails2, why2 = c.suite('cand', E2E.read_text())
    check('GREEN e2e (posting klinik nyata sebagai STAFF): %d lulus, %d gagal' % (len(passes2), len(fails2)), ok2 and len(passes2) >= MIN_E2E, why2 or '; '.join(fails2[:3]))
    try: c.apply('cand', cand_text()); twice = False
    except RuntimeError: twice = True
    check('pemasangan kedua gagal tertutup (tidak diam-diam terpasang ulang)', twice)
    rc, out, err = c.raw("select (select count(*) from public.loyalti_grooming_event)||' '||(select count(*) from public.loyalti_grooming_audit)||' '||(select count(*) from public.loyalti_grooming_setting)||' '||(select enabled::text from public.promo_release_flags where flag='loyalti_grooming')", 'cand')
    check('pemasangan meninggalkan tabel data KOSONG, 1 baris pengaturan, flag MATI (suite di-rollback)', out.strip() == '0 0 1 false', out)


def run_baseline(c, a):
    c.clone('base')
    ok, passes, fails, why = c.suite('base')
    check('RED baseline: suite gagal tanpa kandidat dan tidak ada asersi lulus (lulus: %d)' % len(passes), (not ok) and len(passes) == 0, why)
    rc, out, err = c.raw("select count(*) from pg_class where relnamespace='public'::regnamespace and relname like 'loyalti\\_%' escape '\\'", 'base')
    check('BASELINE: tidak ada tabel loyalti_* pada rantai tanpa kandidat', out.strip() == '0', out)


DIGEST = r"""
with f as (select p.oid::regprocedure::text k, md5(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'')) h from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind='f' and p.proname not like 'loyalti\_grooming%' and p.proname not like 'guard\_loyalti%' and p.proname not like 'lg\_%'
         and p.proname <> 'discount_explained_cap'),
t as (select tg.tgrelid::regclass::text||'.'||tg.tgname k, md5(pg_get_triggerdef(tg.oid)) h from pg_trigger tg where not tg.tgisinternal and tg.tgrelid::regclass::text not like '%loyalti\_grooming%'),
c as (select table_name||'.'||column_name k, md5(data_type||is_nullable||coalesce(column_default,'')) h from information_schema.columns where table_schema='public' and table_name not like 'loyalti\_grooming%'),
k as (select conrelid::regclass::text||'.'||conname k, md5(pg_get_constraintdef(oid)) h from pg_constraint where connamespace='public'::regnamespace and conrelid::regclass::text not like '%loyalti\_grooming%' and conname <> 'promo_release_flags_flag_check'),
po as (select polrelid::regclass::text||'.'||polname k, md5(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),'')||polcmd::text||polpermissive::text) h from pg_policy where polrelid::regclass::text not like '%loyalti\_grooming%'),
ix as (select schemaname||'.'||indexname k, md5(indexdef) h from pg_indexes where schemaname='public' and tablename not like 'loyalti\_grooming%'),
a as (select 'F'||k k,h from f union all select 'T'||k,h from t union all select 'C'||k,h from c union all select 'K'||k,h from k union all select 'P'||k,h from po union all select 'I'||k,h from ix)
select count(*)||' '||md5(string_agg(k||h,',' order by k)) from a;
"""
ROWS = ("select (select count(*) from public.journal_entries)||' '||(select count(*) from public.expenses)||' '||(select count(*) from public.customers)||' '||(select count(*) from public.profiles)"
        "||' '||(select count(*) from public.invoices)||' '||(select count(*) from public.sales)||' '||(select count(*) from public.promos)"
        "||' '||(select md5(string_agg(flag||enabled::text, ',' order by flag)) from public.promo_release_flags where flag<>'loyalti_grooming')")


def run_digest(c, a):
    c.clone('old'); c.clone('new')
    for nm in ('old', 'new'): c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', nm)
    c.apply('new', cand_text())
    ro = c.raw(DIGEST, 'old'); rn = c.raw(DIGEST, 'new')
    o = ro[1].strip() or '0 ERR'; n = rn[1].strip() or '0 ERR'
    if o == '0 ERR' or n == '0 ERR': print('DIGEST SQL error:', (ro[2] or rn[2])[:400], flush=True)
    check('DIGEST fungsi, trigger, kolom, constraint, policy, index di luar objek baru (dan di luar discount_explained_cap + 1 constraint flag) identik (%s | %s)' % (o, n), o == n and int(o.split()[0]) > 1000, '')
    ro = c.raw(ROWS, 'old'); rn = c.raw(ROWS, 'new')
    check('DIGEST baris data lama tidak berubah (jurnal, pengeluaran, pelanggan, profil, invoice, struk, promo, flag lain): %s | %s' % (ro[1].strip()[:60], rn[1].strip()[:60]), ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2])
    # discount_explained_cap: satu-satunya fungsi lama yang berubah, dan selisihnya HANYA dua baris tambalan
    rc, od, e1 = c.raw("select pg_get_functiondef('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure)", 'old')
    rc, nd, e2 = c.raw("select pg_get_functiondef('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure)", 'new')
    ol = od.splitlines(); nl = [(' STABLE SECURITY DEFINER' if l == ' SECURITY DEFINER' else l) for l in nd.splitlines() if 'LOYALTI_GROOMING' not in l and 'lg_cap' not in l]
    check('discount_explained_cap: setelah membuang 2 baris tambalan loyalti dan mengembalikan STABLE, definisi IDENTIK dengan sebelum (%d vs %d baris)' % (len(ol), len(nl)), ol == nl and len(nd.splitlines()) == len(od.splitlines()) + 2, '')
    rc, out, err = c.raw("select (select count(*) from public.promo_release_flags where flag='loyalti_grooming')||' '||(select count(*) from public.loyalti_grooming_setting)||' '||(select count(*) from public.loyalti_grooming_event)", 'new')
    check('satu-satunya baris data baru: 1 flag (MATI) + 1 pengaturan; buku besar kosong', out.strip() == '1 1 0', out)


# ------------------------------------------------------------------------------------------------ mutations
M = []
def mut(name, old, new, count=1): M.append((name, old, new, count))
exec(open(str(ROOT / 'scripts/grooming-loyalti-mutants.py')).read()) if (ROOT / 'scripts/grooming-loyalti-mutants.py').exists() else None


def run_mutations(c, a):
    only = set(a.only.split(',')) if a.only else None
    base = cand_text(); c.clone('mtpl'); c.clone('ctrl'); c.apply('ctrl', base)
    ok, passes, fails, why = c.suite('ctrl')
    check('KONTROL (tanpa mutasi) 0 gagal, %d lulus' % len(passes), ok and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    killed, survived, detail = 0, [], []
    for name, old, new, count in M:
        if only and name.split()[0] not in only: continue
        if base.count(old) != count:
            check('%s: jangkar muncul %d kali (seharusnya %d)' % (name, base.count(old), count), False); survived.append(name); continue
        text = base.replace(old, new)
        c.clone('mv')
        how = None
        try:
            c.apply('mv', text)
        except RuntimeError as e:
            how = 'gagal terpasang (pemeriksaan pasang): ' + str(e)[:90].replace('\n', ' ')
        if how is None:
            ok, passes, fails, why = c.suite('mv')
            if not ok: how = 'suite: %d gagal %s' % (len(fails), (fails[0].split('\t')[1][:70] if fails else why[:70]))
        if how:
            killed += 1; detail.append((name, how)); print('KILLED', name, '|', how, flush=True)
        else:
            survived.append(name); print('SURVIVED', name, flush=True)
    check('MUTAN: %d dibunuh dari %d, selamat: %s' % (killed, killed + len(survived), survived), not survived and killed >= 25, '')
    return detail, survived


def run_serve(a):
    """Dev: bangun rantai TANPA kandidat sekali, tahan kunci berat hanya saat membangun, biarkan klaster hidup sampai berkas stop muncul."""
    fixture, NativePostgres, Hook, tracked = build_chain()
    stop = SCRATCH / 'lg_stop'; stop.unlink(missing_ok=True)
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    with NativePostgres(a.pg_bin) as db:
        tmp = Path(tempfile.mkdtemp(prefix='lgchain.', dir=str(SCRATCH)))
        (tmp / 'supabase/migrations').mkdir(parents=True)
        for f in tracked:
            if f.endswith('.sql') and not f.endswith('99999999999999_none.sql') and Path(f).name != CAND:
                (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
        fixture.ROOT = tmp
        fixture.DisposablePostgres.bootstrap(Hook(db))
        db.sql(PRELUDE)
        fcntl.flock(lock, fcntl.LOCK_UN)
        (SCRATCH / 'lg_root.txt').write_text(str(db.root))
        print('READY', db.root, flush=True)
        while not stop.exists(): time.sleep(2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pg-bin', default=os.environ.get('KAMO_PG_BIN', '/opt/data/kamo-pg-harness/bin'))
    ap.add_argument('--json'); ap.add_argument('--baseline', action='store_true'); ap.add_argument('--mutations', action='store_true')
    ap.add_argument('--digest', action='store_true'); ap.add_argument('--only'); ap.add_argument('--attach', action='store_true'); ap.add_argument('--serve', action='store_true')
    a = ap.parse_args()
    if a.serve: return run_serve(a)
    extra = {}
    def go(c):
        if a.baseline: run_baseline(c, a)
        elif a.digest: run_digest(c, a)
        elif a.mutations:
            d, s = run_mutations(c, a); extra['mutants'] = d; extra['survived'] = s
        else: run_green(c, a)
    with_cluster(a, go)
    fail = [r for r in RESULTS if r['status'] == 'FAIL']
    print('TOTAL', len(RESULTS), 'FAIL', len(fail), flush=True)
    if a.json: Path(a.json).write_text(json.dumps({'results': RESULTS, **extra}, indent=1, ensure_ascii=False))
    sys.exit(1 if fail else 0)


if __name__ == '__main__':
    main()
