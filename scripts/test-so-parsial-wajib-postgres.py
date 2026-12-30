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



# ------------------------------------------------------------------ mutants
def rep(old, new, n=1):
    def f(s):
        assert s.count(old) == n, ('anchor count %d != %d' % (s.count(old), n), old[:70])
        return s.replace(old, new)
    return f


def chain(*fs):
    def f(s):
        for g in fs: s = g(s)
        return s
    return f


def _seg(s):
    return (s.index("perform 1 from public.opname_laporan l"), s.index("v_ada:=found;"),
            s.index("v_ada:=exists(select 1 from public.opname_laporan l"), s.index("end if;\n  end if;\n exception when others"))


def pm(path, old, new):
    """Edit a predicate inside ONE of the two laporan queries of so_parsial_wajib_cek: 'lock' (closing, FOR SHARE) or 'exists' (screen)."""
    def f(s):
        a, b, c, d = _seg(s)
        edits = []
        if path in ('lock', 'both'): edits.append((a, b))
        if path in ('exists', 'both'): edits.append((c, d))
        for lo, hi in sorted(edits, reverse=True):
            part = s[lo:hi]; assert part.count(old) == 1, (path, old[:70], part.count(old))
            s = s[:lo] + part.replace(old, new) + s[hi:]
        return s
    return f


P_WH = "l.warehouse_id=any(v_gudang)"
P_ST = "l.status='aktif' and l.batal_at is null"
P_TG = "l.tanggal in(v_dari,v_sampai)"
P_DB = "(l.dibuat_at at time zone 'Asia/Jakarta')::date in(v_dari,v_sampai)"
P_OI = "and exists(select 1 from public.opname_order_items i where i.order_id=l.order_id)"
CONC_ONLY = {'M70 lock removed (FOR SHARE dropped, token kept in a comment)', 'M72 trigger reads without lock (cek(old.id,false), token kept)'}


