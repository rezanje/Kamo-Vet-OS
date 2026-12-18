#!/usr/bin/env python3
"""Template Pesan Pipeline v3 (migrasi *_followup_template_v3_draf.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-followup-template-v3-postgres.py --pg-bin DIR [--json out.json] [--baseline | --digest | --rollback | --mutations [--only M01,M02]] [--attach DIR]
  (default)   rantai + followup_pipeline + tanpa_stop + kandidat: suite supabase/tests/followup_template_v3.sql (fu_sapaan/fu_render_v3/fu_unit dibandingkan dengan KODE PRODUKSI TypeScript lewat cases.json;
              evaluasi per segmen; hak akses; draf nonaktif) harus 0 gagal, juga dengan hak bawaan ala Supabase hosted; suite lama followup_pipeline sesudah migrasi (asersi jumlah naskah disesuaikan).
  --baseline  tanpa kandidat: suite baru harus GAGAL (RED).
  --digest    'tidak ada yang lain berubah': tak satu pun objek lama berubah; hanya objek baru yang ditambah; hanya 3 tabel followup_* berubah isinya; baris data lama identik.
  --rollback  ROLLBACK.sql mengembalikan rantai (objek baru hilang, draf hilang) dan kandidat dapat dipasang ulang.
  --mutations tiap mutan teks migrasi pada klon harus dibunuh oleh suite atau terbukti ekuivalen.
Berkas kasus: CASES (default /opt/data/kamo-cost-missing-evidence/ship-template-v3/cases.json), dibuat oleh gen_cases.py dari kode TypeScript.
Heavy: with_cluster mengambil /opt/data/kamo-heavy-test.lock sendiri (jangan dibungkus flock).
"""
from pathlib import Path
import argparse, importlib.util, json, os, re, sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = sorted(p.name for p in MIGRATIONS.glob('*_followup_template_v3_draf.sql'))[0]
SUITE = ROOT / 'supabase/tests/followup_template_v3.sql'
ROLLBACK = ROOT / 'docs/evidence/2026-12-18-template-pesan-v3/ROLLBACK.sql'
CASES = Path(os.environ.get('V3_CASES', str(ROOT / 'docs/evidence/2026-12-18-template-pesan-v3/cases.json')))
RESULTS = []

_spec = importlib.util.spec_from_file_location('futs', ROOT / 'scripts/test-followup-tanpa-stop-postgres.py')
ts = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(ts)
old = ts.old
DEFPRIV = old.DEFPRIV
TANPA_STOP = (MIGRATIONS / ts.CAND).read_text()
NEW_FN = ['Ffollowup_evaluasi_segmen(uuid)', 'Fclinic_private.fu_bersih(text)', 'Fclinic_private.fu_sapaan(text)', 'Fclinic_private.fu_unit(text,text)', 'Fclinic_private.fu_render_v3(text,jsonb)']


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


def cand_text(): return (MIGRATIONS / CAND).read_text()
def lit(s): return 'null' if s is None else "'" + str(s).replace("'", "''") + "'"


def inject():
    c = json.loads(CASES.read_text())
    out = ['create temp table fu_sap(nama text, harapan text); create temp table fu_unt(cabang text, jenis text, harapan text); create temp table fu_rnd(teks text, ctx jsonb, harapan jsonb); create temp table fu_drf(segmen text, teks text);']
    out.append('insert into fu_sap values ' + ','.join('(%s,%s)' % (lit(x['nama']), lit(x['harapan'])) for x in c['sapaan']) + ';')
    out.append('insert into fu_unt values ' + ','.join('(%s,%s,%s)' % (lit(x['cabang']), lit(x['jenis']), lit(x['harapan'])) for x in c['unit']) + ';')
    out.append('insert into fu_rnd values ' + ','.join('(%s,%s::jsonb,%s::jsonb)' % (lit(x['teks']), lit(json.dumps(x['ctx'], ensure_ascii=False)), lit(json.dumps(x['harapan'], ensure_ascii=False))) for x in c['render']) + ';')
    out.append('insert into fu_drf values ' + ','.join('(%s,%s)' % (lit(x['segmen']), lit(x['teks'])) for x in c['draf']) + ';')
    return '\n'.join(out) + '\n'


