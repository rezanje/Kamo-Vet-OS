import {expect,it,vi,beforeEach,afterEach} from 'vitest';
import {hitungPromoKeranjang,loadPromoAktif,totalPotonganPromo,type PromoHitung} from '../promo-hitung';
import {allocateQuantityPool,parseQuantityPoolRule} from '../promo-quantity-pool';
import {serviceLinePromos} from '../service-line-promos';

// Mulai 1 Jan 2027 Bolt 800gr dan Cat Choize Adult hanya punya "2 PCS Rp38.000"; tingkat 6 PCS Rp110.000 berhenti 31 Des 2026.
const lama={version:1 as const,unit:'PCS' as const,normal_price:20000,tiers:[{qty:6,total:110000},{qty:2,total:38000}]};
const baru={version:1 as const,unit:'PCS' as const,normal_price:20000,tiers:[{qty:2,total:38000}]};
const pool=(patch:Partial<PromoHitung>={}):PromoHitung=>({id:'bolt27',name:'Bolt 2 PCS',itemIds:['a','b','c'],minQty:2,maxQty:null,kelipatan:true,autoApply:true,discountType:'nominal',discountValue:1,discountMode:'quantity_pool',quantityPool:baru,...patch});
const row=(item_id:string,qty=1)=>({item_id,qty,harga:20000,satuan:'PCS',faktor:1,officialPrice:20000});
const bayar=(rule:typeof baru,cart:ReturnType<typeof row>[])=>cart.reduce((n,r)=>n+r.qty*r.harga,0)-totalPotonganPromo(hitungPromoKeranjang([pool({quantityPool:rule})],cart));

it('membaca dua bentuk yang diizinkan database, tanpa berbagi objek asal',()=>{
 for(const rule of [lama,baru]) {
  const hasil=parseQuantityPoolRule(rule);expect(hasil).toEqual(rule);
  hasil!.tiers[0].total=1;expect(rule.tiers[0].total).not.toBe(1);
 }
});
it.each([
 ['hanya 6 PCS',{...baru,tiers:[{qty:6,total:110000}]}],['2 PCS harga lain',{...baru,tiers:[{qty:2,total:36000}]}],['3 PCS',{...baru,tiers:[{qty:3,total:38000}]}],
 ['urutan terbalik',{...baru,tiers:[{qty:2,total:38000},{qty:6,total:110000}]}],['tingkat ganda',{...baru,tiers:[{qty:2,total:38000},{qty:2,total:38000}]}],
 ['tiga tingkat',{...baru,tiers:[...lama.tiers,{qty:2,total:38000}]}],['tanpa tingkat',{...baru,tiers:[]}],['angka berupa teks',{...baru,tiers:[{qty:'2',total:38000}]}],
 ['kunci tambahan di tingkat',{...baru,tiers:[{qty:2,total:38000,extra:1}]}],['kunci tambahan',{...baru,extra:1}],['harga normal lain',{...baru,normal_price:19000}],
])('menolak bentuk lain: %s',(_,rule)=>expect(parseQuantityPoolRule(rule)).toBeNull());

it.each([[1,20000],[2,38000],[3,58000],[4,76000],[5,96000],[6,114000],[7,134000],[8,152000],[12,228000],[13,248000]])('2027: %s PCS campur varian = Rp%s',(qty,total)=>{
 expect(bayar(baru,qty===1?[row('a')]:[row('a',qty-1),row('b')])).toBe(total);
});
it.each([[2,38000],[6,110000],[7,130000],[8,148000],[12,220000]])('2026 tidak berubah: %s PCS = Rp%s',(qty,total)=>expect(bayar(lama,[row('a',qty-1),row('b')])).toBe(total));
it('membagi potongan per rupiah menurut urutan baris',()=>{
 expect(allocateQuantityPool(baru,[{id:'x',qty:3},{id:'y',qty:3},{id:'z',qty:1}])).toEqual({x:2572,y:2571,z:857});
 expect(allocateQuantityPool(baru,[{id:'x',qty:1}])).toEqual({x:0});
});
it('tidak menggabungkan Bolt dengan Cat Choize',()=>{
 const promos=[pool(),pool({id:'cat27',itemIds:['d','e']})];
 expect(hitungPromoKeranjang(promos,[row('a'),row('d')])).toEqual([]);
 expect(serviceLinePromos(promos,[row('a'),row('d'),row('b'),row('e')]).map(r=>[r.promoId,r.potongan])).toEqual([['bolt27',1000],['cat27',1000],['bolt27',1000],['cat27',1000]]);
});

