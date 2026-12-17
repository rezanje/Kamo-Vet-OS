#!/usr/bin/env python3
"""Pipeline Follow-up: DAFTAR BERSIH (migrasi *_followup_daftar_bersih.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-followup-daftar-bersih-postgres.py --pg-bin DIR [--json out.json] [--baseline | --digest | --rollback | --mutations [--only ME01,ME02]] [--attach DIR]
  (default)   rantai (semua migrasi sebelum followup_pipeline) + followup_pipeline + tanpa_stop (= main) + kandidat: suite supabase/tests/followup_daftar_bersih.sql dan suite lama followup_pipeline.sql harus 0 gagal;
              skenario: pemasangan ulang / fungsi berubah / prasyarat hilang = gagal tertutup; balapan dua sesi menutup kasus yang sama; pemeriksaan teks migrasi.
  --baseline  rantai TANPA kandidat: suite baru harus GAGAL (RED); suite lama tetap hijau.
  --digest    'tidak ada yang lain berubah': tepat SATU objek lama berubah (followup_daftar_kerja) dan dua fungsi baru; tabel/kolom/trigger/ACL/RLS identik; isi tabel followup_* tidak berubah; guard_all()/fence_all() 0/0.
  --rollback  ROLLBACK.sql mengembalikan digest skema ke keadaan sebelum kandidat; kandidat dapat dipasang ulang.
  --mutations tiap mutan teks migrasi pada klon harus dibunuh (suite baru + skenario) atau terbukti ekuivalen.
Heavy: JANGAN dibungkus flock (with_cluster memegang /opt/data/kamo-heavy-test.lock sendiri saat membangun rantai).
"""
from pathlib import Path
import argparse, importlib.util, json, os, re, subprocess, sys, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = sorted(p.name for p in MIGRATIONS.glob('*_followup_daftar_bersih.sql'))[0]
SUITE = ROOT / 'supabase/tests/followup_daftar_bersih.sql'
ROLLBACK = ROOT / 'docs/evidence/2026-12-17-followup-daftar-bersih/ROLLBACK.sql'
RESULTS = []
OLD_MD5 = '609b5781bed73773e29f3a5248c6adab'

_spec = importlib.util.spec_from_file_location('fupold', ROOT / 'scripts/test-followup-pipeline-postgres.py')
old = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(old)
lg = old.lg
DEFPRIV = old.DEFPRIV


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


def cand_text(): return (MIGRATIONS / CAND).read_text()
def pipe_text(): return old.cand_text()
def stop_text(): return next(MIGRATIONS.glob('*_followup_template_tanpa_stop.sql')).read_text()


MIN_NEW = 60


def parse(out):
    lines = out.splitlines()
    return [l.split('\t', 1)[1] for l in lines if l.startswith('PASS\t')], [l for l in lines if l.startswith('FAIL\t')]


def run_new_suite(c, db, text=None):
    return old.run_suite(c, db, body=text if text is not None else SUITE.read_text())


def prepare(c):
    """tpl_main = rantai + followup_pipeline + tanpa_stop (keadaan main); tpl_main_dp = sama dengan hak bawaan ala Supabase hosted."""
    for nm, dp in (('tpl_main', False), ('tpl_main_dp', True)):
        c.clone(nm)
        c.apply(nm, (DEFPRIV if dp else '') + pipe_text())
        c.apply(nm, stop_text())


def cand_db(c, name='cand', dp=False, text=None):
    c.clone(name, 'tpl_main_dp' if dp else 'tpl_main')
    c.apply(name, text if text is not None else cand_text())
    return name


RACE_SETUP = r"""
select pg_temp.rep($r$ insert into public.followup_petugas(user_id, aktif, catatan) values ('a0000000-0000-0000-0000-000000000005', true, 'uji') $r$);
update public.followup_setting set aktif = true;
do $r$ declare n integer; begin
  for n in 901..904 loop
    perform pg_temp.c(n);
    insert into public.followup_kasus(id, customer_id, segmen, cabang_id, status, jatuh_tempo, gelombang) values (('d0000000-0000-0000-0000-000000000' || n)::uuid, pg_temp.cu_(n), 'G8', 'b0000000-0000-0000-0000-000000000004', 'Terdeteksi', current_date, 'uji');
  end loop;
end $r$;
commit;
"""


def race_prelude():
    return old.prelude() + "create function pg_temp.cu_(n integer) returns uuid language sql as $$ select ('c1000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;\n"


