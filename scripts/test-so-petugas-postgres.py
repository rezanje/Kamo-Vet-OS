#!/usr/bin/env python3
"""SO PETUGAS lewat akun pengguna (migrasi *_so_petugas.sql). Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-so-petugas-postgres.py --pg-bin DIR [--json out.json] [--baseline | --diff | --mutations | --conc | --neighbours]
  (default)     chain + candidate: SQL suite supabase/tests/so_petugas.sql, identity (NO existing function/trigger/policy/column/constraint/index changed; post_opname_atomic
                byte-identical), second application fails closed, ROLLBACK proof, Admin Online fence checks.
  --baseline    chain WITHOUT the candidate: the suite FAILS (RED).
  --diff        240 randomised GLOBAL opnames on the chain WITHOUT and WITH the candidate (no petugas / petugas + switch OFF / petugas + switch ON with the poster = Owner): posting identical.
  --mutations   every mutant of the candidate in a cloned database must be killed by the suite.
  --conc        independent sessions, real locks: assignment races, cabut vs lock, switch vs lock, posting vs assignment, Buka vs posting (no deadlock).
  --oldsuites   the older SQL suites under supabase/tests (cancel, posting, price report, kasbon, surplus, cegah-selisih, koreksi, stock corrections) on clones without vs with the candidate: identical outcome.
  --neighbours  existing opname suites on a pristine origin/main worktree (PT_BASE_TREE) vs this worktree; differences are listed, never hidden.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`.
"""
from pathlib import Path
import argparse, importlib.util, json, os, random, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bpbase_pt', ROOT / 'scripts/test-batalkan-penerimaan-petshop-postgres.py')
bp = importlib.util.module_from_spec(spec); sys.modules['bpbase_pt'] = bp; spec.loader.exec_module(bp)
# DIFF fixtures are shared with the pagar suite (same differential engine); loaded as a separate module so its own state stays apart
spec2 = importlib.util.spec_from_file_location('pagarmod_pt', ROOT / 'scripts/test-so-partial-pagar-postgres.py')
pg = importlib.util.module_from_spec(spec2); sys.modules['pagarmod_pt'] = pg; spec2.loader.exec_module(pg)
MIGRATIONS, TESTS = bp.MIGRATIONS, bp.TESTS
_found = sorted(MIGRATIONS.glob('*_so_petugas.sql')) or sorted((ROOT / 'supabase/candidates').glob('*_so_petugas.sql'))
CANDFILE = _found[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'so_petugas.sql'
EVID = Path(os.environ.get('PT_EVIDENCE', '/opt/data/kamo-cost-missing-evidence/ship-so-petugas'))
check, raw, clone, run_suite, apply = bp.check, bp.raw, bp.clone, bp.run_suite, bp.apply
NativePostgres, RESULTS = bp.NativePostgres, bp.RESULTS
Sess, waiting, sleeping, q1 = bp.Sess, bp.waiting, bp.sleeping, bp.q1

PRELUDE = ("alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;\n"
           "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;\n"
           "alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;\n")
SEED = pg.SEED
DATA_FIX_KEYS = pg.DATA_FIX_KEYS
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


def build_chain(db, exclude=()):
    tmp = Path(tempfile.mkdtemp(prefix='sptchain.', dir='/opt/data'))
    try:
        (tmp / 'supabase/migrations').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
        for f in MIGRATIONS.glob('*.sql'):
            if f.name != CAND and f.name not in exclude:
                (tmp / 'supabase/migrations' / f.name).symlink_to(f)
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


def fresh(db):
    build_chain(db)
    os.environ.pop('PGDATABASE', None)
    db.sql(PRELUDE.strip().replace('\n', ' '))
    db.sql('create database tpl_base template postgres')


def cand_text(): return CANDFILE.read_text()


def apply_cand(db, name, text=None, later=False):
    apply(db, name, PRELUDE + (text if text is not None else cand_text()), later=later)


NEW_FUNCS = ['opname_counts_log()', 'opname_counts_petugas_wajib()', 'opname_count_log_protect()', 'opname_petugas_protect()', 'opname_petugas_gerbang(uuid,text)', 'opname_petugas_celah(uuid)',
             'opname_tugaskan(uuid,uuid,uuid)', 'opname_cabut_tugas(uuid,text)', 'opname_petugas_wajib(uuid,boolean)', 'opname_buka_kunci(uuid,uuid,text)', 'opname_calon_petugas(uuid)',
             'opname_petugas_baca(uuid)', 'opname_petugas_ringkas(uuid[])', 'opname_dikunci_oleh(uuid)', 'opname_jejak_kunci(uuid)',
             # review round 1: created_by guard on opname_orders, switch history (log trigger + append-only guard), one eligibility rule
             'opname_orders_beku_pembuat()', 'opname_petugas_layak(uuid,uuid)', 'opname_petugas_aturan_log_isi()', 'opname_petugas_aturan_log_protect()']
NEW_TABLES = ['opname_petugas', 'opname_petugas_aturan', 'opname_count_log', 'opname_petugas_aturan_log']
FN_Q = pg.FN_Q; TRG_Q = pg.TRG_Q; POL_Q = pg.POL_Q; COL_Q = pg.COL_Q; CON_Q = pg.CON_Q; IDX_Q = pg.IDX_Q
digest, norm = pg.digest, pg.norm
# digest() uses pg.raw (pagar's own bp instance): rebind to ours
def digest(db, dbname, q):
    rc, out, err = raw(db, q, dbname); assert rc == 0, err
    d = {}
    for l in out.splitlines():
        k, rest = l.split('|', 1); d[k] = rest
    return d


def rollback_sql():
    return ("-- ROLLBACK SO PETUGAS: lepas trigger pada opname_counts dan opname_orders (penjaga pembuat), empat tabel baru (petugas, sakelar, riwayat sakelar, jejak) dan 19 fungsi barunya. Tidak ada data uang/stok yang diubah migrasi ini.\n"
            "-- PERINGATAN: menghapus opname_petugas, opname_petugas_aturan, opname_petugas_aturan_log, dan opname_count_log (jejak kunci/buka) PERMANEN. Ekspor dulu bila jejaknya perlu disimpan.\n"
            "-- Jalankan dalam SATU transaksi (begin; ...; commit;). Aplikasi harus sudah dikembalikan lebih dulu (kode lama tidak memakai objek ini).\n"
            "set local lock_timeout = '10s';\n"
            "drop trigger if exists opname_counts_d_petugas_wajib on public.opname_counts;\n"
            "drop trigger if exists opname_counts_z_log on public.opname_counts;\n"
            "drop trigger if exists opname_orders_beku_pembuat on public.opname_orders;\n"
            "drop table if exists public.opname_petugas_aturan_log;\n"
            "drop table if exists public.opname_petugas_aturan;\n"
            "drop table if exists public.opname_petugas;\n"
            "drop table if exists public.opname_count_log;\n"
            + ''.join('drop function if exists public.%s;\n' % f for f in NEW_FUNCS)
            + "do $rb$ begin\n"
            " if to_regclass('public.opname_petugas') is not null or to_regclass('public.opname_petugas_aturan') is not null or to_regclass('public.opname_count_log') is not null or to_regclass('public.opname_petugas_aturan_log') is not null\n"
            "  or exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'opname\\_petugas%' or p.proname in ('opname_tugaskan','opname_cabut_tugas','opname_buka_kunci','opname_calon_petugas','opname_dikunci_oleh','opname_jejak_kunci','opname_counts_log','opname_counts_petugas_wajib','opname_count_log_protect','opname_orders_beku_pembuat')))\n"
            "  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname in ('opname_counts_d_petugas_wajib','opname_counts_z_log'))\n"
            "  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_orders'::regclass and t.tgname='opname_orders_beku_pembuat') then\n"
            "  raise exception 'SO_PETUGAS_ROLLBACK: objek petugas masih ada';\n"
            " end if;\n"
            "end $rb$;\n")


def run_combined(db):
    # combined chain: the sibling SO suites (#660 pagar, #663 tambal, #661 force, #664 laporan) run on a fresh clone WITHOUT and WITH this candidate applied last (numeric order)
    for s in COMBINED:
        if not (TESTS / s).exists(): continue
        clone(db, 'cb_old'); oko, po, wo = run_suite(db, 'cb_old', s)
        clone(db, 'cb_new'); apply_cand(db, 'cb_new'); okn, pn, wn = run_suite(db, 'cb_new', s)
        # labels may quote the list of changed tables ('(berubah: ...)': with the candidate it also names opname_count_log, the audit trail filled by trigger) or run-specific values in [brackets]; compare labels without them
        norm_l = lambda xs: [re.sub(r'\[[^\]]*\]', '', re.sub(r'berubah:[^)]*', '', x)) for x in xs]  # also bracketed run-specific values (uuids, receipt numbers, timestamps)
        check('COMBINED chain: sibling suite %s identical with the candidate applied last (without: ok=%s %d assertions; with: ok=%s %d; same assertion list)' % (s, oko, len(po), okn, len(pn)), oko == okn and norm_l(po) == norm_l(pn) and len(pn) > 0, (wo, wn, sorted(set(norm_l(po)) ^ set(norm_l(pn)))[:3]))


def run_combined_only(db, a):
    fresh(db)
    run_combined(db)


def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in digest(db, 'before', FN_Q).items()}
    b_trg = digest(db, 'before', TRG_Q); b_pol = digest(db, 'before', POL_Q); b_col = digest(db, 'before', COL_Q); b_con = digest(db, 'before', CON_Q); b_idx = digest(db, 'before', IDX_Q)
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in digest(db, 'cand', FN_Q).items()}
    changed = sorted(k for k in before if k in after and before[k] != after[k]); new = sorted(k for k in after if k not in before); gone = sorted(k for k in before if k not in after)
    check('IDENTITY: NO existing function changed (definition + definer + config + owner + ACL digest), none removed; post_opname_atomic byte-identical', not changed and not gone, (changed, gone))
    check('IDENTITY: new functions are exactly the 19 petugas functions (15 + penjaga pembuat + layak + 2 riwayat sakelar)', new == sorted(NEW_FUNCS) and len(new) == 19, new)
    check('IDENTITY: post_opname_atomic / opname_posting_number / cancel_opname_draft / correct_stock_document / stock_out_fifo / stock_in_fifo / issue_stock_document_recorded / opname_posting_journal / guard_completed_opname_counts / opname_counts_* trigger functions byte-identical',
          all(before[k] == after[k] and k in after for k in before if re.match(r'(post_opname_atomic|opname_posting_number|cancel_opname_draft|opname_draft_block_reason|correct_stock_document|preview_stock_document_correction|stock_correction_plan|stock_correction_source|stock_out_fifo|stock_in_fifo|issue_stock_document_recorded|opname_posting_journal|opname_posting_access|guard_posted_opname_source|guard_cancelled_opname_children|guard_opname_posted_status|guard_completed_opname_counts|opname_counts_simpan_baseline|opname_counts_tetapkan_baseline|opname_counts_beku_foto|opname_partial_fence|charge_opname_variance_to_employees|read_opname_price_report|read_opname_price_recap|opname_surplus_cost)\(', k)) and any(k.startswith('post_opname_atomic') for k in before), None)
    a_trg = digest(db, 'cand', TRG_Q); a_pol = digest(db, 'cand', POL_Q); a_col = digest(db, 'cand', COL_Q); a_con = digest(db, 'cand', CON_Q); a_idx = digest(db, 'cand', IDX_Q)
    new_trg = sorted(k for k in a_trg if k not in b_trg); gone_trg = sorted(k for k in b_trg if k not in a_trg); chg_trg = sorted(k for k in b_trg if k in a_trg and a_trg[k] != b_trg[k])
    want_trg = sorted(['opname_counts.opname_counts_d_petugas_wajib', 'opname_counts.opname_counts_z_log', 'opname_count_log.opname_count_log_protect', 'opname_count_log.opname_count_log_no_truncate', 'opname_count_log.zz_admin_online_write_fence',
                       'opname_petugas.opname_petugas_protect', 'opname_petugas.opname_petugas_no_truncate', 'opname_petugas.zz_admin_online_write_fence', 'opname_petugas_aturan.zz_admin_online_write_fence',
                       # review round 1
                       'opname_orders.opname_orders_beku_pembuat', 'opname_petugas_aturan.opname_petugas_aturan_z_log', 'opname_petugas_aturan_log.opname_petugas_aturan_log_protect',
                       'opname_petugas_aturan_log.opname_petugas_aturan_log_no_truncate', 'opname_petugas_aturan_log.zz_admin_online_write_fence'])
    check('IDENTITY triggers: ONLY 2 triggers on opname_counts + the NEW opname_orders_beku_pembuat on opname_orders + triggers of the 4 new tables (14 in all); none removed/changed (the 4 old opname_counts triggers and the 7 old opname_orders triggers byte-identical)', new_trg == want_trg and not gone_trg and not chg_trg, (new_trg, gone_trg, chg_trg))
    new_pol = sorted(k for k in a_pol if k not in b_pol); chg_pol = sorted(k for k in b_pol if k in a_pol and a_pol[k] != b_pol[k])
    check('IDENTITY policies: only the Admin Online read fence on the 4 new tables', new_pol == sorted(t + '.admin_online_fence_r' for t in NEW_TABLES) and not chg_pol, (new_pol, chg_pol))
    new_col = sorted(k for k in a_col if k not in b_col); chg_col = sorted(k for k in b_col if k in a_col and a_col[k] != b_col[k])
    check('IDENTITY columns: only columns of the 4 new tables (14 + 4 + 11 + 8 = 37); NO column added to opname_counts / opname_orders; no existing column changed', len(new_col) == 37 and all(k.startswith(tuple('public.%s.' % t for t in NEW_TABLES)) for k in new_col) and not chg_col, (len(new_col), chg_col))
    new_con = sorted(k for k in a_con if k not in b_con); chg_con = sorted(k for k in b_con if k in a_con and a_con[k] != b_con[k])
    check('IDENTITY constraints: only constraints of the new tables', all(k.startswith(tuple(t + '.' for t in NEW_TABLES) + tuple('public.%s.' % t for t in NEW_TABLES)) for k in new_con) and not chg_con and len(new_con) >= 8, (new_con, chg_con))
    new_idx = sorted(k for k in a_idx if k not in b_idx); chg_idx = sorted(k for k in b_idx if k in a_idx and a_idx[k] != b_idx[k])
    check('IDENTITY indexes: only indexes of the 4 new tables (10)', len(new_idx) == 10 and all(any(t in k for t in NEW_TABLES) for k in new_idx) and not chg_idx and not [k for k in b_idx if k not in a_idx], (new_idx, chg_idx))
    ok, passes, why = run_suite(db, 'cand', SUITE)
    check('SQL suite %s GREEN: %d assertions passed (>= 250 required)' % (SUITE, len(passes)), ok and len(passes) >= 250, why or 'passes=%d' % len(passes))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError as e:
        twice = 'SO_PETUGAS_SOURCE_CHANGED' in str(e)
    check('second application of the migration fails closed (precondition: already installed)', twice)
    clone(db, 'rb'); apply_cand(db, 'rb'); rb = rollback_sql()
    (EVID / 'ROLLBACK.sql').write_text('begin;\n' + rb + 'commit;\n')
    apply(db, 'rb', rb, later=False)
    r_fn = {norm(k): v for k, v in digest(db, 'rb', FN_Q).items()}
    check('ROLLBACK native: every function digest (definition + ACL + config + owner) equals the pre-candidate chain', r_fn == before, [k for k in set(r_fn) | set(before) if r_fn.get(k) != before.get(k)][:8])
    check('ROLLBACK native: triggers, policies, columns, constraints, indexes equal the pre-candidate chain', digest(db, 'rb', TRG_Q) == b_trg and digest(db, 'rb', POL_Q) == b_pol and digest(db, 'rb', COL_Q) == b_col and digest(db, 'rb', CON_Q) == b_con and digest(db, 'rb', IDX_Q) == b_idx, None)
    rc, out, err = raw(db, SMOKE_AFTER_ROLLBACK, 'rb')
    check('ROLLBACK native: a global SO locks, opens and posts again exactly as before after rollback', rc == 0 and 'POSTS_AGAIN' in out, (out + err)[-300:])
    rc, out, err = raw(db, "select admin_online_private.guard_all()||'/'||admin_online_private.fence_all()", 'cand')
    check('Admin Online: guard_all()/fence_all() on the candidate chain add nothing (0/0)', out.strip() == '0/0', out + err[-200:])
    rc, out, err = raw(db, "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not exists(select 1 from pg_trigger g where g.tgrelid=c.oid and g.tgname='zz_admin_online_write_fence') and c.relname not in ('profiles','user_branches')", 'cand')
    check('Admin Online: every public table (also the 4 new) carries the write fence', out.strip() == '0', out)
    rc, out, err = raw(db, "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prokind='f' and p.prosecdef and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute') and p.prosrc !~ 'admin_online_private\\.deny_admin_online' and p.proname<>'post_online_order' and p.proname not like 'admin\\_online\\_%' and not exists (select 1 from pg_depend d join pg_policy pol on d.classid='pg_policy'::regclass and d.objid=pol.oid where d.refclassid='pg_proc'::regclass and d.refobjid=p.oid)", 'cand')
    check('Admin Online: no client-callable SECURITY DEFINER function lacks deny_admin_online (the 8 new RPCs have it)', out.strip() == '0', out)
    run_combined(db)
    # survey: who writes opname_counts (other writers would need the same audit/guard review)
    srv = subprocess.run(['grep', '-rIl', '-E', "from\\(.opname_counts.\\)", 'src'], cwd=ROOT, capture_output=True, text=True).stdout.split()
    check('SURVEY: app code that writes opname_counts directly (kunciBaris/bukaKunci in opname/actions.ts and kasir actions) - listed for the review brief', True, sorted(srv))


