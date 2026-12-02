#!/bin/sh
# Daily database dump into ./backups. Restore with:
#   docker compose exec -T db pg_restore -U finanzen -d finanzen --clean --if-exists < backups/<file>.dump
set -e
f="/backups/finanzen-$(date +%Y%m%d-%H%M).dump"
pg_dump -Fc -f "$f.tmp" && mv "$f.tmp" "$f"
echo "backup written: $f"
find /backups -name 'finanzen-*.dump' -mtime +"${KEEP_DAYS:-60}" -delete