def scen_race(c, base, text, tag=''):
    """Dua sesi menutup kasus yang sama (urutan terbalik) bersamaan: tidak ada kebuntuan, tiap kasus tertutup TEPAT sekali (audit 2 baris), sesi kedua melewati keduanya."""
    db = 'race' + tag
    c.clone(db, base); c.apply(db, text)
    rc, out, err = c.raw(race_prelude() + RACE_SETUP, db)
    if rc: return [('R00 persiapan balapan gagal', False, err[-200:])]
    X, Y = 'd0000000-0000-0000-0000-000000000901', 'd0000000-0000-0000-0000-000000000902'
    env = {**os.environ, 'PSQLRC': '/dev/null', 'PGDATABASE': db, 'PGTZ': 'Asia/Jakarta'}
    claims = "select set_config('request.jwt.claims', '{\"sub\":\"a0000000-0000-0000-0000-000000000001\",\"role\":\"authenticated\"}', false), set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000001', false);\n"
    sqlA = "begin;\n" + claims + "select 'RA ' || (public.followup_tutup_kasus(array['%s','%s']::uuid[], 'sudah_ditangani'))::text;\nselect pg_sleep(4);\ncommit;\n" % (X, Y)
    sqlB = claims + "select 'RB ' || (public.followup_tutup_kasus(array['%s','%s']::uuid[], 'tidak_berminat'))::text;\n" % (Y, X)
    cmd = c.as_user + [c.psql, '-X', '-qAt', '-h', str(c.root), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1']
    pA = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
    pA.stdin.write(sqlA); pA.stdin.flush(); pA.stdin.close()
    time.sleep(1.5)
    t0 = time.monotonic()
    pB = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
    oB, eB = pB.communicate(sqlB, timeout=60)
    waited = time.monotonic() - t0
    oA, eA = pA.communicate(timeout=60)
    ra = re.search(r'RA (\{.*\})', oA); rb = re.search(r'RB (\{.*\})', oB)
    ja = json.loads(ra.group(1)) if ra else None; jb = json.loads(rb.group(1)) if rb else None
    st = c.raw("select string_agg(status || '/' || ditutup_alasan, ',' order by id) from public.followup_kasus where id in ('%s', '%s')" % (X, Y), db)[1].strip()
    au = c.raw("select count(*) from public.followup_audit where aksi = 'tutup_kasus'", db)[1].strip()
    return [('R01 balapan: dua sesi menutup kasus yang sama dalam urutan terbalik: tidak ada kebuntuan, sesi B menunggu kunci (%.1f dtk), sesi A menutup 2 (alasan sudah_ditangani), sesi B melewati 2 (tidak menimpa), audit tepat 2 baris' % waited,
             bool(ja and jb) and ja['berhasil'] == 2 and jb['berhasil'] == 0 and jb['dilewati'] == 2 and waited > 1.5 and st == 'Ditutup/sudah_ditangani,Ditutup/sudah_ditangani' and au == '2', '%s | %s | %s | %s | %s' % (oA.strip()[:80], oB.strip()[:80], st, au, (eA + eB)[-160:]))]


def scen_install(c, base, text):
    """Pemasangan ulang, isi fungsi berubah, prasyarat hilang: gagal tertutup (FU_PRECONDITION) dan tidak mengubah apa pun."""
    res = []
    c.clone('in1', base); c.apply('in1', text)
    try: c.apply('in1', text); msg = ''
    except RuntimeError as ex: msg = str(ex)
    res.append(('P01 pemasangan kedua gagal tertutup (FU_PRECONDITION: sudah terpasang)', 'FU_PRECONDITION' in msg, msg[-160:]))
    c.clone('in2', base)
    c.raw("do $d$ declare d text := pg_get_functiondef('public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure); begin execute replace(d, 'perform admin_online_private.deny_admin_online();', 'perform admin_online_private.deny_admin_online(); -- drift'); end $d$", 'in2')
    m2 = c.raw("select md5(prosrc) from pg_proc where proname = 'followup_daftar_kerja'", 'in2')[1].strip()
    try: c.apply('in2', text); msg = ''
    except RuntimeError as ex: msg = str(ex)
    left = c.raw("select (select count(*) from pg_proc where proname in ('followup_tutup_kasus', 'fu_menunggu')) || '/' || md5(prosrc) from pg_proc where proname = 'followup_daftar_kerja'", 'in2')[1].strip()
    res.append(('P02 followup_daftar_kerja diubah pihak lain: migrasi berhenti FU_PRECONDITION, tidak menimpa (md5 tetap), tidak ada fungsi baru tertinggal', 'FU_PRECONDITION' in msg and left == '0/' + m2 and m2 != OLD_MD5, (msg[-140:] + ' | ' + left)))
    c.clone('in3', base)
    c.raw('drop table public.followup_kontak cascade', 'in3')
    try: c.apply('in3', text); msg = ''
    except RuntimeError as ex: msg = str(ex)
    res.append(('P03 tabel followup_kontak hilang: migrasi berhenti FU_PRECONDITION', 'FU_PRECONDITION' in msg, msg[-160:]))
    c.clone('in4', base)
    c.raw('drop function clinic_private.fu_boleh_kerja(uuid) cascade', 'in4')
    try: c.apply('in4', text); msg = ''
    except RuntimeError as ex: msg = str(ex)
    res.append(('P04 fungsi dasar fu_boleh_kerja hilang: migrasi berhenti FU_PRECONDITION', 'FU_PRECONDITION' in msg, msg[-160:]))
    c.clone('in5')
    try: c.apply('in5', text); msg = ''
    except RuntimeError as ex: msg = str(ex)
    res.append(('P05 rantai TANPA followup_pipeline: migrasi berhenti FU_PRECONDITION', 'FU_PRECONDITION' in msg, msg[-160:]))
    return res


def static_checks(txt):
    low = re.sub(r'--[^\n]*', '', txt.lower())
    out = []
    funcs = re.findall(r'create\s+(?:or\s+replace\s+)?function\s+([a-z_.]+)', low)
    out.append(('C01 migrasi membuat/mengganti TEPAT 3 fungsi: fu_menunggu, followup_daftar_kerja, followup_tutup_kasus: %s' % funcs, sorted(funcs) == ['clinic_private.fu_menunggu', 'public.followup_daftar_kerja', 'public.followup_tutup_kasus'], funcs))
    out.append(('C02 migrasi tanpa tabel/kolom/trigger/index/policy baru dan tanpa drop/delete/truncate/alter table/insert/update ke tabel mana pun di tingkat atas',
                not re.search(r'^(create\s+(unique\s+)?(table|index|trigger|policy|type|sequence|view)|alter\s|drop\s|delete\s|truncate|insert\s|update\s)', low, re.M), ''))
    out.append(('C03 tidak ada begin/commit di tingkat atas (dibungkus penerap atomik)', not re.search(r'^\s*(begin|commit)\s*;', low, re.M), ''))
    out.append(('C04 tidak menyebut kirim WA / WA Engine (whatsapp_message_log, wa_engine_settings, kirimwa, fonnte, openwa) dan tidak menulis izin/STOP (followup_izin hanya DIBACA oleh daftar kerja)', not re.search(r'whatsapp_message_log|wa_engine_settings|kirimwa|fonnte|openwa|(insert\s+into|update|delete\s+from)\s+public\.followup_izin|fu_set_izin|fu_tutup_karena_stop', low), ''))
    ups = re.findall(r'update\s+(public\.[a-z_]+)\s+set\s+([^;]*?)\s+where', low)
    out.append(('C05 satu-satunya tulis ke tabel: update followup_kasus (status, ditutup_alasan, tunda_sampai) di dalam followup_tutup_kasus (+ insert audit lewat fu_audit)', len(ups) == 1 and ups[0][0] == 'public.followup_kasus' and ups[0][1] == 'status = v_status, ditutup_alasan = p_alasan, tunda_sampai = v_hari + v_tunda' and not re.search(r'insert\s+into', low), ups))
    return out


def run_green(c, a):
    prepare(c)
    cand_db(c, 'cand'); cand_db(c, 'cand_dp', dp=True)
    for db, lab in (('cand', 'GREEN'), ('cand_dp', 'GREEN + HAK BAWAAN ala Supabase hosted')):
        rc, passes, fails, why = run_new_suite(c, db)
        check('%s suite baru followup_daftar_bersih (%d asersi lulus, %d gagal)' % (lab, len(passes), len(fails)), rc == 0 and not fails and len(passes) >= MIN_NEW, why or '; '.join(fails[:3]))
        rc, passes, fails, why = old.run_suite(c, db)
        check('%s suite lama followup_pipeline pada rantai SESUDAH kandidat: %d lulus, %d gagal' % (lab, len(passes), len(fails)), rc == 0 and not fails and len(passes) >= old.MIN_ASSERT, why or '; '.join(fails[:3]))
    for nm, ok, d in scen_install(c, 'tpl_main', cand_text()) + scen_race(c, 'tpl_main', cand_text()): check(nm, ok, d)
    for nm, ok, d in static_checks(cand_text()): check(nm, ok, d)


def run_baseline(c, a):
    prepare(c)
    c.clone('base', 'tpl_main')
    rc, passes, fails, why = run_new_suite(c, 'base')
    check('RED baseline: suite baru GAGAL tanpa kandidat (lulus %d, gagal %d; galat: %s)' % (len(passes), len(fails), why[:80]), (rc != 0 or fails) and len(passes) < MIN_NEW, why or '; '.join(fails[:2]))
    rc, passes, fails, why = old.run_suite(c, 'base')
    check('suite lama pada rantai tanpa kandidat tetap hijau (%d lulus)' % len(passes), rc == 0 and not fails and len(passes) >= old.MIN_ASSERT, why or '; '.join(fails[:3]))
    n = c.raw("select count(*) from pg_proc where proname in ('followup_tutup_kasus', 'fu_menunggu')", 'base')[1].strip()
    m = c.raw("select md5(prosrc) from pg_proc where proname = 'followup_daftar_kerja'", 'base')[1].strip()
    check('BASELINE: fungsi baru belum ada (%s) dan followup_daftar_kerja = isi hosted (md5 %s)' % (n, m[:8]), n == '0' and m == OLD_MD5, n + ' ' + m)


def digest_rows(c, db):
    sql = old.digest_sql(False).replace("select count(*)||' '||md5(string_agg(k||h,',' order by k)) from a;", "select k||' '||h from a order by k;")
    rc, out, err = c.raw(sql, db)
    d = {}
    for l in out.splitlines():
        k, _, h = l.rpartition(' ')
        d[k] = h
    return d


def run_digest(c, a):
    prepare(c)
    c.clone('old', 'tpl_main'); c.clone('new', 'tpl_main')
    for nm in ('old', 'new'): c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', nm)
    c.apply('new', cand_text())
    do, dn = digest_rows(c, 'old'), digest_rows(c, 'new')
    chg = sorted(k for k in set(do) & set(dn) if do[k] != dn[k]); added = sorted(set(dn) - set(do)); removed = sorted(set(do) - set(dn))
    print('DIGEST changed', chg, 'added', added, 'removed', removed, flush=True)
    check('DIGEST skema: dari %d objek (fungsi+ACL, trigger, kolom, constraint, policy, index, RLS/ACL tabel) tepat SATU objek lama berubah: %s; tidak ada yang hilang' % (len(do), [x[:40] for x in chg]),
          len(do) > 5000 and len(chg) == 1 and chg[0].startswith('Ffollowup_daftar_kerja') and not removed, chg)
    check('DIGEST: objek baru hanya 2 fungsi (followup_tutup_kasus, fu_menunggu): %s' % [x[:48] for x in added], len(added) == 2 and any(x.startswith('Ffollowup_tutup_kasus') for x in added) and any('fu_menunggu' in x for x in added), added)
    qs = "select md5(prosrc) || '|' || coalesce(proacl::text, '') || '|' || prosecdef::text || '|' || provolatile::text || '|' || coalesce(proconfig::text, '') || '|' || proretset::text || '|' || pg_get_function_result(oid) || '|' || pg_get_function_arguments(oid) from pg_proc where oid = 'public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure"
    so, sn = c.raw(qs, 'old')[1].strip(), c.raw(qs, 'new')[1].strip()
    check('followup_daftar_kerja: isi berubah (md5 lama %s -> baru %s); ACL, SECURITY DEFINER, STABLE, search_path, tanda tangan, tipe hasil SAMA' % (so[:8], sn[:8]), so.split('|')[0] == OLD_MD5 and so.split('|')[0] != sn.split('|')[0] and so.split('|')[1:] == sn.split('|')[1:], so[33:] + ' | ' + sn[33:])
    th_o = {t: c.raw("select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from public.%s x" % t, 'old')[1].strip() for t in old.TABLES}
    th_n = {t: c.raw("select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from public.%s x" % t, 'new')[1].strip() for t in old.TABLES}
    chg_t = sorted(t for t in th_o if th_o[t] != th_n[t])
    check('isi tabel followup_*: TIDAK ada yang berubah oleh pemasangan (0 baris ditulis): %s' % chg_t, not chg_t, chg_t)
    ro, rn = c.raw(old.ROWS, 'old'), c.raw(old.ROWS, 'new')
    check('DIGEST baris data lama (jurnal, pelanggan, profil, invoice, struk, loyalti, flag, WA) tidak berubah', ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2] or rn[2])
    # fungsi lain yang menyentuh kasus tetap identik
    same = ['public.followup_catat_kontak(uuid,text,text,text,text,date,text,uuid)', 'public.followup_ekspor(uuid,text,text)', 'public.followup_ringkasan(uuid)', 'public.followup_tugaskan(uuid[],uuid)', 'public.followup_ambil(uuid)', 'public.followup_buka_kartu(uuid)',
            'public.followup_sinkron_datang()', 'public.followup_buat_kasus(text,uuid,integer,boolean)', 'clinic_private.fu_cek(uuid,text,text,timestamptz)', 'clinic_private.fu_pilih(text,uuid,integer)', 'public.fu_guard_kasus()', 'public.followup_izin_set(uuid,text,text,text)']
    for sig in same:
        qq = "select md5(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '')) from pg_proc p where p.oid = to_regprocedure('%s')" % sig
        r1, r2 = c.raw(qq, 'old')[1].strip(), c.raw(qq, 'new')[1].strip()
        check('tidak disentuh: %s definisi + ACL identik' % sig.split('(')[0], r1 != '' and r1 == r2, '%s | %s' % (r1, r2))
    r = c.raw("select admin_online_private.guard_all() || '/' || admin_online_private.fence_all()", 'new')[1].strip()
    check('Admin Online: guard_all()/fence_all() sesudah kandidat menambah apa pun? = %s (diharapkan 0/0)' % r, r == '0/0', r)


