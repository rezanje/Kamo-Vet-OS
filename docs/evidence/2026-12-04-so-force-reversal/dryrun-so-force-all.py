#!/usr/bin/env python3 -I
"""DRY-RUN ONLY, policy P_ALL (Andri 4 Des 2026: 'semua SO di-cancel, mau ada penjualan atau tidak').
Read-only: every hosted statement is a SELECT inside 'begin transaction read only'. NOTHING is written to hosted. Never prints a secret.

Rebuilds the list of held SO lines (effective selisih <> 0 after earlier corrections), simulates -- document by document, NEWEST -> OLDEST, line by line, with the SAME
layer/stock arithmetic as public.reverse_opname_line_force -- what the function would do, and produces:
  * per line: class a/b/c/d, selisih, stock_after, value (the exact ACC list entry), neg_qty (units that become negative stock), residual value;
  * per document: the ACC list + doc_sha (sha256, identical to public.opname_force_doc_sha, see sofsha.py) and the PLAN SHA over all documents;
  * per-class numbers, journal/P&L effect (SCV/SCR netting as the function does), shelf consequences (items that become unsellable), blocked lines (evidence missing / newer SO pending).
Output files (in --out): so-force-plan-<ts>.json, plan-sha-force.json, SUMMARY.md.   --mode hosted (default) | --mode psql --socket DIR --db NAME (native cross-check).
The sha is only valid for minutes: the shop sells ~480 stock movements/hour; execution re-checks class/stock/value per line and SKIPS lines that changed."""
import sys, json, collections, hashlib, datetime, time, subprocess, os, argparse
from decimal import Decimal, getcontext, ROUND_HALF_UP
sys.dont_write_bytecode = True
getcontext().prec = 60
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sofsha
D = Decimal
ZERO = D(0)
SRC_SOS = ('opname', 'stock-correction', 'penyesuaian')


def dd(x):
    return D(x) if x not in (None, '') else None


def r2(x):
    return x.quantize(D('0.01'), rounding=ROUND_HALF_UP)


def r9(x):
    return x.quantize(D('0.000000001'), rounding=ROUND_HALF_UP)


def trim(x):
    return sofsha.num(x)


