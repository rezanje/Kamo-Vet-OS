#!/usr/bin/env python3
"""Promo gratis (100%) pada paket klinik (migrasi 20261221000000_promo_paket_gratis.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-promo-paket-gratis-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations | --fuzz-n N]
  (default)   chain + candidate: SQL suite supabase/tests/promo_paket_gratis.sql; rule matrix unchanged (promo 0 = old rule); neighbouring suites
              (p03_price_floor, p03_price_floor_pesan, promo_floor_line); random differential against an exact copy of the OLD floor
              and an independent Python model of the new rule; native function text == hosted text (anchors prove against production).
  --baseline  chain WITHOUT the candidate: the suite must FAIL at the real Rabies case (RED).
  --mutations every mutant of the candidate in a cloned database must be killed by the suite or the random model comparison.
Heavy: wrap in `flock /opt/data/kamo-heavy-test.lock`.
"""
from fractions import Fraction
from pathlib import Path
import argparse, importlib.util, json, os, random, re, subprocess, sys, tempfile

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
spec = importlib.util.spec_from_file_location('fixture', ROOT / 'scripts/test-accurate-inventory-accounting-postgres.py')
fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
from native_postgres import NativePostgres  # noqa: E402

CAND = '20261221000000_promo_paket_gratis.sql'
MIGRATIONS = ROOT / 'supabase/migrations'
TESTS = ROOT / 'supabase/tests'
HOSTED = Path('/opt/data/kamo-cost-missing-evidence/ship-promo-paket-gratis/hosted')
RESULTS = []


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


# Hosted Supabase gives every new public function/table EXECUTE/ALL to anon, authenticated and service_role by default privileges; the bare native chain does not.
PRELUDE = ("alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;\n"
           "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;\n")
# 20261123084004 needs 18 expense accounts that exist only on hosted; the data-fix migrations fail closed on an empty database (same hook as the cegah-selisih-so runner).
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008','740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;\n")
DATA_FIX_KEYS = ('koreksi_saldo_awal_fb', 'ralat_saldo_awal', 'sambung_jurnal_pengeluaran', 'saldo_awal_kas_toko_ke_cabang')
DATA_FIX = [f.read_text() for f in MIGRATIONS.glob('*.sql') if any(k in f.name for k in DATA_FIX_KEYS)]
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


