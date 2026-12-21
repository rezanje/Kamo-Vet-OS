#!/usr/bin/env python3
"""SO PARSIAL WAJIB untuk TUTUP SHIFT petshop (migrasi *_so_parsial_wajib_tutup_shift.sql): trigger BEFORE UPDATE pada cashier_shifts + penentu so_parsial_wajib_cek.
Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-so-parsial-wajib-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations | --conc | --diff | --neighbours] [--attach SOCKETDIR]
  (default)     chain (all main migrations) + candidate: SQL suite supabase/tests/so_parsial_wajib.sql GREEN, identity (only NEW objects + exactly ONE new trigger on cashier_shifts;
                no existing function/policy/column/constraint/index/table ACL changed), second application fails closed, precondition fails closed, ROLLBACK proof, Admin Online checks.
  --baseline    chain WITHOUT the candidate: the suite FAILS (RED).
  --mutations   every mutant of the candidate in a cloned database must be killed by the suite (or by the install check).
  --conc        independent sessions, real locks: close vs cancel of the SO (both orders), two concurrent closes.
  --diff        the same close matrix on the chain WITHOUT and WITH the candidate (switch OFF): identical outcomes (old behaviour byte-identical).
  --neighbours  the #664 laporan suite and the ringkasan tutup-shift suite on the chain with vs without the candidate: same pass count.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`.
"""
from pathlib import Path
import argparse, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]


