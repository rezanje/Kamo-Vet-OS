#!/usr/bin/env python3
"""SO PARSIAL (LSP): angka Rupiah juga untuk ADMIN dan ADMIN_UMUM (migrasi *_so_parsial_rupiah_admin.sql).
Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-so-parsial-rupiah-admin-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations | --neighbours]
  (default)     chain (all migrations before the candidate, incl. #664 laporan, #665, #672) + candidate: SQL suite supabase/tests/so_parsial_rupiah_admin.sql GREEN,
                identity (exactly TWO existing functions replaced: baca_opname_laporan + daftar_opname_laporan; exactly ONE new function; opname_laporan_akses, the #665 gate,
                the #672 banner function, simpan/ubah/batalkan and every table/trigger/policy/column/constraint/index/ACL untouched), second application fails closed,
                ROLLBACK proof (functions byte-identical to the pre-candidate chain), Admin Online guard_all/fence_all add nothing.
  --baseline    chain WITHOUT the candidate: the suite FAILS (RED).
  --mutations   every mutant of the candidate in a cloned database must be killed by the suite (or by the install check).
  --neighbours  the #664, #665 and #672 suites on the chain with vs without the candidate: same ok and same pass count.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`.
"""
from pathlib import Path
import argparse, importlib.util, json, os, re, sys, tempfile

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]


