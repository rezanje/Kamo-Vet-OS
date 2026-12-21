#!/usr/bin/env python3
"""Native PG17: BEBERAPA racikan dalam satu simpan OBAT KHUSUS rawat inap + urutan kunci stok global.

Rantai penuh migrasi main (tanpa kandidat) dibangun SEKALI -> template tpl_base; tiap varian
(kontrol, baseline, mutan) = `create database ... template tpl_base` + migrasi kandidat (dimutasi) + suite.
  python3 -I scripts/test-ranap-multi-racikan-postgres.py --json out.json              # GREEN (+ regresi suite obat-khusus lama)
  python3 -I scripts/test-ranap-multi-racikan-postgres.py --baseline --json red.json   # RED: tanpa kandidat
  python3 -I scripts/test-ranap-multi-racikan-postgres.py --mutations --json mut.json  # mutan
Tidak ada URL DB/jaringan; semua data fiktif. Jalankan di bawah `flock /opt/data/kamo-heavy-test.lock`.
"""
import argparse
import importlib.util
import json
import os
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
CAND = '20261226700000_inpatient_billables_multi_racikan.sql'


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / filename)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


sys.path.insert(0, str(ROOT / 'scripts'))
okh = load('okh_multi', 'test-ranap-obat-khusus-postgres.py')
hris = load('hris_multi', 'test-hris-cabang-postgres.py')
x, r, c, q, j = okh.x, okh.r, okh.c, okh.q, okh.j
SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
        "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")
DATA_FIX_KEYS = ('koreksi_saldo_awal_fb', 'ralat_saldo_awal', 'sambung_jurnal_pengeluaran', 'saldo_awal_kas_toko_ke_cabang')
MA, MB, MC = r.uid('e', 811), r.uid('e', 812), r.uid('e', 813)  # urut naik: MATERIAL(801) < MA < MB < MC
LOW = x.MATERIAL
SKU = x.SKU
RESULTS = []
VARIANT = {'name': ''}


def check(case, ok, detail):
    RESULTS.append(dict(variant=VARIANT['name'], case=case, status='PASS' if ok else 'FAIL', detail=detail))
    print(RESULTS[-1]['status'], VARIANT['name'], case, json.dumps(detail, ensure_ascii=False, default=str)[:400], flush=True)


def info(case, detail):
    RESULTS.append(dict(variant=VARIANT['name'], case=case, status='INFO', detail=detail))
    print('INFO', VARIANT['name'], case, json.dumps(detail, ensure_ascii=False, default=str)[:600], flush=True)


# ---------------------------------------------------------------- rantai + varian
def build_chain(pg):
    with tempfile.TemporaryDirectory(prefix='empty-mig-', dir='/opt/data') as d:
        (Path(d) / 'supabase/migrations').mkdir(parents=True)
        r.fixture.ROOT = Path(d)
        r.fixture.DisposablePostgres.bootstrap(pg)  # hanya shim auth/storage
    n = 0
    for f in sorted((ROOT / 'supabase/migrations').glob('*.sql')):
        if f.name >= CAND:  # rantai berhenti sebelum kandidat (dan migrasi agen lain sesudahnya)
            continue
        if f.name.startswith('0068'):
            pg.sql("insert into coa_accounts(code,name,type,normal_balance) values('1101','Fictional test cash','ASET','D'),('1102','Fictional test bank','ASET','D') on conflict do nothing;")
        if f.name in hris.SEBELUM:
            pg.sql(hris.SEBELUM[f.name])
        if 'kategori_pengeluaran_rinci' in f.name:
            pg.sql(SEED)
        try:
            pg.sql('begin;\n' + f.read_text() + '\ncommit;')
        except RuntimeError as e:
            if any(k in f.name for k in DATA_FIX_KEYS):
                continue
            raise AssertionError(f'{f.name}: {str(e)[:1200]}') from None
        n += 1
    return n


def setup_extra(h, version):
    h.sql(f"""
insert into public.items(id,code,name,unit,item_type,is_active,is_compound_material,sell_price,buy_price) values
 ({q(MA)},'UJI-MR-A','Bahan A Fiktif','gram','Persediaan',true,true,5000,1000),
 ({q(MB)},'UJI-MR-B','Bahan B Fiktif','gram','Persediaan',true,true,5000,2000),
 ({q(MC)},'UJI-MR-C','Bahan C Fiktif','gram','Persediaan',true,true,5000,3000);
insert into public.stock(warehouse_id,item_id,qty) values({q(r.WH)},{q(MA)},500),({q(r.WH)},{q(MB)},500),({q(r.WH)},{q(MC)},500);
insert into public.stock_layers(warehouse_id,item_id,tanggal,qty_in,qty_left,unit_cost,source) values
 ({q(r.WH)},{q(MA)},current_date-2,10,10,1000,'purchase'),
 ({q(r.WH)},{q(MA)},current_date-1,490,490,1500,'purchase'),
 ({q(r.WH)},{q(MB)},current_date,500,500,2000,'purchase'),
 ({q(r.WH)},{q(MC)},current_date,500,500,3000,'purchase');
""")