def rb_text():
    t = ROLLBACK.read_text()
    return t.replace('begin;\n', '', 1).rsplit('commit;', 1)[0] if t.lstrip().startswith('begin;') else t


def run_rollback(c, a):
    prepare(c)
    dg = old.digest_sql(False)
    c.clone('rb', 'tpl_main'); c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', 'rb')
    r0 = c.raw(dg, 'rb')[1].strip()
    f0 = c.raw("select md5(pg_get_functiondef(oid) || coalesce(proacl::text, '')) from pg_proc where oid = 'public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure", 'rb')[1].strip()
    c.apply('rb', cand_text())
    r1 = c.raw(dg, 'rb')[1].strip()
    c.apply('rb', rb_text())
    r2 = c.raw(dg, 'rb')[1].strip()
    f2 = c.raw("select md5(pg_get_functiondef(oid) || coalesce(proacl::text, '')) from pg_proc where oid = 'public.followup_daftar_kerja(uuid,text,text,boolean,text,integer,integer)'::regprocedure", 'rb')[1].strip()
    left = c.raw("select count(*) from pg_proc where proname in ('followup_tutup_kasus', 'fu_menunggu')", 'rb')[1].strip()
    check('ROLLBACK: definisi + ACL followup_daftar_kerja kembali persis seperti sebelum migrasi (%s); 0 fungsi baru tersisa' % f0[:8], f0 == f2 and f0 != '' and left == '0', f0 + ' | ' + f2 + ' | ' + left)
    check('ROLLBACK: digest skema (semua objek) sebelum kandidat == sesudah rollback; kandidat mengubahnya', r0 == r2 and r0 != r1 and r0 != '', '%s | %s | %s' % (r0, r1, r2))
    try: c.apply('rb', cand_text()); again = True
    except RuntimeError as ex: again = False
    check('ROLLBACK: kandidat dapat dipasang ulang sesudah rollback', again)
    # data tertutup oleh fitur dipertahankan oleh rollback (append-only/riwayat): kasus tetap Ditutup, audit tetap
    c.clone('rb2', 'tpl_main'); c.apply('rb2', cand_text())
    rc, out, err = c.raw(race_prelude() + RACE_SETUP, 'rb2')
    c.raw("select set_config('request.jwt.claims', '{\"sub\":\"a0000000-0000-0000-0000-000000000001\",\"role\":\"authenticated\"}', false), set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000001', false); select public.followup_tutup_kasus(array['d0000000-0000-0000-0000-000000000901']::uuid[], 'sudah_ditangani')", 'rb2')
    try: c.apply('rb2', rb_text()); ok2 = True
    except RuntimeError: ok2 = False
    s = c.raw("select (select status from public.followup_kasus where id = 'd0000000-0000-0000-0000-000000000901') || '/' || (select count(*) from public.followup_audit where aksi = 'tutup_kasus')", 'rb2')[1].strip()
    check('ROLLBACK sesudah ada kasus yang ditutup: fungsi dibuang, kasus tertutup TETAP Ditutup dan audit tutup_kasus tetap (data tidak dihapus)', ok2 and s == 'Ditutup/1', s)
    c.clone('rb3', 'tpl_main')
    try: c.apply('rb3', rb_text()); ok3 = True
    except RuntimeError as ex: ok3 = False
    check('ROLLBACK dijalankan sebelum migrasi (tidak ada yang perlu dipulihkan): tidak gagal dan fungsi tidak berubah', ok3 and c.raw("select md5(prosrc) from pg_proc where proname = 'followup_daftar_kerja'", 'rb3')[1].strip() == OLD_MD5)


