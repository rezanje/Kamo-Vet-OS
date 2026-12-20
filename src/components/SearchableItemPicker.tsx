"use client";

import {Fragment,useEffect,useId,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {normalisasiCari} from '@/lib/karyawan-filter';
export type SearchableItem={id:string;code:string;name:string;/** Judul kelompok (mis. Voucher / Promo). Hasil pencarian tetap dikelompokkan di bawah judulnya. */group?:string;/** Keterangan di bawah nama pada daftar hasil (mis. stok). Merah dan tebal bila `disabled`. */note?:string;/** Tampil di daftar tetapi tidak bisa dipilih (klik maupun Enter). */disabled?:boolean};

/** IDs remain authoritative. Visible names and reference codes are separate. */
export function SearchableItemPicker({items,value,onChange,placeholder='Cari kode / nama barang',ariaLabel='Barang',selectedLabelFormat='name',inputId,textValue,onTextChange,readOnly=false,required=false,detailLabel='Kode',requiredMessage='Pilih barang dari daftar.',name,dropdown=false,clearable=false,onClear,enterPicksFirst=false}:{
 items:SearchableItem[];value:string;onChange:(id:string)=>void;placeholder?:string;ariaLabel?:string;
 selectedLabelFormat?:'code-name'|'name';inputId?:string;textValue?:string;onTextChange?:(text:string)=>void;readOnly?:boolean;required?:boolean;
 /** Label baris rincian di bawah nama. `null` menampilkan rinciannya saja tanpa awalan. */
 detailLabel?:string|null;requiredMessage?:string;
 /** Bila diisi, nilai terpilih dikirim form lewat input tersembunyi dengan nama ini (id tetap penentu). */
 name?:string;
 /** Perilaku pengganti <select>: daftar penuh saat dibuka, teks terpilih ikut tersorot, Enter tidak pernah mengirim form. */
 dropdown?:boolean;
 /** Tombol X untuk mengosongkan pilihan/teks. Memanggil onChange('') lalu onClear. */
 clearable?:boolean;onClear?:()=>void;
 /** Enter tanpa baris tersorot memilih hasil teratas yang bisa dipilih bila ada teks cari (bukan sekadar teks pilihan). */
 enterPicksFirst?:boolean;
}){
 const detail=(text:string)=>detailLabel?`${detailLabel}: ${text}`:text;
 const selected=items.find(item=>item.id===value),label=(item:SearchableItem)=>selectedLabelFormat==='name'?item.name:`${item.code} · ${item.name}`;
 const [override,setOverride]=useState<{value:string;text:string}|null>(null),[open,setOpen]=useState(false),[highlight,setHighlight]=useState(-1),[limit,setLimit]=useState(50);
 const [bounds,setBounds]=useState<{left:number;top:number;width:number;height:number;above:boolean}|null>(null);
 const input=useRef<HTMLInputElement>(null),popup=useRef<HTMLDivElement>(null),listId=useId();
 const query=textValue??(override?.value===value?override.text:selected?label(selected):'');
 useEffect(()=>{input.current?.setCustomValidity(required&&!selected?requiredMessage:'');},[required,selected,requiredMessage]);
 // Pencocokan di mana saja dalam teks, tahan huruf besar/kecil dan tanda diakritik.
 const untouched=dropdown&&!!selected&&query===label(selected);
 const matches=useMemo(()=>{const q=untouched?'':normalisasiCari(query);const found=q?items.filter(item=>normalisasiCari(`${item.code} ${item.name}`).includes(q)):items;
  if(!found.some(item=>item.group))return found;
  const order=[...new Set(items.map(item=>item.group??''))];return [...found].sort((a,b)=>order.indexOf(a.group??'')-order.indexOf(b.group??''));},[items,query,untouched]);
 const hits=matches.slice(0,limit);
 useEffect(()=>{
  if(!open)return;
  const position=()=>{const rect=input.current?.getBoundingClientRect();if(!rect)return;
   const below=window.innerHeight-rect.bottom-8,above=below<180&&rect.top>below,height=Math.max(60,Math.min(280,above?rect.top-8:below));
   setBounds({left:Math.max(4,Math.min(rect.left,window.innerWidth-rect.width-4)),top:above?rect.top-4:rect.bottom+4,width:Math.min(rect.width,window.innerWidth-8),height,above});
  };
  position();window.addEventListener('resize',position);window.addEventListener('scroll',position,true);
  return()=>{window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true);};
 },[open]);
 useEffect(()=>{if(open&&highlight>=0)document.getElementById(`${listId}-option-${highlight}`)?.scrollIntoView?.({block:'nearest'});},[open,highlight,listId]);
 const clear=()=>{onChange('');onTextChange?.('');setOverride({value:'',text:''});setHighlight(-1);setOpen(true);input.current?.focus();onClear?.();};
 const close=()=>{setOpen(false);setOverride(null);setHighlight(-1);};
 const choose=(item:SearchableItem)=>{if(item.disabled)return;onChange(item.id);setOverride({value:item.id,text:label(item)});setOpen(false);setHighlight(-1);};
 return <div style={{position:'relative',minWidth:0}}>
  <div style={{position:'relative'}}>
  <input ref={input} id={inputId} className="fi" value={query} placeholder={placeholder} aria-label={ariaLabel} role="combobox" readOnly={readOnly} required={required}
   aria-autocomplete="list" aria-expanded={open&&!readOnly} aria-controls={listId} aria-activedescendant={open&&hits[highlight]?`${listId}-option-${highlight}`:undefined}
   onFocus={event=>{if(!readOnly){setOpen(true);if(dropdown)event.currentTarget.select?.();}}}
   onBlur={event=>{if(!event.currentTarget.parentElement?.contains(event.relatedTarget as Node|null)&&!popup.current?.contains(event.relatedTarget as Node|null))close();}}
   style={clearable&&(selected||query)?{paddingRight:26}:undefined}
   onChange={event=>{setOverride({value,text:event.target.value});onTextChange?.(event.target.value);setHighlight(-1);setLimit(50);setOpen(true);if(!onTextChange&&!event.target.value.trim())onChange('');}}
   onKeyDown={event=>{
    if(readOnly)return;
    if(event.key==='Escape'){event.preventDefault();close();}
    else if(event.key==='ArrowDown'&&hits.length){event.preventDefault();setOpen(true);setHighlight(i=>Math.min(i+1,hits.length-1));}
    else if(event.key==='ArrowUp'&&hits.length){event.preventDefault();setOpen(true);setHighlight(i=>Math.max(i-1,0));}
    else if(event.key==='Enter'&&(open||dropdown)){event.preventDefault();if(open&&hits[highlight])choose(hits[highlight]);
     else if(open&&enterPicksFirst&&highlight<0&&!untouched&&normalisasiCari(query)){const first=hits.find(item=>!item.disabled);if(first)choose(first);}}
   }}/>
  {clearable&&!readOnly&&(selected||query)&&<button type="button" aria-label={`Hapus pilihan ${ariaLabel}`} title="Kosongkan" onClick={clear} style={{position:'absolute',right:6,top:'50%',transform:'translateY(-50%)',border:0,background:'transparent',cursor:'pointer',color:'var(--td)',padding:0,lineHeight:1}}><i className="ti ti-x"/></button>}
  </div>
  {name&&<input type="hidden" name={name} value={value}/>}
  {selected?.code&&<small data-item-code style={{display:'block',color:'var(--tm)',fontSize:10,overflowWrap:'anywhere'}}>{detail(selected.code)}</small>}
  {value&&!selected&&<small role="status">Pilihan tersimpan tidak tersedia; pilih ulang untuk mengubahnya.</small>}
  {open&&!readOnly&&bounds&&createPortal(<div ref={popup} style={{position:'fixed',zIndex:1000,left:bounds.left,top:bounds.top,width:bounds.width,maxHeight:bounds.height,transform:bounds.above?'translateY(-100%)':undefined,overflowY:'auto',background:'#fff',border:'.5px solid var(--bd)',borderRadius:5,boxShadow:'0 2px 8px rgba(0,0,0,.1)'}}>
   <div id={listId} role="listbox" aria-label={`Hasil ${ariaLabel}`}>
    {hits.map((item,index)=><Fragment key={item.id}>
     {item.group&&item.group!==hits[index-1]?.group&&<div data-group-heading role="presentation" style={{padding:'5px 9px',fontSize:10,fontWeight:700,color:'var(--tm)',background:'var(--sf1, #f3f4f6)',textTransform:'uppercase',letterSpacing:'.03em'}}>{item.group}</div>}
     <button id={`${listId}-option-${index}`} type="button" role="option" aria-selected={item.id===value} aria-disabled={item.disabled||undefined} tabIndex={-1}
     onMouseDown={event=>event.preventDefault()} onClick={()=>choose(item)} style={{display:'block',width:'100%',border:0,borderBottom:'.5px solid var(--bd)',background:index===highlight?'var(--sf1, #f3f4f6)':'#fff',padding:'6px 9px',textAlign:'left',cursor:item.disabled?'not-allowed':'pointer',opacity:item.disabled?.75:1,fontSize:11,whiteSpace:'normal',overflowWrap:'anywhere'}}>
     <span>{item.name}</span>{item.code&&<small style={{display:'block',color:'var(--tm)'}}>{detail(item.code)}</small>}
     {item.note&&<small data-item-note style={{display:'block',color:item.disabled?'#b91c1c':'var(--tm)',fontWeight:item.disabled?700:undefined}}>{item.note}</small>}
    </button></Fragment>)}
    {!hits.length&&<p style={{padding:8}}>Tidak ada hasil.</p>}
   </div>
   {hits.length<matches.length&&<button type="button" className="btn-def" onMouseDown={event=>event.preventDefault()} onClick={()=>{setLimit(n=>n+50);input.current?.focus();}}>Tampilkan lebih banyak ({hits.length}/{matches.length})</button>}
  </div>,document.body)}
 </div>;
}
