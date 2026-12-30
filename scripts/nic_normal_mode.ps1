#requires -RunAsAdministrator
<#
  Restore the LED capture NIC to normal Windows networking:
  re-enables the protocol bindings that nic_led_mode.ps1 disabled, using the
  snapshot in devices/aowe/f500/backups/nic_bindings.json.
  Falls back to the standard Windows binding set if no snapshot exists.
#>
[CmdletBinding()]
param([string]$AdapterName = 'Ethernet 8')

$ErrorActionPreference = 'Stop'
if ($AdapterName -match 'Wi-?Fi|Wireless|WLAN|Bluetooth') {
    throw "Refusing to touch non-wired adapter '$AdapterName'."
}
$principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'nic_normal_mode.ps1 must run from an elevated PowerShell.'
}

$snap = Join-Path $PSScriptRoot '..\devices\aowe\f500\backups\nic_bindings.json'
if (Test-Path $snap) {
    $state = Get-Content $snap -Raw | ConvertFrom-Json
    $targets = @($state.enabled)
} else {
    $targets = @('ms_tcpip', 'ms_tcpip6', 'ms_msclient', 'ms_server', 'ms_lldp', 'ms_lltdio', 'ms_rspndr', 'ms_pacer')
}

$current = Get-NetAdapterBinding -Name $AdapterName
$restored = @()
foreach ($id in $targets) {
    $b = $current | Where-Object ComponentID -eq $id
    if ($b -and -not $b.Enabled) {
        Enable-NetAdapterBinding -Name $AdapterName -ComponentID $id -Confirm:$false | Out-Null
        $restored += $id
    }
}

$after = Get-NetAdapterBinding -Name $AdapterName | Where-Object Enabled | Select-Object -ExpandProperty ComponentID
Write-Output ("Normal mode on '{0}': re-enabled {1} binding(s); enabled now: {2}" -f $AdapterName, $restored.Count, ($after -join ', '))
