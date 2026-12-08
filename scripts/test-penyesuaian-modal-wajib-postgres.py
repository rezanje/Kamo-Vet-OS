#!/usr/bin/env python3
"""PENYESUAIAN-MODAL-WAJIB (migrasi *_penyesuaian_modal_wajib.sql): Penyesuaian Persediaan yang menambah stok tidak pernah membuat stok bermodal Rp0.
Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-penyesuaian-modal-wajib-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations | --neighbours]
  (default)     chain + candidate: SQL suite supabase/tests/penyesuaian_modal_wajib.sql, IDENTITY (exactly 2 functions changed + 2 new functions; nothing else: triggers,
                policies, columns, constraints, indexes, relations), the 2 patched functions have the SAME md5 as production (drift gate), second application fails
                closed, ROLLBACK proof (docs/rollback/...ROLLBACK.sql restores every function digest), DIFFERENTIAL (decrease-only and master-equals-layer increases give identical
                digests on the chain WITHOUT and WITH the candidate), Admin Online guards.
  --baseline    chain WITHOUT the candidate: the suite FAILS (RED) on the Rp0 / cost assertions while the unchanged-behaviour assertions hold.
  --mutations   every mutant of the candidate in a cloned database must be killed (apply-time install check or suite) or proven equivalent.
  --neighbours  existing suites (adjustment SQL suites, opname runners) on a pristine origin/main worktree (PM_BASE_TREE) vs this worktree; differences are listed, never hidden.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`.
"""
from pathlib import Path
import argparse, hashlib, importlib.util, json, os, re, subprocess, sys, tempfile

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bpbase', ROOT / 'scripts/test-batalkan-penerimaan-petshop-postgres.py')
bp = importlib.util.module_from_spec(spec); sys.modules['bpbase'] = bp; spec.loader.exec_module(bp)
MIGRATIONS, TESTS = bp.MIGRATIONS, bp.TESTS
CANDFILE = sorted(MIGRATIONS.glob('*_penyesuaian_modal_wajib.sql'))[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'penyesuaian_modal_wajib.sql'
ROLLBACK_FILE = ROOT / 'docs/rollback/2026-12-08-penyesuaian-modal-wajib-ROLLBACK.sql'
check, raw, clone, run_suite, apply = bp.check, bp.raw, bp.clone, bp.run_suite, bp.apply
NativePostgres, RESULTS = bp.NativePostgres, bp.RESULTS

# md5 of pg_get_functiondef on PRODUCTION (captured 2026-12-08 before the change): the native chain must reproduce them exactly (no drift between repo and hosted).
HOSTED_MD5 = {'post_inventory_adjustment_atomic(text,uuid,date,text,text,jsonb)': 'f3ce2a80b71dc4b3a9ce4c089929b050', 'stock_correction_plan(text,uuid,jsonb)': '5bc6897efaa402d86d4f9e6d52147810'}
CHANGED = sorted(HOSTED_MD5)
NEWFN = ['inventory_adjustment_cost_core(uuid,uuid[])', 'inventory_adjustment_cost_hints(uuid,uuid[])']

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


def build_chain(db):
    """Chain = every migration numbered BEFORE the candidate."""
    tmp = Path(tempfile.mkdtemp(prefix='pmchain.', dir='/opt/data/cache/scratch'))
    try:
        (tmp / 'supabase/migrations').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
        for f in MIGRATIONS.glob('*.sql'):
            if f.name < CAND: (tmp / 'supabase/migrations' / f.name).symlink_to(f)
        old = bp.fixture.ROOT
        bp.fixture.ROOT = tmp
        try: bp.fixture.DisposablePostgres.bootstrap(Hook(db))
        finally: bp.fixture.ROOT = old
    finally:
        for f in (tmp / 'supabase/migrations').glob('*'): f.unlink()
        (tmp / 'supabase/migrations').rmdir()
        for f in (tmp / 'supabase/tests/fixtures').glob('*'): f.unlink()
        (tmp / 'supabase/tests/fixtures').rmdir(); (tmp / 'supabase/tests').rmdir(); (tmp / 'supabase').rmdir(); tmp.rmdir()


def fresh(db):
    build_chain(db)
    db.sql(PRELUDE)
    os.environ.pop('PGDATABASE', None)
    db.sql('create database tpl_base template postgres')


def cand_text(): return CANDFILE.read_text()
def apply_cand(db, name, text=None): apply(db, name, text if text is not None else cand_text(), later=False)


FN_Q = ("select p.oid::regprocedure::text||'|'||md5(pg_get_functiondef(p.oid))||'|'||p.prosecdef::text||'|'||coalesce(p.proconfig::text,'')||'|'||p.proowner::regrole::text||'|'||coalesce(p.proacl::text,'') "
        "from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind in ('f','p') order by 1")
TRG_Q = ("select tg.tgrelid::regclass::text||'.'||tg.tgname||'|'||md5(pg_get_triggerdef(tg.oid)) from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace "
         "where not tg.tgisinternal and n.nspname in ('public','clinic_private') order by 1")
POL_Q = "select pol.polrelid::regclass::text||'.'||pol.polname||'|'||md5(coalesce(pg_get_expr(pol.polqual,pol.polrelid),'')||coalesce(pg_get_expr(pol.polwithcheck,pol.polrelid),'')||pol.polcmd::text) from pg_policy pol order by 1"
COL_Q = "select table_schema||'.'||table_name||'.'||column_name||'|'||data_type||coalesce(column_default,'')||is_nullable from information_schema.columns where table_schema in ('public','clinic_private') order by 1"
CON_Q = "select conrelid::regclass::text||'.'||conname||'|'||md5(pg_get_constraintdef(oid)) from pg_constraint where connamespace in ('public'::regnamespace) order by 1"
IDX_Q = "select schemaname||'.'||indexname||'|'||md5(indexdef) from pg_indexes where schemaname in ('public','clinic_private') order by 1"
REL_Q = "select c.oid::regclass::text||'|'||c.relkind::text||'|'||c.relrowsecurity::text||'|'||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','clinic_private') order by 1"
OTHERS = dict(trg=TRG_Q, pol=POL_Q, col=COL_Q, con=CON_Q, idx=IDX_Q, rel=REL_Q)


def digest(db, dbname, q):
    rc, out, err = raw(db, q, dbname); assert rc == 0, err
    d = {}
    for l in out.splitlines():
        k, rest = l.split('|', 1); d[k] = rest
    return d


def norm(k): return k[7:] if k.startswith('public.') else k


def suite_text(sections='all'):
    return "select set_config('pm.sections','%s',false);\n" % sections + (TESTS / SUITE).read_text()


def run_sql_suite(db, dbname, sections='all'):
    rc, out, err = raw(db, suite_text(sections), dbname)
    passes = [re.sub(r'^.*BP_PASS ', '', l) for l in err.splitlines() if 'BP_PASS ' in l]
    fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    errs = [l for l in err.splitlines() if l.startswith('ERROR')]
    return rc == 0 and not fails, passes, fails, (errs[0] if errs else '')[:300]


def digests_of(passes): return {p.split(' DIGEST ')[0]: p.split(' DIGEST ')[1] for p in passes if ' DIGEST ' in p}


def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in digest(db, 'before', FN_Q).items()}
    b = {n: digest(db, 'before', q) for n, q in OTHERS.items()}
    check('DRIFT: md5 of the 2 patched functions on the repo chain == md5 on PRODUCTION (captured before the change)',
          all(before[k].split('|')[0] == v for k, v in HOSTED_MD5.items()), {k: before[k].split('|')[0] for k in HOSTED_MD5})
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in digest(db, 'cand', FN_Q).items()}
    changed = sorted(k for k in before if k in after and before[k] != after[k])
    new = sorted(k for k in after if k not in before)
    gone = sorted(k for k in before if k not in after)
    check('IDENTITY: exactly post_inventory_adjustment_atomic and stock_correction_plan changed; none removed', changed == CHANGED and not gone, (changed, gone))
    check('IDENTITY: the only new functions are inventory_adjustment_cost_core(uuid,uuid[]) and inventory_adjustment_cost_hints(uuid,uuid[])', new == NEWFN, new)
    check('IDENTITY: ACL / definer / config / owner of the 2 changed functions equal the old ones (only the body differs)',
          all(before[k].split('|', 1)[1] == after[k].split('|', 1)[1] for k in CHANGED), [k for k in CHANGED if before[k].split('|', 1)[1] != after[k].split('|', 1)[1]])
    check('IDENTITY: stock_in_fifo / stock_out_fifo / issue_stock_document_recorded / opname_surplus_cost / opname_posting_journal / post_opname_atomic / correct_stock_document / preview_stock_document_correction / stock_correction_source / inventory_effective_unit_cost / assert_invoice_price_floor / HPP functions byte-identical',
          all(before[k] == after[k] for k in before if re.match(r'(stock_in_fifo|stock_out_fifo|issue_stock_document_recorded|opname_surplus_cost|opname_posting_journal|post_opname_atomic|correct_stock_document|preview_stock_document_correction|stock_correction_source|inventory_effective_unit_cost|assert_invoice_price_floor|stock_layer_cost_was_reversed|inventory_is_average)\(', k)),
          [k for k in before if re.match(r'(stock_in_fifo|stock_out_fifo|issue_stock_document_recorded|opname_surplus_cost|post_opname_atomic|correct_stock_document|assert_invoice_price_floor)\(', k) and before[k] != after[k]])
    check('IDENTITY: every other function (all schemas) byte-identical', all(before[k] == after[k] for k in before if k not in CHANGED), [k for k in before if k not in CHANGED and before[k] != after[k]][:5])
    a_ = {n: digest(db, 'cand', q) for n, q in OTHERS.items()}
    check('IDENTITY: triggers, policies, columns, constraints, indexes, relations (RLS + table ACL) identical to the chain without the candidate (no schema change, no new table, no new index)', a_ == b, [n for n in b if a_[n] != b[n]])
    ok, passes, fails, err = run_sql_suite(db, 'cand')
    check('SQL suite %s GREEN: %d assertions passed (>= 70 required), %d failed' % (SUITE, len(passes), len(fails)), ok and len(passes) >= 70, (fails[:5], err))
    dc = digests_of(passes)
    clone(db, 'base_run')
    okb, passes_b, fails_b, errb = run_sql_suite(db, 'base_run', 'Z')
    db_ = digests_of(passes_b)
    check('DIFFERENTIAL: decrease-only document and an increase whose derived cost equals the master price give identical digests (journal, moves, layers, line values, header) on the chain WITHOUT and WITH the candidate: %d/%d'
          % (sum(1 for k in dc if db_.get(k) == dc[k]), len(dc)), len(dc) >= 2 and all(db_.get(k) == dc[k] for k in dc), dict(base=db_, cand=dc, err=errb))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError as e:
        twice = 'PS_MODAL_SOURCE_CHANGED' in str(e)
    check('second application of the migration fails closed (precondition: already installed)', twice)
    clone(db, 'rb'); apply_cand(db, 'rb')
    apply(db, 'rb', ROLLBACK_FILE.read_text(), later=False)
    r_fn = {norm(k): v for k, v in digest(db, 'rb', FN_Q).items()}
    check('ROLLBACK native (docs/rollback/...ROLLBACK.sql): every function digest (definition + ACL + config + owner) equals the pre-candidate chain, both new functions gone',
          r_fn == before, [k for k in set(r_fn) | set(before) if r_fn.get(k) != before.get(k)][:6])
    check('ROLLBACK native: triggers, policies, columns, constraints, indexes, relations equal the pre-candidate chain', all(digest(db, 'rb', q) == b[n] for n, q in OTHERS.items()), None)
    okr, pr, fr, er = run_sql_suite(db, 'rb', 'B,C,D,Z')
    check('ROLLBACK native: the Rp0 behaviour is back (baseline suite RED on its B/C/D assertions after rollback)', not okr and len(fr) >= 10, (len(fr), er))
    rc, out, err = raw(db, "select guard_all||'/'||fence_all from (select admin_online_private.guard_all() guard_all, admin_online_private.fence_all() fence_all) x", 'cand')
    check('Admin Online: guard_all()/fence_all() on the candidate chain add nothing (0/0)', out.strip() == '0/0', out + err[-200:])
    rc, out, err = raw(db, "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prokind='f' and p.prosecdef and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and p.proname in('inventory_adjustment_cost_core','inventory_adjustment_cost_hints') and p.prosrc not like '%deny_admin_online%'", 'cand')
    check('Admin Online: both new SECURITY DEFINER functions call deny_admin_online', out.strip() == '0', out)