def rec(key, ings):
    return dict(request_key=key, dosage_instruction='Instruksi Fiktif', sale_item_id=SKU,
                recipe=dict(recipe_name='Obat Racik Fiktif', dosage_instruction='Instruksi Fiktif', dosage_form='kapsul',
                            ingredients=[dict(item_id=i, quantity=qn, unit='gram', unit_price=5000) for i, qn in ings]))


def save(stay, key, rows, compounds):
    return okh.save(stay, key, rows, compounds)


def snap(h):
    return h.nilai("select jsonb_build_object('stock',(select jsonb_agg(to_jsonb(s) order by item_id) from stock s),"
                   "'layers',(select jsonb_agg(to_jsonb(l) order by id) from stock_layers l),"
                   "'moves',(select count(*) from stock_moves),'recipes',(select count(*) from compounding_recipes),"
                   "'issues',(select count(*) from compound_issues),'rx',(select count(*) from prescription_items),"
                   "'audit',(select count(*) from clinic_inpatient_billable_entries),'sales',(select count(*) from clinic_compound_sales),"
                   "'logs',(select count(*) from inpatient_daily_logs),'journals',(select count(*) from journal_entries))")


def stay_of(h, v):
    return h.nilai(f'select id from inpatient_records where visit_id={q(v)}')


def issues_of(h, key):
    return json.loads(h.nilai(f"select coalesce(jsonb_agg(jsonb_build_array(i.item_id,i.qty::numeric,i.unit_cost::numeric) order by i.item_id,i.unit_cost),'[]'::jsonb) from compound_issues i join compounding_recipes rr on rr.id=i.recipe_id where rr.request_key={q(key)}"))


def qty(h, item):
    return h.angka(f'select qty from stock where warehouse_id={q(r.WH)} and item_id={q(item)}')


