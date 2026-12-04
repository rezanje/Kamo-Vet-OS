#!/usr/bin/env python3
"""SO SEBAGIAN = LAPORAN SAJA (migrasi *_so_partial_laporan.sql): simpan hitungan + laporan selisih di tabel terpisah; tidak ada stok/jurnal/HPP/pendapatan/beban/faktur/tagihan.
Native throwaway PostgreSQL only (full migration chain, fictional fixtures). Never accepts a database URL.

  python3 -I scripts/test-so-partial-laporan-postgres.py --pg-bin DIR [--json out.json] [--baseline | --diff | --mutations | --conc | --neighbours]
  (default)     chain (main + PR #660 + tambal) + candidate: SQL suite supabase/tests/so_partial_laporan.sql, the pagar (#660) and tambal suites still green,
                identity (NO existing function/trigger/policy/column/constraint/index changed; exactly the new objects), second application fails closed, ROLLBACK proof, Admin Online.
  --baseline    chain WITHOUT the candidate: the suite FAILS (RED); defect shown: a counted partial SO can neither be saved as a report nor cancelled nor posted (stuck Terbuka).
  --diff        >= 200 randomised opnames on the chain WITHOUT and WITH the candidate: GLOBAL and PARTIAL (gate ON and OFF) identical (the candidate must change nothing for posting);
                plus 60 random twin fixtures: report value == real posting value (HPP per item).
  --mutations   every mutant of the candidate in a cloned database must be killed by the suite (or the concurrency checks).
  --conc        independent sessions, real locks: number series under concurrency, concurrent owner edits, double save, save vs sale (no wait), save vs Kunci.
  --neighbours  existing opname suites on a pristine tree (SP_BASE_TREE = Part 1 head) vs this worktree; differences are listed, never hidden.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`.
"""
from pathlib import Path
import argparse, importlib.util, json, os, random, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('bpbase', ROOT / 'scripts/test-batalkan-penerimaan-petshop-postgres.py')
bp = importlib.util.module_from_spec(spec); sys.modules['bpbase'] = bp; spec.loader.exec_module(bp)
MIGRATIONS, TESTS = bp.MIGRATIONS, bp.TESTS
_found = sorted(MIGRATIONS.glob('*_so_partial_laporan.sql')) or sorted((ROOT / 'supabase/candidates').glob('*_so_partial_laporan.sql'))
CANDFILE = _found[0]
CAND = CANDFILE.name
bp.CAND = CAND
SUITE = 'so_partial_laporan.sql'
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
    tmp = Path(tempfile.mkdtemp(prefix='lpchain.', dir='/opt/data'))
    try:
        (tmp / 'supabase/migrations').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
        for f in MIGRATIONS.glob('*.sql'):
            if f.name < CAND and f.name not in exclude:  # only migrations BEFORE the candidate (later-numbered stacked migrations need the candidate as precondition)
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

NEW_FUNCS = sorted(['baca_opname_laporan(uuid,uuid,integer)', 'batalkan_opname_laporan(uuid,text)', 'daftar_opname_laporan(uuid,integer,integer)', 'opname_laporan_akses(uuid,boolean)', 'opname_laporan_guard()', 'opname_laporan_hitung(uuid,jsonb)', 'opname_laporan_item_guard()', 'opname_laporan_no_truncate()', 'opname_laporan_nomor()', 'opname_laporan_revisi_guard()', 'opname_laporan_ringkasan(jsonb,jsonb)', 'simpan_opname_laporan(uuid,date,jsonb)', 'ubah_opname_laporan(uuid,jsonb,text)'])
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


# ------------------------------------------------------------------ report value == posting value (randomised twins)
LAP_PRELUDE = None


def lap_prelude():
    """DIFF_PRELUDE with runlap(): same fixture as runcase(part=true) but SAVES A REPORT instead of posting. Returns the report lines + proof that nothing else moved."""
    s = DIFF_PRELUDE
    s = s.replace('create function pg_temp.runcase(seed int,spec jsonb,part boolean)', 'create function pg_temp.runlap(seed int,spec jsonb,part boolean)')
    old_call = "r:=public.post_opname_atomic(oid,(now() at time zone 'Asia/Jakarta')::date,counts);ref:=r->>'no_hasil';"
    assert s.count(old_call) == 1
    s = s.replace(old_call, "r:=public.simpan_opname_laporan(oid,(now() at time zone 'Asia/Jakarta')::date,counts);ref:=r->>'no_bukti';")
    a = s.index("select jsonb_build_object('seed',seed,'err',null,")
    b = s.index("into out;", a) + len("into out;")
    new_ok = (
        "select jsonb_build_object('seed',seed,'err',null,'snap_same',s0=pg_temp.sn(wh,ids),'nopr_same',nopr0=public.opname_posting_number('OPR',(now() at time zone 'Asia/Jakarta')::date),\n"
        "  'results',(select count(*) from public.opname_results),'journals',(select count(*) from public.journal_entries where source='opname'),\n"
        "  'status',(select status::text from public.opname_orders where id=oid),'rev',(select revisi_terakhir from public.opname_laporan where order_id=oid),\n"
        "  'items',(select coalesce(jsonb_agg(jsonb_build_object('i',array_position(ids,x.item_id),'sis',x.qty_sistem,'fis',x.qty_fisik,'sel',x.selisih,'v',x.nilai_hpp,'flags',x.bendera) order by array_position(ids,x.item_id)),'[]')\n"
        "     from public.opname_laporan_items x join public.opname_laporan_revisi rv on rv.id=x.revisi_id join public.opname_laporan l on l.id=rv.laporan_id where l.order_id=oid and not x.belum_dihitung)) into out;")
    s = s[:a] + new_ok + s[b:]
    # refusal branch: also report that snapshot is unchanged (already there as snap_same)
    return s