# ---------------------------------------------------------------- queries (same schema on hosted and native)
DOCS_CTE = """
with docs as (
 select r.id rid,r.no_hasil,r.tanggal rtgl,r.created_at rcreated,r.invoice_id,o.id oid,o.status::text ostatus,o.warehouse_id wid,w.code wcode,b.code bcode,
  (select max(c.revision) from stock_document_corrections c where c.kind='opname' and c.document_id=r.id) rev,
  (select c.id from stock_document_corrections c where c.kind='opname' and c.document_id=r.id order by c.revision desc limit 1) cid
 from opname_results r join opname_orders o on o.id=r.order_id join warehouses w on w.id=o.warehouse_id join branches b on b.id=w.branch_id
 where o.status::text='Selesai' and b.code not in ('CMS','SRKN')),
eff as (
 select d.*, x.item_id, x.qty_sistem, x.qty, x.selisih, x.val, x.src, x.src_ref
 from docs d
 cross join lateral (
   select i.item_id,i.qty_sistem,i.qty_fisik qty,i.selisih,null::numeric val,'opname'::text src,d.no_hasil src_ref
     from opname_result_items i where d.rev is null and i.result_id=d.rid
   union all
   select (e->>'item_id')::uuid,(e->>'qty_sistem')::numeric,(e->>'qty')::numeric,(e->>'selisih')::numeric,(e->>'value')::numeric,coalesce(e->>'src','opname'),coalesce(e->>'src_ref',d.no_hasil)
     from stock_document_corrections c, jsonb_array_elements(c.after_state->'rows') e
     where d.rev is not null and c.kind='opname' and c.document_id=d.rid and c.revision=d.rev
 ) x
 where x.selisih<>0)
"""
HELD_SQL = DOCS_CTE + """,
base as (
 select e.*, it.code icode, it.name iname, it.sell_price, it.is_active, it.item_type,
  sm.id mid, sm.created_at mcreated, sm.unit_cost mcost, sm.qty mqty, sm.fifo_shortfall,
  (select qty from stock s where s.warehouse_id=e.wid and s.item_id=e.item_id) stock_now,
  (select count(*) from stock_document_issue_proofs p where p.move_id=sm.id) has_proof
 from eff e join items it on it.id=e.item_id
 left join stock_moves sm on sm.warehouse_id=e.wid and sm.item_id=e.item_id and sm.source=e.src and sm.source_ref=e.src_ref)
select b.rid,b.no_hasil,b.bcode,b.wcode,b.rtgl::text rtgl,b.rcreated::text rcreated,b.rev,b.cid::text cid,b.invoice_id::text invoice_id,b.item_id::text item_id,b.icode,b.iname,
 b.qty_sistem::text qty_sistem,b.qty::text qty,b.selisih::text selisih,b.val::text val,b.src,b.src_ref,b.sell_price::text sell_price,b.is_active,b.item_type,
 b.mid::text mid,b.mcreated::text mcreated,b.mcost::text mcost,b.mqty::text mqty,b.fifo_shortfall::text fifo_shortfall,b.stock_now::text stock_now,b.has_proof,
 (select count(*) from stock_moves o where o.warehouse_id=b.wid and o.item_id=b.item_id and o.created_at>b.mcreated and o.source_ref is distinct from b.src_ref and o.fifo_shortfall>0) later_shortfall,
 (select count(distinct o.source_ref) from stock_moves o where o.warehouse_id=b.wid and o.item_id=b.item_id and o.source in ('opname','stock-correction','penyesuaian') and o.source_ref is distinct from b.src_ref) other_so_moves,
 (select count(distinct r2.no_hasil) from opname_result_items i2 join opname_results r2 on r2.id=i2.result_id join opname_orders o2 on o2.id=r2.order_id where o2.warehouse_id=b.wid and i2.item_id=b.item_id and i2.selisih<>0 and r2.id<>b.rid) other_so_docs,
 (select coalesce(jsonb_object_agg(g.cat,jsonb_build_object('n',g.n,'in',g.qin,'out',g.qout)),'{}'::jsonb) from (
   select o.source cat,count(*) n,coalesce(sum(o.qty) filter(where o.qty>0),0)::float qin,coalesce(sum(-o.qty) filter(where o.qty<0),0)::float qout
   from stock_moves o where o.warehouse_id=b.wid and o.item_id=b.item_id and o.created_at>b.mcreated and o.source_ref is distinct from b.src_ref group by o.source) g)::text later
from base b order by b.no_hasil,b.iname
"""
LAYERS_SQL = """select w.code wcode,l.item_id::text item_id,l.id::text lid,l.source,l.source_ref,l.tanggal::text tanggal,l.qty_in::text qty_in,l.qty_left::text qty_left,l.unit_cost::text unit_cost,l.exp_date::text exp_date,l.created_at::text created_at
 from stock_layers l join warehouses w on w.id=l.warehouse_id where (w.code,l.item_id) in (__PAIRS__)"""
TAKES_SQL = """select sm.id::text mid,(sm.fifo_takes is not null) has_fifo,coalesce(sm.fifo_takes,p.takes)::text takes,(p.move_id is not null) has_proof,sm.fifo_shortfall::text shortfall
 from stock_moves sm left join stock_document_issue_proofs p on p.move_id=sm.id where sm.id in (__MIDS__)"""
DOCS_SQL = DOCS_CTE + """
select d.rid::text rid,d.no_hasil,d.bcode,d.wcode,d.rtgl::text rtgl,d.rcreated::text rcreated,d.rev,d.cid::text cid,d.invoice_id::text invoice_id,
 (select count(*) from opname_variance_charges c where c.result_id=d.rid and c.cancelled_at is null) charges,
 (select count(*) from opname_orders oo where oo.id=d.oid and oo.status::text='Selesai') selesai,
 (select count(*) from journal_entries e where e.source=case when d.rev is null then 'opname' else 'stock-correction' end and e.source_ref=case when d.rev is null then d.no_hasil else d.cid::text end) njournals,
 (select count(*) from journal_entries e where e.source=case when d.rev is null then 'opname' else 'stock-correction' end and e.source_ref=case when d.rev is null then d.no_hasil else d.cid::text end and e.voided_at is not null) nvoided,
 (select coalesce(jsonb_object_agg(q.code,jsonb_build_object('dr',q.dr::text,'cr',q.cr::text)),'{}'::jsonb) from (
    select a.code,sum(l.debit) dr,sum(l.credit) cr from journal_lines l join journal_entries e on e.id=l.entry_id join coa_accounts a on a.id=l.account_id
    where e.source=case when d.rev is null then 'opname' else 'stock-correction' end and e.source_ref=case when d.rev is null then d.no_hasil else d.cid::text end group by a.code) q)::text acct,
 (select count(*) from eff e where e.rid=d.rid) held_lines
from docs d where d.rid in (select rid from eff) order by d.no_hasil"""
GATES_SQL = """select (select closed_until::text from accounting_locks limit 1) closed_until,(select closed_through::text from inventory_costing_settings where id) closed_through,
 (select method from inventory_costing_settings where id) method,
 (select count(*) from stock where qty<0) negative_balances_now"""