EKUIVALEN = {}


def mutants():
    M = []
    def m(name, subs, relaxed=False): M.append((name, subs, relaxed))
    m('ME01 perlu ikut memuat yang menunggu', [(" when 'perlu' then f.status = any (v_aktif) and not f.tunggu", " when 'perlu' then f.status = any (v_aktif)", 1)])
    m('ME02 menunggu = semua kasus terbuka', [("when 'menunggu' then f.tunggu when 'semua'", "when 'menunggu' then f.status = any (v_aktif) when 'semua'", 1)])
    m('ME03 hari janji tidak lagi menunggu (>=  jadi >)', [("then p_janji >= p_hari", "then p_janji > p_hari", 1)])
    m('ME04 batas jeda: hari ke-7 masih menunggu (> jadi >=)', [("+ p_jeda > p_hari end", "+ p_jeda >= p_hari end", 1)])
    m('ME05 janji lama dipakai walau ada balasan lebih baru', [("p_janji is not null and p_janji >= (p_terakhir at time zone 'Asia/Jakarta')::date", "p_janji is not null", 1)])
    m('ME06 Terdeteksi/Ditugaskan ikut menunggu', [("p_status in ('Dihubungi', 'Tertarik/Janji') and p_terakhir is not null", "p_status in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji') and p_terakhir is not null", 1)])
    m('ME07 tanggal kejadian memakai zona sesi, bukan WIB', [("else (p_terakhir at time zone 'Asia/Jakarta')::date + p_jeda > p_hari end", "else (p_terakhir)::date + p_jeda > p_hari end", 1)])
    m('ME08 jeda tetap 7 hari (pengaturan diabaikan)', [("else (p_terakhir at time zone 'Asia/Jakarta')::date + p_jeda > p_hari end", "else (p_terakhir at time zone 'Asia/Jakarta')::date + 7 > p_hari end", 1)])
    m('ME09 hari_ini ikut menghitung yang menunggu', [("f.status = any (v_aktif) and not f.tunggu and f.jatuh_tempo <= v_hari", "f.status = any (v_aktif) and f.jatuh_tempo <= v_hari", 1)])
    m('ME10 per_segmen ikut menghitung yang menunggu', [("from f where f.status = any (v_aktif) and not f.tunggu group by f.segmen", "from f where f.status = any (v_aktif) group by f.segmen", 1)])
    m('ME11 penghitung perlu ikut menghitung yang menunggu', [("'perlu', (select count(*) from f where f.status = any (v_aktif) and not f.tunggu)", "'perlu', (select count(*) from f where f.status = any (v_aktif))", 1)])
    m('ME12 penghitung menunggu salah (semua)', [("'menunggu', (select count(*) from f where f.tunggu)", "'menunggu', (select count(*) from f where f.status = any (v_aktif))", 1)])
    m('ME13 status "perlu"/"menunggu" tidak diterima', [("p_status not in ('aktif', 'perlu', 'menunggu', 'semua',", "p_status not in ('aktif', 'semua',", 1)])
    m('ME14 baris tanpa penanda menunggu', [("'status', p.status, 'menunggu', p.tunggu,", "'status', p.status,", 1)])
    m('ME15 tutup: hak per kasus (fu_boleh_kerja) dibuang', [(" or not clinic_private.fu_boleh_kerja(k.id) then continue; end if;", " then continue; end if; -- clinic_private.fu_boleh_kerja(k.id)", 1)])
    m('ME16 tutup: kelompok kontrol ikut ditutup', [("if k.is_kontrol or k.status not in", "if k.status not in", 1)])
    m('ME17 tutup: kasus yang sudah tertutup ditimpa', [("or k.status not in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji') or not clinic_private.fu_boleh_kerja", "or not clinic_private.fu_boleh_kerja", 1)])
    m('ME18 tutup: semua alasan -> Ditutup (tidak ada Ditolak)', [("v_status := case when p_alasan in ('tidak_berminat', 'nomor_salah') then 'Ditolak' else 'Ditutup' end;", "v_status := 'Ditutup';", 1)])
    m('ME19 tutup: tidak_berminat memakai tunda 30 hari', [("when 'tidak_berminat' then s.tunda_tolak_hari", "when 'tidak_berminat' then s.tunda_tutup_hari", 1)])
    m('ME20 tutup: sudah_datang memakai tunda 30 hari', [("case p_alasan when 'sudah_datang' then s.tunda_datang_hari", "case p_alasan when 'sudah_datang' then s.tunda_tutup_hari", 1)])
    m('ME21 tutup: nomor_salah memakai tunda 30 hari', [("when 'nomor_salah' then s.tunda_tolak_hari", "when 'nomor_salah' then s.tunda_tutup_hari", 1)])
    m('ME22 tutup: audit tidak ditulis', [("    perform clinic_private.fu_audit('tutup_kasus',", "    -- perform clinic_private.fu_audit('tutup_kasus',", 1)])
    m('ME23 tutup: catatan tidak dipangkas', [("v_cat := nullif(btrim(coalesce(p_catatan, '')), '');", "v_cat := nullif(coalesce(p_catatan, ''), '');", 1)])
    m('ME24 tutup: Lainnya tanpa catatan diterima', [("if p_alasan = 'lainnya' and (v_cat is null or length(v_cat) < 3) then", "if false and p_alasan = 'lainnya' and (v_cat is null or length(v_cat) < 3) then", 1)])
    m('ME25 tutup: batas 500 kasus dibuang', [("or cardinality(p_kasus) > 500 then", "then", 1)])
    m('ME26 tutup: batas catatan 300 dilonggarkan', [("length(v_cat) > 300", "length(v_cat) > 3000", 1)])
    m('ME27 tutup: alasan asing diterima', [("'sudah_ditangani', 'lainnya') then raise exception 'FU_PARAM: alasan", "'sudah_ditangani', 'lainnya', 'bebas') then raise exception 'FU_PARAM: alasan", 1)])
    m('ME28 tutup: Admin pusat boleh', [("fu_gerbang(array['owner', 'admin_umum', 'petugas']);\n  perform clinic_private.fu_wajib_aktif();\n  if p_kasus is null", "fu_gerbang(array['owner', 'admin_umum', 'admin_pusat', 'petugas']);\n  perform clinic_private.fu_wajib_aktif();\n  if p_kasus is null", 1)])
    m('ME29 tutup: gerbang peran dibuang', [("perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'petugas']);\n  perform clinic_private.fu_wajib_aktif();\n  if p_kasus is null", "-- fu_gerbang(array['owner', 'admin_umum', 'petugas'])\n  perform clinic_private.fu_wajib_aktif();\n  if p_kasus is null", 1)], True)
    m('ME30 tutup: pagar Admin Online dibuang', [("begin\n  perform admin_online_private.deny_admin_online();\n  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'petugas']);", "begin\n  -- admin_online_private.deny_admin_online()\n  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'petugas']);", 1)])
    m('ME31 tutup: flag rilis (fu_wajib_aktif) dibuang', [("  perform clinic_private.fu_wajib_aktif();\n  if p_kasus is null", "  -- clinic_private.fu_wajib_aktif();\n  if p_kasus is null", 1)])
    m('ME32 tutup: kunci baris (for update) dibuang', [("order by x.id for update loop", "order by x.id loop -- for update", 1)])
    m('ME33 hak: followup_tutup_kasus juga untuk anon', [("grant execute on function public.followup_tutup_kasus(uuid[], text, text) to authenticated;", "grant execute on function public.followup_tutup_kasus(uuid[], text, text) to authenticated, anon;", 1)], True)
    m('ME34 hak: fu_menunggu terbuka untuk klien', [("revoke all on function clinic_private.fu_menunggu(text, date, timestamptz, integer, date) from public, anon, authenticated, service_role;", "-- revoke fu_menunggu", 1)], True)
    m('ME35 gerbang md5 pemasangan dibuang', [("if v_md5 <> '%s' then" % OLD_MD5, "if false and v_md5 <> '%s' then" % OLD_MD5, 1)])
    m('ME36 prasyarat "sudah terpasang" dibuang', [("if to_regprocedure('public.followup_tutup_kasus(uuid[],text,text)') is not null or to_regprocedure('clinic_private.fu_menunggu(text,date,timestamptz,integer,date)') is not null then", "if false then", 1)])
    m('ME37 prasyarat tabel dibuang', [("if to_regclass('public.followup_kasus') is null or to_regclass('public.followup_kontak') is null or to_regclass('public.followup_audit') is null or to_regclass('public.followup_setting') is null then", "if false then", 1)])
    m('ME38 prasyarat fungsi dasar dibuang', [("or to_regprocedure('clinic_private.fu_hari()') is null or to_regprocedure('admin_online_private.deny_admin_online()') is null then", "or false then", 1), ("if to_regprocedure('clinic_private.fu_gerbang(text[])') is null or to_regprocedure('clinic_private.fu_boleh_kerja(uuid)') is null or", "if false and to_regprocedure('clinic_private.fu_gerbang(text[])') is null or to_regprocedure('clinic_private.fu_boleh_kerja(uuid)') is null or", 1)])
    m('ME39 tutup memuat penulisan kontak palsu (insert followup_kontak)', [("    v_n := v_n + 1;\n  end loop;", "    insert into public.followup_kontak(kasus_id, customer_id, cabang_id, jenis, saluran, hasil, oleh, request_key) values (k.id, k.customer_id, k.cabang_id, 'kontak', 'manual_wa', 'terkirim', auth.uid(), gen_random_uuid());\n    v_n := v_n + 1;\n  end loop;", 1)])
    m('ME40 sudah_datang diberi status Datang', [("v_status := case when p_alasan in ('tidak_berminat', 'nomor_salah') then 'Ditolak' else 'Ditutup' end;", "v_status := case when p_alasan in ('tidak_berminat', 'nomor_salah') then 'Ditolak' when p_alasan = 'sudah_datang' then 'Datang' else 'Ditutup' end;", 1)])
    return M


