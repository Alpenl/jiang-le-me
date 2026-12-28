import { spawn } from 'node:child_process'

const windows = `
$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$text = $xml.GetElementsByTagName('text')
$text.Item(0).AppendChild($xml.CreateTextNode($env:JLM_TITLE)) | Out-Null
$text.Item(1).AppendChild($xml.CreateTextNode($env:JLM_BODY)) | Out-Null
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
`

// Account names are data. They reach the system command as arguments or environment, never as script text.
export function command(title: string, body: string, platform = process.platform) {
  if (platform === 'darwin')
    return [
      'osascript',
      '-e',
      'on run argv',
      '-e',
      'display notification (item 2 of argv) with title (item 1 of argv)',
      '-e',
      'end run',
      '--',
      title,
      body,
    ]
  if (platform === 'win32')
    return [
      'powershell.exe',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(windows, 'utf16le').toString('base64'),
    ]
  // notify-send reads the body as Pango markup.
  const plain = body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return ['notify-send', '-a', '降了么', '--', title, plain]
}

/** Resolves once the system command accepted the notification. */
export function notify(title: string, body: string) {
  const [file, ...args] = command(title, body)
  return new Promise<void>((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 15_000,
      env: { ...process.env, JLM_TITLE: title, JLM_BODY: body },
    })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(Error('notification exited ' + code))))
  })
}