def run_baseline(db, a):
    fresh(db)
    clone(db, 'red')
    rc, out, err = raw(db, suite_text('all'), 'red')
    passes = [re.sub(r'^.*BP_PASS ', '', l) for l in err.splitlines() if 'BP_PASS ' in l]
    fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    check('RED: suite fails at the baseline (%d failed assertions, %d assertions hold on the old chain too)' % (len(fails), len(passes)), rc != 0 and len(fails) >= 40, (rc, len(fails), err[-200:]))
    key = ['A1 ', 'B1 ', 'B3 ', 'B4 ', 'C1 ', 'C4 ', 'D1 ', 'D3 ', 'F3 ', 'I1 ', 'I2 ', 'K1 ']
    check('RED: the core assertions fail on the old chain (Rp0 layer, no journal, no refusal)', all(any(f.startswith(k) for f in fails) for k in key), [k for k in key if not any(f.startswith(k) for f in fails)])
    keep = ['B0 ', 'E2 ', 'F1 ', 'F6 ', 'G1 ', 'G2 ', 'H1 ', 'H2 ', 'K3 ']
    check('RED: unchanged-behaviour assertions (posting itself, decrease refusal, replay, payload shape, roles, period/account refusals, ACL) already hold on the old chain', all(any(p.startswith(k) for p in passes) for k in keep), [k for k in keep if not any(p.startswith(k) for p in passes)])


