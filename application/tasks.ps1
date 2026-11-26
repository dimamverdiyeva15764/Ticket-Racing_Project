<#
TicketRace task runner (Windows PowerShell; on Linux/macOS run the same docker compose commands).
  .\tasks.ps1 init      create .env with random secrets (only if it does not exist)
  .\tasks.ps1 up        build and start everything, wait until healthy
  .\tasks.ps1 status    containers, CockroachDB node status, replication factor, queues
  .\tasks.ps1 test      run the automated test suite (unit + integration + e2e) in the tests container
  .\tasks.ps1 logs [svc] follow logs
  .\tasks.ps1 sql [db]  open a SQL shell (default inventory_db)
  .\tasks.ps1 down      stop (keeps data)
  .\tasks.ps1 reset     stop and DELETE all data volumes (fresh cluster; also resets the 7-day licence window)
#>
param([Parameter(Position = 0)][string]$Task = "help", [Parameter(Position = 1)][string]$Arg = "")
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

function New-Secret { -join ((1..40) | ForEach-Object { [char[]]'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789' | Get-Random }) }

switch ($Task) {
  "init" {
    if (Test-Path .env) { Write-Host ".env already exists - left unchanged"; break }
    (Get-Content .env.example) `
      -replace '^JWT_SECRET=.*', "JWT_SECRET=$(New-Secret)" `
      -replace '^RABBITMQ_PASS=.*', "RABBITMQ_PASS=$(New-Secret)" | Set-Content -Encoding ascii .env
    Write-Host "created .env with random secrets"
  }
  "up"     { if (-not (Test-Path .env)) { & $PSCommandPath init }; docker compose up -d --build --wait }
  "down"   { docker compose down }
  "reset"  { docker compose --profile scale --profile tools down -v --remove-orphans }
  "logs"   { if ($Arg) { docker compose logs -f $Arg } else { docker compose logs -f } }
  "sql"    { $db = if ($Arg) { $Arg } else { "inventory_db" }; docker compose exec crdb1 cockroach sql --insecure -d $db }
  "status" {
    docker compose ps
    docker compose exec crdb1 cockroach node status --insecure
    docker compose exec crdb1 cockroach sql --insecure -e "SHOW ZONE CONFIGURATION FROM RANGE default"
    docker compose exec rabbitmq rabbitmqctl list_queues name type messages consumers
  }
  "test"   { docker compose --profile tools run --rm tests pytest -q $Arg }
  default  { Get-Help $PSCommandPath }
}