def run_suite(c, db):
    sub = db + '_s'
    c.clone(sub, db)
    try: rc, out, err = c.raw(old.prelude() + inject() + SUITE.read_text(), sub)
    finally: c.raw('drop database if exists %s with (force)' % sub)
    lines = out.splitlines()
    why = (([l for l in err.splitlines() if 'ERROR:' in l] or err.strip().splitlines() or [''])[0][:400] if rc else '')
    return rc, [l.split('\t', 1)[1] for l in lines if l.startswith('PASS\t')], [l for l in lines if l.startswith('FAIL\t')], why


MIN_NEW = 31
# Mutan yang terbukti ekuivalen (bukan celah tes).
EKUIVALEN = {
    'M17': "status Datang/Ulang dijaga CHECK tabel (status Datang butuh jumlah_kontak > 0): 'k.jumlah_kontak > 0' tidak dapat dibedakan dari luar",
    'M18': "fu_gerbang() sudah memanggil deny_admin_online() di dalamnya (kunci ADMIN_ONLINE_FUNCTION_DENIED muncul dari gerbang); panggilan langsung di fungsi ini berlapis ganda",
}
# Asersi suite lama yang memang berubah karena migrasi ini: jumlah naskah 16 -> 32 (16 draf; A10, F04, H19), seed 'Halo Kak {nama}' (H01: draf memakai {sapaan}), jumlah fungsi publik followup_* 24 -> 25 (F08, F09: +followup_evaluasi_segmen, STABLE).
EXPECTED_OLD = ['A10', 'F04', 'F08', 'F09', 'H01', 'H19']


def prepare(c):
    for nm, dp in (('tpl_orig', False), ('tpl_orig_dp', True)):
        c.clone(nm); c.apply(nm, (DEFPRIV if dp else '') + old.cand_text()); c.apply(nm, TANPA_STOP)


def cand_db(c, name='cand', dp=False, text=None):
    c.clone(name, 'tpl_orig_dp' if dp else 'tpl_orig'); c.apply(name, text if text is not None else cand_text()); return name


def run_green(c, a):
    prepare(c)
    for nm, dp, lab in (('cand', False, 'GREEN'), ('cand_dp', True, 'GREEN + HAK BAWAAN ala Supabase hosted')):
        cand_db(c, nm, dp)
        rc, passes, fails, why = run_suite(c, nm)
        check('%s suite followup_template_v3 (%d asersi lulus, %d gagal)' % (lab, len(passes), len(fails)), rc == 0 and not fails and len(passes) >= MIN_NEW, why or '; '.join(fails[:3]))
    # suite lama pada rantai sesudah migrasi: asersi jumlah naskah (16) berubah menjadi 32 = perubahan yang diharapkan; sisanya harus tetap hijau
    rc, passes, fails, why = old.run_suite(c, 'cand')
    ids = sorted(f.split('\t')[1].split(' ')[0] for f in fails)
    check('suite lama followup_pipeline sesudah migrasi: %d lulus, %d gagal; gagal = %s (harus tepat himpunan perubahan yang DIHARAPKAN: %s)' % (len(passes), len(fails), ids, EXPECTED_OLD), rc == 0 and ids == EXPECTED_OLD and len(passes) >= old.MIN_ASSERT - 8, why or '; '.join(f[:200] for f in fails))
    rc, passes, fails, why = old.run_suite(c, 'tpl_orig')
    check('suite lama followup_pipeline sebelum migrasi (kontrol): %d lulus, %d gagal' % (len(passes), len(fails)), rc == 0 and not fails, why or '; '.join(fails[:3]))
    try: c.apply('cand', cand_text()); twice = False
    except RuntimeError as ex: twice = 'FU_PRECONDITION' in str(ex)
    check('pemasangan kedua gagal tertutup (FU_PRECONDITION: sudah terpasang)', twice)
    c.clone('nopipe', 'tpl_orig'); c.raw('drop function public.followup_template_simpan(text,text,boolean)', 'nopipe')
    try: c.apply('nopipe', cand_text()); msg = ''
    except RuntimeError as ex: msg = str(ex)
    n = c.raw("select count(*) from public.followup_template where kode like 'D3\\_%'", 'nopipe')[1].strip()
    check('prasyarat hilang (followup_template_simpan): migrasi berhenti FU_PRECONDITION dan tidak meninggalkan draf', 'FU_PRECONDITION' in msg and n == '0', msg[-160:])
    c.clone('prehave', 'tpl_orig'); c.raw("insert into public.followup_template(kode, segmen, judul, teks) values ('D3_X', 'X', 'x', 'Halo {sapaan} aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')", 'prehave')
    try: c.apply('prehave', cand_text()); msg = ''
    except RuntimeError as ex: msg = str(ex)
    check('sudah ada kode D3_*: migrasi berhenti FU_PRECONDITION', 'FU_PRECONDITION' in msg, msg[-160:])
    low = re.sub(r'--[^\n]*', '', cand_text().lower())
    funcs = re.findall(r'create\s+(?:or\s+replace\s+)?function\s+([a-z_.0-9]+)', low)
    check('migrasi hanya MEMBUAT 5 fungsi baru, tidak mengganti fungsi lama (tanpa create or replace)', sorted(funcs) == sorted(['clinic_private.fu_bersih', 'clinic_private.fu_sapaan', 'clinic_private.fu_unit', 'clinic_private.fu_render_v3', 'public.followup_evaluasi_segmen'])
          and 'create or replace' not in low, funcs)
    ins = sorted(set(re.findall(r'insert\s+into\s+(?:public\.)?([a-z_]+)', low)))
    check('migrasi hanya menulis ke followup_template dan followup_template_riwayat (+ audit lewat fu_audit); tanpa update/delete/drop/alter', ins == ['followup_template', 'followup_template_riwayat'] and not re.search(r'^\s*(update|delete\s+from|truncate|drop|alter)\b', low, re.M), ins)
    check('migrasi tidak menyebut WhatsApp, pengirim, followup_segmen (tidak menyambung ke kartu) dan tidak memakai begin/commit', not re.search(r'whatsapp_message_log|wa_engine|kirimwa|openwa|update\s+public\.followup_segmen|^\s*(begin|commit)\s*;', low, re.M))


