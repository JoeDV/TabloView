; Inno Setup script for TabloView. Built by packaging/build.ps1 (pass /DAppVersion=x.y.z).
; Per-user install: no admin rights needed, installs to %LOCALAPPDATA%\Programs\TabloView.

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif

[Setup]
AppId={{6F2C8E14-3B7A-4D61-9C2E-7A1B5D0E4F93}
AppName=TabloView
AppVersion={#AppVersion}
AppVerName=TabloView {#AppVersion}
AppPublisher=Joe Del Vecchio
DefaultDirName={localappdata}\Programs\TabloView
DefaultGroupName=TabloView
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=TabloView-Setup-{#AppVersion}
SetupIconFile=..\build\stage\tabloview.ico
UninstallDisplayIcon={app}\TabloView.exe
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=force

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"
Name: "startup"; Description: "Start TabloView when I sign in to Windows"; GroupDescription: "Shortcuts:"; Flags: unchecked

[Files]
Source: "..\dist\TabloView\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\TabloView"; Filename: "{app}\TabloView.exe"
Name: "{group}\Uninstall TabloView"; Filename: "{uninstallexe}"
Name: "{userdesktop}\TabloView"; Filename: "{app}\TabloView.exe"; Tasks: desktopicon

[Registry]
; Start with Windows, quietly in the tray. The same value is switched from Device in the app
; (app/startup.py), and removed on uninstall either way.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "TabloView"; ValueData: """{app}\TabloView.exe"" --background"; Tasks: startup; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "TabloView"; Flags: uninsdeletevalue

[InstallDelete]
; Installers before 1.1.4 started TabloView from a Startup-folder shortcut (which opened the browser)
Type: files; Name: "{userstartup}\TabloView.lnk"

[Run]
Filename: "{app}\TabloView.exe"; Description: "Open TabloView now"; Flags: nowait postinstall skipifsilent

[UninstallRun]
; Stop a running copy so its files can be removed
Filename: "{sys}\taskkill.exe"; Parameters: "/f /im TabloView.exe"; Flags: runhidden; RunOnceId: "StopTabloView"

[Code]
// Stop any running TabloView first, this copy's or the Store's (same TabloView.exe). Otherwise an
// older copy left in the tray keeps answering on port 7070, and the new one just opens it.
// Before that, ask it what it's doing (same checks as the app's own, in tabloview.py busy_with).
function AskTabloView(Path: String): String;
var
  Http: Variant;
begin
  Result := '';
  try
    Http := CreateOleObject('WinHttp.WinHttpRequest.5.1');
    Http.SetTimeouts(2000, 2000, 5000, 5000);
    Http.Open('GET', 'http://127.0.0.1:7070' + Path, False);
    Http.SetRequestHeader('X-TabloView', '1');
    Http.Send('');
    if Http.Status = 200 then
      Result := Http.ResponseText;
  except
    Result := '';
  end;
end;

function BusyWith(): String;
var
  Tuners, Exports: String;
begin
  Result := '';
  Tuners := AskTabloView('/api/live/tuners');
  if (Pos('"tabloview":true', Tuners) > 0) or (Pos('"streams":[{', AskTabloView('/api/tuner')) > 0) then
    Result := Result + '•  Live TV is playing; it will stop.' + #13#10;
  Exports := AskTabloView('/api/exports');
  if (Pos('"status":"downloading"', Exports) > 0) or (Pos('"status":"pending"', Exports) > 0) then
    Result := Result + '•  A recording is being copied to this PC; that will stop and can be started again.' + #13#10;
  if Pos('"commercials":{"state":"running"', AskTabloView('/api/library/status')) > 0 then
    Result := Result + '•  Commercials are being found in a recording; it starts that one over next time.' + #13#10;
  if (Result <> '') and (Pos('"state":"recording"', Tuners) > 0) then
    Result := Result + '•  The Tablo is recording; that carries on, since the Tablo does it, not TabloView.' + #13#10;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
  Busy: String;
begin
  Busy := BusyWith();
  if (Busy <> '') and (SuppressibleMsgBox('TabloView is running and is in use:' + #13#10#13#10 + Busy + #13#10 +
      'Close it now and install?', mbConfirmation, MB_YESNO, IDNO) <> IDYES) then
  begin
    Result := 'TabloView was left running. Run setup again when it''s free.';
    exit;
  end;
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/f /im TabloView.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Sleep(1000);
  Result := '';
end;

[UninstallDelete]
; Keep the user's sign-in and settings in %LOCALAPPDATA%\TabloView unless they delete it themselves;
; only clear temporary stream files.
Type: filesandordirs; Name: "{localappdata}\TabloView\transcode"