# ---------------------------------------------------------------- bagian-bagian suite
def sec_basic(h, db, version):
    v, m = x.visit(h, 1001)
    stay = stay_of(h, v)
    before = {k: qty(h, k) for k in (MA, MB, LOW)}
    logs0 = h.angka(f'select count(*) from inpatient_daily_logs where inpatient_record_id={q(stay)}')
    # 2 racikan custom dalam satu simpan; berbagi bahan A (lapisan FIFO terpisah per racikan).
    R1 = rec('mr-r1', [(MA, 8)])
    R2 = rec('mr-r2', [(MA, 5), (MB, 4)])
    err = h.gagal(save(stay, 'mr-two', [], [R1, R2]), r.DOCTOR)
    check('2 racikan dalam satu simpan berhasil (DOCTOR, SKU master)', not err, dict(error=err))
    if err:
        return
    check('stok per bahan berkurang pas', qty(h, MA) == before[MA] - 13 and qty(h, MB) == before[MB] - 4, dict(a=qty(h, MA), b=qty(h, MB)))
    check('FIFO racikan 1: 8 gram A dari lapisan lama (8x1000)', issues_of(h, 'mr-r1') == [[MA, 8, 1000]], issues_of(h, 'mr-r1'))
    check('FIFO racikan 2: 5 gram A = 2x1000 + 3x1500 (lapisan berikutnya), 4 gram B x2000',
          issues_of(h, 'mr-r2') == [[MA, 2, 1000], [MA, 3, 1500], [MB, 4, 2000]], issues_of(h, 'mr-r2'))
    check('layer sum = stok untuk A dan B',
          h.angka(f'select sum(qty_left) from stock_layers where item_id={q(MA)}') == qty(h, MA)
          and h.angka(f'select sum(qty_left) from stock_layers where item_id={q(MB)}') == qty(h, MB), {})
    check('dua baris resep tertunda (satu per racikan), satu entri audit memuat keduanya',
          h.angka(f"select count(*) from prescription_items p join compounding_recipes cr on cr.id=p.compound_recipe_id where cr.request_key in ('mr-r1','mr-r2') and p.medical_record_id={q(m)}") == 2
          and h.angka("select cardinality(prescription_ids) from clinic_inpatient_billable_entries where request_key='mr-two'") == 2
          and h.angka(f"select count(*) from clinic_compound_sales where request_key in ('mr-r1','mr-r2')") == 2, {})
    check('tanpa laporan harian dan tanpa jurnal/tagihan dini',
          h.angka(f'select count(*) from inpatient_daily_logs where inpatient_record_id={q(stay)}') == logs0
          and h.angka(f'select count(*) from invoice_items ii join invoices i on i.id=ii.invoice_id where i.visit_id={q(v)} and ii.compound_recipe_id is not null') == 0, {})
    # 3 racikan: custom + custom + resmi (versi katalog), dengan baris obat biasa di simpan yang sama.
    v3, m3 = x.visit(h, 1002)
    s3 = stay_of(h, v3)
    b3 = {k: qty(h, k) for k in (MA, MB, LOW, r.ITEM)}
    row = dict(nama_obat='Obat Fiktif', item_id=r.ITEM, qty=2, satuan='pcs', faktor=1, harga=50000, jenis='obat')
    comps = [rec('mr3-a', [(MA, 8)]), rec('mr3-b', [(MA, 5), (MB, 4)]), x.payload(version, 'mr3-official')]
    err = h.gagal(save(s3, 'mr-three', [row], comps), r.DOCTOR)
    check('3 racikan (2 kustom + 1 resmi) + obat biasa dalam satu simpan berhasil', not err, dict(error=err))
    if err:
        return
    check('stok 3 racikan: A-13, B-4, bahan resmi-2; obat biasa belum keluar (baru saat tagihan)',
          qty(h, MA) == b3[MA] - 13 and qty(h, MB) == b3[MB] - 4 and qty(h, LOW) == b3[LOW] - 2 and qty(h, r.ITEM) == b3[r.ITEM],
          dict(a=qty(h, MA), b=qty(h, MB), low=qty(h, LOW)))
    check('FIFO racikan resmi: 2 gram x1000', issues_of(h, 'mr3-official') == [[LOW, 2, 1000]], issues_of(h, 'mr3-official'))
    pend = h.angka(f'select count(*) from prescription_items p where medical_record_id={q(m3)} and not exists(select 1 from invoice_items i where i.prescription_item_id=p.id)')
    check('4 baris tertunda (1 obat + 3 racikan) pada rekam medis yang sama', pend == 4, dict(pending=pend))
    # Tagihan nyata: tiap racikan satu baris, pendapatan 3x20.000 + 2x50.000, HPP racikan 29.500 + HPP obat biasa dari gerak stok.
    item_cost = lambda: h.angka(f'select coalesce(sum(abs(qty)*unit_cost),0) from stock_moves where item_id={q(r.ITEM)} and qty<0')
    ic0 = item_cost()
    err = h.gagal(f"select public.clinic_bill_and_pay_inpatient({q(s3)},{q(v3)},'mr-bill','2026-11-03','[]'::jsonb,null,false,null);", r.OWNER)
    inv = h.nilai(f'select id from invoices where visit_id={q(v3)} order by created_at desc,id desc limit 1')
    no = h.no_tagihan(inv) if inv else None
    check('penagihan nyata mengumpulkan 3 racikan: pendapatan 160k, piutang 160k, HPP = 29.5k racikan (lapisan A sudah 1500 sesudah kunjungan 1) + HPP obat biasa, sekali',
          not err and no is not None and h.saldo_ref('510002', no) == -160000 and h.saldo_ref('150001', no) == 160000
          and h.saldo_ref('600001', no) == 29500 + (item_cost() - ic0) and item_cost() > ic0, dict(error=err, rev=h.saldo_ref('510002', no) if no else None, hpp=h.saldo_ref('600001', no) if no else None, item_delta=item_cost() - ic0,
                     issue_cost=h.angka("select sum(i.qty*i.unit_cost) from compound_issues i join compounding_recipes cr on cr.id=i.recipe_id where cr.request_key like 'mr3-%'"),
                     hpp_lines=h.nilai(f"select jsonb_agg(jsonb_build_array(l.debit,l.credit)) from journal_lines l join journal_entries e on e.id=l.entry_id join coa_accounts a on a.id=l.account_id where a.code='600001' and e.source_ref={q(no)}") if no else None))
    check('tiap racikan tepat satu baris faktur dan stok racikan tidak keluar dua kali',
          h.angka(f"select count(*) from invoice_items ii join compounding_recipes cr on cr.id=ii.compound_recipe_id where ii.invoice_id={q(inv)} and cr.request_key in ('mr3-a','mr3-b','mr3-official')") == 3
          and qty(h, MA) == b3[MA] - 13, {})
    check('jurnal seimbang', h.angka('select count(*) from (select entry_id from journal_lines group by entry_id having sum(debit)<>sum(credit))t') == 0, {})
    return dict(v=v, stay=stay)


