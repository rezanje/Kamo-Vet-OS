#!/usr/bin/env python3
"""TAMBAL PAGAR SO (migrasi *_so_pagar_tambal.sql): F1 daftar barang tidak bisa dihapus/dipindah klien; F2 sakelar wajib catatan baru.
Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-so-pagar-tambal-postgres.py --pg-bin DIR [--json out.json] [--baseline | --diff | --mutations | --conc | --neighbours]
  (default)     chain (main incl. PR #660) + candidate: SQL suite supabase/tests/so_pagar_tambal.sql, the PR #660 suite so_partial_pagar.sql still green,
                identity (only opname_partial_gate_audit changed; exactly 1 new function/trigger), second application fails closed, ROLLBACK proof, Admin Online.
  --baseline    chain WITHOUT the candidate: the suite FAILS (RED): sakelar bisa dibalik tanpa catatan baru, daftar barang bisa dikosongkan lalu diposting global.
  --diff        >= 200 randomised opnames on the chain WITHOUT and WITH the candidate: GLOBAL and PARTIAL (gate ON and OFF) identical (the candidate must change nothing for posting).
  --mutations   every mutant of the candidate in a cloned database must be killed by the suite (or the conc race test).
  --conc        independent sessions, real locks: two sessions each delete one of the last two list rows; count locked while a delete waits; delete vs post.
  --neighbours  existing opname suites on a pristine origin/main worktree (SP_BASE_TREE) vs this worktree; differences are listed, never hidden.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`.
"""
from pathlib import Path
import argparse, importlib.util, json, os, random, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bpbase', ROOT / 'scripts/test-batalkan-penerimaan-petshop-postgres.py')
bp = importlib.util.module_from_spec(spec); sys.modules['bpbase'] = bp; spec.loader.exec_module(bp)
MIGRATIONS, TESTS = bp.MIGRATIONS, bp.TESTS
_found = sorted(MIGRATIONS.glob('*_so_pagar_tambal.sql')) or sorted((ROOT / 'supabase/candidates').glob('*_so_pagar_tambal.sql'))
CANDFILE = _found[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'so_pagar_tambal.sql'
OLDSUITE = 'so_partial_pagar.sql'
EVID = Path(os.environ.get('SP_EVIDENCE', '/opt/data/kamo-cost-missing-evidence/ship-so-tambal-laporan'))
check, raw, clone, run_suite, apply = bp.check, bp.raw, bp.clone, bp.run_suite, bp.apply
NativePostgres, RESULTS = bp.NativePostgres, bp.RESULTS
Sess, waiting, sleeping, q1 = bp.Sess, bp.waiting, bp.sleeping, bp.q1
MSG = 'OPNAME_PARTIAL_LAPORAN: SO partial hanya laporan; tidak bisa disimpan sebagai penyesuaian stok. Gunakan SO global untuk penyesuaian.'

# Hosted Supabase gives every new public function/table EXECUTE/ALL to anon, authenticated and service_role by default privileges; the bare native chain does not.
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


def build_chain(db, exclude=()):
    tmp = Path(tempfile.mkdtemp(prefix='tbchain.', dir='/opt/data'))
    try:
        (tmp / 'supabase/migrations').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
        for f in MIGRATIONS.glob('*.sql'):
            if f.name < CAND and f.name not in exclude:  # only migrations BEFORE the candidate: later-numbered ones (stacked PRs) need the candidate as precondition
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
    db.sql('create database tpl_base template postgres')


def cand_text(): return CANDFILE.read_text()


def apply_cand(db, name, text=None, later=False):
    apply(db, name, PRELUDE + (text if text is not None else cand_text()), later=later)

NEW_FUNCS = ['opname_partial_scope_guard()']
FN_Q = ("select p.oid::regprocedure::text||'|'||md5(pg_get_functiondef(p.oid))||'|'||p.prosecdef::text||'|'||coalesce(p.proconfig::text,'')||'|'||p.proowner::regrole::text||'|'||coalesce(p.proacl::text,'') "
        "from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind in ('f','p') order by 1")
TRG_Q = ("select tg.tgrelid::regclass::text||'.'||tg.tgname||'|'||md5(pg_get_triggerdef(tg.oid)) from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace "
         "where not tg.tgisinternal and n.nspname in ('public','clinic_private') order by 1")
POL_Q = ("select pol.polrelid::regclass::text||'.'||pol.polname||'|'||md5(coalesce(pg_get_expr(pol.polqual,pol.polrelid),'')||coalesce(pg_get_expr(pol.polwithcheck,pol.polrelid),'')||pol.polcmd::text) from pg_policy pol order by 1")
COL_Q = ("select table_schema||'.'||table_name||'.'||column_name||'|'||data_type||coalesce(column_default,'')||is_nullable from information_schema.columns where table_schema in ('public','clinic_private') order by 1")
CON_Q = "select conrelid::regclass::text||'.'||conname||'|'||md5(pg_get_constraintdef(oid)) from pg_constraint where connamespace in ('public'::regnamespace) order by 1"
IDX_Q = "select schemaname||'.'||indexname||'|'||md5(indexdef) from pg_indexes where schemaname in ('public','clinic_private') order by 1"


def digest(db, dbname, q):
    rc, out, err = raw(db, q, dbname); assert rc == 0, err
    d = {}
    for l in out.splitlines():
        k, rest = l.split('|', 1); d[k] = rest
    return d


def norm(k): return k[7:] if k.startswith('public.') else k

# ------------------------------------------------------------------ differential
DIFF_PRELUDE = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('d1000000-0000-4000-8000-000000000001','{"full_name":"DF owner"}');
update profiles set role='OWNER',is_active=true where id='d1000000-0000-4000-8000-000000000001';
insert into branches(id,code,name,type) values('d2000000-0000-4000-8000-000000000001','DFA','DF klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('d3000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001','DFW','DF gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban selisih','BEBAN','D',false,true),('810004','Pendapatan lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
-- spec: [{layers:[{qty,cost}],master,mode:'locked'|'unlocked'|'reopen',delta,sale,recv,recvcost,drain}]; part = SO sebagian (daftar barang = semua barang kasus)
create function pg_temp.sn(wh uuid,ids uuid[]) returns text language sql as $$
 select md5(concat_ws('#',
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock t where t.warehouse_id=wh and t.item_id=any(ids)),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_layers t where t.item_id=any(ids)),
  (select coalesce(string_agg(t::text,'|' order by t::text),'') from public.stock_moves t where t.item_id=any(ids)),
  (select count(*)::text from public.journal_entries where source='opname'),
  (select count(*)::text from public.opname_results),(select count(*)::text from public.opname_posting_receipts),(select count(*)::text from public.opname_result_items)))$$;
create function pg_temp.runcase(seed int,spec jsonb,part boolean) returns jsonb language plpgsql as $$
declare it jsonb;i int:=0;wh uuid:='d3000000-0000-4000-8000-000000000001';oid uuid:=gen_random_uuid();counts jsonb:='{}';iid uuid;l jsonb;n int;
 r jsonb;err text;ref text;out jsonb;ids uuid[]:='{}';cur numeric;cnt numeric;s0 text;s1 text;nopr0 text;st text;
