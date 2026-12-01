// Gaya kecil khusus formulir Pet Hotel supaya tetap muat di layar 375 px (staf memakai ponsel/tablet): kolom otomatis turun baris, isian tidak melebihi lebar kartu.
const CSS = `.ph-form,.ph-form *{box-sizing:border-box}.ph-form{min-width:0;max-width:100%}
.ph-baris{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:9px;margin-bottom:8px}
.ph-baris>*{min-width:0}.ph-form .fi{width:100%;min-width:0}.ph-form .p2ban{flex-wrap:wrap;min-width:0}
.ph-form fieldset{min-width:0;max-width:100%}.ph-form [role=radiogroup]{min-width:0}`;
export function PetHotelGaya() { return <style>{CSS}</style>; }
