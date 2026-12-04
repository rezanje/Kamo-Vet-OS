#!/usr/bin/env python3
"""SELISIH LANGSUNG SO (migrasi *_so_selisih_langsung.sql): fungsi baca opname_selisih_langsung(order).
Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-so-selisih-langsung-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations | --perf | --conc | --neighbours | --crosscheck]
  (default)     chain + candidate: SQL suite supabase/tests/so_selisih_langsung.sql (incl. 600 random cases compared with REAL posting), identity (exactly ONE new
                function, NO existing function/trigger/policy/column/constraint/index changed; post_opname_atomic/stock_out_fifo/opname_surplus_cost byte-identical),
                second application fails closed, ROLLBACK proof, Admin Online fence checks.
  --baseline    chain WITHOUT the candidate: the suite FAILS (RED).
  --mutations   every mutant of the candidate in a cloned database must be killed by the suite (structural kills are named).
  --perf        3000 counted lines (+1500 uncounted): panel in < 2 s as role authenticated; panel == posting totals on the same data; no writes.
  --conc        panel runs while a sale / a posting holds the stock rows: panel never waits for a row lock and never blocks the writers.
  --crosscheck  chain + tambal-pagar + laporan-saja migrations (worktree, or git ref SL_LAPORAN_REF): panel == opname_laporan_hitung on SL_XCASES (300) random cases; negative controls
                (valuation mutants) must turn it red. Keep the two valuation copies in sync: run this whenever either one changes.
  --neighbours  existing opname suites on a pristine origin/main worktree (SL_BASE_TREE) vs this worktree; differences are listed, never hidden.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`.
"""
from pathlib import Path
import argparse, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bpbase', ROOT / 'scripts/test-batalkan-penerimaan-petshop-postgres.py')
bp = importlib.util.module_from_spec(spec); sys.modules['bpbase'] = bp; spec.loader.exec_module(bp)
MIGRATIONS, TESTS = bp.MIGRATIONS, bp.TESTS
_found = sorted(MIGRATIONS.glob('*_so_selisih_langsung.sql')) or sorted((ROOT / 'supabase/candidates').glob('*_so_selisih_langsung.sql'))
CANDFILE = _found[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'so_selisih_langsung.sql'
EVID = Path(os.environ.get('SL_EVIDENCE', '/opt/data/kamo-cost-missing-evidence/ship-so-selisih-langsung'))
check, raw, clone, run_suite, apply = bp.check, bp.raw, bp.clone, bp.run_suite, bp.apply
NativePostgres, RESULTS = bp.NativePostgres, bp.RESULTS
Sess, waiting, sleeping, q1 = bp.Sess, bp.waiting, bp.sleeping, bp.q1
FN = 'public.opname_selisih_langsung(uuid)'

PRELUDE = ("alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;\n"
           "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;\n")
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008','740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;\n")
DATA_FIX_KEYS = ('koreksi_saldo_awal_fb', 'ralat_saldo_awal', 'sambung_jurnal_pengeluaran', 'saldo_awal_kas_toko_ke_cabang')
SKIPPED = []


class Hook:
    def __init__(self, db): self.db = db
    def __getattr__(self, k): return getattr(self.db, k)

    def sql(self, source):
        if source.startswith('begin;\n-- Kategori pengeluaran rinci'): source = SEED + source
        if any(t in source for t in DATA_FIX):
            try: return self.db.sql(source)
            except RuntimeError as e:
                SKIPPED.append(str(e)[:80]); return ''
        return self.db.sql(source)


DATA_FIX = [f.read_text() for f in MIGRATIONS.glob('*.sql') if any(k in f.name for k in DATA_FIX_KEYS)]


def build_chain(db, exclude=(), extra=()):
    """Chain = every migration numbered BEFORE the candidate (+ `extra` [(name, text)] for --crosscheck). Later-numbered stacked migrations are never applied
    below the candidate: they may need it (fail-closed preconditions), and the candidate is the newest of the chain it proves."""
    tmp = Path(tempfile.mkdtemp(prefix='slchain.', dir='/opt/data'))
    try:
        (tmp / 'supabase/migrations').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
        for f in MIGRATIONS.glob('*.sql'):
            if f.name < CAND and f.name not in exclude and f.name not in dict(extra):
                (tmp / 'supabase/migrations' / f.name).symlink_to(f)
        for name, text in extra: (tmp / 'supabase/migrations' / name).write_text(text)
        old = bp.fixture.ROOT
        bp.fixture.ROOT = tmp
        try:
            bp.fixture.DisposablePostgres.bootstrap(Hook(db))
        finally:
            bp.fixture.ROOT = old
    finally:
        for f in (tmp / 'supabase/migrations').glob('*'): f.unlink()
        (tmp / 'supabase/migrations').rmdir()
        for f in (tmp / 'supabase/tests/fixtures').glob('*'): f.unlink()
        (tmp / 'supabase/tests/fixtures').rmdir(); (tmp / 'supabase/tests').rmdir(); (tmp / 'supabase').rmdir(); tmp.rmdir()


def fresh(db, extra=()):
    build_chain(db, extra=extra)
    os.environ.pop('PGDATABASE', None)
    db.sql('create database tpl_base template postgres')


def cand_text(): return CANDFILE.read_text()


def apply_cand(db, name, text=None):
    apply(db, name, PRELUDE + (text if text is not None else cand_text()), later=False)


def suite_text(sections='all', rcases=None, xcases=None):
    pre = "select set_config('so.sections','%s',false);\n" % sections
    if rcases: pre += "select set_config('so.rcases','%s',false);\n" % rcases
    if xcases: pre += "select set_config('so.xcases','%s',false);\n" % xcases
    return pre + (TESTS / SUITE).read_text()


def run_sql_suite(db, dbname, sections='all', rcases=None, xcases=None):
    return run_suite(db, dbname, text=suite_text(sections, rcases, xcases))


FN_Q = ("select p.oid::regprocedure::text||'|'||md5(pg_get_functiondef(p.oid))||'|'||p.prosecdef::text||'|'||coalesce(p.proconfig::text,'')||'|'||p.proowner::regrole::text||'|'||coalesce(p.proacl::text,'') "
        "from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind in ('f','p') order by 1")
TRG_Q = ("select tg.tgrelid::regclass::text||'.'||tg.tgname||'|'||md5(pg_get_triggerdef(tg.oid)) from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace "
         "where not tg.tgisinternal and n.nspname in ('public','clinic_private') order by 1")
POL_Q = "select pol.polrelid::regclass::text||'.'||pol.polname||'|'||md5(coalesce(pg_get_expr(pol.polqual,pol.polrelid),'')||coalesce(pg_get_expr(pol.polwithcheck,pol.polrelid),'')||pol.polcmd::text) from pg_policy pol order by 1"
COL_Q = "select table_schema||'.'||table_name||'.'||column_name||'|'||data_type||coalesce(column_default,'')||is_nullable from information_schema.columns where table_schema in ('public','clinic_private') order by 1"
CON_Q = "select conrelid::regclass::text||'.'||conname||'|'||md5(pg_get_constraintdef(oid)) from pg_constraint where connamespace in ('public'::regnamespace) order by 1"
IDX_Q = "select schemaname||'.'||indexname||'|'||md5(indexdef) from pg_indexes where schemaname in ('public','clinic_private') order by 1"
REL_Q = "select c.oid::regclass::text||'|'||c.relkind::text||'|'||c.relrowsecurity::text||'|'||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','clinic_private') order by 1"


def digest(db, dbname, q):
    rc, out, err = raw(db, q, dbname); assert rc == 0, err
    d = {}
    for l in out.splitlines():
        k, rest = l.split('|', 1); d[k] = rest
    return d


def norm(k): return k[7:] if k.startswith('public.') else k


ROLLBACK = ("-- ROLLBACK SELISIH LANGSUNG SO: hapus fungsi baca. Tidak ada data/tabel/trigger yang diubah migrasi ini.\n"
            "-- Jalankan dalam SATU transaksi (begin; ...; commit;). Efek: panel selisih langsung tidak tersedia (aplikasi menampilkan 'belum tersedia').\n"
            "set local lock_timeout = '10s';\n"
            "drop function if exists public.opname_selisih_langsung(uuid);\n"
            "do $rb$ begin\n if to_regprocedure('public.opname_selisih_langsung(uuid)') is not null then raise exception 'SO_SELISIH_ROLLBACK: fungsi masih ada'; end if;\nend $rb$;\n")


def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in digest(db, 'before', FN_Q).items()}
    b = {n: digest(db, 'before', q) for n, q in dict(trg=TRG_Q, pol=POL_Q, col=COL_Q, con=CON_Q, idx=IDX_Q, rel=REL_Q).items()}
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in digest(db, 'cand', FN_Q).items()}
    changed = sorted(k for k in before if k in after and before[k] != after[k])
    new = sorted(k for k in after if k not in before)
    gone = sorted(k for k in before if k not in after)
    check('IDENTITY: NO existing function changed (definition + definer + config + owner + ACL digest), none removed', not changed and not gone, (changed, gone))
    check('IDENTITY: the only new function is opname_selisih_langsung(uuid)', new == ['opname_selisih_langsung(uuid)'], new)
    check('IDENTITY: post_opname_atomic / stock_out_fifo / stock_in_fifo / opname_surplus_cost / issue_stock_document_recorded / opname_posting_journal / opname_posting_access / inventory_effective_unit_cost / read_opname_price_report byte-identical',
          all(k in after and before[k] == after[k] for k in before if re.match(r'(post_opname_atomic|stock_out_fifo|stock_in_fifo|opname_surplus_cost|issue_stock_document_recorded|opname_posting_journal|opname_posting_access|inventory_effective_unit_cost|inventory_is_average|read_opname_price_report|opname_partial_fence|capture_opname_price_report)\(', k)) and any(k.startswith('post_opname_atomic') for k in before), None)
    a_ = {n: digest(db, 'cand', q) for n, q in dict(trg=TRG_Q, pol=POL_Q, col=COL_Q, con=CON_Q, idx=IDX_Q, rel=REL_Q).items()}
    check('IDENTITY: triggers, policies, columns, constraints, indexes, relations (RLS + table ACL) identical to the chain without the candidate', a_ == b, [n for n in b if a_[n] != b[n]])
    ok, passes, why = run_sql_suite(db, 'cand', 'all', os.environ.get('SL_RCASES', '600'))
    check('SQL suite %s GREEN: %d assertions passed (>= 100 required)' % (SUITE, len(passes)), ok and len(passes) >= 100, why or 'passes=%d; %s' % (len(passes), ' || '.join(x[:260] for x in passes if x.startswith('R '))))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError as e:
        twice = 'SO_SELISIH_SOURCE_CHANGED' in str(e)
    check('second application of the migration fails closed (precondition: already installed)', twice)
    clone(db, 'rb'); apply_cand(db, 'rb')
    (EVID / 'ROLLBACK.sql').write_text('begin;\n' + ROLLBACK + 'commit;\n')
    apply(db, 'rb', ROLLBACK, later=False)
    r_fn = {norm(k): v for k, v in digest(db, 'rb', FN_Q).items()}
    check('ROLLBACK native: every function digest (definition + ACL + config + owner) equals the pre-candidate chain', r_fn == before, [k for k in set(r_fn) | set(before) if r_fn.get(k) != before.get(k)][:8])
    check('ROLLBACK native: triggers, policies, columns, constraints, indexes, relations equal the pre-candidate chain', all(digest(db, 'rb', q) == b[n] for n, q in dict(trg=TRG_Q, pol=POL_Q, col=COL_Q, con=CON_Q, idx=IDX_Q, rel=REL_Q).items()), None)
    rc, out, err = raw(db, "select guard_all||'/'||fence_all from (select admin_online_private.guard_all() guard_all, admin_online_private.fence_all() fence_all) x", 'cand')
    check('Admin Online: guard_all()/fence_all() on the candidate chain add nothing (0/0)', out.strip() == '0/0', out + err[-200:])
    rc, out, err = raw(db, "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prokind='f' and p.prosecdef and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute') and p.prosrc !~ 'admin_online_private\\.deny_admin_online' and p.proname<>'post_online_order' and p.proname not like 'admin\\_online\\_%' and not exists (select 1 from pg_depend d join pg_policy pol on d.classid='pg_policy'::regclass and d.objid=pol.oid where d.refclassid='pg_proc'::regclass and d.refobjid=p.oid)", 'cand')
    check('Admin Online: no client-callable SECURITY DEFINER function lacks deny_admin_online (the new reader has it)', out.strip() == '0', out)
    hits = subprocess.run(['grep', '-rIl', '-E', 'opname_selisih_langsung', 'src', 'scripts', 'supabase/migrations'], cwd=ROOT, capture_output=True, text=True).stdout.split()
    check('SURVEY: callers of opname_selisih_langsung are only the app wiring, the candidate and its runner (no other SQL uses it yet)', all(h.endswith(CAND) or h.endswith('test-so-selisih-langsung-postgres.py') or h.startswith('src/') for h in hits), hits)