begin
 insert into public.opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values(oid,'OPO.DF.'||seed,wh,'Penghitung',now()-interval '2 days');
 for it in select * from jsonb_array_elements(spec) loop
  i:=i+1;iid:=md5('df-'||seed||'-'||i)::uuid;ids:=ids||iid;
  insert into public.items(id,code,name,unit,item_type,buy_price,sell_price) values(iid,'DF-'||seed||'-'||i,'Barang DF '||seed||'-'||i,'PCS','Persediaan',(it->>'master')::numeric,1000);
  n:=0;
  for l in select * from jsonb_array_elements(it->'layers') loop
   n:=n+1;perform public.stock_in_fifo(wh,iid,(l->>'qty')::numeric,(l->>'cost')::numeric,'fixture','DF-'||seed||'-'||i||'-'||n,(now() at time zone 'Asia/Jakarta')::date-(10-n),null);
  end loop;
  update public.stock_moves set created_at=now()-interval '10 days' where item_id=iid and source='fixture';
  if (it->>'drain')::boolean then perform public.stock_out_fifo(wh,iid,(select coalesce(sum(qty_left),0) from public.stock_layers where warehouse_id=wh and item_id=iid),'sale','DF-OUT-'||seed||'-'||i,(now() at time zone 'Asia/Jakarta')::date);
   update public.stock_moves set created_at=now()-interval '10 days' where item_id=iid and source_ref='DF-OUT-'||seed||'-'||i;end if;
  insert into public.stock(warehouse_id,item_id,qty) values(wh,iid,0) on conflict do nothing;
  cur:=(select coalesce(sum(qty),0) from public.stock where warehouse_id=wh and item_id=iid);
  cnt:=greatest(cur+(it->>'delta')::numeric,0);
  counts:=counts||jsonb_build_object(iid::text,cnt);
  if part then insert into public.opname_order_items(order_id,item_id) values(oid,iid);end if;
  if it->>'mode' in('locked','reopen') then
   insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem) values(oid,iid,cnt,cur);
   if it->>'mode'='reopen' then
    delete from public.opname_counts where order_id=oid and item_id=iid;
    insert into public.opname_counts(order_id,item_id,qty_fisik,qty_sistem) values(oid,iid,cnt,cur);
   end if;
  end if;
  if coalesce((it->>'sale')::numeric,0)>0 then perform public.stock_out_fifo(wh,iid,(it->>'sale')::numeric,'sale','DF-SALE-'||seed||'-'||i,(now() at time zone 'Asia/Jakarta')::date);end if;
  if coalesce((it->>'recv')::numeric,0)>0 then perform public.stock_in_fifo(wh,iid,(it->>'recv')::numeric,coalesce((it->>'recvcost')::numeric,100),'terima-permintaan','DF-RECV-'||seed||'-'||i,(now() at time zone 'Asia/Jakarta')::date,null);end if;
 end loop;
 perform set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000001',true);perform set_config('request.jwt.claims','{"role":"authenticated"}',true);
 s0:=pg_temp.sn(wh,ids);nopr0:=public.opname_posting_number('OPR',(now() at time zone 'Asia/Jakarta')::date);
 begin
  r:=public.post_opname_atomic(oid,(now() at time zone 'Asia/Jakarta')::date,counts);ref:=r->>'no_hasil';
 exception when others then get stacked diagnostics st=returned_sqlstate;err:=st||'|'||sqlerrm;
 end;
 if err is not null then
  s1:=pg_temp.sn(wh,ids);
  return jsonb_build_object('seed',seed,'err',err,'snap_same',s0=s1,'nopr_same',nopr0=public.opname_posting_number('OPR',(now() at time zone 'Asia/Jakarta')::date),
   'stock',(select coalesce(jsonb_agg(s.qty order by array_position(ids,s.item_id)),'[]') from public.stock s where s.warehouse_id=wh and s.item_id=any(ids)));
 end if;
 select jsonb_build_object('seed',seed,'err',null,
  'receipt',r-'bergerak_sejak_hitung'-'result_id'-'journal_ids'-'no_hasil',
  'journal',(select coalesce(jsonb_object_agg(code,net),'{}') from (select a.code,sum(l2.debit-l2.credit) net from public.journal_lines l2 join public.coa_accounts a on a.id=l2.account_id join public.journal_entries e on e.id=l2.entry_id where e.source='opname' and e.source_ref=ref group by a.code) x),
  'journals',(select count(*) from public.journal_entries where source='opname' and source_ref=ref),
  'desc',(select coalesce(jsonb_agg(e.deskripsi order by e.deskripsi),'[]') from public.journal_entries e where e.source='opname' and e.source_ref=ref),
  'ritems',(select coalesce(jsonb_agg(jsonb_build_object('i',array_position(ids,x.item_id),'sis',x.qty_sistem,'fis',x.qty_fisik,'sel',x.selisih) order by array_position(ids,x.item_id)),'[]') from public.opname_result_items x join public.opname_results rr on rr.id=x.result_id where rr.no_hasil=ref),
  'moves',(select coalesce(jsonb_agg(jsonb_build_object('i',array_position(ids,m.item_id),'q',m.qty,'c',round(m.unit_cost,6),'takes',(select coalesce(sum((t->>'qty')::numeric),0) from jsonb_array_elements(coalesce(m.fifo_takes,'[]')) t)) order by array_position(ids,m.item_id)),'[]') from public.stock_moves m where m.source='opname' and m.source_ref=ref),
  'layers',(select coalesce(jsonb_agg(jsonb_build_object('i',array_position(ids,l3.item_id),'in',l3.qty_in,'left',l3.qty_left,'c',round(l3.unit_cost,6),'src',l3.source) order by array_position(ids,l3.item_id),l3.tanggal,l3.created_at,l3.qty_in,l3.unit_cost),'[]') from public.stock_layers l3 where l3.item_id=any(ids)),
  'stock',(select coalesce(jsonb_agg(s.qty order by array_position(ids,s.item_id)),'[]') from public.stock s where s.warehouse_id=wh and s.item_id=any(ids)),
  'status',(select status::text from public.opname_orders where id=oid),
  'nopr_advanced',public.opname_posting_number('OPR',(now() at time zone 'Asia/Jakarta')::date)<>nopr0,
  'moved',coalesce((r->>'bergerak_sejak_hitung')::int,0)) into out;
 return out;
