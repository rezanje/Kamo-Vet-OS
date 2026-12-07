#!/usr/bin/env python3
"""SO PARSIAL di layar TUTUP SHIFT (migrasi *_so_parsial_ringkasan_tutup_shift.sql): satu fungsi baca ringkasan_so_parsial_tutup_shift. HANYA BACA.
Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-so-parsial-tutup-shift-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations | --neighbours]
  (default)     chain (all migrations before the candidate, incl. #664 laporan) + candidate: SQL suite supabase/tests/so_parsial_tutup_shift.sql GREEN,
                identity (exactly ONE new function; NO existing function/trigger/policy/column/constraint/index/table ACL changed), second application fails closed,
                ROLLBACK proof, Admin Online guard_all/fence_all add nothing, no client-callable SECURITY DEFINER function lacks deny_admin_online.
  --baseline    chain WITHOUT the candidate: the suite FAILS (RED).
  --mutations   every mutant of the candidate in a cloned database must be killed by the suite (or by the install check).
  --neighbours  the #664 laporan suite on the chain with vs without the candidate: same pass count.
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
CANDFILE = sorted(MIGRATIONS.glob('*_so_parsial_ringkasan_tutup_shift.sql'))[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'so_parsial_tutup_shift.sql'
EVID = Path(os.environ.get('SP_EVIDENCE', '/opt/data/cache/scratch/so-parsial-evidence')); EVID.mkdir(parents=True, exist_ok=True)
check, raw, clone, apply = bp.check, bp.raw, bp.clone, bp.apply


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
FN = 'ringkasan_so_parsial_tutup_shift(uuid,date,integer)'
PRELUDE = lap.PRELUDE
FN_Q, TRG_Q, POL_Q, COL_Q, CON_Q, IDX_Q, digest, norm = lap.FN_Q, lap.TRG_Q, lap.POL_Q, lap.COL_Q, lap.CON_Q, lap.IDX_Q, lap.digest, lap.norm
ACL_Q = "select c.oid::regclass::text||'|'||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','clinic_private') and c.relkind in('r','v','m') order by 1"


def build_chain(db):
    tmp = Path(tempfile.mkdtemp(prefix='spchain.', dir='/opt/data'))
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


ROLLBACK = ("-- ROLLBACK SO PARSIAL tutup shift: hapus satu fungsi baca. Tidak ada tabel/data yang dibuat atau diubah migrasi ini.\n"
            "drop function if exists public.ringkasan_so_parsial_tutup_shift(uuid,date,integer);\n"
            "do $rb$ begin if to_regprocedure('public.ringkasan_so_parsial_tutup_shift(uuid,date,integer)') is not null then raise exception 'RINGKASAN_SO_TUTUP_SHIFT_ROLLBACK: pemulihan tidak lengkap'; end if; end $rb$;\n")


def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in digest(db, 'before', FN_Q).items()}
    b = {n: digest(db, 'before', q) for n, q in (('trg', TRG_Q), ('pol', POL_Q), ('col', COL_Q), ('con', CON_Q), ('idx', IDX_Q), ('acl', ACL_Q))}
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in digest(db, 'cand', FN_Q).items()}
    changed = sorted(k for k in before if k in after and before[k] != after[k]); new = sorted(k for k in after if k not in before); gone = sorted(k for k in before if k not in after)
    check('IDENTITY: NO existing function changed or removed (definition, ACL, config, owner); the only new function is %s' % FN, not changed and not gone and new == [FN], (changed, gone, new))
    check('IDENTITY: the #664 laporan functions (simpan/ubah/batalkan/baca/daftar/akses) are byte-identical', all(before[k] == after[k] for k in before if 'opname_laporan' in k) and any('opname_laporan' in k for k in before), None)
    a_ = {n: digest(db, 'cand', q) for n, q in (('trg', TRG_Q), ('pol', POL_Q), ('col', COL_Q), ('con', CON_Q), ('idx', IDX_Q), ('acl', ACL_Q))}
    check('IDENTITY: triggers, policies, columns, constraints, indexes AND table ACLs are exactly the pre-candidate chain (no table, no grant touched)', a_ == b, {n: sorted(set(a_[n].items()) ^ set(b[n].items()))[:3] for n in b if a_[n] != b[n]})
    ok, passes, why = run_suite(db, 'cand', SUITE)
    check('SQL suite %s GREEN: %d assertions passed (>= 62 required)' % (SUITE, len(passes)), ok and len(passes) >= 62, why or 'passes=%d' % len(passes))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError as e:
        twice = 'RINGKASAN_SO_TUTUP_SHIFT_SOURCE_CHANGED' in str(e)
    check('second application of the migration fails closed (already installed)', twice)
    clone(db, 'nopre'); 
    try:
        apply(db, 'nopre', "drop table public.opname_laporan_items cascade;drop table public.opname_laporan_revisi cascade;drop table public.opname_laporan cascade;", later=False)
        apply(db, 'nopre', cand_text(), later=False); nopre = False
    except RuntimeError as e:
        nopre = 'RINGKASAN_SO_TUTUP_SHIFT_PRECONDITION' in str(e)
    check('without the #664 laporan tables the migration fails closed (precondition)', nopre)
    clone(db, 'rb'); apply_cand(db, 'rb'); (EVID / 'ROLLBACK-tutup-shift.sql').write_text('begin;\n' + ROLLBACK + 'commit;\n')
    apply(db, 'rb', ROLLBACK, later=False)
    r = {norm(k): v for k, v in digest(db, 'rb', FN_Q).items()}
    check('ROLLBACK native: every function digest equals the pre-candidate chain', r == before, [k for k in set(r) | set(before) if r.get(k) != before.get(k)][:5])
    check('ROLLBACK native: triggers, policies, columns, constraints, indexes and table ACLs equal the pre-candidate chain', all(digest(db, 'rb', q) == b[n] for n, q in (('trg', TRG_Q), ('pol', POL_Q), ('col', COL_Q), ('con', CON_Q), ('idx', IDX_Q), ('acl', ACL_Q))), None)
    rc, out, err = raw(db, "select admin_online_private.guard_all()||'/'||admin_online_private.fence_all()", 'cand')
    check('Admin Online: guard_all()/fence_all() on the candidate chain add nothing (0/0)', out.strip() == '0/0', out + err[-200:])
    rc, out, err = raw(db, "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prokind='f' and p.prosecdef and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute') and p.prosrc !~ 'admin_online_private\\.deny_admin_online' and p.proname<>'post_online_order' and p.proname not like 'admin\\_online\\_%' and not exists (select 1 from pg_depend d join pg_policy pol on d.classid='pg_policy'::regclass and d.objid=pol.oid where d.refclassid='pg_proc'::regclass and d.refobjid=p.oid)", 'cand')
    check('Admin Online: no client-callable SECURITY DEFINER function lacks deny_admin_online', out.strip() == '0', out)
    check('SURVEY: the function is STABLE (provolatile s): PostgreSQL itself refuses writes inside it', digest(db, 'cand', "select 'x|'||provolatile::text from pg_proc where oid='public.%s'::regprocedure" % FN) == {'x': 's'}, None)


def run_baseline(db, a):
    fresh(db); clone(db, 'red')
    rc, out, err = raw(db, (TESTS / SUITE).read_text(), 'red')
    passes = [l for l in err.splitlines() if 'BP_PASS ' in l]; fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    check('RED: suite fails at the chain without the candidate: %d failed assertions (%d pass on the old chain too)' % (len(fails), len(passes)), rc != 0 and len(fails) >= 25, (rc, len(fails), err[-300:] if not fails else ''))
    check('RED: the core content/role assertions fail on the old chain', all(any(f.startswith(k) for f in fails) for k in ['S1 ', 'S2 ', 'S4 ']), [k for k in ['S1 ', 'S2 ', 'S4 '] if not any(f.startswith(k) for f in fails)])
    Path(EVID / 'red-fails.txt').write_text('\n'.join(fails))


def mutants():
    """(name, [(old, new)...]) - each old must occur exactly once in the migration text. Install-check mutants count as killed when the migration no longer applies.
    Not listed because they are EQUIVALENT mutants (a second layer gives the same outcome): removing is_active from the profile lookup (user_can_access_branch also requires an active profile);
    removing user_can_access_branch (opname_laporan_akses calls it again on the privileged path and the kasir path needs a shift in that branch; a branch without a warehouse holds no laporan);
    listing not-yet-counted items (their selisih is NULL, so selisih<>0 already excludes them);
    removing the first-line login/role check (the profile lookup and user_can_access_branch refuse the same callers with the same message: proven by the service_role / anon claim case still being refused)."""
    _TG = "(l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal)"
    _TOT_A = "  where l.status='aktif' and " + _TG + ";\n\n select coalesce(jsonb_agg"
    _LST_A = "  where l.status='aktif' and " + _TG + "\n  order by"
    _JOIN_TOT = "join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=l.revisi_terakhir\n  where l.status='aktif' and " + _TG + ";"
    _JOIN_LST = "join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=l.revisi_terakhir\n  where l.status='aktif' and " + _TG + "\n  order by"
    _tot = lambda new: [(_TOT_A, "  where l.status='aktif' and " + new + ";\n\n select coalesce(jsonb_agg")]
    _lst = lambda new: [(_LST_A, "  where l.status='aktif' and " + new + "\n  order by")]
    return [
        ('M01 no Admin Online refusal', [("perform admin_online_private.deny_admin_online();\n if auth.uid() is null", "if auth.uid() is null")]),
        ('M01b no Admin Online refusal (install check relaxed too)', [("perform admin_online_private.deny_admin_online();\n if auth.uid() is null", "if auth.uid() is null"), ("if position('admin_online_private.deny_admin_online' in p.prosrc)=0 then", "if false then")]),
        ('M05 kasir needs no shift at all', [("if not v_priv and not exists(select 1 from public.cashier_shifts cs", "if false and not exists(select 1 from public.cashier_shifts cs")]),
        ('M06 kasir shift of ANOTHER user counts', [("where cs.opened_by=auth.uid() and cs.branch_id=p_branch", "where cs.branch_id=p_branch")]),
        ('M07 kasir shift of another BRANCH counts', [("where cs.opened_by=auth.uid() and cs.branch_id=p_branch and cs.shift_type='petshop'", "where cs.opened_by=auth.uid() and cs.shift_type='petshop'")]),
        ('M08 clinic shift opens the petshop gate', [("and cs.shift_type='petshop'\n   and", "\n   and")]),
        ('M09 open shift can ask any date', [("(cs.status='open' and p_tanggal=v_today)", "(cs.status='open')")]),
        ('M10 closed shift can ask any date', [("(cs.status='closed' and (cs.closed_at at time zone 'Asia/Jakarta')::date=p_tanggal)", "(cs.status='closed')")]),
        ('M11 closing date taken in UTC instead of Jakarta', [("(cs.closed_at at time zone 'Asia/Jakarta')::date=p_tanggal", "(cs.closed_at at time zone 'UTC')::date=p_tanggal")]),
        ('M12 today taken in UTC instead of Jakarta', [("v_today date:=(now() at time zone 'Asia/Jakarta')::date;", "v_today date:=(now() at time zone 'UTC')::date;")]),
        ('M13 every role counts as privileged', [("v_priv:=v_role in('OWNER','FINANCE','ADMIN','ADMIN_UMUM') and (v_wh is null or v_akses is not null);", "v_priv:=true;")]),
        ('M15 DOCTOR counts as privileged', [("v_role in('OWNER','FINANCE','ADMIN','ADMIN_UMUM')", "v_role in('OWNER','FINANCE','ADMIN','ADMIN_UMUM','DOCTOR')")]),
        ('M15b ADMIN_UMUM dropped from the privileged list', [("v_role in('OWNER','FINANCE','ADMIN','ADMIN_UMUM') and", "v_role in('OWNER','FINANCE','ADMIN') and")]),
        ('M16 modal (hpp_minus) added to the output (install check relaxed too)', [("'jual_neto',coalesce(sum((rv.ringkasan_nilai->>'jual_neto')::numeric),0))", "'jual_neto',coalesce(sum((rv.ringkasan_nilai->>'jual_neto')::numeric),0),'hpp_minus',coalesce(sum((rv.ringkasan_nilai->>'hpp_minus')::numeric),0))"), ("if p.prosrc ~* '(hpp|modal|buy_price|unit_cost|stock_layers)' then", "if false then")]),
        ('M16a modal (hpp_minus) added to the output (install check as shipped)', [("'jual_neto',coalesce(sum((rv.ringkasan_nilai->>'jual_neto')::numeric),0))", "'jual_neto',coalesce(sum((rv.ringkasan_nilai->>'jual_neto')::numeric),0),'hpp_minus',coalesce(sum((rv.ringkasan_nilai->>'hpp_minus')::numeric),0))")]),
        ('M16c modal under a neutral key name (nilai_pokok = hpp_neto), install check relaxed', [("'jual_neto',coalesce(sum((rv.ringkasan_nilai->>'jual_neto')::numeric),0))", "'jual_neto',coalesce(sum((rv.ringkasan_nilai->>'jual_neto')::numeric),0),'nilai_pokok',coalesce(sum((rv.ringkasan_nilai->>'hpp_neto')::numeric),0))"), ("if p.prosrc ~* '(hpp|modal|buy_price|unit_cost|stock_layers)' then", "if false then")]),
        ('M16d per-item buy price in the item list, install check relaxed', [("'selisih',i.selisih) order by", "'selisih',i.selisih,'beli',(select ib.buy_price from public.items ib where ib.code=i.kode)) order by"), ("if p.prosrc ~* '(hpp|modal|buy_price|unit_cost|stock_layers)' then", "if false then")]),
        ('M16e function reads stock layers (cost), install check relaxed', [("v_role text;v_wh uuid;v_akses text;v_priv boolean;", "v_role text;v_wh uuid;v_akses text;v_priv boolean;v_biaya numeric:=(select coalesce(sum(sl.unit_cost),0) from public.stock_layers sl where false);"), ("if p.prosrc ~* '(hpp|modal|buy_price|unit_cost|stock_layers)' then", "if false then")]),
        ('M17 jual_minus total uses jual_plus', [("'jual_minus',coalesce(sum((rv.ringkasan_nilai->>'jual_minus')::numeric),0)", "'jual_minus',coalesce(sum((rv.ringkasan_nilai->>'jual_plus')::numeric),0)")]),
        ('M17b jual_neto total uses jual_minus only', [("'jual_neto',coalesce(sum((rv.ringkasan_nilai->>'jual_neto')::numeric),0))\n", "'jual_neto',coalesce(sum((rv.ringkasan_nilai->>'jual_minus')::numeric),0))\n")]),
        ('M17c Rupiah totals dropped', [("return jsonb_build_object('total_laporan',n,'total',tot,'nilai',nil,'baris',rows);", "return jsonb_build_object('total_laporan',n,'total',tot,'nilai','{}'::jsonb,'baris',rows);")]),
        ('M38 gate priv by role only (ignores #664 read gate)', [("v_priv:=v_role in('OWNER','FINANCE','ADMIN','ADMIN_UMUM') and (v_wh is null or v_akses is not null);", "v_priv:=v_role in('OWNER','FINANCE','ADMIN','ADMIN_UMUM');")]),
        ('M14 privileged role skips the #664 read gate', [("(v_wh is null or v_akses is not null)", "true")]),
        ('M18 cancelled laporan counted (totals)', [("  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);\n\n select coalesce(jsonb_agg", "  where (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);\n\n select coalesce(jsonb_agg")]),
        ('M19 cancelled laporan listed', [("  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal)\n  order by", "  where (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal)\n  order by")]),
        ('M20 revision 1 instead of the latest revision (totals)', [("join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=l.revisi_terakhir\n  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);", "join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=1\n  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);")]),
        ('M21 every revision counted (duplicates)', [("join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=l.revisi_terakhir\n  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);", "join public.opname_laporan_revisi rv on rv.laporan_id=l.id\n  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);")]),
        ('M22 other branch included (totals)', [("join public.warehouses w on w.id=l.warehouse_id and w.branch_id=p_branch\n  join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=l.revisi_terakhir\n  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);", "join public.warehouses w on w.id=l.warehouse_id\n  join public.opname_laporan_revisi rv on rv.laporan_id=l.id and rv.revisi=l.revisi_terakhir\n  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);")]),
        ('M23 other branch included (list)', [("from public.opname_laporan l join public.warehouses w on w.id=l.warehouse_id and w.branch_id=p_branch left join", "from public.opname_laporan l join public.warehouses w on w.id=l.warehouse_id left join")]),
        ('M24 other day included (totals)', [("  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);\n\n select coalesce(jsonb_agg", "  where l.status='aktif' and (l.tanggal<=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);\n\n select coalesce(jsonb_agg")]),
        ('M25 other day included (list)', [("  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal)\n  order by", "  where l.status='aktif' and (l.tanggal<=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal)\n  order by")]),
        ('M26 limit ignored (all rows)', [("order by l.dibuat_at desc,l.no_bukti desc limit lim) x;", "order by l.dibuat_at desc,l.no_bukti desc) x;")]),
        ('M27 limit applied to the totals too', [("  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal);\n\n select coalesce(jsonb_agg", "  where l.status='aktif' and (l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal) and l.id in(select l2.id from public.opname_laporan l2 order by l2.dibuat_at limit lim);\n\n select coalesce(jsonb_agg")]),
        ('M28 oldest first instead of newest', [("order by l.dibuat_at desc,l.no_bukti desc limit lim) x;", "order by l.dibuat_at,l.no_bukti limit lim) x;")]),
        ('M29 per-item cost leaked in the item list', [("'selisih',i.selisih) order by", "'selisih',i.selisih,'nilai_hpp',i.nilai_hpp) order by")]),
        ('M30 per-laporan Rupiah leaked in the rows', [("'ringkasan',rv.ringkasan,\n", "'ringkasan',rv.ringkasan,'ringkasan_nilai',rv.ringkasan_nilai,\n")]),
        ('M31 items without difference listed', [("and not it.belum_dihitung and it.selisih<>0 order", "and not it.belum_dihitung order")]),
        ('M33 qty_minus total drops the minus quantity', [("'qty_minus',coalesce(sum((rv.ringkasan->>'qty_minus')::numeric),0)", "'qty_minus',0")]),
        ('M35 function becomes VOLATILE', [("language plpgsql stable security definer set search_path='' as $$\ndeclare\n v_role", "language plpgsql volatile security definer set search_path='' as $$\ndeclare\n v_role")]),
        ('M35b function becomes VOLATILE (install check relaxed too)', [("language plpgsql stable security definer set search_path='' as $$\ndeclare\n v_role", "language plpgsql volatile security definer set search_path='' as $$\ndeclare\n v_role"), ("if not p.prosecdef or p.provolatile<>'s' or coalesce(array_to_string(p.proconfig,','),'') not like '%search_path=\"\"%' then", "if false then")]),
        ('M36 search_path not empty', [("language plpgsql stable security definer set search_path='' as $$\ndeclare\n v_role", "language plpgsql stable security definer set search_path=public as $$\ndeclare\n v_role")]),
        ('M36b search_path not empty (install check relaxed too)', [("language plpgsql stable security definer set search_path='' as $$\ndeclare\n v_role", "language plpgsql stable security definer set search_path=public as $$\ndeclare\n v_role"), ("if not p.prosecdef or p.provolatile<>'s' or coalesce(array_to_string(p.proconfig,','),'') not like '%search_path=\"\"%' then", "if false then")]),
        ('M37 anon may execute (install check relaxed)', [("revoke all on function public.ringkasan_so_parsial_tutup_shift(uuid,date,integer) from public,anon,service_role;", "grant execute on function public.ringkasan_so_parsial_tutup_shift(uuid,date,integer) to anon;"), ("if has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('service_role',p.oid,'EXECUTE') or not has_function_privilege('authenticated',p.oid,'EXECUTE') then", "if false then")]),
        # --- perbaikan MAJOR-1: laporan dihitung bila tanggal = hari itu ATAU disimpan hari itu (WIB); satu syarat per query, satu baris per laporan ---
        ('M40 totals: only the typed date counts (saved-today laporan with another date hidden)', _tot("l.tanggal=p_tanggal")),
        ('M40b list: only the typed date counts', _lst("l.tanggal=p_tanggal")),
        ('M41 totals: save day taken in UTC instead of Jakarta', _tot("(l.tanggal=p_tanggal or (l.dibuat_at at time zone 'UTC')::date=p_tanggal)")),
        ('M41b list: save day taken in UTC instead of Jakarta', _lst("(l.tanggal=p_tanggal or (l.dibuat_at at time zone 'UTC')::date=p_tanggal)")),
        ('M42 totals: typed date AND save day (instead of OR)', _tot("(l.tanggal=p_tanggal and (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal)")),
        ('M42b list: typed date AND save day (instead of OR)', _lst("(l.tanggal=p_tanggal and (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal)")),
        ('M43 totals: only the save day counts', _tot("(l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal")),
        ('M43b list: only the save day counts', _lst("(l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal")),
        ('M44 totals: every laporan saved ON OR BEFORE the day counts', _tot("(l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date<=p_tanggal)")),
        ('M44b list: every laporan saved ON OR BEFORE the day counts', _lst("(l.tanggal=p_tanggal or (l.dibuat_at at time zone 'Asia/Jakarta')::date<=p_tanggal)")),
        ('M45 totals: laporan meeting BOTH conditions counted twice', [(_JOIN_TOT, _JOIN_TOT.replace("\n  where", "\n  join (values(1),(2)) d(x) on true\n  where").replace(_TG, "((d.x=1 and l.tanggal=p_tanggal) or (d.x=2 and (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal))"))]),
        ('M45b list: laporan meeting BOTH conditions listed twice', [(_JOIN_LST, _JOIN_LST.replace("\n  where", "\n  join (values(1),(2)) d(x) on true\n  where").replace(_TG, "((d.x=1 and l.tanggal=p_tanggal) or (d.x=2 and (l.dibuat_at at time zone 'Asia/Jakarta')::date=p_tanggal))"))]),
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
    check('MUTANTS killed %d / %d' % (killed, total), killed == total and (total >= 40 or only is not None))
    (EVID / 'mutants-detail-tutup-shift.json').write_text(json.dumps(detail, indent=1, ensure_ascii=False))


def run_neighbours(db, a):
    """The #664 laporan suite must give the same result with and without the candidate (candidate adds one read-only function)."""
    fresh(db)
    clone(db, 'wo'); clone(db, 'wi'); apply_cand(db, 'wi')
    res = {}
    for tag in ('wo', 'wi'):
        ok, passes, why = run_suite(db, tag, lap.SUITE)
        res[tag] = (ok, len(passes), why)
    check('NEIGHBOUR so_partial_laporan.sql: without=%s with=%s (same ok and same pass count)' % (res['wo'][:2], res['wi'][:2]), res['wo'][:2] == res['wi'][:2] and res['wi'][0], res)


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