def run_baseline(c, a):
    prepare(c)
    c.clone('base', 'tpl_orig')
    rc, passes, fails, why = run_suite(c, 'base')
    check('RED baseline: suite baru GAGAL tanpa kandidat (lulus %d, gagal %d; %s)' % (len(passes), len(fails), why[:80]), (rc != 0 or fails) and len(passes) < MIN_NEW, why or '; '.join(fails[:2]))
    n = c.raw("select count(*) from public.followup_template where kode like 'D3\\_%'", 'base')[1].strip()
    check('BASELINE: tidak ada draf D3_* pada rantai tanpa kandidat', n == '0', n)


def run_digest(c, a):
    prepare(c)
    c.clone('old', 'tpl_orig'); c.clone('new', 'tpl_orig')
    for nm in ('old', 'new'): c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', nm)
    c.apply('new', cand_text())
    do, dn = ts.digest_rows(c, 'old'), ts.digest_rows(c, 'new')
    changed = sorted(k for k in do if dn.get(k) != do[k])
    added = sorted(k for k in dn if k not in do)
    check('DIGEST skema: dari %d objek lama (fungsi+ACL, trigger, kolom, constraint, policy, index, RLS/ACL tabel) TIDAK ADA yang berubah atau hilang (berubah: %s)' % (len(do), changed[:5]), len(do) > 5000 and not changed, changed[:5])
    check('DIGEST skema: tambahan = tepat 5 fungsi baru (%s)' % added, added == sorted(NEW_FN), added)
    th_o, th_n = ts.table_hashes(c, 'old'), ts.table_hashes(c, 'new')
    chg = sorted(t for t in th_o if th_o[t] != th_n[t])
    check('isi tabel followup_*: hanya followup_template, followup_template_riwayat, followup_audit yang berubah (%s)' % chg, chg == ['followup_audit', 'followup_template', 'followup_template_riwayat'], chg)
    for t in ('followup_template', 'followup_template_riwayat', 'followup_audit'):
        q = {'followup_template': "select count(*) from public.followup_template where kode not like 'D3\\_%'", 'followup_template_riwayat': "select md5(string_agg(x::text,'|' order by x.id)) from public.followup_template_riwayat x where kode not like 'D3\\_%'",
             'followup_audit': "select md5(string_agg(x::text,'|' order by x.id)) from public.followup_audit x where (x.rincian ->> 'sumber') is distinct from 'migrasi template v3 (draf nonaktif)'"}[t]
        qo = q if t != 'followup_template' else "select count(*) from public.followup_template"
        check('baris lama %s identik sebelum/sesudah (hanya baris D3 / migrasi v3 yang bertambah)' % t, c.raw(qo, 'old')[1].strip() == c.raw(q, 'new')[1].strip() != '', (c.raw(qo, 'old')[1] + '|' + c.raw(q, 'new')[1])[:100])
    q = "select md5(string_agg(x::text, '|' order by x.kode)) from public.followup_template x where kode not like 'D3\\_%'"
    qo = "select md5(string_agg(x::text, '|' order by x.kode)) from public.followup_template x"
    check('16 naskah lama: isi baris (teks, aktif, versi, pelaku) identik byte demi byte', c.raw(qo, 'old')[1].strip() == c.raw(q, 'new')[1].strip() != '')
    q = "select md5(string_agg(row(s.*)::text, '|' order by s.kode)) from public.followup_segmen s"
    check('followup_segmen (prioritas, template_kode) identik', c.raw(q, 'old')[1].strip() == c.raw(q, 'new')[1].strip() != '')
    q = "select md5(string_agg(row(s.*)::text, '|')) from public.followup_setting s"
    check('followup_setting (jeda 7 hari, jam kirim, flag) identik', c.raw(q, 'old')[1].strip() == c.raw(q, 'new')[1].strip() != '')
    q = "select md5(string_agg(row(s.*)::text, '|' order by s.kunci)) from public.followup_aturan s"
    check('followup_aturan identik', c.raw(q, 'old')[1].strip() == c.raw(q, 'new')[1].strip() != '')
    ro, rn = c.raw(old.ROWS, 'old'), c.raw(old.ROWS, 'new')
    check('DIGEST baris data lama (jurnal, pelanggan, profil, invoice, struk, loyalti, flag, WA) tidak berubah', ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2] or rn[2])
    for sig in ('clinic_private.fu_render(text,text,text,text,text,text,jsonb,date,text)', 'clinic_private.fu_naskah(uuid)', 'public.followup_template_simpan(text,text,boolean)', 'public.followup_template_pratinjau(text,text,uuid)', 'public.followup_ringkasan(uuid)',
                'clinic_private.fu_cek(uuid,text,text,timestamptz)', 'public.followup_buka_kartu(uuid)', 'public.followup_template_lama()'):
        qq = "select md5(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '')) from pg_proc p where p.oid = to_regprocedure('%s')" % sig
        r1, r2 = c.raw(qq, 'old')[1].strip(), c.raw(qq, 'new')[1].strip()
        check('fungsi hidup tidak disentuh: %s definisi + ACL identik' % sig.split('(')[0], r1 != '' and r1 == r2, '%s | %s' % (r1[:8], r2[:8]))
    r = c.raw("select admin_online_private.guard_all() || '/' || admin_online_private.fence_all()", 'new')[1].strip()
    check('Admin Online: guard_all()/fence_all() sesudah kandidat menambah apa pun? = %s (diharapkan 0/0)' % r, r == '0/0', r)