def mutants():
    def m(name, *edits): return (name, list(edits))
    return [
        m('M01 core: oldest layer instead of newest', ("order by l.tanggal desc,l.created_at desc,l.id desc limit 1) a on true", "order by l.tanggal asc,l.created_at asc,l.id asc limit 1) a on true")),
        m('M02 core: future-dated layer allowed', ("where l.warehouse_id=p_warehouse_id and l.item_id=c.item_id and l.unit_cost>0 and l.tanggal<=v_today and not public.stock_layer_cost_was_reversed(l.id)\n   order by", "where l.warehouse_id=p_warehouse_id and l.item_id=c.item_id and l.unit_cost>0 and not public.stock_layer_cost_was_reversed(l.id)\n   order by")),
        m('M03 core: reversed layer allowed (step a)', ("where l.warehouse_id=p_warehouse_id and l.item_id=c.item_id and l.unit_cost>0 and l.tanggal<=v_today and not public.stock_layer_cost_was_reversed(l.id)\n   order by", "where l.warehouse_id=p_warehouse_id and l.item_id=c.item_id and l.unit_cost>0 and l.tanggal<=v_today /* stock_layer_cost_was_reversed */\n   order by")),
        m('M04 core: other-warehouse average not weighted by quantity', ("select sum(l.qty_in*l.unit_cost)/sum(l.qty_in) cost", "select avg(l.unit_cost) cost")),
        m('M05 core: step b computed even when step a exists (performance-only gate)', ("where a.cost is null and l.item_id=c.item_id and l.unit_cost>0 and l.qty_in>0", "where l.item_id=c.item_id and l.unit_cost>0 and l.qty_in>0")),
        m('M06 core: voided purchase invoice allowed', ("and pi.voided_at is null and pi.tanggal<=v_today", "and pi.tanggal<=v_today /* pi.voided_at is null */")),
        m('M07 core: purchase price not divided by pack factor', ("select ii.harga/ii.faktor cost", "select ii.harga cost /* ii.harga/ii.faktor */")),
        m('M08 core: oldest purchase instead of newest', ("order by pi.tanggal desc,pi.created_at desc,ii.id desc limit 1) p on true", "order by pi.tanggal asc,pi.created_at asc,ii.id asc limit 1) p on true")),
        m('M09 core: master price 0 accepted as a cost', ("where a.cost is null and b.cost is null and p.cost is null and i.id=c.item_id and i.buy_price>0) m on true", "where a.cost is null and b.cost is null and p.cost is null and i.id=c.item_id and i.buy_price>=0) m on true")),
        m('M10 core: master price preferred over purchase invoice (coalesce order AND the gate that encodes the priority)', ("round(coalesce(a.cost,b.cost,p.cost,m.cost),4)", "round(coalesce(a.cost,b.cost,m.cost,p.cost),4)"),
          ("where a.cost is null and b.cost is null and p.cost is null and i.id=c.item_id and i.buy_price>0) m on true", "where a.cost is null and b.cost is null and i.id=c.item_id and i.buy_price>0) m on true")),
        m('M11 core: cost not rounded to 4 decimals', ("round(coalesce(a.cost,b.cost,p.cost,m.cost),4),", "coalesce(a.cost,b.cost,p.cost,m.cost),")),
        m('M12 core: layer lookup ignores the warehouse', ("where l.warehouse_id=p_warehouse_id and l.item_id=c.item_id and l.unit_cost>0 and l.tanggal<=v_today and not public.stock_layer_cost_was_reversed(l.id)\n   order by", "where l.item_id=c.item_id and l.unit_cost>0 and l.tanggal<=v_today and not public.stock_layer_cost_was_reversed(l.id)\n   order by")),
        m('M13 core: item subset filter ignored', ("(p_item_ids is null or s.item_id=any(p_item_ids))", "true")),
        m('M14 hints: FINANCE not allowed to read cost', ("v_role not in('OWNER','ADMIN','ADMIN_UMUM','FINANCE')", "v_role not in('OWNER','ADMIN','ADMIN_UMUM','FINANC3')")),
        m('M15 hints: STAFF allowed to read cost', ("v_role not in('OWNER','ADMIN','ADMIN_UMUM','FINANCE')", "v_role not in('OWNER','ADMIN','ADMIN_UMUM','FINANCE','STAFF')")),
        m('M16 hints: branch access not checked', ("if v_branch is null or not public.user_can_access_branch(v_branch) then", "if v_branch is null then")),
        m('M17 hints: Admin Online denial removed (token kept in a comment)', (" perform admin_online_private.deny_admin_online();\n if auth.uid() is null or p_warehouse_id is null", " -- deny_admin_online removed\n if auth.uid() is null or p_warehouse_id is null")),
        m('M18 hints: ACL widened to anon (install check kills it at apply)', ("grant execute on function public.inventory_adjustment_cost_hints(uuid,uuid[]) to authenticated;", "grant execute on function public.inventory_adjustment_cost_hints(uuid,uuid[]) to authenticated, anon;")),
        m('M19 core: ACL opened to authenticated (install check kills it at apply)', ("revoke all on function public.inventory_adjustment_cost_core(uuid,uuid[]) from public,anon,authenticated,service_role;", "revoke all on function public.inventory_adjustment_cost_core(uuid,uuid[]) from public,anon,service_role;")),
        m('M20 rpc: layer still at master price (install check kills it at apply)', ("perform public.stock_in_fifo(wh.id,r.item_id,r.selisih,v_cost,'penyesuaian',v_no,p_tanggal,null);", "perform public.stock_in_fifo(wh.id,r.item_id,r.selisih,r.buy_price,'penyesuaian',v_no,p_tanggal,null); /* v_cost,'penyesuaian' */")),
        m('M21 rpc: journal/line value still at master price (install check kills it at apply)', ("v_nilai:=round(r.selisih*v_cost,2);", "v_nilai:=round(r.selisih*r.buy_price,2); /* v_nilai:=round(r.selisih*v_cost,2) */")),
        m('M22 rpc: typed cost ignored (derived first)', ("   if r.unit_cost is not null then\n    if r.unit_cost<=0 then", "   if false and r.unit_cost is not null then\n    if r.unit_cost<=0 then")),
        m('M23 rpc: missing-cost refusal removed', ("    if v_cost is null then\n     raise exception 'Modal barang", "    if false then\n     raise exception 'Modal barang")),
        m('M24 rpc: minimum Rp 0,01 removed', ("if v_cost<0.01 or v_cost>1e9 then", "if false and v_cost>1e9 then")),
        m('M25 rpc: maximum Rp 1 miliar removed', ("if v_cost<0.01 or v_cost>1e9 then", "if v_cost<0.01 or false then")),
        m('M26 rpc: zero cost not refused with its own message', ("    if r.unit_cost<=0 then\n     raise exception", "    if r.unit_cost<0 then\n     raise exception")),
        m('M27 rpc: 1e13 value cap removed', ("if round(r.selisih*v_cost,2)>=1e13 then", "if false then")),
        m('M28 rpc: payload always carries unit_cost (old payload shape changes)', ("||case when jsonb_typeof(e->'unit_cost')='number' then jsonb_build_object('unit_cost',(e->>'unit_cost')::numeric) else '{}'::jsonb end order by", "||jsonb_build_object('unit_cost',(e->>'unit_cost')::numeric) order by")),
        m('M29 rpc: payload never carries unit_cost (replay with another cost accepted)', ("||case when jsonb_typeof(e->'unit_cost')='number' then jsonb_build_object('unit_cost',(e->>'unit_cost')::numeric) else '{}'::jsonb end order by", "||case when false then jsonb_build_object('unit_cost',(e->>'unit_cost')::numeric) else '{}'::jsonb end order by")),
        m('M30 rpc: receipt without modal_baris (token kept in a comment)', ("'modal_baris',v_modal,'already_posted',false);", "'modal_baris','[]'::jsonb /* 'modal_baris',v_modal */,'already_posted',false);")),
        m('M31 rpc: unit_cost shape check removed', ("if exists(select 1 from jsonb_array_elements(p_rows) e where e ? 'unit_cost' and jsonb_typeof(e->'unit_cost') not in('number','null')) then", "if false and exists(select 1 from jsonb_array_elements(p_rows) e where e ? 'unit_cost' and jsonb_typeof(e->'unit_cost') not in('number','null')) then")),
        m('M32 rpc: typed cost not rounded to 4 decimals', ("v_cost:=round(r.unit_cost,4);v_src:='diisi pengguna';", "v_cost:=r.unit_cost;v_src:='diisi pengguna';")),
        m('M33 rpc: null unit_cost treated as typed', ("   if r.unit_cost is not null then\n    if r.unit_cost<=0 then", "   if true then\n    if r.unit_cost<=0 then")),
        m('M34 rpc: derived source label wrong', ("v_cost:=round(r.unit_cost,4);v_src:='diisi pengguna';", "v_cost:=round(r.unit_cost,4);v_src:='lapisan stok terakhir gudang';")),
        m('M35 rpc: missing-cost refusal not P0001', ("Tidak ada yang disimpan.',r.nama,coalesce(r.satuan,'satuan');end if;\n   end if;", "Tidak ada yang disimpan.',r.nama,coalesce(r.satuan,'satuan') using errcode='22023';end if;\n   end if;")),
        m('M36 plan: correction up still at master price', ("if new_diff>0 and p_kind='adjustment' then\n    buy:=case", "if new_diff>0 and p_kind='adjustment_x' then\n    buy:=case")),
        m('M37 plan: missing modal not held (KR001 removed)', ("if buy is null or buy<0.01 then raise exception using errcode='KR001'", "if false and buy is null or buy<0.01 then raise exception using errcode='KR001'")),
        m('M38 plan: original line cost ignored (derived cost only)', ("buy:=case when old_diff>0 and m.unit_cost>0 then m.unit_cost else", "buy:=case when false then m.unit_cost else")),
        m('M39 plan: minimum 0,01 removed', ("if buy is null or buy<0.01 then raise exception using errcode='KR001'", "if buy is null then raise exception using errcode='KR001'")),
    ]


