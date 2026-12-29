#!/usr/bin/env python3
"""Reset kartu Grooming Loyalti setelah tebus (migrasi *_lg_reset_setelah_tebus.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-lg-reset-tebus-postgres.py --pg-bin DIR [--json out.json] [--baseline | --digest | --rollback | --conc | --cleanup | --neighbours | --mutations [--only M01,M02]] [--attach DIR]
  (default)     rantai (semua migrasi SEBELUM kandidat) + kandidat: suite supabase/tests/grooming_loyalti_reset_tebus.sql harus 0 gagal; pemasangan kedua gagal tertutup; pagar prasyarat.
  --baseline    rantai TANPA kandidat: suite harus GAGAL (RED) pada asersi perilaku.
  --digest      'nothing else changed': md5 semua fungsi (+ACL) selain lg_kolam/lg_segmen_kartu, trigger, kolom, constraint, policy, index identik; baris data tidak berubah (tebus lama tidak disentuh).
  --rollback    ROLLBACK.sql mengembalikan digest ke keadaan sebelum kandidat.
  --conc        dua sesi: terbit/tebus/sinkron serentak pada satu pemilik (kunci advisory pemilik) -> hasil akhir = urutan serial.
  --cleanup     berkas pembersihan data (scripts/lg-reset-pembersihan.py: backup/apply A dan B/readback/rollback) diuji pada klon dengan data fiktif mirip produksi.
  --neighbours  suite lama (unit, e2e, r6, gabung, segmen, flagoff) pada klon TANPA vs DENGAN kandidat; selisih dilaporkan.
  --mutations   tiap mutan teks migrasi pada klon harus dibunuh suite (atau gagal terpasang karena pemeriksaan pemasangan).
  --attach      pakai klaster dev yang sudah berjalan (DIR = folder soket; database 'postgres' = rantai tanpa kandidat).
Heavy: bungkus dengan `flock /opt/data/kamo-heavy-test.lock` (kecuali --attach).
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = '20261231500000_lg_reset_setelah_tebus.sql'
SUITE = ROOT / 'supabase/tests/grooming_loyalti_reset_tebus.sql'
BASE_SUITE = ROOT / 'supabase/tests/grooming_loyalti.sql'
EVID = Path('/opt/data/kamo-lyl-reset-evidence')
RESULTS = []
SCRATCH = Path('/opt/data/cache/scratch')
FUNCS_NEW = ('clinic_private.lg_kolam(uuid,date)', 'clinic_private.lg_segmen_kartu(date)')
MIN_ASSERT = 55
ROLLBACK = ROOT / 'docs/evidence/2026-12-29-lg-reset-setelah-tebus/ROLLBACK.sql'


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


# Pembangun rantai + kelas Cluster dipakai ulang dari runner Grooming Loyalti.
_spec = importlib.util.spec_from_file_location('lgrun', ROOT / 'scripts/test-grooming-loyalti-postgres.py')
lg = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(lg)
Cluster = lg.Cluster
CAND_OVERRIDE = []
TAG = ['']


def nm(x): return x + TAG[0]


def cand_text(): return Path(CAND_OVERRIDE[0]).read_text() if CAND_OVERRIDE else (MIGRATIONS / CAND).read_text()


def prelude():
    base = BASE_SUITE.read_text()
    return base[:base.index('-- ═════════════ 1. Sebelum aktif')]


def with_cluster(a, fn):
    if a.attach:
        return fn(Cluster(Path(a.attach), str(Path(a.pg_bin) / 'psql')))
    fixture, NativePostgres, Hook, tracked = lg.build_chain()
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        with NativePostgres(a.pg_bin) as db:
            tmp = Path(tempfile.mkdtemp(prefix='lyrchain.', dir=str(SCRATCH)))
            (tmp / 'supabase/migrations').mkdir(parents=True)
            for f in tracked:
                if f.endswith('.sql') and not f.endswith('99999999999999_none.sql') and Path(f).name < CAND:
                    (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
            fixture.ROOT = tmp
            fixture.DisposablePostgres.bootstrap(Hook(db))
            db.sql(lg.PRELUDE)
            fcntl.flock(lock, fcntl.LOCK_UN)
            return fn(Cluster(db.root, db.psql, db.as_user))
    finally:
        try: fcntl.flock(lock, fcntl.LOCK_UN)
        except Exception: pass


def run_suite(c, db, text=None, body=None, path=None):
    """Suite pada KLON SEGAR; kembalikan (rc, lulus[], gagal[], galat)."""
    sub = db + '_s'
    c.clone(sub, db)
    try: rc, out, err = c.raw(prelude() + (body if body is not None else (text if text is not None else (path or SUITE).read_text())), sub)
    finally: c.raw('drop database if exists %s with (force)' % sub)
    lines = out.splitlines()
    return rc, [l.split('\t', 1)[1] for l in lines if l.startswith('PASS\t')], [l for l in lines if l.startswith('FAIL\t')], (([l for l in err.splitlines() if 'ERROR:' in l] or err.strip().splitlines() or [''])[0][:400] if rc else '')


def run_baseline(c, a):
    c.clone(nm('base'))
    rc, passes, fails, why = run_suite(c, nm('base'))
    check('RED baseline: suite gagal tanpa kandidat (lulus %d, gagal %d; galat: %s)' % (len(passes), len(fails), why[:90]), rc == 0 and len(fails) > 0 and len(passes) + len(fails) >= MIN_ASSERT, why or '; '.join(f[:120] for f in fails[:6]))
    for f in fails: print('   ', f[:200])
    n = c.raw("select count(*) from pg_class where relname = 'loyalti_grooming_reset'", nm('base'))[1].strip()
    check('BASELINE: tidak ada tabel loyalti_grooming_reset pada rantai tanpa kandidat', n == '0', n)


def run_green(c, a):
    c.clone(nm('cand')); c.apply(nm('cand'), cand_text())
    rc, passes, fails, why = run_suite(c, nm('cand'))
    check('GREEN suite reset-setelah-tebus pada kandidat (%d asersi lulus, %d gagal)' % (len(passes), len(fails)), rc == 0 and not fails and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:4]))
    for f in fails: print('   ', f[:300])
    try: c.apply(nm('cand'), cand_text()); twice = False
    except RuntimeError: twice = True
    check('pemasangan kedua gagal tertutup (LG_RESET_PRECONDITION: sudah terpasang)', twice)
    for core in precond_core(c, cand_text()): check(*core)
    rc, out, err = c.raw("select (select count(*) from public.loyalti_grooming_event)||' '||(select count(*) from public.loyalti_grooming_reset)||' '||(select count(*) from public.loyalti_grooming_voucher_stempel)", nm('cand'))
    check('pemasangan tidak menulis data loyalti (event, penanda, ikatan tetap 0 pada klaster uji)', out.strip() == '0 0 0', out)


def precond_core(c, text):
    """Pagar: (a) tanpa lg_kolam / lg_segmen_kartu pemasangan ditolak dan tidak meninggalkan apa pun; (b) jangkar berubah (definisi drift) ditolak; (c) tabel sudah ada ditolak."""
    out = []
    for label, setup, pat in (
        ('lg_kolam hilang', 'drop function clinic_private.lg_kolam(uuid, date) cascade', 'LG_RESET_PRECONDITION'),
        ('lg_segmen_kartu hilang', 'drop function clinic_private.lg_segmen_kartu(date) cascade', 'LG_RESET_PRECONDITION'),
        ('definisi lg_kolam berubah (jangkar hilang)', None, 'LG_RESET_JANGKAR'),
        ('definisi lg_segmen_kartu berubah (jangkar hilang)', None, 'LG_RESET_JANGKAR'),
        ('tabel penanda sudah ada', 'create table public.loyalti_grooming_reset(x int)', 'LG_RESET_PRECONDITION'),
    ):
        c.clone(nm('pc'))
        if setup: c.raw(setup, nm('pc'))
        elif 'lg_kolam' in label:
            c.raw("do $d$ declare s text := pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure); begin execute replace(s, 's.voucher_id = e.voucher_id and s.event_id = a.i', 's.voucher_id = e.voucher_id and s.event_id = a.i and true'); end $d$", nm('pc'))
        else:
            c.raw("do $d$ declare s text := pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure); begin execute replace(s, 's.voucher_id = e.voucher_id and s.event_id = a.i', 's.voucher_id = e.voucher_id and s.event_id = a.i and true'); end $d$", nm('pc'))
        try: c.apply(nm('pc'), text); msg = ''
        except RuntimeError as ex: msg = str(ex)
        left = c.raw("select (select count(*) from pg_class where relname = 'loyalti_grooming_reset' and relkind = 'r' and relnamespace = 'public'::regnamespace and not exists (select 1 from pg_attribute where attrelid = pg_class.oid and attname = 'x'))"
                     "||' '||(select count(*) from pg_trigger where tgname = 'lg_reset_tebus')", nm('pc'))[1].strip()
        out.append(('PRECOND %s: pemasangan ditolak (%s) dan tidak meninggalkan tabel/pemicu baru' % (label, pat), pat in msg and left == '0 0', (msg[-160:] + ' | ' + left)))
        c.raw('drop database if exists %s with (force)' % nm('pc'))
    return out


def neighbour_suites():
    e2e = lg.E2E.read_text()
    return (('unit', lg.SUITE.read_text()), ('e2e', e2e), ('r6', lg.r6_text()),
            ('gabung', e2e[:e2e.index('do $x1$')] + (ROOT / 'supabase/tests/grooming_gabung.sql').read_text()),
            ('segmen', prelude() + (ROOT / 'supabase/tests/grooming_loyalti_segmen.sql').read_text()))


# Asersi lama yang MENGUNCI aturan lama dan ditulis ulang: hanya invarian I7 di dalam X1101 (kartu = stempel - ditebus x 5). Tanpa kandidat berkas baru gagal di sana; dengan kandidat semua lulus.
DITULIS_ULANG = {'e2e': {'X1101'}}


def run_neighbours(c, a):
    """Suite lama pada klon TANPA vs DENGAN kandidat: kumpulan asersi gagal harus sama kecuali DITULIS_ULANG (gagal hanya TANPA kandidat); tidak ada asersi lulus yang hilang."""
    c.clone(nm('nb')); c.clone(nm('nc')); c.apply(nm('nc'), cand_text())
    kode = lambda ls: set(l.split(' ')[0] for l in ls)
    for nama, text in neighbour_suites():
        okb, pb, fb, wb = c.suite(nm('nb'), text); okc, pc, fc, wc = c.suite(nm('nc'), text)
        gb = kode(f.split('\t')[1] for f in fb if '\t' in f); gc = kode(f.split('\t')[1] for f in fc if '\t' in f)
        ulang = DITULIS_ULANG.get(nama, set())
        check('NEIGH %s: tanpa kandidat %d lulus / %d gagal; dengan kandidat %d lulus / %d gagal; hanya %s yang berubah' % (nama, len(pb), len(fb), len(pc), len(fc), sorted(ulang) or 'tidak ada'),
              gb - gc == ulang and not (gc - gb) and kode(pc) == kode(pb) | ulang and len(pc) == len(pb) + len(ulang) and len(pb) > 0 and not wb and not wc,
              'galat: %s | %s; baru gagal: %s; gagal di dua-duanya: %d' % (wb[:90], wc[:90], sorted(gc - gb), len(gb & gc)))
    norm = lambda x: re.sub(r'[0-9a-f]{8}-[0-9a-f-]{27}', '', re.sub(r'psql:[^ ]*:[0-9]+: ', '', x))
    fo = lg.FLAGOFF.read_text()
    c.clone(nm('fob')); rcb, ob, eb = c.raw(fo, nm('fob'))
    c.clone(nm('foc')); c.apply(nm('foc'), cand_text()); rcc, oc, ec = c.raw(fo, nm('foc'))
    check('NEIGH flagoff (matriks posting, flag mati): keluaran IDENTIK tanpa vs dengan kandidat (%d baris)' % len(ob.splitlines()), rcb == 0 and rcc == 0 and norm(ob) == norm(oc) and len(ob) > 0, (eb or ec or '')[-200:])


def digest_sql():
    """Digest SEMUA fungsi/pemicu/kolom/constraint/kebijakan/indeks skema aplikasi kecuali objek baru dan dua fungsi yang ditambal."""
    d = lg.DIGEST
    for old, new in ((r" and p.proname not like 'loyalti\_grooming%' and p.proname not like 'guard\_loyalti%' and p.proname not like 'lg\_%'", " and p.proname not in ('lg_kolam','lg_segmen_kartu','lg_reset_tebus','lg_reset_jejak')"),
                     (r" and tg.tgrelid::regclass::text not like '%loyalti\_grooming%' and tg.tgrelid::regclass::text not like '%lg\_izin%' and tg.tgname not like 'lg\_%'", " and tg.tgrelid::regclass::text not like '%loyalti_grooming_reset' and tg.tgname <> 'lg_reset_tebus'"),
                     (r" and table_name not like 'loyalti\_grooming%'", " and table_name <> 'loyalti_grooming_reset'"),
                     (r" and conrelid::regclass::text not like '%loyalti\_grooming%' and conname <> 'promo_release_flags_flag_check' and conname not like 'lg\_%'", " and conrelid::regclass::text not like '%loyalti_grooming_reset'"),
                     (r" where polrelid::regclass::text not like '%loyalti\_grooming%' and polname not like 'lg\_lyl\_baca%'", " where polrelid::regclass::text not like '%loyalti_grooming_reset'"),
                     (r" and tablename not like 'loyalti\_grooming%'", " and tablename <> 'loyalti_grooming_reset'")):
        assert d.count(old) == 1, old
        d = d.replace(old, new)
    return d


SIGQ = "select string_agg(md5(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '-')), ' ' order by p.proname) from pg_proc p where p.oid in ('clinic_private.lg_kolam(uuid,date)'::regprocedure, 'clinic_private.lg_segmen_kartu(date)'::regprocedure)"


def run_digest(c, a):
    c.clone(nm('old')); c.clone(nm('new')); c.apply(nm('new'), cand_text())
    o, n = (c.raw(digest_sql(), nm(d)) for d in ('old', 'new'))
    check('DIGEST semua fungsi (+ACL), pemicu, kolom, constraint, kebijakan, indeks SELAIN dua fungsi yang ditambal dan objek baru: identik (%s)' % o[1].strip(), o[1].strip() == n[1].strip() and int((o[1].strip() or '0').split()[0]) > 1000, n[1].strip() + (o[2] + n[2])[:200])
    o, n = (c.raw(lg.ROWS, nm(d))[1].strip() for d in ('old', 'new'))
    check('DIGEST baris data lama tidak berubah (jurnal, pengeluaran, pelanggan, profil, invoice, struk, promo, flag)', o == n and o != '', o[:80])


def run_rollback(c, a):
    rb = ROLLBACK.read_text()
    c.clone(nm('rb0')); c.clone(nm('rb1')); c.apply(nm('rb1'), cand_text())
    base = [c.raw(q, nm('rb0'))[1].strip() for q in (digest_sql(), SIGQ)]; new = [c.raw(q, nm('rb1'))[1].strip() for q in (digest_sql(), SIGQ)]
    check('ROLLBACK: kandidat memang mengubah definisi dua fungsi', base[1] != new[1] and base[1] != '', '')
    rc, out, err = c.raw(rb, nm('rb1'))
    check('ROLLBACK.sql berjalan tanpa galat', rc == 0, (err or out)[-300:])
    aft = [c.raw(q, nm('rb1'))[1].strip() for q in (digest_sql(), SIGQ)]
    left = c.raw("select (to_regclass('public.loyalti_grooming_reset') is null and to_regprocedure('clinic_private.lg_reset_tebus()') is null and to_regprocedure('clinic_private.lg_reset_jejak()') is null and not exists (select 1 from pg_trigger where tgname = 'lg_reset_tebus'))::text", nm('rb1'))[1].strip()
    check('ROLLBACK: definisi + ACL dua fungsi dan digest skema SAMA dengan sebelum migrasi; tidak ada objek sisa', aft == base and left == 'true', left)
    rc, out, err = c.raw(rb, nm('rb1'))
    check('ROLLBACK kedua ditolak (LG_RESET_ROLLBACK / objek tidak ada)', rc != 0, err[-160:])
    try: c.apply(nm('rb1'), cand_text()); ok = True; msg = ''
    except RuntimeError as ex: ok = False; msg = str(ex)[-200:]
    check('Pasang ulang sesudah rollback berhasil', ok, msg)


CONC_FIX = r"""
do $S$
declare c int;
begin
  foreach c in array array[801, 802, 803] loop perform pg_temp.cust(c); perform pg_temp.g5k(c, 7); end loop;   -- 7 stempel: 5 terikat + 2 bebas
