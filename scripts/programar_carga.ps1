# Registra la tarea de carga cada hora, de lunes a viernes, de 8:05 a 18:05 (hora de la mÃ¡quina).
# Corre solo cuando la sesiÃ³n del usuario estÃ¡ iniciada (-IT): no guarda contraseÃ±a. Requiere la variable de
# entorno SUPABASE_DB_URL en el perfil del usuario. Para quitarla: schtasks /Delete /TN CarteraCargaHoraria /F
#
# Uso (PowerShell, desde scripts/):  .\programar_carga.ps1                  (tarea horaria)
#       .\programar_carga.ps1 -SoloSolicitudes  (vigilante que atiende el botón «Cargar ahora» a los pocos segundos)

param([switch]$SoloSolicitudes)

$ErrorActionPreference = 'Stop'
$nombre = 'CarteraCargaHoraria'
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$script = Join-Path $PSScriptRoot 'carga_programada.py'
$tr = "`"$python`" `"$script`""

if (-not $SoloSolicitudes) {
    schtasks /Create /TN $nombre /TR $tr /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST 08:05 /RI 60 /DU 10:00 /F /IT
    if ($LASTEXITCODE -ne 0) { throw "No se pudo crear la tarea $nombre." }
    schtasks /Query /TN $nombre /V /FO LIST | Select-String -Pattern 'PrÃ³xima ejecuciÃ³n|Next Run Time|Tarea programada|Task To Run|Estado|Status'
}

# Vigilante de solicitudes: corre desde el inicio de sesión del usuario, sin ventana y sin permisos de administrador
# (el Programador de tareas no permite tareas al iniciar sesión sin elevar). Atiende el botón «Cargar ahora» a los
# pocos segundos. Para quitarlo: borrar CarteraVigilante.vbs de la carpeta Inicio de Windows.
$carpetaInicio = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
$vbs = Join-Path $carpetaInicio 'CarteraVigilante.vbs'
$linea = 'CreateObject("WScript.Shell").Run """' + $python + '"" ""' + $script + '"" --vigilar", 0, False'
Set-Content -Path $vbs -Value $linea -Encoding ascii
# Quita la tarea periódica anterior, si existe (ya no hace falta).
if (Get-ScheduledTask -TaskName 'CarteraSolicitudCarga' -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName 'CarteraSolicitudCarga' -Confirm:$false
}
Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbs`""
