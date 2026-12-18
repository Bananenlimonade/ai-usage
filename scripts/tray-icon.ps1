<#
.SYNOPSIS
  Windows System Tray companion app for the AI Usage Dashboard.
#>
param(
  [string]$ProjectRoot = '',
  [int]$PollSeconds = 15
)

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (-not ('NativeTrayMethods' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class NativeTrayMethods {
    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool DestroyIcon(IntPtr hIcon);
}
'@
}

$script:ProviderShortNames = @{
  'antigravity' = 'AGY'
  'claude'      = 'Claude'
  'codex'       = 'Codex'
}

<#
.SYNOPSIS
  Converts numeric or culture-invariant string values to double, or returns $null.
#>
function Convert-ToInvariantDouble {
  param($Value)

  if ($null -eq $Value) { return $null }
  try {
    if ($Value -is [string]) {
      $trimmed = $Value.Trim()
      if ([string]::IsNullOrEmpty($trimmed)) { return $null }
      $parsed = 0.0
      $styles = [System.Globalization.NumberStyles]::Float
      if ([double]::TryParse($trimmed, $styles, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$parsed)) {
        if (-not [double]::IsNaN($parsed) -and -not [double]::IsInfinity($parsed)) {
          return $parsed
        }
      }
      return $null
    }
    $num = [System.Convert]::ToDouble($Value, [System.Globalization.CultureInfo]::InvariantCulture)
    if (-not [double]::IsNaN($num) -and -not [double]::IsInfinity($num)) {
      return $num
    }
  } catch {}
  return $null
}

<#
.SYNOPSIS
  Resolves the short display label for a provider object.
#>
function Get-ProviderShortName {
  param($Provider)

  if ($null -eq $Provider) { return 'Provider' }
  $id = if ($null -ne $Provider.id) { ([string]$Provider.id).Trim().ToLowerInvariant() } else { '' }
  if ($id -and $script:ProviderShortNames.ContainsKey($id)) {
    return $script:ProviderShortNames[$id]
  }
  $name = if ($null -ne $Provider.Name) { ([string]$Provider.Name).Trim() } else { '' }
  if (-not [string]::IsNullOrEmpty($name)) {
    return $name
  }
  if ($id) { return $id }
  return 'Provider'
}

<#
.SYNOPSIS
  Returns the highest clamped usedPercent (0..100) across a provider's buckets, or $null.
#>
function Get-ProviderMaxUsedPercent {
  param($Provider)

  if ($null -eq $Provider -or $null -eq $Provider.groups) { return $null }
  $maxUsed = $null
  foreach ($group in @($Provider.groups)) {
    if ($null -eq $group -or $null -eq $group.buckets) { continue }
    foreach ($bucket in @($group.buckets)) {
      if ($null -eq $bucket) { continue }
      $used = Convert-ToInvariantDouble $bucket.usedPercent
      if ($null -eq $used) {
        $remaining = Convert-ToInvariantDouble $bucket.remainingPercent
        if ($null -ne $remaining) {
          $used = 100.0 - $remaining
        }
      }
      if ($null -ne $used) {
        $clamped = [Math]::Min(100.0, [Math]::Max(0.0, $used))
        if ($null -eq $maxUsed -or $clamped -gt $maxUsed) {
          $maxUsed = $clamped
        }
      }
    }
  }
  return $maxUsed
}

<#
.SYNOPSIS
  Builds a WinForms NotifyIcon tooltip string strictly clamped to <= 63 characters.
#>
function Get-TooltipText {
  param($Providers)

  $defaultText = 'AI Usage Dashboard'
  if ($null -eq $Providers) { return $defaultText }

  $parts = New-Object System.Collections.Generic.List[string]
  foreach ($provider in @($Providers)) {
    if ($null -eq $provider) { continue }
    $maxUsed = Get-ProviderMaxUsedPercent $provider
    if ($null -eq $maxUsed) { continue }
    $label = Get-ProviderShortName $provider
    $pct = [int][Math]::Round($maxUsed, [System.MidpointRounding]::AwayFromZero)
    $parts.Add(('{0} {1}%' -f $label, $pct))
  }

  if ($parts.Count -eq 0) {
    return $defaultText
  }

  $sep = ' ' + [char]0x00B7 + ' '
  $text = ($parts.ToArray()) -join $sep
  if ($text.Length -gt 63) {
    $text = $text.Substring(0, 60) + '...'
  }
  return $text
}

<#
.SYNOPSIS
  Draws a 32x32 circular status gauge badge icon and returns an owned System.Drawing.Icon copy.
#>
function New-StatusGaugeIcon {
  param(
    [double]$worstUsedPct,
    [bool]$hasData
  )

  $bmp = $null
  $g = $null
  $bgBrush = $null
  $dotBrush = $null
  $trackPen = $null
  $arcPen = $null
  $tempIcon = $null
  $hIcon = [IntPtr]::Zero

  try {
    $bmp = New-Object System.Drawing.Bitmap(32, 32, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $bgColor = [System.Drawing.ColorTranslator]::FromHtml('#0b0e14')
    $trackColor = [System.Drawing.ColorTranslator]::FromHtml('#1e293b')

    if (-not $hasData) {
      $statusHex = '#64748b'
      $clamped = 0.0
    } else {
      $clamped = [Math]::Min(100.0, [Math]::Max(0.0, $worstUsedPct))
      if ($clamped -le 50.0) {
        $statusHex = '#22c55e'
      } elseif ($clamped -le 80.0) {
        $statusHex = '#f59e0b'
      } else {
        $statusHex = '#ef4444'
      }
    }
    $statusColor = [System.Drawing.ColorTranslator]::FromHtml($statusHex)

    $bgBrush = New-Object System.Drawing.SolidBrush($bgColor)
    $g.FillEllipse($bgBrush, 1.0, 1.0, 30.0, 30.0)

    $trackPen = New-Object System.Drawing.Pen($trackColor, [float]3.8)
    $trackPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $trackPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $g.DrawArc($trackPen, [float]4.5, [float]4.5, [float]23.0, [float]23.0, [float]135.0, [float]270.0)

    $arcPen = New-Object System.Drawing.Pen($statusColor, [float]3.8)
    $arcPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $arcPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round

    if (-not $hasData) {
      $g.DrawArc($arcPen, [float]4.5, [float]4.5, [float]23.0, [float]23.0, [float]135.0, [float]270.0)
    } elseif ($clamped -gt 0.0) {
      $sweep = [float][Math]::Max(10.0, 270.0 * ($clamped / 100.0))
      $g.DrawArc($arcPen, [float]4.5, [float]4.5, [float]23.0, [float]23.0, [float]135.0, $sweep)
    }

    $dotBrush = New-Object System.Drawing.SolidBrush($statusColor)
    $g.FillEllipse($dotBrush, 12.5, 12.5, 7.0, 7.0)

    $hIcon = $bmp.GetHicon()
    $tempIcon = [System.Drawing.Icon]::FromHandle($hIcon)
    $ownedIcon = [System.Drawing.Icon]$tempIcon.Clone()
    return $ownedIcon
  } finally {
    if ($null -ne $tempIcon) { try { $tempIcon.Dispose() } catch {} }
    if ($hIcon -ne [IntPtr]::Zero) { try { [void][NativeTrayMethods]::DestroyIcon($hIcon) } catch {} }
    if ($null -ne $dotBrush) { try { $dotBrush.Dispose() } catch {} }
    if ($null -ne $arcPen) { try { $arcPen.Dispose() } catch {} }
    if ($null -ne $trackPen) { try { $trackPen.Dispose() } catch {} }
    if ($null -ne $bgBrush) { try { $bgBrush.Dispose() } catch {} }
    if ($null -ne $g) { try { $g.Dispose() } catch {} }
    if ($null -ne $bmp) { try { $bmp.Dispose() } catch {} }
  }
}

<#
.SYNOPSIS
  Resolves the node.exe executable path without hardcoding user-specific directories.
#>
function Resolve-NodeExe {
  $cmd = Get-Command 'node.exe' -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source)) {
    return $cmd.Source
  }
  if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
    $pfNode = Join-Path $env:ProgramFiles 'nodejs\node.exe'
    if (Test-Path -LiteralPath $pfNode) {
      return $pfNode
    }
  }
  return 'node.exe'
}