def build_chain(db, exclude):
    tmp = Path(tempfile.mkdtemp(prefix='pgchain.', dir='/opt/data'))
    try:
        (tmp / 'supabase/migrations').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
        (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
        for f in MIGRATIONS.glob('*.sql'):
            if f.name not in exclude and not (CAND in exclude and f.name >= CAND):
                (tmp / 'supabase/migrations' / f.name).symlink_to(f)
        old = fixture.ROOT
        fixture.ROOT = tmp
        try:
            fixture.DisposablePostgres.bootstrap(Hook(db))
        finally:
            fixture.ROOT = old
    finally:
        for f in (tmp / 'supabase/migrations').glob('*'):
            f.unlink()
        (tmp / 'supabase/migrations').rmdir()
        for f in (tmp / 'supabase/tests/fixtures').glob('*'): f.unlink()
        (tmp / 'supabase/tests/fixtures').rmdir(); (tmp / 'supabase/tests').rmdir(); (tmp / 'supabase').rmdir(); tmp.rmdir()


def raw(db, sql, dbname=None):
    env = {**os.environ, 'PSQLRC': '/dev/null'}
    if dbname: env['PGDATABASE'] = dbname
    r = subprocess.run(db.as_user + [db.psql, '-X', '-qAt', '-h', str(db.root), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
                       input=sql, text=True, capture_output=True, env=env)
    return r.returncode, r.stdout, r.stderr


def clone(db, name, template='tpl_base'):
    os.environ.pop('PGDATABASE', None)
    db.sql('drop database if exists %s' % name)
    db.sql('create database %s template %s' % (name, template))


def apply(db, dbname, text):
    rc, out, err = raw(db, 'begin;\n' + PRELUDE + text + '\ncommit;', dbname)
    if rc: raise RuntimeError(err + out)


def run_suite(db, dbname, name='promo_paket_gratis.sql', marker='PG_PASS'):
    rc, out, err = raw(db, (TESTS / name).read_text(), dbname)
    passes = [re.sub(r'^.*%s ' % marker, '', l) for l in err.splitlines() if marker + ' ' in l]
    why = ''
    if rc:
        errs = [l for l in err.splitlines() if l.startswith('ERROR')]
        why = (errs[0] if errs else err.strip().splitlines()[-1] if err.strip() else 'error')[:400]
    return rc == 0, passes, why


# --------------------------------------------------------------------------- random differential / model
FUZZ_SQL = r"""
create schema if not exists zz;
insert into branches(id,code,name,type) values ('fc010000-0000-4000-8000-000000000001','FZVET','fz','KLINIK') on conflict do nothing;
insert into customers(id,name,phone) values('fc050000-0000-4000-8000-000000000001','fz','080000000707') on conflict do nothing;
insert into pets(id,customer_id,name) values('fc060000-0000-4000-8000-000000000001','fc050000-0000-4000-8000-000000000001','fz') on conflict do nothing;
insert into visits(id,branch_id,customer_id,pet_id) values('fc070000-0000-4000-8000-000000000001','fc010000-0000-4000-8000-000000000001','fc050000-0000-4000-8000-000000000001','fc060000-0000-4000-8000-000000000001') on conflict do nothing;
insert into items(id,code,name,unit,item_type,buy_price) values
 ('fc040000-0000-4000-8000-000000000001','FZG','fz obat gratis','pcs','Persediaan',1000),
 ('fc040000-0000-4000-8000-000000000002','FZN','fz obat biasa','pcs','Persediaan',1000),
 ('fc040000-0000-4000-8000-000000000003','FZJ','fz jasa','jasa','Jasa',0),
 ('fc040000-0000-4000-8000-000000000005','FZPKG','fz paket','paket','Grup',0) on conflict do nothing;
insert into item_group_components(group_item_id,component_item_id,qty,unit,factor) values
 ('fc040000-0000-4000-8000-000000000005','fc040000-0000-4000-8000-000000000001',1,'pcs',1),
 ('fc040000-0000-4000-8000-000000000005','fc040000-0000-4000-8000-000000000002',1,'pcs',1),
 ('fc040000-0000-4000-8000-000000000005','fc040000-0000-4000-8000-000000000003',1,'jasa',1) on conflict do nothing;
set constraints all immediate;
alter table promos disable trigger user;
insert into promos(id,name,promo_type,rule,is_active,auto_apply,discount_type,discount_value,valid_from,valid_until,branch_ids) values
 ('fc0a0000-0000-4000-8000-000000000001','fz gratis','diskon_produk','{}',true,true,'percent',100,null,null,null),
 ('fc0a0000-0000-4000-8000-000000000002','fz parsial','diskon_produk','{}',true,true,'percent',50,null,null,null) on conflict do nothing;
alter table promos enable trigger user;
insert into promo_items(promo_id,item_id) values ('fc0a0000-0000-4000-8000-000000000001','fc040000-0000-4000-8000-000000000001'),('fc0a0000-0000-4000-8000-000000000002','fc040000-0000-4000-8000-000000000002') on conflict do nothing;
insert into invoices(id,visit_id) values('fc0b0000-0000-4000-8000-000000000001','fc070000-0000-4000-8000-000000000001') on conflict do nothing;

-- spec: {"rows":[{"d":"R01","k":"obat|jasa","q":1,"p":100,"pct":0,"h":null,"promo":null|n,"pkg":bool,"noitem":bool,"g":bool}],"sub":n,"disc":n,"fn":"new|old"}
create or replace function zz.call(spec jsonb) returns text language plpgsql as $$
declare r jsonb;
begin
 delete from invoice_items where invoice_id='fc0b0000-0000-4000-8000-000000000001';
 for r in select * from jsonb_array_elements(spec->'rows') loop
  insert into invoice_items(invoice_id,deskripsi,qty,harga,jenis,item_id,hpp,diskon_persen,satuan,package_item_id,package_qty,promo_discount)
  values('fc0b0000-0000-4000-8000-000000000001',r->>'d',(r->>'q')::int,(r->>'p')::numeric,r->>'k',
   case when (r->>'noitem')::boolean then null when r->>'k'='jasa' then 'fc040000-0000-4000-8000-000000000003'::uuid
        when (r->>'g')::boolean then 'fc040000-0000-4000-8000-000000000001'::uuid else 'fc040000-0000-4000-8000-000000000002'::uuid end,
   nullif(r->>'h','')::numeric,(r->>'pct')::numeric,'pcs',
   case when (r->>'pkg')::boolean then 'fc040000-0000-4000-8000-000000000005'::uuid end,case when (r->>'pkg')::boolean then 1 end,
   case when r->'promo' is null or r->'promo'='null'::jsonb then null else (r->>'promo')::numeric end);
 end loop;
 begin
  if coalesce(spec->>'fn','new')='old' then
   perform clinic_private.zz_old_floor('fc0b0000-0000-4000-8000-000000000001',(spec->>'sub')::numeric,(spec->>'disc')::numeric);
  else
   perform clinic_private.assert_invoice_price_floor('fc0b0000-0000-4000-8000-000000000001',(spec->>'sub')::numeric,(spec->>'disc')::numeric);
  end if;
  return 'ACCEPT';
 exception when others then return sqlerrm;
 end;
end$$;

-- cap differential helper: fn old|new on the same random lines
create or replace function zz.cap(lines jsonb, fn text) returns numeric language plpgsql as $$
begin
 if fn='old' then
  return clinic_private.zz_old_cap('fc010000-0000-4000-8000-000000000001'::uuid,null,null,null,100000,0,lines,'all');
 end if;
 return clinic_private.discount_explained_cap('fc010000-0000-4000-8000-000000000001'::uuid,null,null,null,100000,0,lines,'all');
end$$;
"""


def q2(x):
    """round half up to 2 decimals like numeric round(,2) on positives."""
    return Fraction(int((x * 100 + Fraction(1, 2)) // 1), 100)


def gen_spec(rnd):
    n = rnd.randint(1, 4)
    rows = []
    pk_on = rnd.random() < 0.6
    used = set()
    for i in range(n):
        k = 'jasa' if rnd.random() < 0.18 else 'obat'
        p = rnd.choice([695, 1000, 5000, 10000, 18000, 104305, 150.5])
        q = rnd.choice([1, 1, 2, 3])
        pct = rnd.choice([0, 0, 0, 10, 100]) if rnd.random() < 0.15 else 0
        h = None if rnd.random() < 0.1 else rnd.choice([0, 400, 2000, 5000, 11000, 80000])
        g = rnd.random() < 0.55
        pkg = pk_on and rnd.random() < 0.65
        kind = 'J' if k == 'jasa' else ('G' if g else 'N')
        # database guard guard_clinic_line_package: a package row is one master component, quantity 1 per package, each component once
        if pkg and kind in used: pkg = False
        if pkg: used.add(kind); q = 1
        noitem = rnd.random() < 0.05 and not pkg  # package rows must reference a master item (CARE_INVALID)
        rows.append(dict(d='R%02d' % (i + 1), k=k, q=q, p=p, pct=pct, h=h, promo=None, pkg=pkg, noitem=noitem, g=g))
    gross = {r['d']: q2(Fraction(r['q']) * Fraction(str(r['p'])) * (1 - Fraction(r['pct'], 100))) for r in rows}
    mode = rnd.random()
    for r in rows:
        x = rnd.random()
        if mode < 0.2: r['promo'] = None
        elif mode < 0.45: r['promo'] = float(gross[r['d']]) if x < 0.85 else max(0.0, float(gross[r['d']]) - 0.01)   # (almost) full everywhere
        else: r['promo'] = rnd.choice([None, 0, float(gross[r['d']]), float(gross[r['d']] / 2), max(0.0, float(gross[r['d']]) - 0.01)])
    sub = sum(gross.values(), Fraction(0))
    P = sum((Fraction(str(r['promo'])) for r in rows if r['promo'] is not None), Fraction(0))
    d = rnd.choice([P, P + rnd.choice([0, 1, 500]), Fraction(rnd.randint(0, int(sub))) if sub > 0 else Fraction(0), Fraction(0)])
    d = min(max(d, Fraction(0)), sub)
    return dict(rows=rows, sub=float(sub), disc=float(d), fn='new')


def model(spec):
    """Independent model of the new floor. Returns (outcome prefix or 'ACCEPT', ambiguous?)."""
    S = Fraction(str(spec['sub'])); D = Fraction(str(spec['disc']))
    rows = spec['rows']
    gross = {r['d']: q2(Fraction(r['q']) * Fraction(str(r['p'])) * (1 - Fraction(str(r['pct'])) / 100)) for r in rows}
    raw_p = {r['d']: (Fraction(str(r['promo'])) if r.get('promo') is not None else Fraction(0)) for r in rows}
    prom = {k: min(max(raw_p[k], 0), gross[k]) for k in gross}
    P = sum(prom.values(), Fraction(0))
    use = P > 0 and P <= D
    if not use:
        P = Fraction(0); prom = {k: Fraction(0) for k in prom}
    share = (S - D) / (S - P) if S - P > 0 else Fraction(0)
    ambiguous = False
    first = None

    def net_of(exact):
        nonlocal ambiguous
        frac = (exact * 100) % 1
        if abs(frac - Fraction(1, 2)) < Fraction(1, 10 ** 9): ambiguous = True
        return q2(exact)

    goods = sorted([r for r in rows if not r['pkg'] and r['k'] == 'obat' and not r['noitem']], key=lambda r: r['d'])
    for r in goods:
        h = None if r['h'] is None else Fraction(str(r['h']))
        net = net_of((gross[r['d']] - prom[r['d']]) * share)
        gratis = use and gross[r['d']] > 0 and raw_p[r['d']] >= gross[r['d']] and r['g']
        res = None
        if net <= 0 and not gratis: res = 'PRICE_ZERO'
        elif h is None: res = 'COST_MISSING'
        elif net < h and not gratis: res = 'PRICE_BELOW_HPP'
        if res and first is None: first = res
    pk = [r for r in rows if r['pkg']]
    if pk and any(r['k'] == 'obat' and not r['noitem'] for r in pk):
        amount = sum((gross[r['d']] - prom[r['d']] for r in pk), Fraction(0))
        hpp = sum((Fraction(str(r['h'])) if r['h'] is not None else Fraction(0) for r in pk), Fraction(0))
        net = net_of(amount * share)
        gratis = (use and all(r['k'] == 'obat' for r in pk) and sum((gross[r['d']] for r in pk), Fraction(0)) > 0
                  and all(raw_p[r['d']] >= gross[r['d']] for r in pk) and any(r['g'] and not r['noitem'] and r['k'] == 'obat' for r in pk))
        res = None
        if net <= 0 and not gratis: res = 'PRICE_ZERO'
        elif net < hpp and not gratis: res = 'PRICE_BELOW_HPP'
        if res and first is None: first = res
    return (first or 'ACCEPT'), ambiguous


def eligible_anywhere(spec):
    """True when some row/package meets the exemption predicate (then new may differ from old)."""
    rows = spec['rows']
    gross = {r['d']: q2(Fraction(r['q']) * Fraction(str(r['p'])) * (1 - Fraction(str(r['pct'])) / 100)) for r in rows}
    raw_p = {r['d']: (Fraction(str(r['promo'])) if r.get('promo') is not None else Fraction(0)) for r in rows}
    for r in rows:
        if not r['pkg'] and r['k'] == 'obat' and not r['noitem'] and gross[r['d']] > 0 and raw_p[r['d']] >= gross[r['d']] and r['g']: return True
    pk = [r for r in rows if r['pkg']]
    if pk and all(r['k'] == 'obat' for r in pk) and sum((gross[r['d']] for r in pk), Fraction(0)) > 0 and all(raw_p[r['d']] >= gross[r['d']] for r in pk) \
            and any(r['g'] and not r['noitem'] for r in pk): return True
    return False


def call_batch(db, dbname, specs):
    sql = '\n'.join("select 'FZ'||%d||E'\\t'||replace(zz.call(%s::jsonb),E'\\n','\\\\n');" % (i, "'" + json.dumps(s).replace("'", "''") + "'") for i, s in enumerate(specs))
    rc, out, err = raw(db, sql, dbname)
    assert rc == 0, err[:500]
    res = {}
    for l in out.splitlines():
        if l.startswith('FZ'):
            a, b = l.split('\t', 1); res[int(a[2:])] = b
    return [res[i] for i in range(len(specs))]


def prefix(msg):
    return 'ACCEPT' if msg == 'ACCEPT' else msg.split(':', 1)[0]


def prepare_fuzz_db(db, dbname, template='tpl_base', with_candidate=True):
    clone(db, dbname, template)
    d = db.sql("select pg_get_functiondef('clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)'::regprocedure)")
    os.environ['PGDATABASE'] = dbname
    try:
        db.sql(d.replace('assert_invoice_price_floor', 'zz_old_floor', 1))
        c = db.sql("select pg_get_functiondef('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure)")
        db.sql(c.replace('discount_explained_cap', 'zz_old_cap', 1))
        if with_candidate:
            apply(db, dbname, (MIGRATIONS / CAND).read_text())
        db.sql(FUZZ_SQL)
    finally:
        os.environ.pop('PGDATABASE', None)


def run_fuzz(db, dbname, n, label, seed=20261129):
    rnd = random.Random(seed)
    specs = [gen_spec(rnd) for _ in range(n)]
    new = call_batch(db, dbname, specs)
    old = call_batch(db, dbname, [dict(s, fn='old') for s in specs])
    mism = []; amb = 0; kinds = {}; elig = 0; accepted_new_refused_old = 0
    for i, (s, nm, om) in enumerate(zip(specs, new, old)):
        exp, ambiguous = model(s)
        if ambiguous: amb += 1; continue
        kinds[prefix(nm)] = kinds.get(prefix(nm), 0) + 1
        if prefix(nm) != exp: mism.append((i, exp, prefix(nm), json.dumps(s)[:300]))
        if eligible_anywhere(s):
            elig += 1
            if nm == 'ACCEPT' and om != 'ACCEPT': accepted_new_refused_old += 1
    check('%s: %d random carts: new floor == independent model (accept/refuse + prefix), %d tie-ambiguous skipped' % (label, n, amb), not mism, mism[:3])
    same = []; cnt = 0
    for i, (s, nm, om) in enumerate(zip(specs, new, old)):
        if not eligible_anywhere(s):
            cnt += 1
            if nm != om: same.append((i, nm[:200], om[:200]))
    check('%s: %d carts WITHOUT a promo-free line/package: message text identical to the OLD floor (rule unchanged for everything else)' % (label, cnt), cnt > 500 and not same, same[:2])
    check('%s: %d carts met the exemption predicate; %d of them were refused by the old floor and accepted by the new one; outcome kinds %s' % (label, elig, accepted_new_refused_old, kinds),
          elig > 100 and accepted_new_refused_old > 30 and all(k in kinds for k in ('ACCEPT', 'PRICE_BELOW_HPP', 'PRICE_ZERO', 'COST_MISSING')), kinds)
    return specs, new


CAP_ITEMS = {'G': 'fc040000-0000-4000-8000-000000000001', 'N': 'fc040000-0000-4000-8000-000000000002', 'J': 'fc040000-0000-4000-8000-000000000003'}
CAP_PKG = 'fc040000-0000-4000-8000-000000000005'


def gen_lines(rnd):
    lines = []
    for _ in range(rnd.randint(1, 5)):
        k = rnd.choice(['G', 'G', 'N', 'N', 'J', None])
        kind = ('jasa' if k == 'J' else 'obat') if rnd.random() < 0.9 else None
        lines.append(dict(item_id=CAP_ITEMS.get(k), qty=rnd.choice([1, 2, 3]), price=rnd.choice([695, 1000, 18000, 104305, 150.5]),
                          claim=rnd.choice([None, None, None, 500, 0]), package_item_id=CAP_PKG if rnd.random() < 0.45 else None, kind=kind, k=k))
    return lines


def cap_cases(rnd, n):
    out = []
    for _ in range(n):
        lines = gen_lines(rnd)
        pk = [l for l in lines if l['package_item_id']]
        eligible = bool(pk) and all((l['kind'] or 'obat') == 'obat' for l in pk) and any(l['k'] == 'G' for l in pk)
        rest = [l for l in lines if not (eligible and l['package_item_id'])]
        pkgsum = sum((Fraction(str(l['claim'])) if l['claim'] is not None else Fraction(str(l['qty'])) * Fraction(str(l['price']))) for l in lines if eligible and l['package_item_id'])
        out.append((lines, rest, eligible, pkgsum))
    return out


def run_cap_fuzz(db, dbname, n, seed=424242):
    rnd = random.Random(seed)
    cases = cap_cases(rnd, n)
    def clean(ls): return [{k: v for k, v in l.items() if k != 'k'} for l in ls]
    def batch(items):
        sql = '\n'.join("select 'CP'||%d||E'\\t'||zz.cap(%s::jsonb,%s)::text;" % (i, "'" + json.dumps(clean(ls)).replace("'", "''") + "'", "'" + fn + "'") for i, (ls, fn) in enumerate(items))
        rc, out, err = raw(db, sql, dbname); assert rc == 0, err[:500]
        res = {}
        for l in out.splitlines():
            if l.startswith('CP'):
                a, b = l.split('\t', 1); res[int(a[2:])] = Fraction(b)
        return [res[i] for i in range(len(items))]
    old = batch([(c[0], 'old') for c in cases]); new = batch([(c[0], 'new') for c in cases]); old_rest = batch([(c[1], 'old') for c in cases])
    bad_same = []; bad_elig = []; n_same = n_elig = 0
    for i, (c, o, nw, orr) in enumerate(zip(cases, old, new, old_rest)):
        lines, rest, eligible, pkgsum = c
        if not eligible:
            n_same += 1
            if nw != o: bad_same.append((i, str(o), str(nw)))
        else:
            n_elig += 1
            if nw != orr + pkgsum: bad_elig.append((i, str(nw), str(orr + pkgsum)))
    check('cap differential: %d random line sets WITHOUT an eligible free package: discount_explained_cap identical to the OLD function' % n_same, n_same > 400 and not bad_same, bad_same[:3])
    check('cap model: %d line sets WITH an eligible free package: new cap == old cap of the other lines + value of the whole package (claims win)' % n_elig, n_elig > 150 and not bad_elig, bad_elig[:3])


def fuzz_mismatch_on(db, dbname, n, seed=77):
    os.environ['PGDATABASE'] = dbname
    try:
        db.sql(FUZZ_SQL)
    finally:
        os.environ.pop('PGDATABASE', None)
    rnd = random.Random(seed)
    specs = [gen_spec(rnd) for _ in range(n)]
    new = call_batch(db, dbname, specs)
    bad = []
    for i, (s, nm) in enumerate(zip(specs, new)):
        exp, amb = model(s)
        if not amb and prefix(nm) != exp: bad.append(i)
    return ('%d/%d mismatches e.g. cart %s' % (len(bad), n, bad[:3])) if bad else ''


# --------------------------------------------------------------------------- mutants
def mutants():
    H = "clinic_private.promo_gratis_item(v_gbranch, ii.item_id, v_gdate)"
    return [
        ('M01 helper: percent threshold 100 -> 50', "coalesce(p.discount_value, 0) >= 100", "coalesce(p.discount_value, 0) >= 50"),
        ('M02 helper: branch scope ignored', "      and (p.branch_ids is null or cardinality(p.branch_ids) = 0 or p_branch = any (p.branch_ids))\n  );", "\n  );"),
        ('M03 helper: valid_until ignored', " and (p.valid_until is null or p.valid_until >= p_on)", ""),
        ('M04 helper: valid_from ignored', "(p.valid_from is null or p.valid_from <= p_on) and ", ""),
        ('M05 helper: is_active ignored', "where pi.item_id = p_item and p.is_active\n", "where pi.item_id = p_item\n"),
        ('M06 helper: syarat-hasil mode allowed', "      and coalesce(p.rule ->> 'discount_mode', 'per_unit') = 'per_unit'\n", ""),
        ('M07 helper: nominal promos count as free', "and p.discount_type = 'percent' and coalesce(p.discount_value, 0) >= 100", "and p.discount_type in ('percent','nominal') and coalesce(p.discount_value, 0) >= 100"),
        ('M08 floor goods: coverage not required (any promo)', "and coalesce(ii.promo_discount, 0) >= round(ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100), 2)\n        and clinic_private.promo_gratis_item(v_gbranch, ii.item_id, v_gdate)) as gratis",
         "and coalesce(ii.promo_discount, 0) > 0\n        and clinic_private.promo_gratis_item(v_gbranch, ii.item_id, v_gdate)) as gratis"),
        ('M09 floor goods: master promo not required', "and clinic_private.promo_gratis_item(v_gbranch, ii.item_id, v_gdate)) as gratis", "and true) as gratis"),
        ('M10 floor package: ALL items must have a free promo (bool_and)', "and bool_or(ii.item_id is not null and clinic_private.promo_gratis_item(v_gbranch, ii.item_id, v_gdate))) as gratis",
         "and bool_and(ii.item_id is not null and clinic_private.promo_gratis_item(v_gbranch, ii.item_id, v_gdate))) as gratis"),
        ('M11 floor package: services allowed in the free package', "(v_use_promo and bool_and(ii.jenis = 'obat')\n", "(v_use_promo\n"),
        ('M12 floor package: full coverage not required', "        and bool_and(coalesce(ii.promo_discount, 0) >= round(ii.qty * ii.harga * (1 - coalesce(ii.diskon_persen, 0) / 100), 2))\n", ""),
        ('M13 floor goods: ZERO not exempted', "v_kind := case when v_net <= 0 and not v_line.gratis then 'ZERO' when v_line.hpp is null", "v_kind := case when v_net <= 0 then 'ZERO' when v_line.hpp is null"),
        ('M14 floor goods: COST_MISSING exempted for free lines (loosened)', "when v_line.hpp is null then 'COST' when v_net < v_line.hpp and not v_line.gratis", "when v_line.hpp is null and not v_line.gratis then 'COST' when v_net < v_line.hpp and not v_line.gratis"),
        ('M15 floor package: ZERO not exempted', "v_kind := case when v_net <= 0 and not v_line.gratis then 'ZERO' when v_net < v_line.hpp and not v_line.gratis then 'BELOW' end; -- PROMO_PAKET_GRATIS",
         "v_kind := case when v_net <= 0 then 'ZERO' when v_net < v_line.hpp and not v_line.gratis then 'BELOW' end; -- PROMO_PAKET_GRATIS"),
        ('M16 floor: promo date taken from today, not the invoice date', "select (i.created_at at time zone 'Asia/Jakarta')::date, vs.branch_id into v_gdate, v_gbranch", "select (now() at time zone 'Asia/Jakarta')::date, vs.branch_id into v_gdate, v_gbranch"),
        ('M17 floor goods: promo-in-effect not required', "(v_use_promo and ii.item_id is not null and ii.compound_recipe_id is null", "(ii.item_id is not null and ii.compound_recipe_id is null"),
        ('M18 floor package: BELOW not exempted', "when v_net < v_line.hpp and not v_line.gratis then 'BELOW' end; -- PROMO_PAKET_GRATIS", "when v_net < v_line.hpp then 'BELOW' end; -- PROMO_PAKET_GRATIS"),
        ('M19 cap: free-package branch removed', "     when pk.gratis then x.qty*x.price\n", ""),
        ('M20 cap: services allowed in the free package', "(bool_and(coalesce(y.kind,'obat')='obat') and bool_or(", "(bool_or("),
        ('M21 cap: ALL items must have a free promo', "and bool_or(y.item_id is not null and clinic_private.promo_gratis_item(p_branch,y.item_id,d))) as gratis", "and bool_and(y.item_id is not null and clinic_private.promo_gratis_item(p_branch,y.item_id,d))) as gratis"),
        ('M22 cap: master promo not required', "and bool_or(y.item_id is not null and clinic_private.promo_gratis_item(p_branch,y.item_id,d))) as gratis", "and true) as gratis"),
        ('M23 cap: package value doubled', "when pk.gratis then x.qty*x.price", "when pk.gratis then x.qty*x.price*2"),
        ('M24 manual discount: package fields not forwarded', ",'package_item_id',nullif(x.value->>'package_item_id',''),'kind',x.value->>'kind') /* PROMO_PAKET_GRATIS */", ") /* PROMO_PAKET_GRATIS */"),
        ('M25 helper executable by clients (grant)', None, "\ngrant execute on function clinic_private.promo_gratis_item(uuid, uuid, date) to authenticated;\n"),
        ('M26 helper: search_path not pinned', "language sql stable security definer set search_path = '' as $$\n  -- PROMO_PAKET_GRATIS", "language sql stable security definer as $$\n  -- PROMO_PAKET_GRATIS"),
        ('M27 cap: services in package treated as goods when kind missing is wrong (kind default)', "coalesce(y.kind,'obat')='obat'", "true"),
        ('M28 floor goods: racikan allowed to be free', "(v_use_promo and ii.item_id is not null and ii.compound_recipe_id is null\n", "(v_use_promo and ii.item_id is not null\n"),
    ]


def fresh_base(db, a):
    """Chain WITHOUT the candidate as template tpl_base (skipped with --reuse ROOT: a dev cluster that already holds the same tpl_base)."""
    if a.reuse: return
    build_chain(db, {CAND})
    os.environ.pop('PGDATABASE', None)
    db.sql('create database tpl_base template postgres')


def run_mutations(db, a):
    fresh_base(db, a)
    cand = (MIGRATIONS / CAND).read_text()
    plan = [('M00 control (unmodified candidate)', cand, 'control')]
    for name, old, new in mutants():
        if old is None:
            plan.append((name, cand + new, 'mut')); continue
        n = cand.count(old)
        if n != 1:
            check(name + ' anchor occurs once', False, 'anchor count %d' % n); continue
        plan.append((name, cand.replace(old, new), 'mut'))
    only = set(a.only.split(',')) if a.only else None
    for i, (name, text, kind) in enumerate(plan):
        if only and name.split()[0] not in only: continue
        dbn = 'v%d' % i
        clone(db, dbn)
        crash = ''
        try:
            apply(db, dbn, text)
        except RuntimeError as e:
            crash = 'apply failed: ' + str(e).strip().splitlines()[0][:200]
        if crash:
            check(name + (' (control)' if kind == 'control' else ' KILLED-BY-CRASH'), kind != 'control', crash); continue
        ok, passes, why = run_suite(db, dbn)
        killed_by = []
        if not ok: killed_by.append('suite: ' + why)
        if ok or kind == 'control':
            try:
                r = fuzz_mismatch_on(db, dbn, a.mut_fuzz_n)
                if r: killed_by.append('model: %s' % r)
            except Exception as e:  # noqa
                killed_by.append('model-run-error: ' + str(e)[:150])
        if kind == 'control':
            check(name, ok and not killed_by, 'passes=%d %s' % (len(passes), killed_by))
        else:
            check(name + ' KILLED', bool(killed_by), killed_by[:1] or 'SURVIVED')


# --------------------------------------------------------------------------- modes
def run_baseline(db, a):
    fresh_base(db, a)
    clone(db, 'red')
    ok, passes, why = run_suite(db, 'red')
    check('RED: suite fails at the baseline on the real Rabies case (first assertion A1: paket tidak boleh gratis)', not ok and ('Paket yang berisi obat/barang tidak boleh gratis' in why or 'PRICE_ZERO' in why or 'does not exist' in why), why)
    check('RED: the baseline refused the real case with the production message (PRICE_ZERO paket)', 'PRICE_ZERO' in why and 'paket' in why, why)
    for name in ('p03_price_floor.sql', 'p03_price_floor_pesan.sql'):
        clone(db, 'nb'); rc, out, err = raw(db, (TESTS / name).read_text(), 'nb')
        check('baseline chain: neighbouring suite %s passes' % name, rc == 0, err.strip().splitlines()[-1] if rc else '')


def native_text(db, dbname, sig):
    os.environ['PGDATABASE'] = dbname
    try:
        return db.sql("select pg_get_functiondef('%s'::regprocedure)" % sig)
    finally:
        os.environ.pop('PGDATABASE', None)


def run_green(db, a):
    fresh_base(db, a)
    # 0. native chain functions == hosted text (anchors prove against production)
    hosted = {'assert_invoice_price_floor': 'clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)',
              'discount_explained_cap': 'clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)',
              'assert_manual_discount': 'clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)',
              'promo_line_cap': 'clinic_private.promo_line_cap(uuid,uuid,numeric,numeric,date)'}
    for name, sig in hosted.items():
        f = HOSTED / (name + '.sql')
        if not f.exists():
            check('native base function %s == hosted text' % name, False, 'hosted capture missing'); continue
        check('native base function %s == hosted text (production-identical anchors)' % name,
              native_text(db, 'tpl_base', sig).strip() == f.read_text().strip(), 'identical' )
    # 1. rule matrix before / after: no promo => old rule, nothing changes
    clone(db, 'mx')
    rc, before, err = raw(db, (TESTS / 'p03_price_floor_rule_matrix.sql').read_text(), 'mx')
    assert rc == 0, err
    before = sorted(l for l in before.splitlines() if l.startswith('MX|'))
    apply(db, 'mx', (MIGRATIONS / CAND).read_text())
    rc, after, err = raw(db, (TESTS / 'p03_price_floor_rule_matrix.sql').read_text(), 'mx')
    after = sorted(l for l in after.splitlines() if l.startswith('MX|'))
    check('RULE UNCHANGED without promo: %d matrix carts identical before and after the candidate' % len(before),
          len(before) > 600 and before == after, [(x, y) for x, y in zip(before, after) if x != y][:3])
    # 2. SQL suite
    clone(db, 'g')
    apply(db, 'g', (MIGRATIONS / CAND).read_text())
    ok, passes, why = run_suite(db, 'g')
    check('SQL suite promo_paket_gratis.sql GREEN: %d assertions passed' % len(passes), ok and len(passes) >= 35, why or 'passes=%d' % len(passes))
    # 2a. md5 of the patched/new functions in the native chain after the candidate (compared with hosted after apply by the hosted readback)
    sums = {}
    for name, sig in list(hosted.items())[:3] + [('promo_gratis_item', 'clinic_private.promo_gratis_item(uuid,uuid,date)')]:
        os.environ['PGDATABASE'] = 'g'
        try: sums[name] = db.sql("select md5(pg_get_functiondef('%s'::regprocedure))" % sig)
        finally: os.environ.pop('PGDATABASE', None)
    import hashlib
    if a.json: Path(a.json).with_name('native-after-md5.json').write_text(json.dumps(sums, indent=1))
    check('native function md5 after candidate recorded (3 patched + 1 new)', all(len(v) == 32 for v in sums.values()) and sums['assert_invoice_price_floor'] != 'bde83e0cae6e812e83f0e8c04338c220', sums)
    # 2b. migration is not re-appliable (marker)
    try:
        apply(db, 'g', (MIGRATIONS / CAND).read_text()); again = 'applied twice'
    except RuntimeError as e:
        again = 'refused'
    check('candidate refuses a second apply', again == 'refused', again)
    # 3. neighbouring rolled-back suites with the candidate
    for name, marker in (('p03_price_floor.sql', None), ('p03_price_floor_pesan.sql', None), ('promo_floor_line.sql', 'PF_PASS')):
        clone(db, 'nb'); apply(db, 'nb', (MIGRATIONS / CAND).read_text())
        if marker:
            ok, passes, why = run_suite(db, 'nb', name, marker)
            check('with candidate: neighbouring suite %s passes (%d assertions)' % (name, len(passes)), ok and len(passes) > 20, why)
        else:
            rc, out, err = raw(db, (TESTS / name).read_text(), 'nb')
            check('with candidate: neighbouring suite %s passes' % name, rc == 0, err.strip().splitlines()[-1] if rc else '')
    # 4. random differential + model
    prepare_fuzz_db(db, 'fz')
    run_fuzz(db, 'fz', a.fuzz_n, 'fuzz')
    run_cap_fuzz(db, 'fz', a.fuzz_n // 2)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json')
    ap.add_argument('--baseline', action='store_true'); ap.add_argument('--mutations', action='store_true')
    ap.add_argument('--fuzz-n', type=int, default=3000); ap.add_argument('--mut-fuzz-n', type=int, default=500); ap.add_argument('--only'); ap.add_argument('--reuse', help='ROOT of a running cluster that already has tpl_base (dev only)')
    a = ap.parse_args()
    fn = run_baseline if a.baseline else run_mutations if a.mutations else run_green
    if a.reuse:
        db = NativePostgres(a.pg_bin); db.root = Path(a.reuse); db.as_user = ['runuser', '-u', 'postgres', '--'] if os.geteuid() == 0 else []
        fn(db, a)
    else:
        with NativePostgres(a.pg_bin) as db:
            fn(db, a)
    if a.json:
        Path(a.json).write_text(json.dumps(dict(mode=fn.__name__, results=RESULTS), indent=1))
    fails = [r for r in RESULTS if r['status'] == 'FAIL']
    print('SUMMARY mode=%s pass=%d fail=%d' % (fn.__name__, len(RESULTS) - len(fails), len(fails)))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
