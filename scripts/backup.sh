#!/usr/bin/env bash
# Back up all persistent ChatDS state.
#
#   npm run backup                 -> backup-<timestamp>.tar.gz in the cwd
#   ./scripts/backup.sh /path/x    -> explicit output path
#   BACKUP_AGE_RECIPIENT=age1... ./scripts/backup.sh   -> encrypted with age
#
# data/ is the complete persistent state. index/ is derived and can be skipped.
# _system/sessions/ and _system/generations/ are disposable but harmless to keep.
# The archive contains secrets (providers.json) and user content: treat it as secret.
set -euo pipefail

DATA_DIR="${DATA_DIR:-./data}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${1:-backup-$STAMP.tar.gz}"

if [ ! -d "$DATA_DIR" ]; then
  echo "Data directory not found: $DATA_DIR" >&2
  exit 1
fi

PARENT="$(dirname "$DATA_DIR")"
NAME="$(basename "$DATA_DIR")"

if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
  if ! command -v age >/dev/null 2>&1; then
    echo "BACKUP_AGE_RECIPIENT is set but the age binary is not installed" >&2
    exit 1
  fi
  RAW="$(mktemp "${TMPDIR:-/tmp}/chatds-backup.XXXXXX.tar.gz")"
  trap 'rm -f "$RAW"' EXIT
  tar --exclude='*/index' --exclude='*/index/*' -czf "$RAW" -C "$PARENT" "$NAME"
  age -r "$BACKUP_AGE_RECIPIENT" -o "$OUT.age" "$RAW"
  echo "Wrote encrypted backup: $OUT.age"
else
  tar --exclude='*/index' --exclude='*/index/*' -czf "$OUT" -C "$PARENT" "$NAME"
  echo "Wrote backup: $OUT"
  echo "Restore with: tar -xzf '$OUT' -C <new-data-parent>  (then start the server with DATA_DIR=<new-data-parent>/$NAME)"
fi

echo "Reminder: backups contain provider credentials and user content. Store them encrypted."