def _load(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    m = importlib.util.module_from_spec(spec); sys.modules[name] = m; spec.loader.exec_module(m)
    return m


lap = _load('lapbase', 'scripts/test-so-partial-laporan-postgres.py')
bp = lap.bp
MIGRATIONS, TESTS = bp.MIGRATIONS, bp.TESTS
CANDFILE = sorted(MIGRATIONS.glob('*_so_parsial_rupiah_admin.sql'))[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'so_parsial_rupiah_admin.sql'
EVID = Path(os.environ.get('SP_EVIDENCE', '/opt/data/cache/scratch/so-parsial-rupiah-evidence')); EVID.mkdir(parents=True, exist_ok=True)
check, raw, clone, apply = bp.check, bp.raw, bp.clone, bp.apply
ROLLBACKFILE = ROOT / 'docs/rollback/2026-12-08-so-parsial-rupiah-admin-ROLLBACK.sql'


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


NativePostgres, RESULTS = bp.NativePostgres, bp.RESULTS
NEWFN = 'opname_laporan_nilai_boleh(text)'
REPLACED = ['baca_opname_laporan(uuid,uuid,integer)', 'daftar_opname_laporan(uuid,integer,integer)']
PRELUDE = lap.PRELUDE
FN_Q, TRG_Q, POL_Q, COL_Q, CON_Q, IDX_Q, digest, norm = lap.FN_Q, lap.TRG_Q, lap.POL_Q, lap.COL_Q, lap.CON_Q, lap.IDX_Q, lap.digest, lap.norm
ACL_Q = "select c.oid::regclass::text||'|'||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','clinic_private') and c.relkind in('r','v','m') order by 1"


def build_chain(db):
    tmp = Path(tempfile.mkdtemp(prefix='sprchain.', dir='/opt/data'))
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


def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in digest(db, 'before', FN_Q).items()}
    b = {n: digest(db, 'before', q) for n, q in (('trg', TRG_Q), ('pol', POL_Q), ('col', COL_Q), ('con', CON_Q), ('idx', IDX_Q), ('acl', ACL_Q))}
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in digest(db, 'cand', FN_Q).items()}
    changed = sorted(k for k in before if k in after and before[k] != after[k]); new = sorted(k for k in after if k not in before); gone = sorted(k for k in before if k not in after)
    check('IDENTITY: exactly the two readers changed (%s) and exactly one function is new (%s); nothing removed' % (', '.join(REPLACED), NEWFN), changed == sorted(REPLACED) and not gone and new == [NEWFN], (changed, gone, new))
    must_same = [k for k in before if any(t in k for t in ('opname_laporan_akses', 'simpan_opname_laporan', 'ubah_opname_laporan', 'batalkan_opname_laporan', 'opname_selisih_gerbang', 'opname_selisih_langsung', 'opname_hitung_langsung', 'ringkasan_so_parsial_tutup_shift', 'post_opname_atomic', 'opname_laporan_hitung'))]
    check('IDENTITY: gate opname_laporan_akses, #665 gate+panels, #672 banner function, simpan/ubah/batalkan, post_opname_atomic are byte-identical (%d functions)' % len(must_same), len(must_same) >= 9 and all(before[k] == after[k] for k in must_same), [k for k in must_same if before[k] != after[k]])
    old_acl = {k: before[k].split('|')[-1] for k in REPLACED}; new_acl = {k: after[k].split('|')[-1] for k in REPLACED}
    check('IDENTITY: the two replaced readers keep owner, DEFINER, search_path and ACL (EXECUTE only authenticated)', old_acl == new_acl and 'authenticated' in ''.join(new_acl.values()) and 'anon' not in ''.join(new_acl.values()), (old_acl, new_acl))
    a_ = {n: digest(db, 'cand', q) for n, q in (('trg', TRG_Q), ('pol', POL_Q), ('col', COL_Q), ('con', CON_Q), ('idx', IDX_Q), ('acl', ACL_Q))}
    check('IDENTITY: triggers, policies, columns, constraints, indexes AND table ACLs are exactly the pre-candidate chain (no table, no grant touched)', a_ == b, {n: sorted(set(a_[n].items()) ^ set(b[n].items()))[:3] for n in b if a_[n] != b[n]})
    ok, passes, why = run_suite(db, 'cand', SUITE)
    check('SQL suite %s GREEN: %d assertions passed (>= 60 required)' % (SUITE, len(passes)), ok and len(passes) >= 60, why or 'passes=%d' % len(passes))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError as e:
        twice = 'RUPIAH_ADMIN_SOURCE_CHANGED' in str(e)
    check('second application of the migration fails closed (already installed)', twice)
    clone(db, 'nopre')
    try:
        apply(db, 'nopre', "drop table public.opname_laporan_items cascade;drop table public.opname_laporan_revisi cascade;drop table public.opname_laporan cascade;drop function public.baca_opname_laporan(uuid,uuid,integer);", later=False)
        apply(db, 'nopre', cand_text(), later=False); nopre = False
    except RuntimeError as e:
        nopre = 'RUPIAH_ADMIN_PRECONDITION' in str(e)
    check('without the #664 readers/tables the migration fails closed (precondition)', nopre)
    clone(db, 'drift')
    try:
        apply(db, 'drift', "create or replace function public.opname_laporan_akses(p_wh uuid,p_wajib boolean default true) returns text language plpgsql security definer set search_path='' as $$begin return 'STAF';end$$;", later=False)
        apply(db, 'drift', cand_text(), later=False); drift = False
    except RuntimeError as e:
        drift = 'RUPIAH_ADMIN_SOURCE_CHANGED' in str(e)
    check('md5 drift gate: if opname_laporan_akses was changed by someone else the migration refuses (nothing applied)', drift)
    rb = ROLLBACKFILE.read_text()
    clone(db, 'rb'); apply_cand(db, 'rb')
    apply(db, 'rb', rb, later=False)
    r = {norm(k): v for k, v in digest(db, 'rb', FN_Q).items()}
    check('ROLLBACK native: every function digest (definition, ACL, config, owner) equals the pre-candidate chain', r == before, [k for k in set(r) | set(before) if r.get(k) != before.get(k)][:5])
    check('ROLLBACK native: triggers, policies, columns, constraints, indexes and table ACLs equal the pre-candidate chain', all(digest(db, 'rb', q) == b[n] for n, q in (('trg', TRG_Q), ('pol', POL_Q), ('col', COL_Q), ('con', CON_Q), ('idx', IDX_Q), ('acl', ACL_Q))), None)
    rc, out, err = raw(db, "select admin_online_private.guard_all()||'/'||admin_online_private.fence_all()", 'cand')
    check('Admin Online: guard_all()/fence_all() on the candidate chain add nothing (0/0)', out.strip() == '0/0', out + err[-200:])
    rc, out, err = raw(db, "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prokind='f' and p.prosecdef and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and (has_function_privilege('authenticated',p.oid,'EXECUTE') or has_function_privilege('anon',p.oid,'EXECUTE')) and position('deny_admin_online' in p.prosrc)=0 and p.proname not like 'clinic\\_%' and p.proname like '%opname%'", 'cand')
    check('Admin Online: no client-callable SECURITY DEFINER opname function lacks deny_admin_online', out.strip() == '0', out + err[-200:])


