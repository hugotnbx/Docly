# Unpacks the LibreOffice MSI (administrative extraction: no install, no registry, no shortcuts).
param([Parameter(Mandatory)][string]$Msi, [Parameter(Mandatory)][string]$Target)
$p = Start-Process msiexec.exe -ArgumentList @('/a', "`"$Msi`"", '/qn', "TARGETDIR=`"$Target`"") -Wait -PassThru
exit $p.ExitCode
