# Temporary recovery (run elevated): restore the original pg_hba.conf from the
# backup made during the password reset, remove the backup, restart PostgreSQL.
$data = 'C:\Program Files\PostgreSQL\18\data'
$hba = Join-Path $data 'pg_hba.conf'
$bak = Join-Path $data 'pg_hba.conf.clisus-backup'
if (Test-Path $bak) {
  Copy-Item $bak $hba -Force
  Remove-Item $bak -Force
  Write-Output 'pg_hba.conf restored from backup'
} else {
  Write-Output 'no backup found - pg_hba left as is'
}
Restart-Service -Name postgresql-x64-18 -Force
Write-Output 'RESTORED'
exit 0