def run_baseline(db, a):
    fresh(db); clone(db, 'red')
    rc, out, err = raw(db, (TESTS / SUITE).read_text(), 'red')
    passes = [l for l in err.splitlines() if 'BP_PASS ' in l]; fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    check('RED: suite fails at the chain without the candidate: %d failed assertions (%d pass on the old chain too)' % (len(fails), len(passes)), rc != 0 and len(fails) >= 12, (rc, len(fails), err[-300:] if not fails else ''))
    check('RED: the core Admin/Admin Umum Rupiah assertions fail on the old chain', all(any(f.startswith(k) for f in fails) for k in ['R1 ADMIN ', 'R1 ADMIN_UMUM', 'R2 daftar laporan ADMIN', 'R4 ADMIN dan ADMIN_UMUM cabang B', 'R5 ADMIN dengan pos + laporan']), [k for k in ['R1 ADMIN ', 'R1 ADMIN_UMUM', 'R2 daftar laporan ADMIN', 'R4 ADMIN dan ADMIN_UMUM cabang B', 'R5 ADMIN dengan pos + laporan'] if not any(f.startswith(k) for f in fails)])
    Path(EVID / 'red-fails.txt').write_text('\n'.join(fails))


def mutants():
    """(name, [(old, new)...]) - each old must occur exactly once in the migration text. Install-check mutants count as killed when the migration no longer applies.
    Not listed because EQUIVALENT (a second layer gives the same outcome): removing deny_admin_online from baca/daftar (opname_laporan_akses calls it first and ADMIN_ONLINE is not an admin role);
    computing nilai_wh outside the 'v is not null' branch (a null access value is already false in the gate)."""
    G = "v_role in('ADMIN','ADMIN_UMUM')"
    CHK_NOT_OLD = "if position('in(''OWNER'',''FINANCE_NILAI'')' in v_b)<>0 or position('in(''OWNER'',''FINANCE_NILAI'')' in v_d)<>0 then"
    CHK_USE = "and position('opname_laporan_nilai_boleh' in p.prosrc)>0)<>2 then"
    CHK_PRIV = "and not has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE'))<>1 then"
    CHK_VOL = "and p.prosecdef and p.provolatile='s' and array_to_string(p.proconfig,',') like '%search_path=\"\"%'\n   and not has_function_privilege"
    HEAD = "language plpgsql stable security definer set search_path='' as $$\ndeclare v_role text;"
    return [
        ('M01 ADMIN_UMUM dropped from the gate (token kept in a comment)', [(G + " then", "v_role in('ADMIN') /* 'ADMIN','ADMIN_UMUM' */ then")]),
        ('M02 ADMIN dropped from the gate (token kept in a comment)', [(G + " then", "v_role in('ADMIN_UMUM') /* 'ADMIN','ADMIN_UMUM' */ then")]),
        ('M03 every role that passes the read gate sees the values', [(G + " then", "v_role is not null /* 'ADMIN','ADMIN_UMUM' */ then")]),
        ('M04 DOCTOR sees the values', [(G + " then", "v_role in('ADMIN','ADMIN_UMUM','DOCTOR') then")]),
        ('M05 STAFF sees the values', [(G + " then", "v_role in('ADMIN','ADMIN_UMUM','STAFF') then")]),
        ('M06 access value ignored (any non-null caller that is an admin)', [("if p_akses is distinct from 'STAF' or auth.uid() is null", "if auth.uid() is null")]),
        ('M07 inactive profile counts', [("where p.id=auth.uid() and p.is_active;", "where p.id=auth.uid();")]),
        ('M08 Akses Grup ignored (always true for admins)', [("return not exists(select 1 from public.role_modules rm where rm.role=v_role::public.user_role)\n      or exists(select 1 from public.role_modules rm where rm.role=v_role::public.user_role and rm.module_id='laporan');", "return true;")]),
        ('M09 Akses Grup inverted (or -> and)', [("      or exists(select 1 from public.role_modules rm where rm.role=v_role::public.user_role and rm.module_id='laporan');", "      and exists(select 1 from public.role_modules rm where rm.role=v_role::public.user_role and rm.module_id='laporan');")]),
        ('M10 Akses Grup checks module pos instead of laporan', [("rm.module_id='laporan');\n end if;\n return false;", "rm.module_id='pos');\n end if;\n return false;")]),
        ('M11 FINANCE_NILAI dropped (token kept in a comment)', [("if p_akses in('OWNER','FINANCE_NILAI') then return true; end if;", "if p_akses in('OWNER') /* 'FINANCE_NILAI' */ then return true; end if;")]),
        ('M12 OWNER dropped from the first list', [("if p_akses in('OWNER','FINANCE_NILAI') then return true; end if;", "if p_akses in('FINANCE_NILAI') /* 'OWNER' */ then return true; end if;")]),
        ('M13 baca back to the old gate (install check as shipped)', [("nilai:=public.opname_laporan_nilai_boleh(akses);", "nilai:=akses in('OWNER','FINANCE_NILAI');")]),
        ('M13b baca back to the old gate (install check relaxed)', [("nilai:=public.opname_laporan_nilai_boleh(akses);", "nilai:=akses in('OWNER','FINANCE_NILAI'); /* opname_laporan_nilai_boleh */"), (CHK_NOT_OLD, "if false then")]),
        ('M14 daftar back to the old gate (install check relaxed)', [("case when nilai_wh ? (l.warehouse_id::text) then", "case when allowed->>(l.warehouse_id::text) in('OWNER','FINANCE_NILAI') then /* opname_laporan_nilai_boleh */"), (CHK_NOT_OLD, "if false then")]),
        ('M15 daftar: every allowed warehouse shows the values', [("case when nilai_wh ? (l.warehouse_id::text) then", "case when allowed ? (l.warehouse_id::text) then")]),
        ('M16 daftar: gate called with a constant access value', [("if public.opname_laporan_nilai_boleh(v) then nilai_wh", "if public.opname_laporan_nilai_boleh('STAF') then nilai_wh")]),
        ('M17 baca: gate called with a constant access value', [("nilai:=public.opname_laporan_nilai_boleh(akses);", "nilai:=public.opname_laporan_nilai_boleh('OWNER');")]),
        ('M18 baca: nilai_terlihat always true', [("'nilai_terlihat',nilai,", "'nilai_terlihat',true,")]),
        ('M20 gate function VOLATILE (check as shipped)', [(HEAD, "language plpgsql volatile security definer set search_path='' as $$\ndeclare v_role text;")]),
        ('M20b gate function VOLATILE (install check relaxed)', [(HEAD, "language plpgsql volatile security definer set search_path='' as $$\ndeclare v_role text;"), ("p.oid='public.opname_laporan_nilai_boleh(text)'::regprocedure and p.prosecdef and p.provolatile='s'", "p.oid='public.opname_laporan_nilai_boleh(text)'::regprocedure and p.prosecdef")]),
        ('M21 gate search_path not empty (check relaxed)', [(HEAD, "language plpgsql stable security definer set search_path=public as $$\ndeclare v_role text;"), ("array_to_string(p.proconfig,',') like '%search_path=\"\"%'\n   and not has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE'))<>1 then", "true\n   and not has_function_privilege('authenticated',p.oid,'EXECUTE') and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE'))<>1 then")]),
        ('M22 gate callable by authenticated (check relaxed)', [("revoke all on function public.opname_laporan_nilai_boleh(text) from public,anon,authenticated,service_role;", "revoke all on function public.opname_laporan_nilai_boleh(text) from public,anon,service_role;\ngrant execute on function public.opname_laporan_nilai_boleh(text) to authenticated;"), (CHK_PRIV, "and true)<>1 then")]),
        ('M23 gate callable by anon (check relaxed)', [("revoke all on function public.opname_laporan_nilai_boleh(text) from public,anon,authenticated,service_role;", "revoke all on function public.opname_laporan_nilai_boleh(text) from public,authenticated,service_role;"), (CHK_PRIV, "and true)<>1 then")]),
        ('M24 role claim ignored (service_role / anon jwt with an admin sub)', [("or coalesce(auth.role(),'')<>'authenticated' then return false; end if;", "then return false; end if;")]),
        ('M25 admin online role counts as admin-level (ADMIN_ONLINE added)', [(G + " then", "v_role in('ADMIN','ADMIN_UMUM','ADMIN_ONLINE') then")]),
    ]