end$$;
"""


def gen_case_a(seed, rnd):
    items = []
    for _ in range(rnd.randint(1, 4)):
        layers = [dict(qty=rnd.randint(1, 12), cost=rnd.choice([0, 25, 40, 55.5, 100, 120.25, 333])) for _ in range(rnd.randint(0, 3))]
        have = sum(l['qty'] for l in layers)
        role = rnd.choice(['short', 'short', 'zero', 'surplus', 'surplus'])
        if role == 'short' and have == 0: role = 'zero'
        delta = 0 if role == 'zero' else (rnd.randint(1, 7) if role == 'surplus' else -rnd.randint(1, max(1, have)))
        drain = rnd.random() < 0.08
        if drain: layers = [dict(qty=rnd.randint(2, 6), cost=rnd.choice([60, 90]))]; delta = rnd.randint(0, 5)
        items.append(dict(layers=layers, master=rnd.choice([0, 0, 30, 75, 210.5]), mode=rnd.choice(['locked', 'unlocked', 'reopen']), delta=delta, drain=drain, sale=0, recv=0))
    if all(i['delta'] == 0 for i in items): items[0]['delta'] = 1
    return dict(seed=seed, spec=items)


def gen_case_b(seed, rnd):
    items = []
    for _ in range(rnd.randint(1, 3)):
        qty0 = rnd.randint(3, 14); cost = rnd.choice([40, 100, 120])
        mode = rnd.choice(['locked', 'locked', 'reopen', 'unlocked'])
        delta = rnd.randint(-qty0, 6)
        sale = rnd.choice([0, 0, 1, 2, rnd.randint(1, qty0 + 3)])
        recv = rnd.choice([0, 0, 0, rnd.randint(1, 9)])
        items.append(dict(layers=[dict(qty=qty0, cost=cost)], master=0, mode=mode, delta=delta, drain=False, sale=sale, recv=recv, recvcost=rnd.choice([100, 130])))
    return dict(seed=seed, spec=items)


def case_sql(cases, part, gate):
    pre = DIFF_PRELUDE
    if gate == 'off': pre += "update public.opname_partial_gate set enabled=false,note='diff uji';\n"
    return pre + "".join("select 'CASE '||pg_temp.runcase(%d,%s::jsonb,%s)::text;\n" % (c['seed'], "'" + json.dumps(c['spec']).replace("'", "''") + "'", 'true' if part else 'false') for c in cases) + "rollback;\n"


def parse(out):
    d = {}
    for l in out.splitlines():
        if l.startswith('CASE '):
            j = json.loads(l[5:]); d[j['seed']] = j
    return d


def run_diff(db, a):  # candidate must change NOTHING for posting: every class identical to the chain without it
    rnd = random.Random(20261204)
    cases = [gen_case_a(s, rnd) for s in range(1, 161)] + [gen_case_b(s, rnd) for s in range(1001, 1081)]
    fresh(db)
    clone(db, 'old'); clone(db, 'new'); apply_cand(db, 'new')
    runs = {}
    for tag, dbname, part, gate in (('oldG', 'old', False, 'none'), ('oldG_off', 'old', False, 'off'), ('newG_on', 'new', False, 'on'), ('newG_off', 'new', False, 'off'), ('oldP', 'old', True, 'none'), ('oldP_off', 'old', True, 'off'), ('newP_off', 'new', True, 'off'), ('newP_on', 'new', True, 'on')):
        rc, out, err = raw(db, case_sql(cases, part, gate), dbname); runs[tag] = parse(out)
        check('DIFF %s: all %d cases executed' % (tag, len(cases)), rc == 0 and len(runs[tag]) == len(cases), (rc, len(runs[tag]), err[-300:]))
    og = runs['oldG']
    posted_g = sum(1 for v in og.values() if not v.get('err')); errs_g = len(og) - posted_g
    for tag, ref in (('newG_on', 'oldG'), ('newG_off', 'oldG_off')):
        bad = [s for s in og if runs[tag].get(s) != runs[ref][s]]
        check('DIFF GLOBAL (%s): %d cases (%d posted, %d refused by the old rules) IDENTICAL to the chain without the candidate: outcome, error text, journals, descriptions, result items, moves, FIFO takes, layers, stock, status, receipt, OPR number' % (tag, len(og), posted_g, errs_g),
              not bad and posted_g >= 120, bad[:3])
    op = runs['oldP']
    posted_p = sum(1 for v in op.values() if not v.get('err')); errs_p = len(op) - posted_p
    for tag, ref in (('newP_off', 'oldP_off'), ('newP_on', 'oldP')):
        bad = [s for s in op if runs[tag].get(s) != runs[ref][s]]
        check('DIFF PARTIAL (%s): %d cases (%d refused with OPNAME_PARTIAL_LAPORAN / old rules on the PR #660 chain, %d posted when the gate is OFF) IDENTICAL to the chain without the candidate' % (tag, len(op), errs_p, sum(1 for v in runs['oldP_off'].values() if not v.get('err'))), not bad and len(op) == len(cases), bad[:3])
    check('DIFF PARTIAL gate ON: %d cases refused (fence OPNAME_PARTIAL_LAPORAN) exactly as before, no OPR number used' % sum(1 for v in runs['newP_on'].values() if (v.get('err') or '').endswith(MSG)),
          sum(1 for v in runs['newP_on'].values() if (v.get('err') or '').endswith(MSG)) >= 120, None)
    check('DIFF numbering: a refused partial post never advances the OPR number; a posted global advances it', all(v.get('nopr_same') for v in runs['newP_on'].values() if v.get('err')) and all(v.get('nopr_advanced') for v in runs['newG_on'].values() if not v.get('err')), None)
CONC_FIX = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('cc100000-0000-4000-8000-000000000001','{"full_name":"CC owner"}');
update profiles set role='OWNER',is_active=true where id='cc100000-0000-4000-8000-000000000001';
insert into branches(id,code,name,type) values('cc200000-0000-4000-8000-000000000001','CCA','CC klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('cc300000-0000-4000-8000-000000000001','cc200000-0000-4000-8000-000000000001','CCW','CC gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban','BEBAN','D',false,true),('810004','Lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
insert into items(id,code,name,unit,item_type,buy_price,sell_price) select ('cc400000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,'CC-'||i,'Barang CC '||i,'PCS','Persediaan',0,1000 from generate_series(1,12) i;
select public.stock_in_fifo('cc300000-0000-4000-8000-000000000001',('cc400000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,10,100,'fixture','FX-CC-'||i,current_date-5,null) from generate_series(1,12) i;
update stock_moves set created_at=now()-interval '10 days' where source='fixture';
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) select ('cc500000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,'OPO.CC.'||i,'cc300000-0000-4000-8000-000000000001','x',now()-interval '2 days' from generate_series(1,10) i;
grant select,insert,update,delete on public.opname_counts,public.opname_order_items,public.opname_orders,public.opname_results to authenticated;
commit;
"""
W = 'cc300000-0000-4000-8000-000000000001'
OWN = "select set_config('request.jwt.claim.sub','cc100000-0000-4000-8000-000000000001',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false);"
it_ = lambda i: "cc400000-0000-4000-8000-0000000000%02d" % i
od_ = lambda i: "cc500000-0000-4000-8000-0000000000%02d" % i

CL = ("set role authenticated; select set_config('request.jwt.claim.sub','cc100000-0000-4000-8000-000000000001',false); "
      "select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false);")

OLD_AUDIT_MD5 = 'fb567383ad0696268245ca1e483800b3'
NEWFUNC_ONLY = 'opname_partial_gate_audit'


