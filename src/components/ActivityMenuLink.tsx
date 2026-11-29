"use client";
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useContext } from 'react';
import { ActivityHistoryLink, ActivityNavigationContext } from './ActivityHistoryLink';
import { activityMenuHref, activityRouteObject } from '@/lib/activity-log';

/**
 * Default: baris sendiri di atas isi (dipakai kerangka staf lama). `compact`: tombol kecil rata kanan di bar atas
 * (layout utama) — tujuan, izin akses, dan tautan sama; hanya tempat & label (Riwayat / Riwayat ini) yang berbeda.
 */
export function ActivityMenuLink({ compact = false }: { compact?: boolean } = {}) {
  const path = usePathname();
  const allowed = useContext(ActivityNavigationContext);
  const href = activityMenuHref(path);
  const object = activityRouteObject(path);
  if (!allowed || (!href && !object)) return null;
  if (compact) {
    return <div className="no-print act-top">{href && <Link href={href} className="back-btn act-top-l" title="Riwayat aktivitas menu" aria-label="Riwayat aktivitas menu"><i className="ti ti-history" /> <span>Riwayat</span></Link>}{object && <ActivityHistoryLink entity={object.entity} id={object.id} compact />}</div>;
  }
  return <div className="no-print" style={{ marginBottom: 12, display: 'flex', gap: 12, flexWrap: 'wrap' }}>{href && <Link href={href} className="back-btn"><i className="ti ti-history" /> Riwayat aktivitas menu</Link>}{object && <ActivityHistoryLink entity={object.entity} id={object.id} />}</div>;
}