def run_twins(db, runs_g):
    """Every randomised case: the report refuses exactly when real posting refuses, and per item: same system qty, same count, same difference, HPP value == posting value."""
    rnd = random.Random(20261204)
    cases = [gen_case_a(s, rnd) for s in range(1, 161)] + [gen_case_b(s, rnd) for s in range(1001, 1081)]
    pre = lap_prelude()
    sql = pre + "".join("select 'CASE '||pg_temp.runlap(%d,%s::jsonb,true)::text;\n" % (c['seed'], "'" + json.dumps(c['spec']).replace("'", "''") + "'") for c in cases) + "rollback;\n"
    rc, out, err = raw(db, sql, 'new')
    lap = parse(out)
    check('TWIN: all %d cases executed (report path)' % len(cases), rc == 0 and len(lap) == len(cases), (rc, len(lap), err[-300:]))
    both_ok = both_err = mism = both_flag = both_flag2 = 0; bad = []; nitems = 0; maxdiff = 0
    for s, g in runs_g.items():
        r = lap.get(s)
        if r is None: bad.append((s, 'missing')); continue
        g_err, r_err = bool(g.get('err')), bool(r.get('err'))
        if g_err and not r_err and 'Harga modal barang' in (g.get('err') or ''):
            # posting refuses an item whose cost is unknown anywhere; the report must still be possible and says so with a flag (and changes nothing)
            flagged = any(('hpp_kosong' in (x.get('flags') or []) or 'tanpa_harga' in (x.get('flags') or [])) for x in (r.get('items') or []))
            if flagged and r.get('snap_same') and r.get('nopr_same') and r.get('results') == 0 and r.get('journals') == 0: both_flag += 1
            else: bad.append((s, 'unknown-cost item not flagged / side effects', r.get('items')))
            continue
        if g_err and not r_err and 'perlu diulang karena sesudah dihitung' in (g.get('err') or ''):
            # posting refuses a shortage larger than today's stock (item still sold after the count); the report is still possible and flags it
            flagged = any('stok_kurang_dari_selisih' in (x.get('flags') or []) for x in (r.get('items') or []))
            if flagged and r.get('snap_same') and r.get('nopr_same') and r.get('results') == 0 and r.get('journals') == 0: both_flag2 += 1
            else: bad.append((s, 'recount case not flagged / side effects', r.get('items')))
            continue
        if g_err != r_err:
            bad.append((s, 'outcome', (g.get('err') or '')[:90], (r.get('err') or '')[:90])); continue
        if g_err:
            both_err += 1
            if not r.get('snap_same') or not r.get('nopr_same'): bad.append((s, 'refused report changed something'))
            continue
        both_ok += 1
        if not (r.get('snap_same') and r.get('nopr_same') and r.get('results') == 0 and r.get('journals') == 0 and r.get('status') == 'Selesai' and r.get('rev') == 1):
            bad.append((s, 'report side effects', {k: r.get(k) for k in ('snap_same', 'nopr_same', 'results', 'journals', 'status', 'rev')})); continue
        post = {x['i']: x for x in g['ritems']}; rep = {x['i']: x for x in r['items']}
        mv = {m['i']: m for m in g['moves']}
        for i, p in post.items():
            x = rep.get(i)
            if x is None or p['sis'] != x['sis'] or p['fis'] != x['fis'] or p['sel'] != x['sel']:
                bad.append((s, i, 'qty', p, x)); continue
            nitems += 1
            if p['sel'] != 0:
                m = mv.get(i)
                want = (1 if p['sel'] > 0 else -1) * abs(m['q']) * m['c']
                got = x['v']
                maxdiff = max(maxdiff, abs(want - got))
                if got is None or abs(want - got) > 0.02: bad.append((s, i, 'value', want, got))
    check('TWIN: report value == real posting value: %d cases, %d reported & posted (%d items; max |HPP diff| %.4f), %d refused by both (nothing changed), %d refused by posting for unknown cost but reported WITH a flag, %d refused by posting (stock now below the shortage) but reported WITH a flag (nothing changed)' % (len(cases), both_ok, nitems, maxdiff, both_err, both_flag, both_flag2), not bad and both_ok >= 120, bad[:4])
    return lap