class Hosted:
    name = 'hosted (read-only SELECTs)'

    def __init__(self):
        sys.path.insert(0, '/opt/data/kamo-role-settings-evidence/hosted')
        import helpers as h
        self.h = h

    def q(self, sql):
        for i in range(4):
            try:
                return self.h.sb_read('begin transaction read only;\n' + sql)
            except Exception as e:
                if i == 3: raise
                time.sleep(4)


class Psql:
    name = 'native psql (cross-check)'

    def __init__(self, sock, db):
        self.sock, self.db = sock, db

    def q(self, sql):
        wrapped = "select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb)::text from (" + sql.strip().rstrip(';') + ") t"
        r = subprocess.run(['/opt/data/kamo-pg-harness/bin/psql', '-X', '-qAt', '-h', self.sock, '-U', 'postgres', '-d', self.db, '-v', 'ON_ERROR_STOP=1'], input='begin read only;\n' + wrapped + ';\n', text=True, capture_output=True, env={**os.environ, 'PSQLRC': '/dev/null'})
        if r.returncode: raise RuntimeError(r.stderr[-400:])
        lines = [l for l in r.stdout.splitlines() if l.startswith('[')]
        return json.loads(lines[-1]) if lines else []


# ---------------------------------------------------------------- simulation (mirrors opname_force_run)
def ts(x):
    return datetime.datetime.fromisoformat(x.replace('Z', '+00:00')) if x else None


def layer_key(l):
    return (l['exp_date'] is None, l['exp_date'] or '', l['tanggal'], l['created_at_ts'], l['id'])


CLS_RANK = {'a': 1, 'd': 2, 'b': 3, 'c': 4}