def mutants():
    """(name, fn(text)->text). Every fn asserts its anchor count. Mutants that remove text the install check requires keep the token in a comment.
    EQUIVALENT (not listed; reason): single removal of l.status='aktif' OR of l.batal_at is null (CHECK opname_laporan_batal_bukti ties them: no row can be status 'aktif' with batal_at set or the reverse),
    removal of the session check `v_uid is null or auth.role()...` (profile lookup + user_can_access_branch refuse the same callers), p.is_active in the role lookup (user_can_access_branch also requires an active profile),
    trigger-only removal of the petshop/open early return (cek returns TIDAK_BERLAKU for those shifts itself; the combined mutant below is killed), deny_admin_online in atur/catat/status (the role list refuses ADMIN_ONLINE anyway),
    isfinite() in atur (infinity fails the range test), id identity check in the audit trigger (id is boolean primary key with check(id): only one value exists)."""
    M = []
    a = M.append
    # --- switch / effective date / shift scope
    a(('M01 switch ignored (NULL berlaku_mulai no longer returns TIDAK_BERLAKU)', rep("if v_mulai is null then return jsonb_build_object('keputusan','TIDAK_BERLAKU','berlaku',false,'aktif',false); end if;", "if false then return jsonb_build_object('keputusan','TIDAK_BERLAKU','berlaku',false,'aktif',false); end if;")))
    a(('M02 effective date ignored (older shifts also gated)', rep(" or v_shift.opened_at<v_mulai then", " then")))
    a(('M03 effective date inverted (only OLDER shifts gated)', rep(" or v_shift.opened_at<v_mulai then", " or v_shift.opened_at>v_mulai then")))
    a(('M04 effective date boundary excluded (opened exactly at berlaku_mulai exempt)', rep(" or v_shift.opened_at<v_mulai then", " or v_shift.opened_at<=v_mulai then")))
    a(('M05 clinic shifts gated (cek)', rep("v_shift.shift_type is distinct from 'petshop' or ", "")))
    a(('M05b clinic shifts gated (cek AND trigger)', chain(rep("v_shift.shift_type is distinct from 'petshop' or ", ""), rep("if old.shift_type is distinct from 'petshop' or old.status is distinct from 'open' then return new; end if;", "if old.status is distinct from 'open' then return new; end if;"))))
    a(('M06 closed shifts evaluated (cek)', rep(" or v_shift.status is distinct from 'open' or v_shift.opened_at<v_mulai then", " or v_shift.opened_at<v_mulai then")))
    a(('M06b closed shifts re-gated (cek AND trigger)', chain(rep(" or v_shift.status is distinct from 'open' or v_shift.opened_at<v_mulai then", " or v_shift.opened_at<v_mulai then"), rep("if old.shift_type is distinct from 'petshop' or old.status is distinct from 'open' then return new; end if;", "if old.shift_type is distinct from 'petshop' then return new; end if;"))))
    # --- what counts as a sale
    a(('M10 voided sales counted', rep("s.shift_id=v_shift.id and s.voided_at is null and ", "s.shift_id=v_shift.id and ")))
    a(('M11 unfinished (pending) checkout counted', rep("(s.payment_plan is null or s.payments_finalized_at is not null)", "true")))
    a(('M12 sales of the whole BRANCH counted instead of the shift', rep("where s.shift_id=v_shift.id and", "where s.branch_id=v_shift.branch_id and")))
    a(('M13 no minimum: every shift needs an SO (no-sales shifts gated)', rep("v_wajib:=v_jual>0 and (v_gagal", "v_wajib:=(v_gagal")))
    # --- which warehouse / branch
    a(('M20 any warehouse type counts (VET SO satisfies petshop)', rep("w.type='RETAIL' and w.is_active", "(w.type='RETAIL' or true) and w.is_active")))
    a(('M21 inactive warehouses counted', rep("w.type='RETAIL' and w.is_active", "w.type='RETAIL'")))
    a(('M22 warehouses of ALL branches counted', rep("where w.branch_id=v_shift.branch_id and w.type='RETAIL'", "where w.type='RETAIL'")))
    a(('M23 branch without RETAIL warehouse is gated (no escape when nothing is countable)', rep("v_wajib:=v_jual>0 and (v_gagal or cardinality(v_gudang)>0) and not v_ada;", "v_wajib:=v_jual>0 and (v_gagal or true) and not v_ada;")))
    a(('M24 an existing SO is ignored (always missing)', rep("and not v_ada;", "and true;")))
    # --- the SO predicates, in BOTH queries (lock = closing, exists = screen)
    for path in ('lock', 'exists'):
        a(('M30-%s warehouse filter removed' % path, pm(path, P_WH, "true")))
        a(('M31-%s cancelled SO counted (status AND batal_at removed, token kept)' % path, pm(path, P_ST, "/* l.status='aktif' */ true")))
        a(('M32-%s typed tanggal ignored' % path, pm(path, P_TG, "true")))
        a(('M33-%s saved-day (dibuat_at) ignored' % path, pm(path, P_DB, "true")))
        a(('M34-%s item-list (partial) requirement removed' % path, pm(path, P_OI, "")))
        a(('M35-%s tanggal: only the OPEN day' % path, pm(path, P_TG, "l.tanggal=v_dari")))
        a(('M36-%s tanggal: only the CLOSE day' % path, pm(path, P_TG, "l.tanggal=v_sampai")))
        a(('M37-%s dibuat_at: only the OPEN day' % path, pm(path, P_DB, "(l.dibuat_at at time zone 'Asia/Jakarta')::date=v_dari")))
        a(('M38-%s dibuat_at: only the CLOSE day' % path, pm(path, P_DB, "(l.dibuat_at at time zone 'Asia/Jakarta')::date=v_sampai")))
        a(('M39-%s every day counts (window removed from tanggal and dibuat_at)' % path, chain(pm(path, P_TG, "true"), pm(path, P_DB, "true"))))
    a(('M40 day taken in UTC: open day', rep("v_dari:=(v_shift.opened_at at time zone 'Asia/Jakarta')::date;", "v_dari:=(v_shift.opened_at at time zone 'UTC')::date;")))
    a(('M41 day taken in UTC: close day', rep("v_sampai:=(now() at time zone 'Asia/Jakarta')::date;", "v_sampai:=(now() at time zone 'UTC')::date;")))
    a(('M42 day taken in UTC: saved day (closing query)', pm('lock', P_DB, "(l.dibuat_at at time zone 'UTC')::date in(v_dari,v_sampai)")))
    a(('M43 day taken in UTC: saved day (screen query)', pm('exists', P_DB, "(l.dibuat_at at time zone 'UTC')::date in(v_dari,v_sampai)")))
    # --- roles / reason
    a(('M50 nobody is exempt (admin list empty)', rep("v_admin:=v_role in('OWNER','ADMIN','ADMIN_UMUM');", "v_admin:=false;")))
    a(('M51 OWNER not exempt', rep("v_admin:=v_role in('OWNER','ADMIN','ADMIN_UMUM');", "v_admin:=v_role in('ADMIN','ADMIN_UMUM');")))
    a(('M52 ADMIN not exempt', rep("v_admin:=v_role in('OWNER','ADMIN','ADMIN_UMUM');", "v_admin:=v_role in('OWNER','ADMIN_UMUM');")))
    a(('M53 ADMIN_UMUM not exempt', rep("v_admin:=v_role in('OWNER','ADMIN','ADMIN_UMUM');", "v_admin:=v_role in('OWNER','ADMIN');")))
    a(('M54 FINANCE exempt', rep("v_admin:=v_role in('OWNER','ADMIN','ADMIN_UMUM');", "v_admin:=v_role in('OWNER','ADMIN','ADMIN_UMUM','FINANCE');")))
    a(('M55 DOCTOR exempt', rep("v_admin:=v_role in('OWNER','ADMIN','ADMIN_UMUM');", "v_admin:=v_role in('OWNER','ADMIN','ADMIN_UMUM','DOCTOR');")))
    a(('M56 admin needs no reason', rep("when v_admin and v_alasan then 'BOLEH_ALASAN' when v_admin then 'ALASAN_WAJIB'", "when v_admin then 'BOLEH_ALASAN' when v_admin then 'ALASAN_WAJIB'")))
    a(('M57 reason not bound to the shift', rep("x.shift_id=v_shift.id and x.actor_id=v_uid", "x.actor_id=v_uid")))
    a(('M58 reason not bound to the actor', rep("x.shift_id=v_shift.id and x.actor_id=v_uid", "x.shift_id=v_shift.id")))
    a(('M59 reason never expires', rep(" and x.dibuat_at>now()-interval '30 minutes'", "")))
    a(('M59b reason valid 10 hours', rep("interval '30 minutes'", "interval '600 minutes'")))
    # --- lookup failure
    a(('M60 lookup failure: kasir treated like admin (no CEK_GAGAL)', rep("  if not v_admin then\n   raise exception 'SO_PARSIAL_CEK_GAGAL: pemeriksaan", "  if false then\n   raise exception 'SO_PARSIAL_CEK_GAGAL: pemeriksaan")))
    a(('M61 lookup failure FAILS OPEN for everyone (no sale, SO assumed)', chain(rep("  if not v_admin then\n   raise exception 'SO_PARSIAL_CEK_GAGAL: pemeriksaan SO parsial hari ini gagal, coba lagi (%)',sqlerrm using errcode='P0001';\n  end if;\n  v_gagal:=true;v_jual:=1;v_ada:=false;", "  v_gagal:=false;v_jual:=0;v_ada:=true;"))))
    a(('M62 lookup failure: admin also refused', rep("  if not v_admin then\n   raise exception 'SO_PARSIAL_CEK_GAGAL: pemeriksaan", "  if true then\n   raise exception 'SO_PARSIAL_CEK_GAGAL: pemeriksaan")))
    a(('M63 lookup failure: admin let through without reason', rep("v_gagal:=true;v_jual:=1;v_ada:=false;", "v_gagal:=true;v_jual:=1;v_ada:=true;")))
    # --- access
    a(('M64 Admin Online not refused by cek (token kept)', rep("perform admin_online_private.deny_admin_online();\n if v_uid is null or coalesce(auth.role(),'')<>'authenticated' then\n  raise exception 'SO_PARSIAL_CEK_GAGAL: sesi", "null; /* admin_online_private.deny_admin_online */\n if v_uid is null or coalesce(auth.role(),'')<>'authenticated' then\n  raise exception 'SO_PARSIAL_CEK_GAGAL: sesi")))
    a(('M65 branch access not checked by cek', rep("v_role is null or not public.user_can_access_branch(v_shift.branch_id) then", "v_role is null then")))
    a(('M66 cek revoke from anon removed + install check relaxed', chain(rep("revoke all on function public.so_parsial_wajib_cek(uuid,boolean) from public,anon,service_role;", "grant execute on function public.so_parsial_wajib_cek(uuid,boolean) to anon;"),
        rep("if has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('service_role',p.oid,'EXECUTE') or not has_function_privilege('authenticated',p.oid,'EXECUTE') then", "if false then"))))
    # --- trigger
    a(('M70 lock removed (FOR SHARE dropped, token kept in a comment)', rep("order by l.id for share of l;", "order by l.id /* for share of l */;")))
    a(('M71 trigger checks every writer (definer closings gated too)', rep("if current_user not in('authenticated','anon') then return new; end if;", "/* current_user not in('authenticated','anon') */ null;")))
    a(('M72 trigger reads without lock (cek(old.id,false), token kept)', rep("v:=public.so_parsial_wajib_cek(old.id,true);", "v:=public.so_parsial_wajib_cek(old.id,false); /* so_parsial_wajib_cek(old.id,true) */")))
    a(('M73 BLOKIR never raised', rep("if v->>'keputusan'='BLOKIR' then", "if false then")))
    a(('M74 ALASAN_WAJIB never raised', rep("if v->>'keputusan'='ALASAN_WAJIB' then", "if false then")))
    a(('M75 refusal sentence changed', rep("SO_PARSIAL_WAJIB: Buat SO parsial hari ini dulu", "SO_PARSIAL_WAJIB: Buat SO dulu")))
    a(('M76 refusal SQLSTATE changed', rep("raise exception 'SO_PARSIAL_WAJIB: Buat SO parsial hari ini dulu' using errcode='42501';", "raise exception 'SO_PARSIAL_WAJIB: Buat SO parsial hari ini dulu' using errcode='P0001';")))
    a(('M77 identity freeze removed', rep("if public.so_parsial_wajib_cek(old.id,false)->>'berlaku'='true' then", "if false then")))
    a(('M78 identity freeze applies even when the rule is OFF/exempt', rep("if public.so_parsial_wajib_cek(old.id,false)->>'berlaku'='true' then", "if true then")))
    a(('M79 freeze ignores opened_at', rep("if new.opened_at is not distinct from old.opened_at and new.branch_id", "if true and new.branch_id")))
    a(('M80 freeze ignores branch_id', rep("and new.branch_id is not distinct from old.branch_id and new.opened_by", "and new.opened_by")))
    a(('M81 freeze ignores opened_by', rep("and new.opened_by is not distinct from old.opened_by\n     and new.shift_type is not distinct from old.shift_type then", "\n     and new.shift_type is not distinct from old.shift_type then")))
    a(('M82 only status "closed" is a closing (other status escapes)', rep(" -- Setiap peralihan KELUAR dari 'open' (bukan hanya 'closed') dianggap menutup shift: status aneh tidak boleh menjadi jalan keluar dari aturan.\n v:=public", " if new.status is distinct from 'closed' then return new; end if;\n v:=public")))
    a(('M83 trigger grant to authenticated + install check relaxed', chain(rep("revoke all on function public.so_parsial_wajib_guard() from public,anon,authenticated,service_role;", "grant execute on function public.so_parsial_wajib_guard() to authenticated;"),
        rep("if has_function_privilege('authenticated',f::regprocedure,'EXECUTE') or has_function_privilege('anon',f::regprocedure,'EXECUTE') or has_function_privilege('service_role',f::regprocedure,'EXECUTE') then\n   raise exception 'SO_WAJIB_CHECK: fungsi internal", "if false then\n   raise exception 'SO_WAJIB_CHECK: fungsi internal"))))
    a(('M84 trigger SECURITY DEFINER + install check relaxed', chain(rep("create function public.so_parsial_wajib_guard() returns trigger\nlanguage plpgsql set search_path='' as $$", "create function public.so_parsial_wajib_guard() returns trigger\nlanguage plpgsql security definer set search_path='' as $$"),
        rep("if p.prosecdef or position('current_user not in", "if false or position('current_user not in"))))
    # --- switch table, audit, immutability
    a(('M90 switch change needs no reason at all', rep("if new.berlaku_mulai is distinct from old.berlaku_mulai and (length", "if false and (length")))
    a(('M91 blank/short reason accepted', rep("(length(btrim(coalesce(new.catatan,'')))<3 or (new.catatan is not distinct", "(false or (new.catatan is not distinct")))
    a(('M92 an OLD reason is accepted again', rep("(new.catatan is not distinct from old.catatan and new.diubah_at is not distinct from old.diubah_at)", "false")))
    a(('M93 switch change not logged', rep("insert into public.so_parsial_wajib_log(actor,actor_role,lama,baru,alasan) values(auth.uid(),v_role,old.berlaku_mulai,new.berlaku_mulai,new.catatan);", "null;")))
    a(('M94 actor not stamped', rep("new.diubah_oleh:=auth.uid();", "new.diubah_oleh:=null;")))
    a(('M95 switch row deletable', rep("if tg_op in ('DELETE','TRUNCATE') then", "if false then")))
    a(('M96 switch DELETE trigger dropped', rep("create trigger so_parsial_wajib_setelan_audit before update or delete on", "create trigger so_parsial_wajib_setelan_audit before update on")))
    a(('M97 switch TRUNCATE trigger dropped', rep("create trigger so_parsial_wajib_setelan_no_truncate before truncate on public.so_parsial_wajib_setelan for each statement execute function public.so_parsial_wajib_setelan_audit();", "select 1;")))
    a(('M98 log UPDATE/DELETE trigger dropped', rep("create trigger so_parsial_wajib_log_kekal before update or delete on public.so_parsial_wajib_log for each row execute function public.so_parsial_wajib_kekal();", "select 1;")))
    a(('M99 log TRUNCATE trigger dropped', rep("create trigger so_parsial_wajib_log_no_truncate before truncate on public.so_parsial_wajib_log for each statement execute function public.so_parsial_wajib_kekal();", "select 1;")))
    a(('M100 pengecualian UPDATE/DELETE trigger dropped', rep("create trigger so_parsial_wajib_pengecualian_kekal before update or delete on public.so_parsial_wajib_pengecualian for each row execute function public.so_parsial_wajib_kekal();", "select 1;")))
    a(('M101 pengecualian TRUNCATE trigger dropped', rep("create trigger so_parsial_wajib_pengecualian_no_truncate before truncate on public.so_parsial_wajib_pengecualian for each statement execute function public.so_parsial_wajib_kekal();", "select 1;")))
    a(('M102 table grant to authenticated on the switch + install check relaxed', chain(rep("revoke all on table public.so_parsial_wajib_setelan from public,anon,authenticated,service_role;", "grant select,update on table public.so_parsial_wajib_setelan to authenticated;"),
        rep("or has_table_privilege('authenticated',f::regclass,'select') or has_table_privilege('anon',f::regclass,'select')\n     or has_table_privilege('authenticated',f::regclass,'insert') or has_table_privilege('authenticated',f::regclass,'update') or has_table_privilege('service_role',f::regclass,'select') then", "then"))))
    a(('M103 seeded ON (berlaku_mulai = now()) + install check relaxed', chain(rep("values(true,null,'Dipasang dalam keadaan MATI')", "values(true,now()-interval '1 day','Dipasang dalam keadaan MATI')"),
        rep("if exists(select 1 from public.so_parsial_wajib_setelan where berlaku_mulai is not null) or", "if false or"))))
    # --- atur
    a(('M110 atur: OWNER refused', rep("if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM') then\n  raise exception 'SO_PARSIAL_ATUR_DITOLAK", "if v_role is null or v_role not in('ADMIN','ADMIN_UMUM') then\n  raise exception 'SO_PARSIAL_ATUR_DITOLAK")))
    a(('M111 atur: ADMIN refused', rep("if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM') then\n  raise exception 'SO_PARSIAL_ATUR_DITOLAK", "if v_role is null or v_role not in('OWNER','ADMIN_UMUM') then\n  raise exception 'SO_PARSIAL_ATUR_DITOLAK")))
    a(('M112 atur: ADMIN_UMUM refused', rep("if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM') then\n  raise exception 'SO_PARSIAL_ATUR_DITOLAK", "if v_role is null or v_role not in('OWNER','ADMIN') then\n  raise exception 'SO_PARSIAL_ATUR_DITOLAK")))
    a(('M113 atur: FINANCE allowed', rep("if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM') then\n  raise exception 'SO_PARSIAL_ATUR_DITOLAK", "if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM','FINANCE') then\n  raise exception 'SO_PARSIAL_ATUR_DITOLAK")))
    a(('M114 atur: reason optional', rep("if length(v_alasan)<3 or length(v_alasan)>500 then raise exception 'SO_PARSIAL_ATUR_DITOLAK", "if false then raise exception 'SO_PARSIAL_ATUR_DITOLAK")))
    a(('M115 atur: past dates accepted', rep("p_berlaku_mulai<now()-interval '1 day' or ", "")))
    a(('M116 atur: far-future dates accepted', rep(" or p_berlaku_mulai>now()+interval '60 days'", "")))
    a(('M117 atur: grant to anon + install check relaxed', chain(rep("revoke all on function public.atur_so_parsial_wajib(timestamptz,text) from public,anon,service_role;", "grant execute on function public.atur_so_parsial_wajib(timestamptz,text) to anon;"),
        rep("if has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('service_role',p.oid,'EXECUTE') or not has_function_privilege('authenticated',p.oid,'EXECUTE') then", "if false then"))))
    # --- catat alasan
    a(('M120 catat: kasir may write a reason', rep("if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM') then\n  raise exception 'SO_PARSIAL_ALASAN_DITOLAK", "if v_role is null then\n  raise exception 'SO_PARSIAL_ALASAN_DITOLAK")))
    a(('M121 catat: reason may be short', rep("if length(v_alasan)<10 or length(v_alasan)>500 then", "if length(v_alasan)>500 then")))
    a(('M122 catat: reason may be huge', rep("if length(v_alasan)<10 or length(v_alasan)>500 then", "if length(v_alasan)<10 then")))
    a(('M123 catat: writes a row even when no reason is needed', rep("if v_cek->>'keputusan' not in('ALASAN_WAJIB','BOLEH_ALASAN') then", "if false then")))
    a(('M124 status: kasir may read the switch', rep("if v_role is null or v_role not in('OWNER','ADMIN','ADMIN_UMUM') then raise exception 'Akses ditolak'", "if v_role is null then raise exception 'Akses ditolak'")))
    return M


