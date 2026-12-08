# Office screen: opens the general manager's board full screen (kiosk) in Chrome or Edge,
# and keeps the computer awake while it is shown. Started by screen.bat.
# To leave the screen: Alt+F4.
param([string]$Url = 'http://127.0.0.1:5173/?screen=1')

Add-Type -AssemblyName System.Windows.Forms
function Say([string]$text, [string]$icon = 'Warning') {
  $opts = [System.Windows.Forms.MessageBoxOptions]::RtlReading -bor [System.Windows.Forms.MessageBoxOptions]::RightAlign
  [void][System.Windows.Forms.MessageBox]::Show($text, 'شاشة المكتب', 'OK', $icon, 'Button1', $opts)
}

# 1) The browser: Chrome first, then Edge.
$paths = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
)
$browser = $paths | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $browser) {
  Say "لم يُعثر على متصفح Google Chrome ولا Microsoft Edge على هذا الجهاز.`n`nثبّت أحدهما، ثم شغّل screen.bat مرة أخرى."
  exit 1
}

# 2) The system must be running (start.bat) before the screen opens.
$up = $false
for ($i = 0; $i -lt 30 -and -not $up; $i++) {
  try { Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3 | Out-Null; $up = $true } catch { Start-Sleep -Seconds 2 }
}
if (-not $up) {
  Say "النظام لا يعمل الآن على هذا الجهاز.`n`nشغّل start.bat أولاً، وانتظر حتى يفتح الموقع، ثم شغّل screen.bat مرة أخرى."
  exit 1
}

# 3) A separate browser profile: kiosk works even if the browser is already open,
#    and the screen stays signed in from one day to the next.
$profileDir = Join-Path $env:LOCALAPPDATA 'AFOfficeScreen'
$browserArgs = @(
  "--user-data-dir=`"$profileDir`"", '--kiosk', '--no-first-run', '--no-default-browser-check',
  '--disable-session-crashed-bubble', '--noerrdialogs', '--disable-translate',
  '--disable-features=Translate', '--overscroll-history-navigation=0', $Url
)
Start-Process -FilePath $browser -ArgumentList $browserArgs | Out-Null

# 4) Keep the display and the computer awake while the screen is open.
Add-Type -Namespace AF -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
$awake = [uint32]'0x80000003'   # CONTINUOUS | SYSTEM_REQUIRED | DISPLAY_REQUIRED
[void][AF.Power]::SetThreadExecutionState($awake)
Start-Sleep -Seconds 15
do {
  Start-Sleep -Seconds 30
  [void][AF.Power]::SetThreadExecutionState($awake)
  $open = Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" |
    Where-Object { $_.CommandLine -like '*AFOfficeScreen*' }
} while ($open)
[void][AF.Power]::SetThreadExecutionState([uint32]'0x80000000')
