#!/usr/bin/env python3
"""Naskah Pipeline Follow-up tanpa kewajiban STOP (migrasi *_followup_template_tanpa_stop.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-followup-tanpa-stop-postgres.py --pg-bin DIR [--json out.json] [--baseline | --digest | --rollback | --mutations [--only M01,M02]] [--attach DIR]
  (default)   rantai (semua migrasi sebelum followup_pipeline) + followup_pipeline + kandidat: suite supabase/tests/followup_template_tanpa_stop.sql dan suite lama followup_pipeline.sql (bercabang
              sebelum/sesudah migrasi ini) harus 0 gagal; skenario: naskah yang sudah disunting tidak disentuh, balapan dengan penyuntingan, pemasangan ulang (idempotent), fungsi berubah = gagal tertutup.
  --baseline  rantai + followup_pipeline TANPA kandidat: suite baru harus GAGAL (RED); suite lama harus tetap hijau (tahap lama).
  --digest    'tidak ada yang lain berubah': hanya followup_template_simpan berubah; tabel lain, fungsi STOP, ACL/RLS identik; guard_all()/fence_all() 0/0; hanya 3 tabel followup_* berubah isinya.
  --rollback  ROLLBACK.sql mengembalikan fungsi + naskah; naskah yang disunting sesudah migrasi tidak ditimpa; kandidat dapat dipasang ulang.
  --mutations tiap mutan teks migrasi pada klon harus dibunuh (suite baru + skenario) atau terbukti ekuivalen.
  --attach    pakai klaster dev yang sudah berjalan (DIR = folder soket; database 'postgres' = rantai SEBELUM followup_pipeline).
Heavy: bungkus dengan `flock /opt/data/kamo-heavy-test.lock` (kecuali --attach).
"""
from pathlib import Path
import argparse, importlib.util, json, os, re, subprocess, sys, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = sorted(p.name for p in MIGRATIONS.glob('*_followup_template_tanpa_stop.sql'))[0]
SUITE = ROOT / 'supabase/tests/followup_template_tanpa_stop.sql'
ROLLBACK = ROOT / 'docs/evidence/2026-12-11-followup-tanpa-stop/ROLLBACK.sql'
RESULTS = []
SUF = ' Balas STOP bila tidak ingin menerima pesan.'
OLD_MD5 = '5660163d6b9be3c4d3a8de52501e5a09'

_spec = importlib.util.spec_from_file_location('fupold', ROOT / 'scripts/test-followup-pipeline-postgres.py')
old = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(old)
lg = old.lg


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


def cand_text(): return (MIGRATIONS / CAND).read_text()
def orig_text(): return old.cand_text()
DEFPRIV = old.DEFPRIV


def lit(s): return 'null' if s is None else "'" + s.replace("'", "''") + "'"


def seeds():
    """Naskah bawaan dari berkas followup_pipeline (oracle bebas dari SQL kandidat)."""
    t = orig_text()
    blk = t[t.index('insert into public.followup_template(kode, segmen, judul, teks, catatan) values'):t.index('insert into public.followup_template_riwayat')]
    L = r"('(?:[^']|'')*'|null)"
    rows = re.findall(r'\(\s*' + L + r',\s*' + L + r',\s*' + L + r',\s*' + L + r',\s*' + L + r'\s*\)', blk, re.S)
    un = lambda x: None if x == 'null' else x[1:-1].replace("''", "'")
    out = [dict(kode=un(a), segmen=un(b), judul=un(c), teks_lama=un(d), catatan=un(e)) for a, b, c, d, e in rows]
    for r in out:
        assert r['teks_lama'].endswith(SUF), r['kode']
        r['teks_baru'] = r['teks_lama'][:-len(SUF)]
    assert len(out) == 16, len(out)
    return out


def inject():
    vals = ',\n'.join('(%s, %s, %s, %s, %s, %s)' % tuple(lit(r[k]) for k in ('kode', 'segmen', 'judul', 'catatan', 'teks_lama', 'teks_baru')) for r in seeds())
    return ('create temp table fu_exp(kode text primary key, segmen text, judul text, catatan text, teks_lama text, teks_baru text);\n'
            'insert into fu_exp values\n' + vals + ';\n')


HELP = SUITE.read_text().split('do $a$')[0]
MIN_NEW = 25


def parse(out):
    lines = out.splitlines()
    return [l.split('\t', 1)[1] for l in lines if l.startswith('PASS\t')], [l for l in lines if l.startswith('FAIL\t')]


def run_new_suite(c, db):
    return old.run_suite(c, db, body=inject() + SUITE.read_text())


def run_script(c, db, script):
    """Skrip skenario pada KLON SEGAR; kembalikan (rc, lulus[], gagal[], galat)."""
    sub = db + '_x'
    c.clone(sub, db)
    try: rc, out, err = c.raw(old.prelude() + HELP + inject() + script, sub)
    finally: c.raw('drop database if exists %s with (force)' % sub)
    p, f = parse(out)
    why = (([l for l in err.splitlines() if 'ERROR:' in l] or err.strip().splitlines() or [''])[0][:300] if rc else '')
    return rc, p, f, why


SUMMARY = "\nselect case when ok then 'PASS' else 'FAIL' end || E'\\t' || name || case when ok then '' else E'\\t' || coalesce(info, '') end from pg_temp.res order by n;\nrollback;\n"

