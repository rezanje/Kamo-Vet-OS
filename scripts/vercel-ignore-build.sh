#!/bin/sh
# Dipanggil Vercel sebagai `ignoreCommand` (vercel.json; batas 256 karakter, jadi logikanya di sini).
# Exit 0  = batalkan build: sejak rilis terakhir hanya data/dokumen/skrip yang berubah.
# Exit !0 = lanjut build. SHA kosong/tak dikenal -> git error (128) -> tetap build (aman).
git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- . \
  ':(exclude)supabase' ':(exclude)docs' ':(exclude)Dokumen' ':(exclude)design-reference' \
  ':(exclude)scripts' ':(exclude).agents' ':(exclude).claude' ':(exclude).github' \
  ':(exclude)*.md' ':(exclude)skills-lock.json' ':(exclude).mcp.json' ':(exclude)vitest.config.ts'