def run_mutations(db, a):
    fresh(db); base = cand_text()
    clone(db, 'ctl'); apply_cand(db, 'ctl', base)
    ok, passes, why = run_suite(db, 'ctl', SUITE)
    check('CONTROL: unmutated candidate passes the suite (%d assertions)' % len(passes), ok, why)
    want = len(passes); only = os.environ.get('SP_ONLY', '').split(',') if os.environ.get('SP_ONLY') else None
    killed = total = 0; detail = {}
    for name, edits in mutants():
        if only and not any(name.startswith(o) for o in only): continue
        total += 1
        bad = [o[:60] for o, n in edits if base.count(o) != 1]
        if bad:
            check('MUTANT %s (anchor found exactly once)' % name, False, bad); detail[name] = dict(killed=False, why='anchor'); continue
        mutated = base
        for o, n in edits: mutated = mutated.replace(o, n)
        clone(db, 'mut')
        try: apply_cand(db, 'mut', mutated)
        except RuntimeError as e:
            killed += 1; detail[name] = dict(killed=True, how='apply-fails', why=str(e)[:160].replace('\n', ' '))
            check('MUTANT %s -> killed (does not even apply: %s)' % (name, str(e)[:100].replace('\n', ' ')), True); continue
        ok, passes, why = run_suite(db, 'mut', SUITE)
        dead = not ok or len(passes) < want; killed += dead
        detail[name] = dict(killed=dead, how='suite' if dead else 'SURVIVED', why=why[:160])
        check('MUTANT %s -> %s' % (name, 'KILLED (%s)' % why[:90] if dead else 'SURVIVED (suite still green, %d)' % len(passes)), dead, why)
    check('MUTANTS killed %d / %d' % (killed, total), killed == total and (total >= 25 or only is not None))
    (EVID / 'mutants-detail-rupiah-admin.json').write_text(json.dumps(detail, indent=1, ensure_ascii=False))