end $S$;
"""


def conc_core(c, text):
    out_l = []
    e2e = lg.E2E.read_text(); prefix = e2e[:e2e.index('do $x1$')].replace('begin;\n', '', 1)
    c.clone(nm('ctpl')); c.apply(nm('ctpl'), text)
    rc, out, err = c.raw(prefix + CONC_FIX, nm('ctpl'))
    out_l.append(('CONC persiapan data (posting nyata, 7 stempel, 1 voucher)', rc == 0, err[-300:]))
    if rc: return out_l
    cid = lambda n: 'fd550000-0000-4000-8000-%012d' % n
    kode = lambda n: c.raw("select lv.kode || ' ' || v.code from public.loyalti_grooming_voucher lv join public.vouchers v on v.id = lv.voucher_id where lv.customer_id = '%s'" % cid(n), nm('ctpl'))[1].split()
    kartu = lambda n: c.raw("select k.stempel||'/'||k.bebas||'/'||k.tebus_total||' '||(select s.stempel||'/'||s.bebas||'/'||s.tebus_total from clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini()) s where s.customer_id = '%s') from clinic_private.lg_kartu('%s', clinic_private.lg_hari_ini()) k" % (cid(n), cid(n)), nm('ctpl'))[1].strip()
    tx = lambda isi, tail='', head='': 'begin;\n' + lg.CLAIMS_STAFF + '\n' + head + isi + tail + '\ncommit;\n'
    hold = '\nset constraints all immediate;\nselect pg_sleep(3);'
    for n, label, first, second, want in (
        (801, 'tebus memegang kunci pemilik, grooming berbayar menunggu: dicatat sesudah tebus, menghitung', lambda k: tx(lg._post_doc(801, 8, 'cc-a1', *k), hold), lambda k: tx(lg._post_doc(801, 9, 'cc-a2')), '1/1/1 1/1/1'),
        (802, 'grooming berbayar memegang kunci, tebus menunggu: grooming itu dicatat sebelum tebus, ikut tertutup', lambda k: tx(lg._post_doc(802, 8, 'cc-b1'), hold), lambda k: tx(lg._post_doc(802, 9, 'cc-b2', *k)), '0/0/1 0/0/1'),
        (803, 'transaksi grooming berbayar DIMULAI sebelum tebus (jam bayar lebih awal) tetapi dicatat SESUDAHNYA: menghitung', lambda k: tx(lg._post_doc(803, 9, 'cc-c2'), head='select now();\nselect pg_sleep(3);\n'), lambda k: tx(lg._post_doc(803, 8, 'cc-c1', *k)), '1/1/1 1/1/1')):
        k = kode(n)
        o1, o2 = lg._two(c, nm('ctpl'), first(k), second(k))
        got = kartu(n)
        out_l.append(('CONC %s (%s)' % (label, want), got == want and 'ERROR' not in o1 + o2, got + ' ' + (o1 + o2)[-160:].replace('\n', ' ') if 'ERROR' in o1 + o2 else got))
    return out_l


def run_conc(c, a):
    for r in conc_core(c, cand_text()): check(*r)
    for r in lg.race_core(c, cand_text()): check(r[0], r[1], r[2])   # balapan lama (dua kasir satu kode, void, batal, deadlock) pada skema berkandidat


# Data mirip produksi: 901 = kasus nyata (voucher kedua terbit dari 3 sisa lama + 2 stempel baru, 1 stempel baru bebas); 902 = hanya sisa bebas; 903 = kontrol tanpa sisa;
# 904 = voucher kedua SAH (terbit sebelum tebus) yang tidak boleh disentuh, ditambah 1 sisa bebas.
CLEAN_FIX = r"""
create function pg_temp.g(c int, a int, b int) returns void language plpgsql as $$ declare k int; begin for k in a..b loop perform pg_temp.tpk(2, c, k, 'cl-' || c || '-' || k, 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000))); perform pg_temp.komit(); end loop; end $$;
do $S$
declare c int;
begin
  foreach c in array array[901, 902, 903, 904] loop perform pg_temp.cust(c); end loop;
  perform pg_temp.g(901, 1, 8);  perform pg_temp.tebus(2, 901, 9, 'cl-t901', pg_temp.kode(901)); perform pg_temp.komit(); perform pg_temp.g(901, 10, 12);
  perform pg_temp.g(902, 1, 8);  perform pg_temp.tebus(2, 902, 9, 'cl-t902', pg_temp.kode(902)); perform pg_temp.komit(); perform pg_temp.g(902, 10, 10);
  perform pg_temp.g(903, 1, 5);  perform pg_temp.tebus(2, 903, 9, 'cl-t903', pg_temp.kode(903)); perform pg_temp.komit(); perform pg_temp.g(903, 10, 11);
  perform pg_temp.g(904, 1, 11); perform pg_temp.tebus(2, 904, 12, 'cl-t904', pg_temp.kode(904, 1)); perform pg_temp.komit(); perform pg_temp.g(904, 13, 13);