def rb_text(): return ROLLBACK.read_text().replace('begin;\n', '', 1).rsplit('commit;', 1)[0]


def run_rollback(c, a):
    prepare(c)
    c.clone('rb', 'tpl_orig'); c.clone('ref', 'tpl_orig')
    c.apply('rb', cand_text())
    rc = c.raw('begin;\n' + rb_text() + '\ncommit;', 'rb')
    check('ROLLBACK.sql berjalan tanpa galat', rc[0] == 0, rc[2][-300:])
    do, dn = ts.digest_rows(c, 'ref'), ts.digest_rows(c, 'rb')
    check('sesudah rollback: digest skema = rantai tanpa kandidat (%d objek, selisih %s)' % (len(do), sorted(k for k in set(do) | set(dn) if do.get(k) != dn.get(k))[:5]), do == dn and len(do) > 5000)
    n = c.raw("select (select count(*) from public.followup_template where kode like 'D3\\_%') || '/' || (select count(*) from public.followup_template)", 'rb')[1].strip()
    check('sesudah rollback: draf D3_* hilang, 16 naskah lama utuh (%s)' % n, n == '0/16', n)
    a2 = c.raw("select count(*) from public.followup_audit where aksi = 'batal_template_v3'", 'rb')[1].strip()
    check('rollback meninggalkan jejak audit batal_template_v3 (riwayat/audit append-only tidak dihapus)', a2 == '1', a2)
    c.clone('rb2', 'rb')
    try: c.apply('rb2', cand_text()); ok = True
    except RuntimeError as ex: ok = False; print(str(ex)[-300:])
    check('kandidat dapat dipasang ulang sesudah rollback', ok)