def simulate(rows, layers_by_pair, takes, docs_meta, gates, exclude_docs=()):
    """rows: held lines (all docs in scope, including excluded docs which only block). Returns (lines, blocked)."""
    # state per (wcode,item)
    st = {}
    for r in rows:
        k = (r['wcode'], r['item_id'])
        if k not in st:
            ls = [dict(id=l['lid'], qty_in=dd(l['qty_in']), qty_left=dd(l['qty_left']), unit_cost=dd(l['unit_cost']), exp_date=l['exp_date'], tanggal=l['tanggal'], created_at_ts=ts(l['created_at']), source=l['source'], source_ref=l['source_ref'])
                  for l in layers_by_pair.get(k, [])]
            st[k] = dict(S=dd(r['stock_now']) if r['stock_now'] is not None else ZERO, layers={l['id']: l for l in ls})
    pending = collections.defaultdict(list)   # (wcode,item) -> list of (order_key, doc)
    for r in rows:
        pending[(r['wcode'], r['item_id'])].append(((ts(r['rcreated']), r['rid']), r['no_hasil']))
    out, blocked = [], []
    for r in sorted(rows, key=lambda r: (ts(r['rcreated']), r['rid']), reverse=True):
        if r['no_hasil'] in exclude_docs:
            continue   # never reversed here; stays pending and blocks older lines of the same item
        k = (r['wcode'], r['item_id'])
        S = st[k]['S']; L = st[k]['layers']
        d = dd(r['selisih']); qs = dd(r['qty_sistem']); c = dd(r['mcost']) if r['mcost'] is not None else None
        rsrc, rref = r['src'], r['src_ref']
        line = dict(doc=r['no_hasil'], rid=r['rid'], cab=r['bcode'], wh=r['wcode'], rtgl=r['rtgl'], item_id=r['item_id'], item=r['iname'], selisih=d, sell_price=dd(r['sell_price']) or ZERO, stock_now=S)

        def block(code, why):
            line.update(code=code, why=why); blocked.append(line)
        if not r['is_active'] or (r['item_type'] or 'Persediaan') != 'Persediaan':
            block('ITEM', 'barang tidak aktif/bukan persediaan'); continue
        if r['mid'] is None or c is None or dd(r['mqty']) != d:
            block('EVIDENCE_MOVE', 'mutasi SO asal tidak lengkap'); continue
        lsum = sum((l['qty_left'] for l in L.values()), ZERO)
        if lsum != max(S, ZERO):
            block('STOCK_LAYERS', 'saldo != jumlah lapisan'); continue
        me = (ts(r['rcreated']), r['rid'])
        newer = [x for x in pending[k] if x[0] > me and x[1] != r['no_hasil']]
        if newer:
            block('NEWER_SO_PENDING', 'SO lebih baru belum dibalik (%s)' % sorted({x[1] for x in newer})[-1]); continue
        zero_layer = any(l['qty_left'] > 0 and l['unit_cost'] == 0 for l in L.values())
        later_short = int(r['later_shortfall'] or 0) > 0
        multi = int(r['other_so_docs'] or 0) > 0 or int(r['other_so_moves'] or 0) > 0
        zero_take = False
        takes_used = []
        neg = ZERO; V = ZERO; vneg = ZERO
        if d > 0:
            sol = [l for l in L.values() if l['source'] == rsrc and l['source_ref'] == rref]
            if len(sol) > 1:
                block('SURPLUS_LAYER', 'lapisan hasil SO ganda'); continue
            lay = sol[0] if sol else None
            if lay is not None and (lay['unit_cost'] != c or lay['qty_in'] > d):
                block('SURPLUS_LAYER', 'lapisan SO tidak cocok'); continue
            if lay is None and qs >= 0:
                block('SURPLUS_LAYER', 'lapisan SO tidak ditemukan'); continue
            x = ZERO if S < 0 else min(S, d)
            left = x; plan_t = []
            if lay is not None and lay['qty_left'] > 0 and left > 0:
                t = min(lay['qty_left'], left); plan_t.append((lay, t)); V += t * lay['unit_cost']; left -= t
            for l in sorted((l for l in L.values() if l['qty_left'] > 0 and (lay is None or l['id'] != lay['id'])), key=layer_key):
                if left <= 0: break
                t = min(l['qty_left'], left); plan_t.append((l, t)); V += t * l['unit_cost']; left -= t
            if left > 0:
                block('STOCK_LAYERS', 'lapisan tidak cukup'); continue
            neg = d - x; vneg = neg * c; T = V + vneg; after = S - d
            apply_ = lambda: ([l.__setitem__('qty_left', l['qty_left'] - t) for l, t in plan_t], st[k].__setitem__('S', S - d))
            takes_used = [dict(id=l['id'], qty=t, unit_cost=l['unit_cost']) for l, t in plan_t]
        else:
            a = -d
            tk = takes.get(r['mid'])
            if not tk or not tk['takes']:
                block('EVIDENCE_TAKES', 'bukti ambilan tidak ada'); continue
            tl = tk['takes']
            short = dd(tk['shortfall']) if tk['has_fifo'] else ZERO
            if short is None: short = ZERO
            if short != 0 or sum(dd(t['qty']) for t in tl) != a or any(dd(t['qty']) <= 0 or dd(t['unit_cost']) < 0 for t in tl) or len({t['id'] for t in tl}) != len(tl):
                block('EVIDENCE_TAKES', 'bukti ambilan tidak lengkap'); continue
            heal = min(max(-S, ZERO), a); left = heal; plan_r = []; ok = True
            for t in tl:
                ly = L.get(t['id'])
                tq, tc = dd(t['qty']), dd(t['unit_cost'])
                if ly is None or ly['unit_cost'] != tc:
                    block('TAKES_LAYER', 'lapisan ambilan hilang/biaya berubah'); ok = False; break
                h = min(left, tq); left -= h; rs = tq - h
                if ly['qty_left'] + rs > ly['qty_in']:
                    block('TAKES_LAYER', 'pengembalian melebihi qty masuk'); ok = False; break
                if tc == 0: zero_take = True
                plan_r.append((ly, rs)); V += tq * tc
            if not ok: continue
            T = V; after = S + a; neg = max(-after, ZERO)
            apply_ = lambda: ([l.__setitem__('qty_left', l['qty_left'] + t) for l, t in plan_r], st[k].__setitem__('S', S + a))
            takes_used = [dict(id=l['id'], qty=t, unit_cost=l['unit_cost']) for l, t in plan_r]
        cls = 'c' if (c == 0 or zero_layer or later_short or zero_take or qs < 0) else 'b' if after < 0 else 'd' if multi else 'a'
        T2 = r2(T)
        # old recorded value of the row (posting rule / last correction value)
        if r['rev'] is not None:
            old_value = dd(r['val'])
        elif d < 0:
            old_value = r9(d * c)
        else:
            old_value = r2(d * c)
        e = old_value - T2 if d > 0 else r9(old_value + T)
        if d < 0 and abs(e) < D('0.000001'): e = ZERO
        apply_()
        pending[k] = [x for x in pending[k] if x[1] != r['no_hasil']]
        line.update(cls=cls, stock_before=S, stock_after=after, value=T2, value_layers=V, value_negative=vneg, neg_qty=neg, value_old=old_value, residual=e, takes=takes_used, unit_cost_so=c,
                    flags=dict(zero_layer=zero_layer, later_short=later_short, multi=multi, zero_take=zero_take, qty_sistem_negative=qs < 0, so_cost_zero=c == 0))
        out.append(line)
    return out, blocked


