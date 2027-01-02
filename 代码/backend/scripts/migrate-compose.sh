#!/bin/bash
set -euo pipefail

if [[ -n "${MIGRATION_PASSWORD_FILE:-}" ]]; then
  export MYSQL_PWD
  MYSQL_PWD=$(cat "$MIGRATION_PASSWORD_FILE")
fi

for file in /sql/{01,02,03,06,07,08,09,10,12,13,14,23}-*.sql; do
  echo "migration $file"
  sed 's/clinic_appointment/clinic_ch11_demo/g' "$file" |
    mysql -hmysql -umigrate --default-character-set=utf8mb4 clinic_ch11_demo
done