def run_mutations(db, a):
    import concurrent.futures as cf
    fresh(db); base = cand_text()
    clone(db, 'ctl'); apply_cand(db, 'ctl', base)
    ok, passes, why = run_suite(db, 'ctl', SUITE)
    check('CONTROL: unmutated candidate passes the suite (%d assertions)' % len(passes), ok, why)
    want = len(passes); only = os.environ.get('SW_ONLY', '').split(',') if os.environ.get('SW_ONLY') else None
    todo = [(n, f) for n, f in mutants() if not only or any(n.startswith(o) for o in only)]
    detail = {}

    def one(i, nf):
        name, f = nf; dbn = 'mut%d' % (i % 2)
        try: mutated = f(base)
        except AssertionError as e: return name, dict(killed=False, how='ANCHOR', why=str(e)[:200])
        if mutated == base: return name, dict(killed=False, how='NOCHANGE', why='')
        clone(db, dbn)
        try: apply_cand(db, dbn, mutated)
        except RuntimeError as e: return name, dict(killed=True, how='apply-fails', why=str(e)[:160].replace('\n', ' '))
        ok, passes, why = run_suite(db, dbn, SUITE)
        dead = not ok or len(passes) < want
        if not dead and name in CONC_ONLY:
            dead = not conc_core(db, dbn, quiet=True)
            return name, dict(killed=dead, how='conc' if dead else 'SURVIVED', why='')
        return name, dict(killed=dead, how='suite' if dead else 'SURVIVED', why=why[:160])
    # two clones in flight at once (the suite itself is single-session); clone names alternate so the two workers never share a database
    for k in range(0, len(todo), 2):
        with cf.ThreadPoolExecutor(2) as ex:
            futs = [ex.submit(one, k + j, todo[k + j]) for j in range(min(2, len(todo) - k))]
            for fu in futs:
                name, d = fu.result(); detail[name] = d
                check('MUTANT %s -> %s' % (name, ('KILLED (%s) %s' % (d['how'], d['why'][:90])) if d['killed'] else 'NOT KILLED (%s) %s' % (d['how'], d['why'])), d['killed'], d)
    killed = sum(1 for d in detail.values() if d['killed'])
    check('MUTANTS killed %d / %d' % (killed, len(detail)), killed == len(detail) and (len(detail) >= 40 or only is not None))
    (EVID / 'mutants-detail.json').write_text(json.dumps(detail, indent=1, ensure_ascii=False))


