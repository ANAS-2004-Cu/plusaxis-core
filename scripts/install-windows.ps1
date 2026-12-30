# Run once from PowerShell: puts a PlusAxis shortcut on the desktop and starts it with Windows.
param([Parameter(Mandatory)][ValidateSet("lounge","centers","restaurant","pharmacy","inventory","clinic","contracting")][string]$Product)
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in @($shell.SpecialFolders("Desktop"), $shell.SpecialFolders("Startup"))) {
  $link = $shell.CreateShortcut((Join-Path $folder "PlusAxis-$Product.lnk"))
  $link.TargetPath = Join-Path $PSScriptRoot "start-windows.bat"
  $link.Arguments = $Product
  $link.WorkingDirectory = Split-Path $PSScriptRoot
  $link.Save()
}
Write-Host "Done. PlusAxis $Product starts with Windows."
