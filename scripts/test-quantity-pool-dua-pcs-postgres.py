#!/usr/bin/env python3
"""Promo campur varian 2 PCS Rp38.000 (migrasi 20261231600000). PostgreSQL 17 asli sekali pakai, data fiktif, tanpa URL database.

  flock /opt/data/kamo-heavy-test.lock python3 -I scripts/test-quantity-pool-dua-pcs-postgres.py [--json out.json] [--only red,green,...] [--serve DIR | --attach DIR]
Rantai = semua migrasi sebelum kandidat (sekali), lalu tiap bagian memakai klon:
  red        suite tanpa kandidat harus GAGAL pada asersi aturan baru, sedangkan asersi perilaku lama tetap lulus
  green      suite dengan kandidat 0 gagal, termasuk silang TS vs SQL (alokasi dari src/lib/promo-quantity-pool.ts diposting lewat RPC kasir)
  tetangga   suite lama (pool, promo paket, syarat-hasil, ubah struk, edit promo) sama hasilnya tanpa dan dengan kandidat
  digest     tidak ada objek lain yang berubah; ROLLBACK mengembalikan keadaan semula
  pagar      definisi yang berubah atau pemasangan kedua ditolak tanpa sisa
  balapan    dua sesi mengaktifkan pool yang tumpang tindih: satu menunggu lalu ditolak
  data       berkas docs/rilis/2027-01-01-promo-2pcs dijalankan apa adanya pada tiruan promo live
  mutasi     tiap mutan migrasi harus dibunuh suite
"""
from pathlib import Path
import argparse, importlib.util, json, os, re, subprocess, sys, tempfile, threading, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIG = ROOT / 'supabase/migrations'
TESTS = ROOT / 'supabase/tests'
CAND = '20261231600000_quantity_pool_dua_pcs.sql'
ROLLBACK = ROOT / 'docs/rollback/2026-12-29-quantity-pool-dua-pcs-ROLLBACK.sql'
RILIS = ROOT / 'docs/rilis/2027-01-01-promo-2pcs'
_s = importlib.util.spec_from_file_location('lgrun', ROOT / 'scripts/test-grooming-loyalti-postgres.py')
lg = importlib.util.module_from_spec(_s); _s.loader.exec_module(lg)
HASIL = []
# Tanpa kandidat, asersi ini sudah benar (perilaku lama atau penolakan yang memang sudah ada). Selebihnya harus RED.
LAMA = ('A2', 'A3', 'C1', 'C2', 'C4', 'C5', 'D7', 'D8', 'E1', 'E2', 'E4')


def cek(nama, ok, info=''):
    HASIL.append(dict(case=nama, status='PASS' if ok else 'FAIL', detail=str(info)[:900]))
    print(HASIL[-1]['status'], nama, '' if ok else str(info)[:900], flush=True)
    return ok


def cand(): return (MIG / CAND).read_text()


def prelude():
    t = (TESTS / 'quantity_pool_pricing.sql').read_text()
    return t[:t.index('-- Authoritative saved-mode protection')]


