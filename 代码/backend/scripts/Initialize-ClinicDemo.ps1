# 仅初始化 clinic_ch04_ 至 clinic_ch14_ 前缀的隔离演示库。
[CmdletBinding()]
param(
    [ValidatePattern('^clinic_ch(0[4-9]|1[01234])_[a-zA-Z0-9_]+$')]
    [ValidateLength(1, 64)]
    [string]$Database = 'clinic_ch05_demo',
    [ValidateRange(1, 65535)]
    [int]$Port = 3306,
    [string]$User = 'root',
    [string]$MySql = 'mysql.exe',
    [switch]$PromptForPassword
)

$ErrorActionPreference = 'Stop'
$sqlDirectory = Join-Path $PSScriptRoot '../sql'
$files = @('01-init.sql', '02-clinic-slot.sql', '03-appointment.sql', '06-visit-queue.sql', '07-visit-round.sql', '08-attendance.sql', '09-suspension.sql', '10-confirmation.sql', '12-visit-version.sql', '13-reminder.sql', '14-waitlist.sql', '23-reschedule.sql')
# 只改初始化脚本的库名，随后在同一个 mysql 会话依次执行排班、预约和候诊脚本。
$sql = foreach ($file in $files) {
    $contents = Get-Content -LiteralPath (Join-Path $sqlDirectory $file) -Raw -Encoding utf8
    if ($file -eq '01-init.sql') {
        $contents.Replace('clinic_appointment', $Database)
    } else {
        $contents
    }
}

$mysqlArgs = @('--protocol=TCP', '--host=127.0.0.1', "--port=$Port", "--user=$User", '--default-character-set=utf8mb4', '--batch')
# 口令只在执行期间放进进程环境，并在 finally 中恢复原值。
$previousPassword = $env:MYSQL_PWD
try {
    if ($PromptForPassword) {
        $securePassword = Read-Host 'MySQL 管理账号口令' -AsSecureString
        $env:MYSQL_PWD = [System.Net.NetworkCredential]::new('', $securePassword).Password
    }
    $OutputEncoding = [Text.UTF8Encoding]::new($false)
    ($sql -join [Environment]::NewLine) | & $MySql @mysqlArgs
    if ($LASTEXITCODE -ne 0) {
        throw "MySQL 初始化 $Database 失败，退出码 $LASTEXITCODE"
    }
    Write-Output "$Database 已依次执行 $($files -join ' → ')"
} finally {
    if ($PromptForPassword) {
        $env:MYSQL_PWD = $previousPassword
    }
}
