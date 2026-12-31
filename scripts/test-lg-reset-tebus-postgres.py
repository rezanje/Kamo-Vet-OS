#!/usr/bin/env python3
"""Reset kartu Grooming Loyalti setelah tebus (migrasi *_lg_reset_setelah_tebus.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-lg-reset-tebus-postgres.py --pg-bin DIR [--json out.json] [--baseline | --speed | --digest | --rollback | --conc | --cleanup | --neighbours | --mutations [--only M01,M02]] [--attach DIR]
  (default)     rantai (semua migrasi SEBELUM kandidat) + kandidat: suite grooming_loyalti_reset_tebus.sql dan grooming_loyalti_reset_koreksi.sql (koreksi nota lewat RPC nyata) harus 0 gagal; pemasangan kedua gagal tertutup; pagar prasyarat.
  --baseline    rantai TANPA kandidat: suite harus GAGAL (RED) pada asersi perilaku.
  --digest      'nothing else changed': md5 semua fungsi (+ACL) selain lg_kolam/lg_segmen_kartu, trigger, kolom, constraint, policy, index identik; baris data tidak berubah (tebus lama tidak disentuh).
  --rollback    ROLLBACK.sql mengembalikan digest ke keadaan sebelum kandidat.
  --conc        dua sesi: terbit/tebus/sinkron serentak pada satu pemilik (kunci advisory pemilik) -> hasil akhir = urutan serial.
  --cleanup     berkas pembersihan data (scripts/lg-reset-pembersihan.py: varian B + berkas opsional impor: backup/apply/readback/rollback) diuji pada klon dengan data fiktif mirip produksi.
  --speed       kecepatan lg_kartu / lg_segmen_kartu tanpa vs dengan kandidat pada data sebesar produksi dengan banyak penanda.
  --neighbours  suite lama (unit, e2e, r6, gabung, segmen, flagoff) pada klon TANPA vs DENGAN kandidat; selisih dilaporkan.
  --urutan --lain F1,F2   kandidat + migrasi PR lain yang belum rilis dalam dua urutan: skema akhir identik, suite lulus.
  --seeds S1,S2 uji acak klinik + petshop dengan benih lain.
  --mutations   tiap mutan teks migrasi pada klon harus dibunuh suite (atau gagal terpasang karena pemeriksaan pemasangan).
  --attach      pakai klaster dev yang sudah berjalan (DIR = folder soket; database 'postgres' = rantai tanpa kandidat).
Heavy: bungkus dengan `flock /opt/data/kamo-heavy-test.lock` (kecuali --attach).
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = '20261231700000_lg_reset_setelah_tebus.sql'
SUITE = ROOT / 'supabase/tests/grooming_loyalti_reset_tebus.sql'
KOREKSI = ROOT / 'supabase/tests/grooming_loyalti_reset_koreksi.sql'
BASE_SUITE = ROOT / 'supabase/tests/grooming_loyalti.sql'
EVID = Path('/opt/data/kamo-lyl-reset-evidence')
RESULTS = []
SCRATCH = Path('/opt/data/cache/scratch')
MIN_ASSERT = 62
MIN_KOREKSI = 103
ACAK_N = 4   # asersi di dalam blok @ACAK@ (K901, K902, K1201, K1202)
ROLLBACK = ROOT / 'docs/evidence/2026-12-29-lg-reset-setelah-tebus/ROLLBACK.sql'


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


# Pembangun rantai + kelas Cluster dipakai ulang dari runner Grooming Loyalti.
_spec = importlib.util.spec_from_file_location('lgrun', ROOT / 'scripts/test-grooming-loyalti-postgres.py')
lg = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(lg)


class Cluster(lg.Cluster):
    def clone(self, name, template='postgres'):   # putaran paralel pada satu klaster dev: templat yang sedang disalin sesi lain -> coba lagi
        for i in range(60):
            try: return super().clone(name, template)
            except RuntimeError as ex:
                if 'being accessed by other users' not in str(ex) or i == 59: raise
                time.sleep(0.5)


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


def koreksi_text(acak=True):
    r6 = lg.r6_text(); body = KOREKSI.read_text()
    if not acak: body = body[:body.index('-- @ACAK@')] + body[body.index('-- @/ACAK@'):]
    return r6[:r6.index('do $r1$')] + body


def run_koreksi(c, db, acak=True):
    ok, passes, fails, why = c.suite(db, koreksi_text(acak))
    return passes, fails, why


def run_baseline(c, a):
    c.clone(nm('base'))
    rc, passes, fails, why = run_suite(c, nm('base'))
    check('RED baseline: suite gagal tanpa kandidat (lulus %d, gagal %d; galat: %s)' % (len(passes), len(fails), why[:90]), rc == 0 and len(fails) > 0 and len(passes) + len(fails) >= MIN_ASSERT, why or '; '.join(f[:120] for f in fails[:6]))
    for f in fails: print('   ', f[:200])
    ps, fs, why = run_koreksi(c, nm('base'), acak=False)
    check('RED baseline: suite koreksi gagal tanpa kandidat (lulus %d, gagal %d)' % (len(ps), len(fs)), not why and len(fs) > 0 and len(ps) + len(fs) >= MIN_KOREKSI - ACAK_N, why)
    for f in fs: print('   ', f[:200])
    n = c.raw("select count(*) from pg_class where relname = 'loyalti_grooming_reset'", nm('base'))[1].strip()
    check('BASELINE: tidak ada tabel loyalti_grooming_reset pada rantai tanpa kandidat', n == '0', n)


def run_green(c, a):
    c.clone(nm('cand')); c.apply(nm('cand'), cand_text())
    rc, passes, fails, why = run_suite(c, nm('cand'))
    check('GREEN suite reset-setelah-tebus pada kandidat (%d asersi lulus, %d gagal)' % (len(passes), len(fails)), rc == 0 and not fails and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:4]))
    for f in fails: print('   ', f[:300])
    ps, fs, why = run_koreksi(c, nm('cand'), acak=False)
    check('GREEN suite koreksi nota pada kandidat (%d asersi lulus, %d gagal)' % (len(ps), len(fs)), not why and not fs and len(ps) >= MIN_KOREKSI - ACAK_N, why or '; '.join(fs[:4]))
    acak_benih(c, nm('cand'), '')   # uji acak di transaksi sendiri: jauh lebih cepat daripada di ujung suite tetap
    for f in fs: print('   ', f[:300])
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
        ('rantai sale_edits belum ada', 'alter table public.sale_edits rename column old_sale_id to lama_sale_id', 'LG_RESET_PRECONDITION: rantai dokumen'),
        ('tabel penanda sudah ada', 'create table public.loyalti_grooming_reset(x int)', 'LG_RESET_PRECONDITION'),
    ):
        c.clone(nm('pc'))
        if setup: c.raw(setup, nm('pc'))
        elif 'lg_kolam' in label:
            c.raw("do $d$ declare s text := pg_get_functiondef('clinic_private.lg_kolam(uuid,date)'::regprocedure); begin execute replace(s, 'lg_events_sah(p_customer) x order by', 'lg_events_sah(p_customer) x where true order by'); end $d$", nm('pc'))
        else:
            c.raw("do $d$ declare s text := pg_get_functiondef('clinic_private.lg_segmen_kartu(date)'::regprocedure); begin execute replace(s, 'lg_segmen_virtual() v) x', 'lg_segmen_virtual() v where true) x'); end $d$", nm('pc'))
        try: c.apply(nm('pc'), text); msg = ''
        except RuntimeError as ex: msg = str(ex)
        left = c.raw("select (select count(*) from pg_class where relname = 'loyalti_grooming_reset' and relkind = 'r' and relnamespace = 'public'::regnamespace and not exists (select 1 from pg_attribute where attrelid = pg_class.oid and attname = 'x'))"
                     "||' '||(select count(*) from pg_trigger where tgname = 'lg_reset_tebus') + (select count(*) from pg_proc where proname in ('lg_tutup','lg_potret_tutup','lg_akar_dok'))", nm('pc'))[1].strip()
        out.append(('PRECOND %s: pemasangan ditolak (%s) dan tidak meninggalkan tabel/pemicu baru' % (label, pat), pat in msg and left == '0 0', (msg[-160:] + ' | ' + left)))
        c.raw('drop database if exists %s with (force)' % nm('pc'))
    return out


def run_urutan(c, a):
    """Kandidat dan migrasi PR lain yang belum rilis (--lain berkas,berkas) dipasang dalam DUA urutan: keduanya terpasang, skema akhir identik, kedua suite lulus."""
    lain = [Path(f) for f in (a.lain or '').split(',') if f]; assert lain, '--urutan perlu --lain'
    buka_ = lambda f: re.sub(r'(?m)^(begin|commit);\s*$', '', f.read_text())   # apply() sudah membungkus dengan satu transaksi
    for f in lain:
        sig = []
        for tag, urut in (('dulu', (buka_(f), cand_text())), ('belakangan', (cand_text(), buka_(f)))):
            db = nm('ur_' + tag); c.clone(db)
            try:
                for t in urut: c.apply(db, t)
            except RuntimeError as ex: check('URUTAN %s dipasang %s: terpasang' % (f.name, tag), False, str(ex)[-300:]); sig.append(tag); continue
            sig.append(c.raw(digest_sql(), db)[1].strip() + c.raw(SIGQ, db)[1].strip())
            rc, ps, fs, why = run_suite(c, db); p2, f2, w2 = run_koreksi(c, db, acak=False)
            check('URUTAN %s dipasang %s: terpasang, suite %d + %d lulus, %d gagal' % (f.name, tag, len(ps), len(p2), len(fs) + len(f2)), rc == 0 and not (fs or f2 or w2) and len(ps) >= MIN_ASSERT and len(p2) >= MIN_KOREKSI - ACAK_N, why or w2 or '; '.join((fs + f2)[:3]))
        check('URUTAN %s: skema akhir identik di dua urutan' % f.name, len(sig) == 2 and sig[0] == sig[1], sig[0][:60])


def acak_benih(c, db, s):
    """Blok @ACAK@ (klinik K9 + petshop K12) saja; s = benih pengganti, kosong = benih bawaan."""
    base = koreksi_text(); i = base.index('-- ═════════════ K1. '); j = base.index('-- @ACAK@'); alat = base[base.index('-- ═════════════ K10. '):base.index('do $k10$')]; t = base[:i] + alat + base[j:]
    for bawaan in ('setseed(0.27182)', 'setseed(0.31415)'):
        assert t.count(bawaan) == 1
        if s: t = t.replace(bawaan, 'setseed(%s)' % s)
    ok, ps, fs, why = c.suite(db, t)
    check('ACAK benih %s: %d lulus, %d gagal' % (s or 'bawaan', len(ps), len(fs)), ok and not fs and not why and len(ps) == ACAK_N, why or '; '.join(fs)[:600])


def run_seeds(c, a):
    """Uji acak dengan benih lain."""
    c.clone(nm('sd')); c.apply(nm('sd'), cand_text())
    for s in a.seeds.split(','): acak_benih(c, nm('sd'), s)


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
    for old, new in ((r" and p.proname not like 'loyalti\_grooming%' and p.proname not like 'guard\_loyalti%' and p.proname not like 'lg\_%'", " and p.proname not in ('lg_kolam','lg_segmen_kartu','lg_reset_tebus','lg_reset_jejak','lg_akar_dok','lg_dok_hidup','lg_stempel_mati','lg_potret_tutup','lg_tutup','lg_segmen_virtual_sisa')"),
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
    left = c.raw("select (to_regclass('public.loyalti_grooming_reset') is null and to_regprocedure('clinic_private.lg_reset_tebus()') is null and not exists (select 1 from pg_proc where proname in ('lg_reset_jejak','lg_akar_dok','lg_dok_hidup','lg_stempel_mati','lg_potret_tutup','lg_tutup','lg_segmen_virtual_sisa')) and not exists (select 1 from pg_trigger where tgname = 'lg_reset_tebus'))::text", nm('rb1'))[1].strip()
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
  foreach c in array array[804, 805, 806] loop perform pg_temp.cust(c); perform pg_temp.g5k(c, 10); end loop;          -- dua voucher; nota ke-10 menopang yang kedua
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
    dok10 = lambda n: c.raw("select id from public.invoices where visit_id = 'fd570000-0000-4000-8000-%012d' and voided_at is null" % (n * 100 + 10), nm('ctpl'))[1].strip()
    k1 = lambda n: c.raw("select lv.kode || ' ' || v.code from public.loyalti_grooming_voucher lv join public.vouchers v on v.id = lv.voucher_id where lv.customer_id = '%s' order by lv.diterbitkan_at, lv.id limit 1" % cid(n), nm('ctpl'))[1].split()
    own = lambda isi, tail='': 'begin;\n' + lg.CLAIMS_OWNER + '\n' + isi + tail + '\ncommit;\n'
    batal = lambda n, key: "select public.clinic_cancel_invoice_receipt('%s', '%s', 'uji balapan batal penerimaan', current_date)::text;" % (dok10(n), key)
    bayar = lambda n, key: "select public.clinic_receive_invoice_payment('%s', current_date, 60000, 'Tunai', '110003', null, '%s')::text;" % (dok10(n), key)
    status = lambda n: "select public.loyalti_grooming_status('%s')->>'stempel';" % cid(n)
    for n in (804, 805): rc, o, e = c.raw(own(batal(n, 'cc-batal-%d' % n)), nm('ctpl')); out_l.append(('CONC persiapan %d: penerimaan nota penopang V2 dibatalkan' % n, rc == 0, e[-200:]))
    for n, label, first, second, want in (
        (804, 'tebus V1 memegang kunci, nota penopang V2 dibayar ulang bersamaan: voucher kedua tidak hilang', lambda k: tx(lg._post_doc(804, 11, 'cc-d1', *k), hold), lambda k: own(bayar(804, 'cc-d2-0001')), '5/0/1 5/0/1'),
        (805, 'bayar ulang nota penopang V2 memegang kunci, tebus V1 menunggu: sama', lambda k: own(bayar(805, 'cc-e1-0001'), hold), lambda k: tx(lg._post_doc(805, 11, 'cc-e2', *k)), '5/0/1 5/0/1'),
        (806, 'tebus V1 bersamaan dengan batal penerimaan nota penopang V2: empat stempel lain dijaga', lambda k: tx(lg._post_doc(806, 11, 'cc-f1', *k), hold), lambda k: own(batal(806, 'cc-f2-0001') + status(806)), '4/4/1 4/4/1')):
        o1, o2 = lg._two(c, nm('ctpl'), first(k1(n)), second(k1(n))); c.raw(own(status(n)), nm('ctpl')); got = kartu(n)
        nl = c.raw("select count(*) from public.loyalti_grooming_reset where customer_id = '%s'" % cid(n), nm('ctpl'))[1].strip()
        out_l.append(('CONC %s (%s, satu penanda)' % (label, want), got == want and nl == '1' and 'ERROR' not in o1 + o2, got + ' ' + nl + ' ' + ((o1 + o2)[-160:].replace('\n', ' ') if 'ERROR' in o1 + o2 else '')))
    for n, label, first, second, want in (
        (801, 'tebus memegang kunci pemilik, grooming berbayar menunggu: dicatat sesudah tebus, menghitung', lambda k: tx(lg._post_doc(801, 8, 'cc-a1', *k), hold), lambda k: tx(lg._post_doc(801, 9, 'cc-a2')), '1/1/1 1/1/1'),
        (802, 'grooming berbayar memegang kunci, tebus menunggu: grooming itu dicatat sebelum tebus, ikut tertutup', lambda k: tx(lg._post_doc(802, 8, 'cc-b1'), hold), lambda k: tx(lg._post_doc(802, 9, 'cc-b2', *k)), '0/0/1 0/0/1'),
        (803, 'transaksi grooming berbayar DIMULAI sebelum tebus (jam bayar lebih awal) tetapi dicatat SESUDAHNYA: menghitung', lambda k: tx(lg._post_doc(803, 9, 'cc-c2'), head='select now();\nselect pg_sleep(3);\n'), lambda k: tx(lg._post_doc(803, 8, 'cc-c1', *k)), '1/1/1 1/1/1')):
        k = kode(n)
        o1, o2 = lg._two(c, nm('ctpl'), first(k), second(k))
        got = kartu(n)
        out_l.append(('CONC %s (%s)' % (label, want), got == want and 'ERROR' not in o1 + o2, got + ' ' + (o1 + o2)[-160:].replace('\n', ' ') if 'ERROR' in o1 + o2 else got))
    return out_l


def ubah_core(c, text):
    """Dua sesi: 'Ubah transaksi' petshop bersamaan dengan tebus V1 (dua arah), dan dua struk diubah bersamaan. Hasil = urutan serial."""
    out_l = []; e2e = lg.E2E.read_text(); prefix = e2e[:e2e.index('do $x1$')].replace('begin;\n', '', 1); kt = KOREKSI.read_text(); alat = kt[kt.index('-- ═════════════ K10. '):kt.index('do $k10$')]
    db = nm('cub'); c.clone(db); c.apply(db, text)
    rc, out, err = c.raw(prefix + "do $S$ declare c int; begin foreach c in array array[811, 812, 813, 814] loop perform pg_temp.cust(c); perform pg_temp.g5pk(c, case when c = 814 then 9 else 11 end); end loop; end $S$;", db)
    out_l.append(('CONC persiapan petshop (posting nyata)', rc == 0, err[-300:]))
    if rc: return out_l
    cid = lambda n: 'fd550000-0000-4000-8000-%012d' % n
    fungsi = 'set local check_function_bodies = off;' + prefix.split('-- ── fixture ──')[0].replace('create temp table res', 'create temp table if not exists res') + ''.join(l + '\n' for l in prefix.splitlines() if l.startswith('create function pg_temp.komit(')) + alat
    ubah = lambda n, k, key: "select pg_temp.ubah(pg_temp.srk('g5pk-%d-%d'), '%s', 0, pg_temp.psatu());" % (n, k, key)
    sesi = lambda isi, tail='': 'begin;\n' + fungsi + isi + tail + '\ncommit;\n'
    tx = lambda isi, tail='': 'begin;\n' + lg.CLAIMS_STAFF + '\n' + isi + tail + '\ncommit;\n'
    hold = '\nset constraints all immediate;\nselect pg_sleep(3);'
    kode = lambda n: c.raw("select lv.kode || ' ' || v.code from public.loyalti_grooming_voucher lv join public.vouchers v on v.id = lv.voucher_id where lv.customer_id = '%s' order by lv.diterbitkan_at, lv.id limit 1" % cid(n), db)[1].split()
    kartu = lambda n: c.raw("select k.stempel||'/'||k.bebas||'/'||k.tebus_total||' '||(select s.stempel||'/'||s.bebas||'/'||s.tebus_total from clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini()) s where s.customer_id = '%s') from clinic_private.lg_kartu('%s', clinic_private.lg_hari_ini()) k" % (cid(n), cid(n)), db)[1].strip()
    for n, label, first, second, want in (
        (811, 'tebus V1 memegang kunci, struk penopang V2 diubah bersamaan: voucher kedua tidak hilang', lambda: tx(lg._post_doc(811, 12, 'cu-a1', *kode(811)), hold), lambda: sesi(ubah(811, 10, 'cu-a2')), '5/0/1 5/0/1'),
        (812, 'struk penopang V2 sedang diubah, tebus V1 menunggu: sama', lambda: sesi(ubah(812, 10, 'cu-b1'), hold), lambda: tx(lg._post_doc(812, 12, 'cu-b2', *kode(812))), '5/0/1 5/0/1'),
        (813, 'struk sisa lama sedang diubah, tebus V1 menunggu: sisa tetap tertutup', lambda: sesi(ubah(813, 11, 'cu-c1'), hold), lambda: tx(lg._post_doc(813, 12, 'cu-c2', *kode(813))), '5/0/1 5/0/1'),
        (814, 'tebus V1 memegang kunci, struk sisa lama diubah bersamaan: sisa tetap tertutup', lambda: tx(lg._post_doc(814, 12, 'cu-d1', *kode(814)), hold), lambda: sesi(ubah(814, 8, 'cu-d2')), '0/0/1 0/0/1')):
        o1, o2 = lg._two(c, db, first(), second()); gab = o1 + o2; nu = c.raw("select count(*) from public.sale_edits e join public.sales s on s.id = e.new_sale_id where s.customer_id = '%s'" % cid(n), db)[1].strip(); got = kartu(n)
        out_l.append(('CONC %s (%s)' % (label, want), got == want and nu == '1' and 'ERR' not in gab, got + ' ubah=' + nu + ' ' + (gab[-200:].replace('\n', ' ') if 'ERR' in gab else '')))
    c.raw('drop database if exists %s with (force)' % db)
    return out_l


def run_conc(c, a):
    for r in conc_core(c, cand_text()): check(*r)
    for r in ubah_core(c, cand_text()): check(*r)
    for r in lg.race_core(c, cand_text()): check(r[0], r[1], r[2])   # balapan lama (dua kasir satu kode, void, batal, deadlock) pada skema berkandidat


# Data mirip produksi: 901 = kasus nyata Amy (voucher kedua terbit dari 3 sisa lama + 2 stempel baru, 1 stempel baru bebas); 902 = hanya sisa bebas; 903 = kontrol tanpa sisa;
# 904 = voucher kedua SAH (terbit sebelum tebus) yang tidak boleh disentuh, ditambah 1 sisa bebas; 905-907 = tebus impor (906: sisa menopang voucher aktif, 907: tanpa sisa).
# 908 = petshop: tiga sisa + satu baru; sesudah tebus, dua struk lama dan struk gratisnya "Ubah transaksi" (id struk baru, dicatat sesudah tebus) -> nota asal harus ditelusuri lewat sale_edits.
CLEAN_FIX = r"""
create function pg_temp.g(c int, a int, b int) returns void language plpgsql as $$ declare k int; begin for k in a..b loop perform pg_temp.tpk(2, c, k, 'cl-' || c || '-' || k, 60000, 0, jsonb_build_array(pg_temp.ln(1, 60000))); perform pg_temp.komit(); end loop; end $$;
create function pg_temp.imp(c int, n int) returns void language sql as $$
  insert into public.loyalti_grooming_event(customer_id, sumber, unit_ke, tanggal, waktu, jenis, kunci_impor) select pg_temp.cid(c), 'impor', 1, current_date - 60 + k, (current_date - 60 + k)::timestamptz, 'stempel', 'cl-imp-' || c || '-' || k from generate_series(1, n) k;
  insert into public.loyalti_grooming_event(customer_id, sumber, unit_ke, tanggal, waktu, jenis, kunci_impor) values (pg_temp.cid(c), 'impor', 1, current_date - 40, (current_date - 40)::timestamptz, 'tebus', 'cl-imp-t-' || c) $$;