EDITED = r"""
do $e1$
declare ed text := 'Halo Kak {nama}, kami dari {cabang}. Naskah ini sudah disunting Admin Umum sebelum migrasi. Balas STOP bila tidak ingin menerima pesan.';
begin
  perform pg_temp.f('admu', 'followup_template_simpan', format('''G2G3'', %L', ed));
  perform pg_temp.f('owner', 'followup_template_simpan', format('''L_BARU'', %L', (select teks_lama from fu_exp where kode = 'L_BARU') || '   '));
end $e1$;
update public.followup_template set aktif = false where kode = 'G4';
update public.followup_template set teks = teks || ' ' where kode = 'C1';
update public.followup_template set teks = replace(teks, 'Halo', 'Hai') where kode = 'V3';
MIGRASI;
do $e2$
declare n integer;
begin
  perform pg_temp.ok('S01 naskah disunting Admin Umum (G2G3) TIDAK disentuh: teks sama, versi 2, riwayat 2 baris, pelaku tetap Admin Umum, tanpa baris audit migrasi',
    (select teks like 'Halo Kak {nama}, kami dari {cabang}. Naskah ini sudah disunting Admin Umum sebelum migrasi. Balas STOP%' and versi = 2 and diubah_oleh = pg_temp.u('admu') from public.followup_template where kode = 'G2G3')
    and (select count(*) from public.followup_template_riwayat where kode = 'G2G3') = 2 and not exists (select 1 from public.followup_audit where rincian ->> 'kode' = 'G2G3' and rincian ->> 'sumber' like 'migrasi %'));
  perform pg_temp.ok('S02 naskah dengan selisih satu spasi di ujung (C1) dan perubahan kata tanpa naik versi (V3) TIDAK disentuh (harus persis naskah bawaan)',
    (select teks = (select teks_lama from fu_exp where kode = 'C1') || ' ' and versi = 1 from public.followup_template where kode = 'C1') and (select count(*) from public.followup_template_riwayat where kode = 'C1') = 1
    and (select teks like 'Hai Kak%' and versi = 1 from public.followup_template where kode = 'V3') and (select count(*) from public.followup_template_riwayat where kode = 'V3') = 1);
  perform pg_temp.ok('S03 L_BARU disimpan ulang dengan teks identik (spasi ujung dipangkas) sebelum migrasi: teks masih persis bawaan -> dimigrasi: v3 tanpa STOP (v1 bawaan, v2 simpan ulang Owner, v3 migrasi)',
    (select teks = (select teks_baru from fu_exp where kode = 'L_BARU') and versi = 3 and diubah_oleh is null from public.followup_template where kode = 'L_BARU')
    and (select count(*) from public.followup_template_riwayat where kode = 'L_BARU') = 3 and exists (select 1 from public.followup_template_riwayat where kode = 'L_BARU' and versi = 2 and oleh = pg_temp.u('owner')));
  perform pg_temp.ok('S04 naskah NONAKTIF (G4) tetap nonaktif sesudah migrasi; teks baru; riwayat v2 mencatat aktif=false',
    (select teks = (select teks_baru from fu_exp where kode = 'G4') and versi = 2 and not aktif from public.followup_template where kode = 'G4') and exists (select 1 from public.followup_template_riwayat where kode = 'G4' and versi = 2 and not aktif));
  perform pg_temp.ok('S05 13 naskah dimigrasi persis (13 baris audit migrasi; G2G3, C1, V3 dilewati)',
    (select count(*) from public.followup_audit where aksi = 'ubah_naskah' and rincian ->> 'sumber' like 'migrasi %') = 13 and not exists (select 1 from public.followup_audit where rincian ->> 'kode' in ('G2G3', 'C1', 'V3') and rincian ->> 'sumber' like 'migrasi %')
    and (select count(*) from fu_exp e join public.followup_template t on t.kode = e.kode where t.teks = e.teks_baru) = 13);
end $e2$;
"""

IDEM = r"""
MIGRASI;
create temp table snap(n integer, h text);
create function pg_temp.snapshot() returns text language sql as $$ select md5(
  (select string_agg(t::text, '|' order by t.kode) from public.followup_template t) || (select string_agg(r::text, '|' order by r.id) from public.followup_template_riwayat r) ||
  (select string_agg(a::text, '|' order by a.id) from public.followup_audit a) || pg_get_functiondef('public.followup_template_simpan(text,text,boolean)'::regprocedure)) $$;
insert into snap values (1, pg_temp.snapshot());
MIGRASI;
insert into snap values (2, pg_temp.snapshot());
MIGRASI;
insert into snap values (3, pg_temp.snapshot());
do $i$ begin
  perform pg_temp.ok('S06 idempotent: migrasi dijalankan 3 kali: naskah, riwayat, audit, definisi fungsi IDENTIK (hanya yang pertama menulis)', (select count(distinct h) from snap) = 1 and (select count(*) from public.followup_template_riwayat) = 32 and (select count(*) from public.followup_audit) = 16
    and not exists (select 1 from public.followup_template where versi <> 2));
end $i$;
"""


def scen_sql(c, base, text, tag=''):
    """Skenario berbasis SQL (disunting / idempotent) pada rantai+followup_pipeline `base`, dengan teks migrasi `text`."""
    out = []
    for nm, scr in (('edited', EDITED), ('idem', IDEM)):
        rc, p, f, why = run_script(c, base, scr.replace('MIGRASI;', text + '\n') + SUMMARY)
        out.append((nm, rc, p, f, why))
    return out