def journal_effect(doc, lines):
    """Replacement journal exactly as the function computes it (netting rule of the original posting). Returns dict of net debit per account for SCV + SCR."""
    ac = json.loads(doc['acct']) if isinstance(doc['acct'], str) else doc['acct']
    src = {code: (dd(v['dr']) or ZERO, dd(v['cr']) or ZERO) for code, v in ac.items()}
    jr_in = src.get('170001', (ZERO, ZERO))[0]; jr_out = src.get('170001', (ZERO, ZERO))[1]
    co_in = sum((max(l['value_old'], ZERO) for l in lines), ZERO); co_out = sum((max(-l['value_old'], ZERO) for l in lines), ZERO)
    cn_in = sum((max(l['residual'], ZERO) for l in lines), ZERO); cn_out = sum((max(-l['residual'], ZERO) for l in lines), ZERO)
    new_in = max(jr_in - co_in + cn_in, ZERO); new_out = max(jr_out - co_out + cn_out, ZERO)
    if new_in < D('0.000001'): new_in = ZERO
    if new_out < D('0.000001'): new_out = ZERO
    scr = new_in != 0 or new_out != 0
    off = min(new_in, new_out)
    net = {c: -(v[0] - v[1]) for c, v in src.items()}   # SCV reverses every source journal
    if scr:
        net['170001'] = net.get('170001', ZERO) + new_in - new_out
        net['720010'] = net.get('720010', ZERO) + new_out - off
        net['810004'] = net.get('810004', ZERO) - (new_in - off)
    return dict(net=net, scv=int(doc['njournals']), scr=scr, new_in=new_in, new_out=new_out)


def build(io, only_docs=None):
    held = io.q(HELD_SQL)
    for r in held:
        r['later'] = json.loads(r['later']) if isinstance(r['later'], str) else r['later']
    docs = {d['no_hasil']: d for d in io.q(DOCS_SQL)}
    gates = io.q(GATES_SQL)[0]
    mids = [r['mid'] for r in held if dd(r['selisih']) < 0 and r['mid']]
    tk = {}
    if mids:
        for t in io.q(TAKES_SQL.replace('__MIDS__', ','.join("'%s'::uuid" % m for m in mids))):
            tk[t['mid']] = dict(has_fifo=t['has_fifo'], takes=json.loads(t['takes'], parse_float=D, parse_int=D) if t['takes'] else None, has_proof=t['has_proof'], shortfall=t['shortfall'])
    pairs = sorted({(r['wcode'], r['item_id']) for r in held})
    layers = collections.defaultdict(list)
    for i in range(0, len(pairs), 200):
        chunk = pairs[i:i + 200]
        for l in io.q(LAYERS_SQL.replace('__PAIRS__', ','.join("('%s','%s'::uuid)" % p for p in chunk))):
            layers[(l['wcode'], l['item_id'])].append(l)
    return held, docs, gates, tk, layers


