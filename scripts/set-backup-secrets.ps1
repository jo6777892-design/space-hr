# Saves the two backup secrets in GitHub. Asks for each value; nothing is shown on screen or stored on this PC.
# Run:  powershell -ExecutionPolicy Bypass -File scripts\set-backup-secrets.ps1

$repo = 'jo6777892-design/space-hr'

function Read-Hidden([string]$prompt) {
  $secure = Read-Host -Prompt $prompt -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { Write-Host 'GitHub CLI (gh) is not installed.' -ForegroundColor Red; exit 1 }

Write-Host ''
Write-Host '1) Database password (Supabase > Project Settings > Database). Typing is hidden.' -ForegroundColor Cyan
$db = Read-Hidden 'Database password'
if ([string]::IsNullOrWhiteSpace($db)) { Write-Host 'Empty password. Stopped.' -ForegroundColor Red; exit 1 }

Write-Host ''
Write-Host '2) Choose a long backup passphrase and WRITE IT DOWN somewhere safe. Without it no backup can be opened.' -ForegroundColor Cyan
$p1 = Read-Hidden 'Backup passphrase'
$p2 = Read-Hidden 'Type it again'
if ($p1 -ne $p2) { Write-Host 'The two passphrases are different. Run the script again.' -ForegroundColor Red; exit 1 }
if ($p1.Length -lt 12) { Write-Host 'Use at least 12 characters. Run the script again.' -ForegroundColor Red; exit 1 }

$db | gh secret set SUPABASE_DB_PASSWORD --repo $repo
if ($LASTEXITCODE -ne 0) { Write-Host 'Could not save the database password.' -ForegroundColor Red; exit 1 }
$p1 | gh secret set BACKUP_PASSPHRASE --repo $repo
if ($LASTEXITCODE -ne 0) { Write-Host 'Could not save the passphrase.' -ForegroundColor Red; exit 1 }
$db = $null; $p1 = $null; $p2 = $null

Write-Host ''
Write-Host 'Done. Both secrets are saved in GitHub.' -ForegroundColor Green
gh secret list --repo $repo