def mutants(t):
    def m(name, old_, new, cnt=1, first=False): return (name, old_, new, cnt, first)
    return [
        m('M01 fu_sapaan: tabel aksen bergeser', "v_s := translate(coalesce(p_nama, ''), 'ÁÀ", "v_s := translate(coalesce(p_nama, ''), 'ZZÁÀ"),
        m('M02 fu_sapaan: putaran maksimal 2', 'exit when v_n > 12 or v_s', 'exit when v_n > 2 or v_s'),
        m('M03 fu_sapaan: gelar tidak dibuang', "if v_tok = any (v_gelar) then v_s := substr(v_s, length(v_tok) + 2); continue; end if;", ""),
        m('M04 fu_sapaan: cabang di depan tidak dibuang', "elsif left(v_s, length(f) + 1) = f || ' ' then", "elsif false then"),
        m('M05 fu_sapaan: huruf awal tidak kapital', "v_nama1 := upper(left(v_depan, 1)) || lower(substr(v_depan, 2));", "v_nama1 := lower(v_depan);"),
        m('M06 fu_unit: tanpa kata Kamo untuk petshop', "else 'Kamo Petshop' end", "else 'Petshop' end"),
        m('M07 render: telepon pengganti salah', "'0811 1034 110'", "'0811 0000 000'"),
        m('M08 render: minggu dibulatkan ke bawah', "greatest(1, round(v_n / 7))", "greatest(1, floor(v_n / 7))"),
        m('M09 render: batas 60 hari jadi 70', "when v_n < 60 then", "when v_n < 70 then"),
        m('M10 render: nama bulan salah', "'Maret'", "'Mart'"),
        m('M11 render: variabel kosong wajib tidak dilaporkan', "if not (v_kurang ? v_tok) then v_kurang := v_kurang || to_jsonb(v_tok); end if;", "null;"),
        m('M12 render: variabel asing tidak dilaporkan', "if not (v_asing ? v_tok) then v_asing := v_asing || to_jsonb(v_tok); end if;", "null;"),
        m('M13 render: spasi sebelum tanda baca tidak dirapikan', "' +([.,?!;])', '\\1', 'g'", "'ZZ([.,?!;])', '\\1', 'g'"),
        m('M14 render: jenis vaksin tidak dirapikan', "'^vaksin(asi)?\\M\\s*'", "'^zzvaksin(asi)?\\M\\s*'"),
        m('M15 evaluasi: telepon dihitung terkirim', "c.jenis = 'kontak' and c.saluran in ('manual_wa', 'api_wa'))) as terkirim", "c.jenis = 'kontak')) as terkirim"),
        m('M16 evaluasi: booking = tertarik', "c.hasil = 'janji_datang')) as booking", "c.hasil = 'tertarik')) as booking"),
        m('M17 evaluasi: datang tanpa syarat pernah dikontak', "k.status in ('Datang', 'Ulang') and k.jumlah_kontak > 0", "k.status in ('Datang', 'Ulang')"),
        m('M18 evaluasi: pagar Admin Online dicabut (token tetap di komentar)', "perform admin_online_private.deny_admin_online();\n  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);\n  perform clinic_private.fu_wajib_aktif();\n  select coalesce(array_agg(fc.cabang_id), '{}') into v_cab from public.followup_cabang fc where p_cabang is null",
          "-- deny_admin_online dicabut\n  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);\n  perform clinic_private.fu_wajib_aktif();\n  select coalesce(array_agg(fc.cabang_id), '{}') into v_cab from public.followup_cabang fc where p_cabang is null"),
        m('M19 evaluasi: tanpa gerbang peran', "perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);\n  perform clinic_private.fu_wajib_aktif();\n  select coalesce(array_agg(fc.cabang_id), '{}') into v_cab from public.followup_cabang fc where p_cabang is null",
          "perform clinic_private.fu_wajib_aktif();\n  select coalesce(array_agg(fc.cabang_id), '{}') into v_cab from public.followup_cabang fc where p_cabang is null"),
        m('M20 evaluasi: boleh saat menu mati', "perform clinic_private.fu_wajib_aktif();\n  select coalesce(array_agg(fc.cabang_id), '{}') into v_cab from public.followup_cabang fc where p_cabang is null", "select coalesce(array_agg(fc.cabang_id), '{}') into v_cab from public.followup_cabang fc where p_cabang is null"),
        m('M21 evaluasi: filter cabang diabaikan', "where p_cabang is null or fc.cabang_id = p_cabang", "where true or fc.cabang_id = p_cabang"),
        m('M22 hak: fungsi internal terbuka untuk authenticated', "revoke all on function clinic_private.fu_bersih(text), clinic_private.fu_sapaan(text), clinic_private.fu_unit(text, text), clinic_private.fu_render_v3(text, jsonb) from public, anon, authenticated, service_role;",
          "revoke all on function clinic_private.fu_bersih(text), clinic_private.fu_sapaan(text), clinic_private.fu_unit(text, text), clinic_private.fu_render_v3(text, jsonb) from public, anon, service_role;\ngrant execute on function clinic_private.fu_sapaan(text) to authenticated;"),
        m('M23 hak: evaluasi terbuka untuk anon', "revoke all on function public.followup_evaluasi_segmen(uuid) from public, anon, service_role;", "revoke all on function public.followup_evaluasi_segmen(uuid) from public, service_role;"),
        m('M24 draf: satu segmen menunjuk D3 lewat teks berbeda (teks V1b diubah)', "Kalau sudah tahu kapan bisa datang", "Kalau sudah tahu kapan datang"),
        m('M25 riwayat draf tidak ditulis', "insert into public.followup_template_riwayat(kode, versi, teks, aktif, oleh) select kode, versi, teks, aktif, null from public.followup_template where kode like 'D3\\_%';", ""),
        m('M26 audit draf tidak ditulis', "select clinic_private.fu_audit('ubah_naskah', null, null, null, jsonb_build_object('kode', kode, 'versi', 1, 'sumber', 'migrasi template v3 (draf nonaktif)')) from public.followup_template where kode like 'D3\\_%' order by kode;", ""),
    ]