do $S$
declare c int; r text;
begin
  foreach c in array array[901, 902, 903, 904, 905, 906, 907] loop perform pg_temp.cust(c); end loop;
  perform pg_temp.g(901, 1, 8);  perform pg_temp.tebus(2, 901, 9, 'cl-t901', pg_temp.kode(901)); perform pg_temp.komit(); perform pg_temp.g(901, 10, 12);
  perform pg_temp.g(902, 1, 8);  perform pg_temp.tebus(2, 902, 9, 'cl-t902', pg_temp.kode(902)); perform pg_temp.komit(); perform pg_temp.g(902, 10, 10);
  perform pg_temp.g(903, 1, 5);  perform pg_temp.tebus(2, 903, 9, 'cl-t903', pg_temp.kode(903)); perform pg_temp.komit(); perform pg_temp.g(903, 10, 11);
  perform pg_temp.g(904, 1, 11); perform pg_temp.tebus(2, 904, 12, 'cl-t904', pg_temp.kode(904, 1)); perform pg_temp.komit(); perform pg_temp.g(904, 13, 13);
  perform pg_temp.imp(905, 6); perform pg_temp.g(905, 1, 1); perform pg_temp.imp(906, 7); perform pg_temp.g(906, 1, 5); perform pg_temp.imp(907, 5); perform pg_temp.g(907, 1, 1);
  perform pg_temp.cust(908); perform pg_temp.g5pk(908, 8); r := pg_temp.jual_kode('cl-t908', 908, jsonb_build_array(pg_temp.sl2(1, 60000)), 60000, pg_temp.kode(908)) || pg_temp.jual('cl-908-baru', 908)
    || pg_temp.ubah(pg_temp.srk('g5pk-908-7'), 'cl-u1', 0, pg_temp.psatu()) || pg_temp.ubah(pg_temp.srk('cl-t908'), 'cl-u2', 60000, pg_temp.psatu()) || pg_temp.ubah(pg_temp.srk('g5pk-908-8'), 'cl-u3', 0, pg_temp.psatu()) || pg_temp.ubah(pg_temp.srk('g5pk-908-8'), 'cl-u4', 0, pg_temp.psatu());
  if r <> 'okokokokokok' then raise exception '908: %', r; end if;
