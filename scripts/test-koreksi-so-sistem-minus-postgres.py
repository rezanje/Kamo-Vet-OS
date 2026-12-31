#!/usr/bin/env python3
"""KOREKSI-SO-SISTEM-MINUS (migrasi *_koreksi_so_sistem_minus.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-koreksi-so-sistem-minus-postgres.py --pg-bin DIR [--json out.json] [--attach SOCKETDIR] [--baseline | --mutations [--only M01,M02] | --neighbours]
  (default)     rantai penuh + kandidat: suite 0 gagal; hanya stock_correction_plan yang berubah (ACL tetap); pemasangan kedua dan definisi yang bergeser ditolak;
                ROLLBACK mengembalikan definisi persis.
  --baseline    rantai TANPA kandidat: suite harus GAGAL pada koreksi dokumen berbaris minus (RED), prasyaratnya lulus.
  --mutations   tiap mutan harus dibunuh oleh asersi suite; kontrol tanpa mutasi harus hijau.
  --neighbours  suite SQL koreksi/opname/penyesuaian yang sudah ada: hasil TANPA dan DENGAN kandidat harus sama.
Kunci /opt/data/kamo-heavy-test.lock diambil skrip ini hanya selama membangun rantai.
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, os, re, sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('krbaris', ROOT / 'scripts/test-koreksi-so-per-baris-postgres.py')
kr = importlib.util.module_from_spec(spec); sys.modules['krbaris'] = kr; spec.loader.exec_module(kr)
CAND = '20261231950000_koreksi_so_sistem_minus.sql'
CANDFILE = kr.MIGRATIONS / CAND
ROLLBACK = ROOT / 'docs/rollback/2026-12-31-koreksi-so-sistem-minus-ROLLBACK.sql'
SUITE = kr.TESTS / 'koreksi_so_sistem_minus.sql'
FN = 'stock_correction_plan(text,uuid,jsonb)'
LOCK = '/opt/data/kamo-heavy-test.lock'
check, raw, clone = kr.check, kr.raw, kr.clone
kr.CAND = CAND   # build_chain memasang semua migrasi yang lebih lama dari kandidat ini


def suite_text(): return kr.suite_prefix() + SUITE.read_text()


def fresh(db, a):
    if a.attach: return
    with open(LOCK, 'w') as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)
        kr.build_chain(db); os.environ.pop('PGDATABASE', None)
        db.sql('create database tpl_base template postgres')


def apply(db, name, text=None):
    rc, out, err = raw(db, 'begin;\n' + kr.PRELUDE + (text if text is not None else CANDFILE.read_text()) + '\ncommit;', name)
    if rc: raise RuntimeError((err + out)[-900:])


def run_suite(db, name):
    rc, out, err = raw(db, suite_text(), name)
    lines = err.splitlines()
    errs = [l for l in lines if 'ERROR' in l]
    return rc, [re.sub(r'^.*BP_PASS ', '', l) for l in lines if 'BP_PASS ' in l], [re.sub(r'^.*BP_FAIL ', '', l) for l in lines if 'BP_FAIL ' in l], (errs[0] if errs else err[-300:] if rc else '')


def run_green(db, a):
    clone(db, 'sm_c'); before = {kr.norm(k): v for k, v in kr.fn_digests(db, 'sm_c').items()}
    apply(db, 'sm_c'); after = {kr.norm(k): v for k, v in kr.fn_digests(db, 'sm_c').items()}
    check('IDENTITAS hanya %s yang berubah; tidak ada fungsi baru/hilang' % FN, [k for k in sorted(set(before) | set(after)) if before.get(k) != after.get(k)] == [FN], [k for k in before if before[k] != after.get(k)])
    check('IDENTITAS ACL, SECURITY DEFINER, search_path, pemilik perencana tidak berubah', before[FN].split('|')[1:] == after[FN].split('|')[1:], (before[FN], after[FN]))
    print('MD5 sebelum %s sesudah %s' % (before[FN].split('|')[0], after[FN].split('|')[0]))
    rc, p, f, why = run_suite(db, 'sm_c')
    for l in f: print('   GAGAL', l)
    check('SUITE hijau: %d asersi, 0 gagal' % len(p), rc == 0 and not f and len(p) >= 44, (len(p), f[:3], why))
    try: apply(db, 'sm_c'); again = ''
    except RuntimeError as e: again = str(e)
    check('pemasangan kedua ditolak (KRM_SOURCE_CHANGED)', 'KRM_SOURCE_CHANGED' in again, again)
    clone(db, 'sm_d')
    rc, out, err = raw(db, "do $$declare d text:=pg_get_functiondef('public.%s'::regprocedure);begin execute replace(d,'-- Take the existing costing-mode','-- take the existing costing-mode');end$$" % FN, 'sm_d')
    try: apply(db, 'sm_d'); drift = ''
    except RuntimeError as e: drift = str(e)
    check('definisi yang bergeser ditolak (KRM_SOURCE_CHANGED) tanpa perubahan', rc == 0 and 'KRM_SOURCE_CHANGED' in drift, (err, drift))
    rc, out, err = raw(db, ROLLBACK.read_text(), 'sm_c')
    back = {kr.norm(k): v for k, v in kr.fn_digests(db, 'sm_c').items()}
    check('ROLLBACK mengembalikan semua fungsi persis seperti sebelum kandidat', rc == 0 and back == before, err[-300:])
    rc, out, err = raw(db, ROLLBACK.read_text(), 'sm_c')
    check('ROLLBACK kedua ditolak', rc != 0 and 'KRM_ROLLBACK_DRIFT' in err, err[-300:])


def run_baseline(db, a):
    clone(db, 'sm_r'); rc, p, f, why = run_suite(db, 'sm_r')
    for l in p: print('   LULUS', l)
    for l in f: print('   GAGAL', l)
    check('RED: tanpa kandidat suite gagal (%d gagal, %d lulus)' % (len(f), len(p)), rc != 0 and len(f) >= 15, why)
    check('RED: semua prasyarat fixture lulus (kegagalan bukan salah fixture)', not [l for l in f if 'prasyarat' in l] and len([l for l in p if 'prasyarat' in l]) >= 5, [l for l in f if 'prasyarat' in l])
    probe = suite_text(); probe = probe[:probe.index('create temp table n1a as')] + "select 'GALAT '||pg_temp.pve('n1','{\"chl\":1000}');rollback;"
    rc, out, err = raw(db, probe, 'sm_r'); line = [l for l in out.splitlines() if l.startswith('GALAT')]
    check('RED: pesan yang dilihat Owner = Angka sumber tidak konsisten', bool(line) and 'Angka sumber tidak konsisten. Rekonsiliasi diperlukan' in line[0], line or err[-300:])


GUARD = "if old_diff is distinct from r.selisih or old_diff::text in('NaN','Infinity','-Infinity') or r.qty<0 then raise"
HOLD = 'if r.qty_sistem<0 then raise exception using'
MUTANTS = [   # (nama, jangkar pada teks migrasi, pengganti) — jangkar = kemunculan TERAKHIR (teks baru), bukan teks lama di migrasi
    ('M01 pagar lama dipulihkan (minus menolak seluruh dokumen)', GUARD, GUARD.replace('r.qty<0 then', 'r.qty<0 or r.qty_sistem<0 then')),
    ('M02 baris minus yang diubah tidak ditahan', HOLD, HOLD.replace('r.qty_sistem<0', 'false')),
    ('M03 stok sistem 0 ikut ditahan', HOLD, HOLD.replace('<0', '<=0')),
    ('M04 hanya minus lebih dari 1 yang ditahan', HOLD, HOLD.replace('<0', '<-1')),
    ('M05 hanya dokumen opname yang ditahan', HOLD, HOLD.replace('r.qty_sistem<0', "r.qty_sistem<0 and p_kind='opname'")),
    ('M06 hanya baris tanpa lapisan yang ditahan', HOLD, HOLD.replace('r.qty_sistem<0', 'r.qty_sistem<0 and not exists(select 1 from public.stock_layers z where z.item_id=r.item_id and z.source=rsrc and z.source_ref=rref and z.qty_in=old_diff)')),
    ('M07 selisih tidak dicocokkan', GUARD, GUARD.replace('old_diff is distinct from r.selisih', 'false')),
    ('M08 selisih baris minus tidak dicocokkan', GUARD, GUARD.replace('old_diff is distinct from r.selisih', '(r.qty_sistem>=0 and old_diff is distinct from r.selisih)')),
    ('M09 NaN/tak hingga diterima', GUARD, GUARD.replace("old_diff::text in('NaN','Infinity','-Infinity')", 'false')),
    ('M10 fisik minus diterima', GUARD, GUARD.replace(' or r.qty<0', '')),
    ('M11 alasan tertahan tidak menyebut angka minus', "trim_scale(r.qty_sistem)::text", "''"),
    ('M12 seluruh dokumen ditolak saat baris minus diubah (bukan per baris)', "raise exception using errcode='KR001',message=format('Stok sistem", "raise exception using errcode='P0001',message=format('Stok sistem"),
    ('M13 fungsi dibuka untuk authenticated', '-- KRM-AKHIR', 'grant execute on function public.stock_correction_plan(text,uuid,jsonb) to authenticated;\n-- KRM-AKHIR'),
]


def run_mutations(db, a):
    base = CANDFILE.read_text(); clone(db, 'sm_ctl'); apply(db, 'sm_ctl')
    rc, p, f, why = run_suite(db, 'sm_ctl'); check('KONTROL tanpa mutasi: %d asersi hijau' % len(p), rc == 0 and not f, (f[:3], why))
    only = a.only.split(',') if a.only else None; killed = total = 0
    for name, old, new in MUTANTS:
        if only and name.split()[0] not in only: continue
        total += 1; i = base.rfind(old)
        if i < 0 or old == new: check('MUTAN %s: jangkar ada' % name, False); continue
        mutated = base[:i] + new + base[i + len(old):]
        mutated = re.sub(r"do \$check\$.*?end \$check\$;", '', mutated, flags=re.S)   # pemeriksaan pemasangan dilepas: suite sendiri yang harus membunuh
        clone(db, 'sm_m')
        try: apply(db, 'sm_m', mutated)
        except RuntimeError as e: check('MUTAN %s -> tidak terpasang (bukan bukti)' % name, False, str(e)[:300]); continue
        rc, p, f, why = run_suite(db, 'sm_m'); dead = bool(f); killed += dead
        check('MUTAN %s -> %s' % (name, 'DIBUNUH (%d): %s' % (len(f), f[0][:110]) if dead else 'SELAMAT'), dead, why)
    check('MUTAN dibunuh %d/%d' % (killed, total), killed == total)


def run_neighbours(db, a):
    for s in ('koreksi_so_per_baris.sql', 'penyesuaian_modal_wajib.sql', 'so_surplus_hpp.sql', 'so_kasbon_neto.sql', 'so_kurang_tanpa_hpp.sql', 'stock_document_corrections.sql', 'opname_posting_atomic.sql', 'i02_inventory_adjustment_atomic.sql'):
        if not (kr.TESTS / s).exists(): print('LEWAT (tidak ada):', s); continue
        res = []
        for with_c in (False, True):
            clone(db, 'sm_n')
            if with_c: apply(db, 'sm_n')
            else: raw(db, kr.PRELUDE, 'sm_n')
            rc, out, err = raw(db, (kr.TESTS / s).read_text(), 'sm_n')
            e = [l for l in err.splitlines() if 'ERROR' in l]
            res.append((rc, len(re.findall(r'PASS', err + out)), e[0][:200] if e else ''))
        check('TETANGGA %s: tanpa=%s dengan=%s%s' % (s, res[0], res[1], '' if res[0][0] == 0 else ' [gagal sama di dua sisi: bukan bukti]'), res[0] == res[1])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json'); ap.add_argument('--attach'); ap.add_argument('--only')
    for k in ('baseline', 'mutations', 'neighbours'): ap.add_argument('--' + k, action='store_true')
    a = ap.parse_args()
    fn = run_baseline if a.baseline else run_mutations if a.mutations else run_neighbours if a.neighbours else run_green
    with (kr.Attached(a.attach) if a.attach else kr.NativePostgres(a.pg_bin)) as db:
        fresh(db, a); fn(db, a)
    fails = [r for r in kr.RESULTS if r['status'] == 'FAIL']
    if a.json: Path(a.json).write_text(json.dumps(dict(mode=fn.__name__, candidate=CAND, results=kr.RESULTS), indent=1))
    print('RINGKASAN mode=%s lulus=%d gagal=%d' % (fn.__name__, len(kr.RESULTS) - len(fails), len(fails)))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