# ------------------------------------------------------------------ concurrency (real sessions, committed fixture)
OWNER_ID = 'c8100000-0000-4000-8000-000000000001'
KAS = lambda i: 'c8100000-0000-4000-8000-0000000000%02d' % (10 + i)
SB = lambda i: 'c8600000-0000-4000-8000-0000000000%02d' % i
CONC_FIX = r"""
insert into auth.users(id,raw_user_meta_data) select ('c8100000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,jsonb_build_object('full_name','CW user '||n) from generate_series(1,15) n;
update profiles set role='OWNER',is_active=true where id='c8100000-0000-4000-8000-000000000001';
update profiles set role='STAFF',is_active=true where id in('c8100000-0000-4000-8000-000000000011','c8100000-0000-4000-8000-000000000012','c8100000-0000-4000-8000-000000000013','c8100000-0000-4000-8000-000000000014');
insert into role_capabilities(role,all_branches,create_accounts) values('STAFF',false,false) on conflict(role) do update set all_branches=false;
do $$declare i int;b uuid;w uuid;it uuid;o uuid;begin
 for i in 1..4 loop
  b:=('c8200000-0000-4000-8000-00000000000'||i)::uuid;w:=('c8300000-0000-4000-8000-00000000000'||i)::uuid;it:=('c8400000-0000-4000-8000-00000000000'||i)::uuid;o:=('c8500000-0000-4000-8000-00000000000'||i)::uuid;
  insert into branches(id,code,name,type) values(b,'CW'||i,'CW cabang '||i,'PETSHOP');
  insert into warehouses(id,branch_id,code,name,type) values(w,b,'CWW'||i,'CW gudang '||i,'RETAIL');
  insert into user_branches(user_id,branch_id) values(('c8100000-0000-4000-8000-0000000000'||(10+i))::uuid,b),('c8100000-0000-4000-8000-000000000001'::uuid,b);
  insert into items(id,code,name,unit,item_type,buy_price,sell_price) values(it,'CW-'||i,'Barang CW '||i,'PCS','Persediaan',100,1000);
  perform public.stock_in_fifo(w,it,10,100,'fixture','FXCW'||i,current_date-5,null);
  update public.stock_moves set created_at=now()-interval '10 days' where item_id=it and source='fixture';
  insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values(o,'OPO.CW.'||i,w,'Penghitung fiktif',now()-interval '2 days');
  insert into opname_order_items(order_id,item_id) values(o,it);
  insert into cashier_shifts(id,branch_id,opened_by,shift_type,status,opened_at,opening_balance) values(('c8600000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,b,('c8100000-0000-4000-8000-0000000000'||(10+i))::uuid,'petshop','open',now(),10000);
  perform set_config('session_replication_role','replica',true);
  insert into public.sales(branch_id,no_struk,subtotal,discount,total,metode_bayar,bayar,kembali,cashier_id,shift_id) values(b,'CW.S.'||i,5000,0,5000,'Tunai',5000,0,'c8100000-0000-4000-8000-000000000001'::uuid,('c8600000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid);
  perform set_config('session_replication_role','origin',true);
 end loop;
end$$;
select set_config('request.jwt.claim.sub','c8100000-0000-4000-8000-000000000001',false);select set_config('request.jwt.claims','{"role":"authenticated"}',false);
select public.simpan_opname_laporan('c8500000-0000-4000-8000-000000000001',(now() at time zone 'Asia/Jakarta')::date,'{"c8400000-0000-4000-8000-000000000001":9}'::jsonb) is not null;
select public.simpan_opname_laporan('c8500000-0000-4000-8000-000000000002',(now() at time zone 'Asia/Jakarta')::date,'{"c8400000-0000-4000-8000-000000000002":9}'::jsonb) is not null;
select public.simpan_opname_laporan('c8500000-0000-4000-8000-000000000003',(now() at time zone 'Asia/Jakarta')::date,'{"c8400000-0000-4000-8000-000000000003":9}'::jsonb) is not null;
select public.simpan_opname_laporan('c8500000-0000-4000-8000-000000000004',(now() at time zone 'Asia/Jakarta')::date,'{"c8400000-0000-4000-8000-000000000004":9}'::jsonb) is not null;
update public.so_parsial_wajib_setelan set berlaku_mulai=now()-interval '1 hour',catatan='konkurensi: sakelar dinyalakan';
"""


