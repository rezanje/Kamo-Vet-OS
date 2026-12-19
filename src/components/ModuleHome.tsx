"use client";

import Link from "next/link";
import { MODULE_LABEL, TILES, type Tile } from "@/lib/nav";
import { bolehBukaPath, ROLE_V2_MARKER } from "@/lib/akses";
import { useRoleMenu } from "./RoleMenuContext";

function TileCard({ tile }: { tile: Tile }) {
  const inner = (
    <>
      {tile.p2 && <span className="ph2">Fase 2</span>}
      {tile.nw && <span className="nbdg">Baru</span>}
      <div className="ticon" style={{ background: tile.bg }}>
        <i className={`ti ${tile.icon}`} style={{ color: tile.fg }} />
      </div>
      <div className="tlabel">{tile.label}</div>
    </>
  );

  if (tile.href) {
    return (
      <Link href={tile.href} prefetch={false} className="tile">
        {inner}
      </Link>
    );
  }

  const msg = tile.p2
    ? "Fitur ini tersedia di Fase 2."
    : `${tile.label} — halaman ini dalam pengembangan.`;
  return (
    <div
      className="tile"
      style={tile.p2 ? { opacity: 0.65 } : undefined}
      onClick={() => alert(msg)}
    >
      {inner}
    </div>
  );
}

// Deretan kotak menu saja (tanpa judul halaman) — dipakai modul yang halaman
// root-nya sudah punya konten sendiri (Penjualan, Pembelian) supaya submenunya
// tetap punya pintu masuk.
export function TileGrid({ moduleId, sembunyikanHref = [] }: { moduleId: string; sembunyikanHref?: readonly string[] }) {
  const access = useRoleMenu();
  const v2 = access?.rules.some(r => r.role === access.role && r.module_id === ROLE_V2_MARKER);
  // Modul yang dibatasi sub-menu: tile tanpa halaman ("dalam pengembangan") tidak punya sub-menu, jadi ikut disembunyikan.
  const dibatasi = !!access && access.rules.some(r => r.role === access.role && r.module_id === moduleId && r.submenus !== undefined);
  const ada = !!access && access.rules.some(r => r.role === access.role && r.submenus !== undefined);
  const tiles = (TILES[moduleId] ?? []).filter(t => !(t.href && sembunyikanHref.includes(t.href))).filter(t => (t.href ? !(v2 || ada) || bolehBukaPath(access!.role, t.href, access!.rules) : !dibatasi));
  return (
    <div className="tile-grid">
      {tiles.map((t) => (
        <TileCard key={t.label} tile={t} />
      ))}
    </div>
  );
}

/** `sembunyikanHref`: tile yang disembunyikan server karena hak non-modul (mis. Bahan operasional medis ikut setelan peran Owner). */
export function ModuleHome({ moduleId, sembunyikanHref }: { moduleId: string; sembunyikanHref?: readonly string[] }) {
  return (
    <>
      <div className="pg-hd">{MODULE_LABEL[moduleId]}</div>
      <div className="pg-sub">Pilih fitur yang ingin diakses</div>
      <TileGrid moduleId={moduleId} sembunyikanHref={sembunyikanHref} />
    </>
  );
}