def relax(t):
    i, j = t.index('do $check$'), t.index('end $check$;') + len('end $check$;')
    return t[:i] + t[j:]


def run_mutations(c, a):
    only = set((a.only or '').split(',')) - {''}
    prepare(c)
    text0 = cand_text()
    cand_db(c, 'mut_ctl', dp=True)
    rc, p, f, why = run_new_suite(c, 'mut_ctl')
    sc = scen_install(c, 'tpl_main_dp', text0) + scen_race(c, 'tpl_main_dp', text0, 'c')
    check('kontrol: kandidat asli lulus suite baru + skenario (0 gagal)', rc == 0 and not f and all(x[1] for x in sc), why or '; '.join(f[:2]) + ' ' + '; '.join(x[0][:40] for x in sc if not x[1]))
    res, survived = [], []
    for name, subs, relaxed in mutants():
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
            c.clone(db, 'tpl_main_dp')
            try: c.apply(db, mt); how = None
            except RuntimeError as ex: how = str(ex)[-160:]
            if how and not tag:
                res.append((name, 'install')); check('%s: dibunuh saat PASANG (pemeriksaan pemasangan/gerbang/prasyarat)' % name, True, how)
                c.raw('drop database if exists %s with (force)' % db)
                if not relaxed: break
                continue
            if how: check('%s %s: gagal pasang walau dilonggarkan (%s)' % (name, tag, how[:80]), False, how); c.raw('drop database if exists %s with (force)' % db); continue
            rc, p, f, why = run_new_suite(c, db)
            kills = list(f)
            if rc != 0 and not f: kills.append('CRASH ' + why)
            c.raw('drop database if exists %s with (force)' % db)
            for nm, ok, d in scen_install(c, 'tpl_main_dp', mt) + scen_race(c, 'tpl_main_dp', mt, 'm'):
                if not ok: kills.append('FAIL\t' + nm[:70])
            if kills: res.append((name + ' ' + tag, 'asersi')); check('%s %s: dibunuh oleh %d asersi (%s)' % (name, tag, len(kills), kills[0].split('\t')[1][:60] if '\t' in kills[0] else kills[0][:80]), True, '')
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