# ------------------------------------------------------------------ green
def run_green(db, a):
    fresh(db)
    clone(db, 'before'); before = {norm(k): v for k, v in digest(db, 'before', FN_Q).items()}
    b_trg = digest(db, 'before', TRG_Q); b_pol = digest(db, 'before', POL_Q); b_col = digest(db, 'before', COL_Q); b_con = digest(db, 'before', CON_Q); b_idx = digest(db, 'before', IDX_Q)
    clone(db, 'cand'); apply_cand(db, 'cand')
    after = {norm(k): v for k, v in digest(db, 'cand', FN_Q).items()}
    changed = sorted(k for k in before if k in after and before[k] != after[k]); new = sorted(k for k in after if k not in before); gone = sorted(k for k in before if k not in after)
    check('IDENTITY: NO existing function changed or removed (definition, ACL, config, owner); new functions are exactly the %d report functions' % len(NEW_FUNCS), not changed and not gone and new == NEW_FUNCS, (changed, gone, new))
    check('IDENTITY: post_opname_atomic / opname_posting_number / cancel_opname_draft / stock_out_fifo / stock_in_fifo / issue_stock_document_recorded / opname_posting_journal / opname_surplus_cost / opname_partial_fence / opname_partial_scope_guard / opname_partial_gate_audit present and byte-identical',
          all(k in after and before[k] == after[k] for k in before if re.match(r'(post_opname_atomic|opname_posting_number|cancel_opname_draft|stock_out_fifo|stock_in_fifo|issue_stock_document_recorded|opname_posting_journal|opname_surplus_cost|opname_partial_|guard_completed_opname_counts|opname_posting_access)', k)) and 'post_opname_atomic(uuid,date,jsonb)' in after, None)
    a_trg = digest(db, 'cand', TRG_Q); a_pol = digest(db, 'cand', POL_Q); a_col = digest(db, 'cand', COL_Q); a_con = digest(db, 'cand', CON_Q); a_idx = digest(db, 'cand', IDX_Q)
    only_new = lambda b, a_: sorted(k for k in a_ if k not in b)
    mine = lambda k: re.match(r'(public\.)?opname_laporan', k)
    check('IDENTITY triggers: nothing existing removed/changed; exactly 9 new triggers, all on the three new tables (guard, no-truncate, Admin Online fence)',
          not [k for k in b_trg if a_trg.get(k) != b_trg[k]] and len(only_new(b_trg, a_trg)) == 9 and all(mine(k) for k in only_new(b_trg, a_trg)), only_new(b_trg, a_trg))
    check('IDENTITY policies/columns/constraints/indexes: nothing existing changed or removed; additions only on the new tables',
          all(a_pol.get(k) == v for k, v in b_pol.items()) and all(a_col.get(k) == v for k, v in b_col.items()) and all(a_con.get(k) == v for k, v in b_con.items()) and all(a_idx.get(k) == v for k, v in b_idx.items())
          and all(mine(k) for k in only_new(b_pol, a_pol) + only_new(b_col, a_col) + only_new(b_con, a_con) + only_new(b_idx, a_idx)) and len(only_new(b_pol, a_pol)) == 3,
          (only_new(b_pol, a_pol), [k for k in only_new(b_col, a_col) if not mine(k)][:3], [k for k in only_new(b_con, a_con) if not mine(k)][:3]))
    ok, passes, why = run_suite(db, 'cand', SUITE)
    check('SQL suite %s GREEN: %d assertions passed (>= 180 required)' % (SUITE, len(passes)), ok and len(passes) >= 180, why or 'passes=%d' % len(passes))
    for suite, need in (('so_partial_pagar.sql', 91), ('so_pagar_tambal.sql', 88)):
        cn = 'old_' + suite[:9].replace('.', '_')
        clone(db, cn); apply_cand(db, cn)
        ok2, passes2, why2 = run_suite(db, cn, suite)
        check('Earlier suite %s still GREEN on the candidate chain: %d assertions (>= %d required)' % (suite, len(passes2), need), ok2 and len(passes2) >= need, why2 or 'passes=%d' % len(passes2))
    try:
        apply(db, 'cand', cand_text(), later=False); twice = False
    except RuntimeError as e:
        twice = 'LAPORAN_SO_SOURCE_CHANGED' in str(e)
    check('second application of the migration fails closed (precondition: already installed)', twice)
    clone(db, 'rb'); apply_cand(db, 'rb'); rb = rollback_sql()
    (EVID / 'ROLLBACK-laporan.sql').write_text('begin;\n' + rb + 'commit;\n')
    apply(db, 'rb', rb, later=False)
    r_fn = {norm(k): v for k, v in digest(db, 'rb', FN_Q).items()}
    check('ROLLBACK native: every function digest equals the pre-candidate chain (nothing left, nothing changed)', r_fn == before, [k for k in set(r_fn) | set(before) if r_fn.get(k) != before.get(k)][:8])
    check('ROLLBACK native: triggers, policies, columns, constraints, indexes equal the pre-candidate chain', digest(db, 'rb', TRG_Q) == b_trg and digest(db, 'rb', POL_Q) == b_pol and digest(db, 'rb', COL_Q) == b_col and digest(db, 'rb', CON_Q) == b_con and digest(db, 'rb', IDX_Q) == b_idx, None)
    rc, out, err = raw(db, SMOKE_AFTER_ROLLBACK, 'rb')
    check('ROLLBACK native: after rollback a GLOBAL opname still posts (stock moved, journal made, OPR number used) and the old fence still refuses a partial post', rc == 0 and 'GLOBAL_POSTED' in out and 'PARTIAL_REFUSED' in out + err and 'TABLE_GONE' in out, (out + err)[-300:])
    rc, out, err = raw(db, "select admin_online_private.guard_all()||'/'||admin_online_private.fence_all()", 'cand')
    check('Admin Online: guard_all()/fence_all() on the candidate chain add nothing beyond what the migration already installed on the three new tables (0/0)', out.strip() == '0/0', out + err[-200:])
    rc, out, err = raw(db, "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prokind='f' and p.prosecdef and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute') and p.prosrc !~ 'admin_online_private\\.deny_admin_online' and p.proname<>'post_online_order' and p.proname not like 'admin\\_online\\_%' and not exists (select 1 from pg_depend d join pg_policy pol on d.classid='pg_policy'::regclass and d.objid=pol.oid where d.refclassid='pg_proc'::regclass and d.refobjid=p.oid)", 'cand')
    check('Admin Online: no client-callable SECURITY DEFINER function lacks deny_admin_online', out.strip() == '0', out)
    hits = subprocess.run(['grep', '-rIl', '-E', 'opname_laporan', 'scripts', 'src', 'supabase/migrations'], cwd=ROOT, capture_output=True, text=True).stdout.split()
    check('SURVEY: nothing in src reads the new tables except through the five RPCs (no .from("opname_laporan*") table access); list: %s' % sorted(h for h in hits if h.startswith('src')),
          not subprocess.run(['grep', '-rn', '-E', r"from\(['\"]opname_laporan", 'src'], cwd=ROOT, capture_output=True, text=True).stdout.strip(), hits)


def rollback_sql():
    """ROLLBACK.sql: drops the three tables (reports are LOST: export first) and the thirteen functions. No stock/journal/money data is touched."""
    fn = ["public." + f for f in NEW_FUNCS if not f.startswith(('opname_laporan_guard', 'opname_laporan_revisi_guard', 'opname_laporan_item_guard', 'opname_laporan_no_truncate'))]
    trg = ["public." + f for f in NEW_FUNCS if f.startswith(('opname_laporan_guard', 'opname_laporan_revisi_guard', 'opname_laporan_item_guard', 'opname_laporan_no_truncate'))]
    return ("-- ROLLBACK SO LAPORAN SAJA: hapus tiga tabel laporan (riwayat laporan HILANG: ekspor dulu: pg_dump -t opname_laporan -t opname_laporan_revisi -t opname_laporan_items) dan tiga belas fungsi.\n"
            "-- Tidak ada data stok/jurnal/HPP yang diubah migrasi ini. Perintah opname yang sudah berstatus Selesai karena laporan tetap Selesai (hitungannya tetap terkunci) setelah rollback.\n"
            "-- Jalankan dalam SATU transaksi (begin; ...; commit;).\n"
            "set local lock_timeout = '10s';\n"
            "drop table if exists public.opname_laporan_items;\n"
            "drop table if exists public.opname_laporan_revisi;\n"
            "drop table if exists public.opname_laporan;\n"
            + "".join("drop function if exists %s;\n" % f for f in fn + trg)
            + "do $rb$ begin\n"
            " if to_regclass('public.opname_laporan') is not null or to_regclass('public.opname_laporan_revisi') is not null or to_regclass('public.opname_laporan_items') is not null\n"
            "  or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like '%opname_laporan%')) then\n"
            "  raise exception 'LAPORAN_SO_ROLLBACK: pemulihan tidak lengkap';\n"
            " end if;\n"
            "end $rb$;\n")