end $S$;
"""


def run_cleanup(c, a):
    sp = importlib.util.spec_from_file_location('lgbersih', ROOT / 'scripts/lg-reset-pembersihan.py'); bersih = importlib.util.module_from_spec(sp); sp.loader.exec_module(bersih)
    e2e = lg.E2E.read_text(); prefix = e2e[:e2e.index('do $x1$')].replace('begin;\n', '', 1)
    c.clone(nm('cl0'))                                      # aturan LAMA: tebus tanpa penanda, seperti data produksi hari ini
    kt_ = KOREKSI.read_text(); alat = kt_[kt_.index('-- ═════════════ K10. '):kt_.index('do $k10$')]   # pembantu RPC petshop
    rc, out, err = c.raw(prefix + alat + CLEAN_FIX, nm('cl0'))
    check('CLEAN persiapan data dengan aturan lama (posting nyata)', rc == 0, err[-300:])
    cid = lambda n: 'fd550000-0000-4000-8000-%012d' % n
    kartu = lambda db: c.raw("select string_agg(right(x.c::text, 3) || '=' || k.stempel||'/'||k.bebas||'/'||k.tebus_total || (case when s.stempel||'/'||s.bebas = k.stempel||'/'||k.bebas then '' else ' SEGMEN BEDA' end), ' ' order by x.c) from (select distinct customer_id c from public.loyalti_grooming_event) x cross join lateral clinic_private.lg_kartu(x.c, clinic_private.lg_hari_ini()) k join clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini()) s on s.customer_id = x.c", nm(db))[1].strip()
    IMP = ' 905=2/2/1 906=7/2/1 907=1/1/1 908=4/4/1'; IMPJ = IMP.replace('908=4/4/1', '908=1/1/1')
    awal = kartu('cl0')
    check('CLEAN fixture sebelum: 901 punya voucher kedua dari sisa lama, 902 sisa bebas, 903 tanpa sisa, 904 voucher kedua sah, 905-907 tebus impor, 908 petshop dengan struk diubah', awal == '901=6/1/1 902=4/4/1 903=2/2/1 904=7/2/1' + IMP, awal)
    q = lambda db, sql: json.loads(c.raw(sql, nm(db))[1].strip() or 'null')
    owner = 'fc100000-0000-4000-8000-000000000001'
    # 'baru' = voucher yang diterbitkan sesudah titik ini; total voucher dan yang batal
    nv = lambda db: c.raw("select count(*) || ' ' || count(*) filter (where status = 'batal') from public.loyalti_grooming_voucher", nm(db))[1].strip()
    hidup = lambda db, n: c.raw("select count(*) from public.loyalti_grooming_voucher lv where lv.customer_id = '%s' and lv.status = 'aktif' and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))" % cid(n), nm(db))[1].strip()
    buka = lambda db, ns=(901, 902, 903, 904, 905, 906, 907, 908): c.raw('begin;' + lg.CLAIMS_OWNER + ''.join("select public.loyalti_grooming_status('%s');" % cid(n) for n in ns) + 'commit;', nm(db))
    owner_sql = lambda db, isi: c.raw('begin;' + lg.CLAIMS_OWNER + isi + 'commit;', nm(db))
    plan0 = q('cl0', bersih.plan_sql(False))
    p0 = {x['c'][-3:]: x for x in plan0}; kode2 = p0['901']['v2'][0]['kode']
    # Pertanyaan pemilik: apa yang terjadi bila voucher kedua dibatalkan SEBELUM migrasi / tanpa penanda?
    batalkan = "select public.loyalti_grooming_batalkan('%s', 'uji batal mendahului pembersihan', 'uji-batal-dulu-0001');" % kode2
    for db, label, pasang in (('clx', 'SEBELUM migrasi terpasang', False), ('cly', 'sesudah migrasi tetapi TANPA berkas pembersihan', True)):
        c.clone(nm(db), nm('cl0'))
        if pasang: c.apply(nm(db), cand_text())
        rc, out, err = owner_sql(db, batalkan); sebelum = hidup(db, 901); buka(db, (901,))
        lama = c.raw("select count(*) from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_event e on e.id = s.event_id join public.loyalti_grooming_event t on t.customer_id = e.customer_id and t.jenis = 'tebus' where e.customer_id = '%s' and s.aktif and e.created_at < t.created_at and s.voucher_id <> t.voucher_id" % cid(901), nm(db))[1].strip()
        check('CLEAN FAKTA: voucher kedua dibatalkan %s -> layar dibuka sekali saja langsung menerbitkan kode PENGGANTI dari stempel lama (3 stempel lama terikat lagi)' % label, rc == 0 and sebelum == '0' and hidup(db, 901) == '1' and lama == '3', '%s->%s lama=%s %s' % (sebelum, hidup(db, 901), lama, err[-200:]))
    c.clone(nm('cl1'), nm('cl0')); c.apply(nm('cl1'), cand_text())
    check('CLEAN migrasi saja tidak mengubah kartu lama', kartu('cl1') == awal, kartu('cl1'))
    plan = q('cl1', bersih.plan_sql(True)); p = {x['c'][-3:]: x for x in plan}
    check('CLEAN daftar sebelum migrasi = sesudah migrasi; tepat 901, 902, 904, 908 (903 dan tebus impor tidak ikut)', plan == plan0 and sorted(p) == ['901', '902', '904', '908'], sorted(p))
    check('CLEAN isi daftar: 901 menutup 3 dan membatalkan 1 voucher (3/3/1); 902 menutup 3 (1/1/1); 904 menutup 1 tanpa menyentuh voucher keduanya (6/1/1); 908 menutup 3 walau struknya sudah diubah sesudah tebus (1/1/1)',
          [(len(p[k]['tutup']), len(p[k]['v2']), p[k]['jadi']) for k in ('901', '902', '904', '908')] == [(3, 1, '3/3/1'), (3, 0, '1/1/1'), (1, 0, '6/1/1'), (3, 0, '1/1/1')], json.dumps(plan)[:300])
    f = bersih.render(plan)
    isi = lambda t, uid=owner: t.replace('v_owner constant uuid := null;', "v_owner constant uuid := '%s';" % uid)
    check('CLEAN paket berisi tepat empat berkas varian B; tidak ada varian lain', sorted(f) == ['APPLY-B.sql', 'BACKUP.sql', 'READBACK-B.sql', 'ROLLBACK-B.sql'] and f['APPLY-B.sql'].count('v_owner constant uuid := null;') == 1, sorted(f))
    rc, out, err = c.raw(f['BACKUP.sql'], nm('cl1')); check('CLEAN BACKUP.sql berjalan dan memuat 4 kartu', rc == 0 and len(json.loads(out)['kartu']) == 4, err[-200:])
    rc, out, err = c.raw(isi(f['APPLY-B.sql']), nm('cl0')); check('CLEAN APPLY-B sebelum migrasi ditolak (LG_BERSIH_PRASYARAT), voucher tetap', 'LG_BERSIH_PRASYARAT' in err and kartu('cl0') == awal and hidup('cl0', 901) == '1', err[:160])
    c.clone(nm('clb'), nm('cl1')); v0 = nv('clb'); JADI = '901=3/3/1 902=1/1/1 903=2/2/1 904=6/1/1' + IMPJ
    lulus = lambda db, nilai: (lambda r: r[0] == 0 and len(r[1].split()) == 4 and all(l.endswith('|' + nilai) for l in r[1].split()))(c.raw(f['READBACK-B.sql'], nm(db)))
    check('CLEAN READBACK-B sebelum APPLY: false', lulus('clb', 'f'))
    rc, out, err = c.raw(f['APPLY-B.sql'], nm('clb')); check('CLEAN B tanpa id Owner: ditolak (LG_BERSIH_OWNER)', 'LG_BERSIH_OWNER' in err and kartu('clb') == awal, err[:160])
    rc, out, err = c.raw(isi(f['APPLY-B.sql'], owner[:-1] + '2'), nm('clb')); check('CLEAN B dengan id STAFF: ditolak (LG_BERSIH_OWNER)', 'LG_BERSIH_OWNER' in err and kartu('clb') == awal, err[:160])
    rc, out, err = c.raw(isi(f['APPLY-B.sql']), nm('clb')); v1 = '%s %d' % (v0.split()[0], int(v0.split()[1]) + 1)
    check('CLEAN B: 901 (Amy) menjadi 3 dari 5 tanpa voucher; voucher kedua batal lewat fungsi resmi atas nama Owner; voucher sah 904 utuh; tebus impor tidak tersentuh', rc == 0 and kartu('clb') == JADI and nv('clb') == v1 and hidup('clb', 901) == '0' and hidup('clb', 904) == '1'
          and c.raw("select count(*) from public.loyalti_grooming_audit where aksi = 'batal_voucher' and actor = '%s'" % owner, nm('clb'))[1].strip() == '1', kartu('clb') + ' ' + nv('clb') + err[-200:])
    st = json.loads(c.raw('begin;' + lg.CLAIMS_OWNER + "select '@' || public.loyalti_grooming_status('%s')::text;commit;" % cid(901), nm('clb'))[1].split('@', 1)[1].strip())
    check('CLEAN B: layar Amy (RPC status): bebas 3, menuju voucher 2 lagi, tidak berhak, daftar voucher kosong', (st['bebas'], st['menuju_voucher'], st['berhak'], st['voucher']) == (3, 2, False, []), json.dumps(st)[:200])
    for _ in range(3): buka('clb')
    c.raw('begin;' + lg.CLAIMS_OWNER + "select set_config('role','authenticated',true); select public.loyalti_grooming_sinkron_massal(100);commit;", nm('clb'))
    check('CLEAN B: layar dibuka tiga kali + sinkron massal: kartu tetap, TIDAK ada voucher terbit lagi', kartu('clb') == JADI and nv('clb') == v1, kartu('clb') + ' ' + nv('clb'))
    check('CLEAN READBACK-B sesudah sinkron: semua_lulus true (4 baris)', lulus('clb', 't'))
    rc, out, err = c.raw(isi(f['APPLY-B.sql']), nm('clb')); check('CLEAN B dijalankan dua kali: ditolak (LG_BERSIH_BERUBAH), kartu dan voucher tetap', 'LG_BERSIH_BERUBAH' in err and kartu('clb') == JADI and nv('clb') == v1, err[:160])
    # sesudah B, nota lama Amy dikoreksi / diterbitkan ulang / nota gratisnya diterbitkan ulang: tetap 3 dari 5
    c.clone(nm('clk'), nm('clb')); dok = lambda k, db='clk': c.raw("select id from public.invoices where visit_id = 'fd570000-0000-4000-8000-%012d' and voided_at is null" % (90100 + k), nm(db))[1].strip()
    galat = ''
    for isi_ in ("select public.clinic_cancel_invoice_receipt('%s','clk-batal-0001','uji batal penerimaan',current_date);" % dok(7), "select public.clinic_receive_invoice_payment('%s',current_date,60000,'Tunai','110003',null,'clk-bayar-0001');" % dok(7),
                 "select public.clinic_void_reissue_invoice('%s','clk-ulang-0001','uji terbit ulang');" % dok(8), "select public.clinic_void_reissue_invoice('%s','clk-ulang-0002','uji terbit ulang');" % dok(10)):
        rc, o, e = owner_sql('clk', isi_); galat += e if rc else ''; buka('clk', (901,))
    check('CLEAN B lalu dua nota lama dan satu nota baru Amy dibayar ulang / diterbitkan ulang: tetap 3 dari 5, tanpa voucher', not galat and kartu('clk') == JADI and nv('clk') == v1, kartu('clk') + ' ' + nv('clk') + galat[-200:])
    # rantai di berkas pembersihan (ditulis sendiri) harus sama persis dengan fungsi migrasi untuk SETIAP dokumen, dan mencakup dua jalur
    akar = c.raw("select count(*) || ' ' || count(*) filter (where x.a is distinct from clinic_private.lg_akar_dok(x.d)) || ' ' || (count(*) filter (where x.a <> x.d and x.k) > 0) || ' ' || (count(*) filter (where x.a <> x.d and not x.k) > 0) from (select d.id as d, d.k, "
                 + bersih.AKAR % 'd.id' + " as a from (select id, true as k from public.invoices union all select id, false from public.sales) d) x", nm('clk'))[1].strip().split()
    check('CLEAN nota asal di berkas pembersihan = lg_akar_dok untuk semua nota dan struk (termasuk terbit ulang dan ubah transaksi)', len(akar) == 4 and int(akar[0]) > 50 and akar[1:] == ['0', 'true', 'true'], akar)
    rc, o, e = c.raw('begin;set local check_function_bodies = off;' + prefix.split('-- ── fixture ──')[0] + ''.join(l + '\n' for l in prefix.splitlines() if l.startswith('create function pg_temp.komit(')) + alat + "select pg_temp.ubah(pg_temp.srk('g5pk-908-' || k), 'clk-u' || k, 0, pg_temp.psatu()) from generate_series(6, 8) k; commit;", nm('clk')); buka('clk', (908,))
    check('CLEAN B lalu tiga struk lama petshop diubah lagi: tetap 1 dari 5', rc == 0 and o.split().count('ok') == 3 and '908=1/1/1' in kartu('clk'), kartu('clk') + o[-200:] + e[-200:])
    rc, o, e = c.raw('begin;' + lg.CLAIMS_STAFF + lg._post_doc(901, 21, 'cl-z1') + 'commit;begin;' + lg.CLAIMS_STAFF + lg._post_doc(901, 22, 'cl-z2') + 'commit;', nm('clk'))
    check('CLEAN B lalu dua grooming berbayar lagi: voucher terbit tepat satu, dari lima stempel sesudah tebus', rc == 0 and hidup('clk', 901) == '1' and '901=5/0/1' in kartu('clk'), kartu('clk') + e[-200:])
    # data berubah sejak daftar dibuat / kasus terlewat / voucher sedang dipakai
    c.clone(nm('clc'), nm('cl1'))
    rc, out, err = c.raw(isi(bersih.render([p['902']])['APPLY-B.sql']), nm('clc')); check('CLEAN daftar tidak lengkap: ditolak (LG_BERSIH_KURANG) dan tidak ada yang tertulis', 'LG_BERSIH_KURANG' in err and kartu('clc') == awal, err[:160])
    ubah = json.loads(json.dumps(plan)); ubah[1]['kolam'] = ubah[1]['kolam'][1:]; rc, out, err = c.raw(isi(bersih.render(ubah)['APPLY-B.sql']), nm('clc')); check('CLEAN kartu berubah sejak daftar dibuat: ditolak (LG_BERSIH_BERUBAH), voucher Amy ikut tidak jadi dibatalkan', 'LG_BERSIH_BERUBAH' in err and kartu('clc') == awal and nv('clc') == v0, err[:160])
    ubah = json.loads(json.dumps(plan)); ubah[0]['jadi'] = '2/2/1'; rc, out, err = c.raw(isi(bersih.render(ubah)['APPLY-B.sql']), nm('clc')); check('CLEAN hasil tidak sesuai daftar: ditolak (LG_BERSIH_HASIL), tidak ada yang tertulis', 'LG_BERSIH_HASIL' in err and kartu('clc') == awal and nv('clc') == v0, err[:160])
    rw = c.raw("select v.code from public.loyalti_grooming_voucher lv join public.vouchers v on v.id = lv.voucher_id where lv.kode = '%s'" % kode2, nm('clc'))[1].strip()
    c.raw('begin;' + lg.CLAIMS_STAFF + lg._post_doc(901, 23, 'cl-pakai', kode2, rw) + 'commit;', nm('clc')); rc, out, err = c.raw(isi(f['APPLY-B.sql']), nm('clc'))
    check('CLEAN voucher kedua keburu ditebus pelanggan: B ditolak (LG_BERSIH_BERUBAH), voucher tidak dibatalkan', 'LG_BERSIH_BERUBAH' in err and nv('clc') == v0, err[:160])
    # rollback
    rc, out, err = c.raw(f['ROLLBACK-B.sql'], nm('clb')); segera = kartu('clb'); buka('clb')
    check('CLEAN ROLLBACK-B: penanda hilang, stempel lama kembali (901 6/6), kode lama tetap batal; sinkron menerbitkan SATU kode pengganti (901 6/1); penanda kembali terkunci', rc == 0 and segera == awal.replace('901=6/1/1', '901=6/6/1') and kartu('clb') == awal
          and nv('clb') == '%d %s' % (int(v1.split()[0]) + 1, v1.split()[1]) and c.raw("select tgenabled::text || ' ' || (select count(*)::text from public.loyalti_grooming_reset) from pg_trigger where tgname = 'lg_reset_jejak'", nm('clb'))[1].strip() == 'O 0', segera + ' | ' + kartu('clb') + ' ' + nv('clb') + err[-200:])
    rc, out, err = c.raw(f['ROLLBACK-B.sql'], nm('clb')); check('CLEAN ROLLBACK-B dua kali: ditolak (LG_BERSIH_ROLLBACK)', 'LG_BERSIH_ROLLBACK' in err, err[:160])
    # OPSIONAL impor: berkas terpisah
    for db, label in (('cl0', 'tanpa migrasi'), ('cl1', 'dengan migrasi')):
        c.clone(nm('cli'), nm(db)); pi = q('cli', bersih.PLAN_IMPOR); g = bersih.render_impor(pi)
        rc, out, err = c.raw(g['OPSIONAL-IMPOR-APPLY.sql'], nm('cli'))
        buka('cli')
        check('CLEAN OPSIONAL IMPOR (%s): hanya sisa bebas 905 tertutup (1/1/1); 906 (sisa menopang voucher aktif) dan pelanggan lain tidak berubah; tidak ada voucher berubah' % label, rc == 0 and [(x['c'][-3:], len(x['tutup']), x['terikat']) for x in pi] == [('905', 1, 0), ('906', 0, 2)]
              and kartu('cli') == awal.replace('905=2/2/1', '905=1/1/1') and nv('cli') == v0, json.dumps(pi)[:200] + kartu('cli') + err[-200:])
        rc, out, err = c.raw(g['OPSIONAL-IMPOR-READBACK.sql'], nm('cli')); check('CLEAN OPSIONAL IMPOR (%s) READBACK true' % label, rc == 0 and len(out.split()) == 2 and all(l.endswith('|t') for l in out.split()), out + err[-160:])
        rc, out, err = c.raw(g['OPSIONAL-IMPOR-APPLY.sql'], nm('cli')); check('CLEAN OPSIONAL IMPOR (%s) dua kali: ditolak' % label, 'LG_IMPOR_BERUBAH' in err, err[:160])
        rc, out, err = c.raw(g['OPSIONAL-IMPOR-ROLLBACK.sql'], nm('cli')); check('CLEAN OPSIONAL IMPOR (%s) ROLLBACK: kartu persis semula' % label, rc == 0 and kartu('cli') == awal, kartu('cli') + err[-160:])


SPEED_FIX = r"""
set session_replication_role = replica;
create temp table u as select ('5eed0000-0000-4000-8000-' || lpad(c::text, 12, '0'))::uuid as cid, c, case when c <= 300 then 14 else 2 end as n from generate_series(1, 1500) c;
insert into customers(id, name, phone) select cid, 'SPEED ' || c, '0899' || lpad(c::text, 7, '0') from u;
insert into pets(id, customer_id, name) select cid, cid, 'P' from u;
create temp table d as select u.cid, u.c, k, gen_random_uuid() as vis, gen_random_uuid() as inv, gen_random_uuid() as it, now() - interval '100 days' + k * interval '3 days' + u.c * interval '1 second' as w from u, generate_series(1, u.n) k;
insert into visits(id, branch_id, customer_id, pet_id) select vis, 'b0000000-0000-0000-0000-000000000001', cid, cid from d;
insert into invoices(id, visit_id, invoice_no, subtotal, discount, tax, total, paid_status, paid_at, created_at) select inv, vis, 'SPD-' || c || '-' || k, 60000, 0, 0, 60000, 'Lunas', w, w from d;
insert into invoice_items(id, invoice_id, deskripsi, qty, harga, jenis, item_id) select it, inv, 'G', 1, 60000, 'jasa', 'e0000000-0000-0000-0000-000000000001' from d;
insert into sales(id, branch_id, customer_id, no_struk, subtotal, total, metode_bayar, bayar, payments_finalized_at, created_at)
  select gen_random_uuid(), 'b0000000-0000-0000-0000-000000000001', u.cid, 'SPS-' || u.c || '-' || k, 50000, 50000, 'Tunai', 50000, now() - k * interval '1 day', now() - k * interval '1 day' from u, generate_series(1, 20) k;   -- 30 ribu struk petshop tanpa grooming