def analyse(held, docs, gates, tk, layers, exclude_docs=()):
    rows = held
    lines, blocked = simulate(rows, layers, tk, docs, gates, exclude_docs)
    by_doc = collections.defaultdict(list)
    for l in lines: by_doc[l['doc']].append(l)
    doc_out = {}
    doc_gate = {}
    for no, dm in docs.items():
        reasons = []
        if dm['invoice_id']: reasons.append('faktur tagihan')
        if int(dm['charges']) > 0: reasons.append('beban karyawan aktif')
        if int(dm['nvoided']) > 0: reasons.append('jurnal sumber void')
        doc_gate[no] = reasons
    for no, ls in by_doc.items():
        if doc_gate.get(no):
            for l in ls:
                l['gate'] = doc_gate[no]
        ls.sort(key=lambda l: l['item_id'])
        acc = [dict(item_id=l['item_id'], cls=l['cls'], selisih=l['selisih'], stock_after=l['stock_after'], value=l['value']) for l in ls]
        sha = sofsha.doc_sha(docs[no]['rid'], acc)
        je = journal_effect(docs[no], ls)
        doc_out[no] = dict(rid=docs[no]['rid'], rcreated=docs[no]['rcreated'], rtgl=docs[no]['rtgl'], wh=docs[no]['wcode'], cab=docs[no]['bcode'], lines=ls, acc=acc, doc_sha=sha, journal=je, gate=doc_gate.get(no, []),
                           request_key='so-force-%s-%s' % (no, sha[:8]))
    plan_sha = sofsha.plan_sha({no: d['doc_sha'] for no, d in doc_out.items() if not d['gate']})
    return lines, blocked, doc_out, plan_sha, doc_gate


def dry_ts(x):
    return ts(x)


def money(x):
    return int(r2(x)) if x == x.to_integral_value() else float(r2(x))


def summarise(lines, blocked, doc_out, plan_sha, held, docs, gates):
    S = collections.OrderedDict()
    cls = collections.defaultdict(lambda: dict(lines=0, surplus=0, shortage=0, inv=ZERO, units_neg=ZERO, value_neg=ZERO, sell_neg=ZERO, resid=ZERO, hpp_over=ZERO, hpp_short=ZERO))
    for l in lines:
        c = cls[l['cls']]; c['lines'] += 1
        sign = -1 if l['selisih'] > 0 else 1
        c['inv'] += sign * l['value']
        if l['selisih'] > 0: c['surplus'] += 1; c['hpp_over'] += l['value']
        else: c['shortage'] += 1; c['hpp_short'] += l['value']
        c['units_neg'] += l['neg_qty']; c['value_neg'] += l['value_negative']; c['sell_neg'] += l['neg_qty'] * l['sell_price']; c['resid'] += l['residual']
    tot_net = collections.defaultdict(lambda: ZERO)
    scv = scr = 0
    for no, d in doc_out.items():
        if d['gate']: continue
        for k, v in d['journal']['net'].items(): tot_net[k] += v
        scv += d['journal']['scv']; scr += 1 if d['journal']['scr'] else 0
    inv_total = sum((c['inv'] for c in cls.values()), ZERO)
    shelf_new = [l for l in lines if l['stock_before'] > 0 and l['stock_after'] <= 0 and l['neg_qty'] > 0]
    to_zero = [l for l in lines if l['stock_before'] > 0 and l['stock_after'] == 0]
    neg_lines = [l for l in lines if l['neg_qty'] > 0]
    return dict(
        generated_at=datetime.datetime.now(datetime.timezone.utc).isoformat(), plan_sha=plan_sha, plan_sha16=plan_sha[:16],
        held_lines_total=len(held), lines_in_plan=len(lines), docs_in_plan=len(doc_out),
        blocked=[dict(doc=b['doc'], item=b['item'], item_id=b['item_id'], code=b['code'], why=b['why'], selisih=str(b['selisih'])) for b in blocked],
        blocked_by_code=dict(collections.Counter(b['code'] for b in blocked)),
        docs_excluded_by_gate={no: d['gate'] for no, d in doc_out.items() if d['gate']},
        by_class={k: dict(lines=v['lines'], surplus_lines=v['surplus'], shortage_lines=v['shortage'], persediaan_change=str(r2(v['inv'])), hpp_over=str(r2(v['hpp_over'])), hpp_short=str(r2(v['hpp_short'])),
                          negative_units=str(v['units_neg']), negative_value_hpp=str(r2(v['value_neg'])), negative_value_sell=str(r2(v['sell_neg'])), residual_after_netting=str(r2(v['resid']))) for k, v in sorted(cls.items())},
        persediaan_change_total=str(r2(inv_total)), profit_change_total=str(r2(inv_total)),
        accounts_net_debit_total={k: str(r2(v)) for k, v in sorted(tot_net.items())}, scv_count=scv, scr_count=scr,
        negative=dict(lines=len(neg_lines), units=str(sum((l['neg_qty'] for l in neg_lines), ZERO)), value_hpp=str(r2(sum((l['value_negative'] for l in neg_lines), ZERO))),
                      value_sell=str(r2(sum((l['neg_qty'] * l['sell_price'] for l in neg_lines), ZERO))), items=len({(l['wh'], l['item_id']) for l in neg_lines}),
                      shelf_items_becoming_unsellable_lines=len(shelf_new), shelf_units=str(sum((l['stock_before'] for l in shelf_new), ZERO)),
                      shelf_value_hpp=str(r2(sum((l['stock_before'] * l['unit_cost_so'] for l in shelf_new), ZERO))), already_zero_lines=len([l for l in neg_lines if l['stock_before'] <= 0])),
        becoming_zero_lines=len(to_zero),
        gates=gates)


