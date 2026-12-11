# Used by start.bat and demo.bat: checks that PHP (and Node for start.bat) can be found.
# Shows a clear Arabic message and exits 1 if one is missing.
param([switch]$Node)
$missing = @()
if (-not (Get-Command php -ErrorAction SilentlyContinue)) { $missing += 'PHP' }
if ($Node -and -not (Get-Command node -ErrorAction SilentlyContinue)) { $missing += 'Node.js' }
if (-not $missing) { exit 0 }

$list = $missing -join ' و '
Write-Host ("MISSING: " + ($missing -join ', '))
Add-Type -AssemblyName System.Windows.Forms
$text = "لم يُعثر على: $list`n`n" +
  "الحل:`n" +
  "1) افتح Laragon واضغط «Start All».`n" +
  "2) من قائمة Laragon اختر Tools ثم Path ثم «Add Laragon to Path».`n" +
  "3) أغلق هذه النافذة، ثم شغّل الملف مرة أخرى.`n`n" +
  "إن بقيت المشكلة فثبّت الناقص من موقعه الرسمي (PHP أو Node.js LTS)."
$opts = [System.Windows.Forms.MessageBoxOptions]::RtlReading -bor [System.Windows.Forms.MessageBoxOptions]::RightAlign
[void][System.Windows.Forms.MessageBox]::Show($text, 'نظام المكاتب', 'OK', 'Warning', 'Button1', $opts)
exit 1