def sec_replay(h, db, version):
    v, m = x.visit(h, 1010)
    stay = stay_of(h, v)
    comps = [rec('rp-a', [(MA, 3)]), rec('rp-b', [(MB, 2)])]
    sql = save(stay, 'rp-save', [], comps)
    first = h.nilai(sql, r.DOCTOR)
    s0 = snap(h)
    again = h.nilai(sql, r.DOCTOR)
    check('replay persis idempoten: id sama, tidak ada stok/FIFO/resep/audit ganda', first == again and snap(h) == s0, dict(first=first, again=again))
    err = h.gagal(save(stay, 'rp-save', [], [comps[1], comps[0]]), r.DOCTOR)
    check('replay dengan urutan racikan berbeda = IDEMPOTENCY_CONFLICT, tanpa efek', bool(err and 'IDEMPOTENCY_CONFLICT' in err) and snap(h) == s0, dict(error=err))
    # Dua sesi mengirim simpan identik bersamaan -> satu efek.
    v2, m2 = x.visit(h, 1011)
    s2 = stay_of(h, v2)
    sql2 = save(s2, 'rp-dup', [], [rec('rpd-a', [(MA, 1)]), rec('rpd-b', [(MB, 1)])])
    before = snap(h)
    ev = []
    with c.Session(db, 'dup-obs') as obs, x.session(db, 'dup-a', r.DOCTOR) as a, x.session(db, 'dup-b', r.DOCTOR) as b:
        a.sql('begin;' + sql2)
        b.send('begin;' + sql2)
        c.wait_block(obs, b, a, ev)
        a.sql('commit;')
        res = c.attempt(b)
    after = json.loads(snap(h))
    check('dua simpan identik bersamaan: satu efek (2 resep, 1 audit)', res['ok'] and after['recipes'] == json.loads(before)['recipes'] + 2 and h.angka("select count(*) from clinic_inpatient_billable_entries where request_key='rp-dup'") == 1, dict(result=res))


def sec_atomic(h, db, version):
    v, m = x.visit(h, 1020)
    stay = stay_of(h, v)
    row = dict(nama_obat='Obat Fiktif', item_id=r.ITEM, qty=2, satuan='pcs', faktor=1, harga=50000, jenis='obat')
    s0 = snap(h)
    err = h.gagal(save(stay, 'at-short', [row], [rec('at-a', [(MA, 3)]), rec('at-b', [(MB, 99999)]), rec('at-c', [(MC, 1)])]), r.DOCTOR)
    check('stok racikan ke-2 kurang -> seluruh simpan batal (STOCK_SHORT), tanpa efek sebagian', bool(err and 'STOCK_SHORT' in err) and snap(h) == s0, dict(error=err))
    err = h.gagal(save(stay, 'at-short2', [], [rec('at-d', [(MB, 99999)]), rec('at-e', [(MA, 3)])]), r.DOCTOR)
    check('stok racikan ke-1 kurang -> batal total', bool(err and 'STOCK_SHORT' in err) and snap(h) == s0, dict(error=err))
    err = h.gagal(save(stay, 'at-nostock', [], [rec('at-f', [(MA, 3)]), rec('at-g', [(r.uid('e', 899), 1)])]), r.DOCTOR)
    check('bahan tidak dikenal pada racikan ke-2 -> batal total (pesan penerbit asli)', bool(err and ('INGREDIENT_INVALID' in err or 'RECIPE_INVALID' in err)) and snap(h) == s0, dict(error=err))
    ok_ = h.gagal(save(stay, 'at-after', [], [rec('at-h', [(MA, 3)]), rec('at-i', [(MB, 2)])]), r.DOCTOR)
    check('sesudah kegagalan, simpan benar tetap berhasil (tidak ada kunci/jejak tertinggal)', not ok_, dict(error=ok_))


