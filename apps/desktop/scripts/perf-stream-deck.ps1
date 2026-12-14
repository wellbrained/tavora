# What Stream Deck costs while a game runs: frame times of Enshrouded (PresentMon) and the CPU of Tavora, Elgato's
# Stream Deck app and Tavora's plugin, in three phases the player switches on the Stream Deck itself, so they never
# leave the game:
#   none  a Stream Deck page without Tavora keys (Tavora draws nothing)
#   idle  a page with Tavora keys whose pictures stay as they are
#   live  the same page with keys changing (a running stopwatch key redraws once a second; or press an overlay key now
#         and then)
# Three rounds of the three, 60 s each; the first 10 s of a phase are for switching and left out.
#
#   powershell -ExecutionPolicy Bypass -File apps\desktop\scripts\perf-stream-deck.ps1 -PresentMon D:\Tools\PresentMon\PresentMon.exe
#   node apps\desktop\scripts\perf-stream-deck-analyze.mjs <the folder it printed>
#
# -NoGame measures the CPU only, on the desktop (no PresentMon, no game): what Tavora costs with Stream Deck on.
# PresentMon runs elevated (one UAC prompt). The steps are shown as text; -Speak also says them aloud through the
# speakers, so the player can stay in the game. Nothing makes a sound without -Speak.
param(
  [string]$PresentMon = "PresentMon.exe",
  [string]$Game = "enshrouded",
  [int]$PhaseSeconds = 60,
  [int]$LeadIn = 20,
  [string]$Out = (Join-Path ([Environment]::GetFolderPath("MyDocuments")) "Tavora perf"),
  [switch]$NoGame,
  [switch]$Speak
)

$ErrorActionPreference = "Stop"
# The process name, without .exe however it was given.
$Game = [System.IO.Path]::GetFileNameWithoutExtension($Game)
if (-not $NoGame -and -not (Get-Process $Game -ErrorAction SilentlyContinue)) { throw "$Game is not running." }
if (-not (Get-Process StreamDeck -ErrorAction SilentlyContinue)) { throw "Elgato's Stream Deck app is not running." }

$dir = Join-Path $Out ("stream-deck-" + (Get-Date -Format "yyyyMMdd-HHmm"))
New-Item -ItemType Directory -Force $dir | Out-Null
$csv = Join-Path $dir "frames.csv"
$phases = Join-Path $dir "phases.txt"
$cpu = Join-Path $dir "cpu.txt"

# Spoken only when asked for (-Speak); otherwise the steps are only written here.
$voice = $null
if ($Speak) {
  Add-Type -AssemblyName System.Speech
  $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
}
function Say($text) {
  Write-Host ("[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $text)
  if ($voice) { $voice.Speak($text) }
}
function Mark($name) { "$name $([System.Diagnostics.Stopwatch]::GetTimestamp())" | Add-Content $phases }

# Tavora's plugin runs in the Node that Elgato's app brings; it is found by its folder in the command line, at every
# sample, as Elgato's app may start it again meanwhile.
function PluginProcess {
  $found = Get-CimInstance Win32_Process -Filter "Name like 'node%'" | Where-Object { $_.CommandLine -like "*app.mytavora.tavora*" } | Select-Object -First 1
  if ($found) { Get-Process -Id $found.ProcessId -ErrorAction SilentlyContinue } else { $null }
}
if (-not (PluginProcess)) { Write-Warning "Tavora's plugin isn't running: is it installed, and Stream Deck on in Tavora?" }

# CPU seconds so far, as numbers: Tavora (installed, or a development Electron from a Tavora folder), Elgato's app, the
# plugin. Only what runs at that moment counts, so a process that ends or starts again mid-phase can make a phase off.
function CpuNow {
  $tavora = Get-Process Tavora, electron -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne "electron" -or $_.Path -like "*avora*" }
  $deck = Get-Process StreamDeck -ErrorAction SilentlyContinue
  $node = PluginProcess
  [double[]]@(@($tavora, $deck, $node) | ForEach-Object { [double](($_ | Measure-Object -Property CPU -Sum).Sum) })
}
# The CPU seconds since `before`, as text with a dot whatever Windows' language; a negative one (a process ended) is
# said, and written as it is.
function CpuSince([double[]]$before) {
  $now = CpuNow
  $used = 0..2 | ForEach-Object { [math]::Round($now[$_] - $before[$_], 3) }
  if (@($used | Where-Object { $_ -lt 0 }).Count) { Write-Warning "A measured process ended during this phase: its CPU is off." }
  ($used | ForEach-Object { $_.ToString([cultureinfo]::InvariantCulture) }) -join " "
}

$plan = @(
  @{ name = "none"; say = "Phase none. Switch your Stream Deck to a page without Tavora keys." },
  @{ name = "idle"; say = "Phase idle. Switch to the page with Tavora keys. Leave them as they are." },
  @{ name = "live"; say = "Phase live. Start the stopwatch key, or press an overlay key every few seconds." }
)
# Time to spare for the spoken steps and the samples; what PresentMon captures after the end is left out anyway.
$total = $LeadIn + 3 * $plan.Count * $PhaseSeconds + 120

if (-not $NoGame) {
  $pmArgs = "--process_name $Game.exe --output_file `"$csv`" --qpc_time --timed $total --terminate_after_timed --stop_existing_session --no_console_stats"
  Start-Process -FilePath $PresentMon -ArgumentList $pmArgs -Verb RunAs -WindowStyle Minimized
}
"freq $([System.Diagnostics.Stopwatch]::Frequency)" | Set-Content $phases
"game $Game.exe" | Add-Content $phases
"processes tavora streamdeck plugin" | Set-Content $cpu
Mark "start"

if ($NoGame) { Say "Measuring started. Leave the mouse and keyboard alone." }
else { Say "Capture started. Go back into the game, stand still and do not move the camera." }
Start-Sleep -Seconds $LeadIn

for ($round = 1; $round -le 3; $round++) {
  foreach ($p in $plan) {
    Say "Round $round. $($p.say)"
    Start-Sleep -Seconds 10
    # Each CPU sample is taken next to its mark, so both cover the same seconds.
    Mark "$($p.name)$round"
    $c0 = CpuNow
    Start-Sleep -Seconds ($PhaseSeconds - 10)
    $used = CpuSince $c0
    Mark "end$round$($p.name)"
    "$($p.name)$round $used" | Add-Content $cpu
  }
}
Mark "end"
Say "Done. Thank you. Stop the stopwatch key if it runs."
Write-Output $dir