def silang():
    """Alokasi dihitung modul TS yang dipakai aplikasi, lalu diposting; guard SQL harus setuju per rupiah."""
    kode = '''
import { allocateQuantityPool, parseQuantityPoolRule } from %s;
let s = 20270101; const acak = n => (s = (s * 48271) %% 2147483647) %% n;
const BOLT = ["DRC8993374326970", "DRC8993374326987", "DRC8993374326994"], out = [];
const dasar = { version: 1, unit: "PCS", normal_price: 20000 };
for (const [nama, tiers] of [["baru", [{ qty: 2, total: 38000 }]], ["lama", [{ qty: 6, total: 110000 }, { qty: 2, total: 38000 }]]]) {
  const rule = parseQuantityPoolRule({ ...dasar, tiers });
  if (!rule) { out.push({ nama, tolak: true }); continue; }
  for (let i = 0; i < 40; i++) {
    const baris = Array.from({ length: 1 + acak(5) }, (_, n) => ({ id: String(n), k: BOLT[acak(3)], qty: 1 + acak(5) }));
    const a = allocateQuantityPool(rule, baris.map(({ id, qty }) => ({ id, qty })));
    out.push({ nama, baris: baris.map(b => ({ k: b.k, q: b.qty, d: a[b.id] })) });
  }
}
console.log(JSON.stringify(out));''' % json.dumps((ROOT / 'src/lib/promo-quantity-pool.ts').as_uri())
    r = subprocess.run(['node', '--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', kode], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr[-800:]
    kasus = json.loads(r.stdout)
    # Baris yang potongannya 0 tetap harus mengklaim promo bila keranjang mendapat potongan: dipakai varian jual_penuh.
    sql = ["reset role; update stock set qty = 100000; update stock_layers set qty_in = 100000, qty_left = 100000;"]
    for nama in ('lama', 'baru'):
        pid = ('b2' if nama == 'baru' else 'f2') + '000000-0000-4000-8000-000000000001'
        sql.append("reset role; select pg_temp.kalender('%s'); set local role authenticated; select pg_temp.sebagai(1);" % ('1jan' if nama == 'baru' else '31des'))
        ks = [k for k in kasus if k['nama'] == nama]
        nilai = ','.join("(%d,'%s'::jsonb)" % (i, json.dumps(k['baris'])) for i, k in enumerate(ks) if 'baris' in k) or "(-1,'[]'::jsonb)"
        sql.append("with h as materialized (select n, pg_temp.jual('P2.S%s'||n, b, '%s') m from (values %s) v(n,b)) select pg_temp.cek('S-%s silang TS vs SQL aturan %s: %d keranjang acak', count(*) = 40 and bool_and(m = 'OK'), string_agg(distinct m, '; ') filter (where m <> 'OK')) from h;"
                   % (nama, pid, nilai, nama, nama, len(ks)))
    return '\n'.join(sql)


def suite(c, db, teks=None):
    sub = db + '_s'; c.clone(sub, db)
    try:
        rc, out, err = c.raw(teks or prelude() + (TESTS / 'quantity_pool_dua_pcs.sql').read_text().replace('-- @SILANG@', silang()), sub)
    finally: c.raw('drop database if exists %s with (force)' % sub)
    baris = out.splitlines()
    galat = '' if rc == 0 else ([l for l in err.splitlines() if 'ERROR' in l] or [err[-300:]])[0]
    return [l[5:] for l in baris if l.startswith('PASS\t')], [l[5:] for l in baris if l.startswith('FAIL\t')], galat


def lama(label): return label.split(' ')[0] in LAMA or label.startswith('S-lama')


def b_red(c):
    c.clone('p2red'); ps, fs, g = suite(c, 'p2red')
    print('  RED gagal:', *('\n     ' + f[:170] for f in fs))
    cek('RED tanpa kandidat: %d gagal, %d lulus' % (len(fs), len(ps)), not g and len(fs) >= 18, g)
    cek('RED: yang gagal hanya asersi aturan baru; asersi perilaku lama tetap lulus', not [f for f in fs if lama(f)], [f for f in fs if lama(f)])
    cek('RED: aturan 2 PCS (A1, B1, C0, D1, D2) memang gagal tanpa kandidat', {'A1', 'B1', 'C0', 'D1', 'D2'} <= {f.split(' ')[0] for f in fs})


def b_green(c):
    ps, fs, g = suite(c, 'p2cand')
    cek('GREEN dengan kandidat: %d asersi lulus, %d gagal' % (len(ps), len(fs)), not g and not fs and len(ps) >= 50, g or fs)


def b_tetangga(c):
    def jalan(db, teks):
        sub = db + '_n'; c.clone(sub, db); rc, out, err = c.raw(teks, sub); c.raw('drop database if exists %s with (force)' % sub)
        bersih = lambda x: re.sub(r'[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{32}|\d\d:\d\d:\d\d[.\d+]*|psql:[^ ]*:\d+: ', '', x)
        return rc, bersih(out), ([l for l in bersih(err).splitlines() if 'ERROR' in l] or [''])[0], len(re.findall(r'PASS', out + err))
    c.clone('p2base')
    # promo_edit dan promo_package_total memakai awalan fixture POS (sama seperti pelari aslinya); tanpa itu keduanya gagal di baris pertama dan 'sama' tidak membuktikan apa pun.
    awalan = (TESTS / 'pos_split_payments.sql').read_text().split('set local role authenticated;')[0]
    for n in ('quantity_pool_pricing', 'pos_sale_edit', 'ubah_struk_owner_promo_belum_dibayar', 'promo_package_total', 'promo_edit', 'promo_kadaluarsa', 'cashier_atomic_fifo_floor', 'pos_split_payments'):
        t = (awalan if n in ('promo_package_total', 'promo_edit') else '') + (TESTS / (n + '.sql')).read_text()
        a, b = jalan('p2base', t), jalan('p2cand', t)
        cek('TETANGGA %s: rc %d/%d, %d/%d PASS, keluaran sama tanpa vs dengan kandidat%s' % (n, a[0], b[0], a[3], b[3], '' if a[0] == 0 else ' (sudah gagal di main: %s)' % a[2][:90]), a[0] == b[0] and a[2] == b[2] and a[3] == b[3], (a[2], b[2]))


DIGEST = r"""select md5(string_agg(x, E'\n' order by x)) || '|' || count(*) from (
 select 'f ' || p.oid::regprocedure || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') x from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') %s
 union all select 't ' || tgrelid::regclass || pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
 union all select 'c ' || conrelid::regclass || conname || pg_get_constraintdef(oid) || convalidated from pg_constraint where conrelid <> 0 %s
 union all select 'i ' || indexdef from pg_indexes where schemaname = 'public' %s
 union all select 'r ' || c.oid::regclass || coalesce(c.relacl::text, '') || c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'
 union all select 'p ' || tablename || policyname || coalesce(qual, '') || coalesce(with_check, '') from pg_policies
 union all select 'd ' || md5(coalesce(string_agg(p::text, ',' order by p.id), '')) from public.promos p) q"""


def b_digest(c):
    penuh = DIGEST % ('', '', '')
    luar = DIGEST % (" and p.proname not in ('quantity_pool_target_guard','quantity_pool_finalize_guard')", " and conname not in ('promos_discount_mode_valid','quantity_pool_active_scope_period')", " and indexname not like 'quantity_pool_active_scope%'")
    c.clone('p2dig'); a = c.raw(penuh, 'p2dig')[1].strip(); la = c.raw(luar, 'p2dig')[1].strip()
    c.apply('p2dig', cand()); b = c.raw(penuh, 'p2dig')[1].strip(); lb = c.raw(luar, 'p2dig')[1].strip()
    cek('DIGEST: hanya 2 fungsi, 1 CHECK, dan 1 kendala pengganti indeks yang berubah', la == lb and a != b and int(la.split('|')[1]) > 1000, (la, lb))
    c.apply('p2dig', ROLLBACK.read_text()); r = c.raw(penuh, 'p2dig')[1].strip()
    cek('ROLLBACK mengembalikan semua definisi persis', r == a, (a, r))
    c.apply('p2dig', cand()); cek('Pasang ulang setelah rollback berhasil dan sama', c.raw(penuh, 'p2dig')[1].strip() == b)


def b_pagar(c):
    def tolak(nama, siapkan, pola, teks=None, asal=None):
        c.clone('p2pg', asal or 'postgres')
        if siapkan:
            rc, _, e = c.raw(siapkan, 'p2pg'); assert rc == 0, e[-300:]
        s = DIGEST % ('', '', ''); a = c.raw(s, 'p2pg')[1]
        try: c.apply('p2pg', teks or cand()); m = 'TERPASANG'
        except RuntimeError as x: m = str(x)
        cek('PAGAR %s: ditolak tanpa sisa' % nama, bool(re.search(pola, m)) and c.raw(s, 'p2pg')[1] == a, m[-300:])
    ubah = "do $d$ declare s text := pg_get_functiondef('public.%s()'::regprocedure); begin execute replace(s, %s, %s); end $d$"
    tolak('pemasangan kedua', None, 'POOL2_DRIFT', asal='p2cand')
    tolak('rumus guard berubah', ubah % ('quantity_pool_finalize_guard', "'floor(q/6)*10000'", "'floor(q/6)*10001'"), 'POOL2_DRIFT.*jangkar 3')
    tolak('bentuk di guard berubah', ubah % ('quantity_pool_finalize_guard', "'\"total\":110000'", "'\"total\":111000'"), 'POOL2_DRIFT.*jangkar 2')
    tolak('guard barang berubah', ubah % ('quantity_pool_target_guard', "'other.is_active and'", "'other.is_active  and'"), 'POOL2_DRIFT.*jangkar 1')
    tolak('CHECK hilang', 'alter table promos drop constraint promos_discount_mode_valid', 'POOL2_DRIFT')
    tolak('indeks lama hilang', 'drop index quantity_pool_active_scope_unique', 'POOL2_DRIFT')
    siap = LIVE + (RILIS / 'APPLY.sql').read_text().replace('sudah_rilis boolean := false', 'sudah_rilis boolean := true')
    tolak('rollback selagi promo 2 PCS aktif', siap, 'POOL2_ROLLBACK: masih ada', ROLLBACK.read_text(), 'p2cand')


def b_balapan(c):
    siap = LIVE + "insert into promos(id,name,promo_type,is_active,auto_apply,discount_type,discount_value,min_qty,kelipatan,valid_from,valid_until,rule) select ('b2000000-0000-4000-8000-00000000000'||n)::uuid,'Balap '||n,'diskon_produk',false,true,'nominal',1,2,true,'2027-01-01','2027-12-31',jsonb_set(rule,'{quantity_pool,tiers}','[{\"qty\":2,\"total\":38000}]') from promos, generate_series(1,2) n where id='2138fdb6-c5db-406f-a447-77dc266ffc9e'; insert into promo_items select ('b2000000-0000-4000-8000-00000000000'||n)::uuid,item_id from promo_items, generate_series(1,2) n where promo_id='2138fdb6-c5db-406f-a447-77dc266ffc9e';"
    c.clone('p2bal', 'p2cand'); rc, _, e = c.raw(siap, 'p2bal'); assert rc == 0, e[-400:]
    r = {}
    def sesi(n, jeda):
        r[n] = c.raw("begin; update promos set is_active=true where id='b2000000-0000-4000-8000-00000000000%d'; select pg_sleep(%s); commit;" % (n, jeda), 'p2bal')
    t1 = threading.Thread(target=sesi, args=(1, 2)); t1.start(); time.sleep(.8); t2 = threading.Thread(target=sesi, args=(2, 0)); t2.start(); time.sleep(.5)
    tunggu = c.raw("select count(*) from pg_stat_activity where datname='p2bal' and wait_event_type='Lock'", 'p2bal')[1].strip()
    t1.join(); t2.join()
    aktif = c.raw("select count(*) from promos where is_active and valid_from='2027-01-01'", 'p2bal')[1].strip()
    cek('BALAPAN: aktivasi kedua menunggu lalu ditolak, hanya satu aktif', r[1][0] == 0 and r[2][0] != 0 and 'quantity_pool_active_scope_period' in r[2][2] and tunggu == '1' and aktif == '1', (tunggu, aktif, r[2][2][-200:]))


# Tiruan baris promo live (id, aturan, tanggal, barang) seperti dibaca 29 Des 2026; barang dan cabang fiktif.
LIVE = """set session_replication_role=replica;
insert into items(id,code,name,unit,item_type,sell_price,buy_price,is_active) select gen_random_uuid(),k,'Fiktif '||k,'PCS','Persediaan',h,0,true from (values
 ('DRC8993374326970',20000),('DRC8993374326987',20000),('DRC8993374326994',20000),('DRC8994125000064',20000),('DRC8994125000118',20000),('DRC8993374326703',19000)) v(k,h);
insert into promos(id,name,promo_type,is_active,auto_apply,discount_type,discount_value,min_qty,kelipatan,valid_from,valid_until,branch_ids,rule)
 select id::uuid,nama,'diskon_produk',true,true,'nominal',nilai,mq,kel,dari::date,'2026-12-31',cab,aturan::jsonb from (values
 ('2138fdb6-c5db-406f-a447-77dc266ffc9e','Bolt',1,2,true,'2026-11-01',null::uuid[],'{"discount_mode":"quantity_pool","quantity_pool_scope":"bolt_800gr","quantity_pool":{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":6,"total":110000},{"qty":2,"total":38000}]}}'),
 ('8ad9a2de-9c85-4c93-82cc-eb1f5cf187f1','Cat',1,2,true,'2026-11-01',null,'{"discount_mode":"quantity_pool","quantity_pool_scope":"cat_choize_adult","quantity_pool":{"version":1,"unit":"PCS","normal_price":20000,"tiers":[{"qty":6,"total":110000},{"qty":2,"total":38000}]}}'),
 ('d086b412-830e-474a-9b5d-f8d134ed943b','CHESTER',2000,2,false,'2026-11-02',array(select gen_random_uuid() from generate_series(1,10)),'{"discount_mode":"package_total"}'),
 ('f2aee086-3c44-4c42-8fed-a022efc51d5c','Promo Chester',14000,6,false,'2026-11-02',null,'{"discount_mode":"package_total"}')) v(id,nama,nilai,mq,kel,dari,cab,aturan);
insert into promo_items(promo_id,item_id) select p.id,i.id from (values ('2138fdb6-c5db-406f-a447-77dc266ffc9e'::uuid,array['DRC8993374326970','DRC8993374326987','DRC8993374326994']),
 ('8ad9a2de-9c85-4c93-82cc-eb1f5cf187f1',array['DRC8994125000064','DRC8994125000118']),('d086b412-830e-474a-9b5d-f8d134ed943b',array['DRC8993374326703']),('f2aee086-3c44-4c42-8fed-a022efc51d5c',array['DRC8993374326703'])) p(id,k)
 join items i on i.code=any(p.k);
set session_replication_role=origin;
"""


def b_data(c):
    f = lambda n: (RILIS / n).read_text()
    siap_rilis = f('APPLY.sql').replace('sudah_rilis boolean := false', 'sudah_rilis boolean := true'); assert siap_rilis != f('APPLY.sql')
    md5 = "select md5(string_agg(p::text,'|' order by id)) from promos p where id::text not like 'b0270101%' {}"
    c.clone('p2d', 'p2cand'); rc, _, e = c.raw(LIVE, 'p2d'); assert rc == 0, e[-500:]
    q = lambda s: c.raw(s, 'p2d')[1].strip()
    lulus = lambda: q(f('READBACK.sql')).split('|')[3:5]
    baru = "select count(*) from promos where valid_from='2027-01-01'"; awal = q(md5.format(''))
    r = c.raw(f('APPLY.sql'), 'p2d'); cek('DATA berkas apa adanya menolak sebelum aplikasi dinyatakan rilis', r[0] != 0 and 'aplikasi baru belum' in r[2] and q(baru) == '0', r[2][-200:])
    c.clone('p2d0'); c.raw(LIVE, 'p2d0'); r = c.raw(siap_rilis, 'p2d0'); cek('DATA menolak bila migrasi belum terpasang', r[0] != 0 and 'migrasi 20261231600000 belum' in r[2], r[2][-200:])
    r = c.raw("update items set sell_price=21000 where code='DRC8994125000118';" + siap_rilis, 'p2d'); cek('DATA harga normal berubah: ditolak, Bolt juga tidak dibuat', r[0] != 0 and 'barang cat_choize_adult berubah' in r[2] and q(baru) == '0', r[2][-200:])
    q("update items set sell_price=20000 where code='DRC8994125000118'")
    r = c.raw(siap_rilis, 'p2d'); cek('DATA APPLY berhasil, readback semua_lulus sampai 2027-12-31', r[0] == 0 and lulus() == ['t', '2027-12-31'], (r[2][-300:], lulus()))
    cek('DATA promo 2026 dan Chester tidak berubah satu kolom pun', q(md5.format('')) == awal)
    r = c.raw(siap_rilis, 'p2d'); cek('DATA dijalankan dua kali: ditolak', r[0] != 0 and 'sudah ada' in r[2], r[2][-200:])
    r = c.raw(f('CADANGAN-APPLY.sql'), 'p2d'); cek('DATA cadangan ditolak selagi promo campur varian 2027 aktif', r[0] != 0 and 'cadangan tidak diperlukan' in r[2], r[2][-200:])
    r = c.raw(f('BATAL.sql'), 'p2d'); cek('DATA BATAL mematikan tepat dua promo 2027', r[0] == 0 and len(r[1].splitlines()) == 2 and q(baru + ' and is_active') == '0' and q(md5.format('')) == awal and lulus()[0] == 'f')
    c.clone('p2d2', 'p2cand'); c.raw(LIVE, 'p2d2'); r = c.raw(siap_rilis.replace("date := '2027-12-31'", "date := '2027-06-30'"), 'p2d2')
    cek('DATA satu parameter tanggal mengatur kedua promo', c.raw("select count(*) from promos where valid_until='2027-06-30'", 'p2d2')[1].strip() == '2', r[2][-200:])
    lain = md5.format("and id<>'d086b412-830e-474a-9b5d-f8d134ed943b'"); la = q(lain)
    r = c.raw(f('CHESTER-APPLY.sql'), 'p2d'); cek('CHESTER hanya promo 2 PCS yang diperpanjang; 6 PCS tetap 31 Des 2026', r[0] == 0 and q(lain) == la and q("select valid_until from promos where name='CHESTER'") == '2027-12-31' and q("select valid_until from promos where name='Promo Chester'") == '2026-12-31', r[2][-200:])
    r = c.raw(f('CHESTER-APPLY.sql'), 'p2d'); cek('CHESTER dijalankan dua kali: ditolak', r[0] != 0 and 'tidak seperti yang diperiksa' in r[2])
    c.raw(f('CHESTER-BATAL.sql'), 'p2d'); cek('CHESTER BATAL mengembalikan persis', q(md5.format('')) == awal)
    # Pilihan B: promo berulang sebagai baris baru; tidak boleh hidup bersama pilihan A.
    b_ = "select count(*)||'|'||coalesce(bool_and(kelipatan and discount_value=2000 and min_qty=2 and cardinality(branch_ids)=10 and valid_until='2027-12-31')::text,'') from promos where id='b0270101-0000-4000-8000-000000000021' and is_active"
    r = c.raw("update items set sell_price=18000 where code='DRC8993374326703';" + f('CHESTER-ULANG-APPLY.sql'), 'p2d'); cek('CHESTER B harga normal berubah: ditolak tanpa sisa', r[0] != 0 and 'harga normal Rp19.000 berubah' in r[2] and q(b_) == '0|' , r[2][-200:])
    q("update items set sell_price=19000 where code='DRC8993374326703'")
    r = c.raw(f('CHESTER-ULANG-APPLY.sql'), 'p2d'); cek('CHESTER B terpasang mulai 1 Jan, baris lama tidak berubah', r[0] == 0 and q(b_) == '1|true' and q(md5.format('')) == awal, (r[2][-200:], q(b_)))
    r = c.raw(f('CHESTER-APPLY.sql'), 'p2d'); cek('CHESTER A ditolak selagi B aktif', r[0] != 0 and 'pilih salah satu' in r[2], r[2][-200:])
    r = c.raw(f('CHESTER-ULANG-BATAL.sql') + f('CHESTER-APPLY.sql'), 'p2d'); cek('CHESTER B dibatalkan lalu A berhasil', r[0] == 0 and q(b_) == '0|', r[2][-200:])
    q("delete from promo_items where promo_id='b0270101-0000-4000-8000-000000000021'; delete from promos where id='b0270101-0000-4000-8000-000000000021'")
    r = c.raw(f('CHESTER-ULANG-APPLY.sql'), 'p2d'); cek('CHESTER B ditolak selagi A sudah memperpanjang', r[0] != 0 and 'sudah diperpanjang' in r[2], r[2][-200:])
    # Cadangan harus jalan pada rantai TANPA kandidat, dan menghitung benar lewat RPC kasir.
    c.clone('p2f'); c.raw(LIVE, 'p2f'); r = c.raw(f('CADANGAN-APPLY.sql'), 'p2f'); qf = lambda s: c.raw(s, 'p2f')[1].strip()
    cek('CADANGAN terpasang tanpa migrasi: lima promo per varian', r[0] == 0 and qf("select count(*) from promos where is_active and valid_from='2027-01-01' and discount_value=2000") == '5', r[2][-200:])
    r = c.raw(f('CADANGAN-BATAL.sql'), 'p2f'); cek('CADANGAN BATAL mematikan tepat lima', len(r[1].splitlines()) == 5)
    c.clone('p2g', 'p2cand'); c.raw(LIVE + f('CADANGAN-APPLY.sql'), 'p2g'); r = c.raw(siap_rilis, 'p2g'); cek('DATA APPLY menolak selagi cadangan aktif', r[0] != 0 and 'CADANGAN-BATAL' in r[2], r[2][-200:])
    r = c.raw(f('CADANGAN-BATAL.sql') + siap_rilis, 'p2g'); cek('DATA cadangan dimatikan lalu APPLY berhasil', r[0] == 0, r[2][-200:])


MUTAN = [
    ('M1 rumus 2 PCS diabaikan', "tiers')=1 then floor(q/2)*2000", "tiers')=9 then floor(q/2)*2000"),
    ('M2 rumus 2 PCS dipakai untuk semua', "tiers')=1 then floor(q/2)*2000", "tiers')>0 then floor(q/2)*2000"),
    ('M3 nilai potongan 2 PCS salah', 'then floor(q/2)*2000', 'then floor(q/2)*2001'),
    ('M4 kelipatan hilang', 'then floor(q/2)*2000', 'then least(floor(q/2),1)*2000'),
    ('M5 guard menolak bentuk baru', "\n   and p.rule->'quantity_pool' is distinct from '%s'::jsonb then -- POOL2_BENTUK$b$, lama, baru", " then -- POOL2_BENTUK$b$, lama"),
    ('M6 CHECK hanya bentuk baru', "in (%L::jsonb, %L::jsonb))', lama::jsonb::text, baru::jsonb::text", "in (%L::jsonb))', baru::jsonb::text"),
    ('M7 CHECK menerima bentuk lain', "in (%L::jsonb, %L::jsonb))', lama", "is not null or false and (rule -> ''quantity_pool''::text) in (%L::jsonb, %L::jsonb))', lama"),
    ('M8 batas akhir tanggal tidak termasuk (kendala)', "daterange(valid_from, valid_until, '[]') with &&", "daterange(valid_from, valid_until, '[)') with &&"),
    ('M9 kendala mengabaikan scope', "(rule->>'quantity_pool_scope') with =, daterange", "daterange"),
    ('M10 kendala berlaku juga untuk promo nonaktif', "where (is_active and rule", "where (rule"),
    ('M11 kendala tidak dipasang sebagai pagar', "exclude using gist ((rule->>'quantity_pool_scope') with =, daterange(valid_from, valid_until, '[]') with &&)\n  where (is_active and", "exclude using gist ((rule->>'quantity_pool_scope') with =, daterange(valid_from, valid_until, '[]') with &&)\n  where (false and is_active and"),
    ('M12 guard barang tidak melihat tanggal', "\n     and daterange(p.valid_from,p.valid_until,'[]') && daterange(other.valid_from,other.valid_until,'[]')) then -- POOL2_PERIODE", ") then -- POOL2_PERIODE"),
    ('M13 guard barang tidak pernah menolak', "&& daterange(other.valid_from,other.valid_until,'[]')) then", "&& daterange(other.valid_from,other.valid_until,'[]') and false) then"),
    ('M14 guard barang: batas akhir tidak termasuk', "and daterange(p.valid_from,p.valid_until,'[]')", "and daterange(p.valid_from,p.valid_until,'[)')"),
    ('M15 indeks lama tidak dihapus', ' drop index public.quantity_pool_active_scope_unique;', ' null;'),
]


def b_mutasi(c):
    n = 0
    for nama, a, b in MUTAN:
        t = cand(); assert t.count(a) == 1, (nama, t.count(a))
        c.clone('p2m')
        try: c.apply('p2m', t.replace(a, b)); pasang = ''
        except RuntimeError as x: pasang = str(x)[-160:]
        ps, fs, g = ([], [], '') if pasang else suite(c, 'p2m')
        # Fixture lama menegakkan bentuk 6+2 dan satu scope satu pool lewat asersinya sendiri; penolakan itu juga pembunuhan yang sah.
        fixture = re.search(r'promos_discount_mode_valid|Expected rejection|WRONG REJECTION|quantity_pool_active_scope_period', g)
        mati = bool(fs) and not g or bool(fixture); n += mati
        cek('MUTAN %s: %s' % (nama, ('fixture lama: ' + g[:110] if fixture else 'dibunuh oleh ' + ', '.join(sorted({f.split(' ')[0] for f in fs})[:6])) if mati else 'HIDUP'), mati, pasang or g)
    print('mutan dibunuh %d/%d' % (n, len(MUTAN)))


BAGIAN = dict(red=b_red, green=b_green, tetangga=b_tetangga, digest=b_digest, pagar=b_pagar, balapan=b_balapan, data=b_data, mutasi=b_mutasi)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--pg-bin', default='/opt/data/kamo-pg-harness/bin'); ap.add_argument('--json'); ap.add_argument('--only', default=','.join(BAGIAN)); ap.add_argument('--attach'); ap.add_argument('--serve')
    a = ap.parse_args(); psql = str(Path(a.pg_bin) / 'psql')
    def jalan(c):
        c.clone('p2cand'); c.apply('p2cand', cand())
        for n in a.only.split(','): BAGIAN[n](c)
    if a.attach: jalan(lg.Cluster(Path(a.attach), psql))
    else:
        fixture, NativePostgres, Hook, tracked = lg.build_chain()
        with NativePostgres(a.pg_bin) as db, tempfile.TemporaryDirectory(prefix='pool2.', dir='/opt/data/cache/scratch') as tmp:
            m = Path(tmp) / 'supabase/migrations'; m.mkdir(parents=True)
            for f in tracked:
                if f.endswith('.sql') and '99999999999999' not in f and Path(f).name < CAND: (m / Path(f).name).symlink_to(ROOT / f)
            fixture.ROOT = Path(tmp); fixture.DisposablePostgres.bootstrap(Hook(db)); db.sql(lg.PRELUDE)
            if a.serve:
                Path(a.serve, 'socket.txt').write_text(str(db.root)); print('siap', db.root, flush=True)
                while not Path(a.serve, 'stop').exists(): time.sleep(2)
                return 0
            jalan(lg.Cluster(db.root, db.psql, db.as_user))
    gagal = [h for h in HASIL if h['status'] == 'FAIL']
    print('TOTAL %d PASS, %d FAIL' % (len(HASIL) - len(gagal), len(gagal)))
    if a.json: Path(a.json).write_text(json.dumps(HASIL, indent=1, ensure_ascii=False))
    return bool(gagal)


if __name__ == '__main__': raise SystemExit(main())
