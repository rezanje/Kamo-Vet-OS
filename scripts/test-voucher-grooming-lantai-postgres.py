#!/usr/bin/env python3
"""Lantai HPP + voucher grooming loyalti (migrasi *_voucher_grooming_lantai_hpp.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-voucher-grooming-lantai-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations [--only M01,M02] | --all] [--attach SOCKETDIR | --serve]
  (default)   rantai migrasi SEBELUM kandidat + kandidat: suite supabase/tests/voucher_grooming_lantai_hpp.sql harus 0 gagal; pasang ulang ditolak; tidak ada objek lain berubah;
              ROLLBACK.sql mengembalikan kedua fungsi persis; suite tetangga (P03, kasir atomik, loyalti) memberi keluaran yang sama dengan dan tanpa kandidat.
  --baseline  rantai TANPA kandidat: kasus nyata harus GAGAL dengan minimum 8.691 dan 18.758 (RED), sedangkan penolakan yang sah sudah lulus.
  --mutations tiap mutan teks migrasi harus dibunuh oleh suite atau oleh pemeriksaan pasang.
Heavy: tanpa --attach, kunci /opt/data/kamo-heavy-test.lock diambil hanya selama rantai dibangun.
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, re, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
_s = importlib.util.spec_from_file_location('vgb_lg_runner', ROOT / 'scripts/test-grooming-loyalti-postgres.py')
lg = importlib.util.module_from_spec(_s); _s.loader.exec_module(lg)
MIG = ROOT / 'supabase/migrations'
TESTS = ROOT / 'supabase/tests'
CAND = sorted(p.name for p in MIG.glob('*_voucher_grooming_lantai_hpp.sql'))[0]
ROLLBACK = ROOT / 'docs/evidence/2026-12-30-voucher-grooming-lantai-hpp/ROLLBACK.sql'
check = lg.check
FLOORS = "'clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)'::regprocedure, 'public.cashier_post_stock_atomic(uuid,uuid)'::regprocedure"
NEIGHBOURS = ['p03_price_floor.sql', 'p03_price_floor_pesan.sql', 'p03_price_floor_rule_matrix.sql', 'promo_floor_line.sql', 'cashier_atomic_fifo_floor.sql', 'owner_jual_bawah_modal.sql',
              'grooming_loyalti.sql', 'grooming_loyalti_e2e.sql', 'R6']


def cand_text(): return (MIG / CAND).read_text()


def suite_text():
    e2e = lg.E2E.read_text()
    return e2e[:e2e.index('do $x1$')] + (TESTS / 'voucher_grooming_lantai_hpp.sql').read_text()


def with_cluster(a, fn):
    if a.attach: return fn(lg.Cluster(Path(a.attach), str(Path(a.pg_bin) / 'psql')))
    fixture, NativePostgres, Hook, tracked = lg.build_chain()
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    with NativePostgres(a.pg_bin) as db:
        tmp = Path(tempfile.mkdtemp(prefix='vgbchain.', dir=str(lg.SCRATCH)))
        (tmp / 'supabase/migrations').mkdir(parents=True)
        for f in tracked:
            if f.endswith('.sql') and Path(f).name < CAND: (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
        fixture.ROOT = tmp
        fixture.DisposablePostgres.bootstrap(Hook(db))
        db.sql(lg.PRELUDE)
        fcntl.flock(lock, fcntl.LOCK_UN)
        return fn(lg.Cluster(db.root, db.psql, db.as_user))


def digest(c, db):
    q = """select string_agg(k || md5(h), E'\\n' order by k) from (
      select 'F' || p.oid::regprocedure::text k, pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '') h from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname not in ('pg_catalog', 'information_schema') and p.prokind = 'f' and p.oid not in (%s) and p.proname <> 'lg_baris_voucher'
      union all select 'T' || tgrelid::regclass || tgname, pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
      union all select 'C' || table_schema || table_name || column_name, data_type || is_nullable || coalesce(column_default, '') from information_schema.columns where table_schema not in ('pg_catalog', 'information_schema')
      union all select 'P' || polrelid::regclass || polname, coalesce(pg_get_expr(polqual, polrelid), '') || coalesce(pg_get_expr(polwithcheck, polrelid), '') from pg_policy
      union all select 'R' || oid::regclass, coalesce(relacl::text, '') || relrowsecurity from pg_class where relkind in ('r', 'v') and relnamespace::regnamespace::text not in ('pg_catalog', 'information_schema')) x""" % FLOORS
    rc, out, err = c.raw(q, db)
    assert rc == 0 and len(out) > 100000, err
    return out


def floors(c, db):
    rc, out, err = c.raw('select string_agg(md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, \'\'), \' \' order by p.proname) from pg_proc p where p.oid in (%s)' % FLOORS, db)
    assert rc == 0, err
    return out.strip()


def neighbour(c, db, name):
    text = lg.r6_text() if name == 'R6' else (TESTS / name).read_text()
    c.clone('nb', db)
    rc, out, err = c.raw(text, 'nb')
    c.raw('drop database if exists nb with (force)')
    note = '\n'.join(re.sub(r'^.*?(NOTICE|ERROR|WARNING):', r'\1:', l) for l in err.splitlines() if re.search(r'NOTICE|ERROR', l))
    hide = lambda s: re.sub(r'LYLV?-[A-Z0-9-]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '#', s)
    return rc, hide(out + note)


def run_green(c, a):
    c.clone('cand'); before = digest(c, 'postgres'); old = floors(c, 'postgres')
    c.apply('cand', cand_text())
    ok, passes, fails, why = c.suite('cand', suite_text())
    check('GREEN suite voucher grooming + lantai HPP: %d lulus, %d gagal' % (len(passes), len(fails)), ok and len(passes) >= 45, why or '; '.join(fails[:4]))
    try: c.apply('cand', cand_text()); twice = ''
    except RuntimeError as e: twice = str(e)
    check('pemasangan kedua ditolak', twice != '', twice[-200:])
    c.clone('dg'); c.apply('dg', cand_text())
    check('tidak ada fungsi, ACL, pemicu, kolom, kebijakan, atau hak tabel lain yang berubah (%d objek)' % (before.count('\n') + 1), digest(c, 'dg') == before)
    check('kedua fungsi lantai berubah, ACL tetap', floors(c, 'dg') != old and re.sub(r'\b[0-9a-f]{32}', '', floors(c, 'dg')) == re.sub(r'\b[0-9a-f]{32}', '', old), old)
    rc, out, err = c.raw(ROLLBACK.read_text(), 'dg')
    check('ROLLBACK.sql: kedua fungsi kembali persis (md5 + ACL), fungsi pembantu hilang', rc == 0 and floors(c, 'dg') == old and c.raw("select to_regprocedure('clinic_private.lg_baris_voucher(text,uuid)') is null", 'dg')[1].strip() == 't', err[-300:])
    c.apply('dg', cand_text())
    check('dapat dipasang lagi sesudah rollback', True)
    c.clone('base'); c.clone('cand2'); c.apply('cand2', cand_text())
    for name in NEIGHBOURS:
        b = neighbour(c, 'base', name); n = neighbour(c, 'cand2', name)
        if b[0] != 0 and n[0] != 0 and b[1] == n[1]: print('NOTE %s gagal sama di kedua sisi (tidak membuktikan apa pun): %s' % (name, b[1].strip().splitlines()[-1][:200]), flush=True); continue
        check('suite tetangga %s: keluaran sama dengan dan tanpa kandidat (rc 0, %d baris)' % (name, n[1].count('\n')), b == n and n[0] == 0, (b[0], n[0], [x for x in zip(b[1].splitlines(), n[1].splitlines()) if x[0] != x[1]][:2]))


def run_baseline(c, a):
    c.clone('red')
    # pembantu baru belum ada: ganti dengan fungsi kosong supaya suite berjalan sampai akhir dan daftar RED-nya lengkap
    c.raw("create function clinic_private.lg_baris_voucher(text, uuid) returns table(baris uuid, nilai numeric) language sql stable as $$ select null::uuid, null::numeric where false $$; revoke all on function clinic_private.lg_baris_voucher(text, uuid) from public, anon, authenticated, service_role;", 'red')
    ok, passes, fails, why = c.suite('red', suite_text())
    red = {f.split('\t')[1].split()[0]: f for f in fails}; good = {p.split()[0] for p in passes}
    for f in fails: print('  RED', f[:330], flush=True)
    k01 = red.get('K01', '')
    check('RED: kasus nyata klinik ditolak PRICE_BELOW_HPP dengan minimum Rp8.691 (Coatex) dan Rp18.758 (Anthel), sama dengan layar kasir', 'PRICE_BELOW_HPP' in k01 and 'Rp8.691' in k01 and 'Rp18.758' in k01, k01[:400] or why)
    check('RED: kasir petshop punya cacat yang sama', 'di bawah HPP FIFO' in red.get('P01', ''), red.get('P01', '')[:300])
    tetap = {'K05', 'K06', 'K08', 'K09', 'K16', 'P03', 'P04', 'P05', 'P06', 'P08', 'P12', 'P13', 'P14'}
    check('penolakan yang sah SUDAH lulus tanpa kandidat (tidak diubah): %s' % sorted(tetap), tetap <= good, sorted(tetap - good))


M = [
    ('M01 pembantu: nilai voucher selalu 0 (perilaku lama)', 'select k.baris::uuid, k.nilai_gratis from', 'select k.baris::uuid, 0::numeric from'),
    ('M02 pembantu: nota tanpa kode juga dianggap menebus', 'if v_lv.id is null then return; end if;', ''),
    ('M03 pembantu: nilai penuh voucher, bukan harga baris', 'select k.baris::uuid, k.nilai_gratis from', 'select k.baris::uuid, v_lv.nilai from'),
    ('M04 klinik: dasar pembagi tidak dikurangi voucher', '  v_promo_total := v_promo_total + v_lg_nilai;\n', ''),
    ('M05 klinik: potongan voucher tidak dibatasi diskon nota', "least(greatest(lb.nilai, 0), p_discount - v_promo_total) into v_lg_baris", "greatest(lb.nilai, 0) into v_lg_baris"),
    ('M06 klinik: baris barang yang ditebus tidak dibebani voucher', "'else 0 end + case when ii.id = v_lg_baris then v_lg_nilai else 0 end as promo,'", "'else 0 end as promo,'"),
    ('M07 klinik: paket yang ditebus tidak dibebani voucher', "'else 0 end + case when ii.id = v_lg_baris then v_lg_nilai else 0 end) as promo,'", "'else 0 end) as promo,'"),
    ('M08 kasir: dasar pembagi tidak dikurangi voucher', ' after_items := after_items - lg_nilai;\n', ''),
    ('M09 kasir: potongan voucher tidak dibatasi potongan struk', 'least(greatest(lb.nilai,0), after_items-net_total) into lg_baris', 'greatest(lb.nilai,0) into lg_baris'),
    ('M10 kasir: baris barang yang ditebus tidak dibebani voucher', '  if line.id = lg_baris then item_discount := item_discount + lg_nilai; end if;\n', ''),
    ('M11 klinik: SELURUH diskon dianggap voucher (diskon manual lolos)', '  v_lg_nilai := coalesce(v_lg_nilai, 0);\n', '  v_lg_nilai := case when v_lg_baris is not null then p_discount - v_promo_total else 0 end;\n'),
    ('M12 kasir: SELURUH potongan dianggap voucher (poin lolos)', ' lg_nilai := coalesce(lg_nilai,0);\n', ' lg_nilai := case when lg_baris is not null then after_items-net_total else 0 end;\n'),
    ('M13 pasang: pembantu dapat dipanggil klien', 'revoke all on function clinic_private.lg_baris_voucher(text, uuid) from public, anon, authenticated, service_role;', ''),
    ('M14 pembantu: baris bersih tidak disyaratkan (promo pada grooming diabaikan)', 'ii.diskon_persen, ii.promo_discount, null, null, null)', '0, 0, null, null, null)'),
    ('M15 pembantu petshop: diskon barang pada grooming diabaikan', 'null, si.promo_discount, si.item_discount_value, si.item_discount_type, si.promo_id)', 'null, 0, null, null, null)'),
]


def run_mutations(c, a):
    only = set(a.only.split(',')) if a.only else None
    src = cand_text()
    c.clone('mc'); c.apply('mc', src); ok, p, f, why = c.suite('mc', suite_text())
    check('kontrol: migrasi asli 0 gagal', ok, why or f[:2])
    for name, x, y in M:
        if only and name.split()[0] not in only: continue
        assert src.count(x) == 1, (name, src.count(x))
        c.clone('mt')
        try: c.apply('mt', src.replace(x, y))
        except RuntimeError as e:
            check(name + ' DIBUNUH saat pasang', 'VGB_CHECK' in str(e), str(e)[-200:]); continue
        ok, p, f, why = c.suite('mt', suite_text())
        check(name + ' DIBUNUH', bool(f), '; '.join(x.split('\t')[1][:60] for x in f[:4]) if f else 'SELAMAT ' + why)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', default='/opt/data/kamo-pg-harness/bin'); ap.add_argument('--json'); ap.add_argument('--only'); ap.add_argument('--attach')
    ap.add_argument('--baseline', action='store_true'); ap.add_argument('--mutations', action='store_true'); ap.add_argument('--all', action='store_true'); ap.add_argument('--serve', action='store_true')
    a = ap.parse_args()

    def go(c):
        if a.serve:
            print('READY', c.root, flush=True)
            while not (lg.SCRATCH / 'vgb_stop').exists(): time.sleep(2)
            return
        if a.all: run_baseline(c, a); run_green(c, a); run_mutations(c, a)
        else: (run_baseline if a.baseline else run_mutations if a.mutations else run_green)(c, a)
    with_cluster(a, go)
    fail = [r for r in lg.RESULTS if r['status'] == 'FAIL']
    print('TOTAL', len(lg.RESULTS), 'FAIL', len(fail), flush=True)
    if a.json: Path(a.json).write_text(json.dumps(lg.RESULTS, indent=1, ensure_ascii=False))
    sys.exit(1 if fail else 0)


if __name__ == '__main__':
    main()