def run_mutations(c, a):
    prepare(c)
    t = cand_text()
    only = set(a.only.split(',')) if a.only else None
    det = {}
    for name, o, n, cnt, _ in mutants(t):
        if only and name.split()[0] not in only: continue
        if t.count(o) != cnt and not (cnt == 1 and t.count(o) >= 1 and name.startswith('M15')): det[name] = 'ANCHOR %d != %d' % (t.count(o), cnt); check(name + ': jangkar ditemukan tepat %d kali' % cnt, False, t.count(o)); continue
        mt = t.replace(o, n, 1)
        db = 'mut_' + name.split()[0].lower()
        try: cand_db(c, db, dp=True, text=mt)
        except RuntimeError as ex:
            det[name] = 'CRASH(apply): ' + str(ex)[-120:]
            check(name + ': mutan gagal dipasang (dibunuh oleh pemeriksaan pasang): ' + str(ex)[-100:], True)
            continue
        rc, passes, fails, why = run_suite(c, db)
        killed = bool(fails) or rc != 0
        eq = EKUIVALEN.get(name.split()[0])
        if not killed and eq:
            det[name] = 'EKUIVALEN: ' + eq
            check(name + ': ' + det[name], True)
            continue
        det[name] = 'KILLED %s' % ('; '.join(f.split('\t')[0][:40] for f in fails[:2]) or why[:80]) if killed else 'SURVIVED'
        check(name + ': ' + det[name], killed, why or '; '.join(fails[:2]))
    return det, [k for k, v in det.items() if v == 'SURVIVED']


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