def _as(uid): return "select set_config('request.jwt.claim.sub','%s',false);select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false);set role authenticated;" % uid
def _close(shift, label=''):
    return "/* %s */ with u as (update public.cashier_shifts set status='closed',closed_at=now(),closing_balance=0,expected_cash=0,selisih=0,closing_breakdown='{}'::jsonb where id='%s' and status='open' returning 1) select 'closed='||count(*) from u;" % (label, shift)


def conc_core(db, dbn, quiet=False):
    """Build a committed fixture in `dbn`, run the three races. Returns True when every race behaves as designed."""
    rc, out, err = raw(db, CONC_FIX, dbn); assert rc == 0, err[-600:]
    lap = lambda i: q1(db, dbn, "select id from public.opname_laporan where order_id='c8500000-0000-4000-8000-00000000000%d'" % i)
    sst = lambda i: q1(db, dbn, "select status from public.cashier_shifts where id='%s'" % SB(i))
    lst = lambda i: q1(db, dbn, "select status from public.opname_laporan where id='%s'" % lap(i))
    res = []
    # 1. kasir closes (holds the transaction), Owner cancels the SO at the same time: the cancel WAITS for the closing transaction (FOR SHARE), the close succeeds
    A = Sess(db, dbn, _as(KAS(1)) + "begin; " + _close(SB(1)) + " /* conc-hold1 */ select pg_sleep(2.5); commit;")
    s1 = sleeping(db, dbn, 'conc-hold1')
    B = Sess(db, dbn, _as(OWNER_ID) + "/* conc-batal1 */ select (public.batalkan_opname_laporan('%s','uji batal bersamaan dengan tutup shift')->>'status');" % lap(1))
    w1 = waiting(db, dbn, 'conc-batal1')
    ra, rb = A.done(), B.done()
    res.append(('CONC 1 cancel of the SO waits for a closing transaction that counted it; close succeeds, cancel completes afterwards', s1 and w1 and ra[0] == 0 and 'closed=1' in ra[1] and rb[0] == 0 and sst(1) == 'closed' and lst(1) == 'batal', (s1, w1, ra[2][-120:], rb[2][-120:], sst(1), lst(1))))
    # 2. Owner cancels the only SO (holds the transaction), kasir closes at the same time: the close WAITS, then sees the SO cancelled and is refused
    A = Sess(db, dbn, _as(OWNER_ID) + "begin; select (public.batalkan_opname_laporan('%s','uji batal lalu kasir menutup')->>'status'); /* conc-hold2 */ select pg_sleep(2.5); commit;" % lap(2))
    s2 = sleeping(db, dbn, 'conc-hold2')
    B = Sess(db, dbn, _as(KAS(2)) + _close(SB(2), 'conc-close2'))
    w2 = waiting(db, dbn, 'conc-close2')
    ra, rb = A.done(), B.done()
    res.append(('CONC 2 close waits for the uncommitted cancel of the only SO, then is refused with SO_PARSIAL_WAJIB; shift stays open', s2 and w2 and ra[0] == 0 and rb[0] != 0 and 'SO_PARSIAL_WAJIB: Buat SO parsial hari ini dulu' in rb[2] and sst(2) == 'open' and lst(2) == 'batal', (s2, w2, ra[2][-120:], rb[2][-160:], sst(2), lst(2))))
    # 3. two concurrent closes of the same shift (SO valid): exactly one closes it, the other updates 0 rows, no error
    A = Sess(db, dbn, _as(KAS(3)) + "begin; " + _close(SB(3)) + " /* conc-hold3 */ select pg_sleep(2.0); commit;")
    s3 = sleeping(db, dbn, 'conc-hold3')
    B = Sess(db, dbn, _as(KAS(3)) + _close(SB(3), 'conc-close3'))
    w3 = waiting(db, dbn, 'conc-close3')
    ra, rb = A.done(), B.done()
    n = sorted([ra[1].strip().splitlines()[-1] if ra[1].strip() else '', rb[1].strip().splitlines()[-1] if rb[1].strip() else ''])
    res.append(('CONC 3 two concurrent closes of one shift: one closes (closed=1), the other updates 0 rows (closed=0) without error', s3 and w3 and ra[0] == 0 and rb[0] == 0 and n == ['closed=0', 'closed=1'] and sst(3) == 'closed', (s3, w3, n, ra[2][-100:], rb[2][-100:])))
    # 4. a close with NO SO anywhere is refused even when another transaction is idle in between (no stale decision): branch 4 has an SO; cancel first (committed), then close
    rc4, o4, e4 = raw(db, _as(OWNER_ID) + "select (public.batalkan_opname_laporan('%s','uji batal sebelum tutup')->>'status');" % lap(4), dbn)
    rb4 = Sess(db, dbn, _as(KAS(4)) + _close(SB(4))).done()
    res.append(('CONC 4 cancel committed BEFORE the close: refused (decision read at closing time, not cached)', rc4 == 0 and rb4[0] != 0 and 'SO_PARSIAL_WAJIB' in rb4[2] and sst(4) == 'open', (rc4, rb4[2][-120:], sst(4))))
    ok_all = all(r[1] for r in res)
    if not quiet:
        for name, ok, detail in res: check(name, ok, detail)
    return ok_all