end $S$;
"""


def run_cleanup(c, a):
    sp = importlib.util.spec_from_file_location('lgbersih', ROOT / 'scripts/lg-reset-pembersihan.py'); bersih = importlib.util.module_from_spec(sp); sp.loader.exec_module(bersih)
    e2e = lg.E2E.read_text(); prefix = e2e[:e2e.index('do $x1$')].replace('begin;\n', '', 1)
    c.clone(nm('cl0'))                                      # aturan LAMA: tebus tanpa penanda, seperti data produksi hari ini
    rc, out, err = c.raw(prefix + CLEAN_FIX, nm('cl0'))
    check('CLEAN persiapan data dengan aturan lama (posting nyata)', rc == 0, err[-300:])
    cid = lambda n: 'fd550000-0000-4000-8000-%012d' % n
    kartu = lambda db: c.raw("select string_agg(right(x.c::text, 3) || '=' || k.stempel||'/'||k.bebas||'/'||k.tebus_total || (case when s.stempel||'/'||s.bebas = k.stempel||'/'||k.bebas then '' else ' SEGMEN BEDA' end), ' ' order by x.c) from (select distinct customer_id c from public.loyalti_grooming_event) x cross join lateral clinic_private.lg_kartu(x.c, clinic_private.lg_hari_ini()) k join clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini()) s on s.customer_id = x.c", nm(db))[1].strip()
    awal = kartu('cl0')
    check('CLEAN fixture sebelum: 901 punya voucher kedua dari sisa lama, 902 sisa bebas, 903 tanpa sisa, 904 voucher kedua sah', awal == '901=6/1/1 902=4/4/1 903=2/2/1 904=7/2/1', awal)
    q = lambda db, sql: json.loads(c.raw(sql, nm(db))[1].strip() or 'null')
    plan0 = q('cl0', bersih.plan_sql(False))
    c.clone(nm('cl1'), nm('cl0')); c.apply(nm('cl1'), cand_text())
    check('CLEAN migrasi saja tidak mengubah kartu lama', kartu('cl1') == awal, kartu('cl1'))
    plan = q('cl1', bersih.plan_sql(True))
    check('CLEAN daftar sebelum migrasi = sesudah migrasi; tepat 901, 902, 904 (903 tidak ikut)', plan == plan0 and [p['c'][-3:] for p in plan] == ['901', '902', '904'], [p['c'][-3:] for p in plan])
    p = {x['c'][-3:]: x for x in plan}
    check('CLEAN isi daftar: 901 menutup 0 bebas + 3 terikat dan 1 voucher kedua (A 6/1/1, B 3/3/1); 902 menutup 3; 904 menutup 1 tanpa menyentuh voucher keduanya',
          (len(p['901']['tutup_a']), len(p['901']['tutup_b']), len(p['901']['v2']), p['901']['jadi_a'], p['901']['jadi_b']) == (0, 3, 1, '6/1/1', '3/3/1') and (len(p['902']['tutup_a']), p['902']['v2'], p['902']['jadi_a']) == (3, [], '1/1/1')
          and (len(p['904']['tutup_a']), p['904']['v2'], p['904']['jadi_a'], p['904']['jadi_b']) == (1, [], '6/1/1', '6/1/1'), json.dumps(plan)[:300])
    f = bersih.render(plan); owner = 'fc100000-0000-4000-8000-000000000001'
    isiB = lambda t, uid=owner: t.replace('v_owner constant uuid := null;', "v_owner constant uuid := '%s';" % uid)
    rc, out, err = c.raw(f['BACKUP.sql'], nm('cl1')); check('CLEAN BACKUP.sql berjalan dan memuat 3 kartu', rc == 0 and len(json.loads(out)['kartu']) == 3, err[-200:])
    rc, out, err = c.raw(f['APPLY-A.sql'], nm('cl0')); check('CLEAN APPLY sebelum migrasi ditolak (LG_BERSIH_PRASYARAT)', 'LG_BERSIH_PRASYARAT' in err, err[:160])
    sinkron = '; '.join("select clinic_private.lg_sinkron('%s')" % cid(n) for n in (901, 902, 903, 904)) + ';'
    nv = lambda db: c.raw("select count(*) || ' ' || count(*) filter (where status = 'batal') from public.loyalti_grooming_voucher", nm(db))[1].strip()
    # A
    c.clone(nm('cla'), nm('cl1')); v0 = nv('cla'); rc, out, err = c.raw(f['APPLY-A.sql'], nm('cla'))
    check('CLEAN A: 901 tetap 6/1 (voucher kedua berlaku), 902 menjadi 1/1, 903 tetap, 904 menjadi 6/1; tidak ada voucher yang berubah', rc == 0 and kartu('cla') == '901=6/1/1 902=1/1/1 903=2/2/1 904=6/1/1' and nv('cla') == v0, kartu('cla') + err[-200:])
    c.raw(sinkron, nm('cla')); check('CLEAN A: sinkron sesudahnya tidak mengubah kartu atau menerbitkan voucher', kartu('cla') == '901=6/1/1 902=1/1/1 903=2/2/1 904=6/1/1' and nv('cla') == v0, kartu('cla'))
    rc, out, err = c.raw(f['READBACK-A.sql'], nm('cla')); check('CLEAN READBACK-A: semua_lulus true (3 baris)', rc == 0 and len(out.split()) == 3 and all(l.endswith('|t') for l in out.split()), out + err[-200:])
    rc, out, err = c.raw(f['READBACK-B.sql'], nm('cla')); check('CLEAN READBACK-B pada hasil A: false (membedakan varian)', rc == 0 and all(l.endswith('|f') for l in out.split()), out)
    rc, out, err = c.raw(f['APPLY-A.sql'], nm('cla')); check('CLEAN A dijalankan dua kali: ditolak (LG_BERSIH_BERUBAH), kartu tetap', 'LG_BERSIH_BERUBAH' in err and kartu('cla') == '901=6/1/1 902=1/1/1 903=2/2/1 904=6/1/1', err[:160])
    # B
    c.clone(nm('clb'), nm('cl1'))
    rc, out, err = c.raw(f['APPLY-B.sql'], nm('clb')); check('CLEAN B tanpa id Owner: ditolak (LG_BERSIH_OWNER)', 'LG_BERSIH_OWNER' in err and kartu('clb') == awal, err[:160])
    rc, out, err = c.raw(isiB(f['APPLY-B.sql'], owner[:-1] + '2'), nm('clb')); check('CLEAN B dengan id STAFF: ditolak (LG_BERSIH_OWNER)', 'LG_BERSIH_OWNER' in err and kartu('clb') == awal, err[:160])
    rc, out, err = c.raw(isiB(f['APPLY-B.sql']), nm('clb')); B_OK = '901=3/3/1 902=1/1/1 903=2/2/1 904=6/1/1'
    check('CLEAN B: 901 menjadi 3/3 (tepat 3 stempel sesudah tebus), voucher kedua batal lewat fungsi resmi dan tercatat atas nama Owner; voucher sah 904 utuh', rc == 0 and kartu('clb') == B_OK and nv('clb') == v0.split()[0] + ' 1'
          and c.raw("select count(*) from public.loyalti_grooming_audit where aksi = 'batal_voucher' and actor = '%s'" % owner, nm('clb'))[1].strip() == '1', kartu('clb') + ' ' + nv('clb') + err[-200:])
    c.raw(sinkron, nm('clb')); check('CLEAN B: sinkron sesudahnya tidak menerbitkan voucher pengganti', kartu('clb') == B_OK and nv('clb') == v0.split()[0] + ' 1', kartu('clb') + ' ' + nv('clb'))
    rc, out, err = c.raw(f['READBACK-B.sql'], nm('clb')); check('CLEAN READBACK-B: semua_lulus true (3 baris)', rc == 0 and len(out.split()) == 3 and all(l.endswith('|t') for l in out.split()), out + err[-200:])
    rc, out, err = c.raw(isiB(f['APPLY-B.sql']), nm('cla')); check('CLEAN B sesudah A (pemilik berubah pikiran): berhasil, hasil sama dengan B langsung', rc == 0 and kartu('cla') == B_OK, kartu('cla') + err[-200:])
    # data berubah sejak daftar dibuat / kasus terlewat
    c.clone(nm('clc'), nm('cl1')); 
    sebagian = bersih.render([p['902']]); rc, out, err = c.raw(sebagian['APPLY-A.sql'], nm('clc')); check('CLEAN daftar tidak lengkap: ditolak (LG_BERSIH_KURANG) dan tidak ada penanda tersisa', 'LG_BERSIH_KURANG' in err and kartu('clc') == awal, err[:160])
    ubah = json.loads(json.dumps(plan)); ubah[1]['kolam'] = ubah[1]['kolam'][1:]; rc, out, err = c.raw(bersih.render(ubah)['APPLY-A.sql'], nm('clc')); check('CLEAN kartu berubah sejak daftar dibuat: ditolak (LG_BERSIH_BERUBAH), tidak ada yang tertulis', 'LG_BERSIH_BERUBAH' in err and kartu('clc') == awal, err[:160])
    # rollback
    c.clone(nm('cld'), nm('cl1')); c.raw(f['APPLY-A.sql'], nm('cld')); rc, out, err = c.raw(f['ROLLBACK.sql'], nm('cld'))
    check('CLEAN ROLLBACK varian A: kartu kembali persis seperti semula; penanda kembali terkunci', rc == 0 and kartu('cld') == awal and c.raw("select tgenabled from pg_trigger where tgname = 'lg_reset_jejak'", nm('cld'))[1].strip() == 'O', kartu('cld') + err[-200:])
    rc, out, err = c.raw(f['ROLLBACK.sql'], nm('clb')); c.raw(sinkron, nm('clb'))
    check('CLEAN ROLLBACK varian B: penanda hilang; kode lama tetap batal, sinkron menerbitkan SATU kode pengganti (901 6/1)', rc == 0 and kartu('clb') == awal and nv('clb') == '%d 1' % (int(v0.split()[0]) + 1), kartu('clb') + ' ' + nv('clb') + err[-200:])


PRE_CHECK = '-- ───────────────────────── 3. Pemeriksaan pemasangan ─────────────────────────'
K_ACT = 's2.aktif and s2.voucher_id <> e.voucher_id));$b$);\n  if v_new = v_def or position(\'loyalti_grooming_reset\' in v_new) = 0 or position(\'c_dok_sama_dihitung\' in v_new) = 0 then raise exception \'LG_RESET_JANGKAR: tambalan lg_kolam'
S_ACT = K_ACT.replace('lg_kolam', 'lg_segmen_kartu')
# (kode nama, teks lama, teks baru): jangkar harus muncul PERSIS sekali.
M = [
    ('M01 pemicu penanda tidak menulis apa pun', "if new.jenis = 'tebus' and new.voucher_id is not null and new.batal_at is null then", "if false then"),
    ('M02 kolam: penanda diabaikan (aturan lama)', 'where z.tebus_event_id = e.id)\n              or (c_dok', 'where z.tebus_event_id = e.id and false)\n              or (c_dok'),
    ('M03 segmen: penanda diabaikan (aturan lama)', 'where z.tebus_event_id = e.eid)\n                or (c_dok', 'where z.tebus_event_id = e.eid and false)\n                or (c_dok'),
    ('M04 kolam: aturan baru dipakai juga untuk tebus LAMA tanpa penanda', 'and (not exists (select 1 from public.loyalti_grooming_reset z where z.tebus_event_id = e.id)', 'and (false'),
    ('M05 segmen: aturan baru dipakai juga untuk tebus LAMA tanpa penanda', 'and (not exists (select 1 from public.loyalti_grooming_reset z where z.tebus_event_id = e.eid)', 'and (false'),
    ('M06 kolam: stempel nota penebus yang sama ikut tertutup', 'k integer; c_dok_sama_dihitung constant boolean := true;$b$);\n  v_new := replace(v_new, $a$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);$a$,\n$b$where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i)\n         and', None),
    ('M07 segmen: stempel nota penebus yang sama ikut tertutup', 'v_ada boolean := false; c_dok_sama_dihitung constant boolean := true;', 'v_ada boolean := false; c_dok_sama_dihitung constant boolean := false;'),
    ('M08 kolam: urutan pencatatan diabaikan (jam bayar sama = tertutup)', 'z.tebus_event_id = e.id where ev.id = a.i and ev.created_at > z.batas_at)', 'z.tebus_event_id = e.id where ev.id = a.i and false)'),
    ('M09 segmen: urutan pencatatan diabaikan', 'z.tebus_event_id = e.eid where ev.id = a.i and ev.created_at > z.batas_at)', 'z.tebus_event_id = e.eid where ev.id = a.i and false)'),
    ('M10 kolam: penopang voucher kedua yang masih aktif ikut dibuang', K_ACT, K_ACT.replace('s2.aktif and', 'false and')),
    ('M11 segmen: penopang voucher kedua yang masih aktif ikut dibuang', S_ACT, S_ACT.replace('s2.aktif and', 'false and')),
    ('M12 kolam: ikatan voucher yang sudah DIBATALKAN masih dianggap penopang', K_ACT, K_ACT.replace('s2.aktif and', 'true and')),
    ('M13 segmen: ikatan voucher yang sudah DIBATALKAN masih dianggap penopang', S_ACT, S_ACT.replace('s2.aktif and', 'true and')),
    ('M14 batas = waktu peristiwa tebus terbaru (koreksi nota memundurkan batas)', "(select min(t.created_at) from public.loyalti_grooming_event t", "(select max(t.created_at) from public.loyalti_grooming_event t"),
    ('M15 batas diambil dari dokumen mana pun (voucher yang sama, nota yang di-void ikut)', "where t.voucher_id = new.voucher_id and t.dokumen_id = new.dokumen_id and t.jenis = 'tebus')", "where t.voucher_id = new.voucher_id and t.jenis = 'tebus')"),
    ('M16 penanda dapat dihapus', 'create trigger lg_reset_jejak before update or delete on', 'create trigger lg_reset_jejak before update on'),
    ('M17 penanda dapat diubah', 'create trigger lg_reset_jejak before update or delete on', 'create trigger lg_reset_jejak before delete on'),
    ('M18 klien dapat membaca tabel penanda (pemeriksaan pasang dilewati)', PRE_CHECK, 'grant select on public.loyalti_grooming_reset to authenticated;\n/*3*/'),
    ('M19 RLS mati (pemeriksaan pasang dilewati)', PRE_CHECK, 'alter table public.loyalti_grooming_reset disable row level security;\n/*3*/'),
    ('M20 kebijakan pagar Admin Online tidak dibuat', 'create policy admin_online_fence_r on public.loyalti_grooming_reset as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()));', ''),
    ('M21 segmen: stempel virtual (belum dibukukan) sesudah tebus ikut tertutup', '                or a.i is null\n', ''),
    ('M22 fungsi yang ditambal terbuka untuk klien (pemeriksaan pasang dilewati)', PRE_CHECK, 'grant execute on function clinic_private.lg_kolam(uuid, date) to authenticated;\n/*3*/'),
    ('M23 sebab penanda salah', "'tebus', auth.uid()) on conflict", "'pembersihan', auth.uid()) on conflict"),
]

def run_mutations(c, a):
    base = cand_text(); only = set((a.only or '').split(',')) - {''}
    muts = []
    for name, old, new in M:
        if name.startswith('M06'):
            i = base.index('do $patch_kolam$'); j = base.index('do $patch_segmen$'); blok = base[i:j]
            assert blok.count('c_dok_sama_dihitung constant boolean := true;') == 1
            muts.append((name, base[:i] + blok.replace('c_dok_sama_dihitung constant boolean := true;', 'c_dok_sama_dihitung constant boolean := false;') + base[j:])); continue
        assert base.count(old) == 1, ('jangkar', name, base.count(old))
        mut = base.replace(old, new)
        if '/*3*/' in new: mut = mut[:mut.index('do $check$')]
        muts.append((name, mut))
    c.clone(nm('mctl')); c.apply(nm('mctl'), base)
    rc, ps, fs, why = run_suite(c, nm('mctl'))
    check('MUTASI kontrol (kandidat apa adanya): %d lulus, 0 gagal' % len(ps), rc == 0 and not fs and len(ps) >= MIN_ASSERT, why)
    for name, mut in muts:
        if only and name.split(' ')[0] not in only: continue
        db = nm('m_' + name.split(' ')[0].lower()); c.clone(db)
        try: c.apply(db, mut); by = None
        except RuntimeError as ex: by = 'PASANG: ' + str(ex)[:140]
        if by is None:
            rc, ps, fs, why = run_suite(c, db)
            by = ('; '.join(sorted(set(f.split('\t')[1].split(' ')[0] for f in fs)))) if fs else ('GALAT-HARNESS ' + why if rc else None)
        check('MUTAN %s -> %s' % (name, 'MATI' if by else 'HIDUP'), bool(by) and not by.startswith('GALAT') and not by.startswith('PASANG'), by or 'tidak ada asersi yang gagal')
        c.raw('drop database if exists %s with (force)' % db)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json'); ap.add_argument('--attach')
    ap.add_argument('--baseline', action='store_true'); ap.add_argument('--digest', action='store_true'); ap.add_argument('--rollback', action='store_true')
    ap.add_argument('--conc', action='store_true'); ap.add_argument('--cleanup', action='store_true'); ap.add_argument('--neighbours', action='store_true')
    ap.add_argument('--mutations', action='store_true'); ap.add_argument('--only'); ap.add_argument('--tag', default=''); ap.add_argument('--cand-file')
    a = ap.parse_args()
    TAG[0] = a.tag
    if a.cand_file: CAND_OVERRIDE.append(a.cand_file)
    mode = [m for m in ('baseline', 'digest', 'rollback', 'conc', 'cleanup', 'neighbours', 'mutations') if getattr(a, m)]
    fn = {'baseline': run_baseline, 'digest': lambda c, a: run_digest(c, a), 'rollback': lambda c, a: run_rollback(c, a), 'conc': lambda c, a: run_conc(c, a),
          'cleanup': lambda c, a: run_cleanup(c, a), 'neighbours': lambda c, a: run_neighbours(c, a), 'mutations': lambda c, a: run_mutations(c, a)}.get(mode[0] if mode else 'green', run_green)
    t0 = time.time()
    with_cluster(a, lambda c: fn(c, a))
    bad = [r for r in RESULTS if r['status'] == 'FAIL']
    print('\n%d PASS, %d FAIL (%.0fs)' % (len(RESULTS) - len(bad), len(bad), time.time() - t0))
    if a.json: Path(a.json).write_text(json.dumps(RESULTS, indent=1, ensure_ascii=False))
    sys.exit(1 if (bad and not a.baseline) or (a.baseline and not bad) else 0)


if __name__ == '__main__':
    main()
