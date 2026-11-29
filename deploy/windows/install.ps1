# ax-prototype WAS install / upgrade for the Windows server 172.30.162.128 (docs/deploy.md, D-85).
# Run from the unpacked package folder:
#   powershell -ExecutionPolicy Bypass -File D:\incoming\ax-prototype-<version>\install.ps1
# First run: asks once for the PostgreSQL administrator password (not stored), creates role ax_app,
# database ax_demo and schema ax, writes ax-prototype.env, loads the demo data, registers the
# scheduled task "ax-prototype" (starts at boot) and opens TCP 8787. Later runs upgrade the files,
# keep ax-prototype.env and reload the demo data (screen processing records are reset).
# The data dictionary site (DSTD, port 8080) and its database are not touched.
[CmdletBinding()]
param(
  [string]$InstallDir = 'D:\ax-prototype',
  [string]$PgHost = 'localhost',
  [int]$PgPort = 5432,
  [string]$PgAdminUser = 'postgres',
  [int]$Port = 8787,
  [switch]$SkipSeed
)
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$task = 'ax-prototype'
$envFile = Join-Path $InstallDir 'ax-prototype.env'
$node = Join-Path $InstallDir 'node\node.exe'

function Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }
function RunNode([string[]]$nodeArgs) {
  & $node @nodeArgs
  if ($LASTEXITCODE -ne 0) { throw "node $($nodeArgs -join ' ') failed ($LASTEXITCODE)" }
}

# 1. Stop the running service (if any)
Step "Stopping scheduled task $task (if running)"
if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.ExecutablePath -eq $node } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# 2. Copy files (ax-prototype.env and logs are kept)
Step "Copying files to $InstallDir"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
robocopy $src $InstallDir /MIR /NFL /NDL /NJH /NJS /NP /XF ax-prototype.env /XD logs | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE)" }
New-Item -ItemType Directory -Force -Path (Join-Path $InstallDir 'logs') | Out-Null
Set-Location $InstallDir

# 3. First install: database account and settings
$first = -not (Test-Path $envFile)
if ($first) {
  Step "First install: creating PostgreSQL role, database and schema"
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $appPassword = ([Convert]::ToBase64String($bytes) -replace '[^A-Za-z0-9]', '').Substring(0, 24)
  @(
    "AX_API_PORT=$Port",
    "AX_PG_HOST=$PgHost",
    "AX_PG_PORT=$PgPort",
    "AX_PG_USER=ax_app",
    "AX_PG_PASSWORD=$appPassword",
    "AX_PG_DATABASE=ax_demo",
    "AX_PG_SCHEMA=ax",
    "AX_PG_ADMIN_DATABASE=ax_demo",
    "AX_TS_STORE=postgres",
    "AX_OLLAMA_URL=http://localhost:11434"
  ) | Set-Content -Path $envFile -Encoding ASCII
  # Only administrators and SYSTEM may read the settings (they hold the ax_app password).
  icacls $envFile /inheritance:r /grant:r "*S-1-5-32-544:F" "*S-1-5-18:F" | Out-Null

  $secure = Read-Host "PostgreSQL administrator ($PgAdminUser) password" -AsSecureString
  $env:AX_SETUP_ADMIN_USER = $PgAdminUser
  $env:AX_SETUP_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
  try { RunNode @("--env-file=$envFile", '--disable-warning=ExperimentalWarning', 'server\setup-db.ts') }
  catch {
    # No settings without a database account: the next run starts the first install again.
    Remove-Item $envFile -Force -ErrorAction SilentlyContinue
    Write-Host "PostgreSQL setup failed (wrong administrator user/password, host or port?). Nothing was created; run install.ps1 again." -ForegroundColor Red
    throw
  }
  finally { Remove-Item Env:AX_SETUP_ADMIN_PASSWORD -ErrorAction SilentlyContinue }
}

# 4. Demo data
if (-not $SkipSeed) {
  Step "Loading demo data (drops and recreates the tables in schema ax only)"
  RunNode @("--env-file=$envFile", '--disable-warning=ExperimentalWarning', 'server\seed.ts')
  RunNode @("--env-file=$envFile", '--disable-warning=ExperimentalWarning', 'server\verify.ts')
}

# 5. Scheduled task (starts at boot, restarts on failure) and firewall
Step "Registering scheduled task $task"
$cmd = "/c `"`"$node`" --env-file=`"$envFile`" --disable-warning=ExperimentalWarning server\index.ts >> logs\api.log 2>&1`""
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $cmd -WorkingDirectory $InstallDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $task

if (-not (Get-NetFirewallRule -DisplayName "ax-prototype $Port" -ErrorAction SilentlyContinue)) {
  Step "Opening inbound TCP $Port"
  New-NetFirewallRule -DisplayName "ax-prototype $Port" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow | Out-Null
}

# 6. Health check
Step "Checking http://localhost:$Port/api/health"
$ok = $false
for ($i = 0; $i -lt 20 -and -not $ok; $i++) {
  Start-Sleep -Seconds 2
  try { $h = Invoke-RestMethod "http://localhost:$Port/api/health" -TimeoutSec 5; $ok = $h.postgres } catch { }
}
if ($ok) {
  Write-Host "ax-prototype is running: http://172.30.162.128:$Port/  (logs: $InstallDir\logs\api.log)" -ForegroundColor Green
} else {
  Write-Host "Health check failed. See $InstallDir\logs\api.log" -ForegroundColor Red
  exit 1
}