def rollback_sql():
    """ROLLBACK.sql: removes the list guard, restores the PR #660 audit function byte for byte (create or replace keeps ACL). No money data is touched."""
    old = Path(os.environ.get('TB_OLD_AUDIT_DEF', str(EVID / 'old_audit_def.sql'))).read_text().strip()
    return ("-- ROLLBACK TAMBAL PAGAR SO: lepas penjaga daftar barang dan kembalikan fungsi audit sakelar persis seperti PR #660. Tidak ada data uang yang diubah migrasi ini.\n"
            "-- Jalankan dalam SATU transaksi (begin; ...; commit;). Efek: daftar barang bisa dihapus klien lagi; sakelar bisa dibalik tanpa catatan baru.\n"
            "set local lock_timeout = '10s';\n"
            "drop trigger if exists a00_opname_partial_scope_guard on public.opname_order_items;\n"
            "drop function if exists public.opname_partial_scope_guard();\n"
            + old + ";\n"
            "do $rb$ begin\n"
            " if to_regprocedure('public.opname_partial_scope_guard()') is not null\n"
            "  or exists(select 1 from pg_trigger t where t.tgrelid='public.opname_order_items'::regclass and t.tgname='a00_opname_partial_scope_guard')\n"
            "  or md5((select p.prosrc from pg_proc p where p.oid='public.opname_partial_gate_audit()'::regprocedure))<>'" + OLD_AUDIT_MD5 + "' then\n"
            "  raise exception 'TAMBAL_PAGAR_SO_ROLLBACK: pemulihan tidak lengkap';\n"
            " end if;\n"
            "end $rb$;\n")