def sec_guards(h, db, version):
    v, m = x.visit(h, 1030)
    stay = stay_of(h, v)
    s0 = snap(h)
    comps51 = [rec(f'lim-{i}', [(MA, 1)]) for i in range(51)]
    err = h.gagal(save(stay, 'lim', [], comps51), r.DOCTOR)
    check('batas 50 racikan tetap: 51 ditolak ENTRY_INVALID sebelum penerbitan', bool(err and 'ENTRY_INVALID' in err) and snap(h) == s0, dict(error=err))
    err = h.gagal(save(stay, 'rd', [], [rec('g-a', [(MA, 1)]), rec('g-b', [(MB, 1)])]), r.FINANCE)
    check('FINANCE tetap ditolak ACCESS_DENIED (multi-racikan tidak melonggarkan akses)', bool(err and 'ACCESS_DENIED' in err) and snap(h) == s0, dict(error=err))
    err = h.gagal(save(stay, 'rd2', [], [rec('g-c', [(MA, 1)]), rec('g-d', [(MB, 1)])]), r.FIN_LUAR)
    check('akun cabang lain tetap ditolak', bool(err and 'ACCESS_DENIED' in err) and snap(h) == s0, dict(error=err))
    err = h.gagal(save(stay, 'rd3', [], [rec('g-e', [(MA, 1)]), x.payload(version, 'g-f', True, False)]), r.STAFF)
    check('STAFF dengan racikan kustom tanpa SKU tetap ditolak seluruh simpan', bool(err and 'ACCESS_DENIED' in err) and snap(h) == s0, dict(error=err))
    err = h.gagal(save(stay, 'rd4', [], []), r.DOCTOR)
    check('isi kosong tetap ENTRY_INVALID', bool(err and 'ENTRY_INVALID' in err) and snap(h) == s0, dict(error=err))
    err = h.gagal(f"select public.clinic_add_inpatient_billables({q(stay)},'[]'::jsonb,{j([rec('g-x', [(MA, 1)])])},'ab',{q('rd5')});", r.DOCTOR)
    check('alasan terlalu pendek tetap ENTRY_INVALID', bool(err and 'ENTRY_INVALID' in err) and snap(h) == s0, dict(error=err))
    # STAFF boleh multi racikan resmi + master dengan SKU? (peran lama: STAFF hanya resmi). Dua resmi:
    v2, m2 = x.visit(h, 1031)
    s2 = stay_of(h, v2)
    err = h.gagal(save(s2, 'st-two', [], [x.payload(version, 'st-a'), x.payload(version, 'st-b')]), r.STAFF)
    check('STAFF dengan 2 racikan resmi berhasil (peran lama dipertahankan)', not err, dict(error=err))
    # hak akses
    acl = h.nilai("select proacl::text from pg_proc where oid='public.clinic_add_inpatient_billables(uuid,jsonb,jsonb,text,text)'::regprocedure")
    check('hak akses clinic_add_inpatient_billables tidak berubah ({postgres,authenticated})', acl == '{postgres=X/postgres,authenticated=X/postgres}', acl)
    for role in ('anon', 'authenticated', 'service_role'):
        check(f'pembantu kunci tidak dapat dieksekusi {role}',
              h.nilai(f"select case when to_regprocedure('clinic_private.lock_compound_ingredients_ordered(uuid,jsonb)') is null then 'missing' else has_function_privilege('{role}','clinic_private.lock_compound_ingredients_ordered(uuid,jsonb)','execute')::text end") in ('f', 'false'), {})
    check('fungsi tetap SECURITY DEFINER dengan lock_timeout 8s', h.nilai("select (prosecdef and proconfig @> array['lock_timeout=8s'] and proconfig @> array['search_path=\"\"'])::text from pg_proc where oid='public.clinic_add_inpatient_billables(uuid,jsonb,jsonb,text,text)'::regprocedure") == 'true', {})
    toks = ('billing_lock', 'inpatient-entry:', 'v_hash', 'idempotency_conflict', 'for share', 'stay_closed', 'jsonb_array_length(p_compounds)>50', 'access_denied', 'entry_invalid')
    miss = [t for t in toks if h.nilai(f"select (position({q(t)} in lower(pg_get_functiondef('public.clinic_add_inpatient_billables(uuid,jsonb,jsonb,text,text)'::regprocedure)))>0)::text") != 'true']
    check('pagar lain masih ada (koordinator, advisory kunci simpan, cek hash, cabang, batas 50)', not miss, dict(missing=miss))


def outsider_vs(h, db, user, sql, lock_first, then_lock, label):
    """O mengunci baris stok `lock_first`; penyimpan mulai & tertahan oleh O; O lalu meminta `then_lock`.
    Hasil: deadlock terdeteksi (pesan 'deadlock detected') atau keduanya selesai."""
    def lock(item):
        return f"select 1 from public.stock where warehouse_id={q(r.WH)} and item_id={q(item)} for update;"
    ev = []
    with c.Session(db, 'obs-' + label) as obs, c.Session(db, 'out-' + label) as o, x.session(db, 'sav-' + label, user) as a:
        o.sql('begin;' + lock(lock_first))
        a.send('begin;' + sql)
        try:
            c.wait_block(obs, a, o, ev)
            blocked = True
        except (TimeoutError, AssertionError):
            blocked = False
        o.send(lock(then_lock) + 'commit;')
        ro = c.attempt(o, commit=False)
        ra = c.attempt(a)
    dead = any('deadlock detected' in (res.get('error') or '') for res in (ro, ra))
    return dict(deadlock=dead, blocked=blocked, outsider=ro['ok'], saver=ra['ok'], errors=[(res.get('error') or '')[:160] for res in (ro, ra) if not res['ok']])


