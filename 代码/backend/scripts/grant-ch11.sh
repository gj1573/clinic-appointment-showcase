#!/bin/bash
# 只在空卷初始化时运行。限定字符集后才插入 SQL。
set -eu
if [[ -n "${APP_PASSWORD_FILE:-}" ]]; then
  APP_PASSWORD=$(cat "$APP_PASSWORD_FILE")
fi
[[ "$APP_PASSWORD" =~ ^[A-Za-z0-9]{24,72}$ ]] || { echo 'APP_PASSWORD must be 24-72 alphanumeric characters' >&2; exit 1; }
MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot <<SQL
CREATE USER 'clinic_app'@'%' IDENTIFIED BY '$APP_PASSWORD';
GRANT SELECT,INSERT,UPDATE ON clinic_ch11_demo.* TO 'clinic_app'@'%';
SQL
