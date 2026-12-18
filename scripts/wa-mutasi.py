#!/usr/bin/env python3
"""Mutasi untuk suite WA (PR-1/PR-2): klon tpl_base (dev_cluster.py), pasang migrasi yang DIUBAH, jalankan suite; mutan harus GAGAL.
  python3 -I scripts/wa-mutasi.py <cluster-socket-dir> <suite.sql> <passmarker> <mutations.json> <migrasi1> [migrasi2 ...]
mutations.json = [{"id":..,"file":<index migrasi yang diubah, 0-based>,"old":..,"new":..,"equiv":"alasan bila setara"}]; anchor harus muncul TEPAT sekali.
Kontrol (tanpa ubahan) harus lulus. Hasil JSON ke stdout. Bukan alat produksi: hanya klon sementara di cluster uji."""
import json, os, subprocess, sys
from pathlib import Path
sock, suite, marker, muts, *migs = sys.argv[1:]
BIN = '/opt/data/kamo-pg-harness/bin/psql'
env = {**os.environ, 'PSQLRC': '/dev/null'}
def psql(db, src=None, f=None):
    a = [BIN, '-X', '-qAt', '-h', sock, '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1']
    a += ['-f', f] if f else []
    r = subprocess.run(a, input=src, text=True, capture_output=True, env=env)
    return r.returncode, r.stdout + r.stderr
def variant(name, texts):
    psql('postgres', 'drop database if exists %s' % name); rc, out = psql('postgres', 'create database %s template tpl_base' % name)
    if rc: return 'CRASH', out[-300:]
    for t in texts:
        rc, out = psql(name, t)
        if rc: return 'APPLYFAIL', out[-400:]
    rc, out = psql(name, f=suite)
    psql('postgres', 'drop database if exists %s' % name)
    return ('PASS' if marker in out else 'FAIL'), out[-400:]
base = [Path(m).read_text() for m in migs]
res = []
st, d = variant('mu_ctl', base); res.append(dict(id='KONTROL', hasil=st, detail=d if st != 'PASS' else '')); print(res[-1]['id'], st, flush=True)
for mu in json.loads(Path(muts).read_text()):
    texts = list(base); bad = None
    for e in (mu.get('edits') or [mu]):
        t = texts[e.get('file', 0)]
        if t.count(e['old']) != 1: bad = 'count=%d' % t.count(e['old']); break
        texts[e.get('file', 0)] = t.replace(e['old'], e['new'])
    if bad: res.append(dict(id=mu['id'], hasil='ANCHOR', detail=bad)); print(res[-1], flush=True); continue
    st, d = variant('mu_x', texts)
    hasil = 'EQUIV' if mu.get('equiv') else ('KILLED' if st in ('FAIL',) else ('KILLED-APPLY' if st == 'APPLYFAIL' else 'SURVIVED'))
    res.append(dict(id=mu['id'], hasil=hasil, detail=(mu.get('equiv') or d[-200:]) if hasil != 'KILLED' else d[-160:].replace('\n', ' '))); print(mu['id'], hasil, flush=True)
print(json.dumps(res, ensure_ascii=False, indent=1))
bad = [r for r in res if r['hasil'] in ('SURVIVED', 'ANCHOR', 'CRASH') or (r['id'] == 'KONTROL' and r['hasil'] != 'PASS')]
sys.exit(1 if bad else 0)