def _load(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    m = importlib.util.module_from_spec(spec); sys.modules[name] = m; spec.loader.exec_module(m)
    return m


lap = _load('lapbase', 'scripts/test-so-partial-laporan-postgres.py')
bp = lap.bp
MIGRATIONS, TESTS = bp.MIGRATIONS, bp.TESTS
CANDFILE = sorted(MIGRATIONS.glob('*_so_parsial_wajib_tutup_shift.sql'))[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'so_parsial_wajib.sql'
EVID = Path(os.environ.get('SW_EVIDENCE', '/opt/data/kamo-so-wajib-evidence')); EVID.mkdir(parents=True, exist_ok=True)
check, raw, clone, apply = bp.check, bp.raw, bp.clone, bp.apply
Sess, waiting, sleeping, q1 = bp.Sess, bp.waiting, bp.sleeping, bp.q1
NativePostgres, RESULTS = bp.NativePostgres, bp.RESULTS
PRELUDE = lap.PRELUDE
FN_Q, TRG_Q, POL_Q, COL_Q, CON_Q, IDX_Q, digest, norm = lap.FN_Q, lap.TRG_Q, lap.POL_Q, lap.COL_Q, lap.CON_Q, lap.IDX_Q, lap.digest, lap.norm
ACL_Q = "select c.oid::regclass::text||'|'||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','clinic_private') and c.relkind in('r','v','m') order by 1"
NEWFN = ['atur_so_parsial_wajib(timestamp with time zone,text)', 'so_parsial_wajib_catat_alasan(uuid,text)', 'so_parsial_wajib_cek(uuid,boolean)', 'so_parsial_wajib_guard()',
         'so_parsial_wajib_kekal()', 'so_parsial_wajib_setelan_audit()', 'so_parsial_wajib_status()']
NEWTBL = ['so_parsial_wajib_setelan', 'so_parsial_wajib_log', 'so_parsial_wajib_pengecualian']


def run_suite(db, dbname, name=None, text=None):
    """Like the base runner, but a failing suite names its failed assertions (BP_FAIL labels) in the reason, so RED lists exactly which cases fail."""
    rc, out, err = raw(db, text if text is not None else (TESTS / (name or SUITE)).read_text(), dbname)
    passes = [re.sub(r'^.*BP_PASS ', '', l) for l in err.splitlines() if 'BP_PASS ' in l]
    fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    why = ''
    if rc:
        errs = [l for l in err.splitlines() if l.startswith('ERROR')]
        why = (errs[0] if errs else err.strip().splitlines()[-1] if err.strip() else 'error')[:500]
        if fails: why = (why + ' :: ' + ' || '.join(f[:70] for f in sorted(set(fails)))[:900])
        (EVID / 'suite-fails.txt').write_text('\n'.join(fails))
    return rc == 0, passes, why


def build_chain(db):
    tmp = Path(tempfile.mkdtemp(prefix='swchain.', dir='/opt/data'))
    try:
        (tmp / 'supabase/migrations').mkdir(parents=True); (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
        for f in MIGRATIONS.glob('*.sql'):
            if f.name < CAND: (tmp / 'supabase/migrations' / f.name).symlink_to(f)  # only migrations BEFORE the candidate
        old = bp.fixture.ROOT; bp.fixture.ROOT = tmp
        try: bp.fixture.DisposablePostgres.bootstrap(lap.Hook(db))
        finally: bp.fixture.ROOT = old
    finally:
        for f in (tmp / 'supabase/migrations').glob('*'): f.unlink()
        (tmp / 'supabase/migrations').rmdir()
        for f in (tmp / 'supabase/tests/fixtures').glob('*'): f.unlink()
        (tmp / 'supabase/tests/fixtures').rmdir(); (tmp / 'supabase/tests').rmdir(); (tmp / 'supabase').rmdir(); tmp.rmdir()


def fresh(db):
    build_chain(db)
    os.environ.pop('PGDATABASE', None)
    db.sql('create database tpl_base template postgres')


def cand_text(): return CANDFILE.read_text()
def apply_cand(db, name, text=None): apply(db, name, PRELUDE + (text if text is not None else cand_text()), later=False)


ROLLBACK = """-- ROLLBACK SO PARSIAL WAJIB tutup shift: hapus trigger, tujuh fungsi, tiga tabel. Tidak ada data uang yang dibuat atau diubah migrasi ini.
drop trigger if exists cashier_shift_so_parsial_wajib on public.cashier_shifts;
drop function if exists public.so_parsial_wajib_guard();
drop function if exists public.so_parsial_wajib_status();
drop function if exists public.atur_so_parsial_wajib(timestamptz,text);
drop function if exists public.so_parsial_wajib_catat_alasan(uuid,text);
drop function if exists public.so_parsial_wajib_cek(uuid,boolean);
drop table if exists public.so_parsial_wajib_pengecualian;
drop table if exists public.so_parsial_wajib_log;
drop table if exists public.so_parsial_wajib_setelan;
drop function if exists public.so_parsial_wajib_setelan_audit();
drop function if exists public.so_parsial_wajib_kekal();
do $rb$ begin
 if to_regclass('public.so_parsial_wajib_setelan') is not null or to_regprocedure('public.so_parsial_wajib_cek(uuid,boolean)') is not null
    or exists(select 1 from pg_trigger t where t.tgrelid='public.cashier_shifts'::regclass and t.tgname='cashier_shift_so_parsial_wajib') then
  raise exception 'SO_WAJIB_ROLLBACK: pemulihan tidak lengkap'; end if; end $rb$;
"""


def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in digest(db, 'before', FN_Q).items()}
    b = {n: digest(db, 'before', q) for n, q in (('trg', TRG_Q), ('pol', POL_Q), ('col', COL_Q), ('con', CON_Q), ('idx', IDX_Q), ('acl', ACL_Q))}
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in digest(db, 'cand', FN_Q).items()}
    changed = sorted(k for k in before if k in after and before[k] != after[k]); new = sorted(k for k in after if k not in before); gone = sorted(k for k in before if k not in after)
    check('IDENTITY: NO existing function changed or removed (definition, ACL, config, owner); the only new functions are the 7 listed', not changed and not gone and new == sorted(NEWFN), (changed, gone, new))
    check('IDENTITY: cashier_shift_supervisor_close, the #664 laporan functions and ringkasan_so_parsial_tutup_shift are byte-identical', all(before[k] == after[k] for k in before if 'opname_laporan' in k or 'supervisor_close' in k or 'ringkasan_so_parsial' in k) and any('supervisor_close' in k for k in before), None)
    a_ = {n: digest(db, 'cand', q) for n, q in (('trg', TRG_Q), ('pol', POL_Q), ('col', COL_Q), ('con', CON_Q), ('idx', IDX_Q), ('acl', ACL_Q))}
    d = {n: sorted(set(a_[n].items()) ^ set(b[n].items())) for n in b if a_[n] != b[n]}
    only_new_trg = [k for k, _ in d.get('trg', [])]
    check('IDENTITY: policies, columns, constraints, indexes of EXISTING tables unchanged (only the new tables add rows there); existing table ACLs unchanged',
          all(all(any(t in k for t in NEWTBL) for k, _ in d.get(n, [])) for n in ('pol', 'col', 'con', 'idx', 'acl')), {n: d[n][:3] for n in d if n != 'trg'})
    check('IDENTITY: the only trigger added on an existing table is cashier_shift_so_parsial_wajib (on cashier_shifts)',
          sorted(k for k in only_new_trg if not any(t in k for t in NEWTBL)) == [k for k in only_new_trg if 'cashier_shift_so_parsial_wajib' in k] and len([k for k in only_new_trg if 'cashier_shift_so_parsial_wajib' in k]) == 1, d.get('trg'))
    ok, passes, why = run_suite(db, 'cand', SUITE)
    check('SQL suite %s GREEN: %d assertions passed (>= 90 required)' % (SUITE, len(passes)), ok and len(passes) >= 90, why or 'passes=%d' % len(passes))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError as e:
        twice = 'SO_WAJIB_SOURCE_CHANGED' in str(e)
    check('second application of the migration fails closed (already installed)', twice)
    clone(db, 'nopre')
    try:
        apply(db, 'nopre', "drop function public.ringkasan_so_parsial_tutup_shift(uuid,date,integer);", later=False)
        apply(db, 'nopre', cand_text(), later=False); nopre = False
    except RuntimeError as e:
        nopre = 'SO_WAJIB_SOURCE_CHANGED' in str(e)
    check('without the ringkasan tutup-shift function (stacked parent) the migration fails closed (precondition)', nopre)
    clone(db, 'rb'); apply_cand(db, 'rb'); (EVID / 'ROLLBACK.sql').write_text('begin;\n' + ROLLBACK + 'commit;\n')
    apply(db, 'rb', ROLLBACK, later=False)
    r = {norm(k): v for k, v in digest(db, 'rb', FN_Q).items()}
    check('ROLLBACK native: every function digest equals the pre-candidate chain', r == before, [k for k in set(r) | set(before) if r.get(k) != before.get(k)][:5])
    check('ROLLBACK native: triggers, policies, columns, constraints, indexes and table ACLs equal the pre-candidate chain', all(digest(db, 'rb', q) == b[n] for n, q in (('trg', TRG_Q), ('pol', POL_Q), ('col', COL_Q), ('con', CON_Q), ('idx', IDX_Q), ('acl', ACL_Q))), None)
    clone(db, 'aob'); clone(db, 'aoc'); apply_cand(db, 'aoc')
    rb_ = raw(db, "select admin_online_private.guard_all()||'/'||admin_online_private.fence_all()", 'aob')[1].strip(); rc_ = raw(db, "select admin_online_private.guard_all()||'/'||admin_online_private.fence_all()", 'aoc')[1].strip()
    check('Admin Online: guard_all()/fence_all() on the candidate chain do exactly what they do on the chain without it (the candidate fences its own 3 tables and guards its own functions: adds nothing): before=%s cand=%s' % (rb_, rc_), rb_ == rc_ and rb_ != '', (rb_, rc_))
    q = "select coalesce(string_agg(p.proname,',' order by p.proname),'') from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prokind='f' and p.prosecdef and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute') and p.prosrc !~ 'admin_online_private\\.deny_admin_online' and p.proname<>'post_online_order' and p.proname not like 'admin\\_online\\_%' and not exists (select 1 from pg_depend d join pg_policy pol on d.classid='pg_policy'::regclass and d.objid=pol.oid where d.refclassid='pg_proc'::regclass and d.refobjid=p.oid)"
    lack_b = raw(db, q, 'before')[1].strip(); lack_c = raw(db, q, 'cand')[1].strip()
    check('Admin Online: none of the candidate\'s client-callable SECURITY DEFINER functions lacks deny_admin_online (pre-existing gaps of other features, identical before/after: %s)' % (lack_b or 'none'), lack_b == lack_c and 'so_parsial_wajib' not in lack_c and 'atur_so_parsial' not in lack_c, (lack_b, lack_c))


def run_baseline(db, a):
    fresh(db); clone(db, 'red')
    rc, out, err = raw(db, (TESTS / SUITE).read_text(), 'red')
    passes = [l for l in err.splitlines() if 'BP_PASS ' in l]; fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    check('RED: suite fails at the chain without the candidate: %d failed assertions (%d pass on the old chain too)' % (len(fails), len(passes)), rc != 0 and len(fails) >= 25, (rc, len(fails), err[-300:] if not fails else ''))
    Path(EVID / 'red-fails.txt').write_text('\n'.join(fails))


# EXTRA-INSERT-POINT (mutants, run_mutations, run_conc, run_diff, run_neighbours)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json')
    ap.add_argument('--attach', help='dev only: socket dir of a running cluster that already holds tpl_base (chain WITHOUT the candidate)')
    for k in ('baseline', 'mutations', 'conc', 'diff', 'neighbours'): ap.add_argument('--' + k, action='store_true')
    a = ap.parse_args()
    G = globals()
    fn = run_baseline if a.baseline else G['run_mutations'] if a.mutations else G['run_conc'] if a.conc else G['run_diff'] if a.diff else G['run_neighbours'] if a.neighbours else run_green
    if a.attach:
        G['fresh'] = lambda db: None
        class Attached:
            as_user = []; root = Path(a.attach); psql = str(Path(a.pg_bin) / 'psql')
            def sql(self, source):
                r = subprocess.run([self.psql, '-X', '-qAt', '-h', str(self.root), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], input=source, text=True, capture_output=True, env={**os.environ, 'PSQLRC': '/dev/null'})
                if r.returncode: raise RuntimeError(r.stderr + r.stdout)
                return r.stdout.strip()
        fn(Attached(), a)
    else:
        with NativePostgres(a.pg_bin) as db:
            fn(db, a)
    if a.json: Path(a.json).write_text(json.dumps(dict(mode=fn.__name__, candidate=CAND, results=RESULTS), indent=1, ensure_ascii=False))
    fails = [r for r in RESULTS if r['status'] == 'FAIL']
    print('SUMMARY mode=%s pass=%d fail=%d' % (fn.__name__, len(RESULTS) - len(fails), len(fails)))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