def run_baseline(db, a):
    fresh(db)
    clone(db, 'red')
    rc, out, err = raw(db, suite_text('all', '40'), 'red')
    passes = [l for l in err.splitlines() if 'BP_PASS ' in l]; fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    check('RED: suite fails at the baseline (%d failed assertions, %d regression assertions that hold on the old chain too)' % (len(fails), len(passes)), rc != 0 and len(fails) >= 60, (rc, len(fails)))
    key = ['EQ A1', 'A1 FEFO', 'C1 OWNER boleh', 'C1 FINANCE cabang itu', 'D1 prasyarat', 'E1 SO sudah Selesai', 'B1 kurang tanpa harga', 'R acak', 'H1 setiap baris']
    check('RED: the core assertions fail on the old chain (function missing)', all(any(f.startswith(k) for f in fails) for k in key), [k for k in key if not any(f.startswith(k) for f in fails)])
    rc, out, err = raw(db, "select to_regprocedure('%s') is null" % FN, 'red')
    check('RED: the function does not exist on the chain without the candidate', out.strip() == 't', out)


# ------------------------------------------------------------------ cross-check with the "laporan saja" valuation copy
def sibling_migrations():
    """The two stacked migrations that must be in the chain for opname_laporan_hitung: tambal pagar + laporan saja. Taken from this worktree when merged to main, else from SL_LAPORAN_REF (git)."""
    out = []
    ref = os.environ.get('SL_LAPORAN_REF', 'origin/feat/so-partial-laporan')
    for suffix in ('_so_pagar_tambal.sql', '_so_partial_laporan.sql'):
        here = sorted(MIGRATIONS.glob('*' + suffix))
        if here:
            out.append((here[0].name, here[0].read_text(), 'worktree')); continue
        names = subprocess.run(['git', 'ls-tree', '--name-only', ref, 'supabase/migrations/'], cwd=ROOT, capture_output=True, text=True).stdout.split()
        hit = [n for n in names if n.endswith(suffix)]
        if hit:
            out.append((Path(hit[0]).name, subprocess.run(['git', 'show', ref + ':' + hit[0]], cwd=ROOT, capture_output=True, text=True).stdout, ref))
    return out


