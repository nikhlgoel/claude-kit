# claude-uri-picker.ps1 - tiny profile chooser used by claude-uri-router.ps1.
# Runs as its OWN process (started without a hide flag) so its window is actually visible; a window shown
# by a hidden-launched process inherits that hidden start state and never appears.
# -Candidates "name|display text;name|display text"   -Default "name"   -TimeoutSeconds N (auto-close)
# Prints the chosen profile name to stdout (nothing if the dialog is closed or times out).
param([string]$Candidates, [string]$Default, [int]$TimeoutSeconds = 300)

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$items = @($Candidates -split ';' | Where-Object { $_ } | ForEach-Object { $p = $_ -split '\|', 2; [pscustomobject]@{ Name = $p[0]; Text = $p[1] } })
if ($items.Count -eq 0) { exit 0 }

$form = New-Object Windows.Forms.Form
$form.Text = 'Claude sign-in link'
$form.TopMost = $true
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.ClientSize = New-Object Drawing.Size(400, (60 + 44 * $items.Count))
$label = New-Object Windows.Forms.Label
$label.Text = 'Which Claude profile is this sign-in / link for?'
$label.AutoSize = $true
$label.Location = New-Object Drawing.Point(14, 16)
$form.Controls.Add($label)
$script:picked = $null
$y = 46
foreach ($c in $items) {
    $b = New-Object Windows.Forms.Button
    $b.Text = if ($c.Text) { $c.Text } else { $c.Name }
    $b.Tag = $c.Name
    $b.Size = New-Object Drawing.Size(372, 36)
    $b.Location = New-Object Drawing.Point(14, $y)
    $b.Add_Click({ $script:picked = $this.Tag; $this.FindForm().Close() })
    if ($c.Name -eq $Default) { $form.AcceptButton = $b }
    $form.Controls.Add($b)
    $y += 44
}
$timer = New-Object Windows.Forms.Timer
$timer.Interval = [Math]::Max(5, $TimeoutSeconds) * 1000
$timer.Add_Tick({ $timer.Stop(); $form.Close() })
$timer.Start()
$form.Add_Shown({ $this.Activate() })
[void]$form.ShowDialog()
$timer.Dispose()
if ($script:picked) { Write-Output $script:picked }