def sec_conc(h, db, version):
    # Racikan pertama memakai bahan TINGGI (MB), kedua bahan RENDAH (MA): urutan penerbitan menurun.
    cases = []
    v, m = x.visit(h, 1040)
    res = outsider_vs(h, db, r.DOCTOR, save(stay_of(h, v), 'cc-1', [], [rec('cc1-hi', [(MB, 1)]), rec('cc1-lo', [(MA, 1)])]), MA, MB, 'c1')
    check('pengunci stok naik (A lalu B) vs simpan [B, A]: tanpa deadlock, keduanya selesai',
          not res['deadlock'] and res['blocked'] and res['outsider'] and res['saver'], res)
    # Tiga racikan, urutan penerbitan MC, MB, resmi(MATERIAL=terendah): pengunci memulai dari terendah.
    v, m = x.visit(h, 1041)
    res = outsider_vs(h, db, r.DOCTOR, save(stay_of(h, v), 'cc-2', [], [rec('cc2-c', [(MC, 1)]), rec('cc2-b', [(MB, 1)]), x.payload(version, 'cc2-off')]), LOW, MC, 'c2')
    check('3 racikan (MC, MB, resmi) vs pengunci naik mulai dari bahan resmi terendah: tanpa deadlock',
          not res['deadlock'] and res['blocked'] and res['outsider'] and res['saver'], res)
    # Bahan hanya dikenal lewat versi katalog resmi + racikan kustom di tengah.
    v, m = x.visit(h, 1042)
    res = outsider_vs(h, db, r.DOCTOR, save(stay_of(h, v), 'cc-3', [], [rec('cc3-b', [(MB, 1)]), x.payload(version, 'cc3-off')]), LOW, MB, 'c3')
    check('[kustom MB, resmi] vs pengunci (resmi terendah dulu, lalu MB): tanpa deadlock',
          not res['deadlock'] and res['blocked'] and res['outsider'] and res['saver'], res)
    # Muatan rusak tidak membuat pembantu menolak dengan pesan lain: penerbit yang menjawab.
    v, m = x.visit(h, 1043)
    s0 = snap(h)
    err = h.gagal(save(stay_of(h, v), 'cc-4', [], [dict(request_key='cc4', sale_item_id=SKU, recipe=dict(recipe_name='Obat Racik Fiktif', dosage_form='kapsul', ingredients=[dict(item_id='bukan-uuid', quantity=1, unit='gram')]))]), r.DOCTOR)
    check('muatan bahan rusak: ditolak oleh penerbit (bukan pembantu kunci), tanpa efek', bool(err and 'lock_compound_ingredients_ordered' not in err) and snap(h) == s0, dict(error=err))


def both(a, b):
    """Selesaikan KEDUA sesi bersamaan (satu menunggu commit yang lain)."""
    with ThreadPoolExecutor(2) as ex:
        fa, fb = ex.submit(c.attempt, a), ex.submit(c.attempt, b)
        return fa.result(), fb.result()


def sec_stress(h, db, version, rounds=12):
    """Dua simpan bersamaan, urutan racikan terbalik, bahan sama, dua kunjungan/pelanggan berbeda."""
    dead = fails = 0
    errs = []
    t0 = time.monotonic()
    for n in range(rounds):
        va, _ = x.visit(h, 1100 + 2 * n)
        vb, _ = x.visit(h, 1101 + 2 * n)
        a_sql = save(stay_of(h, va), f'st-a-{n}', [], [rec(f'st-a1-{n}', [(MA, 1)]), rec(f'st-a2-{n}', [(MB, 1), (MC, 1)]), rec(f'st-a3-{n}', [(MC, 1)])])
        b_sql = save(stay_of(h, vb), f'st-b-{n}', [], [rec(f'st-b1-{n}', [(MC, 1)]), rec(f'st-b2-{n}', [(MC, 1), (MB, 1)]), rec(f'st-b3-{n}', [(MA, 1)])])
        with x.session(db, f'sa-{n}', r.DOCTOR) as a, x.session(db, f'sb-{n}', r.DOCTOR) as b:
            a.send('begin;' + a_sql)
            b.send('begin;' + b_sql)
            ra, rb = both(a, b)
        if any('deadlock detected' in (res.get('error') or '') for res in (ra, rb)):
            dead += 1
        if not (ra['ok'] and rb['ok']):
            fails += 1
            errs += [(res_.get('error') or '')[:200] for res_ in (ra, rb) if not res_['ok']]
    check(f'{rounds} putaran dua simpan bersamaan berurutan terbalik (3 racikan, bahan A/B/C bersama): 0 deadlock, semua berhasil',
          dead == 0 and fails == 0, dict(deadlocks=dead, failures=fails, errors=errs[:2], seconds=round(time.monotonic() - t0, 1)))


