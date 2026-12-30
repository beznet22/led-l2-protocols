#requires -RunAsAdministrator
<#
  Put the LED capture NIC into raw-Layer-2 "LED mode":
  disables every Windows protocol binding on the adapter EXCEPT the Npcap packet driver,
  so Windows (ARP/DHCP/IPv6/LLDP) stops emitting frames on the LED wire while
  tshark and wpcap can still send/receive raw Ethernet frames.

  The pre-change binding state is snapshotted to
  devices/aowe/f500/backups/nic_bindings.json so nic_normal_mode.ps1 restores it exactly.
#>
[CmdletBinding()]
param([string]$AdapterName = 'Ethernet 8')

$ErrorActionPreference = 'Stop'
if ($AdapterName -match 'Wi-?Fi|Wireless|WLAN|Bluetooth') {
    throw "Refusing to touch non-wired adapter '$AdapterName'."
}
$principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'nic_led_mode.ps1 must run from an elevated PowerShell.'
}

$adapter = Get-NetAdapter -Name $AdapterName -ErrorAction Stop
$keep = 'nmap_npcap'   # capture/send binding must stay enabled
$snap = Join-Path $PSScriptRoot '..\devices\aowe\f500\backups\nic_bindings.json'

$bindings = Get-NetAdapterBinding -Name $AdapterName
$enabled = @($bindings | Where-Object { $_.Enabled -and $_.ComponentID -ne $keep } | Select-Object -ExpandProperty ComponentID)

New-Item -ItemType Directory -Force -Path (Split-Path $snap) | Out-Null
[ordered]@{
    adapter       = $AdapterName
    interfaceGuid = $adapter.InterfaceGuid
    enabled       = $enabled
    keptEnabled   = @($keep)
    savedAt       = (Get-Date -Format o)
} | ConvertTo-Json | Set-Content -Path $snap -Encoding UTF8

foreach ($id in $enabled) {
    Disable-NetAdapterBinding -Name $AdapterName -ComponentID $id -Confirm:$false | Out-Null
}

$after = Get-NetAdapterBinding -Name $AdapterName | Where-Object Enabled | Select-Object -ExpandProperty ComponentID
Write-Output ("LED mode on '{0}': disabled {1} binding(s); still enabled: {2}" -f $AdapterName, $enabled.Count, ($after -join ', '))
