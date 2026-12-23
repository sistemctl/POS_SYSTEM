<#
  Publica una actualización retenida de las cajas: renombra latest.yml.pendiente -> latest.yml
  en la carpeta UPDATES_DIR del servidor de la tienda. Solo actúa los martes (las cajas solo
  ofrecen actualizarse ese día). Deja constancia en C:\POS-logs\actualizaciones-cajas.log.

  Uso manual:
    powershell -ExecutionPolicy Bypass -File C:\POS\scripts\publicar-actualizacion-cajas.ps1
    powershell -ExecutionPolicy Bypass -File C:\POS\scripts\publicar-actualizacion-cajas.ps1 -Prueba   # no cambia nada
#>
param(
  [string]$Carpeta = 'C:\POS-updates',
  [switch]$Prueba
)
$ErrorActionPreference = 'Stop'
$log = 'C:\POS-logs\actualizaciones-cajas.log'

function Anotar([string]$texto) {
  $linea = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $texto
  Write-Host $linea
  if (-not $Prueba) { Add-Content -Path $log -Value $linea -Encoding UTF8 }
}

$pendiente = Join-Path $Carpeta 'latest.yml.pendiente'
$publicado = Join-Path $Carpeta 'latest.yml'

if (-not (Test-Path $pendiente)) { Anotar 'No hay actualización pendiente; no se hace nada.'; exit 0 }
$version = (Select-String -Path $pendiente -Pattern '^version:\s*(.+)$').Matches[0].Groups[1].Value.Trim()

# Si la tarea se ejecuta tarde (equipo apagado el martes), no publicar otro día: esperar al martes siguiente
if ((Get-Date).DayOfWeek -ne [DayOfWeek]::Tuesday) {
  Anotar "Hoy no es martes: la versión $version sigue retenida."
  exit 0
}
$exe = Join-Path $Carpeta "POS-Supermercado-Setup-$version.exe"
if (-not (Test-Path $exe)) { Anotar "Falta el instalador $exe; no se publica."; exit 1 }

if ($Prueba) { Anotar "PRUEBA: se publicaría la versión $version."; exit 0 }
Move-Item -Path $pendiente -Destination $publicado -Force
Anotar "Versión $version publicada para las cajas."