def sec_old(h, db, version):
    """Jalur LAMA (catatan harian dengan beberapa racikan) vs pengunci stok naik. Hanya melaporkan (INFO)."""
    def note(v, m, key, rows):
        return f"select public.clinic_save_inpatient_log_with_status({q(stay_of(h, v))},{q(m)},{j(dict(condition_note='Monitoring Fiktif', log_kind='monitoring'))},'[]'::jsonb,{j(rows)},{q(key)},null);"
    v, m = x.visit(h, 1200)
    res = outsider_vs(h, db, r.OWNER, note(v, m, 'old-1', [rec('old1-hi', [(MB, 1)]), rec('old1-lo', [(MA, 1)])]), MA, MB, 'o1')
    info('JALUR LAMA catatan harian: 2 racikan [MB, MA] vs pengunci stok naik (MA lalu MB)', res)
    dead = fails = 0
    for n in range(8):
        va, ma = x.visit(h, 1210 + 2 * n)
        vb, mb = x.visit(h, 1211 + 2 * n)
        a_sql = note(va, ma, f'old-a-{n}', [rec(f'olda1-{n}', [(MA, 1)]), rec(f'olda2-{n}', [(MB, 1), (MC, 1)]), rec(f'olda3-{n}', [(MC, 1)])])
        b_sql = note(vb, mb, f'old-b-{n}', [rec(f'oldb1-{n}', [(MC, 1)]), rec(f'oldb2-{n}', [(MC, 1), (MB, 1)]), rec(f'oldb3-{n}', [(MA, 1)])])
        with x.session(db, f'oa-{n}', r.OWNER) as a, x.session(db, f'ob-{n}', r.OWNER) as b:
            a.send('begin;' + a_sql)
            b.send('begin;' + b_sql)
            ra, rb = both(a, b)
        if any('deadlock detected' in (res_.get('error') or '') for res_ in (ra, rb)):
            dead += 1
        if not (ra['ok'] and rb['ok']):
            fails += 1
    info('JALUR LAMA catatan harian: 8 putaran dua simpan bersamaan berurutan terbalik, 3 racikan', dict(deadlocks=dead, failures=fails))


SECTIONS = ['basic', 'replay', 'atomic', 'guards', 'conc', 'stress', 'old']


def run(h, db, version, sections, rounds=12):
    for s in SECTIONS:
        if s in sections:
            globals()['sec_' + s](h, db, version) if s != 'stress' else sec_stress(h, db, version, rounds)


def cand_preflight(h):
    check('kandidat terpasang: pembantu kunci ada', h.nilai("select to_regprocedure('clinic_private.lock_compound_ingredients_ordered(uuid,jsonb)') is not null") in ('t', 'true'), {})
    check('pagar COMPOUND_BATCH_UNSUPPORTED sudah tidak ada', h.nilai("select (position('COMPOUND_BATCH_UNSUPPORTED' in pg_get_functiondef('public.clinic_add_inpatient_billables(uuid,jsonb,jsonb,text,text)'::regprocedure))=0)::text") == 'true', {})


# ---------------------------------------------------------------- mutan
def mutants(text):
    def once(old, new, label):
        assert text.count(old) >= 1, label
        return text.replace(old, new)
    relax = ("position('COMPOUND_BATCH_UNSUPPORTED' in pg_get_functiondef(sig::regprocedure))>0", 'false')
    call = "perform clinic_private.lock_compound_ingredients_ordered(v_visit.branch_id,p_compounds);"
    assert text.count(call) == 1
    out = {}
    out['M01_tanpa_prakunci'] = text.replace(call, '-- lock_compound_ingredients_ordered dihapus')
    out['M02_urut_menurun'] = once('order by s.item_id for update loop', 'order by s.item_id desc for update loop', 'desc')
    out['M03_hanya_racikan_pertama'] = once('jsonb_array_elements(p_compounds) c', 'jsonb_array_elements(jsonb_build_array(p_compounds->0)) c', 'first')
    # tanpa cabang versi resmi: bahan resep resmi tidak dikunci lebih dulu
    out['M04_tanpa_bahan_resmi'] = once("else '[]'::jsonb end) ing\n  ) t", "else '[]'::jsonb end) ing where false\n  ) t", 'official')
    out['M05_tanpa_bahan_kustom'] = once("then c.value->'recipe'->'ingredients' else '[]'::jsonb end) ing\n    union", "then c.value->'recipe'->'ingredients' else '[]'::jsonb end) ing where false\n    union", 'custom')
    guard_new = " -- Beberapa racikan boleh dalam satu simpan (maks 50, dicek di atas); kunci stok bahan semua racikan\n -- diambil berurutan sebelum penerbitan (clinic_private.lock_compound_ingredients_ordered).\n"
    assert text.count("d:=replace(d,guard,'" + guard_new + "');") == 1
    m = text.replace("d:=replace(d,guard,'" + guard_new + "');", 'null;').replace(*relax)
    out['M06_pagar_satu_racikan_tetap'] = m
    out['M07_hak_pembantu_dibuka'] = text.replace('revoke all on function clinic_private.lock_compound_ingredients_ordered(uuid,jsonb) from public,anon,authenticated,service_role;',
                                                  'grant execute on function clinic_private.lock_compound_ingredients_ordered(uuid,jsonb) to authenticated;')
    out['M08_tanpa_kunci_baris_stok'] = once('where s.warehouse_id=v_wh and s.item_id=any(v_items) order by s.item_id for update loop',
                                             'where s.warehouse_id=v_wh and s.item_id=any(v_items) order by s.item_id loop', 'nolock')
    out['M09_hanya_gudang'] = once('where s.warehouse_id=v_wh and s.item_id=any(v_items) order by s.item_id for update loop',
                                   'where false and s.warehouse_id=v_wh and s.item_id=any(v_items) order by s.item_id for update loop', 'whonly')
    return out