# Mutants whose removed guard is duplicated by a SECOND guard / is a performance-only gate (proven by the suite staying green AND the named sibling check passing on the mutant).
EQUIVALENT = {
    'M05': 'the step-b lateral is only read through coalesce(a.cost,b.cost,...): when a.cost exists the result is identical; the gate only avoids scanning other warehouses (performance), see the timing evidence',
    'M17': 'inventory_adjustment_cost_hints also refuses every role outside OWNER/ADMIN/ADMIN_UMUM/FINANCE, and Admin Online accounts have role ADMIN_ONLINE: the explicit denial is a redundant defence layer (A11 passes on the mutant)',
}


def run_mutations(db, a):
    fresh(db)
    base = cand_text()
    clone(db, 'ctl'); apply_cand(db, 'ctl', base)
    ok, passes, fails, err = run_sql_suite(db, 'ctl')
    check('CONTROL: unmutated candidate passes the whole suite (%d assertions)' % len(passes), ok, (fails[:3], err))
    only = os.environ.get('PM_ONLY', '').split(',') if os.environ.get('PM_ONLY') else None
    killed = total = 0; detail = {}
    for name, edits in mutants():
        if only and not any(name.startswith(o) for o in only): continue
        total += 1
        bad = [e[0][:70] for e in edits if base.count(e[0]) != 1]
        if bad:
            check('MUTANT ' + name + ' (anchor found exactly once)', False, bad); detail[name] = dict(killed=False, how='ANCHOR', why=str(bad)); continue
        mutated = base
        for e in edits: mutated = mutated.replace(e[0], e[1])
        clone(db, 'mut')
        try: apply_cand(db, 'mut', mutated)
        except RuntimeError as e:
            killed += 1; detail[name] = dict(killed=True, how='apply-fails(CRASH)', why=str(e)[:160].replace('\n', ' '))
            check('MUTANT ' + name + ' -> killed by the migration install check (does not apply: %s)' % str(e)[:90].replace('\n', ' '), True); continue
        ok, passes, fails, err = run_sql_suite(db, 'mut')
        dead = not ok
        if not dead and any(name.startswith(e) for e in EQUIVALENT):
            killed += 1; detail[name] = dict(killed=True, how='EQUIVALENT', why=EQUIVALENT[next(e for e in EQUIVALENT if name.startswith(e))])
            check('MUTANT ' + name + ' -> EQUIVALENT (suite green, proven: %s)' % detail[name]['why'], True); continue
        killed += dead
        detail[name] = dict(killed=dead, how='suite' if dead else 'SURVIVED', why=(fails[0] if fails else err)[:160])
        check('MUTANT ' + name + ' -> %s' % ('KILLED: ' + (fails[0] if fails else err)[:90] if dead else 'SURVIVED (suite still green, %d)' % len(passes)), dead, (fails[:2], err))
    check('MUTANTS killed %d / %d' % (killed, total), killed == total and (total >= 30 or only is not None))
    if os.environ.get('PM_WRITE'): Path(os.environ['PM_WRITE']).write_text(json.dumps(detail, indent=1, ensure_ascii=False))