<#
.SYNOPSIS
  Launches a project Node.js script hidden without creating a console window.
#>
function Start-HiddenNodeScript {
  param(
    [Parameter(Mandatory = $true)][string]$RootDir,
    [Parameter(Mandatory = $true)][string]$RelativeScriptPath,
    [string[]]$ScriptArgs = @(),
    [switch]$ReturnProcess
  )

  $scriptPath = Join-Path $RootDir $RelativeScriptPath
  if (-not (Test-Path -LiteralPath $scriptPath)) { return $null }

  $nodeExe = Resolve-NodeExe
  $quotedArgs = New-Object System.Collections.Generic.List[string]
  $quotedArgs.Add(('"{0}"' -f $scriptPath))
  foreach ($arg in $ScriptArgs) {
    if ([string]::IsNullOrEmpty($arg)) { continue }
    if ($arg -match '\s') {
      $quotedArgs.Add(('"{0}"' -f $arg))
    } else {
      $quotedArgs.Add($arg)
    }
  }

  try {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $nodeExe
    $psi.Arguments = ($quotedArgs.ToArray() -join ' ')
    $psi.WorkingDirectory = $RootDir
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $proc = [System.Diagnostics.Process]::Start($psi)

    if ($ReturnProcess) {
      return $proc
    }
    if ($null -ne $proc) {
      try { $proc.Dispose() } catch {}
    }
  } catch {
    return $null
  }
  return $null
}