def apply_cand(pg, db, text):
    pg.sql(f'create database {db} template tpl_base;')
    os.environ['PGDATABASE'] = db
    pg.sql('begin;\n' + text + '\ncommit;')


def new_db(pg, db):
    pg.sql(f'create database {db} template tpl_base;')
    os.environ['PGDATABASE'] = db


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--baseline', action='store_true')
    p.add_argument('--mutations', action='store_true')
    p.add_argument('--only', default='')
    p.add_argument('--rounds', type=int, default=12)
    p.add_argument('--json', type=Path, required=True)
    p.add_argument('--no-legacy', action='store_true')
    a = p.parse_args()
    cand_text = (ROOT / 'supabase/migrations' / CAND).read_text()
    try:
        with x.LocalPostgres(r.BIN) as pg:
            os.environ.pop('PGDATABASE', None)
            t0 = time.time()
            n = build_chain(pg)
            pg.sql('create database tpl_base template postgres;')
            print(f'rantai {n} migrasi (tanpa kandidat) {time.time() - t0:.0f}s', flush=True)

            def variant(name, text, sections, legacy=False):
                VARIANT['name'] = name
                db = 'v_' + name.lower().replace('-', '_')[:40]
                if text is None:
                    new_db(pg, db)
                else:
                    try:
                        apply_cand(pg, db, text)
                    except RuntimeError as e:
                        info('migrasi gagal dipasang (mutan mati saat pasang)', str(e)[:300])
                        return
                try:
                    h = x.Harness(pg)
                    version = x.setup(h)
                    setup_extra(h, version)
                    if text is not None:
                        cand_preflight(h)
                    run(h, pg, version, sections, a.rounds)
                    if legacy:
                        VARIANT['name'] = name + '/obat-khusus-lama'
                        h2 = x.Harness(pg)
                        new_db(pg, db + '_legacy')
                        apply = 'begin;\n' + cand_text + '\ncommit;'
                        pg.sql(apply)
                        v2 = x.setup(h2)
                        okh.RESULTS.clear()
                        okh.run(h2, pg, v2)
                        for row in okh.RESULTS:
                            RESULTS.append(dict(variant=VARIANT['name'], case=row['case'], status=row['status'], detail=row['detail']))
                except Exception as e:  # noqa: BLE001
                    check('HARNESS ' + name, False, str(e)[:600])
                finally:
                    os.environ.pop('PGDATABASE', None)

            if a.baseline:
                variant('BASELINE', None, {'basic', 'atomic', 'conc', 'guards'})
            elif a.mutations:
                allm = mutants(cand_text)
                only = [s for s in a.only.split(',') if s]
                variant('KONTROL', cand_text, {'basic', 'conc', 'guards'}) if not only else None
                for name, text in allm.items():
                    if only and name not in only:
                        continue
                    variant(name, text, {'basic', 'conc', 'guards', 'stress'} if name == 'M01_tanpa_prakunci' else {'basic', 'conc', 'guards'})
            else:
                variant('GREEN', cand_text, set(SECTIONS), legacy=not a.no_legacy)
    except Exception as e:  # noqa: BLE001
        check('HARNESS', False, str(e)[:800])
    totals = {s: sum(row['status'] == s for row in RESULTS) for s in ('PASS', 'FAIL', 'INFO')}
    per = {}
    for row in RESULTS:
        per.setdefault(row['variant'], {'PASS': 0, 'FAIL': 0, 'INFO': 0})[row['status']] += 1
    a.json.write_text(json.dumps(dict(totals=totals, per_variant=per, cases=RESULTS), indent=1, ensure_ascii=False, default=str))
    print('TOTAL', totals, json.dumps(per), flush=True)
    if a.mutations:
        survivors = [k for k, v in per.items() if k not in ('KONTROL',) and v['FAIL'] == 0]
        print('SURVIVORS', survivors, flush=True)
        return int(bool(survivors) or per.get('KONTROL', {}).get('FAIL', 0) > 0)
    return int(totals['FAIL'] > 0)


if __name__ == '__main__':
    sys.exit(main())
