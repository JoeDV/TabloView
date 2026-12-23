# Creates the GitHub release for the current version: tag v<version>, with the Windows installer, the
# Mac zip, the Linux download and the TV app (dist\TabloView-TV.apk, from tvapp\build.py) attached,
# and the release notes. Run after build.ps1 and git push.
# Releases on GitHub are immutable (nothing can be added once published), so it's made as a draft
# first, the Mac app is built on GitHub's Macs (.github/workflows/mac.yml, about 5-10 minutes) and
# attaches TabloView-<version>-AppleSilicon.dmg and -Mac_Intel.dmg to the draft, and then the release is published.
# If the Mac build fails, the draft stays unpublished: run it again with -Resume, or -NoMac.
#   powershell -ExecutionPolicy Bypass -File packaging\publish-release.ps1
#   ... -Commit <sha>   release an earlier commit (default: the current one, which must be on GitHub)
#   ... -Resume         the draft exists: build the Mac app again (or not, with -NoMac) and publish
#   ... -NoMac          publish without the Mac app
# Needs the GitHub CLI, signed in once: winget install GitHub.cli, then gh auth login.
param([string]$Commit = '', [switch]$Resume, [switch]$NoMac)
$ErrorActionPreference = 'Stop'
# Read git's output as UTF-8 (Windows PowerShell otherwise garbles characters like an em dash)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$Gh = (Get-Command gh -ErrorAction SilentlyContinue).Source
if (-not $Gh) { $Gh = "$env:ProgramFiles\GitHub CLI\gh.exe" }
if (-not (Test-Path $Gh)) { throw 'GitHub CLI not found: winget install GitHub.cli, then gh auth login' }

if (-not $Commit) { $Commit = 'HEAD' }
$Commit = git rev-parse "$Commit^{commit}"  # GitHub needs the full commit ID
$Version = ((git show "${Commit}:app/config.py") | Select-String 'APP_VERSION = "(.+)"').Matches[0].Groups[1].Value
$Tag = "v$Version"
$Setup = "dist\TabloView-Setup-$Version.exe"
if (-not (Test-Path $Setup)) { throw "$Setup not found. Run packaging\build.ps1 first." }
$TvApp = "dist\TabloView-TV.apk"
if (-not (Test-Path $TvApp)) { throw "$TvApp not found. Run python tvapp\build.py first." }

# The release points at a commit GitHub must already have
git fetch --quiet origin
git merge-base --is-ancestor $Commit origin/main
if ($LASTEXITCODE -ne 0) { throw "Push first: $Commit isn't on GitHub yet" }

# Mac and Linux downloads: the source of that commit (the start scripts stay runnable)
$Mac = "dist\TabloView-$Version-mac.zip"
$Linux = "dist\TabloView-$Version-linux.tar.gz"
git archive --format=zip --prefix=TabloView/ -o $Mac $Commit
git archive --format=tar.gz --prefix=TabloView/ -o $Linux $Commit

$Notes = ((git show "${Commit}:packaging/release-notes.txt") -join "`n").Trim()
$Body = @"
$Notes

**Downloads**
- **Windows:** ``TabloView-Setup-$Version.exe``, or get it from the [Microsoft Store](https://apps.microsoft.com/detail/9NCWVSC7KX2N) (updates automatically). The installer isn't code-signed, so Windows may say "Windows protected your PC": click **More info**, then **Run anyway**.
- **Mac (Apple Silicon, M1 and later):** ``TabloView-$Version-AppleSilicon.dmg``, the Mac app. It isn't signed by Apple, so macOS asks once before opening it: see [MAC.md](https://github.com/JoeDV/TabloView/blob/main/MAC.md)
- **Mac (Intel, macOS 12 or later):** ``TabloView-$Version-Mac_Intel.dmg``, the same Mac app for Intel Macs. macOS asks once before opening it too
- **Mac, from source:** ``TabloView-$Version-mac.zip``, run from Terminal, see [MAC.md](https://github.com/JoeDV/TabloView/blob/main/MAC.md#running-it-from-terminal)
- **Linux:** ``TabloView-$Version-linux.tar.gz``, see [LINUX.md](https://github.com/JoeDV/TabloView/blob/main/LINUX.md)
- **Google TV and Fire TV:** ``TabloView-TV.apk``, the TabloView app for your TV (TabloView keeps running on your PC, with network access on). Install it with the Downloader app from ``https://github.com/JoeDV/TabloView/releases/latest/download/TabloView-TV.apk``

TabloView is free. If it's useful to you, please consider a donation to my charity, [Cheers From Emily](https://cheersfromemily.org), which brings hope, joy and technology to children with cancer.
"@

if ($NoMac) {
  $Body = $Body -replace '(?m)^- \*\*Mac \((Apple Silicon|Intel).*\r?\n', ''
}

$draft = $null
try { $draft = (& $Gh release view $Tag --json isDraft -q .isDraft 2>$null) } catch { $draft = $null }
if ($draft -eq 'false') { throw "Release $Tag is already published on GitHub" }
if ($draft -eq 'true' -and -not $Resume) { throw "A draft of $Tag is already on GitHub: run again with -Resume" }
if ($draft -ne 'true' -and $Resume) { throw "No draft of $Tag on GitHub to resume" }

# Notes go through a file: Windows PowerShell splits a quoted argument with quotes inside it
$NotesFile = Join-Path $Root 'dist\release-notes.md'
[IO.File]::WriteAllText($NotesFile, $Body, (New-Object Text.UTF8Encoding $false))
if (-not $Resume) {
  & $Gh release create $Tag $Setup $Mac $Linux $TvApp --draft --target $Commit --title "TabloView $Version" --notes-file $NotesFile
  if ($LASTEXITCODE -ne 0) { throw 'Creating the draft release failed' }
  Write-Host "Draft $Tag made on GitHub"
}

if (-not $NoMac) {
  $before = (& $Gh run list --workflow mac.yml --limit 1 --json databaseId -q '.[0].databaseId')
  & $Gh workflow run mac.yml -f tag=$Tag -f ref=$Commit
  if ($LASTEXITCODE -ne 0) { throw 'Starting the Mac app build failed (the draft is still there: -Resume)' }
  $run = $null
  for ($i = 0; $i -lt 30 -and -not $run; $i++) {
    Start-Sleep -Seconds 4
    $latest = (& $Gh run list --workflow mac.yml --limit 1 --json databaseId -q '.[0].databaseId')
    if ($latest -and $latest -ne $before) { $run = $latest }
  }
  if (-not $run) { throw 'The Mac app build did not start (the draft is still there: -Resume)' }
  Write-Host "Building the Mac app: https://github.com/JoeDV/TabloView/actions/runs/$run"
  & $Gh run watch $run --exit-status --interval 20 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "The Mac app build failed (the draft is still there: -Resume to try again, or -Resume -NoMac)" }
  $assets = (& $Gh release view $Tag --json assets -q '.assets[].name')
  foreach ($dmg in "TabloView-$Version-AppleSilicon.dmg", "TabloView-$Version-Mac_Intel.dmg") {
    if (-not ($assets -contains $dmg)) { throw "$dmg isn't on the draft (-Resume to try again)" }
  }
}

if ($NoMac) { & $Gh release edit $Tag --notes-file $NotesFile | Out-Null }
& $Gh release edit $Tag --draft=false --latest
if ($LASTEXITCODE -ne 0) { throw 'Publishing the draft failed' }
Write-Host "Released $Tag on GitHub: https://github.com/JoeDV/TabloView/releases/tag/$Tag" -ForegroundColor Green