def run_conc(db, a):
    fresh(db)
    clone(db, 'conc'); apply_cand(db, 'conc')
    conc_core(db, 'conc')


# ------------------------------------------------------------------ differential: switch OFF = old behaviour, byte for byte
def _diff_sql(on):
    t = (TESTS / SUITE).read_text()
    head = t[:t.index('-- ═════════ A. BAWAAN MATI')]
    sw = "select pg_temp.try_($q$select set_config('session_replication_role','replica',true)$q$);select pg_temp.try_($q$update public.so_parsial_wajib_setelan set berlaku_mulai=now()-interval '1 hour',catatan='diff'$q$);select set_config('session_replication_role','origin',true);\n" if on else ''
    body = ''.join("select 'D|%02d|'||pg_temp.close_try(%d,pg_temp.sh(%d));\n" % (n, n, n) for n in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26))
    return head + sw + body + "rollback;\n"


def _diff_run(db, dbn, on):
    rc, out, err = raw(db, _diff_sql(on), dbn)
    assert rc == 0, err[-500:]
    return {l.split('|')[1]: l.split('|', 2)[2] for l in out.splitlines() if l.startswith('D|')}


def run_diff(db, a):
    fresh(db)
    clone(db, 'dbase'); clone(db, 'doff'); clone(db, 'don'); apply_cand(db, 'doff'); apply_cand(db, 'don')
    base = _diff_run(db, 'dbase', False); off = _diff_run(db, 'doff', False); on = _diff_run(db, 'don', True)
    check('DIFF OFF: %d close outcomes identical on the chain WITHOUT and WITH the candidate (switch OFF = old behaviour byte for byte; %d distinct outcomes)' % (len(base), len(set(base.values()))), base == off and len(base) == 24, {k: (base[k], off.get(k)) for k in base if base[k] != off.get(k)})
    changed = sorted(k for k in base if base[k] != on[k])
    expected = ['01', '02', '03', '04', '05', '06', '07', '18', '20', '21', '22', '23', '25', '26']  # every non-exempt petshop shift that has a sale and no SO today (retail warehouse present)
    adm = ('01', '05', '06', '23')  # owner, admin, admin umum, admin 2
    check('DIFF ON: ONLY the %d petshop shifts that have a sale and no SO differ from the old behaviour (%s); every other outcome (no-sale, void-only, online, pending, exempt-old, clinic, no retail warehouse) is identical' % (len(expected), ','.join(changed)), changed == expected, {k: (base[k][:50], on[k][:70]) for k in changed})
    check('DIFF ON: the differing outcomes are exactly SO_PARSIAL_WAJIB for kasir/finance/dokter and SO_PARSIAL_ALASAN_WAJIB for owner/admin/admin umum',
          all(('SO_PARSIAL_ALASAN_WAJIB' in on[k]) == (k in adm) and ('SO_PARSIAL_WAJIB:' in on[k]) == (k not in adm) for k in expected), {k: on[k][:80] for k in expected})
    (EVID / 'diff-matrix.json').write_text(json.dumps(dict(base=base, off=off, on=on), indent=1, ensure_ascii=False))