COMBINED = ['so_partial_pagar.sql', 'so_pagar_tambal.sql', 'so_force_reversal.sql', 'so_partial_laporan.sql']

SMOKE_AFTER_ROLLBACK = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('a7600000-0000-4000-8000-000000000001','{"full_name":"RB owner"}');
update profiles set role='OWNER',is_active=true where id='a7600000-0000-4000-8000-000000000001';
insert into branches(id,code,name,type) values('a7600000-0000-4000-8000-0000000000b1','RBA','RB klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('a7600000-0000-4000-8000-0000000000c1','a7600000-0000-4000-8000-0000000000b1','RBW','RB gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban','BEBAN','D',false,true),('810004','Lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
insert into items(id,code,name,unit,item_type,buy_price,sell_price) values('a7600000-0000-4000-8000-0000000000d1','RB-1','Barang RB','PCS','Persediaan',0,1000);
select public.stock_in_fifo('a7600000-0000-4000-8000-0000000000c1','a7600000-0000-4000-8000-0000000000d1',10,100,'fixture','FX-RB',current_date-5,null);
update stock_moves set created_at=now()-interval '10 days' where source='fixture';
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values('a7600000-0000-4000-8000-0000000000e1','OPO.RB','a7600000-0000-4000-8000-0000000000c1','x',now()-interval '2 days');
select set_config('request.jwt.claim.sub','a7600000-0000-4000-8000-000000000001',true);select set_config('request.jwt.claims','{"role":"authenticated"}',true);
insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('a7600000-0000-4000-8000-0000000000e1','a7600000-0000-4000-8000-0000000000d1',8,10);
delete from opname_counts where order_id='a7600000-0000-4000-8000-0000000000e1';
insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('a7600000-0000-4000-8000-0000000000e1','a7600000-0000-4000-8000-0000000000d1',8,10);
select public.post_opname_atomic('a7600000-0000-4000-8000-0000000000e1',current_date,'{}'::jsonb)->>'no_hasil';
select case when (select qty from stock where item_id='a7600000-0000-4000-8000-0000000000d1')=8 and exists(select 1 from opname_results where order_id='a7600000-0000-4000-8000-0000000000e1') then 'POSTS_AGAIN' end;
rollback;
"""


def run_baseline(db, a):
    fresh(db)
    clone(db, 'red')
    rc, out, err = raw(db, (TESTS / SUITE).read_text(), 'red')
    passes = [l for l in err.splitlines() if 'BP_PASS ' in l]; fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    check('RED: suite fails at the baseline (%d failed assertions, %d passed regression assertions that hold on the old chain too)' % (len(fails), len(passes)), rc != 0 and len(fails) >= 100, (rc, len(fails)))
    key = ['S0 tiga tabel baru', 'S1 Owner menugaskan', 'S7 SO global dengan petugas', 'S8 ON: petugas kategori 1 mengunci', 'S10 kunci: satu baris jejak', 'S11 baca: per petugas', 'S12 matriks opname_tugaskan']
    check('RED: the core assertions fail on the old chain (no petugas, no log, no switch)', all(any(f.startswith(k) for f in fails) for k in key), [k for k in key if not any(f.startswith(k) for f in fails)])


# ------------------------------------------------------------------ differential
PLANT_ANCHOR = "insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values(oid,'OPO.DF.'||seed,wh,'Penghitung',now()-interval '2 days');"
OWN = 'd1000000-0000-4000-8000-000000000001'
PLANTS = {
    'plain': '',
    'assigned_off': "insert into public.opname_petugas(order_id,user_id,nama,peran_akun,ditugaskan_oleh) values(oid,'%s','DF owner','OWNER','%s');" % (OWN, OWN),
    'on_owner': "insert into public.opname_petugas(order_id,user_id,nama,peran_akun,ditugaskan_oleh) values(oid,'%s','DF owner','OWNER','%s'); insert into public.opname_petugas_aturan(order_id,wajib) values(oid,true);" % (OWN, OWN),
    'on_other': "insert into public.opname_petugas(order_id,user_id,nama,peran_akun,ditugaskan_oleh) values(oid,'%s','DF owner','OWNER','%s'); insert into public.opname_petugas_aturan(order_id,wajib) values(oid,true);" % (OWN, OWN),
}


def case_sql(cases, plant):
    pre = pg.DIFF_PRELUDE
    assert pre.count(PLANT_ANCHOR) == 1
    pre = pre.replace(PLANT_ANCHOR, PLANT_ANCHOR + ' ' + PLANTS[plant])
    if plant.startswith('on_'):  # with the switch ON every Buka needs a reason (rule under test elsewhere); the fixture's 'reopen' mode supplies one
        d = "    delete from public.opname_counts where order_id=oid and item_id=iid;"
        assert pre.count(d) == 1
        pre = pre.replace(d, "    perform set_config('kamo.opname_buka_alasan','uji diff',true);\n" + d)
    return pre + "".join("select 'CASE '||pg_temp.runcase(%d,%s::jsonb,false)::text;\n" % (c['seed'], "'" + json.dumps(c['spec']).replace("'", "''") + "'") for c in cases) + "rollback;\n"


def run_diff(db, a):
    rnd = random.Random(20261204)
    cases = [pg.gen_case_a(s, rnd) for s in range(1, 161)] + [pg.gen_case_b(s, rnd) for s in range(1001, 1081)]
    fresh(db)
    clone(db, 'old'); clone(db, 'new'); apply_cand(db, 'new')
    runs = {}
    for tag, dbname, plant in (('old', 'old', 'plain'), ('new_plain', 'new', 'plain'), ('new_assigned_off', 'new', 'assigned_off'), ('new_on_owner', 'new', 'on_owner')):
        rc, out, err = raw(db, case_sql(cases, plant), dbname); runs[tag] = pg.parse(out)
        check('DIFF %s: all %d cases executed' % (tag, len(cases)), rc == 0 and len(runs[tag]) == len(cases), (rc, len(runs[tag]), err[-300:]))
    og = runs['old']
    posted = sum(1 for v in og.values() if not v.get('err')); errs = len(og) - posted
    for tag in ('new_plain', 'new_assigned_off', 'new_on_owner'):
        bad = [s for s in og if runs[tag].get(s) != og[s]]
        check('DIFF GLOBAL (%s): %d cases (%d posted, %d refused by the old rules) IDENTICAL to the chain without the candidate: outcome, error text, journals, descriptions, result items, moves, FIFO takes, layers, stock, status, receipt, OPR number' % (tag, len(og), posted, errs),
              not bad and posted >= 120, bad[:3])
    check('DIFF numbering: a refused post never advances the OPR number; a posted one does (candidate chain)', all(v.get('nopr_same') for v in runs['new_plain'].values() if v.get('err')) and all(v.get('nopr_advanced') for v in runs['new_plain'].values() if not v.get('err')), None)
    # digest compare of the whole money path after the full run (rolled back each time): same final aggregate on both chains for one extra stored fingerprint
    q = ("select md5(concat_ws('#',(select count(*) from stock_moves),(select count(*) from journal_entries),(select count(*) from opname_results),(select count(*) from opname_posting_receipts)))")
    rc1, o1, e1 = raw(db, q, 'old'); rc2, o2, e2 = raw(db, q, 'new')
    check('DIFF digest: money-path table counts identical on both clusters after the runs (everything rolled back)', rc1 == 0 and rc2 == 0 and o1 == o2, (o1, o2))


# ------------------------------------------------------------------ mutants
def mutants():
    """(name, [(old, new), ...]) - each old must occur exactly once in the migration text."""
    T = "if not coalesce((select a.wajib from public.opname_petugas_aturan a where a.order_id=v_order),false) then return coalesce(new,old); end if;"
    OWNER_X = "p.is_active and p.role='OWNER')"
    PET = "where g.order_id=v_order and g.user_id=v_uid and g.status='aktif' and (g.category_id is null or g.category_id=v_cat)) then"
    LOGI = "values(new.order_id,new.item_id,'kunci',new.qty_fisik,new.qty_sistem,v_who,v_nama);"
    DENY = " perform admin_online_private.deny_admin_online();\n"
    CHK_BEKU = "raise exception 'SO_PETUGAS: trigger opname_orders_beku_pembuat tidak terpasang sesuai rencana';"
    CREATE_BEKU = "create trigger opname_orders_beku_pembuat before insert or update on public.opname_orders for each row execute function public.opname_orders_beku_pembuat();\n"
    return [
        ('M01 enforcer never enforces (switch ignored)', [(T, "if true then return coalesce(new,old); end if;")]),
        ('M02 enforcer enforces even when the switch is OFF', [(T, "if false then return coalesce(new,old); end if;")]),
        ('M03 enforcer: SQL-editor path (auth.uid null) is refused instead of skipped', [(" if v_uid is null and not v_client then return coalesce(new,old); end if;\n", "")]),
        ('M04 enforcer: INSERT on an existing row (ON CONFLICT DO NOTHING from posting) is checked', [(" if tg_op='INSERT' and exists(select 1 from public.opname_counts c where c.order_id=v_order and c.item_id=v_item) then return new; end if;\n", "")]),
        ('M05 enforcer: Owner exemption removed', [(OWNER_X, "p.is_active and p.role='OWNER_X')")]),
        ('M06 enforcer: Admin also exempt', [(OWNER_X, "p.is_active and p.role in ('OWNER','ADMIN'))")]),
        ('M07 enforcer: revoked (dicabut) petugas still allowed', [(PET, "where g.order_id=v_order and g.user_id=v_uid and (g.category_id is null or g.category_id=v_cat)) then")]),
        ('M08 enforcer: category scope ignored (a category petugas may count every item)', [(PET, "where g.order_id=v_order and g.user_id=v_uid and g.status='aktif') then")]),
        ('M09 enforcer: category comparison inverted', [("(g.category_id is null or g.category_id=v_cat)) then", "(g.category_id is null or g.category_id is distinct from v_cat)) then")]),
        ('M10 enforcer: any petugas of the order passes (user not matched)', [(PET, "where g.order_id=v_order and g.status='aktif' and (g.category_id is null or g.category_id=v_cat)) then")]),
        ('M11 enforcer: deactivated account still counts as petugas', [("join public.profiles gp on gp.id=g.user_id and gp.is_active\n", "join public.profiles gp on gp.id=g.user_id\n")]),
        ('M12 enforcer: Buka reason not required', [("if length(coalesce(v_alasan,''))<3 then", "if false then")]),
        ('M13 enforcer: Buka reason minimum 2 letters', [("if length(coalesce(v_alasan,''))<3 then", "if length(coalesce(v_alasan,''))<2 then")]),
        ('M14 enforcer: parent-deleted DELETE (cascade) is checked as a Buka', [(" if tg_op='DELETE' and not exists(select 1 from public.opname_orders o where o.id=v_order) then return old; end if;\n", "")]),
        ('M15 log: no row on lock', [("insert into public.opname_count_log(order_id,item_id,aksi,qty_fisik,qty_sistem,oleh,oleh_nama) values(new.order_id,new.item_id,'kunci',new.qty_fisik,new.qty_sistem,v_who,v_nama);", "null;")]),
        ('M16 log: actor taken from the client-written locked_by (forgeable)', [(LOGI, "values(new.order_id,new.item_id,'kunci',new.qty_fisik,new.qty_sistem,new.locked_by,v_nama);")]),
        ('M17 log: no row on update', [("if new.qty_fisik is distinct from old.qty_fisik or new.locked_by is distinct from old.locked_by then", "if false then")]),
        ('M18 log: a row on every UPDATE even without change', [("if new.qty_fisik is distinct from old.qty_fisik or new.locked_by is distinct from old.locked_by then", "if true then")]),
        ('M19 log: no row on Buka (delete)', [("insert into public.opname_count_log(order_id,item_id,aksi,qty_fisik,qty_sistem,oleh,oleh_nama,alasan) values(old.order_id,old.item_id,'buka',old.qty_fisik,old.qty_sistem,v_who,v_nama,v_alasan);", "null;")]),
        ('M20 log: Buka reason not recorded', [("values(old.order_id,old.item_id,'buka',old.qty_fisik,old.qty_sistem,v_who,v_nama,v_alasan);", "values(old.order_id,old.item_id,'buka',old.qty_fisik,old.qty_sistem,v_who,v_nama,null);")]),
        ('M21 log: cascade delete of the parent logged as Buka', [("  if exists(select 1 from public.opname_orders o where o.id=old.order_id) then\n   v_alasan:=", "  if true then\n   v_alasan:=")]),
        ('M22 log: lock quantity not recorded', [("values(new.order_id,new.item_id,'kunci',new.qty_fisik,new.qty_sistem,v_who,v_nama);", "values(new.order_id,new.item_id,'kunci',null,new.qty_sistem,v_who,v_nama);")]),
        ('M23 log: append-only protection removed', [("create trigger opname_count_log_protect before update or delete on public.opname_count_log for each row execute function public.opname_count_log_protect();\n", "")]),
        ('M24 log: truncate protection removed', [("create trigger opname_count_log_no_truncate before truncate on public.opname_count_log for each statement execute function public.opname_count_log_protect();\n", "")]),
        ('M25 gate: creator exception removed', [("v_created is not distinct from v_uid) then\n  raise exception 'OPNAME_PETUGAS_BUKAN_PENGATUR: hanya Owner", "false) then\n  raise exception 'OPNAME_PETUGAS_BUKAN_PENGATUR: hanya Owner")]),
        ('M26 gate: ADMIN_UMUM not an assigner', [("p_mode='atur' and not (v_role in ('OWNER','ADMIN','ADMIN_UMUM') or", "p_mode='atur' and not (v_role in ('OWNER','ADMIN') or")]),
        ('M27 gate: assigner role check dropped (any branch member may assign)', [("if p_mode='atur' and not (v_role in ('OWNER','ADMIN','ADMIN_UMUM') or v_created is not distinct from v_uid) then", "if false then")]),
        ('M28 gate: branch access not checked', [(" if not public.user_can_access_branch(v_branch) then raise exception 'OPNAME_PETUGAS_AKSES: perintah opname tidak ditemukan atau tidak dapat diakses' using errcode='42501'; end if;\n", "")]),
        ('M29 gate: FINANCE cannot read the audit', [("p_mode='jejak' and not (v_role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE') or", "p_mode='jejak' and not (v_role in ('OWNER','ADMIN','ADMIN_UMUM') or")]),
        ('M30 gate: audit readable by any branch member', [("if p_mode='jejak' and not (v_role in ('OWNER','ADMIN','ADMIN_UMUM','FINANCE') or v_created is not distinct from v_uid) then", "if false then")]),
        ('M31 gate: inactive account accepted', [("select p.role::text into v_role from public.profiles p where p.id=v_uid and p.is_active;", "select p.role::text into v_role from public.profiles p where p.id=v_uid;")]),
        ('M32 tugaskan: closed SO accepted', [(" select o.status::text into v_status from public.opname_orders o where o.id=p_order for update;\n if v_status is distinct from 'Terbuka' then raise exception 'OPNAME_PETUGAS_TERTUTUP: SO ini sudah selesai atau dibatalkan; petugas tidak bisa diubah.' using errcode='P0001'; end if;\n select p.id,p.full_name", " select o.status::text into v_status from public.opname_orders o where o.id=p_order for update;\n select p.id,p.full_name")]),
        ('M33 tugaskan: inactive target accepted', [("if not found or not v_p.is_active then", "if not found then")]),
        ('M34 tugaskan: Admin Online target accepted', [("if v_p.role='ADMIN_ONLINE' then raise", "if false then raise")]),
        ('M35 tugaskan: eligibility rule (opname_petugas_layak) not applied: other-branch target accepted', [("if not public.opname_petugas_layak(p_user,v_branch) then", "if false then")]),
        ('M36 layak: Owner not eligible without a branch row', [("or p.role::text='OWNER' or (p.role::text='ADMIN'", "or (p.role::text='ADMIN'")]),
        ('M37 tugaskan: category need not be in the SO list', [("   if not exists(select 1 from public.opname_order_items oi join public.items i on i.id=oi.item_id where oi.order_id=p_order and i.category_id=p_category) then", "   if false then")]),
        ('M38 tugaskan: no idempotency (duplicate hits the unique index)', [(" if v_id is not null then return v_id; end if;\n", "")]),
        ('M39 tugaskan: assigner not stamped', [("p_category,auth.uid(),v_peran)\n  returning id into v_id;", "p_category,null,v_peran)\n  returning id into v_id;")]),
        ('M40 cabut: closed SO accepted', [(" select o.status::text into v_status from public.opname_orders o where o.id=v_order for update;\n if v_status is distinct from 'Terbuka' then raise exception 'OPNAME_PETUGAS_TERTUTUP: SO ini sudah selesai atau dibatalkan; petugas tidak bisa diubah.' using errcode='P0001'; end if;\n select * into v_row", " select o.status::text into v_status from public.opname_orders o where o.id=v_order for update;\n select * into v_row")]),
        ('M41 cabut: gap guard removed while switch ON', [("if coalesce((select a.wajib from public.opname_petugas_aturan a where a.order_id=v_order),false) and public.opname_petugas_celah(v_order)>0 then", "if false then")]),
        ('M42 cabut: revoker not stamped', [("dicabut_oleh=auth.uid(),dicabut_at=now()", "dicabut_oleh=null,dicabut_at=now()")]),
        ('M43 cabut: reason not stored', [("dicabut_alasan=nullif(btrim(coalesce(p_alasan,'')),'')", "dicabut_alasan=null")]),
        ('M44 wajib: gap guard removed on ON', [("if p_wajib and public.opname_petugas_celah(p_order)>0 then", "if false then")]),
        ('M45 wajib: closed SO accepted', [(" select o.status::text into v_status from public.opname_orders o where o.id=p_order for update;\n if v_status is distinct from 'Terbuka' then raise exception 'OPNAME_PETUGAS_TERTUTUP: SO ini sudah selesai atau dibatalkan; petugas tidak bisa diubah.' using errcode='P0001'; end if;\n if p_wajib and", " select o.status::text into v_status from public.opname_orders o where o.id=p_order for update;\n if p_wajib and")]),
        ('M46 wajib: switcher not stamped', [("values(p_order,p_wajib,auth.uid(),now())", "values(p_order,p_wajib,null,now())")]),
        ('M47 celah: partial list always covered', [(" return (select count(*)::int from public.opname_order_items oi join public.items i on i.id=oi.item_id\n", " return 0*(select count(*)::int from public.opname_order_items oi join public.items i on i.id=oi.item_id\n")]),
        ('M48 celah: global SO always covered', [(" return case when exists(select 1 from public.opname_petugas g where g.order_id=p_order and g.status='aktif' and g.user_id is not null and g.category_id is null) then 0 else 1 end;", " return 0;")]),
        ('M49 celah: a category petugas covers any item', [("and (g.category_id is null or g.category_id=i.category_id)));\n end if;", "));\n end if;")]),
        ('M50 buka: reason never passed to the log/enforcer', [(" perform set_config('kamo.opname_buka_alasan',coalesce(btrim(p_alasan),''),true);\n", " null;\n")]),
        ('M51 buka: reason leaks to the next Buka (not reset)', [(" perform set_config('kamo.opname_buka_alasan','',true);\n return v_n>0;", " return v_n>0;")]),
        ('M52 buka: always returns true', [(" return v_n>0;", " return true;")]),
        ('M53 buka: SECURITY DEFINER (install check disabled)', [("language plpgsql set search_path='' as $$\ndeclare v_n integer;", "language plpgsql security definer set search_path='' as $$\ndeclare v_n integer;"), ("if exists(select 1 from pg_proc p where p.proname='opname_buka_kunci' and p.prosecdef) then raise exception 'SO_PETUGAS: opname_buka_kunci harus INVOKER'; end if;", "null;")]),
        ('M54 layak: inactive accounts eligible (listed and assignable)', [("where p.id=p_user and p.is_active and p.role::text<>'ADMIN_ONLINE'", "where p.id=p_user and p.role::text<>'ADMIN_ONLINE'")]),
        ('M55 layak: Admin Online eligible', [("where p.id=p_user and p.is_active and p.role::text<>'ADMIN_ONLINE'", "where p.id=p_user and p.is_active")]),
        ('M56 layak: any branch membership counts (branch not matched)', [("exists(select 1 from public.user_branches ub where ub.user_id=p.id and ub.branch_id=p_branch)", "exists(select 1 from public.user_branches ub where ub.user_id=p.id)")]),
        ('M57 calon: list ignores the eligibility rule (old predicate: every Owner/Admin listed)', [("  where public.opname_petugas_layak(p.id,v_branch)\n", "  where p.is_active and p.role::text<>'ADMIN_ONLINE' and (p.role::text in ('OWNER','ADMIN') or exists(select 1 from public.user_branches ub where ub.user_id=p.id and ub.branch_id=v_branch))\n")]),
        ('M58 baca: locked-row count from the forgeable locked_by', [("coalesce((select l.oleh from public.opname_count_log l where l.order_id=c.order_id and l.item_id=c.item_id and l.aksi in ('kunci','ubah') order by l.id desc limit 1),c.locked_by) as oleh\n  from public.opname_counts c where c.order_id=p_order),", "c.locked_by as oleh\n  from public.opname_counts c where c.order_id=p_order),")]),
        ('M59 baca: boleh_atur always true', [(" v_atur:=v_priv or exists(select 1 from public.opname_orders o where o.id=p_order and o.created_by is not distinct from auth.uid());", " v_atur:=true;")]),
        ('M60 ringkas: revoked petugas listed', [("join public.opname_petugas g on g.order_id=o.id and g.status='aktif'\n  where o.id=any(p_orders) group by o.id;", "join public.opname_petugas g on g.order_id=o.id\n  where o.id=any(p_orders) group by o.id;")]),
        ('M61 ringkas: branch filter removed (other branches visible)', [("join ok_branch k on k.id=w.branch_id ", "")]),
        ('M62 ringkas: no cap on the order list', [("if coalesce(cardinality(p_orders),0)>500 then", "if false then")]),
        ('M63 dikunci_oleh: ignores the log (locked_by only)', [("cross join lateral (select coalesce((select l.oleh from public.opname_count_log l where l.order_id=c.order_id and l.item_id=c.item_id and l.aksi in ('kunci','ubah') order by l.id desc limit 1),c.locked_by) as oleh) x", "cross join lateral (select c.locked_by as oleh) x")]),
        ('M64 petugas protect: identity unfrozen', [(" if new.id is distinct from old.id or new.order_id is distinct from old.order_id or (new.user_id is distinct from old.user_id and new.user_id is not null)\n", " if false and (new.id is distinct from old.id or new.order_id is distinct from old.order_id or (new.user_id is distinct from old.user_id and new.user_id is not null))\n")]),
        ('M65 petugas protect: delete allowed', [("   raise exception 'Petugas opname tidak boleh dihapus; cabut tugasnya (status dicabut).' using errcode='42501';", "   null;")]),
        ('M66 petugas protect: revoked row can be re-activated', [(" if old.status='dicabut' and new.status is distinct from old.status then", " if false and old.status='dicabut' and new.status is distinct from old.status then")]),
        ('M67 petugas protect: truncate allowed', [("create trigger opname_petugas_no_truncate before truncate on public.opname_petugas for each statement execute function public.opname_petugas_protect();\n", "")]),
        ('M68 ACL: petugas table readable by authenticated (install check disabled)', [("revoke all on table public.opname_petugas from public,anon,authenticated,service_role;", "revoke all on table public.opname_petugas from public,anon,service_role; revoke insert,update,delete,truncate,references,trigger on table public.opname_petugas from authenticated;"), (" if has_table_privilege('authenticated','public.opname_petugas','SELECT') or", " if false or")]),
        ('M69 ACL: jejak table writable by authenticated (install check disabled)', [("revoke all on table public.opname_count_log from public,anon,authenticated,service_role;", "revoke all on table public.opname_count_log from public,anon,service_role; revoke update,delete,truncate,references,trigger on table public.opname_count_log from authenticated;"), ("  or has_table_privilege('authenticated','public.opname_count_log','SELECT') or has_table_privilege('authenticated','public.opname_count_log','INSERT')", "  or false")]),
        ('M70 ACL: tugaskan executable by anon (install check disabled)', [("revoke all on function public.opname_tugaskan(uuid,uuid,uuid) from public,anon,service_role;", "revoke all on function public.opname_tugaskan(uuid,uuid,uuid) from public,service_role;"), ("or has_function_privilege('anon','public.'||f,'EXECUTE') or has_function_privilege('service_role','public.'||f,'EXECUTE') then\n   raise exception 'SO_PETUGAS: ACL fungsi % salah',f;", "or false then\n   raise exception 'SO_PETUGAS: ACL fungsi % salah',f;")]),
        ('M71 ACL: internal gerbang executable by authenticated (install check disabled)', [("revoke all on function public.opname_petugas_gerbang(uuid,text) from public,anon,authenticated,service_role;", "grant execute on function public.opname_petugas_gerbang(uuid,text) to authenticated;"), ("if has_function_privilege('authenticated','public.'||f,'EXECUTE') or has_function_privilege('anon','public.'||f,'EXECUTE') or has_function_privilege('service_role','public.'||f,'EXECUTE') then\n   raise exception 'SO_PETUGAS: fungsi internal", "if false then\n   raise exception 'SO_PETUGAS: fungsi internal")]),
        ('M72 RLS off on the petugas table (install check disabled)', [("alter table public.opname_petugas enable row level security;\n", ""), ("if not (select c.relrowsecurity from pg_class c where c.oid='public.opname_petugas'::regclass) or", "if false or")]),
        ('M73 Admin Online fence missing on the new tables', [("foreach t in array array['opname_petugas','opname_petugas_aturan','opname_count_log','opname_petugas_aturan_log'] loop", "foreach t in array array[]::text[] loop")]),
        ('M74 Admin Online guard removed from tugaskan (token kept in a comment)', [("create function public.opname_tugaskan(uuid,uuid,uuid) returns uuid\n", "create function public.opname_tugaskan(uuid,uuid,uuid) returns uuid\n")]),
        ('M75 Admin Online guard removed from jejak (token kept in a comment)', [("language plpgsql stable security definer set search_path='' as $$\nbegin\n perform admin_online_private.deny_admin_online();\n perform public.opname_petugas_gerbang(p_order,'jejak');", "language plpgsql stable security definer set search_path='' as $$\nbegin\n perform 1; /* admin_online_private.deny_admin_online */\n perform public.opname_petugas_gerbang(p_order,'jejak');")]),
        ('M76 enforcer trigger lacks DELETE (install check disabled)', [("create trigger opname_counts_d_petugas_wajib before insert or update or delete on public.opname_counts", "create trigger opname_counts_d_petugas_wajib before insert or update on public.opname_counts"), ("(t.tgtype & 28)=28)\n  or not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname='opname_counts_z_log'", "(t.tgtype & 28)=20)\n  or not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname='opname_counts_z_log'")]),
        ('M77 enforcer trigger lacks UPDATE (install check disabled)', [("create trigger opname_counts_d_petugas_wajib before insert or update or delete on public.opname_counts", "create trigger opname_counts_d_petugas_wajib before insert or delete on public.opname_counts"), ("(t.tgtype & 28)=28)\n  or not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname='opname_counts_z_log'", "(t.tgtype & 28)=12)\n  or not exists(select 1 from pg_trigger t where t.tgrelid='public.opname_counts'::regclass and t.tgname='opname_counts_z_log'")]),
        # ---- review round 1 (F1 created_by guard, F3 switch/revoke rules + history, F5 client roles, F6 eligibility, F7 caps)
        ('N01 F1 guard trigger never created (install check relaxed)', [(CREATE_BEKU, ""), (CHK_BEKU, "null;")]),
        ('N02 F1 insert: created_by not stamped from auth.uid()', [("if current_user in ('authenticated','anon') then new.created_by:=auth.uid(); end if;", "null;")]),
        ('N03 F1 insert: client-claimed created_by kept when given', [("if current_user in ('authenticated','anon') then new.created_by:=auth.uid(); end if;", "if current_user in ('authenticated','anon') then new.created_by:=coalesce(new.created_by,auth.uid()); end if;")]),
        ('N04 F1 update: change of created_by not refused', [("elsif current_user in ('authenticated','anon') and new.created_by is distinct from old.created_by then", "elsif false and new.created_by is distinct from old.created_by then")]),
        ('N05 F1 update: refusal blind to NULL (old NULL -> self allowed)', [("elsif current_user in ('authenticated','anon') and new.created_by is distinct from old.created_by then", "elsif current_user in ('authenticated','anon') and new.created_by <> old.created_by then")]),
        ('N06 F1 update: anon not covered', [("elsif current_user in ('authenticated','anon') and new.created_by is distinct from old.created_by then", "elsif current_user in ('authenticated') and new.created_by is distinct from old.created_by then")]),
        ('N07 F1 insert: anon not covered', [("if current_user in ('authenticated','anon') then new.created_by:=auth.uid(); end if;", "if current_user in ('authenticated') then new.created_by:=auth.uid(); end if;")]),
        ('N08 F1 update: refusal also hits superuser/maintenance', [("elsif current_user in ('authenticated','anon') and new.created_by is distinct from old.created_by then", "elsif new.created_by is distinct from old.created_by then")]),
        ('N09 F1 guard function SECURITY DEFINER (current_user = owner, never a client; install check relaxed)', [("create function public.opname_orders_beku_pembuat() returns trigger\nlanguage plpgsql set search_path=''", "create function public.opname_orders_beku_pembuat() returns trigger\nlanguage plpgsql security definer set search_path=''"), (CHK_BEKU, "null;")]),
        ('N10 F1 trigger only BEFORE UPDATE (INSERT missing; install check relaxed)', [("create trigger opname_orders_beku_pembuat before insert or update on", "create trigger opname_orders_beku_pembuat before update on"), (CHK_BEKU, "null;")]),
        ('N11 F1 trigger only BEFORE INSERT (UPDATE missing; install check relaxed)', [("create trigger opname_orders_beku_pembuat before insert or update on", "create trigger opname_orders_beku_pembuat before insert on"), (CHK_BEKU, "null;")]),
        ('N12 F3 switch: gate mode atur (creator cashier may switch)', [("perform public.opname_petugas_gerbang(p_order,'sakelar');", "perform public.opname_petugas_gerbang(p_order,'atur');")]),
        ('N13 F3 switch gate: Admin Umum not allowed', [("if p_mode='sakelar' and v_role not in ('OWNER','ADMIN','ADMIN_UMUM') then", "if p_mode='sakelar' and v_role not in ('OWNER','ADMIN') then")]),
        ('N14 F3 switch gate: role check dropped', [("if p_mode='sakelar' and v_role not in ('OWNER','ADMIN','ADMIN_UMUM') then", "if false and v_role not in ('OWNER','ADMIN','ADMIN_UMUM') then")]),
        ('N15 F3 revoke: protection of Owner/Admin-chosen petugas removed', [("if v_peran not in ('OWNER','ADMIN','ADMIN_UMUM') and (v_row.ditugaskan_peran is null or", "if false and (v_row.ditugaskan_peran is null or")]),
        ('N16 F3 revoke: petugas without a recorded assigner role not protected', [("(v_row.ditugaskan_peran is null or v_row.ditugaskan_peran in ('OWNER','ADMIN','ADMIN_UMUM'))", "(v_row.ditugaskan_peran in ('OWNER','ADMIN','ADMIN_UMUM'))")]),
        ('N17 F3 revoke: Admin Umum-chosen petugas not protected', [("(v_row.ditugaskan_peran is null or v_row.ditugaskan_peran in ('OWNER','ADMIN','ADMIN_UMUM'))", "(v_row.ditugaskan_peran is null or v_row.ditugaskan_peran in ('OWNER','ADMIN'))")]),
        ('N18 F3 revoke: Admin Umum cannot revoke protected petugas', [("if v_peran not in ('OWNER','ADMIN','ADMIN_UMUM') and (v_row.ditugaskan_peran is null", "if v_peran not in ('OWNER','ADMIN') and (v_row.ditugaskan_peran is null")]),
        ('N19 F3 tugaskan: assigner role not stamped', [("p_category,auth.uid(),v_peran)\n  returning id into v_id;", "p_category,auth.uid(),null)\n  returning id into v_id;")]),
        ('N20 F3 protect: assigner role snapshot can be edited', [(" or new.ditugaskan_peran is distinct from old.ditugaskan_peran\n", "\n")]),
        ('N21 F3 baca: boleh_sakelar always true', [(" v_sak:=v_priv;", " v_sak:=true;")]),
        ('N22 F3 baca: boleh_cabut ignores assigner role (always as boleh_atur)', [("(v_atur and (v_priv or (g.ditugaskan_peran is not null and g.ditugaskan_peran not in ('OWNER','ADMIN','ADMIN_UMUM'))))", "v_atur")]),
        ('N23 F3 baca: riwayat_sakelar not returned', [("'riwayat_sakelar',v_riw", "'riwayat_sakelar','[]'::jsonb")]),
        ('N24 F3 history: log trigger never created', [("create trigger opname_petugas_aturan_z_log after insert or update or delete on public.opname_petugas_aturan for each row execute function public.opname_petugas_aturan_log_isi();\n", "")]),
        ('N25 F3 history: row on every write even without change', [("if v_lama is distinct from v_baru then", "if true then")]),
        ('N26 F3 history: actor not recorded', [("values(coalesce(new.order_id,old.order_id),v_lama,v_baru,v_who,v_nama);", "values(coalesce(new.order_id,old.order_id),v_lama,v_baru,null,v_nama);")]),
        ('N27 F3 history: parent-deleted cascade logged as a change', [("  if not exists(select 1 from public.opname_orders o where o.id=old.order_id) then return null; end if;\n", "")]),
        ('N28 F3 history: DELETE not logged', [("create trigger opname_petugas_aturan_z_log after insert or update or delete on", "create trigger opname_petugas_aturan_z_log after insert or update on")]),
        ('N29 F3 history: old/new swapped', [("values(coalesce(new.order_id,old.order_id),v_lama,v_baru,v_who,v_nama);", "values(coalesce(new.order_id,old.order_id),v_baru,v_lama,v_who,v_nama);")]),
        ('N30 F3 history: append-only protection removed', [("create trigger opname_petugas_aturan_log_protect before update or delete on public.opname_petugas_aturan_log for each row execute function public.opname_petugas_aturan_log_protect();\n", "")]),
        ('N31 F3 history: truncate protection removed', [("create trigger opname_petugas_aturan_log_no_truncate before truncate on public.opname_petugas_aturan_log for each statement execute function public.opname_petugas_aturan_log_protect();\n", "")]),
        ('N32 F3 history: no Admin Online fence on the history table', [("'opname_count_log','opname_petugas_aturan_log'] loop", "'opname_count_log'] loop")]),
        ('N33 F3 history: table readable/writable by clients (install check relaxed)', [("revoke all on table public.opname_petugas_aturan_log from public,anon,authenticated,service_role;", "revoke all on table public.opname_petugas_aturan_log from public,anon,service_role; revoke insert,update,delete,truncate,references,trigger on table public.opname_petugas_aturan_log from authenticated;"), ("raise exception 'SO_PETUGAS: tabel riwayat sakelar tidak boleh dapat diakses klien';", "null;")]),
        ('N34 F5 enforcer: client roles exempt like SQL editor (v_client constant false)', [("v_client boolean:=coalesce(current_setting('role',true),'') in ('authenticated','anon');", "v_client boolean:=false;")]),
        ('N35 F5 enforcer: anon not treated as client', [("v_client boolean:=coalesce(current_setting('role',true),'') in ('authenticated','anon');", "v_client boolean:=coalesce(current_setting('role',true),'') in ('authenticated');")]),
        ('N36 F5 enforcer: authenticated not treated as client', [("v_client boolean:=coalesce(current_setting('role',true),'') in ('authenticated','anon');", "v_client boolean:=coalesce(current_setting('role',true),'') in ('anon');")]),
        ('N37 F5 enforcer: wrong detector (current_user inside DEFINER = owner, never a client)', [("v_client boolean:=coalesce(current_setting('role',true),'') in ('authenticated','anon');", "v_client boolean:=current_user::text in ('authenticated','anon');")]),
        ('N38 F5 enforcer: exemption reverted to every auth.uid() null', [(" if v_uid is null and not v_client then return coalesce(new,old); end if;\n", " if v_uid is null then return coalesce(new,old); end if;\n")]),
        ('N39 F5 enforcer: service_role/DBA also refused (exemption removed for non-clients)', [(" if v_uid is null and not v_client then return coalesce(new,old); end if;\n", " if v_uid is null and v_client then return coalesce(new,old); end if;\n")]),
        ('N40 F6 layak: Admin eligible regardless of all_branches', [("(p.role::text='ADMIN' and coalesce(c.all_branches,true))", "p.role::text='ADMIN'")]),
        ('N41 F6 layak: Admin never eligible via capability', [("(p.role::text='ADMIN' and coalesce(c.all_branches,true))", "false")]),
        ('N42 F6 layak: missing capability row defaults to no access for Admin', [("(p.role::text='ADMIN' and coalesce(c.all_branches,true))", "(p.role::text='ADMIN' and coalesce(c.all_branches,false))")]),
        ('N43 F6 layak: capability join missing (Admin eligible via any row)', [("left join public.role_capabilities c on c.role=p.role", "left join public.role_capabilities c on true")]),
        ('N44 F6 layak: function callable by clients (install check relaxed)', [("revoke all on function public.opname_petugas_layak(uuid,uuid) from public,anon,authenticated,service_role;", "grant execute on function public.opname_petugas_layak(uuid,uuid) to authenticated;"), ("if has_function_privilege('authenticated','public.'||f,'EXECUTE') or has_function_privilege('anon','public.'||f,'EXECUTE') or has_function_privilege('service_role','public.'||f,'EXECUTE') then\n   raise exception 'SO_PETUGAS: fungsi internal", "if false then\n   raise exception 'SO_PETUGAS: fungsi internal")]),
        ('N45 F6 calon: extra column returned', [("returns table(user_id uuid,full_name text,role text)", "returns table(user_id uuid,full_name text,role text,x int)"), ("p.role::text from public.profiles p\n  where public.opname_petugas_layak(p.id,v_branch)", "p.role::text,1 from public.profiles p\n  where public.opname_petugas_layak(p.id,v_branch)")]),
        ('N46 F7 buka: reason length not capped in the RPC', [("if length(btrim(coalesce(p_alasan,'')))>300 then raise exception 'OPNAME_BUKA_ALASAN: alasan Buka terlalu panjang", "if false then raise exception 'OPNAME_BUKA_ALASAN: alasan Buka terlalu panjang")]),
        ('N47 F7 buka: cap off by one (301 accepted by the RPC)', [("if length(btrim(coalesce(p_alasan,'')))>300 then raise exception 'OPNAME_BUKA_ALASAN: alasan Buka terlalu panjang", "if length(btrim(coalesce(p_alasan,'')))>301 then raise exception 'OPNAME_BUKA_ALASAN: alasan Buka terlalu panjang")]),
        ('N48 F7 buka: cap counts the untrimmed text', [("if length(btrim(coalesce(p_alasan,'')))>300 then raise exception 'OPNAME_BUKA_ALASAN: alasan Buka terlalu panjang", "if length(coalesce(p_alasan,''))>300 then raise exception 'OPNAME_BUKA_ALASAN: alasan Buka terlalu panjang")]),
        ('N49 F7 jejak: CHECK on the reason length removed', [(",\n constraint opname_count_log_alasan_ck check (alasan is null or length(alasan)<=300)", "")]),
        ('N50 F7 cabut: reason length not capped in the RPC', [("if length(btrim(coalesce(p_alasan,'')))>300 then raise exception 'OPNAME_PETUGAS_INPUT: alasan terlalu panjang", "if false then raise exception 'OPNAME_PETUGAS_INPUT: alasan terlalu panjang")]),
        ('N51 F7 cabut: cap off by one', [("if length(btrim(coalesce(p_alasan,'')))>300 then raise exception 'OPNAME_PETUGAS_INPUT: alasan terlalu panjang", "if length(btrim(coalesce(p_alasan,'')))>301 then raise exception 'OPNAME_PETUGAS_INPUT: alasan terlalu panjang")]),
        ('N52 F7 petugas: CHECK on dicabut_alasan removed', [(",\n constraint opname_petugas_alasan_ck check (dicabut_alasan is null or length(dicabut_alasan)<=300)", "")]),
        ('N53 F7 jejak: sequence usable by clients (install check relaxed)', [("revoke all on sequence public.opname_count_log_id_seq from public,anon,authenticated,service_role;\n", ""), ("raise exception 'SO_PETUGAS: urutan identitas tabel jejak tidak boleh dapat dipakai klien';", "null;")]),
        ('N54 F7 riwayat sakelar: sequence usable by clients (install check relaxed)', [("revoke all on sequence public.opname_petugas_aturan_log_id_seq from public,anon,authenticated,service_role;\n", ""), ("raise exception 'SO_PETUGAS: urutan identitas tabel jejak tidak boleh dapat dipakai klien';", "null;")]),
    ]


def mutants_fix():
    """M74 needs the tugaskan body anchor: perform deny line right after 'begin' of opname_tugaskan."""
    ms = mutants()
    out = []
    for name, edits in ms:
        if name.startswith('M74'):
            edits = [("begin\n perform admin_online_private.deny_admin_online();\n if p_order is null or p_user is null then", "begin\n perform 1; /* admin_online_private.deny_admin_online */\n if p_order is null or p_user is null then")]
        out.append((name, edits))
    return out


def run_mutations(db, a):
    fresh(db)
    base = cand_text()
    clone(db, 'ctl'); apply_cand(db, 'ctl', base)
    ok, passes, why = run_suite(db, 'ctl', SUITE)
    check('CONTROL: unmutated candidate passes the suite (%d assertions)' % len(passes), ok, why)
    want = len(passes)
    only = os.environ.get('PT_ONLY', '').split(',') if os.environ.get('PT_ONLY') else None
    killed = 0; total = 0; detail = {}
    for name, edits in mutants_fix():
        if only and not any(name.startswith(o) for o in only): continue
        total += 1
        bad_anchor = [o[:70] for o, n in edits if base.count(o) != 1]
        if bad_anchor:
            check('MUTANT ' + name + ' (anchor found exactly once)', False, bad_anchor); detail[name] = dict(killed=False, why='anchor'); continue
        mutated = base
        for o, n in edits: mutated = mutated.replace(o, n)
        if mutated == base:
            check('MUTANT ' + name + ' changes the text', False, 'no-op'); detail[name] = dict(killed=False, why='no-op'); continue
        clone(db, 'mut')
        try:
            apply_cand(db, 'mut', mutated)
        except RuntimeError as e:
            killed += 1; detail[name] = dict(killed=True, how='apply-fails', why=str(e)[:160].replace('\n', ' '))
            check('MUTANT ' + name + ' -> killed (does not even apply: %s)' % str(e)[:100].replace('\n', ' '), True); continue
        ok, passes, why = run_suite(db, 'mut', SUITE)
        dead = not ok or len(passes) < want
        killed += dead
        detail[name] = dict(killed=dead, how='suite' if dead else 'SURVIVED', why=why[:160])
        check('MUTANT ' + name + ' -> %s' % ('KILLED: ' + why[:100] if dead else 'SURVIVED (suite still green, %d)' % len(passes)), dead, why)
    check('MUTANTS killed %d / %d (>= 30 required)' % (killed, total), killed == total and (total >= 30 or only is not None))
    (EVID / 'mutants-detail.json').write_text(json.dumps(detail, indent=1, ensure_ascii=False))


# ------------------------------------------------------------------ concurrency
CONC_FIX = r"""
begin;
insert into auth.users(id,raw_user_meta_data) select ('cc100000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,jsonb_build_object('full_name','CC akun '||n) from generate_series(1,4) n;
update profiles set role='OWNER',is_active=true where id='cc100000-0000-4000-8000-000000000001';
update profiles set role='STAFF',is_active=true where id in('cc100000-0000-4000-8000-000000000002','cc100000-0000-4000-8000-000000000003','cc100000-0000-4000-8000-000000000004');
insert into role_modules(role,module_id) values('STAFF','pos') on conflict do nothing;
insert into role_capabilities(role,all_branches,create_accounts) values('STAFF',false,false) on conflict(role) do update set all_branches=false;
insert into branches(id,code,name,type) values('cc200000-0000-4000-8000-000000000001','CCA','CC klinik','KLINIK');
insert into user_branches(user_id,branch_id) select ('cc100000-0000-4000-8000-0000000000'||lpad(n::text,2,'0'))::uuid,'cc200000-0000-4000-8000-000000000001' from generate_series(2,4) n;
insert into warehouses(id,branch_id,code,name,type) values('cc300000-0000-4000-8000-000000000001','cc200000-0000-4000-8000-000000000001','CCW','CC gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban','BEBAN','D',false,true),('810004','Lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
grant select,insert,update,delete on public.opname_counts,public.opname_order_items,public.opname_orders,public.opname_results to authenticated;
insert into items(id,code,name,unit,item_type,buy_price,sell_price) select ('cc400000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,'CC-'||i,'Barang CC '||i,'PCS','Persediaan',0,1000 from generate_series(1,12) i;
select public.stock_in_fifo('cc300000-0000-4000-8000-000000000001',('cc400000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,10,100,'fixture','FX-CC-'||i,current_date-5,null) from generate_series(1,12) i;
update stock_moves set created_at=now()-interval '10 days' where source='fixture';
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at,created_by) select ('cc500000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,'OPO.CC.'||i,'cc300000-0000-4000-8000-000000000001','x',now()-interval '2 days','cc100000-0000-4000-8000-000000000002' from generate_series(1,8) i;
commit;
"""
U = lambda n: "cc100000-0000-4000-8000-0000000000%02d" % n
IT = lambda i: "cc400000-0000-4000-8000-0000000000%02d" % i
OD = lambda i: "cc500000-0000-4000-8000-0000000000%02d" % i
AS = lambda n: "select set_config('request.jwt.claim.sub','%s',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false); set role authenticated;" % U(n)


def run_conc(db, a):
    fresh(db)
    clone(db, 'conc'); apply_cand(db, 'conc')
    rc, out, err = raw(db, CONC_FIX, 'conc'); assert rc == 0, err
    q = lambda s: q1(db, 'conc', s)
    tug = lambda o, u: f"select public.opname_tugaskan('{OD(o)}','{U(u)}',null);"
    lock = lambda o, i, v=5: f"insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem,locked_by) values('{OD(o)}','{IT(i)}',{v},999,null) on conflict(order_id,item_id) do nothing;"
    # 1. two sessions assign the same account at once: one row, both return the same id, no error
    a1 = Sess(db, 'conc', AS(2) + "begin; " + tug(1, 3) + " /* conc-hold1 */ select pg_sleep(2.0); commit;")
    ok1 = sleeping(db, 'conc', 'conc-hold1')
    b1 = Sess(db, 'conc', AS(2) + "/* conc-tug1 */ " + tug(1, 3))
    ok2 = waiting(db, 'conc', 'conc-tug1')
    ra, rb = a1.done(), b1.done()
    check('CONC 1 two sessions assign the same account at once: the second waits on the order lock, then returns the same assignment (1 active row, no error)',
          ok1 and ok2 and ra[0] == 0 and rb[0] == 0 and q(f"select count(*) from opname_petugas where order_id='{OD(1)}' and status='aktif'") == '1', (ok1, ok2, ra[2][-150:], rb[2][-150:]))
    # (review 1: the switch can only be flipped by Owner/Admin/Admin Umum, so races use U(1)=Owner for it; U(2) is the cashier creator)
    # 2. revoking a petugas while the switch is ON versus that petugas locking: the lock waits on the order lock and is refused afterwards
    raw(db, "select set_config('request.jwt.claim.sub','%s',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false); %s %s select set_config('request.jwt.claim.sub','%s',false); select public.opname_petugas_wajib('%s',true);" % (U(2), tug(2, 3), tug(2, 4), U(1), OD(2)), 'conc')
    pid = q(f"select id from opname_petugas where order_id='{OD(2)}' and user_id='{U(3)}' and status='aktif'")
    a2 = Sess(db, 'conc', AS(2) + f"begin; select public.opname_cabut_tugas('{pid}','konkurensi'); /* conc-hold2 */ select pg_sleep(2.0); commit;")
    ok1 = sleeping(db, 'conc', 'conc-hold2')
    b2 = Sess(db, 'conc', AS(3) + "/* conc-lock2 */ " + lock(2, 2))
    ok2 = waiting(db, 'conc', 'conc-lock2')
    ra, rb = a2.done(), b2.done()
    check('CONC 2 petugas revoked (switch ON) while that petugas locks: the lock waits on the order lock, then is refused OPNAME_PETUGAS_WAJIB; no count row',
          ok1 and ok2 and ra[0] == 0 and rb[0] != 0 and 'OPNAME_PETUGAS_WAJIB' in rb[2] and q(f"select count(*) from opname_counts where order_id='{OD(2)}'") == '0', (ok1, ok2, ra[2][-150:], rb[2][-200:]))
    # 3. a lock in flight (switch OFF) versus turning the switch ON by the owner: the switch waits, the lock survives, later non-petugas locks are refused
    raw(db, "select set_config('request.jwt.claim.sub','%s',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false); %s" % (U(2), tug(3, 3)), 'conc')
    a3 = Sess(db, 'conc', AS(4) + "begin; " + lock(3, 3) + " /* conc-hold3 */ select pg_sleep(2.0); commit;")
    ok1 = sleeping(db, 'conc', 'conc-hold3')
    b3 = Sess(db, 'conc', AS(1) + f"/* conc-wajib3 */ select public.opname_petugas_wajib('{OD(3)}',true);")
    ok2 = waiting(db, 'conc', 'conc-wajib3')
    ra, rb = a3.done(), b3.done()
    rc4 = Sess(db, 'conc', AS(4) + lock(3, 4)).done()
    check('CONC 3 a lock in flight (switch OFF) versus switching ON: the switch waits for the lock, the earlier lock stays (1 row), a later lock by a non-petugas is refused',
          ok1 and ok2 and ra[0] == 0 and rb[0] == 0 and q(f"select count(*) from opname_counts where order_id='{OD(3)}'") == '1' and rc4[0] != 0 and 'OPNAME_PETUGAS_WAJIB' in rc4[2], (ok1, ok2, ra[2][-120:], rb[2][-120:], rc4[2][-150:]))
    # 4. posting versus assignment: the assignment holds the order lock, the post waits, both succeed (no deadlock)
    raw(db, "select set_config('request.jwt.claim.sub','%s',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false); %s" % (U(2), lock(4, 4, 7)), 'conc')
    a4 = Sess(db, 'conc', AS(2) + "begin; " + tug(4, 3) + " /* conc-hold4 */ select pg_sleep(2.0); commit;")
    ok1 = sleeping(db, 'conc', 'conc-hold4')
    b4 = Sess(db, 'conc', AS(2) + f"/* conc-post4 */ select public.post_opname_atomic('{OD(4)}',current_date,'{{}}'::jsonb)->>'no_hasil';")
    ok2 = waiting(db, 'conc', 'conc-post4')
    ra, rb = a4.done(), b4.done()
    check('CONC 4 assignment holds the order lock while a post waits: both succeed, no deadlock; stock 10 -> 7; SO Selesai',
          ok1 and ok2 and ra[0] == 0 and rb[0] == 0 and q(f"select qty::numeric(20,2)::text from stock where item_id='{IT(4)}'") == '7.00' and q(f"select status::text from opname_orders where id='{OD(4)}'") == 'Selesai', (ok1, ok2, ra[2][-120:], rb[2][-150:]))
    # 5. Buka (delete) in flight versus posting: no deadlock, the post waits and then sees the row gone (nothing to count for that item)
    raw(db, "select set_config('request.jwt.claim.sub','%s',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false); %s %s" % (U(2), lock(5, 5, 8), lock(5, 6, 6)), 'conc')
    a5 = Sess(db, 'conc', AS(2) + f"begin; select public.opname_buka_kunci('{OD(5)}','{IT(5)}','konkurensi uji'); /* conc-hold5 */ select pg_sleep(2.0); commit;")
    ok1 = sleeping(db, 'conc', 'conc-hold5')
    b5 = Sess(db, 'conc', AS(2) + f"/* conc-post5 */ select public.post_opname_atomic('{OD(5)}',current_date,'{{}}'::jsonb)->>'no_hasil';")
    ok2 = waiting(db, 'conc', 'conc-post5')
    ra, rb = a5.done(), b5.done()
    check('CONC 5 Buka in flight versus a post: the post waits on the order lock (no deadlock), then posts only the remaining locked item: item 5 stays 10, item 6 10 -> 6',
          ok1 and ok2 and ra[0] == 0 and rb[0] == 0 and q(f"select qty::numeric(20,2)::text from stock where item_id='{IT(5)}'") == '10.00' and q(f"select qty::numeric(20,2)::text from stock where item_id='{IT(6)}'") == '6.00', (ok1, ok2, ra[2][-120:], rb[2][-150:]))
    check('CONC 5b the audit shows the lock, the Buka with its reason and the second lock', q(f"select string_agg(aksi||':'||coalesce(alasan,'-'),',' order by id) from opname_count_log where order_id='{OD(5)}' and item_id='{IT(5)}'") == 'kunci:-,buka:konkurensi uji', None)
    # 6. concurrent locks by two petugas on different items: both go through (no lock-order inversion), audit has both
    raw(db, "select set_config('request.jwt.claim.sub','%s',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false); %s %s select set_config('request.jwt.claim.sub','%s',false); select public.opname_petugas_wajib('%s',true);" % (U(2), tug(6, 3), tug(6, 4), U(1), OD(6)), 'conc')
    s3 = Sess(db, 'conc', AS(3) + "begin; " + lock(6, 7) + " select pg_sleep(1.0); commit;")
    s4 = Sess(db, 'conc', AS(4) + "begin; " + lock(6, 8) + " select pg_sleep(1.0); commit;")
    ra, rb = s3.done(), s4.done()
    check('CONC 6 two petugas lock different items at the same time (switch ON): both succeed, 2 rows, 2 audit rows with their own actors',
          ra[0] == 0 and rb[0] == 0 and q(f"select count(*) from opname_counts where order_id='{OD(6)}'") == '2' and q(f"select count(distinct oleh) from opname_count_log where order_id='{OD(6)}'") == '2', (ra[2][-150:], rb[2][-150:]))
    check('CONC after all races: every stock row equals its layers; trial balance zero', q("select count(*) from stock s where greatest(s.qty,0)<>(select coalesce(sum(l.qty_left),0) from stock_layers l where l.warehouse_id=s.warehouse_id and l.item_id=s.item_id)") == '0' and q("select coalesce(sum(debit-credit),0)=0 from journal_lines") == 't', None)


# ------------------------------------------------------------------ neighbours
NEIGH = ['test-opname-posting-postgres.py', 'test-opname-posting-native-postgres.py', 'test-opname-cancel-postgres.py', 'test-f1-opname-akun-selisih-postgres.py',
         'test-so-surplus-hpp-postgres.py', 'test-so-kasbon-neto-postgres.py', 'test-cegah-selisih-so-postgres.py', 'test-koreksi-so-per-baris-postgres.py', 'test-so-partial-pagar-postgres.py',
         'test-so-pagar-tambal-postgres.py', 'test-so-force-reversal-postgres.py', 'test-so-partial-laporan-postgres.py']


def run_neighbours(db, a):
    base_tree = os.environ.get('PT_BASE_TREE')
    check('NEIGHBOUR prerequisite: pristine origin/main worktree given (PT_BASE_TREE)', bool(base_tree) and Path(base_tree).is_dir(), base_tree)
    only = os.environ.get('PT_NEIGH', '').split(',') if os.environ.get('PT_NEIGH') else None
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


# ------------------------------------------------------------------ older opname SQL suites on the chain WITHOUT vs WITH the candidate
OLD_SUITES = ['opname_draft_cancel.sql', 'opname_posting_atomic.sql', 'opname_price_report.sql', 'sales_opname_access.sql', 'so_kasbon_neto.sql', 'so_surplus_hpp.sql',
              'cegah_selisih_so.sql', 'koreksi_so_per_baris.sql', 'stock_document_corrections.sql']


def run_oldsuites(db, a):
    """Each older SQL suite on a fresh clone without and with the candidate: same rc, same number of BP_PASS/BP_FAIL notices, same first error line (a suite that fails on both sides is a harness limit and is reported as such)."""
    fresh(db)
    for s in OLD_SUITES:
        if not (TESTS / s).exists(): continue
        res = {}
        for tag in ('without', 'with'):
            clone(db, 'os_' + tag)
            if tag == 'with': apply_cand(db, 'os_with')
            rc, out, err = raw(db, (TESTS / s).read_text(), 'os_' + tag)
            lines = err.splitlines()
            first = next((re.sub(r'psql:\S+:\d+: ', '', l)[:160] for l in lines if 'ERROR' in l and 'BP_' not in l), '')
            res[tag] = (rc, sum('BP_PASS ' in l for l in lines), sum('BP_FAIL ' in l for l in lines), first)
        check('OLD SUITE %s: without=%s with=%s (rc, BP_PASS, BP_FAIL, first error)%s' % (s, res['without'], res['with'], '' if res['without'][0] == 0 else ' [fails on the chain WITHOUT the candidate too: harness limit, not verified]'),
              res['without'] == res['with'], res)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json')
    ap.add_argument('--attach', help='dev only: socket dir of a running cluster that already holds tpl_base (chain WITHOUT the candidate)')
    for k in ('baseline', 'diff', 'mutations', 'conc', 'neighbours', 'oldsuites', 'combined'): ap.add_argument('--' + k, action='store_true')
    a = ap.parse_args()
    fn = run_baseline if a.baseline else run_diff if a.diff else run_mutations if a.mutations else run_conc if a.conc else run_neighbours if a.neighbours else run_oldsuites if a.oldsuites else run_combined_only if a.combined else run_green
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