def run_crosscheck(db, a):
    """PERMANENT sync test between the two copies of the HPP valuation rule: opname_selisih_langsung (this PR) and opname_laporan_hitung (PR 'SO sebagian laporan saja').
    Same random scenarios as section R; every counted row must match value by value (selisih, HPP per unit, HPP total, sell price/value, sold/received since lock, empty-HPP flag)."""
    import hashlib
    sib = sibling_migrations()
    check('CROSSCHECK prerequisite: tambal-pagar + laporan-saja migrations found (worktree or %s)' % os.environ.get('SL_LAPORAN_REF', 'origin/feat/so-partial-laporan'), len(sib) == 2 and all(t for _, t, _ in sib) and all(n < CAND for n, _, _ in sib), [(n, w) for n, _, w in sib])
    if len(sib) != 2: return
    for n, t, w in sib: check('CROSSCHECK input %s from %s md5=%s' % (n, w, hashlib.md5(t.encode()).hexdigest()), True)
    fresh(db, extra=[(n, t) for n, t, _ in sib])
    rc, out, err = raw(db, "select to_regprocedure('public.opname_laporan_hitung(uuid,jsonb)') is not null", 'tpl_base')
    check('CROSSCHECK: opname_laporan_hitung exists in the chain', out.strip() == 't', out + err[-200:])
    xn = os.environ.get('SL_XCASES', '300')
    clone(db, 'cand'); apply_cand(db, 'cand')
    ok, passes, why = run_sql_suite(db, 'cand', 'X', None, xn)
    if not ok:
        rc, out, err = raw(db, suite_text('X', None, xn), 'cand')
        why = ' | '.join(re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l)[:1500]
    check('CROSSCHECK GREEN: panel == opname_laporan_hitung on %s random cases (%d assertions)' % (xn, len(passes)), ok and len(passes) >= 3, why or passes[:3])
    # negative controls: valuation drift in EITHER direction must turn the cross-check red
    base = cand_text()
    for name, edits in [m for m in mutants() if m[0][:3] in ('M12', 'M19', 'M24', 'M63')]:
        mutated = base
        for o, n in edits: mutated = mutated.replace(o, n)
        clone(db, 'mut'); apply_cand(db, 'mut', mutated)
        ok, passes, why = run_sql_suite(db, 'mut', 'X', None, xn)
        check('CROSSCHECK negative control %s -> cross-check turns RED' % name, not ok, why[:100])


