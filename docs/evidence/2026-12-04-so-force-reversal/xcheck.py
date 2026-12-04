#!/usr/bin/env python3 -I
"""Cross-check on the committed native fixture (xcheck-full.sql): python simulation (dryrun-so-force-all.py) vs the SQL function, executed document by document newest -> oldest."""
import sys, os, json, subprocess, glob
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import importlib.util
spec = importlib.util.spec_from_file_location('dry', HERE + '/dryrun-so-force-all.py'); dry = importlib.util.module_from_spec(spec); spec.loader.exec_module(dry)
sofsha = dry.sofsha; D = dry.D
sock, db = sys.argv[1], sys.argv[2]
OWNER = '5f100000-0000-4000-8000-000000000001'
PSQL = '/opt/data/kamo-pg-harness/bin/psql'
def run(sql):
    r = subprocess.run([PSQL, '-X', '-qAt', '-h', sock, '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True, env={**os.environ, 'PSQLRC': '/dev/null'})
    return r.returncode, r.stdout, r.stderr
io = dry.Psql(sock, db)
held, docs, gates, tk, layers = dry.build(io)
lines, blocked, doc_out, plan_sha, gate = dry.analyse(held, docs, gates, tk, layers, ())
ok = True; n_lines = 0
def acc_json(acc):
    return '[' + ','.join('{"item_id":"%s","cls":"%s","selisih":%s,"stock_after":%s,"value":%s}' % (x['item_id'], x['cls'], sofsha.num(x['selisih']), sofsha.num(x['stock_after']), sofsha.num(x['value'])) for x in acc) + ']'
HEAD = "set role authenticated; select set_config('request.jwt.claim.sub','%s',false); select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false);\n" % OWNER
order = sorted(doc_out.items(), key=lambda kv: (dry.ts(kv[1]['rcreated']), kv[1]['rid']), reverse=True)
def fx(v): return D(str(v))
for no, d in order:
    if d['gate']:
        rc, out, err = run(HEAD + "select public.reverse_opname_line_force('%s','%s'::jsonb,'xcheck','k','%s',true)::text;" % (d['rid'], acc_json(d['acc']), d['doc_sha']))
        good = rc != 0 and 'SO_FORCE_CHARGE' in err
        print('GATE %s: SQL refuses the whole document (%s) %s' % (no, d['gate'], 'OK' if good else 'MISMATCH ' + err[-200:])); ok &= good; continue
    sql = HEAD + "select public.reverse_opname_line_force('%s','%s'::jsonb,'xcheck','%s','%s',false)::text;" % (d['rid'], acc_json(d['acc']), d['request_key'], d['doc_sha'])
    rc, out, err = run(sql)
    if rc:
        print('DOC %s: SQL ERROR %s' % (no, err[-300:])); ok = False; continue
    res = json.loads([l for l in out.splitlines() if l.startswith('{')][-1])
    pl = {l['item_id']: l for l in d['lines']}
    sl = {x['item_id']: x for x in res['lines']}
    bad = []
    if res['applied'] != len(d['lines']) or res['skipped']: bad.append(('applied/skipped', res['applied'], len(d['lines']), res['skipped']))
    for iid, l in pl.items():
        s = sl.get(iid)
        if not s: bad.append(('missing', iid)); continue
        for k_py, k_sql in (('selisih', 'selisih'), ('stock_after', 'stock_after'), ('value', 'value'), ('neg_qty', 'neg_qty'), ('residual', 'value_residual'), ('stock_before', 'stock_before')):
            if abs(l[k_py] - fx(s[k_sql])) > D('0.000001'): bad.append((k_py, iid, str(l[k_py]), s[k_sql]))
        if l['cls'] != s['cls']: bad.append(('cls', iid, l['cls'], s['cls']))
        tp = sorted((t['id'], str(t['qty'])) for t in l['takes']); ts_ = sorted((t['id'], str(fx(t['qty']))) for t in s['takes'])
        if [(a, str(D(b))) for a, b in tp] != [(a, str(D(b))) for a, b in ts_]: bad.append(('takes', iid, tp, ts_))
    je = d['journal']
    rc2, out2, err2 = run("select coalesce(jsonb_object_agg(code,net),'{}')::text from (select a.code,sum(l.debit-l.credit) net from journal_lines l join coa_accounts a on a.id=l.account_id join journal_entries e on e.id=l.entry_id where e.source in('stock-correct-reverse','stock-correction') and e.source_ref='%s' group by a.code) x;" % res['correction_id'])
    net_sql = json.loads(out2.strip().splitlines()[-1])
    for code in set(net_sql) | set(je['net']):
        if abs(D(str(net_sql.get(code, 0))) - je['net'].get(code, D(0))) > D('0.0101'): bad.append(('journal', code, net_sql.get(code), str(je['net'].get(code))))
    # python predicted SCV/SCR counts
    if res['scv'] != je['scv'] or res['scr'] != je['scr']: bad.append(('scv/scr', res['scv'], je['scv'], res['scr'], je['scr']))
    n_lines += len(d['lines'])
    print('DOC %s: %d lines, SQL == python: %s' % (no, len(d['lines']), 'OK' if not bad else 'MISMATCH %s' % bad[:3])); ok &= not bad
# blocked lines: SQL dry-run reports the same code
for b in blocked:
    d = docs[b['doc']]
    rc, out, err = run(HEAD + "select public.reverse_opname_line_force('%s','[{\"item_id\":\"%s\"}]'::jsonb,null,null,null,true)::text;" % (d['rid'], b['item_id']))
    res = json.loads([l for l in out.splitlines() if l.startswith('{')][-1]) if rc == 0 else {}
    codes = [x['code'] for x in res.get('skipped', [])]
    good = codes == [b['code']]
    print('BLOCKED %s %s: python %s, SQL %s %s' % (b['doc'], b['item'][-8:], b['code'], codes, 'OK' if good else 'MISMATCH')); ok &= good
rc, out, err = run("select (select count(*) from stock s where coalesce((select sum(qty_left) from stock_layers l where l.item_id=s.item_id and l.warehouse_id=s.warehouse_id),0)<>greatest(s.qty,0)), (select coalesce(sum(debit-credit),0) from journal_lines)")
print('INVARIANTS (layer mismatches, journal imbalance):', out.strip()); ok &= (out.strip().split('|')[0] == '0' and D(out.strip().split('|')[1]) == 0)
print('XCHECK %s: %d lines compared' % ('PASS' if ok else 'FAIL', n_lines))
sys.exit(0 if ok else 1)