SMOKE_AFTER_ROLLBACK = r"""
begin;
insert into auth.users(id,raw_user_meta_data) values('a6100000-0000-4000-8000-000000000001','{"full_name":"RB owner"}');
update profiles set role='OWNER',is_active=true where id='a6100000-0000-4000-8000-000000000001';
insert into branches(id,code,name,type) values('a6200000-0000-4000-8000-000000000001','RBA','RB klinik','KLINIK');
insert into warehouses(id,branch_id,code,name,type) values('a6300000-0000-4000-8000-000000000001','a6200000-0000-4000-8000-000000000001','RBW','RB gudang','VET');
insert into coa_accounts(code,name,type,normal_balance,is_header,is_active) values('170001','Persediaan','ASET','D',false,true),('720010','Beban','BEBAN','D',false,true),('810004','Lain','PENDAPATAN','K',false,true) on conflict(code) do update set is_active=true,is_header=false;
update accounting_locks set closed_until=null;
insert into items(id,code,name,unit,item_type,buy_price,sell_price) values('a6400000-0000-4000-8000-000000000001','RB-1','Barang RB','PCS','Persediaan',0,1000),('a6400000-0000-4000-8000-000000000002','RB-2','Barang RB2','PCS','Persediaan',0,1000);
select public.stock_in_fifo('a6300000-0000-4000-8000-000000000001','a6400000-0000-4000-8000-000000000001',10,5000,'fixture','FX-RB',current_date-5,null),public.stock_in_fifo('a6300000-0000-4000-8000-000000000001','a6400000-0000-4000-8000-000000000002',10,5000,'fixture','FX-RB2',current_date-5,null);
update stock_moves set created_at=now()-interval '10 days' where source='fixture';
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) values('a6500000-0000-4000-8000-000000000001','OPO.RB','a6300000-0000-4000-8000-000000000001','x',now()-interval '2 days'),('a6500000-0000-4000-8000-000000000002','OPO.RB2','a6300000-0000-4000-8000-000000000001','x',now()-interval '2 days');
insert into opname_order_items(order_id,item_id) values('a6500000-0000-4000-8000-000000000002','a6400000-0000-4000-8000-000000000002');
insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) values('a6500000-0000-4000-8000-000000000002','a6400000-0000-4000-8000-000000000002',5,10);
select set_config('request.jwt.claim.sub','a6100000-0000-4000-8000-000000000001',true);select set_config('request.jwt.claims','{"role":"authenticated"}',true);
select (public.post_opname_atomic('a6500000-0000-4000-8000-000000000001',current_date,jsonb_build_object('a6400000-0000-4000-8000-000000000001',7))->>'no_hasil') x;
select case when (select qty from stock where item_id='a6400000-0000-4000-8000-000000000001')=7 and (select count(*) from journal_entries where source='opname')=1 and (select count(*) from stock_moves where source='opname')=1 then 'GLOBAL_POSTED' end;
do $$begin begin perform public.post_opname_atomic('a6500000-0000-4000-8000-000000000002',current_date,jsonb_build_object('a6400000-0000-4000-8000-000000000002',5));exception when others then if sqlerrm like 'OPNAME_PARTIAL_LAPORAN%' then raise notice 'PARTIAL_REFUSED'; else raise notice 'OTHER: %',sqlerrm; end if;end;end$$;
select 'TABLE_GONE' where to_regclass('public.opname_laporan') is null;
rollback;
"""


def run_baseline(db, a):
    fresh(db)
    clone(db, 'red')
    rc, out, err = raw(db, (TESTS / SUITE).read_text(), 'red')
    passes = [l for l in err.splitlines() if 'BP_PASS ' in l]; fails = [re.sub(r'^.*BP_FAIL ', '', l) for l in err.splitlines() if 'BP_FAIL ' in l]
    check('RED: suite fails at the baseline chain (main + PR #660 + tambal, no candidate): %d failed assertions, %d regression assertions pass on the old chain too' % (len(fails), len(passes)), rc != 0 and len(fails) >= 100, (rc, len(fails)))
    key = ['L0 tiga tabel', 'L1 ', 'L4 ', 'L5 ', 'L6 ', 'L9 ']
    check('RED: the core report/edit/cancel/number/role assertions fail on the old chain', all(any(f.startswith(k) for f in fails) for k in key), [k for k in key if not any(f.startswith(k) for f in fails)])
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
select set_config('request.jwt.claim.sub','a6100000-0000-4000-8000-0000000000a1',true);select set_config('request.jwt.claims','{"role":"authenticated"}',true);
do $$declare m text;begin begin perform public.post_opname_atomic('a6500000-0000-4000-8000-0000000000a1',current_date,'{}'::jsonb);exception when others then m:=sqlerrm;end;
 raise notice 'DEFECT post_msg=%',left(coalesce(m,'(none)'),40);end$$;