"""


def run_speed(c, a):
    """Data sebesar produksi (1500 pemilik, 6600 nota klinik, 30 ribu struk petshop); 300 pemilik masing-masing menebus sekali = 300 penanda (produksi sekarang: 10 tebus)."""
    c.clone(nm('sp0')); pre = prelude()
    probe = lambda db, sql: float(re.search(r'Execution Time: ([0-9.]+)', c.raw("set timezone='Asia/Jakarta'; explain analyze " + sql, nm(db))[1]).group(1))
    rc, o, e = c.raw(pre + "update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';\nupdate public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 30000, ambang = 6, kedaluwarsa_hari = 180, tanggal_mulai = '2026-01-01', item_hitung = array['e0000000-0000-0000-0000-000000000001']::uuid[], item_gratis = array['e0000000-0000-0000-0000-000000000001']::uuid[];\n" + SPEED_FIX
                     + "set session_replication_role = origin;\ncommit;\nanalyze;\ndo $s$ declare r record; begin for r in select cid from u order by c loop perform clinic_private.lg_sinkron(r.cid); end loop; end $s$;\nanalyze;", nm('sp0'))
    check('SPEED persiapan data', rc == 0, e[-300:])
    c.clone(nm('sp1'), nm('sp0')); c.apply(nm('sp1'), cand_text())
    TB = """do $t$ declare r record; v uuid; begin for r in select distinct on (lv.customer_id) lv.customer_id as cid, lv.id as vid from public.loyalti_grooming_voucher lv order by lv.customer_id, lv.diterbitkan_at loop
      v := gen_random_uuid(); perform set_config('session_replication_role', 'replica', true);
      insert into visits(id, branch_id, customer_id, pet_id) values (v, 'b0000000-0000-0000-0000-000000000001', r.cid, r.cid);
      insert into invoices(id, visit_id, invoice_no, subtotal, discount, tax, total, paid_status, paid_at) values (v, v, 'SPT-' || left(v::text, 14), 60000, 60000, 0, 0, 'Lunas', now());
      insert into invoice_items(id, invoice_id, deskripsi, qty, harga, jenis, item_id) values (v, v, 'G', 1, 60000, 'jasa', 'e0000000-0000-0000-0000-000000000001'); perform set_config('session_replication_role', 'origin', true);
      insert into public.loyalti_grooming_event(customer_id, sumber, dokumen_id, baris_id, tanggal, waktu, jenis, voucher_id, harga, nilai_gratis) values (r.cid, 'klinik', v, v, current_date, now(), 'tebus', r.vid, 60000, 60000); end loop; end $t$; analyze;"""
    for db in ('sp0', 'sp1'): rc, o, e = c.raw(TB, nm(db)); assert rc == 0, e[-400:]
    n = c.raw("select count(*) || ' ' || sum(jsonb_array_length(nota)) from public.loyalti_grooming_reset", nm('sp1'))[1].strip()
    seg = "select count(*) from clinic_private.lg_segmen_kartu(clinic_private.lg_hari_ini())"; satu = "select * from clinic_private.lg_kartu('5eed0000-0000-4000-8000-%012d', clinic_private.lg_hari_ini())"
    t = {k: [min(probe(db, sql) for _ in range(3)) for db in ('sp0', 'sp1')] for k, sql in (('layar Segmen (semua pemilik)', seg), ('satu kartu ber-tebus', satu % 7), ('satu kartu tanpa tebus', satu % 900))}
    det = '; '.join('%s: %.0f -> %.0f ms' % (k, *v) for k, v in t.items())
    check('SPEED 300 penanda (%s isi): tambahan waktu kecil (Segmen <= 1,5x + 300 ms, satu kartu <= +60 ms)' % n, n.startswith('300 ') and all(b <= a_ * 1.5 + 300 if 'Segmen' in k else b <= a_ + 60 for k, (a_, b) in t.items()), det)


PRE_CHECK = '-- ───────────────────────── 4. Pemeriksaan pemasangan ─────────────────────────'
# (kode nama, teks lama, teks baru): jangkar harus muncul PERSIS sekali.
M = [
    ('M01 potret tidak ditulis', "  insert into public.loyalti_grooming_reset(customer_id, voucher_id, akar_dok", "  if true then return null; end if;\n  insert into public.loyalti_grooming_reset(customer_id, voucher_id, akar_dok"),
    ('M02 kolam mengabaikan penutupan', 'x where not exists (select 1 from tutup where tutup.id = x.id) order by', 'x where not exists (select 1 from tutup where tutup.id = x.id and false) order by'),
    ('M03 segmen mengabaikan penutupan', 'and not exists (select 1 from tutup where tutup.id = ev.id)\n$b$', 'and not exists (select 1 from tutup where tutup.id = ev.id and false)\n$b$'),
    ('M04 stempel virtual nota tertutup ikut dihitung', 'where t.akar is null or r.urut <= t.sisa', 'where true'),
    ('M05 stempel virtual nota tertutup selalu dibuang (jatah diabaikan)', 'where t.akar is null or r.urut <= t.sisa', 'where t.akar is null'),
    ('M06 sisa jatah virtual tidak dikurangi stempel yang sudah tercatat', 'greatest(j.n - count(r.id), 0)::integer', 'j.n'),
    ('M07 kunci = nota sendiri, bukan nota asal (terbit ulang memutus rantai)', "where i.id = r.id and i.reissued_from is not null\n", "where i.id = r.id and false\n"),
    ('M08 rantai terbit ulang hanya satu lapis', 'r.d < 50)', 'r.d < 1)'),
    ('M09 penutupan berhenti saat penerimaan nota gratis dibatalkan', 'and exists (select 1 from clinic_private.lg_dok_hidup(z.akar_dok))', 'and exists (select 1 from clinic_private.lg_dok_hidup(z.akar_dok) h where h.lunas)'),
    ('M10 penutupan tidak pernah dilepas walau nota gratis di-void', 'and exists (select 1 from clinic_private.lg_dok_hidup(z.akar_dok))', 'and true'),
    ('M11 nota void masih dianggap hidup (klinik)', "and i.voided_at is null and clinic_private.lg_akar_dok(i.id) = p_akar", "and clinic_private.lg_akar_dok(i.id) = p_akar"),
    ('M12 struk petshop void masih dianggap hidup', "   where s.voided_at is null and s.id in (", "   where s.id in ("),
    ('M13 struk petshop tidak dikenali (penutupan petshop mati)', "   where s.voided_at is null and s.id in (", "   where false and s.id in ("),
    ('M14 penanda hanya untuk klinik (petshop tidak menulis)', "when (new.jenis = 'tebus' and new.voucher_id is not null", "when (new.sumber = 'klinik' and new.jenis = 'tebus' and new.voucher_id is not null"),
    ('M16 jatah: voucher aktif tidak dijaga', "or (s.status = 'aktif' and not bool_or(s.mati))", "or (s.status = 'aktif' and false)"),
    ('M17 jatah: voucher aktif dengan nota void tetap dijaga', "or (s.status = 'aktif' and not bool_or(s.mati))", "or (s.status = 'aktif')"),
    ('M18 jatah: voucher yang gugur sementara tidak dijaga', "s.batal_alasan = 'stempel_gugur' and not bool_or(s.mati)", "s.batal_alasan = 'stempel_gugur' and false"),
    ('M19 jatah: voucher gugur dengan nota void tetap dijaga', "s.batal_alasan = 'stempel_gugur' and not bool_or(s.mati)", "s.batal_alasan = 'stempel_gugur'"),
    ('M20 jatah: voucher yang dibatalkan Owner tetap dijaga', "s.status = 'batal' and s.batal_alasan = 'stempel_gugur' and not bool_or(s.mati)\n            and bool_or(exists (select 1 from clinic_private.lg_dok_hidup(s.a) h where not h.lunas))", "s.status = 'batal' and not bool_or(s.mati)"),
    ('M21 jatah: voucher gugur yang sudah diganti dihitung ganda', "and not bool_or(exists (select 1 from public.loyalti_grooming_voucher_stempel y where y.event_id = s.event_id and y.aktif))", ""),
    ('M22 jatah: voucher lain yang sudah ditebus tidak dicatat', "having exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = s.v and t.jenis = 'tebus' and clinic_private.lg_sah(t))\n        or", "having"),
    ('M23 jatah voucher yang sudah terpakai masih dibagikan', "and x.v not in (select p.voucher_id from p)", ""),
    ('M24 stempel terikat tidak didahulukan', "order by e.terikat desc, e.created_at, e.id) as urut", "order by e.terikat, e.created_at desc, e.id) as urut"),
    ('M25 stempel voucher terpakai memakan jatah', "\n       and not exists (select 1 from public.loyalti_grooming_voucher_stempel s join p on p.voucher_id = s.voucher_id where s.event_id = ev.id)", ""),
    ('M26 nota penebus sendiri ikut ditutup (hewan kedua hilang)', "where q.a <> p_akar and q.a in", "where q.a in"),
    ('M27 jatah nota = yang terbesar dari semua tebus', "min(m.n)::integer as n", "max(m.n)::integer as n"),
    ('M28 batas waktu pembersihan diabaikan (stempel baru ikut tertutup)', "(p_batas is null or e.created_at <= p_batas)", "true"),
    ('M29 tebus lama yang dikoreksi mendapat penanda baru', "= v_akar) then return null; end if;", "= v_akar and exists (select 1 from public.loyalti_grooming_reset z where z.voucher_id = t.voucher_id)) then return null; end if;"),
    ('M30 refund baris penopang tidak dianggap gugur permanen', "or exists (select 1 from public.clinic_refund_items ri where ri.invoice_item_id = e.baris_id)", ""),
    ('M31 retur petshop penopang tidak dianggap gugur permanen', "    or exists (select 1 from public.sales_return_items r join public.sales_returns sr on sr.id = r.return_id where r.source_line_id = e.baris_id and sr.voided_at is null)\n    or not", "    or not"),
    ('M32 penanda dapat dihapus', 'create trigger lg_reset_jejak before update or delete on', 'create trigger lg_reset_jejak before update on'),
    ('M33 penanda dapat diubah', 'create trigger lg_reset_jejak before update or delete on', 'create trigger lg_reset_jejak before delete on'),
    ('M34 klien dapat membaca tabel penanda (pemeriksaan pasang dilewati)', PRE_CHECK, 'grant select on public.loyalti_grooming_reset to authenticated;\n/*3*/'),
    ('M35 RLS mati (pemeriksaan pasang dilewati)', PRE_CHECK, 'alter table public.loyalti_grooming_reset disable row level security;\n/*3*/'),
    ('M36 kebijakan pagar Admin Online tidak dibuat', 'create policy admin_online_fence_r on public.loyalti_grooming_reset as restrictive for select to authenticated using (not (select admin_online_private.is_admin_online()));', ''),
    ('M37 fungsi yang ditambal terbuka untuk klien (pemeriksaan pasang dilewati)', PRE_CHECK, 'grant execute on function clinic_private.lg_kolam(uuid, date) to authenticated;\n/*3*/'),
    ('M38 fungsi baru terbuka untuk klien (pemeriksaan pasang dilewati)', PRE_CHECK, 'grant execute on function clinic_private.lg_tutup(uuid) to authenticated;\n/*3*/'),
    ('M40 ubah transaksi petshop: struk pengganti tidak dikenali sebagai struk asalnya', "se.new_sale_id = r.id) q", "se.new_sale_id = r.id and false) q"),
    ('M41 ubah transaksi petshop: struk pengganti dianggap tidak hidup', "se.old_sale_id = g.id where g.d < 50)", "se.old_sale_id = g.id where false)"),
    ('M42 rantai ubah transaksi maju hanya satu lapis', "se.old_sale_id = g.id where g.d < 50)", "se.old_sale_id = g.id where g.d < 1)"),
    ('M43 rantai ubah transaksi mundur hanya satu lapis', "se.new_sale_id = r.id) q", "se.new_sale_id = r.id and r.d < 1) q"),
    ('M39 sebab penanda salah', "'tebus', auth.uid());", "'pembersihan', auth.uid());"),
]

def bunuh(c, db):
    """Asersi PERTAMA yang gagal menghentikan suite; hanya 'FAILFAST <kode>' yang dihitung sebagai mati, galat lain dilaporkan sebagai galat harness."""
    pre = prelude(); pre = lg.failfast(pre) if pre.count(lg.OK_SQL) == 1 else pre
    for text in (pre + SUITE.read_text(), lg.failfast(koreksi_text(False))):
        c.clone(db + '_f', db); rc, out, err = c.raw(text, db + '_f'); c.raw('drop database if exists %s with (force)' % (db + '_f'))
        kena = re.search(r'ERROR:\s+FAILFAST (\S+)', err) or re.search(r'(?m)^FAIL\t(\S+)', out)
        if kena: return kena.group(1)
        if rc: return 'GALAT-HARNESS ' + ([l for l in err.splitlines() if 'ERROR:' in l] or [err])[0][:200]
    return None


def run_mutations(c, a):
    base = cand_text(); only = set((a.only or '').split(',')) - {''}
    muts = []
    for name, old, new in M:
        assert base.count(old) == 1, ('jangkar', name, base.count(old))
        mut = base.replace(old, new)
        if '/*3*/' in new: mut = mut[:mut.index('do $check$')]
        muts.append((name, mut))
    c.clone(nm('mctl')); c.apply(nm('mctl'), base)
    rc, ps, fs, why = run_suite(c, nm('mctl'))
    p2, f2, w2 = run_koreksi(c, nm('mctl'), acak=False)
    check('MUTASI kontrol (kandidat apa adanya): %d + %d lulus, 0 gagal' % (len(ps), len(p2)), rc == 0 and not fs and len(ps) >= MIN_ASSERT and not f2 and not w2 and len(p2) >= MIN_KOREKSI - ACAK_N, why or w2)
    for name, mut in muts:
        if only and name.split(' ')[0] not in only: continue
        db = nm('m_' + name.split(' ')[0].lower()); c.clone(db)
        try: c.apply(db, mut); by = None
        except RuntimeError as ex: by = 'PASANG: ' + str(ex)[:140]
        if by is None: by = bunuh(c, db)
        check('MUTAN %s -> %s' % (name, 'MATI' if by else 'HIDUP'), bool(by) and not by.startswith('GALAT') and not by.startswith('PASANG'), by or 'tidak ada asersi yang gagal')
        c.raw('drop database if exists %s with (force)' % db)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pg-bin', required=True); ap.add_argument('--json'); ap.add_argument('--attach')
    ap.add_argument('--baseline', action='store_true'); ap.add_argument('--digest', action='store_true'); ap.add_argument('--rollback', action='store_true')
    ap.add_argument('--conc', action='store_true'); ap.add_argument('--speed', action='store_true'); ap.add_argument('--cleanup', action='store_true'); ap.add_argument('--neighbours', action='store_true')
    ap.add_argument('--mutations', action='store_true'); ap.add_argument('--only'); ap.add_argument('--tag', default=''); ap.add_argument('--cand-file')
    ap.add_argument('--urutan', action='store_true'); ap.add_argument('--lain'); ap.add_argument('--seeds')
    a = ap.parse_args()
    TAG[0] = a.tag
    if a.cand_file: CAND_OVERRIDE.append(a.cand_file)
    mode = [m for m in ('baseline', 'speed', 'digest', 'rollback', 'conc', 'cleanup', 'neighbours', 'mutations', 'urutan', 'seeds') if getattr(a, m)]
    fn = {'baseline': run_baseline, 'speed': run_speed, 'digest': lambda c, a: run_digest(c, a), 'rollback': lambda c, a: run_rollback(c, a), 'conc': lambda c, a: run_conc(c, a),
          'cleanup': lambda c, a: run_cleanup(c, a), 'neighbours': lambda c, a: run_neighbours(c, a), 'mutations': lambda c, a: run_mutations(c, a), 'urutan': run_urutan, 'seeds': run_seeds}.get(mode[0] if mode else 'green', run_green)
    t0 = time.time()
    with_cluster(a, lambda c: fn(c, a))
    bad = [r for r in RESULTS if r['status'] == 'FAIL']
    print('\n%d PASS, %d FAIL (%.0fs)' % (len(RESULTS) - len(bad), len(bad), time.time() - t0))
    if a.json: Path(a.json).write_text(json.dumps(RESULTS, indent=1, ensure_ascii=False))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