# ------------------------------------------------------------------ mutants
def mutants():
    """(name, [(old, new), ...], kind) - each old must occur exactly once in the migration text. kind: 'suite' (killed by an assertion)."""
    NEUT_VOL = [("p.provolatile='s' and p.prosecdef and", "p.prosecdef and")]
    def vol(extra=None):
        return [("language plpgsql stable security definer", "language plpgsql security definer")] + NEUT_VOL + (extra or [])
    return [
        ('M01 deny_admin_online call removed (comment keeps the install-check token; role gate also refuses Admin Online -> structural kill)', [(" perform admin_online_private.deny_admin_online();\n select p.role::text", " -- admin_online_private.deny_admin_online removed\n select p.role::text")]),
        ('M02 role gate also admits ADMIN', [("if v_role is null or v_role not in ('OWNER','FINANCE') then", "if v_role is null or v_role not in ('OWNER','FINANCE','ADMIN') then")]),
        ('M03 FINANCE refused (only OWNER)', [("if v_role is null or v_role not in ('OWNER','FINANCE') then", "if v_role is null or v_role <> 'OWNER' /* 'OWNER','FINANCE' */ then")]),
        ('M04 laporan-module rule removed', [("if v_role<>'OWNER' and exists(select 1 from public.role_modules rm", "if false and exists(select 1 from public.role_modules rm")]),
        ('M05 module rule checks pos instead of laporan', [("rm.role=v_role::public.user_role and rm.module_id='laporan') then", "rm.role=v_role::public.user_role and rm.module_id='pos') then")]),
        ('M06 branch scope check removed', [("if not found or not public.user_can_access_branch(v_wh.branch_id) then", "if not found or false /* user_can_access_branch */ then")]),
        ('M07 status check removed (posted SO accepted)', [("if v_doc.status::text<>'Terbuka' then", "if false then")]),
        ('M08 status check inverted for Batal only', [("if v_doc.status::text<>'Terbuka' then", "if v_doc.status::text='Batal' then")]),
        ('M09 baseline ignores the first-lock photo table', [("coalesce(b.qty_sistem,c.qty_sistem) qty_sistem", "c.qty_sistem qty_sistem")]),
        ('M10 first-lock time = last lock time', [("coalesce(b.first_locked_at,c.locked_at) first_lock", "c.locked_at first_lock")]),
        ('M11 selisih sign flipped', [("case when b.counted then b.qty_fisik-b.qty_sistem end selisih", "case when b.counted then b.qty_sistem-b.qty_fisik end selisih")]),
        ('M12 FIFO ignores exp_date', [("order by l.exp_date nulls last,l.tanggal,l.created_at,l.id)", "order by l.tanggal,l.created_at,l.id)")]),
        ('M13 FIFO exp_date nulls first', [("order by l.exp_date nulls last,l.tanggal", "order by l.exp_date nulls first,l.tanggal")]),
        ('M14 Rp0 layer units not estimated (unpriced=0)', [("coalesce(sum(t) filter (where unit_cost=0),0) unpriced", "0::numeric unpriced")]),
        ('M15 fallback skips last known incoming cost', [("coalesce(c.last_pos,c.known_cost,nullif(greatest(coalesce(c.buy_price,0),0),0))", "coalesce(c.last_pos,nullif(greatest(coalesce(c.buy_price,0),0),0))")]),
        ('M16 fallback skips master buy price', [("coalesce(c.last_pos,c.known_cost,nullif(greatest(coalesce(c.buy_price,0),0),0))", "coalesce(c.last_pos,c.known_cost)")]),
        ('M17 fallback = FIRST positive consumed layer instead of the last', [("array_agg(unit_cost order by rn desc)", "array_agg(unit_cost order by rn)")]),
        ('M18 fallback may pick a layer that was not consumed', [("filter (where t>0 and unit_cost>0))[1] last_pos", "filter (where unit_cost>0))[1] last_pos")]),
        ('M19 shortfall units not valued', [("(c.shortfall+c.unpriced)", "(c.unpriced)")]),
        ('M20 shortfall computed as 0', [("greatest(n.need-coalesce(f.taken,0),0) shortfall", "0::numeric shortfall")]),
        ('M21 cumulative window includes the current layer', [("sum(l.qty_left) over w - l.qty_left cum_before", "sum(l.qty_left) over w cum_before")]),
        ('M22 whole layers taken (no partial take)', [("least(qty_left,greatest(need-cum_before,0)) t", "qty_left t")]),
        ('M23 surplus not rounded to 2 decimals', [("round(n.selisih*sv.unit_cost,2)", "n.selisih*sv.unit_cost")]),
        ('M24 surplus fallback ignores opname_surplus_cost (uses master price)', [("(select to_jsonb(f) from public.opname_surplus_cost(v_wh.id,n.item_id,n.buy_price) f)", "(select jsonb_build_object('unit_cost',n.buy_price,'source','harga beli master'))")]),
        ('M63 surplus tier-2 counts zero-cost layers in the average', [("and l.qty_left>0 and l.unit_cost>0 and not public.stock_layer_cost_was_reversed(l.id)\n  where n.selisih>0 and not v_avg", "and l.qty_left>0 and l.unit_cost>=0 and not public.stock_layer_cost_was_reversed(l.id)\n  where n.selisih>0 and not v_avg")]),
        ('M64 surplus tier-2 also used under moving average', [("where n.selisih>0 and not v_avg group by", "where n.selisih>0 group by")]),
        ('M65 surplus tier-2 not rounded to 6 decimals', [("round(sum(l.qty_left*l.unit_cost)/sum(l.qty_left),6) unit_cost", "(sum(l.qty_left*l.unit_cost)/sum(l.qty_left)) unit_cost")]),
        ('M66 surplus tier-2 loses the reversed-layer exclusion (structural)', [("and l.qty_left>0 and l.unit_cost>0 and not public.stock_layer_cost_was_reversed(l.id)\n  where n.selisih>0 and not v_avg", "and l.qty_left>0 and l.unit_cost>0 /* not public.stock_layer_cost_was_reversed(l.id) */\n  where n.selisih>0 and not v_avg")]),
        ('M67 surplus tier-2 source label wrong', [("case when s0.unit_cost is not null then 'HPP rata-rata lapisan gudang' else", "case when s0.unit_cost is not null then 'harga masuk terakhir gudang' else")]),
        ('M25 sell price ignores branch price', [("coalesce((select bp.sell_price from public.item_branch_prices bp where bp.item_id=i.id and bp.branch_id=v_wh.branch_id and bp.unit=i.unit),i.sell_price) harga_jual", "i.sell_price harga_jual")]),
        ('M26 sell price fallback missing (0)', [("and bp.unit=i.unit),i.sell_price) harga_jual", "and bp.unit=i.unit),0) harga_jual")]),
        ('M27 sell price takes a price of ANOTHER branch', [("bp.branch_id=v_wh.branch_id and bp.unit=i.unit", "bp.branch_id<>v_wh.branch_id and bp.unit=i.unit")]),
        ('M28 terjual counts every outflow (transfer out too)', [("coalesce(-sum(m.qty) filter (where m.source ~ v_sales),0) terjual", "coalesce(-sum(m.qty) filter (where m.qty<0),0) terjual")]),
        ('M29 moves counted over a 30-day window instead of since the first lock', [("m.created_at>cnt.first_lock", "m.created_at>=now()-interval '30 days'")]),
        ('M30 moves not restricted to the SO warehouse', [("m.warehouse_id=v_wh.id and m.item_id=cnt.item_id and m.created_at", "m.item_id=cnt.item_id and m.created_at")]),
        ('M31 uncounted lines get a selisih (assumed zero count)', [("case when b.counted then b.qty_fisik-b.qty_sistem end selisih", "case when true then coalesce(b.qty_fisik,0)-coalesce(b.qty_sistem,b.stok) end selisih")]),
        ('M32 global scope lists no uncounted stock (belum dihitung lost)', [("where not v_partial and s.qty<>0 and i.is_active and coalesce(i.item_type,'Persediaan')='Persediaan'),\n base as", "where false and s.qty<>0 and i.is_active and coalesce(i.item_type,'Persediaan')='Persediaan'),\n base as")]),
        ('M33 partial list items missing from scope', [("  union select scope.item_id from scope\n", "")]),
        ('M34 global lists zero-stock uncounted lines as rows', [("where not v_partial and s.qty<>0 and i.is_active and coalesce(i.item_type,'Persediaan')='Persediaan'),\n base as", "where not v_partial and i.is_active and coalesce(i.item_type,'Persediaan')='Persediaan'),\n base as")]),
        ('M35 zero-stock counter counts non-zero rows', [("where not v_partial and s.warehouse_id=v_wh.id and s.qty=0 and", "where not v_partial and s.warehouse_id=v_wh.id and s.qty<>0 and")]),
        ('M36 neto jual sign flipped', [("'neto_jual',round(coalesce(sum(f.nilai_jual) filter (where f.counted),0),2),", "'neto_jual',-round(coalesce(sum(f.nilai_jual) filter (where f.counted),0),2),")]),
        ('M37 neto HPP only the shortages', [("'neto_hpp',round(coalesce(sum(f.nilai_hpp) filter (where f.counted),0),2),", "'neto_hpp',round(coalesce(sum(f.nilai_hpp) filter (where f.selisih<0),0),2),")]),
        ('M38 belum dihitung count includes every row', [("'jumlah_belum_dihitung',count(*) filter (where not f.counted),", "'jumlah_belum_dihitung',count(*),")]),
        ('M39 minus HPP total counts plus lines', [("'minus_hpp',round(coalesce(sum(-f.nilai_hpp) filter (where f.selisih<0),0),2),", "'minus_hpp',round(coalesce(sum(abs(f.nilai_hpp)) filter (where f.counted),0),2),")]),
        ('M40 flag_hpp_kosong never set for shortages', [("when n.selisih<0 then coalesce(kcost.cost,0)=0 when", "when n.selisih<0 then false when")]),
        ('M41 flag_perlu_ulang removed', [("coalesce(n.selisih<0 and n.stok<n.need,false) flag_perlu_ulang", "false flag_perlu_ulang")]),
        ('M42 flag_di_luar_lingkup removed', [("coalesce(n.counted and v_partial and not n.in_scope,false) flag_di_luar_lingkup", "false flag_di_luar_lingkup")]),
        ('M43 inactive item not flagged', [("coalesce(n.counted and (not n.is_active or ", "coalesce(n.counted and (")]),
        ('M44 posting_akan_ditolak ignores empty-HPP shortages', [("if (v_sum->>'jumlah_hpp_kosong_kurang')::int>0 then", "if false then")]),
        ('M45 posting_akan_ditolak ignores recount flag', [("if (v_sum->>'jumlah_perlu_ulang')::int>0 then", "if false then")]),
        ('M46 hpp_satuan_estimasi = total instead of per unit', [("kcost.cost/n.need", "kcost.cost")]),
        ('M47 moving-average mode ignored', [("v_avg:=coalesce(v_method='moving_average',false);", "v_avg:=false;")]),
        ('M48 counts of ALL orders read (order filter dropped)', [("  where c.order_id=v_doc.id),\n scope as", "  where true),\n scope as")]),
        ('M49 partial test ignores the order (any list anywhere)', [("v_partial:=exists(select 1 from public.opname_order_items x where x.order_id=v_doc.id);", "v_partial:=exists(select 1 from public.opname_order_items x where true);")]),
        ('M50 stock read for all warehouses', [("stk as (select s.item_id,s.qty from public.stock s where s.warehouse_id=v_wh.id),", "stk as (select s.item_id,s.qty from public.stock s where true),")]),
        ('M51 rows ordered by code only (counted first lost)', [('order by (not f.counted),f.code collate "C",f.item_id', 'order by f.code collate "C",f.item_id')]),
        ('M52 perkiraan label false', [("'dihitung_pada',now(),'perkiraan',true,", "'dihitung_pada',now(),'perkiraan',false,")]),
        ('M53 VOLATILE (install check neutralised) -> structural/provolatile kill', vol()),
        ('M54 VOLATILE and writes (changes locked_at of the counts)', vol([("v_avg:=coalesce(v_method='moving_average',false);", "v_avg:=coalesce(v_method='moving_average',false); update public.opname_counts set locked_at=locked_at+interval '1 second' where order_id=v_doc.id;"), ("d ~* '(insert +into|update +public|", "d ~* '(insert +into|xupdate +public|")])),
        ('M55 search_path no longer empty (install check neutralised)', [("language plpgsql stable security definer set search_path='' set lock_timeout='8s'", "language plpgsql stable security definer set search_path='public' set lock_timeout='8s'"), ("like '%search_path=\"\"%' from pg_proc p where p.oid='public.opname_selisih_langsung(uuid)'", "like '%search_path=%' from pg_proc p where p.oid='public.opname_selisih_langsung(uuid)'")]),
        ('M56 anon may execute (revoke dropped, install check neutralised)', [("revoke all on function public.opname_selisih_langsung(uuid) from public,anon,service_role;", "revoke all on function public.opname_selisih_langsung(uuid) from public,service_role;"), ("if has_function_privilege('anon','public.opname_selisih_langsung(uuid)','EXECUTE') or", "if false and has_function_privilege('anon','public.opname_selisih_langsung(uuid)','EXECUTE') or")]),
        ('M57 PUBLIC may execute (revoke dropped, install checks neutralised)', [("revoke all on function public.opname_selisih_langsung(uuid) from public,anon,service_role;", "revoke all on function public.opname_selisih_langsung(uuid) from anon,service_role;"), ("if has_function_privilege('anon','public.opname_selisih_langsung(uuid)','EXECUTE') or", "if false and has_function_privilege('anon','public.opname_selisih_langsung(uuid)','EXECUTE') or"), ("and a.grantee=0) then", "and a.grantee=0 and false) then")]),
        ('M58 authenticated may not execute (explicit revoke; install check neutralised)', [("grant execute on function public.opname_selisih_langsung(uuid) to authenticated;", "revoke execute on function public.opname_selisih_langsung(uuid) from authenticated;"), ("or not has_function_privilege('authenticated','public.opname_selisih_langsung(uuid)','EXECUTE')", "or false")]),
        ('M59 known-cost lookup loses the reversed-layer exclusion (structural)', [("and l.tanggal<=v_today and not public.stock_layer_cost_was_reversed(l.id)", "and l.tanggal<=v_today /* stock_layer_cost_was_reversed */")]),
        ('M60 known-cost lookup loses the reversed-move exclusion (structural)', [("and m.source not in('sale-void','purchase-invoice-void') and not public.stock_move_cost_was_reversed(m.id)", "and m.source not in('sale-void','purchase-invoice-void') /* stock_move_cost_was_reversed */")]),
        ('M61 sales family loses clinic usage', [("v_sales text:='^(sale|sales-|wholesale|retur-jual|retur-klinik|klinik|pesanan-selesai)';", "v_sales text:='^(sale|sales-|wholesale|retur-jual)';")]),
        ('M62 totals: plus qty counts shortages', [("'plus_qty',coalesce(sum(f.selisih) filter (where f.selisih>0),0),", "'plus_qty',coalesce(sum(abs(f.selisih)) filter (where f.counted),0),")]),
    ]