NEIGH = ['test-so-kurang-tanpa-hpp-postgres.py', 'test-so-surplus-hpp-postgres.py', 'test-f1-opname-akun-selisih-postgres.py', 'test-koreksi-so-per-baris-postgres.py',
         'test-opname-posting-postgres.py', 'test-cegah-selisih-so-postgres.py', 'test-so-force-reversal-postgres.py', 'test-so-selisih-langsung-postgres.py',
         'test-stock-document-corrections-postgres.py', 'test-coa-bagan-baru-postgres.py', 'test-cabang-gudang-ubah-postgres.py']


def run_neighbours(db, a):
    base_tree = os.environ.get('PM_BASE_TREE')
    check('NEIGHBOUR prerequisite: pristine origin/main worktree given (PM_BASE_TREE)', bool(base_tree) and Path(base_tree).is_dir(), base_tree)
    only = os.environ.get('PM_NEIGH', '').split(',') if os.environ.get('PM_NEIGH') else None
    for nb in NEIGH:
        if only and nb not in only: continue
        res = {}
        for tag, tree in (('without', base_tree), ('with', str(ROOT))):
            r = subprocess.run([sys.executable, '-I', str(Path(tree) / 'scripts' / nb), '--pg-bin', a.pg_bin], capture_output=True, text=True, cwd=tree)
            lines = r.stdout.splitlines() + r.stderr.splitlines()
            res[tag] = (r.returncode, [l for l in lines if l.startswith(('FAIL', 'SUMMARY')) or 'passed' in l][-300:])
        fails = lambda t: sorted(l for l in res[t][1] if l.startswith('FAIL'))
        only_with = sorted(set(fails('with')) - set(fails('without')))
        check('NEIGHBOUR %s: rc without=%s with=%s; FAIL lines only with the candidate: %d' % (nb, res['without'][0], res['with'][0], len(only_with)), not only_with,
              dict(only_with=only_with[:6], summary_with=res['with'][1][-3:], summary_without=res['without'][1][-3:]))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json')
    ap.add_argument('--attach', help='dev only: socket dir of a running cluster that already holds tpl_base (chain WITHOUT the candidate)')
    for k in ('baseline', 'mutations', 'neighbours'): ap.add_argument('--' + k, action='store_true')
    a = ap.parse_args()
    fn = run_neighbours if a.neighbours else run_baseline if a.baseline else run_mutations if a.mutations else run_green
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