# ------------------------------------------------------------------ neighbours: old suites that close shifts / touch SO, with vs without the candidate (switch OFF)
NEIGH_SQL = ['so_partial_laporan.sql', 'so_parsial_tutup_shift.sql', 'so_parsial_rupiah_admin.sql', 'pos_split_payments.sql', 'posted_sale_cancellations.sql', 'rekap_setoran.sql', 'rekap_setoran_fix.sql',
             'rekap_setoran_regresi.sql', 'backdate_petshop.sql', 'mitigasi_petshop.sql', 'batalkan_penerimaan_petshop.sql', 'pos_payment_method_corrections.sql', 'expense_correction_after_shift.sql']


def run_neighbours(db, a):
    fresh(db)
    clone(db, 'nwo'); clone(db, 'nwi'); apply_cand(db, 'nwi')
    for name in NEIGH_SQL:
        if not (TESTS / name).exists(): continue
        res = {}
        for tag in ('nwo', 'nwi'):
            clone(db, 'nx_' + tag, template=tag)
            rc, out, err = raw(db, (TESTS / name).read_text(), 'nx_' + tag)
            res[tag] = (rc, len([l for l in err.splitlines() if l.startswith('ERROR')]), len([l for l in err.splitlines() if 'BP_PASS ' in l]), (err.strip().splitlines() or [''])[-1][:120])
        same = res['nwo'][:3] == res['nwi'][:3]
        check('NEIGHBOUR %s: without (rc=%s errors=%s pass=%s) with (rc=%s errors=%s pass=%s)%s' % (name, *res['nwo'][:3], *res['nwi'][:3], '' if res['nwo'][0] == 0 else '  [suite already fails on the base chain: harness limit, compared anyway]'), same, res)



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