def scen_drift(c, base, text):
    """Isi fungsi berubah / fungsi hilang: migrasi berhenti FU_PRECONDITION, tidak mengubah apa pun."""
    res = []
    c.clone('dr1', base)
    c.raw("do $d$ declare d text := pg_get_functiondef('public.followup_template_simpan(text,text,boolean)'::regprocedure); begin execute replace(d, 'begin' || E'\\n' || '  perform admin_online_private', 'begin' || E'\\n' || '  -- drift' || E'\\n' || '  perform admin_online_private'); end $d$;", 'dr1')
    drift_md5 = c.raw("select md5(prosrc) from pg_proc where proname = 'followup_template_simpan'", 'dr1')[1].strip()
    try: c.apply('dr1', text); msg = ''
    except RuntimeError as ex: msg = str(ex)
    st = c.raw("select (select count(*) from public.followup_template where versi = 1 and teks like '%Balas STOP bila tidak ingin menerima pesan.') || '/' || (select count(*) from public.followup_template_riwayat) || '/' || (select count(*) from public.followup_audit) || '/' || (select md5(prosrc) from pg_proc where proname = 'followup_template_simpan')", 'dr1')[1].strip()
    res.append(('S07 fungsi diubah pihak lain: migrasi berhenti FU_PRECONDITION; 16 naskah tetap v1 + STOP, riwayat 16, audit 0, fungsi tidak ditimpa', 'FU_PRECONDITION' in msg and st == '16/16/0/' + drift_md5 and drift_md5 != OLD_MD5, (msg[-160:] + ' | ' + st)))
    c.clone('dr2', base)
    c.raw('drop function public.followup_template_simpan(text,text,boolean)', 'dr2')
    try: c.apply('dr2', text); msg = ''
    except RuntimeError as ex: msg = str(ex)
    n = c.raw("select count(*) from public.followup_template where versi = 1", 'dr2')[1].strip()
    res.append(('S08 fungsi hilang: migrasi berhenti FU_PRECONDITION dan tidak mengubah naskah', 'FU_PRECONDITION' in msg and n == '16', msg[-160:]))
    c.clone('dr3', base)
    c.raw('drop table public.followup_audit cascade', 'dr3')
    try: c.apply('dr3', text); msg = ''
    except RuntimeError as ex: msg = str(ex)
    res.append(('S09 tabel audit hilang: migrasi berhenti FU_PRECONDITION', 'FU_PRECONDITION' in msg, msg[-160:]))
    return res


