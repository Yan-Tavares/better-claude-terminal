# Shows one Windows notification for Claude Code's Notification event. The command hook in
# hooks.json runs it and passes the event's JSON on stdin. The title names the chat and the project
# folder. The text is the start of the event's message. For "Claude is waiting for your input"
# (idle_prompt), it is the start of Claude's last reply in the transcript.
$body = 'Claude Code needs you.'

# The mod acts only in the claude command (cli-only.ts), so the command hook does too.
if ($env:CLAUDE_CODE_ENTRYPOINT -and $env:CLAUDE_CODE_ENTRYPOINT -ne 'cli') { exit }
# The mod writes this file while the bell of the session is off. The command hook gets both values.
if ($env:CLAUDE_PLUGIN_DATA -and $env:CLAUDE_PID -and (Test-Path -LiteralPath (Join-Path $env:CLAUDE_PLUGIN_DATA "muted-$env:CLAUDE_PID"))) { exit }

$PREVIEW_CHARS = 160
$TAIL_BYTES = 4MB

# The last $TAIL_BYTES of a file, as UTF-8 lines. When the file is longer, the first line is
# left out, because it can be cut.
function Read-Tail([string]$path) {
  $stream = [System.IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
  try {
    $start = [Math]::Max(0, $stream.Length - $TAIL_BYTES)
    $stream.Position = $start
    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
    $lines = $reader.ReadToEnd() -split "`n"
    if ($start -gt 0) { $lines = $lines | Select-Object -Skip 1 }
    return $lines
  } finally { $stream.Dispose() }
}

# The name set with /rename (customTitle), else the title Claude Code gave (aiTitle).
function Get-ChatName([string]$path, [string[]]$tail) {
  foreach ($kind in 'customTitle', 'aiTitle') {
    $pattern = '"' + $kind + '":"((?:[^"\\]|\\.)*)"'
    $found = $tail | Select-String -Pattern $pattern | Select-Object -Last 1
    if (-not $found) { $found = Select-String -Path $path -Pattern $pattern | Select-Object -Last 1 }
    if ($found) { return ('"' + $found.Matches[0].Groups[1].Value + '"' | ConvertFrom-Json) }
  }
  return $null
}

function Get-LastReply([string[]]$tail) {
  for ($i = $tail.Count - 1; $i -ge 0; $i--) {
    $line = $tail[$i]
    if (-not ($line.Contains('"role":"assistant"') -and $line.Contains('"type":"text"'))) { continue }
    try { $row = $line | ConvertFrom-Json } catch { continue }
    if ($row.isSidechain) { continue }
    $text = ($row.message.content | Where-Object { $_.type -eq 'text' }).text -join ' '
    if ($text.Trim()) { return $text }
  }
  return $null
}

# An underscore inside a word, as in my_file.txt, is kept.
function Get-Preview([string]$text) {
  $plain = ($text -replace '[\*`#>]', '' -replace '(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])', '' -replace '\s+', ' ').Trim()
  if ($plain.Length -le $PREVIEW_CHARS) { return $plain }
  return $plain.Substring(0, $PREVIEW_CHARS).TrimEnd() + '...'
}

$hookInput = [Console]::In.ReadToEnd()
$title = 'Claude Code'
try {
  $hook = $hookInput | ConvertFrom-Json
  $place = @()
  $reply = $hook.message
  if ($hook.transcript_path -and (Test-Path -LiteralPath $hook.transcript_path)) {
    $tail = Read-Tail $hook.transcript_path
    $chat = Get-ChatName $hook.transcript_path $tail
    if ($chat) { $place += $chat }
    if (-not $reply -or $hook.notification_type -eq 'idle_prompt') {
      $last = Get-LastReply $tail
      if ($last) { $reply = $last }
    }
  }
  if ($reply) { $body = Get-Preview $reply }
  if ($hook.cwd) { $place += Split-Path -Leaf $hook.cwd }
  if ($place.Count -gt 0) { $title = $place -join ' - ' }
} catch {}

[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
$template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$lines = $template.GetElementsByTagName('text')
$lines.Item(0).AppendChild($template.CreateTextNode($title)) | Out-Null
$lines.Item(1).AppendChild($template.CreateTextNode($body)) | Out-Null
# Windows shows a notification only for a registered app; this is Windows PowerShell's id.
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show([Windows.UI.Notifications.ToastNotification]::new($template))
