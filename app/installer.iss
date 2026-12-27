; The Windows installer. package.sh passes Exe and Version.

[Setup]
AppId=re.vibewa.tokenware
AppName=Tokenware
AppVersion={#Version}
AppPublisher=Tokenware
VersionInfoVersion={#Version}
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\Tokenware
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
; package.sh's folder for all platforms.
OutputDir=out
OutputBaseFilename=tokenware-windows-x86_64-setup
SetupIconFile=icons\icon.ico
UninstallDisplayName=Tokenware
UninstallDisplayIcon={app}\tokenware.exe
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern

[Files]
Source: "{#Exe}"; DestDir: "{app}"; Flags: ignoreversion
Source: "THIRD_PARTY_NOTICES.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\Tokenware"; Filename: "{app}\tokenware.exe"; AppUserModelID: "re.vibewa.tokenware"

[Registry]
; Start at login, which the app sets itself.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "re.vibewa.tokenware"; Flags: uninsdeletevalue

[Run]
Filename: "{app}\tokenware.exe"; Description: "Start Tokenware"; Flags: nowait postinstall skipifsilent

[Code]
// The app has no window to close, and Windows can't replace or delete it while it runs.
procedure StopTokenware;
var
  Code: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM tokenware.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopTokenware;
  Result := '';
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if Step = usUninstall then
    StopTokenware;
end;