def scen_race(c, base, text):
    """Penyuntingan yang SEDANG berjalan (baris terkunci) ketika migrasi jalan: migrasi menunggu lalu TIDAK menimpa naskah yang baru disimpan."""
    c.clone('rc1', base)
    env = {**os.environ, 'PSQLRC': '/dev/null', 'PGDATABASE': 'rc1', 'PGTZ': 'Asia/Jakarta'}
    ed = 'Naskah baru disimpan Owner tepat saat migrasi jalan: Halo Kak {nama}, kami dari {cabang}.'
    sql1 = "begin;\nselect 1 from public.followup_template where kode = 'G1' for update;\nselect pg_sleep(4);\nupdate public.followup_template set teks = %s, versi = versi + 1 where kode = 'G1';\ncommit;\n" % lit(ed)
    p1 = subprocess.Popen(c.as_user + [c.psql, '-X', '-qAt', '-h', str(c.root), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
    p1.stdin.write(sql1); p1.stdin.flush(); p1.stdin.close()
    time.sleep(1.2)
    t0 = time.monotonic()
    try: c.apply('rc1', text); err = ''
    except RuntimeError as ex: err = str(ex)
    waited = time.monotonic() - t0
    p1.wait(timeout=30)
    g1 = c.raw("select versi || '|' || (teks = %s)::text || '|' || (select count(*) from public.followup_template_riwayat where kode = 'G1') || '|' || (select count(*) from public.followup_template where kode <> 'G1' and versi = 2 and teks !~* 'STOP') from public.followup_template where kode = 'G1'" % lit(ed), 'rc1')[1].strip()
    # G1 disunting di sesi lain (versi 2, teks asli sesi itu); migrasi harus melewatinya, tetapi memigrasi 15 lainnya
    return [('S10 balapan: penyuntingan terbuka pada G1 saat migrasi jalan -> migrasi menunggu kunci baris (%.1f dtk), lalu TIDAK menimpa G1; 15 naskah lain dimigrasi' % waited,
             not err and waited > 1.5 and g1.startswith('2|true|1|15'), (err[-200:] + ' | ' + g1))]


def build(c, dp=False, name='orig'):
    c.clone(name)
    c.apply(name, (DEFPRIV if dp else '') + orig_text())
    return name


def cand_db(c, name='cand', dp=False, text=None):
    c.clone(name, 'tpl_orig_dp' if dp else 'tpl_orig')
    c.apply(name, text if text is not None else cand_text())
    return name


def prepare(c):
    for nm, dp in (('tpl_orig', False), ('tpl_orig_dp', True)):
        build(c, dp, nm)


def run_green(c, a):
    prepare(c)
    cand_db(c, 'cand'); cand_db(c, 'cand_dp', dp=True)
    for db, lab in (('cand', 'GREEN'), ('cand_dp', 'GREEN + HAK BAWAAN ala Supabase hosted')):
        rc, passes, fails, why = run_new_suite(c, db)
        check('%s suite baru followup_template_tanpa_stop (%d asersi lulus, %d gagal)' % (lab, len(passes), len(fails)), rc == 0 and not fails and len(passes) >= MIN_NEW, why or '; '.join(fails[:3]))
        rc, passes, fails, why = old.run_suite(c, db)
        check('%s suite lama followup_pipeline pada rantai SESUDAH migrasi (bercabang tahap): %d lulus, %d gagal' % (lab, len(passes), len(fails)), rc == 0 and not fails and len(passes) >= old.MIN_ASSERT, why or '; '.join(fails[:3]))
    # suite lama pada tahap SEBELUM migrasi: tetap hijau (asersi lama = perilaku lama)
    rc, passes, fails, why = old.run_suite(c, 'tpl_orig')
    check('suite lama followup_pipeline pada rantai SEBELUM migrasi (tahap lama) tetap hijau: %d lulus, %d gagal' % (len(passes), len(fails)), rc == 0 and not fails and len(passes) >= old.MIN_ASSERT, why or '; '.join(fails[:3]))
    for nm, rc, p, f, why in scen_sql(c, 'tpl_orig', cand_text()):
        check('skenario %s: %d asersi lulus, %d gagal' % (nm, len(p), len(f)), rc == 0 and not f and len(p) >= 1, why or '; '.join(f[:3]))
    for nm, ok, d in scen_drift(c, 'tpl_orig', cand_text()) + scen_race(c, 'tpl_orig', cand_text()): check(nm, ok, d)
    # pemasangan pada rantai TANPA followup_pipeline: gagal tertutup
    c.clone('nopipe')
    try: c.apply('nopipe', cand_text()); msg = ''
    except RuntimeError as ex: msg = str(ex)
    check('tanpa followup_pipeline terpasang: migrasi berhenti FU_PRECONDITION', 'FU_PRECONDITION' in msg, msg[-200:])
    txt = cand_text(); low = re.sub(r'--[^\n]*', '', txt.lower())
    check('migrasi tanpa drop/delete/truncate/alter table/grant/revoke (selain tabel temp pg_temp)', not re.search(r'^\s*(drop\s+(table|function|trigger|policy)\s+(?!if exists pg_temp|pg_temp)|delete\s+from|truncate|alter\s+table|grant|revoke)', low, re.M))
    ins = sorted(set(re.findall(r'(?:insert\s+into|update)\s+(?:public\.)?([a-z_]+)', low)))
    check('migrasi hanya menulis ke %s' % ins, ins == ['followup_audit', 'followup_template', 'followup_template_riwayat', 'fu_seed_lama'], ins)
    funcs = re.findall(r'create\s+(?:or\s+replace\s+)?function\s+([a-z_.]+)', low)
    check('migrasi hanya membuat/mengganti SATU fungsi: public.followup_template_simpan', funcs == ['public.followup_template_simpan'], funcs)
    check('migrasi tidak menyebut kirim WA / WA Engine dan tidak menyentuh penanganan STOP (followup_izin, fu_cek, fu_set_izin, FU_STOP)', not re.search(r'whatsapp_message_log|wa_engine_settings|followup_izin|fu_cek|fu_set_izin|fu_guard_izin|fu_tutup_karena_stop|followup_catat_kontak|followup_kasus', low))
    check('tidak ada begin/commit di tingkat atas migrasi (dibungkus penerap atomik)', not re.search(r'^\s*(begin|commit)\s*;', low, re.M))


def run_baseline(c, a):
    prepare(c)
    c.clone('base', 'tpl_orig')
    rc, passes, fails, why = run_new_suite(c, 'base')
    check('RED baseline: suite baru GAGAL tanpa kandidat (lulus %d, gagal %d; galat: %s)' % (len(passes), len(fails), why[:80]), (rc != 0 or fails) and len(passes) < MIN_NEW, why or '; '.join(fails[:2]))
    rc, passes, fails, why = old.run_suite(c, 'base')
    check('suite lama pada rantai tanpa kandidat tetap hijau (%d lulus)' % len(passes), rc == 0 and not fails and len(passes) >= old.MIN_ASSERT, why or '; '.join(fails[:3]))
    # RED yang bermakna: pada fungsi lama, menyimpan tanpa STOP ditolak
    r = c.raw("select count(*) from pg_proc where proname = 'followup_template_simpan' and prosrc ~* 'STOP'", 'base')[1].strip()
    check('BASELINE: fungsi lama masih memuat aturan STOP; 16 naskah v1 dengan kalimat STOP', r == '1' and c.raw("select count(*) from public.followup_template where versi = 1 and teks like '%Balas STOP bila tidak ingin menerima pesan.'", 'base')[1].strip() == '16')


def digest_rows(c, db):
    sql = old.digest_sql(False).replace("select count(*)||' '||md5(string_agg(k||h,',' order by k)) from a;", "select k||' '||h from a order by k;")
    rc, out, err = c.raw(sql, db)
    d = {}
    for l in out.splitlines():
        k, _, h = l.rpartition(' ')
        d[k] = h
    return d


def table_hashes(c, db):
    out = {}
    for t in old.TABLES:
        out[t] = c.raw("select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from public.%s x" % t, db)[1].strip()
    return out


def run_digest(c, a):
    prepare(c)
    c.clone('old', 'tpl_orig'); c.clone('new', 'tpl_orig')
    for nm in ('old', 'new'): c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', nm)
    c.apply('new', cand_text())
    do, dn = digest_rows(c, 'old'), digest_rows(c, 'new')
    chg = sorted(k for k in set(do) | set(dn) if do.get(k) != dn.get(k))
    check('DIGEST skema: dari %d objek (fungsi+ACL, trigger, kolom, constraint, policy, index, RLS/ACL tabel) tepat SATU berubah: %s' % (len(do), chg), len(do) > 5000 and len(do) == len(dn) and chg == ['Ffollowup_template_simpan(text,text,boolean)'], chg[:5])
    qs = "select md5(prosrc) || '|' || md5(pg_get_functiondef(oid)) || '|' || coalesce(proacl::text, '') || '|' || prosecdef::text || '|' || provolatile::text || '|' || coalesce(proconfig::text, '') from pg_proc where oid = 'public.followup_template_simpan(text,text,boolean)'::regprocedure"
    so, sn = c.raw(qs, 'old')[1].strip(), c.raw(qs, 'new')[1].strip()
    check('followup_template_simpan: isi berubah (md5 lama %s -> baru); ACL, SECURITY DEFINER, VOLATILE, search_path SAMA' % so[:8], so.split('|')[0] == OLD_MD5 and so.split('|')[0] != sn.split('|')[0] and so.split('|')[2:] == sn.split('|')[2:], so + ' || ' + sn)
    STOPLINE = "  if p_teks !~* 'STOP' then raise exception 'FU_NASKAH: naskah promosi wajib memuat baris STOP (contoh: Balas STOP bila tidak ingin menerima pesan.)' using errcode = 'P0001'; end if;\n"
    qb = "select prosrc from pg_proc where oid = 'public.followup_template_simpan(text,text,boolean)'::regprocedure"
    bo, bn = c.raw(qb, 'old')[1], c.raw(qb, 'new')[1]
    check('isi fungsi baru = isi fungsi lama dikurangi TEPAT satu baris (aturan STOP); tidak ada perubahan lain, byte demi byte', bo.count(STOPLINE) == 1 and bo.replace(STOPLINE, '') == bn and len(bo) > 1500, '%d vs %d' % (len(bo), len(bn)))
    th_o, th_n = table_hashes(c, 'old'), table_hashes(c, 'new')
    chg_t = sorted(t for t in th_o if th_o[t] != th_n[t])
    check('isi tabel followup_*: hanya followup_template, followup_template_riwayat, followup_audit yang berubah (%s)' % chg_t, chg_t == ['followup_audit', 'followup_template', 'followup_template_riwayat'], chg_t)
    # tabel di luar followup_*: baris data tidak berubah
    ro, rn = c.raw(old.ROWS, 'old'), c.raw(old.ROWS, 'new')
    check('DIGEST baris data lama (jurnal, pelanggan, profil, invoice, struk, loyalti, flag, WA) tidak berubah', ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2] or rn[2])
    stop_fns = ['clinic_private.fu_cek(uuid,text,text,timestamptz)', 'clinic_private.fu_set_izin(uuid,text,text,text)', 'clinic_private.fu_tutup_karena_stop(uuid,uuid)', 'public.fu_guard_izin()', 'public.fu_guard_kasus()', 'public.fu_guard_jejak()',
                'public.followup_izin_set(uuid,text,text,text)', 'public.followup_catat_kontak(uuid,text,text,text,text,date,text,uuid)', 'clinic_private.fu_pelanggan_ok(uuid)', 'clinic_private.fu_pilih(text,uuid,integer)', 'public.followup_buat_kasus(text,uuid,integer,boolean)']
    for sig in stop_fns:
        qq = "select md5(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '')) from pg_proc p where p.oid = to_regprocedure('%s')" % sig
        r1, r2 = c.raw(qq, 'old')[1].strip(), c.raw(qq, 'new')[1].strip()
        check('penanganan STOP tidak disentuh: %s definisi + ACL identik' % sig.split('(')[0], r1 != '' and r1 == r2, '%s | %s' % (r1, r2))
    tg = "select md5(string_agg(pg_get_triggerdef(oid), ',' order by tgname)) from pg_trigger where tgrelid in ('public.followup_izin'::regclass, 'public.followup_izin_log'::regclass, 'public.followup_kasus'::regclass) and not tgisinternal"
    check('trigger STOP permanen (followup_izin, followup_izin_log, followup_kasus) identik', c.raw(tg, 'old')[1] == c.raw(tg, 'new')[1] and c.raw(tg, 'old')[1].strip() != '')
    # Admin Online: kandidat tidak menambah objek yang perlu dipagari
    r = c.raw('select admin_online_private.guard_all() || \'/\' || admin_online_private.fence_all()', 'new')[1].strip()
    check('Admin Online: guard_all()/fence_all() sesudah kandidat menambah apa pun? = %s (diharapkan 0/0)' % r, r == '0/0', r)
    aos = "select count(*) from pg_proc p where p.oid = 'public.followup_template_simpan(text,text,boolean)'::regprocedure and position('deny_admin_online' in p.prosrc) > 0"
    check('Admin Online: pagar deny_admin_online() masih dipanggil followup_template_simpan', c.raw(aos, 'new')[1].strip() == '1')


def rb_text(): return ROLLBACK.read_text().replace('begin;\n', '', 1).rsplit('commit;', 1)[0] if ROLLBACK.read_text().lstrip().startswith('begin;') else ROLLBACK.read_text()


def run_rollback(c, a):
    prepare(c)
    seed = {r['kode']: r for r in seeds()}
    dg = old.digest_sql(False)
    c.clone('rb', 'tpl_orig'); c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', 'rb')
    f0 = c.raw("select md5(pg_get_functiondef(oid) || coalesce(proacl::text, '')) from pg_proc where oid = 'public.followup_template_simpan(text,text,boolean)'::regprocedure", 'rb')[1].strip()
    r0 = c.raw(dg, 'rb')[1].strip()
    c.apply('rb', cand_text())
    r1 = c.raw(dg, 'rb')[1].strip()
    # satu naskah disunting SESUDAH migrasi (Admin Umum) lalu rollback
    c.raw("select set_config('request.jwt.claims', '{\"sub\":\"a0000000-0000-0000-0000-000000000003\",\"role\":\"authenticated\"}', false)", 'rb')
    c.apply('rb', rb_text())
    f2 = c.raw("select md5(pg_get_functiondef(oid) || coalesce(proacl::text, '')) from pg_proc where oid = 'public.followup_template_simpan(text,text,boolean)'::regprocedure", 'rb')[1].strip()
    r2 = c.raw(dg, 'rb')[1].strip()
    check('ROLLBACK: definisi + ACL followup_template_simpan sama dengan sebelum migrasi (%s)' % f0[:8], f0 == f2 and f0 != '', f0 + ' | ' + f2)
    check('ROLLBACK: digest skema (semua objek) sebelum kandidat == sesudah rollback; kandidat mengubahnya', r0 == r2 and r0 != r1 and r0 != '', '%s | %s | %s' % (r0, r1, r2))
    rows = c.raw("select kode || '|' || versi || '|' || teks from public.followup_template order by kode", 'rb')[1].strip().splitlines()
    bad = [l.split('|')[0] for l in rows if l.split('|', 2)[2] != seed[l.split('|')[0]]['teks_lama'] or l.split('|')[1] != '3']
    check('ROLLBACK: 16 naskah kembali PERSIS naskah bawaan lama (dengan STOP), versi 3 (v1 bawaan, v2 migrasi, v3 pemulihan); bermasalah: %s' % bad, len(rows) == 16 and not bad)
    n = c.raw("select (select count(*) from public.followup_template_riwayat) || '/' || (select count(*) from public.followup_audit where aksi = 'ubah_naskah')", 'rb')[1].strip()
    check('ROLLBACK: riwayat bersifat tetap (48 baris = 3 per naskah) dan audit 32 baris ubah_naskah (16 migrasi + 16 rollback)', n == '48/32', n)
    # fungsi lama kembali menolak tanpa STOP
    fo = c.raw("select (prosrc ~* 'STOP')::text from pg_proc where proname = 'followup_template_simpan'", 'rb')[1].strip()
    check('ROLLBACK: aturan STOP kembali ada di fungsi', fo == 'true')
    # kandidat dapat dipasang ulang setelah rollback (naskah persis bawaan lagi -> dimigrasi lagi)
    try: c.apply('rb', cand_text()); again = True
    except RuntimeError as ex: again = False
    k = c.raw("select count(*) from public.followup_template where teks !~* 'STOP'", 'rb')[1].strip()
    check('ROLLBACK: kandidat dapat dipasang ulang setelah rollback; 16 naskah tanpa STOP lagi', again and k == '16', k)
    # rollback tidak menimpa naskah yang disunting sesudah migrasi
    c.clone('rb2', 'tpl_orig'); c.apply('rb2', cand_text())
    c.raw("update public.followup_template set teks = 'Halo Kak {nama}, naskah baru yang disunting sesudah migrasi tanpa STOP.', versi = versi + 1 where kode = 'G1'", 'rb2')
    c.apply('rb2', rb_text())
    g = c.raw("select teks || '|' || versi from public.followup_template where kode = 'G1'", 'rb2')[1].strip()
    oth = c.raw("select count(*) from public.followup_template where teks ~ 'Balas STOP bila tidak ingin menerima pesan.$'", 'rb2')[1].strip()
    check('ROLLBACK: naskah yang disunting sesudah migrasi (G1) TIDAK ditimpa; 15 lainnya kembali ke versi dengan STOP', g == 'Halo Kak {nama}, naskah baru yang disunting sesudah migrasi tanpa STOP.|3' and oth == '15', g + ' | ' + oth)
    c.clone('rb3', 'tpl_orig'); 
    try: c.apply('rb3', rb_text()); ok3 = True
    except RuntimeError: ok3 = False
    check('ROLLBACK dijalankan sebelum migrasi (tidak ada yang perlu dipulihkan): fungsi sama, naskah tidak berubah', ok3 and c.raw("select count(*) from public.followup_template where versi = 1", 'rb3')[1].strip() == '16')


EKUIVALEN = {'M07': 'fu_gerbang() memanggil deny_admin_online() sendiri: panggilan langsung di fungsi simpan adalah lapisan KEDUA (redundan), jadi perilaku identik; dijaga oleh digest (isi baru = isi lama dikurangi tepat satu baris STOP) dan gerbang md5 yang menggagalkan pemasangan ulang'}


def mutants(text):
    """(nama, [(lama, baru, jumlah)], relax_check) : relax_check=True membuang blok pemeriksaan pasang agar suite/skenario yang membunuh mutan."""
    S = "  if p_teks !~* 'STOP'"  # tidak ada di kandidat; mutan M01 menyisipkannya kembali
    M = []
    ins_stop = "  if p_teks is null or length(btrim(p_teks)) < 30"
    M.append(('M01 aturan STOP wajib dikembalikan', [(ins_stop, "  if p_teks !~* 'STOP' then raise exception 'FU_NASKAH: wajib STOP' using errcode = 'P0001'; end if;\n" + ins_stop, 1)], True))
    M.append(('M02 batas minimal 30 huruf dibuang', [("length(btrim(p_teks)) < 30 or ", "", 1)], True))
    M.append(('M03 batas maksimal 1200 dibuang', [(" or length(p_teks) > 1200", "", 1)], True))
    M.append(('M04 daftar putih variabel dibuang', [("if not (v_tok = any (v_ok)) then raise exception 'FU_NASKAH: variabel % tidak dikenal.", "if false and not (v_tok = any (v_ok)) then raise exception 'FU_NASKAH: variabel % tidak dikenal.", 1)], True))
    M.append(('M05 gerbang peran: Admin pusat boleh', [("perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);\n  select * into t from public.followup_template where kode = p_kode for update;", "perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);\n  select * into t from public.followup_template where kode = p_kode for update;", 1)], True))
    M.append(('M06 gerbang peran dibuang', [("  perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);\n  select * into t from public.followup_template where kode = p_kode for update;", "  -- fu_gerbang(array['owner', 'admin_umum']) dibuang\n  select * into t from public.followup_template where kode = p_kode for update;", 1)], True))
    M.append(('M07 pagar Admin Online dibuang', [("begin\n  perform admin_online_private.deny_admin_online();\n  perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);", "begin\n  -- admin_online_private.deny_admin_online() dibuang\n  perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);", 1)], True))
    M.append(('M08 kode tidak dikenal diterima', [("if not found then raise exception 'FU_PARAM: naskah % tidak dikenal', p_kode using errcode = 'P0001'; end if;", "if false and not found then raise exception 'FU_PARAM: naskah % tidak dikenal', p_kode using errcode = 'P0001'; end if;", 1)], True))
    M.append(('M09 versi tidak naik saat menyimpan', [("versi = versi + 1, diubah_oleh = auth.uid(), diubah_pada = now() where kode = p_kode;", "versi = versi, diubah_oleh = auth.uid(), diubah_pada = now() where kode = p_kode; -- versi = versi + 1", 1)], True))
    M.append(('M10 riwayat tidak ditulis saat menyimpan', [("  insert into public.followup_template_riwayat(kode, versi, teks, aktif, oleh) select kode, versi, teks, aktif, auth.uid() from public.followup_template where kode = p_kode;\n", "  -- insert into public.followup_template_riwayat dibuang\n", 1)], True))
    M.append(('M11 audit tidak ditulis saat menyimpan', [("  perform clinic_private.fu_audit('ubah_naskah', null, null, null, jsonb_build_object('kode', p_kode, 'versi', t.versi + 1));\n", "  -- fu_audit('ubah_naskah' dibuang\n", 1)], True))
    M.append(('M12 pangkas spasi dibuang (btrim)', [("set teks = btrim(p_teks), aktif", "set teks = p_teks, aktif", 1)], True))
    M.append(('M13 parameter aktif diabaikan', [("aktif = coalesce(p_aktif, aktif), versi", "aktif = aktif, versi", 1)], True))
    M.append(('M14 data: naskah yang sudah disunting ikut ditimpa', [("from fu_seed_lama s where t.kode = s.kode and t.teks = s.teks_lama", "from fu_seed_lama s where t.kode = s.kode", 1)], False))
    M.append(('M15 data: versi tidak naik', [("teks = left(s.teks_lama, length(s.teks_lama) - length(v_suf)), versi = t.versi + 1,", "teks = left(s.teks_lama, length(s.teks_lama) - length(v_suf)), versi = t.versi,", 1)], False))
    M.append(('M16 data: baris riwayat tidak ditulis', [("select u.kode, u.versi, u.teks, u.aktif, null from upd u returning 1)", "select u.kode, u.versi, u.teks, u.aktif, null from upd u where false returning 1)", 1)], False))
    M.append(('M17 data: audit tidak ditulis', [("'migrasi 20261225800000: kalimat STOP dibuang dari naskah bawaan') from upd u;", "'migrasi 20261225800000: kalimat STOP dibuang dari naskah bawaan') from upd u where false;", 1)], False))
    M.append(('M18 data: potongan salah (spasi tersisa di ujung)', [("left(s.teks_lama, length(s.teks_lama) - length(v_suf))", "left(s.teks_lama, length(s.teks_lama) - length(v_suf) + 1)", 2)], False))
    M.append(('M19 data: naskah G1 dilewati', [("where t.kode = s.kode and t.teks = s.teks_lama", "where t.kode = s.kode and t.kode <> 'G1' and t.teks = s.teks_lama", 1)], False))
    M.append(('M20 data: naskah nonaktif dilewati', [("where t.kode = s.kode and t.teks = s.teks_lama", "where t.kode = s.kode and t.aktif and t.teks = s.teks_lama", 1)], False))
    M.append(('M21 data: naskah nonaktif diaktifkan', [("versi = t.versi + 1, diubah_oleh = null, diubah_pada = now()\n      from fu_seed_lama", "versi = t.versi + 1, aktif = true, diubah_oleh = null, diubah_pada = now()\n      from fu_seed_lama", 1)], False))
    M.append(('M22 data: pelaku dicatat sebagai Owner palsu', [("versi = t.versi + 1, diubah_oleh = null, diubah_pada = now()\n      from fu_seed_lama", "versi = t.versi + 1, diubah_oleh = 'a0000000-0000-0000-0000-000000000001', diubah_pada = now()\n      from fu_seed_lama", 1)], False))
    M.append(('M23 gerbang md5: fungsi yang berubah pihak lain tetap ditimpa', [("if v_md5 not in ('5660163d6b9be3c4d3a8de52501e5a09', '4f4e43aaea018e99c1daa652f70ca295') then", "if false and v_md5 not in ('5660163d6b9be3c4d3a8de52501e5a09', '4f4e43aaea018e99c1daa652f70ca295') then", 1)], False))
    M.append(('M24 prasyarat tabel dibuang', [("if to_regclass('public.followup_template') is null or to_regclass('public.followup_template_riwayat') is null or to_regclass('public.followup_audit') is null then", "if false then", 1)], False))
    M.append(('M25 hak anon diberikan', [("end $check$;", "end $check$;\ngrant execute on function public.followup_template_simpan(text, text, boolean) to anon;", 1)], False))
    M.append(('M26 hak authenticated dicabut', [("end $check$;", "end $check$;\nrevoke execute on function public.followup_template_simpan(text, text, boolean) from authenticated;", 1)], False))
    return M


def relax(t):
    i, j = t.index('do $check$'), t.index('end $check$;') + len('end $check$;')
    return t[:i] + t[j:]


def run_mutations(c, a):
    only = set((a.only or '').split(',')) - {''}
    prepare(c)
    text0 = cand_text()
    c.clone('mut_ctl', 'tpl_orig_dp'); c.apply('mut_ctl', text0)
    rc, p, f, why = run_new_suite(c, 'mut_ctl')
    sc = [x for x in scen_sql(c, 'tpl_orig_dp', text0)]
    check('kontrol: kandidat asli lulus suite baru + skenario (0 gagal)', rc == 0 and not f and all(x[1] == 0 and not x[3] for x in sc), why or '; '.join(f[:2]))
    res, survived = [], []
    for name, subs, relaxed in mutants(text0):
        if only and name.split()[0] not in only: continue
        mut = text0
        bad = False
        for lama, baru, cnt in subs:
            n = mut.count(lama)
            if n != cnt: check('%s: jangkar muncul %d kali (diharapkan %d)' % (name, n, cnt), False, lama[:80]); bad = True; break
            mut = mut.replace(lama, baru)
        if bad: continue
        variants = [('', mut)] + ([('(pemeriksaan pasang dilonggarkan)', relax(mut))] if relaxed else [])
        for tag, mt in variants:
            db = 'mut_' + name.split()[0].lower()
            c.clone(db, 'tpl_orig_dp')
            try: c.apply(db, mt); how = None
            except RuntimeError as ex: how = str(ex)[-160:]
            if how and not tag:
                if relaxed: res.append((name, 'install')); check('%s: dibunuh saat PASANG (pemeriksaan pemasangan)' % name, True, how)
                else: res.append((name, 'install')); check('%s: dibunuh saat PASANG (gerbang/prasyarat/pemeriksaan)' % name, True, how)
                c.raw('drop database if exists %s with (force)' % db)
                if not relaxed: break
                continue
            if how: check('%s %s: gagal pasang walau dilonggarkan (%s)' % (name, tag, how[:80]), False, how); c.raw('drop database if exists %s with (force)' % db); continue
            rc, p, f, why = run_new_suite(c, db)
            kills = list(f)
            if rc != 0 and not f: kills.append('CRASH ' + why)
            c.raw('drop database if exists %s with (force)' % db)
            # skenario memerlukan basis 'tpl_orig_dp' dan teks mutan
            for nm, rc2, p2, f2, why2 in scen_sql(c, 'tpl_orig_dp', mt):
                kills += f2 + (['CRASH ' + nm + ' ' + why2] if rc2 else [])
            for nm, ok, d in scen_drift(c, 'tpl_orig_dp', mt) + scen_race(c, 'tpl_orig_dp', mt):
                if not ok: kills.append('FAIL\t' + nm[:60])
            if kills and name.split()[0] in EKUIVALEN and all(k.startswith('CRASH idem') for k in kills):
                res.append((name + ' ' + tag, 'ekuivalen')); check('%s %s: EKUIVALEN perilaku (hanya gerbang md5 pemasangan ulang yang menolak): %s' % (name, tag, EKUIVALEN[name.split()[0]][:110]), True, kills[0][:100])
            elif kills: res.append((name + ' ' + tag, 'asersi')); check('%s %s: dibunuh oleh %d asersi (%s)' % (name, tag, len(kills), kills[0].split('\t')[-1][:50] if '\t' in kills[0] else kills[0][:60]), True, '')
            elif name.split()[0] in EKUIVALEN: res.append((name, 'ekuivalen')); check('%s: EKUIVALEN (%s)' % (name, EKUIVALEN[name.split()[0]][:90]), True, '')
            else: survived.append(name + ' ' + tag); res.append((name + ' ' + tag, 'SELAMAT')); check('%s %s: SELAMAT (tidak ada asersi yang gagal)' % (name, tag), False, '')
    return res, survived


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pg-bin', default=os.environ.get('KAMO_PG_BIN', '/opt/data/kamo-pg-harness/bin'))
    ap.add_argument('--json'); ap.add_argument('--baseline', action='store_true'); ap.add_argument('--digest', action='store_true'); ap.add_argument('--rollback', action='store_true')
    ap.add_argument('--mutations', action='store_true'); ap.add_argument('--only'); ap.add_argument('--attach')
    a = ap.parse_args()
    extra = {}
    def go(c):
        if a.baseline: run_baseline(c, a)
        elif a.digest: run_digest(c, a)
        elif a.rollback: run_rollback(c, a)
        elif a.mutations:
            d, s = run_mutations(c, a); extra['mutants'] = d; extra['survived'] = s
        else: run_green(c, a)
    old.with_cluster(a, go)
    fail = [r for r in RESULTS if r['status'] == 'FAIL']
    print('TOTAL', len(RESULTS), 'FAIL', len(fail), flush=True)
    if a.json: Path(a.json).write_text(json.dumps({'results': RESULTS, **extra}, indent=1, ensure_ascii=False))
    sys.exit(1 if fail else 0)


if __name__ == '__main__':
    main()
