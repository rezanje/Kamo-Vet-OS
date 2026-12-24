import {TILES,type Tile} from './nav';
import {bolehBukaPath,type AturanTersimpan} from './akses';
import {REQUESTED_REPORTS} from './report-catalog-requirements';
import {PERAN_HPP_BAWAAN} from './hpp-akses';

export type CatalogReport = Tile & {key:string;groups:string[];coverage:string[];notes:string[];gaps:string[];status:'available'|'restricted'|'missing'};
export const REPORT_GROUPS=['Penjualan & operasional','Keuangan','Pembelian','Persediaan','Aset tetap','Marketing & pelanggan','Klinik','HRIS','Pajak'];
function category(tile:Tile):string {
  const path=tile.href??'';
  if(/SPT|Bukti Potong/.test(tile.label))return 'Pajak';
  if(tile.label==='Laporan HPP')return 'Persediaan';
  if(path.startsWith('/keuangan/')||path.startsWith('/kas-bank/')||path==='/pos/shift')return 'Keuangan';
  if(/\/(absensi|gaji|kpi|gaji\/insentif-dokter)$/.test(path))return 'HRIS';
  if(/\/(rekap-klinik|anamnesa|jadwal-anabul|visit|bahan-operasional-medis)$/.test(path))return 'Klinik';
  if(/\/(retensi|member|akuisisi|promo)$/.test(path))return 'Marketing & pelanggan';
  if(path==='/laporan/pembelian')return 'Pembelian';
  return 'Penjualan & operasional';
}
/** `hppPersediaanBoleh` = izin khusus Akses Grup `laporan.lihat_nilai_persediaan` (jawaban database; salah/tidak diketahui = false). Hanya membuka kartu Nilai Persediaan FIFO. */
export function buildReportCatalog(role:string,rules:AturanTersimpan,hppPersediaanBoleh=false):CatalogReport[] {
  const rows=new Map<string,CatalogReport>();
  function add(tile:Tile,group:string) {
    const key=tile.href??`missing:${tile.label}`;
    if(!rows.has(key))rows.set(key,{...tile,key,groups:[group],coverage:[],notes:[],gaps:[],status:tile.href?'available':'missing'});
    const row=rows.get(key)!;
    if(!row.groups.includes(group))row.groups.push(group);
    return row;
  }
  for(const tile of TILES.laporan)add(tile,category(tile));
  for(const request of REQUESTED_REPORTS){
    const row=add({label:request.label,href:request.href,icon:'ti-report',bg:'#eff6ff',fg:'#2563eb'},request.group);
    row.coverage.push(request.label);
    if(request.note&&!row.notes.includes(request.note))row.notes.push(request.note);
    if(request.gap&&!row.gaps.includes(request.gap))row.gaps.push(request.gap);
  }
  // Keep the established narrower HPP entry-point visibility.
  const nilaiPersediaan=()=>add({label:'Nilai Persediaan FIFO',href:'/laporan/nilai-persediaan',icon:'ti-package',bg:'#f0fdf4',fg:'#15803d'},'Persediaan');
  if(PERAN_HPP_BAWAAN.includes(role)){
    nilaiPersediaan();
    add({label:'HPP & Margin Racikan',href:'/laporan/margin-racikan',icon:'ti-flask',bg:'#f0fdf4',fg:'#15803d'},'Persediaan');
    add({label:'Hasil Stok Opname',href:'/laporan/hasil-opname',icon:'ti-clipboard-check',bg:'#f0fdf4',fg:'#15803d'},'Persediaan');
  }
  // Peran lain: HANYA kartu Nilai Persediaan FIFO, dan hanya bila Owner mencentang izinnya. HPP & Margin Racikan dan Hasil Stok Opname tetap OWNER/FINANCE (database juga menolak selain itu).
  else if(hppPersediaanBoleh)nilaiPersediaan();
  const dataGaji=(href?:string)=>href==='/laporan/gaji/insentif-dokter'&&!['OWNER','FINANCE'].includes(role);
  return [...rows.values()].map(row=>row.href&&(dataGaji(row.href)||!bolehBukaPath(role,row.href,rules))?{...row,href:undefined,status:'restricted'}:row);
}