def run_mutations(db, a):
    fresh(db)
    base = cand_text()
    clone(db, 'ctl'); apply_cand(db, 'ctl', base)
    secs = os.environ.get('SL_MUT_SECTIONS', 'A,B,C,D,E,F,G,H')
    ok, passes, why = run_sql_suite(db, 'ctl', secs)
    check('CONTROL: unmutated candidate passes the suite sections %s (%d assertions)' % (secs, len(passes)), ok, why)
    want = len(passes)
    only = os.environ.get('SL_ONLY', '').split(',') if os.environ.get('SL_ONLY') else None
    killed = 0; total = 0; detail = {}
    for name, edits in mutants():
        if only and not any(name.startswith(o) for o in only): continue
        total += 1
        bad = [o[:70] for o, n in edits if base.count(o) != 1]
        if bad:
            check('MUTANT ' + name + ' (anchor found exactly once)', False, bad); detail[name] = dict(killed=False, how='ANCHOR', why=str(bad)); continue
        mutated = base
        for o, n in edits: mutated = mutated.replace(o, n)
        clone(db, 'mut')
        try:
            apply_cand(db, 'mut', mutated)
        except RuntimeError as e:
            # a mutant that dies only because the install check/precondition crashed is NOT credited as killed by an assertion; reported as crash (the migration itself rejects it)
            killed += 1; detail[name] = dict(killed=True, how='apply-fails(CRASH)', why=str(e)[:160].replace('\n', ' '))
            check('MUTANT ' + name + ' -> killed by the migration install check (does not apply: %s)' % str(e)[:90].replace('\n', ' '), True); continue
        ok, passes, why = run_sql_suite(db, 'mut', secs)
        dead = not ok or len(passes) < want
        killed += dead
        detail[name] = dict(killed=dead, how='suite' if dead else 'SURVIVED', why=why[:160])
        check('MUTANT ' + name + ' -> %s' % ('KILLED: ' + why[:90] if dead else 'SURVIVED (suite still green, %d)' % len(passes)), dead, why)
    check('MUTANTS killed %d / %d (>= 30 required)' % (killed, total), killed == total and (total >= 30 or only is not None))
    (EVID / 'mutants-detail.json').write_text(json.dumps(detail, indent=1, ensure_ascii=False))


