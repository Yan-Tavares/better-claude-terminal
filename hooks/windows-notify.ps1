# Shows one Windows notification for a Claude Code hook event. hooks/windows-notify.ts runs it
# when Claude finishes a turn (Stop) or needs the person (Notification), on Windows alone,
# and passes the hook's JSON input on stdin. The title names the chat (its name, or the title
# Claude Code gave it) and the project folder ("cwd"), so notifications from several
# sessions can be told apart. The text is the Notification event's "message"; for Stop it
# is the start of Claude's last reply (the input's "last_assistant_message", else the last
# reply in the session's transcript), without Markdown marks and line breaks, cut short.
# -Text is the text when none of these is there.
param([string]$Text = 'Claude Code needs you.')

$PREVIEW_CHARS = 160
$TAIL_BYTES = 4MB

# The last $TAIL_BYTES of a file, as UTF-8 lines; when the file is longer than that, the first
# line, likely cut, is left out.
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

# The chat's name: the last name set with /rename, else the title Claude Code gave it.
function Get-ChatName([string]$path, [string[]]$tail) {
  foreach ($kind in 'customTitle', 'aiTitle') {
    $pattern = '"' + $kind + '":"((?:[^"\\]|\\.)*)"'
    $found = $tail | Select-String -Pattern $pattern | Select-Object -Last 1
    if (-not $found) { $found = Select-String -Path $path -Pattern $pattern | Select-Object -Last 1 }
    if ($found) { return ('"' + $found.Matches[0].Groups[1].Value + '"' | ConvertFrom-Json) }
  }
  return $null
}

# The text of the main conversation's last reply.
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

# Markdown marks and line breaks removed, cut to the preview length. An underscore inside a
# word, as in my_file.txt, is kept.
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
  if (-not $reply) { $reply = $hook.last_assistant_message }
  if ($hook.transcript_path -and (Test-Path -LiteralPath $hook.transcript_path)) {
    $tail = Read-Tail $hook.transcript_path
    $chat = Get-ChatName $hook.transcript_path $tail
    if ($chat) { $place += $chat }
    if (-not $reply) { $reply = Get-LastReply $tail }
  }
  if ($reply) { $Text = Get-Preview $reply }
  if ($hook.cwd) { $place += Split-Path -Leaf $hook.cwd }
  if ($place.Count -gt 0) { $title = $place -join ' - ' }
} catch {}

[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
$template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$lines = $template.GetElementsByTagName('text')
$lines.Item(0).AppendChild($template.CreateTextNode($title)) | Out-Null
$lines.Item(1).AppendChild($template.CreateTextNode($Text)) | Out-Null
# Windows shows a notification only for a registered app; this is Windows PowerShell's id.
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show([Windows.UI.Notifications.ToastNotification]::new($template))