<#
.SYNOPSIS
  Builds a concise read-only menu label for a provider entry.
#>
function Format-ProviderMenuLine {
  param($Provider)

  $label = Get-ProviderShortName $Provider
  $maxUsed = Get-ProviderMaxUsedPercent $Provider
  if ($null -ne $maxUsed) {
    $usedInt = [int][Math]::Round($maxUsed, [System.MidpointRounding]::AwayFromZero)
    $leftInt = [int][Math]::Max(0, 100 - $usedInt)
    return ('{0}: {1}% used ({2}% left)' -f $label, $usedInt, $leftInt)
  }

  $status = if ($null -ne $Provider.status) { ([string]$Provider.status).Trim().ToLowerInvariant() } else { '' }
  switch ($status) {
    'not_installed' { return ('{0}: Not installed' -f $label) }
    'error'         { return ('{0}: Sync error' -f $label) }
    default         { return ('{0}: No data' -f $label) }
  }
}

<#
.SYNOPSIS
  Starts the single-instance tray application loop and cleans up all handles on exit.
#>
function Start-TrayApp {
  param(
    [Parameter(Mandatory = $true)][string]$RootDir,
    [int]$IntervalSeconds = 15
  )

  $effectiveIntervalMs = [Math]::Max(1, $IntervalSeconds) * 1000
  $createdNew = $false
  $mutex = New-Object System.Threading.Mutex($false, 'Local\AI-Usage-Dashboard-Tray', [ref]$createdNew)
  if (-not $createdNew) {
    if ($null -ne $mutex) {
      try { $mutex.Close() } catch {}
      try { $mutex.Dispose() } catch {}
    }
    exit 0
  }

  $envDataDir = $env:AI_USAGE_DATA_DIR
  if (-not [string]::IsNullOrWhiteSpace($envDataDir)) {
    $dataDir = [System.IO.Path]::GetFullPath($envDataDir)
  } else {
    $dataDir = Join-Path $RootDir 'data'
  }
  if (-not (Test-Path -LiteralPath $dataDir)) {
    [void](New-Item -ItemType Directory -Path $dataDir -Force)
  }

  $pidPath = Join-Path $dataDir 'tray.pid'
  $snapshotPath = Join-Path $dataDir 'snapshot.json'
  [System.IO.File]::WriteAllText($pidPath, [string]$PID, [System.Text.UTF8Encoding]::new($false))

  [System.Windows.Forms.Application]::EnableVisualStyles()

  $notifyIcon = $null
  $contextMenu = $null
  $boldFont = $null
  $pollTimer = $null
  $syncWatchTimer = $null
  $script:syncProcess = $null
  $script:lastMtimeUtc = [datetime]::MinValue
  $script:hasLoadedOnce = $false
  $dynamicMenuItems = New-Object System.Collections.Generic.List[System.Windows.Forms.ToolStripItem]

  try {
    $contextMenu = New-Object System.Windows.Forms.ContextMenuStrip

    $openItem = New-Object System.Windows.Forms.ToolStripMenuItem('Open Dashboard')
    $boldFont = New-Object System.Drawing.Font($openItem.Font, [System.Drawing.FontStyle]::Bold)
    $openItem.Font = $boldFont
    $openItem.add_Click({
      Start-HiddenNodeScript -RootDir $RootDir -RelativeScriptPath 'scripts\launch-dashboard.mjs' | Out-Null
    })

    $syncItem = New-Object System.Windows.Forms.ToolStripMenuItem('Sync Now')
    $sepTop = New-Object System.Windows.Forms.ToolStripSeparator
    $sepBottom = New-Object System.Windows.Forms.ToolStripSeparator
    $stopExitItem = New-Object System.Windows.Forms.ToolStripMenuItem('Stop Server && Exit')
    $exitItem = New-Object System.Windows.Forms.ToolStripMenuItem('Exit Tray')

    [void]$contextMenu.Items.Add($openItem)
    [void]$contextMenu.Items.Add($syncItem)
    [void]$contextMenu.Items.Add($sepTop)
    [void]$contextMenu.Items.Add($sepBottom)
    [void]$contextMenu.Items.Add($stopExitItem)
    [void]$contextMenu.Items.Add($exitItem)

    $notifyIcon = New-Object System.Windows.Forms.NotifyIcon
    $notifyIcon.ContextMenuStrip = $contextMenu
    $notifyIcon.Text = 'AI Usage Dashboard'
    $notifyIcon.Icon = New-StatusGaugeIcon -worstUsedPct 0 -hasData $false
    $notifyIcon.Visible = $true

    $setDynamicProviders = {
      param($providersList)

      foreach ($oldItem in $dynamicMenuItems) {
        [void]$contextMenu.Items.Remove($oldItem)
        try { $oldItem.Dispose() } catch {}
      }
      $dynamicMenuItems.Clear()

      $insertIdx = $contextMenu.Items.IndexOf($sepBottom)
      $entries = @($providersList)
      if ($entries.Count -eq 0) {
        $emptyItem = New-Object System.Windows.Forms.ToolStripMenuItem('No usage snapshot yet')
        $emptyItem.Enabled = $false
        [void]$contextMenu.Items.Insert($insertIdx, $emptyItem)
        [void]$dynamicMenuItems.Add($emptyItem)
        return
      }

      foreach ($provider in $entries) {
        if ($null -eq $provider) { continue }
        $line = (Format-ProviderMenuLine $provider).Replace('&', '&&')
        $item = New-Object System.Windows.Forms.ToolStripMenuItem($line)
        $item.Enabled = $false
        [void]$contextMenu.Items.Insert($insertIdx, $item)
        [void]$dynamicMenuItems.Add($item)
        $insertIdx++
      }
    }

    $applySnapshotState = {
      param($providersList)

      $worstUsed = 0.0
      $hasData = $false
      foreach ($provider in @($providersList)) {
        $pMax = Get-ProviderMaxUsedPercent $provider
        if ($null -ne $pMax) {
          if (-not $hasData -or $pMax -gt $worstUsed) {
            $worstUsed = $pMax
          }
          $hasData = $true
        }
      }

      $tooltip = Get-TooltipText $providersList
      if ($tooltip.Length -gt 63) {
        $tooltip = $tooltip.Substring(0, 60) + '...'
      }
      $notifyIcon.Text = $tooltip

      $nextIcon = New-StatusGaugeIcon -worstUsedPct $worstUsed -hasData $hasData
      $prevIcon = $notifyIcon.Icon
      $notifyIcon.Icon = $nextIcon
      if ($null -ne $prevIcon) {
        try { $prevIcon.Dispose() } catch {}
      }

      & $setDynamicProviders $providersList
    }

    $refreshSnapshot = {
      param([switch]$Force)

      if (-not (Test-Path -LiteralPath $snapshotPath)) {
        if (-not $script:hasLoadedOnce -or $script:lastMtimeUtc -ne [datetime]::MinValue) {
          $script:lastMtimeUtc = [datetime]::MinValue
          $script:hasLoadedOnce = $true
          & $applySnapshotState @()
        }
        return
      }

      try {
        $mtimeUtc = [System.IO.File]::GetLastWriteTimeUtc($snapshotPath)
        if (-not $Force -and $script:hasLoadedOnce -and $mtimeUtc -eq $script:lastMtimeUtc) {
          return
        }
        $rawJson = [System.IO.File]::ReadAllText($snapshotPath, [System.Text.Encoding]::UTF8)
        $snapshot = $rawJson | ConvertFrom-Json
        $script:lastMtimeUtc = $mtimeUtc
        $script:hasLoadedOnce = $true
        $providers = if ($null -ne $snapshot -and $null -ne $snapshot.providers) { @($snapshot.providers) } else { @() }
        & $applySnapshotState $providers
      } catch {
        # Ignore transient read/parse errors during atomic writes; retry on next poll
      }
    }

    $syncWatchTimer = New-Object System.Windows.Forms.Timer
    $syncWatchTimer.Interval = 800
    $syncWatchTimer.add_Tick({
      if ($null -ne $script:syncProcess -and $script:syncProcess.HasExited) {
        try { $script:syncProcess.Dispose() } catch {}
        $script:syncProcess = $null
        $syncWatchTimer.Stop()
        $syncItem.Text = 'Sync Now'
        $syncItem.Enabled = $true
        & $refreshSnapshot -Force
      }
    })

    $syncItem.add_Click({
      if ($null -ne $script:syncProcess -and -not $script:syncProcess.HasExited) {
        return
      }
      if ($null -ne $script:syncProcess) {
        try { $script:syncProcess.Dispose() } catch {}
        $script:syncProcess = $null
      }
      $syncItem.Text = 'Syncing...'
      $syncItem.Enabled = $false
      $script:syncProcess = Start-HiddenNodeScript -RootDir $RootDir -RelativeScriptPath 'src\sync.js' -ScriptArgs @('--force-claude') -ReturnProcess
      if ($null -ne $script:syncProcess) {
        $syncWatchTimer.Start()
      } else {
        $syncItem.Text = 'Sync Now'
        $syncItem.Enabled = $true
      }
    })

    $stopExitItem.add_Click({
      $proc = Start-HiddenNodeScript -RootDir $RootDir -RelativeScriptPath 'scripts\stop-server.mjs' -ReturnProcess
      if ($null -ne $proc) {
        try { [void]$proc.WaitForExit(4000) } catch {}
        try { $proc.Dispose() } catch {}
      }
      [System.Windows.Forms.Application]::Exit()
    })

    $exitItem.add_Click({
      [System.Windows.Forms.Application]::Exit()
    })

    $notifyIcon.add_MouseClick({
      param($sender, $e)
      if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
        Start-HiddenNodeScript -RootDir $RootDir -RelativeScriptPath 'scripts\launch-dashboard.mjs' | Out-Null
      }
    })

    & $refreshSnapshot -Force

    $pollTimer = New-Object System.Windows.Forms.Timer
    $pollTimer.Interval = $effectiveIntervalMs
    $pollTimer.add_Tick({
      & $refreshSnapshot
    })
    $pollTimer.Start()

    [System.Windows.Forms.Application]::Run()
  } finally {
    if ($null -ne $pollTimer) {
      try { $pollTimer.Stop() } catch {}
      try { $pollTimer.Dispose() } catch {}
    }
    if ($null -ne $syncWatchTimer) {
      try { $syncWatchTimer.Stop() } catch {}
      try { $syncWatchTimer.Dispose() } catch {}
    }
    if ($null -ne $script:syncProcess) {
      try { $script:syncProcess.Dispose() } catch {}
      $script:syncProcess = $null
    }
    if ($null -ne $notifyIcon) {
      try { $notifyIcon.Visible = $false } catch {}
      $currentIcon = $notifyIcon.Icon
      try { $notifyIcon.Icon = $null } catch {}
      if ($null -ne $currentIcon) {
        try { $currentIcon.Dispose() } catch {}
      }
      try { $notifyIcon.Dispose() } catch {}
    }
    foreach ($dynItem in $dynamicMenuItems) {
      try { $dynItem.Dispose() } catch {}
    }
    if ($null -ne $contextMenu) {
      try { $contextMenu.Dispose() } catch {}
    }
    if ($null -ne $boldFont) {
      try { $boldFont.Dispose() } catch {}
    }
    try {
      if (Test-Path -LiteralPath $pidPath) {
        $stored = ([System.IO.File]::ReadAllText($pidPath)).Trim()
        if ($stored -eq [string]$PID) {
          Remove-Item -LiteralPath $pidPath -Force -ErrorAction SilentlyContinue
        }
      }
    } catch {}
    if ($null -ne $mutex) {
      try { $mutex.Close() } catch {}
      try { $mutex.Dispose() } catch {}
    }
  }
}

if ($MyInvocation.InvocationName -ne '.') {
  if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    $ProjectRoot = Split-Path -Parent $PSScriptRoot
  }
  $resolvedRoot = [System.IO.Path]::GetFullPath($ProjectRoot)
  Start-TrayApp -RootDir $resolvedRoot -IntervalSeconds $PollSeconds
}