# ------------------------------------------------------------------ performance + scale equivalence
PERF_FIX = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('f1000000-0000-4000-8000-000000000001','{"full_name":"PF owner"}');
update profiles set role='OWNER',is_active=true where id='f1000000-0000-4000-8000-000000000001';
insert into branches(id,code,name,type) values('f2000000-0000-4000-8000-000000000001','PFA','PF klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('f3000000-0000-4000-8000-000000000001','f2000000-0000-4000-8000-000000000001','PFW','PF gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban selisih','BEBAN','D',false,true),('810004','Pendapatan lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
-- 4500 barang: 3000 dihitung (1/3 kurang, 1/3 lebih, 1/3 sama), 1500 belum dihitung; 2 lapisan per barang (sebagian berbiaya 0), harga cabang untuk 1/5
insert into items(id,code,name,unit,item_type,buy_price,sell_price)
 select ('f4000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'PF-'||lpad(i::text,5,'0'),'Barang PF '||i,'PCS','Persediaan',case when i%7=0 or i%143=0 then 30 else 0 end,1000+i%50 from generate_series(1,4500) i;
select public.stock_in_fifo('f3000000-0000-4000-8000-000000000001',('f4000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,5+i%4,case when i%11=0 then 0 else 50+i%40 end,'fixture','PFA-'||i,current_date-12,null) from generate_series(1,4500) i;
select public.stock_in_fifo('f3000000-0000-4000-8000-000000000001',('f4000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,3+i%5,case when i%13=0 then 0 else 60+i%30 end,'fixture','PFB-'||i,current_date-5,case when i%3=0 then current_date+200+i%300 end) from generate_series(1,4500) i;
update stock_moves set created_at=now()-interval '10 days' where source='fixture';
insert into item_branch_prices(item_id,branch_id,unit,sell_price) select ('f4000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'f2000000-0000-4000-8000-000000000001','PCS',2000+i%100 from generate_series(5,4500,5) i;
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values('f5000000-0000-4000-8000-000000000001','OPO.PF.1','f3000000-0000-4000-8000-000000000001','x',now()-interval '2 days');
insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by)
 select 'f5000000-0000-4000-8000-000000000001',s.item_id,case i%3 when 0 then greatest(s.qty-1-i%4,0) when 1 then s.qty+1+i%3 else s.qty end,s.qty,'f1000000-0000-4000-8000-000000000001'
 from generate_series(1,3000) i join stock s on s.item_id=('f4000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid;
update opname_counts set locked_at=now()-interval '1 hour';
-- penjualan sesudah kunci pada 1/10 barang dihitung
select public.stock_out_fifo('f3000000-0000-4000-8000-000000000001',('f4000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,1,'sale','PFS-'||i,current_date) from generate_series(10,3000,10) i where i%143<>0;
commit;
"""
SNAP = ("select md5(concat_ws('#',(select string_agg(t::text,'|' order by t::text) from stock t),(select string_agg(t::text,'|' order by t::text) from stock_layers t),"
        "(select string_agg(t::text,'|' order by t::text) from stock_moves t),(select string_agg(t::text,'|' order by t::text) from opname_counts t),(select string_agg(t::text,'|' order by t::text) from opname_count_baselines t),"
        "(select count(*)::text from journal_entries),(select count(*)::text from activity_log)))")


def run_perf(db, a):
    fresh(db)
    clone(db, 'perf'); apply_cand(db, 'perf')
    t0 = time.time(); rc, out, err = raw(db, PERF_FIX, 'perf'); assert rc == 0, err[-500:]
    rc, out, err = raw(db, 'analyze;', 'perf'); assert rc == 0, err[-300:]  # production has planner statistics; a fresh fixture has none
    check('PERF fixture built: 4500 items, 9000 layers, 3000 locked counts (%.1fs)' % (time.time() - t0), True)
    O = "f5000000-0000-4000-8000-000000000001"
    claim = "select set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',false);select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false);set role authenticated;\n"
    walls, cpus = [], []
    for i in range(4):
        rc, out, err = raw(db, claim + "select pg_backend_pid() as pid \\gset\n\\set t0 `date +%%s%%N`\n\\set c0 `awk '{print $14+$15}' /proc/:pid/stat`\n"
                           "create temp table pr as select public.opname_selisih_langsung('%s') r;\n\\set t1 `date +%%s%%N`\n\\set c1 `awk '{print $14+$15}' /proc/:pid/stat`\n"
                           "select ((:t1 - :t0)/1000000)||'|'||((:c1 - :c0)*10);\n" % O, 'perf')
        assert rc == 0, err[-600:]
        w, c = out.strip().splitlines()[-1].split('|'); walls.append(int(w)); cpus.append(int(c))
    load = os.getloadavg()[0]; ncpu = os.cpu_count() or 1
    med_w, med_c = sorted(walls)[len(walls) // 2], sorted(cpus)[len(cpus) // 2]
    check('PERF panel for 3000 counted lines (+1500 uncounted) as role authenticated: CPU time of the backend %s ms (median %d ms < 2000 ms target); wall %s ms (host load average %.1f on %d cores: wall time is only meaningful on an idle host)' % (cpus, med_c, walls, load, ncpu),
          med_c < 2000 and (med_w < 2000 or load > ncpu), (cpus, walls, load))
    rc, out, err = raw(db, claim + "create temp table pr as select public.opname_selisih_langsung('%s') r;\nselect jsonb_array_length(r->'baris'), r->'ringkasan'->>'jumlah_dihitung', r->'ringkasan'->>'jumlah_belum_dihitung', r->'ringkasan'->>'jumlah_kurang', r->'ringkasan'->>'jumlah_lebih', r->'ringkasan'->>'jumlah_sama', r->'ringkasan'->>'posting_akan_ditolak', length(r::text) from pr;\n" % O, 'perf')
    check('PERF output shape: 4500 rows (3000 counted + 1500 uncounted), %s' % out.strip(), rc == 0 and out.strip().splitlines()[-1].startswith('4500|3000|1500|'), out + err[-300:])
    n_size = int(out.strip().split('|')[-1])
    check('PERF payload size %d bytes (single jsonb, no PostgREST 1000-row cut)' % n_size, n_size < 8_000_000, n_size)
    rc, s0, e = raw(db, SNAP, 'perf')
    raw(db, claim + "select public.opname_selisih_langsung('%s') is not null;\nselect public.opname_selisih_langsung('%s') is not null;" % (O, O), 'perf')
    rc, s1, e = raw(db, SNAP, 'perf')
    check('PERF no writes: stock/layers/moves/counts/baselines/journal/activity snapshot identical after the calls', s0.strip() == s1.strip() and len(s0.strip()) == 32, (s0, s1))
    # explain: how many statements / plan shape is not needed; check estimator does not use per-row opname_surplus_cost for non-surplus rows
    rc, out, err = raw(db, claim + "create temp table pr as select public.opname_selisih_langsung('%s') r;\nselect (r->'ringkasan'->>'minus_hpp')||'|'||(r->'ringkasan'->>'plus_hpp')||'|'||(r->'ringkasan'->>'neto_jual') from pr;\n" % O, 'perf')
    panel = out.strip().splitlines()[-1]
    # posting nyata pada data yang sama (kuitansi): tidak ada barang tanpa harga kurang yang membuat posting ditolak? kalau ya, panel harus menandainya
    rc, out, err = raw(db, claim + "create temp table pr as select public.opname_selisih_langsung('%s') r;\nselect r->'ringkasan'->>'posting_akan_ditolak', r->'ringkasan'->>'jumlah_hpp_kosong_kurang', r->'ringkasan'->>'jumlah_perlu_ulang' from pr;\n" % O, 'perf')
    flags = out.strip().splitlines()[-1]
    rc, out, err = raw(db, "begin;\nselect set_config('request.jwt.claim.sub','f1000000-0000-4000-8000-000000000001',true);select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',true);\n"
                       "create temp table pr as select public.opname_selisih_langsung('%s') r;\nselect r->'ringkasan'->>'minus_hpp'||'|'||(r->'ringkasan'->>'plus_hpp')||'|'||(r->'ringkasan'->>'neto_jual') from pr;\n"
                       "select 'POST '||coalesce((public.post_opname_atomic('%s',current_date,'{}'::jsonb))::text,'null');\nrollback;\n" % (O, O), 'perf')
    posted = [l for l in out.splitlines() if l.startswith('POST ')]
    if flags.startswith('true'):
        # posting must be refused too (flag agrees with reality); we report which reason
        check('PERF scale: panel says posting would be refused (%s); posting really refuses: %s' % (flags, (err.strip().splitlines() or ['(no error)'])[-1][:150]), rc != 0 and not posted, (flags, err[-300:]))
    else:
        rj = json.loads(posted[0][5:]) if posted else {}
        mm, pp, nj = panel.split('|')
        check('PERF scale equivalence (3000 lines): panel minus HPP %s plus HPP %s == posting shortage %s surplus %s' % (mm, pp, rj.get('shortage_value'), rj.get('surplus_value')),
              rc == 0 and float(mm) == float(rj['shortage_value']) and float(pp) == float(rj['surplus_value']), (panel, posted[:1]))


# ------------------------------------------------------------------ concurrency
CONC_FIX = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('cc100000-0000-4000-8000-000000000001','{"full_name":"CC owner"}');
update profiles set role='OWNER',is_active=true where id='cc100000-0000-4000-8000-000000000001';
insert into branches(id,code,name,type) values('cc200000-0000-4000-8000-000000000001','CCA','CC klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('cc300000-0000-4000-8000-000000000001','cc200000-0000-4000-8000-000000000001','CCW','CC gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban','BEBAN','D',false,true),('810004','Lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
insert into items(id,code,name,unit,item_type,buy_price,sell_price) select ('cc400000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,'CC-'||i,'Barang CC '||i,'PCS','Persediaan',0,1000 from generate_series(1,6) i;
select public.stock_in_fifo('cc300000-0000-4000-8000-000000000001',('cc400000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,10,100,'fixture','FX-CC-'||i,current_date-5,null) from generate_series(1,6) i;
update stock_moves set created_at=now()-interval '10 days' where source='fixture';
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values('cc500000-0000-4000-8000-000000000001','OPO.CC.1','cc300000-0000-4000-8000-000000000001','x',now()-interval '2 days');
insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) select 'cc500000-0000-4000-8000-000000000001',('cc400000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,8,10,'cc100000-0000-4000-8000-000000000001' from generate_series(1,6) i;
update opname_counts set locked_at=now()-interval '1 hour';
commit;
"""
OWN = "select set_config('request.jwt.claim.sub','cc100000-0000-4000-8000-000000000001',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false);"
OO = 'cc500000-0000-4000-8000-000000000001'
WW = 'cc300000-0000-4000-8000-000000000001'


def run_conc(db, a):
    fresh(db)
    clone(db, 'conc'); apply_cand(db, 'conc')
    rc, out, err = raw(db, CONC_FIX, 'conc'); assert rc == 0, err
    panel = OWN + "set role authenticated; select (public.opname_selisih_langsung('%s')->'ringkasan'->>'minus_qty');" % OO
    # 1. a sale holds the stock rows (stock_out_fifo locks stock + layers FOR UPDATE) -> the panel must NOT wait
    a1 = Sess(db, 'conc', f"begin; select public.stock_out_fifo('{WW}','cc400000-0000-4000-8000-000000000001',3,'sale','CC-SALE-1',current_date); /* conc-hold1 */ select pg_sleep(3); commit;")
    ok1 = sleeping(db, 'conc', 'conc-hold1')
    t0 = time.time(); rb = Sess(db, 'conc', panel).done(); dt = time.time() - t0
    ra = a1.done()
    check('CONC 1 panel while a sale holds the stock+layer row locks: panel does not wait (%.2fs < 1.5 s), sale commits, panel shows the pre-sale committed state (minus 12)' % dt,
          ok1 and ra[0] == 0 and rb[0] == 0 and dt < 1.5 and rb[1].strip().endswith('12'), (ok1, dt, rb[2][-200:], rb[1][-80:]))
    # 2. the panel runs while a posting holds locks: neither waits for the other
    post = OWN + f"begin; select public.post_opname_atomic('{OO}',current_date,'{{}}'::jsonb) is not null; /* conc-hold2 */ select pg_sleep(3); commit;"
    a2 = Sess(db, 'conc', post)
    ok2 = sleeping(db, 'conc', 'conc-hold2')
    t0 = time.time(); rb2 = Sess(db, 'conc', OWN + "set role authenticated; select public.opname_selisih_langsung('%s')->>'err';" % OO).done(); dt2 = time.time() - t0
    ra2 = a2.done()
    check('CONC 2 panel while a posting of the same SO is in flight (uncommitted): panel does not wait (%.2fs); posting commits; afterwards the panel refuses (SO Selesai)' % dt2,
          ok2 and ra2[0] == 0 and dt2 < 1.5, (ok2, dt2, ra2[2][-200:], rb2[2][-200:]))
    rb3 = Sess(db, 'conc', OWN + "set role authenticated; select public.opname_selisih_langsung('%s');" % OO).done()
    check('CONC 2b after the posting committed the panel is refused with OPNAME_SELISIH_BUKAN_TERBUKA', rb3[0] != 0 and 'OPNAME_SELISIH_BUKAN_TERBUKA' in rb3[2], rb3[2][-200:])
    check('CONC after all races: every stock row equals its layers; trial balance zero', q1(db, 'conc', "select count(*) from stock s where greatest(s.qty,0)<>(select coalesce(sum(l.qty_left),0) from stock_layers l where l.warehouse_id=s.warehouse_id and l.item_id=s.item_id)") == '0'
          and q1(db, 'conc', "select coalesce(sum(debit-credit),0)=0 from journal_lines") == 't', None)


# ------------------------------------------------------------------ neighbours
NEIGH = ['test-opname-posting-postgres.py', 'test-opname-posting-native-postgres.py', 'test-so-partial-pagar-postgres.py', 'test-so-surplus-hpp-postgres.py', 'test-cegah-selisih-so-postgres.py']


def run_neighbours(db, a):
    base_tree = os.environ.get('SL_BASE_TREE')
    check('NEIGHBOUR prerequisite: pristine origin/main worktree given (SL_BASE_TREE)', bool(base_tree) and Path(base_tree).is_dir(), base_tree)
    only = os.environ.get('SL_NEIGH', '').split(',') if os.environ.get('SL_NEIGH') else None
    for nb in NEIGH:
        if only and nb not in only: continue
        res = {}
        for tag, tree in (('without', base_tree), ('with', str(ROOT))):
            r = subprocess.run([sys.executable, '-I', str(Path(tree) / 'scripts' / nb), '--pg-bin', a.pg_bin], capture_output=True, text=True, cwd=tree)
            lines = r.stdout.splitlines() + r.stderr.splitlines()
            res[tag] = (r.returncode, [l for l in lines if l.startswith(('FAIL', 'SUMMARY')) or 'passed' in l][-300:])
        fails = lambda t: sorted(l for l in res[t][1] if l.startswith('FAIL'))
        only_with = sorted(set(fails('with')) - set(fails('without')))
        check('NEIGHBOUR %s: rc without=%s with=%s; FAIL lines only with the candidate: %d' % (nb, res['without'][0], res['with'][0], len(only_with)), not only_with and res['with'][0] == res['without'][0],
              dict(only_with=only_with[:6], summary_with=res['with'][1][-3:], summary_without=res['without'][1][-3:]))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json')
    ap.add_argument('--attach', help='dev only: socket dir of a running cluster that already holds tpl_base (chain WITHOUT the candidate)')
    for k in ('baseline', 'mutations', 'perf', 'conc', 'neighbours', 'crosscheck'): ap.add_argument('--' + k, action='store_true')
    a = ap.parse_args()
    fn = run_crosscheck if a.crosscheck else run_baseline if a.baseline else run_mutations if a.mutations else run_perf if a.perf else run_conc if a.conc else run_neighbours if a.neighbours else run_green
    if a.attach:
        global fresh
        fresh = lambda db: None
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
    if a.json:
        Path(a.json).write_text(json.dumps(dict(mode=fn.__name__, candidate=CAND, skipped_data_fix_migrations=SKIPPED, results=RESULTS), indent=1, ensure_ascii=False))
    fails = [r for r in RESULTS if r['status'] == 'FAIL']
    print('SUMMARY mode=%s pass=%d fail=%d' % (fn.__name__, len(RESULTS) - len(fails), len(fails)))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
