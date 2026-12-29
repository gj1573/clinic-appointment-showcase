#!/bin/sh
set -eu
umask 077

generate() {
  if [ ! -s "$1" ]; then
    od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$1.tmp"
    [ "$(wc -c < "$1.tmp")" -eq 64 ]
    mv "$1.tmp" "$1"
  fi
}

generate /mysql/root
generate /mysql/migration
generate /mysql/app
generate /api/clinic.auth.secret
generate /api/clinic.auth.demo-password

# MySQL 在切换到 mysql 用户后执行授权钩子。
chmod 0444 /mysql/app
cp /mysql/migration /migrate/password.tmp
mv /migrate/password.tmp /migrate/password
cp /mysql/app /api/spring.datasource.password.tmp
mv /api/spring.datasource.password.tmp /api/spring.datasource.password
chown 10001:10001 /api/clinic.auth.secret /api/clinic.auth.demo-password /api/spring.datasource.password
echo "Demo credentials ready"