// Kedua generasi baris promo aktif bersamaan di database; hanya tanggal WIB yang memilih.
const kolom={is_active:true,auto_apply:true,branch_ids:null,min_qty:2,max_qty:null,kelipatan:true,discount_type:'nominal',discount_value:1};
const db=(rule27:unknown=baru)=>{
 const tabel:Record<string,Record<string,unknown>[]>={
  promos:[{...kolom,id:'p26',name:'2026',valid_from:'2026-11-01',valid_until:'2026-12-31',rule:{discount_mode:'quantity_pool',quantity_pool:lama}},
   {...kolom,id:'p27',name:'2027',valid_from:'2027-01-01',valid_until:'2027-12-31',rule:{discount_mode:'quantity_pool',quantity_pool:rule27}}],
  promo_items:['p26','p27'].flatMap(promo_id=>['a','b','c'].map(item_id=>({promo_id,item_id}))),
 };
 return {from:(nama:string)=>{
  let rows=tabel[nama];
  const q={select:()=>q,order:()=>q,eq:(k:string,v:unknown)=>{rows=rows.filter(r=>r[k]===v);return q;},in:(k:string,v:unknown[])=>{rows=rows.filter(r=>v.includes(r[k]));return q;},
   range:async(from:number,to:number)=>({data:rows.slice(from,to+1),count:rows.length,error:null})};
  return q;
 }};
};
const enam=[row('a',5),row('b')];
beforeEach(()=>{vi.useFakeTimers();});
afterEach(()=>{vi.useRealTimers();});
it('31 Des 23:59 WIB memakai aturan 2026, 1 Jan 00:00 WIB memakai aturan 2 PCS',async()=>{
 vi.setSystemTime(new Date('2026-12-31T16:59:59Z'));
 let promos=await loadPromoAktif(db(),'cabang');
 expect(promos.map(p=>p.id)).toEqual(['p26']);expect(totalPotonganPromo(hitungPromoKeranjang(promos,enam))).toBe(10000);
 vi.setSystemTime(new Date('2026-12-31T17:00:00Z'));
 promos=await loadPromoAktif(db(),'cabang');
 expect(promos.map(p=>p.id)).toEqual(['p27']);expect(totalPotonganPromo(hitungPromoKeranjang(promos,enam))).toBe(6000);
});
it('aturan tak dikenal bertanggal 2027 tidak mengganggu Desember, tetapi menghentikan checkout mulai 1 Januari',async()=>{
 const asing={...baru,tiers:[{qty:2,total:1}]};
 vi.setSystemTime(new Date('2026-12-31T16:59:59Z'));
 await expect(loadPromoAktif(db(asing),'cabang')).resolves.toHaveLength(1);
 vi.setSystemTime(new Date('2026-12-31T17:00:00Z'));
 await expect(loadPromoAktif(db(asing),'cabang')).rejects.toThrow(/quantity pool/i);
});

// Promo pendamping memakai "total per paket" yang sudah ada: Chester (dua pilihan pemilik) dan cadangan per varian.
const paket=(patch:Partial<PromoHitung>={}):PromoHitung=>({id:'p',name:'p',itemIds:['c'],minQty:2,maxQty:null,kelipatan:true,autoApply:true,discountType:'nominal',discountValue:2000,discountMode:'package_total',...patch});
const chester=(qty:number)=>({...row('c',qty),harga:19000,officialPrice:19000});
it.each([[1,19000,19000],[2,36000,36000],[3,55000,55000],[4,74000,72000],[6,112000,108000]])('Chester %s PCS: sekali per struk Rp%s, berulang Rp%s',(qty,sekali,berulang)=>{
 const total=(kelipatan:boolean)=>qty*19000-totalPotonganPromo(hitungPromoKeranjang([paket({kelipatan})],[chester(qty)]));
 expect([total(false),total(true)]).toEqual([sekali,berulang]);
});
it('cadangan per varian: 2 PCS varian sama Rp38.000, campur varian harga normal',()=>{
 const promos=['a','b','c'].map(id=>paket({id,itemIds:[id]}));
 expect(totalPotonganPromo(hitungPromoKeranjang(promos,[row('a',2)]))).toBe(2000);
 expect(totalPotonganPromo(hitungPromoKeranjang(promos,[row('a',5)]))).toBe(4000);
 expect(totalPotonganPromo(hitungPromoKeranjang(promos,[row('a'),row('b')]))).toBe(0);
});