SMOKE_AFTER_ROLLBACK = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('a6100000-0000-4000-8000-000000000001','{"full_name":"RB owner"}');
update profiles set role='OWNER',is_active=true where id='a6100000-0000-4000-8000-000000000001';
insert into branches(id,code,name,type) values('a6200000-0000-4000-8000-000000000001','RBA','RB klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('a6300000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000001','RBW','RB gudang','VET');
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values('a6500000-0000-4000-8000-000000000001','OPO.RB','a6300000-0000-4000-8000-000000000001','x',now()-interval '2 days');
insert into items(id,code,name,unit,item_type,buy_price,sell_price) values('a6400000-0000-4000-8000-000000000001','RB-1','Barang RB','PCS','Persediaan',0,1000);
insert into opname_order_items(order_id,item_id) values('a6500000-0000-4000-8000-000000000001','a6400000-0000-4000-8000-000000000001');
insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('a6500000-0000-4000-8000-000000000001','a6400000-0000-4000-8000-000000000001',8,10);
grant select,insert,update,delete on public.opname_counts,public.opname_order_items,public.opname_orders to authenticated;
select set_config('request.jwt.claim.sub','a6100000-0000-4000-8000-000000000001',true);select set_config('request.jwt.claims','{"role":"authenticated"}',true);
set local role authenticated;
with d as (delete from public.opname_order_items where order_id='a6500000-0000-4000-8000-000000000001' returning 1) select case when count(*)=1 then 'DELETE_ALLOWED_AGAIN' end from d;
reset role;
update public.opname_partial_gate set enabled=false;
select case when not (select enabled from public.opname_partial_gate) then 'SWITCH_FLIPS_WITHOUT_NOTE' end;
rollback;
"""


def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in digest(db, 'before', FN_Q).items()}
    b_trg = digest(db, 'before', TRG_Q); b_pol = digest(db, 'before', POL_Q); b_col = digest(db, 'before', COL_Q); b_con = digest(db, 'before', CON_Q); b_idx = digest(db, 'before', IDX_Q)
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in digest(db, 'cand', FN_Q).items()}
    changed = sorted(k for k in before if k in after and before[k] != after[k]); new = sorted(k for k in after if k not in before); gone = sorted(k for k in before if k not in after)
    check('IDENTITY: exactly ONE existing function changed (opname_partial_gate_audit, F2), none removed; the new function is exactly the list guard', changed == ['opname_partial_gate_audit()'] and not gone and new == sorted(NEW_FUNCS), (changed, gone, new))
    check('IDENTITY: the audit function keeps its ACL, owner, SECURITY DEFINER and empty search_path (only the body changed)',
          before['opname_partial_gate_audit()'].split('|')[1:] == after['opname_partial_gate_audit()'].split('|')[1:] and before['opname_partial_gate_audit()'].split('|')[0] != after['opname_partial_gate_audit()'].split('|')[0], (before['opname_partial_gate_audit()'], after['opname_partial_gate_audit()']))
    check('IDENTITY: post_opname_atomic / opname_posting_number / cancel_opname_draft / correct_stock_document / stock_correction_plan / stock_out_fifo / stock_in_fifo / issue_stock_document_recorded / opname_posting_journal / opname_partial_fence / opname_partial_gate_aktif / guard_completed_opname_counts byte-identical',
          all(before[k] == after[k] and k in after for k in before if re.match(r'(post_opname_atomic|opname_posting_number|cancel_opname_draft|opname_draft_block_reason|correct_stock_document|preview_stock_document_correction|stock_correction_plan|stock_correction_source|stock_out_fifo|stock_in_fifo|issue_stock_document_recorded|opname_posting_journal|opname_posting_access|guard_posted_opname_source|guard_cancelled_opname_children|guard_opname_posted_status|guard_completed_opname_counts|opname_partial_fence|opname_partial_gate_aktif|opname_partial_gate_log_protect|charge_opname_variance_to_employees|read_opname_price_report|read_opname_price_recap)\(', k)) and any(k.startswith('post_opname_atomic') for k in before) and any(k.startswith('opname_partial_fence') for k in before), None)
    a_trg = digest(db, 'cand', TRG_Q); a_pol = digest(db, 'cand', POL_Q); a_col = digest(db, 'cand', COL_Q); a_con = digest(db, 'cand', CON_Q); a_idx = digest(db, 'cand', IDX_Q)
    new_trg = sorted(k for k in a_trg if k not in b_trg); gone_trg = sorted(k for k in b_trg if k not in a_trg); chg_trg = sorted(k for k in b_trg if k in a_trg and a_trg[k] != b_trg[k])
    check('IDENTITY triggers: exactly one new trigger (opname_order_items.a00_opname_partial_scope_guard); none removed/changed', new_trg == ['opname_order_items.a00_opname_partial_scope_guard'] and not gone_trg and not chg_trg, (new_trg, gone_trg, chg_trg))
    check('IDENTITY policies/columns/constraints/indexes: nothing added, nothing changed',
          a_pol == b_pol and a_col == b_col and a_con == b_con and a_idx == b_idx, ([k for k in set(a_pol) ^ set(b_pol)][:3], [k for k in set(a_col) ^ set(b_col)][:3]))
    ok, passes, why = run_suite(db, 'cand', SUITE)
    check('SQL suite %s GREEN: %d assertions passed (>= 85 required)' % (SUITE, len(passes)), ok and len(passes) >= 85, why or 'passes=%d' % len(passes))
    clone(db, 'old660'); apply_cand(db, 'old660')
    ok2, passes2, why2 = run_suite(db, 'old660', OLDSUITE)
    check('PR #660 suite %s still GREEN on the candidate chain: %d assertions (>= 91 required)' % (OLDSUITE, len(passes2)), ok2 and len(passes2) >= 91, why2 or 'passes=%d' % len(passes2))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError as e:
        twice = 'TAMBAL_PAGAR_SO_SOURCE_CHANGED' in str(e)
    check('second application of the migration fails closed (precondition: already installed / audit function changed)', twice)
    clone(db, 'rb'); apply_cand(db, 'rb'); rb = rollback_sql()
    (EVID / 'ROLLBACK-tambal.sql').write_text('begin;\n' + rb + 'commit;\n')
    apply(db, 'rb', rb, later=False)
    r_fn = {norm(k): v for k, v in digest(db, 'rb', FN_Q).items()}
    check('ROLLBACK native: every function digest (definition + ACL + config + owner, incl. the restored audit function) equals the pre-candidate chain', r_fn == before, [k for k in set(r_fn) | set(before) if r_fn.get(k) != before.get(k)][:8])
    check('ROLLBACK native: triggers, policies, columns, constraints, indexes equal the pre-candidate chain', digest(db, 'rb', TRG_Q) == b_trg and digest(db, 'rb', POL_Q) == b_pol and digest(db, 'rb', COL_Q) == b_col and digest(db, 'rb', CON_Q) == b_con and digest(db, 'rb', IDX_Q) == b_idx, None)
    rc, out, err = raw(db, SMOKE_AFTER_ROLLBACK, 'rb')
    check('ROLLBACK native: after rollback the list rows can be deleted again by a client and the switch flips without a new note (behaviour of PR #660)', rc == 0 and 'DELETE_ALLOWED_AGAIN' in out and 'SWITCH_FLIPS_WITHOUT_NOTE' in out, (out + err)[-300:])
    rc, out, err = raw(db, "select admin_online_private.guard_all()||'/'||admin_online_private.fence_all()", 'cand')
    check('Admin Online: guard_all()/fence_all() on the candidate chain add nothing (0/0)', out.strip() == '0/0', out + err[-200:])
    rc, out, err = raw(db, "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prokind='f' and p.prosecdef and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute') and p.prosrc !~ 'admin_online_private\\.deny_admin_online' and p.proname<>'post_online_order' and p.proname not like 'admin\\_online\\_%' and not exists (select 1 from pg_depend d join pg_policy pol on d.classid='pg_policy'::regclass and d.objid=pol.oid where d.refclassid='pg_proc'::regclass and d.refobjid=p.oid)", 'cand')
    check('Admin Online: no client-callable SECURITY DEFINER function lacks deny_admin_online', out.strip() == '0', out)
    hits = subprocess.run(['grep', '-rIl', '-E', 'insert +into +(public\\.)?opname_order_items|delete +from +(public\\.)?opname_order_items', 'scripts', 'src', 'supabase/migrations'], cwd=ROOT, capture_output=True, text=True).stdout.split()
    hits = sorted(h for h in hits if not h.startswith('scripts/test-so-') and not h.endswith(CAND))
    check('SURVEY: no migration/src/script deletes opname_order_items rows (only inserts: app buatPerintah / opname_daftar_hitung); list: %s' % hits, not any('delete' in subprocess.run(['grep', '-n', '-i', 'delete +from +(public\\.)?opname_order_items', str(ROOT / h)], capture_output=True, text=True).stdout.lower() for h in hits if not h.endswith('_so_partial_pagar_darurat.sql')), hits)


def run_baseline(db, a):
    fresh(db)
    clone(db, 'red')
    rc, out, err = raw(db, (TESTS / SUITE).read_text(), 'red')
    passes = [l for l in err.splitlines() if 'BP_PASS ' in l]; fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    check('RED: suite fails at the baseline chain (PR #660 only): %d failed assertions, %d regression assertions pass on the old chain too' % (len(fails), len(passes)), rc != 0 and len(fails) >= 40, (rc, len(fails)))
    key = ['F2a', 'F2b', 'F2e', 'F2g', 'F1-2 menghapus BARIS TERAKHIR', 'F1-3 ada hitungan', 'F1-4 OWNER', 'F1-7 hapus 4 baris']
    check('RED: the core F1/F2 assertions fail on the old chain', all(any(f.startswith(k) for f in fails) for k in key), [k for k in key if not any(f.startswith(k) for f in fails)])
    check('RED: regression assertions hold on the old chain (F1-1, F1-8, F1-12, F1-13, F2m, F2o..F2t)', not any(f.startswith(('F1-1 ', 'F1-8 ', 'F1-12 ', 'F1-13', 'F2m ubah', 'F2o', 'F2p', 'F2q', 'F2r', 'F2s', 'F2t')) for f in fails), [f for f in fails if f.startswith(('F1-1 ', 'F1-8 ', 'F1-12', 'F2m ubah', 'F2o'))][:5])
    probe = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('a6100000-0000-4000-8000-0000000000a1','{"full_name":"RED owner"}');
update profiles set role='OWNER',is_active=true where id='a6100000-0000-4000-8000-0000000000a1';
insert into branches(id,code,name,type) values('a6200000-0000-4000-8000-0000000000a1','REDA','RED klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('a6300000-0000-4000-8000-0000000000a1','a6200000-0000-4000-8000-0000000000a1','REDW','RED gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban','BEBAN','D',false,true),('810004','Lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
insert into items(id,code,name,unit,item_type,buy_price,sell_price) values('a6400000-0000-4000-8000-0000000000a1','RED-A','Barang A','PCS','Persediaan',0,6500);
select public.stock_in_fifo('a6300000-0000-4000-8000-0000000000a1','a6400000-0000-4000-8000-0000000000a1',10,5000,'fixture','FX-REDA',current_date-5,null);
update stock_moves set created_at=now()-interval '10 days' where source='fixture';
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values('a6500000-0000-4000-8000-0000000000a1','OPO.RED','a6300000-0000-4000-8000-0000000000a1','x',now()-interval '2 days');
insert into opname_order_items(order_id,item_id) values('a6500000-0000-4000-8000-0000000000a1','a6400000-0000-4000-8000-0000000000a1');
insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('a6500000-0000-4000-8000-0000000000a1','a6400000-0000-4000-8000-0000000000a1',7,10);
grant select,insert,update,delete on public.opname_counts,public.opname_order_items,public.opname_orders,public.opname_results to authenticated;
select set_config('request.jwt.claim.sub','a6100000-0000-4000-8000-0000000000a1',true);select set_config('request.jwt.claims','{"role":"authenticated"}',true);
set local role authenticated;
delete from public.opname_order_items where order_id='a6500000-0000-4000-8000-0000000000a1';
select 'DEFECT posted_as_global='||(public.post_opname_atomic('a6500000-0000-4000-8000-0000000000a1',current_date,'{}'::jsonb)->>'no_hasil' is not null)::text;
reset role;
select 'DEFECT stock='||(select qty from stock where item_id='a6400000-0000-4000-8000-0000000000a1')||' opname_moves='||(select count(*) from stock_moves where source='opname')||' journals='||(select count(*) from journal_entries where source='opname')||' status='||(select status::text from opname_orders where id='a6500000-0000-4000-8000-0000000000a1');
update public.opname_partial_gate set enabled=false;
select 'DEFECT switch_flipped_without_new_note='||(select (not enabled)::text from public.opname_partial_gate);
rollback;
"""
    rc, out, err = raw(db, probe, 'red')
    lines = [l for l in out.splitlines() if l.startswith('DEFECT')]
    check('RED defect shown on the PR #660 chain: a client (Owner via API) empties the list of a COUNTED partial order and posts it as GLOBAL (stock 10 -> 7, opname move, journal, status Selesai); the switch is flipped without a new note',
          rc == 0 and len(lines) == 3 and 'posted_as_global=true' in lines[0] and 'stock=7' in lines[1] and 'journals=1' in lines[1] and 'status=Selesai' in lines[1] and 'switch_flipped_without_new_note=true' in lines[2], lines or err[-400:])


# ------------------------------------------------------------------ concurrency
W = 'cc300000-0000-4000-8000-000000000001'
it_ = lambda i: "cc400000-0000-4000-8000-0000000000%02d" % i
od_ = lambda i: "cc500000-0000-4000-8000-0000000000%02d" % i


def conc_checks(db, dn):
    """Returns [(label, ok, detail)] on database dn (already holding the candidate + CONC_FIX)."""
    out = []
    add = lambda label, ok, det=None: out.append((label, bool(ok), det))
    nl = lambda o: q1(db, dn, f"select count(*) from opname_order_items where order_id='{od_(o)}'")
    lst = lambda o, items: raw(db, "insert into opname_order_items(order_id,item_id) values " + ",".join(f"('{od_(o)}','{it_(i)}')" for i in items) + ";", dn)
    # C1: two sessions each delete one of the LAST TWO rows (no counts): serialised by the order lock; the second sees a one-row list -> refused
    lst(1, [1, 2])
    a1 = Sess(db, dn, CL + f"begin; delete from opname_order_items where order_id='{od_(1)}' and item_id='{it_(1)}'; /* conc-hold1 */ select pg_sleep(2.5); commit;")
    ok1 = sleeping(db, dn, 'conc-hold1')
    b1 = Sess(db, dn, CL + f"/* conc-del1 */ delete from opname_order_items where order_id='{od_(1)}' and item_id='{it_(2)}';")
    ok2 = waiting(db, dn, 'conc-del1')
    ra, rb = a1.done(), b1.done()
    add('CONC 1 two clients each delete one of the last two list rows at once: the second waits on the order lock, then sees a one-row list and is refused (OPNAME_DAFTAR_JADI_GLOBAL); list keeps 1 row',
        ok1 and ok2 and ra[0] == 0 and rb[0] != 0 and 'OPNAME_DAFTAR_JADI_GLOBAL' in rb[2] and nl(1) == '1', (ok1, ok2, ra[2][-120:], rb[2][-160:], nl(1)))
    # C2: a count is being locked (uncommitted) while a client deletes a list row: the delete waits, then sees the count -> refused TERKUNCI
    lst(2, [1, 2, 3])
    a2 = Sess(db, dn, CL + f"begin; insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('{od_(2)}','{it_(1)}',8,10); /* conc-hold2 */ select pg_sleep(2.5); commit;")
    ok1 = sleeping(db, dn, 'conc-hold2')
    b2 = Sess(db, dn, CL + f"/* conc-del2 */ delete from opname_order_items where order_id='{od_(2)}' and item_id='{it_(2)}';")
    ok2 = waiting(db, dn, 'conc-del2')
    ra, rb = a2.done(), b2.done()
    add('CONC 2 a count is locked (uncommitted) while a client deletes a list row: the delete waits, then sees the count and is refused (OPNAME_DAFTAR_TERKUNCI); list keeps 3 rows, count kept',
        ok1 and ok2 and ra[0] == 0 and rb[0] != 0 and 'OPNAME_DAFTAR_TERKUNCI' in rb[2] and nl(2) == '3' and q1(db, dn, f"select count(*) from opname_counts where order_id='{od_(2)}'") == '1', (ok1, ok2, ra[2][-120:], rb[2][-160:], nl(2)))
    # C3: delete a (non-last) row while another session locks a count AFTER the delete: both complete, no deadlock
    lst(3, [1, 2, 3])
    a3 = Sess(db, dn, CL + f"begin; delete from opname_order_items where order_id='{od_(3)}' and item_id='{it_(1)}'; /* conc-hold3 */ select pg_sleep(2.0); commit;")
    ok1 = sleeping(db, dn, 'conc-hold3')
    b3 = Sess(db, dn, CL + f"/* conc-cnt3 */ insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('{od_(3)}','{it_(2)}',9,10);")
    ok2 = waiting(db, dn, 'conc-cnt3')
    ra, rb = a3.done(), b3.done()
    add('CONC 3 delete of a non-last row (no counts) while a Kunci insert waits on the same order: both complete in order, no deadlock; list 2 rows, 1 count',
        ok1 and ok2 and ra[0] == 0 and rb[0] == 0 and nl(3) == '2' and q1(db, dn, f"select count(*) from opname_counts where order_id='{od_(3)}'") == '1', (ok1, ok2, ra[2][-120:], rb[2][-160:], nl(3)))
    # C4: rows moved in opposite directions between two orders at the same time: ordered locks, no deadlock
    lst(4, [4, 5]); lst(5, [6, 7])
    a4 = Sess(db, dn, CL + f"begin; update opname_order_items set order_id='{od_(5)}' where order_id='{od_(4)}' and item_id='{it_(4)}'; /* conc-hold4 */ select pg_sleep(1.5); commit;")
    ok1 = sleeping(db, dn, 'conc-hold4')
    b4 = Sess(db, dn, CL + f"/* conc-mv4 */ update opname_order_items set order_id='{od_(4)}' where order_id='{od_(5)}' and item_id='{it_(6)}';")
    ra, rb = a4.done(), b4.done()
    add('CONC 4 rows moved in opposite directions between two orders at the same time: no deadlock; each order keeps at least one row', ok1 and ra[0] == 0 and rb[0] == 0 and int(nl(4)) >= 1 and int(nl(5)) >= 1 and int(nl(4)) + int(nl(5)) == 4, (ok1, ra[2][-120:], rb[2][-160:], nl(4), nl(5)))
    # C5: delete of the last-but-one row while the post of the same (partial) order runs: post refused by the fence, delete (no counts) allowed, nothing posted, no deadlock
    lst(6, [8, 9]); raw(db, f"insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('{od_(7)}','{it_(10)}',8,10);", dn); lst(7, [10, 11])
    pst = Sess(db, dn, CL + f"/* conc-post7 */ select public.post_opname_atomic('{od_(7)}',current_date,'{{}}'::jsonb);")
    rp = pst.done()
    add('CONC 5 a client posts a counted PARTIAL order: refused (OPNAME_PARTIAL_LAPORAN) and the list cannot be emptied afterwards from the client (OPNAME_DAFTAR_TERKUNCI); nothing posted',
        rp[0] != 0 and 'OPNAME_PARTIAL_LAPORAN' in rp[2] and q1(db, dn, "select count(*) from journal_entries where source='opname'") == '0'
        and raw(db, "set role authenticated;" + f"select set_config('request.jwt.claim.sub','cc100000-0000-4000-8000-000000000001',false);delete from opname_order_items where order_id='{od_(7)}';", dn)[0] != 0 and nl(7) == '2', (rp[2][-150:], nl(7)))
    add('CONC after all races: trial balance zero, every stock row equals its layers', q1(db, dn, "select coalesce(sum(debit-credit),0)=0 from journal_lines") == 't' and q1(db, dn, "select count(*) from stock s where greatest(s.qty,0)<>(select coalesce(sum(l.qty_left),0) from stock_layers l where l.warehouse_id=s.warehouse_id and l.item_id=s.item_id)") == '0', None)
    return out


def run_conc(db, a):
    fresh(db)
    clone(db, 'conc'); apply_cand(db, 'conc')
    rc, o, e = raw(db, CONC_FIX, 'conc'); assert rc == 0, e
    for label, ok, det in conc_checks(db, 'conc'): check(label, ok, det)


# ------------------------------------------------------------------ mutants
def mutants():
    """(name, [(old, new), ...], conc_needed) - each old must occur exactly once in the migration text."""
    GR = "if st is distinct from 'Terbuka' then return coalesce(new,old); end if;"
    return [
        ('M01 guard trigger is AFTER (structural: too late)', [("create trigger a00_opname_partial_scope_guard before delete or update", "create trigger a00_opname_partial_scope_guard after delete or update")], False),
        ('M02 guard trigger named so that it runs late (install check disabled too)', [("create trigger a00_opname_partial_scope_guard before", "create trigger zz_opname_partial_scope_guard before"), ("t.tgname='a00_opname_partial_scope_guard' and t.tgenabled='O' and (t.tgtype & 31)=27)\n  or (select min(t.tgname) from pg_trigger t where t.tgrelid='public.opname_order_items'::regclass and not t.tgisinternal and (t.tgtype & 3)=3)<>'a00_opname_partial_scope_guard'", "t.tgname='zz_opname_partial_scope_guard' and t.tgenabled='O' and (t.tgtype & 31)=27) and false"), ("and t.tgname='a00_opname_partial_scope_guard') then\n  raise exception 'TAMBAL_PAGAR_SO_SOURCE_CHANGED: tambalan sudah terpasang'", "and t.tgname='zz_opname_partial_scope_guard') then\n  raise exception 'TAMBAL_PAGAR_SO_SOURCE_CHANGED: tambalan sudah terpasang'")], False),
        ('M03 guard trigger does not cover UPDATE (DELETE only; install check disabled too)', [("before delete or update of order_id,item_id on public.opname_order_items", "before delete on public.opname_order_items"), ("(t.tgtype & 31)=27)", "(t.tgtype & 15)=11)")], False),
        ('M04 UPDATE column list drops item_id', [("update of order_id,item_id on", "update of order_id on")], False),
        ('M05 UPDATE column list drops order_id', [("update of order_id,item_id on", "update of item_id on")], False),
        ('M06 role test removed (the DBA/definer path is blocked too)', [("if current_user not in ('authenticated','anon') then return coalesce(new,old); end if;\n", "")], False),
        ('M07 role test names only anon (authenticated clients pass)', [("if current_user not in ('authenticated','anon') then", "if current_user not in ('anon') then")], False),
        ('M08 gate ignored (kill switch dead for the list guard)', [(" if not public.opname_partial_gate_aktif() then return coalesce(new,old); end if;\n", "")], False),
        ('M09 gate inverted (guard active only when the switch is OFF)', [("if not public.opname_partial_gate_aktif() then return", "if public.opname_partial_gate_aktif() then return")], False),
        ('M10 gate read from the table directly (client cannot read it: refusal text changes; missing row would fail open)', [("if not public.opname_partial_gate_aktif() then return", "if not coalesce((select g.enabled from public.opname_partial_gate g where g.id),false) then return")], False),
        ('M11 no order lock (FOR UPDATE removed): racing deletes both pass', [("perform 1 from public.opname_orders o where o.id=old.order_id for update;", "perform 1 from public.opname_orders o where o.id=old.order_id;"), ("perform 1 from public.opname_orders o where o.id in(old.order_id,new.order_id) order by o.id for update;", "perform 1 from public.opname_orders o where o.id in(old.order_id,new.order_id) order by o.id;")], True),
        ('M12 order lock only on the old order when a row is moved (second order unlocked)', [("perform 1 from public.opname_orders o where o.id in(old.order_id,new.order_id) order by o.id for update;", "perform 1 from public.opname_orders o where o.id=old.order_id for update;")], False),
        ('M13 status test removed (non-Terbuka orders get the new message too)', [(GR + " -- bukan Terbuka / tidak terlihat: guard lama yang bicara\n", "\n")], False),
        ('M14 status test inverted (only non-Terbuka orders are guarded)', [("if st is distinct from 'Terbuka' then return coalesce(new,old); end if; -- bukan", "if st is not distinct from 'Terbuka' then return coalesce(new,old); end if; -- bukan")], False),
        ('M15 counts rule removed', [("if exists(select 1 from public.opname_counts c where c.order_id=old.order_id) then", "if false then")], False),
        ('M16 counts rule reads the wrong table (opname_results)', [("select 1 from public.opname_counts c where c.order_id=old.order_id", "select 1 from public.opname_results c where c.order_id=old.order_id")], False),
        ('M17 counts rule reads new.order_id (null on DELETE)', [("select 1 from public.opname_counts c where c.order_id=old.order_id", "select 1 from public.opname_counts c where c.order_id=new.order_id")], False),
        ('M18 counts rule only for DELETE (moves and swaps with counts pass)', [("if exists(select 1 from public.opname_counts c where c.order_id=old.order_id) then", "if tg_op='DELETE' and exists(select 1 from public.opname_counts c where c.order_id=old.order_id) then")], False),
        ('M19 empty-list rule removed', [("  and not exists(select 1 from public.opname_order_items i where i.order_id=old.order_id and i.id<>old.id) then", "  and false then")], False),
        ('M20 empty-list rule counts the row itself (never empty)', [("where i.order_id=old.order_id and i.id<>old.id) then", "where i.order_id=old.order_id) then")], False),
        ('M21 empty-list rule also blocks swapping item_id (over-block)', [("if (tg_op='DELETE' or new.order_id is distinct from old.order_id)\n  and not exists", "if true\n  and not exists")], False),
        ('M22 empty-list rule ignores moves (only DELETE)', [("if (tg_op='DELETE' or new.order_id is distinct from old.order_id)", "if (tg_op='DELETE')")], False),
        ('M23 messages swapped (counts branch speaks the global message)', [("raise exception 'OPNAME_DAFTAR_TERKUNCI: Daftar", "raise exception 'OPNAME_DAFTAR_JADI_GLOBAL: Daftar")], False),
        ('M24 pass-through when keys unchanged removed (any update of the row is blocked)', [(" if tg_op='UPDATE' and new.order_id is not distinct from old.order_id and new.item_id is not distinct from old.item_id then return new; end if;\n", "")], False),
        ('M25 guard is SECURITY DEFINER (never sees the client role; install check disabled too)', [("create function public.opname_partial_scope_guard() returns trigger\nlanguage plpgsql set search_path='' as $$", "create function public.opname_partial_scope_guard() returns trigger\nlanguage plpgsql security definer set search_path='' as $$"), ("if (select p.prosecdef or array_to_string", "if false and (select p.prosecdef or array_to_string")], False),
        ('M26 ACL: guard executable by authenticated (install check disabled too)', [("revoke all on function public.opname_partial_scope_guard() from public,anon,authenticated,service_role;", "grant execute on function public.opname_partial_scope_guard() to authenticated;"), ("if has_function_privilege('authenticated','public.opname_partial_scope_guard()','EXECUTE') or has_function_privilege('anon','public.opname_partial_scope_guard()','EXECUTE')\n  or has_function_privilege('service_role','public.opname_partial_scope_guard()','EXECUTE') then", "if false then")], False),
        ('M27 guard function without empty search_path (install check disabled too)', [("create function public.opname_partial_scope_guard() returns trigger\nlanguage plpgsql set search_path='' as $$", "create function public.opname_partial_scope_guard() returns trigger\nlanguage plpgsql as $$"), ("or array_to_string(coalesce(p.proconfig,'{}'),',') not like '%search_path=\"\"%' from pg_proc p where p.oid='public.opname_partial_scope_guard()'::regprocedure", "from pg_proc p where p.oid='public.opname_partial_scope_guard()'::regprocedure")], False),
        ('M28 F2: "must differ from the old note" rule removed', [(" if new.enabled is distinct from old.enabled and btrim(new.note) is not distinct from btrim(old.note) then", " if false then"), ("if position('btrim(new.note) is not distinct from btrim(old.note)' in", "if position('btrim(new.note)' in")], False),
        ('M29 F2: comparison without trimming (spaces make a "new" note)', [("btrim(new.note) is not distinct from btrim(old.note) then", "new.note is not distinct from old.note then"), ("if position('btrim(new.note) is not distinct from btrim(old.note)' in", "if position('new.note is not distinct from old.note' in")], False),
        ('M30 F2: minimum length rule removed', [("if new.enabled is distinct from old.enabled and length(btrim(coalesce(new.note,'')))<3 then", "if false then")], False),
        ('M31 F2: the rule applies to every update, not only when the switch flips', [(" if new.enabled is distinct from old.enabled and btrim(new.note) is not distinct from btrim(old.note) then", " if btrim(new.note) is not distinct from btrim(old.note) then"), ("if position('btrim(new.note) is not distinct from btrim(old.note)' in", "if position('btrim(new.note)' in")], False),
        ('M32 F2: log row stores the OLD note as reason', [("values(auth.uid(),old.enabled,new.enabled,new.note);", "values(auth.uid(),old.enabled,new.enabled,old.note);")], False),
        ('M33 F2: delete refusal removed', [("if tg_op in ('DELETE','TRUNCATE') then", "if tg_op in ('TRUNCATE') then")], False),
        ('M34 F2: audit function loses SECURITY DEFINER (install check disabled too)', [("create or replace function public.opname_partial_gate_audit() returns trigger\nlanguage plpgsql security definer set search_path='' as $$", "create or replace function public.opname_partial_gate_audit() returns trigger\nlanguage plpgsql set search_path='' as $$"), ("if not (select p.prosecdef and array_to_string(p.proconfig,',') like '%search_path=\"\"%' from pg_proc p where p.oid='public.opname_partial_gate_audit()'::regprocedure)\n  or", "if false\n  or")], False),
        ('M35 F2: changed_by no longer stamped from auth.uid()', [(" new.changed_by:=auth.uid();\n", " new.changed_by:=null;\n")], False),
        ('M36 post_opname_atomic touched by the migration (install check disabled too)', [("do $check$\nbegin\n", "do $check$\nbegin\n execute replace(pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure),'perform admin_online_private.deny_admin_online();','/* opname_partial */ perform admin_online_private.deny_admin_online();');\n"), ("if position('opname_partial' in pg_get_functiondef('public.post_opname_atomic(uuid,date,jsonb)'::regprocedure))<>0 then", "if false then")], False),
    ]


def run_mutations(db, a):
    fresh(db)
    base = cand_text()
    clone(db, 'ctl'); apply_cand(db, 'ctl', base)
    ok, passes, why = run_suite(db, 'ctl', SUITE)
    check('CONTROL: unmutated candidate passes the suite (%d assertions)' % len(passes), ok, why)
    rc, o, e = raw(db, CONC_FIX, 'ctl'); assert rc == 0, e
    cc = conc_checks(db, 'ctl')
    check('CONTROL: unmutated candidate passes the concurrency checks (%d)' % len(cc), all(c[1] for c in cc), [c for c in cc if not c[1]][:2])
    want = len(passes)
    only = os.environ.get('SP_ONLY', '').split(',') if os.environ.get('SP_ONLY') else None
    killed = 0; total = 0; detail = {}
    for name, edits, needs_conc in mutants():
        if only and not any(name.startswith(o) for o in only): continue
        total += 1
        bad_anchor = [o[:60] for o, n in edits if base.count(o) != 1]
        if bad_anchor:
            check('MUTANT ' + name + ' (anchor found exactly once)', False, bad_anchor); detail[name] = dict(killed=False, why='anchor'); continue
        mutated = base
        for o, n in edits: mutated = mutated.replace(o, n)
        clone(db, 'mut')
        try:
            apply_cand(db, 'mut', mutated)
        except RuntimeError as e:
            killed += 1; detail[name] = dict(killed=True, how='apply-fails', why=str(e)[:160].replace('\n', ' '))
            check('MUTANT ' + name + ' -> killed (does not even apply: %s)' % str(e)[:100].replace('\n', ' '), True); continue
        ok, passes, why = run_suite(db, 'mut', SUITE)
        dead = not ok or len(passes) < want; how = 'suite'
        if not dead and needs_conc:
            rc, o, e = raw(db, CONC_FIX, 'mut'); assert rc == 0, e
            bad = [c for c in conc_checks(db, 'mut') if not c[1]]
            if bad: dead = True; how = 'conc: ' + bad[0][0][:60]; why = how
        killed += dead
        detail[name] = dict(killed=dead, how=how if dead else 'SURVIVED', why=why[:160])
        check('MUTANT ' + name + ' -> %s' % ('KILLED (%s): %s' % (how, why[:90]) if dead else 'SURVIVED (suite still green, %d)' % len(passes)), dead, why)
    check('MUTANTS killed %d / %d (>= 20 required)' % (killed, total), killed == total and (total >= 20 or only is not None))
    (EVID / 'mutants-detail-tambal.json').write_text(json.dumps(detail, indent=1, ensure_ascii=False))


# ------------------------------------------------------------------ neighbours
NEIGH = ['test-opname-posting-postgres.py', 'test-opname-posting-native-postgres.py', 'test-opname-cancel-postgres.py', 'test-f1-opname-akun-selisih-postgres.py',
         'test-so-surplus-hpp-postgres.py', 'test-so-kasbon-neto-postgres.py', 'test-cegah-selisih-so-postgres.py', 'test-koreksi-so-per-baris-postgres.py', 'test-so-partial-pagar-postgres.py']


def run_neighbours(db, a):
    base_tree = os.environ.get('SP_BASE_TREE')
    check('NEIGHBOUR prerequisite: pristine origin/main worktree given (SP_BASE_TREE)', bool(base_tree) and Path(base_tree).is_dir(), base_tree)
    only = os.environ.get('SP_NEIGH', '').split(',') if os.environ.get('SP_NEIGH') else None
    for nb in NEIGH:
        if only and nb not in only: continue
        res = {}
        for tag, tree in (('without', base_tree), ('with', str(ROOT))):
            env = {**os.environ, 'SP_BASE_TREE': base_tree, 'SP_EVIDENCE': '/opt/data/cache/scratch'}
            r = subprocess.run([sys.executable, '-I', str(Path(tree) / 'scripts' / nb), '--pg-bin', a.pg_bin], capture_output=True, text=True, cwd=tree, env=env)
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
    for k in ('baseline', 'diff', 'mutations', 'conc', 'neighbours'): ap.add_argument('--' + k, action='store_true')
    a = ap.parse_args()
    fn = run_baseline if a.baseline else run_diff if a.diff else run_mutations if a.mutations else run_conc if a.conc else run_neighbours if a.neighbours else run_green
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
