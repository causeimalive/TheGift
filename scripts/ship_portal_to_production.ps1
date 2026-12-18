# Ship the web portal to production.
# Builds web/ (tsc + vite) and deploys both Firebase hosting targets:
#   portal  -> rootedinchrist-faith-2026
#   webpage -> rootedinchrist-faith
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location (Join-Path $root 'web')
try {
  npm test
  if ($LASTEXITCODE -ne 0) { throw 'test suite failed' }
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'web build failed' }
  npx firebase deploy --only "hosting:portal,hosting:webpage"
  if ($LASTEXITCODE -ne 0) { throw 'firebase deploy failed' }
  Write-Host 'Deployed portal + webpage hosting targets.'
} finally {
  Pop-Location
}
