#!/bin/bash
mkdir -p /opt/data/cache/scratch/f2/old
cd /opt/data/kamo-wt-so-petugas
git show HEAD:src/components/PetugasPicker.tsx > /opt/data/cache/scratch/f2/old/PetugasPicker.tsx
python3 -I - <<'EOF'
from pathlib import Path
p=Path('/opt/data/cache/scratch/f2/vite.config.mjs')
t=p.read_text()
if 'F2_OLD' not in t:
    t=t.replace('''    alias: {
      "@": path.join(WT, "src"),''','''    alias: {
      ...(process.env.F2_OLD ? { "@/components/PetugasPicker": "/opt/data/cache/scratch/f2/old/PetugasPicker.tsx" } : {}),
      "@": path.join(WT, "src"),''')
    t=t.replace('outDir: "/opt/data/cache/scratch/f2/dist"','outDir: process.env.F2_OLD ? "/opt/data/cache/scratch/f2/dist_old" : "/opt/data/cache/scratch/f2/dist_new"')
    p.write_text(t)
EOF
npx vite build --config /opt/data/cache/scratch/f2/vite.config.mjs 2>&1 | tail -4
F2_OLD=1 npx vite build --config /opt/data/cache/scratch/f2/vite.config.mjs 2>&1 | tail -4
ls /opt/data/cache/scratch/f2/dist_new /opt/data/cache/scratch/f2/dist_old