def acc_sentence(sm, doc_out):
    c = sm['by_class']
    parts = ', '.join('kelas %s %s baris' % (k, v['lines']) for k, v in c.items())
    return ('ACC balik paksa SO tertahan kebijakan P_ALL: %d baris, %d dokumen (%s), persediaan berubah Rp%s (laba berubah Rp%s), stok minus %s unit pada %s baris (nilai HPP Rp%s; barang itu tidak bisa dijual sampai ada penerimaan), '
            'baris yang berubah kelas lebih berat/stok di bawah batas/nilai sejak dry-run dilewati, tidak ada baris di luar sidik, fungsi migrasi sha <8 hex> lulus uji native + review independen, sidik <16 hex> = %s. '
            'SEMUA SO BIAR STOK NYA KEMBALI KE SEBELUM DI HITUNG' % (sm['lines_in_plan'], sm['docs_in_plan'], parts, sm['persediaan_change_total'], sm['profit_change_total'], sm['negative']['units'], sm['negative']['lines'], sm['negative']['value_hpp'], sm['plan_sha16']))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--mode', default='hosted'); ap.add_argument('--socket'); ap.add_argument('--db'); ap.add_argument('--out', default=HERE)
    ap.add_argument('--exclude-docs', default=None, help='comma list of documents that are NOT SO differences (hosted default: OPR.00004 = unit correction of 31 units, value 0)')
    a = ap.parse_args()
    io = Hosted() if a.mode == 'hosted' else Psql(a.socket, a.db)
    for attempt in range(5):   # hosted reads are separate snapshots: retry until stock rows and layers agree for every pair (a sale between the reads would otherwise show as STOCK_LAYERS)
        held, docs, gates, tk, layers = build(io)
        sn = {(r['wcode'], r['item_id']): dd(r['stock_now']) or ZERO for r in held}
        bad = [k for k, ls in layers.items() if sum((dd(l['qty_left']) for l in ls), ZERO) != max(sn.get(k, ZERO), ZERO)]
        if not bad: break
        print('snapshot drift on %d item(s), re-reading (attempt %d)' % (len(bad), attempt + 1), file=sys.stderr); time.sleep(3)
    excl = tuple((a.exclude_docs if a.exclude_docs is not None else ('OPR.00004' if a.mode == 'hosted' else '')).split(',')) if (a.exclude_docs or a.mode == 'hosted') else ()
    lines, blocked, doc_out, plan_sha, doc_gate = analyse(held, docs, gates, tk, layers, excl)
    sm = summarise(lines, blocked, doc_out, plan_sha, held, docs, gates)
    sm['acc_sentence_template'] = acc_sentence(sm, doc_out)
    ts_ = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    plan = dict(summary=sm, docs={no: dict(rid=d['rid'], doc_sha=d['doc_sha'], request_key=d['request_key'], wh=d['wh'], cab=d['cab'], acc=[dict(item_id=x['item_id'], cls=x['cls'], selisih=trim(x['selisih']), stock_after=trim(x['stock_after']), value=trim(x['value'])) for x in d['acc']],
                                          journal=dict(scv=d['journal']['scv'], scr=d['journal']['scr'], net={k: str(r2(v)) for k, v in d['journal']['net'].items()}), gate=d['gate']) for no, d in sorted(doc_out.items())},
                lines=[{k: (str(v) if isinstance(v, Decimal) else v) for k, v in l.items() if k not in ('takes', 'flags')} | dict(flags=l['flags'], takes=[{kk: str(vv) for kk, vv in t.items()} for t in l['takes']]) for l in lines])
    os.makedirs(a.out, exist_ok=True)
    # apply-calls: the exact argument sets for public.reverse_opname_line_force, ordered NEWEST -> OLDEST document. NOT executed by this script. Run only after Andri's ACC with the plan sha16,
    # as the OWNER (the function checks auth.uid()), first with p_dry=true then false; stop at the first document whose dry-run lists skipped lines that are not in this plan.
    calls = []
    for no, d in sorted(doc_out.items(), key=lambda kv: (dry_ts(kv[1]['rcreated']), kv[1]['rid']), reverse=True):
        if d['gate']: continue
        calls.append(dict(doc=no, p_result_id=d['rid'], p_lines=[dict(item_id=x['item_id'], cls=x['cls'], selisih=trim(x['selisih']), stock_after=trim(x['stock_after']), value=trim(x['value'])) for x in d['acc']],
                          p_reason='ACC Andri 4 Des 2026: balik semua SO (P_ALL), sidik rencana %s' % plan_sha[:16], p_request_key=d['request_key'], p_acc_sha=d['doc_sha']))
    import re
    txt = json.dumps(dict(plan_sha=plan_sha, order='newest_to_oldest', note='p_lines numbers are exact JSON numbers (no float conversion); pass the file contents unchanged', calls=calls), ensure_ascii=False, indent=1)
    txt = re.sub(r'"(selisih|stock_after|value)": "(-?\d+(?:\.\d+)?)"', r'"\1": \2', txt)
    open('%s/apply-calls-%s.json' % (a.out, ts_), 'w').write(txt)
    json.dump(plan, open('%s/so-force-plan-%s.json' % (a.out, ts_), 'w'), ensure_ascii=False, indent=1)
    json.dump(dict(plan_sha=plan_sha, plan_sha16=plan_sha[:16], docs={no: d['doc_sha'] for no, d in sorted(doc_out.items())}, generated_at=sm['generated_at'], summary={k: sm[k] for k in ('lines_in_plan', 'docs_in_plan', 'by_class', 'persediaan_change_total', 'negative', 'blocked_by_code')}), open('%s/plan-sha-force.json' % a.out, 'w'), indent=1)
    md = ['# SO-FORCE P_ALL dry-run (%s, %s)' % (ts_, io.name), '', 'Sidik rencana: `%s` (16 hex: `%s`)' % (plan_sha, plan_sha[:16]), '',
          '- baris tertahan sekarang: %d; masuk rencana: %d baris di %d dokumen; tidak bisa dibalik (bukti/SO lebih baru): %d %s' % (sm['held_lines_total'], sm['lines_in_plan'], sm['docs_in_plan'], len(sm['blocked']), sm['blocked_by_code']),
          '- persediaan/laba berubah: Rp%s; akun (debit neto SCV+SCR): %s; SCV %d, SCR %d' % (sm['persediaan_change_total'], sm['accounts_net_debit_total'], sm['scv_count'], sm['scr_count']), '',
          '| kelas | baris | lebih/kurang | persediaan Rp | minus unit | minus Rp HPP | minus Rp jual |', '|---|---|---|---|---|---|---|']
    for k, v in sm['by_class'].items():
        md.append('| %s | %d | %d/%d | %s | %s | %s | %s |' % (k, v['lines'], v['surplus_lines'], v['shortage_lines'], v['persediaan_change'], v['negative_units'], v['negative_value_hpp'], v['negative_value_sell']))
    md += ['', 'Stok minus: %s' % json.dumps(sm['negative']), 'Barang yang jadi 0 (belum minus): %d baris' % sm['becoming_zero_lines'], '', 'Kalimat ACC (isi <8 hex> dengan sha berkas migrasi):', '', sm['acc_sentence_template']]
    open('%s/SUMMARY.md' % a.out, 'w').write('\n'.join(md) + '\n')
    print(json.dumps({k: sm[k] for k in ('plan_sha16', 'held_lines_total', 'lines_in_plan', 'docs_in_plan', 'blocked_by_code', 'persediaan_change_total', 'by_class', 'negative', 'becoming_zero_lines')}, indent=1))


if __name__ == '__main__':
    main()