def run_neighbours(db, a):
    """The #664 laporan suite, #665 selisih-langsung suite and #672 tutup-shift suite must give the same result with and without the candidate."""
    fresh(db)
    clone(db, 'wo'); clone(db, 'wi'); apply_cand(db, 'wi')
    for suite in (lap.SUITE, 'so_selisih_langsung.sql', 'so_parsial_tutup_shift.sql'):
        res = {}
        for tag in ('wo', 'wi'):
            ok, passes, why = run_suite(db, tag, suite)
            res[tag] = (ok, len(passes), why[:200])
        check('NEIGHBOUR %s: without=%s with=%s (same ok and same pass count)' % (suite, res['wo'][:2], res['wi'][:2]), res['wo'][:2] == res['wi'][:2], res)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json')
    for k in ('baseline', 'mutations', 'neighbours'): ap.add_argument('--' + k, action='store_true')
    a = ap.parse_args()
    fn = run_baseline if a.baseline else run_mutations if a.mutations else run_neighbours if a.neighbours else run_green
    with NativePostgres(a.pg_bin) as db:
        fn(db, a)
    if a.json: Path(a.json).write_text(json.dumps(dict(mode=fn.__name__, candidate=CAND, results=RESULTS), indent=1, ensure_ascii=False))
    fails = [r for r in RESULTS if r['status'] == 'FAIL']
    print('SUMMARY mode=%s pass=%d fail=%d' % (fn.__name__, len(RESULTS) - len(fails), len(fails)))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