select 'DEFECT order_status='||(select status::text from opname_orders where id='a6500000-0000-4000-8000-0000000000a1')||' report_table='||coalesce(to_regclass('public.opname_laporan')::text,'none')||' stock='||(select qty from stock where item_id='a6400000-0000-4000-8000-0000000000a1');
rollback;
"""
    rc, out, err = raw(db, probe, 'red')
    lines = [l for l in (out + '\n' + err).splitlines() if 'DEFECT' in l]
    check('RED defect shown on the old chain: a counted partial SO (stock 10, counted 7) can only stay Terbuka: posting is refused by the fence, there is no report table, no way to record the variance report',
          rc == 0 and any('post_msg=OPNAME_PARTIAL_LAPORAN' in l for l in lines) and any('order_status=Terbuka report_table=none stock=10' in l for l in lines), lines or err[-400:])


# ------------------------------------------------------------------ differential (posting identical) + twins
_run_diff_base = run_diff


def run_diff2(db, a):
    _run_diff_base(db, a)
    # the 'new' clone from run_diff already holds the candidate; reference = global posting of the chain without it
    rnd = random.Random(20261204)
    cases = [gen_case_a(s, rnd) for s in range(1, 161)] + [gen_case_b(s, rnd) for s in range(1001, 1081)]
    rc, out, err = raw(db, case_sql(cases, False, 'none'), 'old')
    runs_g = parse(out)
    check('TWIN reference: %d global postings on the chain without the candidate executed' % len(cases), rc == 0 and len(runs_g) == len(cases), (rc, len(runs_g), err[-200:]))
    run_twins(db, runs_g)


# ------------------------------------------------------------------ concurrency
LAP_CONC = r"""
begin;
insert into opname_orders(id,no_opname,warehouse_id,penanggung_jawab,created_at) select ('cc500000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,'OPO.CC.'||i,'cc300000-0000-4000-8000-000000000001','x',now()-interval '2 days' from generate_series(11,30) i;
insert into opname_order_items(order_id,item_id) select ('cc500000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,('cc400000-0000-4000-8000-0000000000'||lpad((((i-1)%12)+1)::text,2,'0'))::uuid from generate_series(11,30) i;
insert into opname_counts(order_id,item_id,qty_fisik,qty_sistem) select ('cc500000-0000-4000-8000-0000000000'||lpad(i::text,2,'0'))::uuid,('cc400000-0000-4000-8000-0000000000'||lpad((((i-1)%12)+1)::text,2,'0'))::uuid,8,10 from generate_series(11,30) i;
grant select,insert,update,delete on public.opname_counts,public.opname_order_items,public.opname_orders to authenticated;
commit;
"""


def conc_checks(db, dn):
    out = []
    add = lambda label, ok, det=None: out.append((label, bool(ok), det))
    rc, o, e = raw(db, LAP_CONC, dn); assert rc == 0, e
    sv = lambda i: f"select public.simpan_opname_laporan('{od_(i)}',current_date,'{{}}'::jsonb);"
    lid = lambda i: q1(db, dn, f"select id from opname_laporan where order_id='{od_(i)}'")
    # C1: six clients save six different partial opnames at the same instant: six distinct, consecutive numbers (no duplicates, no gaps, no OPR number used)
    nopr0 = q1(db, dn, "select public.opname_posting_number('OPR',(now() at time zone 'Asia/Jakarta')::date)")
    ss = [Sess(db, dn, CL + f"/* conc-sv{i} */ " + sv(i)) for i in range(11, 17)]
    rs = [s.done() for s in ss]
    nums = sorted(q1(db, dn, "select string_agg(no_bukti,',' order by no_bukti) from opname_laporan").split(','))
    add('CONC 1 six clients save six different partial opnames at once: all succeed, six distinct consecutive numbers LSP.00001..00006, no gap, OPR number not advanced',
        all(r[0] == 0 for r in rs) and nums == ['LSP.%05d' % n for n in range(1, 7)] and q1(db, dn, "select public.opname_posting_number('OPR',(now() at time zone 'Asia/Jakarta')::date)") == nopr0, ([r[2][-100:] for r in rs if r[0]], nums))
    # C2: the same opname saved twice at once: one report, one number; second call returns the existing report (already_saved)
    a2 = Sess(db, dn, CL + "/* conc-same1 */ " + sv(17)); b2 = Sess(db, dn, CL + "/* conc-same2 */ " + sv(17))
    ra, rb = a2.done(), b2.done()
    add('CONC 2 the same opname saved by two clients at once: exactly one report and one number (LSP.00007); the other call gets the same report back (already_saved)',
        ra[0] == 0 and rb[0] == 0 and q1(db, dn, f"select count(*) from opname_laporan where order_id='{od_(17)}'") == '1' and q1(db, dn, "select count(*) from opname_laporan") == '7'
        and (('"already_saved": true' in ra[1]) != ('"already_saved": true' in rb[1])), (ra[2][-100:], rb[2][-100:], ra[1][-120:], rb[1][-120:]))
    # C3: two owner edits of the same report at once: serialised, revisions 2 and 3, no gap, no lost update
    L = lid(11)
    ed = lambda v, why: f"select public.ubah_opname_laporan('{L}','{{\"{it_(11)}\":{v}}}'::jsonb,'{why}');"
    a3 = Sess(db, dn, CL + "/* conc-ed1 */ " + ed(3, 'edit satu')); b3 = Sess(db, dn, CL + "/* conc-ed2 */ " + ed(4, 'edit dua'))
    ra, rb = a3.done(), b3.done()
    add('CONC 3 two owner edits of the same report at once: both succeed in turn, revisions exactly 1,2,3 (no gap, no duplicate), header says revision 3',
        ra[0] == 0 and rb[0] == 0 and q1(db, dn, f"select string_agg(revisi::text,',' order by revisi) from opname_laporan_revisi where laporan_id='{L}'") == '1,2,3' and q1(db, dn, f"select revisi_terakhir from opname_laporan where id='{L}'") == '3', (ra[2][-100:], rb[2][-100:]))
    # C4: saving a report while another session holds the stock row of the same item (a sale in progress): the report does NOT wait
    sale = Sess(db, dn, f"begin; select public.stock_out_fifo('{W}','{it_(6)}'::uuid,1,'sale','CONC-SALE-18',current_date); /* conc-sale */ select pg_sleep(3.5); commit;")
    ok1 = sleeping(db, dn, 'conc-sale')
    t0 = time.time(); b4 = Sess(db, dn, CL + "/* conc-sv18 */ " + sv(18)); rb = b4.done(); dt = time.time() - t0
    ra = sale.done()
    add('CONC 4 a sale holds the stock row of an item while its opname is saved as a report: the report does not wait for the sale (%.1fs) and does not take any stock lock; the sale commits normally' % dt,
        ok1 and rb[0] == 0 and dt < 3.0 and ra[0] == 0 and q1(db, dn, f"select count(*) from opname_laporan where order_id='{od_(18)}'") == '1', (ok1, rb[2][-100:], dt, ra[2][-100:]))
    # C5: cancel and edit at once: serialised; the edit that comes second is refused (cancelled) or the cancel comes second (both fine); final state consistent
    L2 = lid(12)
    c5a = Sess(db, dn, CL + f"begin; select public.batalkan_opname_laporan('{L2}','salah hitung'); /* conc-cancel */ select pg_sleep(2.5); commit;")
    ok1 = sleeping(db, dn, 'conc-cancel')
    c5b = Sess(db, dn, CL + "/* conc-edit-after */ " + f"select public.ubah_opname_laporan('{L2}','{{\"{it_(12)}\":5}}'::jsonb,'edit sesudah batal');")
    ok2 = waiting(db, dn, 'conc-edit-after')
    ra, rb = c5a.done(), c5b.done()
    add('CONC 5 an owner edit arrives while another owner cancels the same report (uncommitted): the edit waits, then is refused (OPNAME_LAPORAN_BATAL); report ends cancelled with one revision',
        ok1 and ok2 and ra[0] == 0 and rb[0] != 0 and 'OPNAME_LAPORAN_BATAL' in rb[2] and q1(db, dn, f"select status||'/'||revisi_terakhir from opname_laporan where id='{L2}'") == 'batal/1', (ok1, ok2, ra[2][-100:], rb[2][-160:]))
    # C6: the same report cancelled twice at once: one cancellation (idempotent)
    L3 = lid(13)
    a6 = Sess(db, dn, CL + f"/* conc-c1 */ select public.batalkan_opname_laporan('{L3}','dobel batal 1');"); b6 = Sess(db, dn, CL + f"/* conc-c2 */ select public.batalkan_opname_laporan('{L3}','dobel batal 2');")
    ra, rb = a6.done(), b6.done()
    add('CONC 6 the same report cancelled by two sessions at once: both calls succeed, only the first reason is kept, no second cancellation',
        ra[0] == 0 and rb[0] == 0 and q1(db, dn, f"select status from opname_laporan where id='{L3}'") == 'batal' and q1(db, dn, f"select batal_alasan like 'dobel batal %' from opname_laporan where id='{L3}'") == 't', (ra[2][-100:], rb[2][-100:]))
    add('CONC after all races: no stock/journal/result/receipt written by reports (journal opname 0, results 0, moves source opname 0), trial balance zero, every stock row equals its layers',
        q1(db, dn, "select count(*) from journal_entries where source='opname'") == '0' and q1(db, dn, "select count(*) from opname_results") == '0' and q1(db, dn, "select count(*) from stock_moves where source='opname'") == '0'
        and q1(db, dn, "select coalesce(sum(debit-credit),0)=0 from journal_lines") == 't' and q1(db, dn, "select count(*) from stock s where greatest(s.qty,0)<>(select coalesce(sum(l.qty_left),0) from stock_layers l where l.warehouse_id=s.warehouse_id and l.item_id=s.item_id)") == '0', None)
    return out


def run_conc(db, a):
    fresh(db)
    clone(db, 'conc'); apply_cand(db, 'conc')
    rc, o, e = raw(db, CONC_FIX, 'conc'); assert rc == 0, e
    for label, ok, det in conc_checks(db, 'conc'): check(label, ok, det)


# ------------------------------------------------------------------ mutants
def mutants():
    """(name, [(old, new), ...], conc_needed) - each old must occur exactly once in the migration text.
    Not listed because they are EQUIVALENT mutants (a second layer gives the same outcome): removing is_active from the profile lookups (user_can_access_branch also requires an active profile)
    and an extra opname_posting_number call in the save RPC (that function only computes max+1, it stores nothing)."""
    SP = "set search_path='' as $$"
    return [
        ('M01 items table: RLS not enabled (install check relaxed too)', [("alter table public.opname_laporan_items enable row level security;\n", ""), ("and c.relrowsecurity)<>3 then", "and c.relrowsecurity)<>2 then")], False),
        ('M02 header table readable by clients (grant select; install check off)', [("revoke all on table public.opname_laporan from public,anon,authenticated,service_role;", "grant select on table public.opname_laporan to authenticated;"), ("and (a.grantee=0 or a.grantee in(select oid from pg_roles where rolname in('anon','authenticated','service_role')))) then", "and false) then")], False),
        ('M03 permissive RLS policy + select grant on the header (install checks off)', [("do $check$\nbegin\n", "grant select on public.opname_laporan to authenticated;\ncreate policy x_all on public.opname_laporan for select to authenticated using (true);\ndo $check$\nbegin\n"), ("and p.polpermissive) then", "and false) then"), ("and (a.grantee=0 or a.grantee in(select oid from pg_roles where rolname in('anon','authenticated','service_role')))) then", "and false) then")], False),
        ('M04 header INSERT without RPC permit', [("is distinct from new.id::text then", "is distinct from new.id::text and false then")], False),
        ('M05 header UPDATE without RPC permit', [("if current_setting('kamo.opname_laporan_write',true) is distinct from old.id::text then", "if false then")], False),
        ('M06 header identity freeze removed (number/date/creator/order can be changed)', [("if row(new.id,new.order_id,new.warehouse_id,new.no_bukti,new.tanggal,new.dibuat_oleh,new.dibuat_oleh_nama,new.dibuat_at)\n    is distinct from row(old.id,old.order_id,old.warehouse_id,old.no_bukti,old.tanggal,old.dibuat_oleh,old.dibuat_oleh_nama,old.dibuat_at) then", "if false then")], False),
        ('M07 header identity freeze forgets the evidence number', [("new.warehouse_id,new.no_bukti,new.tanggal", "new.warehouse_id,new.tanggal"), ("old.warehouse_id,old.no_bukti,old.tanggal", "old.warehouse_id,old.tanggal")], False),
        ('M08 header identity freeze forgets the date', [("new.no_bukti,new.tanggal,new.dibuat_oleh", "new.no_bukti,new.dibuat_oleh"), ("old.no_bukti,old.tanggal,old.dibuat_oleh", "old.no_bukti,old.dibuat_oleh")], False),
        ('M09 header identity freeze forgets the order link', [("row(new.id,new.order_id,new.warehouse_id", "row(new.id,new.warehouse_id"), ("row(old.id,old.order_id,old.warehouse_id", "row(old.id,old.warehouse_id")], False),
        ('M10 a cancelled report can be reopened', [("if old.status='batal' then raise exception 'Laporan SO yang sudah dibatalkan tidak boleh diubah lagi.' using errcode='42501'; end if;\n", "")], False),
        ('M11 revisi_terakhir not tied to the stored revisions', [("if new.revisi_terakhir is distinct from old.revisi_terakhir\n  and new.revisi_terakhir is distinct from (select max(r.revisi) from public.opname_laporan_revisi r where r.laporan_id=old.id) then", "if false then")], False),
        ('M12 header DELETE allowed for a direct statement', [("if pg_trigger_depth()<=1 then raise exception 'Laporan SO tidak boleh dihapus;", "if false then raise exception 'Laporan SO tidak boleh dihapus;")], False),
        ('M13 revision UPDATE allowed (history editable)', [("if tg_op='UPDATE' then raise exception 'Revisi laporan SO tidak boleh diubah (riwayat kekal).' using errcode='42501'; end if;\n", "")], False),
        ('M14 revision DELETE allowed for a direct statement', [("if pg_trigger_depth()<=1 then raise exception 'Revisi laporan SO tidak boleh dihapus", "if false then raise exception 'Revisi laporan SO tidak boleh dihapus")], False),
        ('M15 revision INSERT without RPC permit', [("is distinct from new.laporan_id::text then", "is distinct from new.laporan_id::text and false then")], False),
        ('M16 revision numbering not sequential (gap/duplicate allowed)', [("if new.revisi is distinct from expected then", "if false then")], False),
        ('M17 revision may be added to a CANCELLED report', [("if lap.status<>'aktif' then raise exception 'Laporan SO sudah dibatalkan; revisi baru ditolak.' using errcode='42501'; end if;\n", "")], False),
        ('M18 item rows UPDATE allowed (frozen copy editable)', [("if tg_op='UPDATE' then raise exception 'Baris barang laporan SO tidak boleh diubah (riwayat kekal).' using errcode='42501'; end if;\n", "")], False),
        ('M19 item rows DELETE allowed for a direct statement', [("if pg_trigger_depth()<=1 then raise exception 'Baris barang laporan SO tidak boleh dihapus", "if false then raise exception 'Baris barang laporan SO tidak boleh dihapus")], False),
        ('M20 item INSERT permit not tied to the report (any permit works)', [("if not found or current_setting('kamo.opname_laporan_write',true) is distinct from rev.laporan_id::text then", "if not found then")], False),
        ('M21 item rows may be added to an OLD revision', [("if rev.revisi is distinct from (select max(r.revisi) from public.opname_laporan_revisi r where r.laporan_id=rev.laporan_id) then", "if false then")], False),
        ('M22 TRUNCATE trigger missing on the item table', [("create trigger opname_laporan_items_no_truncate before truncate on public.opname_laporan_items for each statement execute function public.opname_laporan_no_truncate();\n", "")], False),
        ('M23 TRUNCATE guard function does not raise', [("raise exception 'Tabel laporan SO tidak boleh dikosongkan (TRUNCATE ditolak; riwayat kekal).' using errcode='42501';", "null;")], False),
        ('M24 number series: no advisory lock (racing saves share a number)', [("perform pg_advisory_xact_lock(hashtext('vetos:opname-laporan-number')::bigint);\n", "")], True),
        ('M25 number format: 4 digits instead of 5', [("lpad(n::text,5,'0')", "lpad(n::text,4,'0')")], False),
        ('M26 number prefix OPR instead of LSP (series mixed)', [("return 'LSP.'||lpad", "return 'OPR.'||lpad")], False),
        ('M27 number taken from the OPR series (consumes OPR numbers)', [("no:=public.opname_laporan_nomor();", "no:=public.opname_posting_number('OPR',p_tanggal);")], False),
        ('M28 read gate: STAF level gets the value columns', [("perform public.stock_document_access(v_branch,'pos');\n  return 'STAF';", "perform public.stock_document_access(v_branch,'pos');\n  return 'FINANCE_NILAI';")], False),
        ('M29 read gate: branch scope not checked', [("if v_role is null or v_branch is null or not public.user_can_access_branch(v_branch) then", "if v_role is null or v_branch is null then")], False),
        ('M31 edit open to ADMIN (not only Owner)', [("or actor.role::text<>'OWNER' then\n  raise exception 'OPNAME_LAPORAN_HANYA_OWNER: Hanya Owner yang boleh mengubah", "or actor.role::text not in('OWNER','ADMIN') then\n  raise exception 'OPNAME_LAPORAN_HANYA_OWNER: Hanya Owner yang boleh mengubah")], False),
        ('M32 cancel open to ADMIN (not only Owner)', [("or actor.role::text<>'OWNER' then\n  raise exception 'OPNAME_LAPORAN_HANYA_OWNER: Hanya Owner yang boleh membatalkan", "or actor.role::text not in('OWNER','ADMIN') then\n  raise exception 'OPNAME_LAPORAN_HANYA_OWNER: Hanya Owner yang boleh membatalkan")], False),
        ('M34 edit: reason not required', [("if length(alasan) not between 3 and 500 then raise exception 'OPNAME_LAPORAN_ALASAN: Isi alasan perubahan", "if false then raise exception 'OPNAME_LAPORAN_ALASAN: Isi alasan perubahan")], False),
        ('M35 cancel: reason not required', [("if length(alasan) not between 3 and 500 then raise exception 'OPNAME_LAPORAN_ALASAN: Isi alasan pembatalan", "if false then raise exception 'OPNAME_LAPORAN_ALASAN: Isi alasan pembatalan")], False),
        ('M36 edit: cancelled report not refused by the function (trigger message only)', [("if lap.status<>'aktif' then raise exception 'OPNAME_LAPORAN_BATAL:", "if false then raise exception 'OPNAME_LAPORAN_BATAL:")], False),
        ('M37 edit: unchanged counts still make a revision', [("if not changed then", "if false then")], False),
        ('M38 edit: an item that was never counted can be set', [("where (q->>'item_id')=e.key and (q->>'qty_fisik') is not null)) then", "where (q->>'item_id')=e.key)) then")], False),
        ('M39 edit: sold-since-lock clock lost (first_lock null on recompute)', [("'first_lock',q->>'first_lock') order by", "'first_lock',null) order by")], False),
        ('M40 edit: system quantity re-read from live stock instead of the frozen first-lock photo', [("'qty_sistem',(q->>'qty_sistem')::numeric,\n   'qty_fisik',coalesce(", "'qty_sistem',(select coalesce(s.qty,0) from public.stock s where s.warehouse_id=lap.warehouse_id and s.item_id=(q->>'item_id')::uuid),\n   'qty_fisik',coalesce(")], False),
        ('M41 save: the order is not completed (stays Terbuka)', [("update public.opname_orders set status='Selesai' where id=doc.id;\n", "")], False),
        ('M42 save: a GLOBAL order (no item list) is accepted', [("if not exists(select 1 from public.opname_order_items where order_id=doc.id) then\n  raise exception 'OPNAME_LAPORAN_BUKAN_SEBAGIAN", "if false then\n  raise exception 'OPNAME_LAPORAN_BUKAN_SEBAGIAN")], False),
        ('M43 save: posting access check removed', [("perform public.opname_posting_access(doc.warehouse_id);\n payload:=", "payload:=")], False),
        ('M44 save: a different payload for a saved order is silently accepted', [("if rev1.payload is distinct from payload then", "if false then")], False),
        ('M45 save: the unlocked-and-moved check removed', [("if pending is not null then raise exception 'Barang berikut belum dikunci", "if false then raise exception 'Barang berikut belum dikunci")], False),
        ('M46 save: out-of-scope count accepted', [("then raise exception 'Hitungan di luar lingkup", "and false then raise exception 'Hitungan di luar lingkup")], False),
        ('M47 save: a non-Terbuka order accepted', [("if doc.status::text<>'Terbuka' then raise exception 'Opname tidak terbuka.", "if false then raise exception 'Opname tidak terbuka.")], False),
        ('M48 save: typed counts are not stored as locked counts', [("where not exists(select 1 from public.opname_counts c where c.order_id=doc.id and c.item_id=e.key::uuid) on conflict(order_id,item_id) do nothing;", "where false on conflict(order_id,item_id) do nothing;")], False),
        ('M49 summary: minus quantity sign flipped', [("'qty_minus',coalesce(-sum(selisih) filter (where selisih<0),0)", "'qty_minus',coalesce(sum(selisih) filter (where selisih<0),0)")], False),
        ('M50 valuation: FIFO layer order reversed (newest first)', [("order by sl.exp_date nulls last,sl.tanggal,sl.created_at,sl.id loop", "order by sl.exp_date nulls last,sl.tanggal desc,sl.created_at,sl.id loop")], False),
        ('M51 valuation: shortage / Rp0 layer fallback cost dropped', [("cost:=cost+(short+unpriced)*coalesce(fallback,0);", "cost:=cost;")], False),
        ('M52 valuation: surplus priced at master buy price only', [("select * into sur from public.opname_surplus_cost(p_wh,x.item_id,coalesce(it.buy_price,0)) c;", "select coalesce(it.buy_price,0) as unit_cost,'x' as source into sur;")], False),
        ('M53 valuation: sales sources never recognised (sold-since-lock always 0)', [("v_sales text:='^(sale|sales-|wholesale|retur-jual|retur-klinik|klinik|pesanan-selesai)';", "v_sales text:='^(zzz)';")], False),
        ('M54 valuation: moving average ignored', [("if v_avg then", "if false then")], False),
        ('M55 sell value: branch price ignored', [("select coalesce((select bp.sell_price from public.item_branch_prices bp where bp.item_id=it.id and bp.branch_id=v_wh.branch_id and bp.unit=it.unit),it.sell_price) into hj;", "select it.sell_price into hj;")], False),
        ('M56 sell value: sign lost (absolute)', [("round(sel*hj,2)", "round(abs(sel)*hj,2)")], False),
        ('M57 read: value columns shown to every role', [("nilai:=akses in('OWNER','FINANCE_NILAI');", "nilai:=true;")], False),
        ('M58 read: value columns shown to Owner only (Finance blind)', [("nilai:=akses in('OWNER','FINANCE_NILAI');", "nilai:=akses in('OWNER');")], False),
        ('M59 list: value summary shown to every role', [("case when allowed->>(l.warehouse_id::text) in('OWNER','FINANCE_NILAI') then", "case when true then")], False),
        ('M60 list: warehouses the caller may not read are listed', [("where allowed ? l.warehouse_id::text and (p_warehouse is null or l.warehouse_id=p_warehouse)\n  order by l.dibuat_at", "where (p_warehouse is null or l.warehouse_id=p_warehouse)\n  order by l.dibuat_at")], False),
        ('M61 read: default revision is the first, not the latest', [("want:=coalesce(p_revisi,lap.revisi_terakhir);", "want:=coalesce(p_revisi,1);")], False),
        ('M62 read: revision list leaks value summaries to every role', [("||case when nilai then jsonb_build_object('ringkasan_nilai',r.ringkasan_nilai) else '{}'::jsonb end order by r.revisi)", "||jsonb_build_object('ringkasan_nilai',r.ringkasan_nilai) order by r.revisi)")], False),
        ('M63 read: line values (HPP/sell) leak to every role', [("case when nilai then jsonb_build_object('hpp_satuan'", "case when true then jsonb_build_object('hpp_satuan'")], False),
        ('M64 ACL: save callable by anon (install check bypassed by apply order)', [("grant execute on function public.simpan_opname_laporan(uuid,date,jsonb) to authenticated;", "grant execute on function public.simpan_opname_laporan(uuid,date,jsonb) to authenticated,anon;")], False),
        ('M65 ACL: valuation function callable by clients', [("revoke all on function public.opname_laporan_hitung(uuid,jsonb) from public,anon,authenticated,service_role;", "grant execute on function public.opname_laporan_hitung(uuid,jsonb) to authenticated;")], False),
        ('M66 ACL: edit callable by anon', [("grant execute on function public.ubah_opname_laporan(uuid,jsonb,text) to authenticated;", "grant execute on function public.ubah_opname_laporan(uuid,jsonb,text) to authenticated,anon;")], False),
        ('M67 save RPC loses the empty search_path', [("create function public.simpan_opname_laporan(p_order_id uuid,p_tanggal date,p_counts jsonb) returns jsonb\nlanguage plpgsql security definer set search_path='' set lock_timeout", "create function public.simpan_opname_laporan(uuid,date,jsonb) returns jsonb\nlanguage plpgsql security definer set lock_timeout")], False),
        ('M68 save RPC touches the stock path (stock_out_fifo call added; install check off)', [("calc:=public.opname_laporan_hitung(doc.warehouse_id,lines);\n ring:=public.opname_laporan_ringkasan(calc,null);", "calc:=public.opname_laporan_hitung(doc.warehouse_id,lines);\n perform public.stock_out_fifo(doc.warehouse_id,(lines->0->>'item_id')::uuid,0.5,'opname',doc.no_opname,p_tanggal);\n ring:=public.opname_laporan_ringkasan(calc,null);"), ("if position('stock_in_fifo' in pg_get_functiondef('public.simpan_opname_laporan(uuid,date,jsonb)'::regprocedure))<>0 or position('stock_out_fifo' in", "if position('stock_in_fifo' in pg_get_functiondef('public.simpan_opname_laporan(uuid,date,jsonb)'::regprocedure))<>0 or position('stock_out_fifo_x' in")], False),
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
    check('MUTANTS killed %d / %d (>= 40 required)' % (killed, total), killed == total and (total >= 40 or only is not None))
    (EVID / 'mutants-detail-laporan.json').write_text(json.dumps(detail, indent=1, ensure_ascii=False))


# ------------------------------------------------------------------ neighbours
NEIGH = ['test-opname-posting-postgres.py', 'test-opname-posting-native-postgres.py', 'test-opname-cancel-postgres.py', 'test-f1-opname-akun-selisih-postgres.py',
         'test-so-surplus-hpp-postgres.py', 'test-so-kasbon-neto-postgres.py', 'test-cegah-selisih-so-postgres.py', 'test-koreksi-so-per-baris-postgres.py', 'test-so-partial-pagar-postgres.py', 'test-so-pagar-tambal-postgres.py']


def run_neighbours(db, a):
    base_tree = os.environ.get('SP_BASE_TREE')
    check('NEIGHBOUR prerequisite: pristine worktree at the Part 1 head given (SP_BASE_TREE)', bool(base_tree) and Path(base_tree).is_dir(), base_tree)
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
    fn = run_baseline if a.baseline else run_diff2 if a.diff else run_mutations if a.mutations else run_conc if a.conc else run_neighbours if a.neighbours else run_green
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
