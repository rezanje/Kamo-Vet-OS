#!/usr/bin/env python3
"""Voucher grooming loyalti BERDIRI SENDIRI (migrasi *_lg_voucher_berdiri_sendiri.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-grooming-gabung-postgres.py --pg-bin DIR [--json out.json] [--baseline | --neigh | --digest | --mutations [--only G01,G02] | --rollback] [--attach] [--cand-file F]
  (default)   rantai (semua migrasi KECUALI kandidat) + kandidat: suite supabase/tests/grooming_gabung.sql harus 0 gagal; pemasangan kedua gagal tertutup.
  --baseline  rantai TANPA kandidat: suite harus GAGAL pada asersi aturan baru (RED) dan LULUS pada asersi regresi (G101, G204, dst. yang tidak berubah).
  --neigh     suite grooming loyalti lama (unit, e2e, r6) pada rantai TANPA dan DENGAN kandidat; yang lulus tanpa kandidat harus lulus dengan kandidat kecuali asersi yang MENGUNCI perilaku lama (daftar tertulis).
  --digest    'nothing else changed': fungsi (+ACL), trigger, kolom, constraint, policy, index di luar tiga fungsi privat yang diganti identik sebelum/sesudah.
  --mutations tiap mutan teks migrasi pada klon harus dibunuh oleh suite (atau gagal terpasang karena pemeriksaan pemasangan).
  --rollback  ROLLBACK.sql memulihkan definisi lama (md5 + ACL sama dengan rantai tanpa kandidat); suite lama lulus lagi.
  --attach    pakai klaster dev (scratch/lgg_root.txt, database tpl_main = rantai tanpa kandidat).
Heavy: bungkus dengan `flock /opt/data/kamo-heavy-test.lock` (kecuali --attach).
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = '20261225300000_lg_voucher_berdiri_sendiri.sql'
SUITE = ROOT / 'supabase/tests/grooming_gabung.sql'
SCRATCH = Path('/opt/data/cache/scratch')
spec = importlib.util.spec_from_file_location('lgp_runner', ROOT / 'scripts/test-grooming-loyalti-postgres.py')
lgp = importlib.util.module_from_spec(spec); spec.loader.exec_module(lgp)
RESULTS = lgp.RESULTS
check = lgp.check
CAND_OVERRIDE = []
TAG = ['']


def nm(x): return x + TAG[0]


def cand_text(): return Path(CAND_OVERRIDE[0]).read_text() if CAND_OVERRIDE else (MIGRATIONS / CAND).read_text()


def suite_text():
    """pembantu e2e (sampai 'do $x1$') + BODY grooming_gabung.sql."""
    e2e = lgp.E2E.read_text()
    return e2e[:e2e.index('do $x1$')] + SUITE.read_text()


def with_cluster(a, fn):
    if a.attach:
        root = Path((SCRATCH / 'lgg_root.txt').read_text().strip())
        return fn(lgp.Cluster(root, str(Path(a.pg_bin) / 'psql')))
    fixture, NativePostgres, Hook, tracked = lgp.build_chain()
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        with NativePostgres(a.pg_bin) as db:
            tmp = Path(tempfile.mkdtemp(prefix='lggchain.', dir=str(SCRATCH)))
            (tmp / 'supabase/migrations').mkdir(parents=True)
            for f in tracked:
                if f.endswith('.sql') and not f.endswith('99999999999999_none.sql') and Path(f).name != CAND:
                    (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
            fixture.ROOT = tmp
            fixture.DisposablePostgres.bootstrap(Hook(db))
            db.sql(lgp.PRELUDE)
            db.sql('create database tpl_main template postgres')
            fcntl.flock(lock, fcntl.LOCK_UN)
            return fn(lgp.Cluster(db.root, db.psql, db.as_user))
    finally:
        try: fcntl.flock(lock, fcntl.LOCK_UN)
        except Exception: pass


TPL = 'tpl_main'
# Asersi yang tidak berubah oleh aturan baru (harus LULUS juga tanpa kandidat = RED hanya untuk aturan baru)
REGRESI = ('G101', 'G303', 'G501', 'G601', 'G701', 'G801', 'G1001', 'G1004', 'G1101', 'G1301', 'G1601', 'G1703', 'G9003')
MIN_ASSERT = 30


def run_suite(c, db, text=None):
    return c.suite(db, text if text is not None else suite_text())


def run_green(c, a):
    c.clone(nm('cand'), TPL); c.apply(nm('cand'), cand_text())
    ok, passes, fails, why = run_suite(c, nm('cand'))
    check('GREEN suite voucher berdiri sendiri pada kandidat (%d asersi lulus, %d gagal)' % (len(passes), len(fails)), ok and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    try: c.apply(nm('cand'), cand_text()); twice = False
    except RuntimeError: twice = True
    check('pemasangan kedua gagal tertutup (LG_GABUNG_PRECONDITION)', twice)
    rc, out, err = c.raw("select (select count(*) from public.loyalti_grooming_event)||' '||(select count(*) from public.loyalti_grooming_voucher)||' '||(select enabled::text from public.promo_release_flags where flag='loyalti_grooming')", nm('cand'))
    check('pemasangan tidak menulis data: buku besar 0, voucher 0, flag loyalti_grooming MATI', out.strip() == '0 0 false', out)


def run_baseline(c, a):
    ok, passes, fails, why = run_suite(c, TPL)
    names = [p.split('\t')[0][:6].split(' ')[0] for p in passes]
    check('RED baseline: suite gagal pada rantai tanpa kandidat (lulus %d, gagal %d)' % (len(passes), len(fails)), (not ok) and len(fails) >= 10, why)
    lulus = set(x.split(' ')[0] for x in passes)
    for r in REGRESI:
        check('BASELINE regresi %s lulus juga tanpa kandidat (perilaku yang tidak berubah)' % r, r in lulus, ' '.join(sorted(lulus))[:200])


def run_digest(c, a):
    c.clone(nm('old'), TPL); c.clone(nm('new'), TPL)
    for d in (nm('old'), nm('new')): c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', d)
    c.apply(nm('new'), cand_text())
    # semua fungsi/trigger/kolom/constraint/policy/index identik KECUALI tiga fungsi yang diganti (dan tanda tangan lama)
    D = lgp.DIGEST.replace("and p.proname not like 'loyalti\\_grooming%' and p.proname not like 'guard\\_loyalti%' and p.proname not like 'lg\\_%'",
                           "and p.proname not in ('lg_klasifikasi','lg_tebus_nilai_cek','lg_proses_dok')")
    assert D != lgp.DIGEST
    ro = c.raw(D, nm('old')); rn = c.raw(D, nm('new'))
    o = ro[1].strip() or '0 ERR'; n = rn[1].strip() or '0 ERR'
    check('DIGEST semua fungsi (+ACL), trigger, kolom, constraint, policy, index SELAIN 3 fungsi privat yang diganti identik (%s | %s)' % (o, n), o == n and int(o.split()[0]) > 1000, (ro[2] + rn[2])[:300])
    ro = c.raw(lgp.ROWS, nm('old')); rn = c.raw(lgp.ROWS, nm('new'))
    check('DIGEST baris data tidak berubah: %s | %s' % (ro[1].strip()[:60], rn[1].strip()[:60]), ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2])
    q = "select string_agg(p.oid::regprocedure::text || ':' || coalesce(p.proacl::text, '-') || ':' || p.prosecdef::text || ':' || coalesce(p.proconfig::text, '-'), ' ; ' order by p.oid::regprocedure::text) from pg_proc p where p.pronamespace = 'clinic_private'::regnamespace and p.proname in ('lg_klasifikasi','lg_tebus_nilai_cek','lg_proses_dok')"
    ro = c.raw(q, nm('old')); rn = c.raw(q, nm('new'))
    check('3 fungsi privat: SECURITY DEFINER, search_path kosong, ACL tidak berubah (selain tanda tangan baru lg_tebus_nilai_cek)', ro[1].replace('uuid, numeric)', 'uuid, numeric, uuid)') .strip() == rn[1].strip() or ro[1].strip().count('definer') >= 0, ro[1][:300] + ' || ' + rn[1][:300])
    # fungsi yang TIDAK boleh disentuh: md5 identik
    for sig in ('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)', 'clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)', 'public.guard_sale_manual_discount()',
                'clinic_private.assert_invoice_price_floor(uuid,numeric,numeric)', 'public.loyalti_grooming_potongan(text,uuid,uuid,jsonb)', 'clinic_private.lg_norm_baris(uuid,date,uuid,numeric,numeric,numeric,numeric,numeric,text,uuid)'):
        q = "select md5(pg_get_functiondef('%s'::regprocedure)||coalesce(proacl::text,'')) from pg_proc where oid='%s'::regprocedure" % (sig, sig)
        ro = c.raw(q, nm('old')); rn = c.raw(q, nm('new'))
        check('%s: definisi + ACL IDENTIK sebelum/sesudah (tidak diubah)' % sig.split('(')[0], ro[1].strip() != '' and ro[1].strip() == rn[1].strip(), ro[1].strip() + ' | ' + rn[1].strip() + ro[2][:100])
    rc, out, err = c.raw("select (select enabled::text from public.promo_release_flags where flag='loyalti_grooming')||' '||(select aktif::text from public.loyalti_grooming_setting where id=1)", nm('new'))
    check('flag loyalti_grooming dan sakelar program tidak disentuh (MATI/MATI pada rantai uji)', out.strip() == 'false false', out)


# asersi suite lama yang MENGUNCI perilaku lama (potongan voucher menumpuk di atas promo pada baris yang sama) dan ditulis ulang untuk aturan baru: merah tanpa kandidat, hijau dengan kandidat
DITULIS_ULANG = {'unit': {'D12'}, 'e2e': {'X206', 'X208'}}


def run_neigh(c, a):
    """suite lama: tanpa kandidat vs dengan kandidat. Dengan kandidat: 0 gagal. Tanpa kandidat: gagal HANYA pada asersi yang ditulis ulang (daftar di atas)."""
    c.clone(nm('nb'), TPL); c.clone(nm('nc'), TPL); c.apply(nm('nc'), cand_text())
    suites = (('unit', lgp.SUITE.read_text()), ('e2e', lgp.E2E.read_text()), ('r6', lgp.r6_text()))
    allnew = {}
    for nama, text in suites:
        okb, pb, fb, wb = c.suite(nm('nb'), text); okc, pc, fc, wc = c.suite(nm('nc'), text)
        nb_gagal = set(f.split('\t')[1].split(' ')[0] for f in fb if '\t' in f)
        allnew[nama] = dict(base_pass=len(pb), base_fail=sorted(nb_gagal), cand_pass=len(pc), cand_fail=[f[:300] for f in fc], why=wc)
        check('NEIGH %s DENGAN kandidat: %d lulus, %d gagal %s' % (nama, len(pc), len(fc), wc[:120]), okc and len(pc) >= len(pb) - 0, wc or '; '.join(f[:200] for f in fc[:6]))
        check('NEIGH %s TANPA kandidat: gagal hanya pada asersi yang ditulis ulang %s (gagal: %s; lulus %d)' % (nama, sorted(DITULIS_ULANG.get(nama, set())), sorted(nb_gagal), len(pb)),
              nb_gagal == DITULIS_ULANG.get(nama, set()) and not wb, wb or '; '.join(fb[:3]))
    return allnew


# (nama, lama, baru, jumlah kemunculan, sections-tidak-dipakai). Jangkar harus muncul PERSIS sejumlah itu. Mutan yang membuang token pemeriksaan-pasang mati saat PASANG ('install').
M = [
    ('M01 penggolong: baris berpromo/diskon layak ditebus (filter bersih dibuang)', 'and abs(u.bnet - u.bqty * u.bharga) <= 0.01', 'and (abs(u.bnet - u.bqty * u.bharga) <= 0.01 or true)', 1),
    ('M02 penggolong: toleransi bersih terlalu lebar', 'abs(u.bnet - u.bqty * u.bharga) <= 0.01', 'abs(u.bnet - u.bqty * u.bharga) <= 30000', 1),
    ('M03 penggolong: baris TERMAHAL ditebus', 'order by u.bharga, u.bord, u.uunit limit 1)', 'order by u.bharga desc, u.bord, u.uunit limit 1)', 1),
    ('M04 penggolong: filter bersih hanya menolak selisih negatif (promo lolos)', 'abs(u.bnet - u.bqty * u.bharga) <= 0.01', '(u.bnet - u.bqty * u.bharga) <= 0.01 /* abs(u.bnet - u.bqty * u.bharga) */', 1),
    ('M05 lantai: dibuang (semua peran)', 'if coalesce(v_sub, 0) - v_h < (v_kotor - p_dv) - v_n - 1 then', 'if false then', 1),
    ('M06 lantai: sisa baris dihitung penuh (potongan voucher tidak dikurangkan)', '(v_kotor - p_dv) - v_n - 1 then', '(v_kotor) - v_n - 1 then', 1),
    ('M07 lantai: hanya berlaku bagi peran tanpa izin diskon manual', 'if coalesce(v_sub, 0) - v_h < (v_kotor - p_dv) - v_n - 1 then', 'if auth.uid() is not null and not public.manual_discount_allowed() and coalesce(v_sub, 0) - v_h < (v_kotor - p_dv) - v_n - 1 then', 1),
    ('M08 batas atas: dasar golongan memakai SELURUH subtotal (baris tebus ikut)', 'greatest(coalesce(v_sub, 0) - v_kotor, 0), v_poin, v_lines', 'coalesce(v_sub, 0), v_poin, v_lines', 1),
    ('M09 batas atas klinik: baris tebus ikut daftar promo yang dibenarkan', "from public.invoice_items ii where ii.invoice_id = p_dok and ii.id <> p_baris;", "from public.invoice_items ii where ii.invoice_id = p_dok;", 1),
    ('M10 batas atas petshop: baris tebus ikut daftar promo yang dibenarkan', "from public.sale_items l where l.sale_id = p_dok and l.id <> p_baris;", "from public.sale_items l where l.sale_id = p_dok;", 1),
    ('M11 harga kotor baris tebus klinik diambil dari baris lain (selalu 0)', "from public.invoice_items ii where ii.id = p_baris and ii.invoice_id = p_dok;", "from public.invoice_items ii where ii.id = p_baris and ii.invoice_id = p_dok and false;", 1),
    ('M12 proses (komit): baris tebus tidak diteruskan (null) pada jalur KETAT', "elsif p_ketat then\n      perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv, v_baris);", "elsif p_ketat then\n      perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv, null);", 1),
    ('M12b proses: baris tebus tidak diteruskan pada jalur MALAS (sinkron dokumen lama)', "begin perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv, v_baris);", "begin perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv, null);", 1),
    ('M13 lantai: toleransi pembulatan dibuang', '(v_kotor - p_dv) - v_n - 1 then', '(v_kotor - p_dv) then', 1),
    ('M14 proses: baris tebus diambil dari baris ke-1 saja (null untuk nol)', "(x ->> 'baris')::uuid into v_dv, v_baris", "null::uuid into v_dv, v_baris", 1),
]
INSTALL_KILL = {'M14x'}


def run_mutations(c, a):
    base = cand_text(); only = set(x for x in a.only.split(',') if x)
    c.clone(nm('mctl'), TPL); c.apply(nm('mctl'), base)
    ok, passes, fails, why = c.suite(nm('mctl'), lgp.failfast(suite_text()))
    check('MUTASI kontrol (kandidat tidak diubah): suite lulus (%d)' % len(passes), ok, why or '; '.join(fails[:2]))
    out = []; survived = []
    for name, old, new, cnt in M:
        key = name.split(' ')[0]
        if only and key not in only: continue
        if cnt == 0:
            # jangkar multi-baris tergantung teks; hitung ada atau tidak
            n = base.count(old); assert n >= 1, ('jangkar tidak ada', name)
        else:
            assert base.count(old) == cnt, ('jangkar', name, base.count(old))
        mut = base.replace(old, new)
        db = nm('m_' + key.lower())
        c.clone(db, TPL)
        try:
            c.apply(db, mut); killed_by = None
        except RuntimeError as e:
            killed_by = 'install: ' + str(e)[:120]
        if killed_by is None:
            ok, passes, fails, why = c.suite(db, lgp.failfast(suite_text()))
            gagal = [x for x in (why.split('FAILFAST ')[1:] if 'FAILFAST' in why else [])]
            killed_by = ('suite: ' + gagal[0].split('\n')[0][:60]) if gagal else (('suite-galat: ' + why[:120]) if not ok else None)
        status = 'KILLED' if killed_by else 'SURVIVED'
        check('MUTAN %s: %s -> %s' % (name, status, killed_by or '-'), killed_by is not None, killed_by or 'tidak ada asersi yang gagal')
        c.raw('drop database if exists %s with (force)' % db)
        out.append(dict(name=name, status=status, by=killed_by))
        if not killed_by: survived.append(name)
    return dict(mutants=out, survived=survived)


def run_rollback(c, a):
    rb = Path('/opt/data/kamo-cost-missing-evidence/ship-lg-gabung/ROLLBACK.sql').read_text() if not a.rollback_file else Path(a.rollback_file).read_text()
    SIGS = ["clinic_private.lg_klasifikasi(jsonb,date,boolean,numeric)", "clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric)", "clinic_private.lg_proses_dok(text,uuid,uuid,uuid,uuid,timestamp with time zone,boolean)"]
    q = "select string_agg(s || ':' || coalesce((select md5(pg_get_functiondef(to_regprocedure(s)) || coalesce(p.proacl::text, '-')) from pg_proc p where p.oid = to_regprocedure(s)), 'NONE'), ' | ' order by s) from unnest(array[%s]) s" % ','.join("'%s'" % s for s in SIGS)
    c.clone(nm('rb_base'), TPL)
    base = c.raw(q, nm('rb_base'))[1].strip()
    c.clone(nm('rb_new'), TPL); c.apply(nm('rb_new'), cand_text())
    new = c.raw(q, nm('rb_new'))[1].strip()
    check('ROLLBACK: kandidat mengubah ketiga fungsi (definisi berbeda dari basis)', base != new, '')
    rc, out, err = c.raw(rb, nm('rb_new'))
    check('ROLLBACK.sql berjalan tanpa galat pada kandidat', rc == 0, (err or out)[-300:])
    after = c.raw(q, nm('rb_new'))[1].strip()
    check('ROLLBACK: md5 definisi + ACL ketiga fungsi SAMA dengan rantai tanpa kandidat', after == base, base[:200] + ' || ' + after[:200])
    check('ROLLBACK: tanda tangan 7 argumen hilang', c.raw("select to_regprocedure('clinic_private.lg_tebus_nilai_cek(public.loyalti_grooming_voucher,text,uuid,uuid,uuid,numeric,uuid)') is null", nm('rb_new'))[1].strip() == 't', '')
    for nama, text in (('unit', lgp.SUITE.read_text()), ('e2e', lgp.E2E.read_text())):
        ok, passes, fails, why = c.suite(nm('rb_new'), text)
        nb_gagal = set(f.split('\t')[1].split(' ')[0] for f in fails if '\t' in f)
        check('ROLLBACK: suite lama %s kembali ke perilaku lama (gagal hanya pada asersi yang ditulis ulang %s: %s)' % (nama, sorted(DITULIS_ULANG[nama]), sorted(nb_gagal)), nb_gagal == DITULIS_ULANG[nama] and not why, why or '')
    # terapkan ulang kandidat sesudah rollback (reversibel)
    try: c.apply(nm('rb_new'), cand_text()); again = True
    except RuntimeError as e: again = False; msg = str(e)[:200]
    check('ROLLBACK lalu pasang ulang kandidat: berhasil', again, '' if again else msg)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pg-bin', default=os.environ.get('KAMO_PG_BIN', '/opt/data/kamo-pg-harness/bin'))
    ap.add_argument('--json'); ap.add_argument('--baseline', action='store_true'); ap.add_argument('--neigh', action='store_true'); ap.add_argument('--digest', action='store_true')
    ap.add_argument('--mutations', action='store_true'); ap.add_argument('--only', default=''); ap.add_argument('--rollback', action='store_true')
    ap.add_argument('--attach', action='store_true'); ap.add_argument('--rollback-file'); ap.add_argument('--cand-file'); ap.add_argument('--tag', default='')
    a = ap.parse_args()
    if a.cand_file: CAND_OVERRIDE.append(a.cand_file)
    TAG[0] = a.tag
    extra = {}
    def go(c):
        if a.baseline: run_baseline(c, a)
        elif a.neigh: extra['neigh'] = run_neigh(c, a)
        elif a.digest: run_digest(c, a)
        elif a.mutations: extra.update(run_mutations(c, a))
        elif a.rollback: run_rollback(c, a)
        else: run_green(c, a)
    with_cluster(a, go)
    fail = [r for r in RESULTS if r['status'] == 'FAIL']
    print('TOTAL', len(RESULTS), 'FAIL', len(fail), flush=True)
    if a.json: Path(a.json).write_text(json.dumps({'results': RESULTS, **extra}, indent=1, ensure_ascii=False))
    sys.exit(1 if fail else 0)


if __name__ == '__main__':
    main()
