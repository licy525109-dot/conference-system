# Windows PowerShell 5.1 及以上。不修改系统策略，不关闭 WPS。
# -Uninstall 卸载，-NoPause 无交互，-TestDir 仅允许系统临时目录下已有的测试子目录。
[CmdletBinding()]
param(
    [Alias('-uninstall')][switch]$Uninstall,
    [Alias('-no-pause')][switch]$NoPause,
    [Alias('-test-dir')][string]$TestDir
)
$ErrorActionPreference = 'Stop'

function Update-GuanChaoWps {
    if ($script:useTestDir) {
        if ([string]::IsNullOrWhiteSpace($TestDir)) { throw '请指定已有的临时测试子目录。' }
        $dir = [IO.Path]::GetFullPath($TestDir)
        $base = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
        if (!$dir.StartsWith($base, [StringComparison]::OrdinalIgnoreCase) -or $dir.Length -le $base.Length -or ![IO.Directory]::Exists($dir)) {
            throw '测试仅能在系统临时子目录运行。'
        }
    } else {
        if ([string]::IsNullOrWhiteSpace($env:APPDATA) -or ![IO.Path]::IsPathRooted($env:APPDATA)) { throw '无法定位当前用户的应用数据目录。' }
        $dir = Join-Path $env:APPDATA 'kingsoft\wps\jsaddons'
    }
    $file = Join-Path $dir 'publish.xml'
    $url = 'https://admin.guanchaohuiji.com/wps-live/'
    if ($Uninstall -and ![IO.Directory]::Exists($dir)) { Write-Host '本插件未安装，无须卸载。'; return }
    [void][IO.Directory]::CreateDirectory($dir)
    foreach ($path in @($dir, $file)) {
        if ((Test-Path -LiteralPath $path) -and ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint)) {
            throw '检测到配置路径为链接，请人工检查。'
        }
    }

    $existing = [IO.File]::Exists($file)
    $doc = New-Object System.Xml.XmlDocument
    $doc.PreserveWhitespace = $true
    $doc.XmlResolver = $null
    if ($existing) {
        $original = [IO.File]::ReadAllBytes($file)
        $settings = New-Object System.Xml.XmlReaderSettings
        $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
        $settings.XmlResolver = $null
        $stream = [IO.MemoryStream]::new($original, $false)
        try {
            $reader = [Xml.XmlReader]::Create($stream, $settings)
            try { $doc.Load($reader) } finally { $reader.Dispose() }
        } catch {
            throw 'publish.xml 格式异常。原文件已保留，请从备份恢复或修复后重试。'
        } finally { $stream.Dispose() }
    } else {
        $doc.LoadXml('<?xml version="1.0" encoding="UTF-8"?><jsplugins/>')
    }
    $root = $doc.SelectSingleNode('/jsplugins')
    if ($null -eq $root) { throw 'publish.xml 根节点异常，原文件未改动。' }
    $selector = "/jsplugins/*[self::jspluginonline or self::jsplugin][@name='GuanChaoLive' and @type='wpp']"
    $entries = @($doc.SelectNodes($selector))
    if ($Uninstall -and $entries.Count -eq 0) { Write-Host '本插件未安装，无须卸载。'; return }
    if (!$Uninstall -and $entries.Count -eq 1 -and
        $null -ne $doc.SelectSingleNode("$selector[self::jspluginonline and @url='$url' and @enable='true']")) {
        Write-Host '本插件已安装，配置未变。'
        return
    }
    foreach ($entry in $entries) { [void]$root.RemoveChild($entry) }
    if (!$Uninstall) {
        $plugin = $doc.CreateElement('jspluginonline')
        $plugin.SetAttribute('name', 'GuanChaoLive')
        $plugin.SetAttribute('type', 'wpp')
        $plugin.SetAttribute('url', $url)
        $plugin.SetAttribute('enable', 'true')
        $plugin.SetAttribute('install', 'https://admin.guanchaohuiji.com')
        [void]$root.AppendChild($plugin)
    }
    $id = [Guid]::NewGuid().ToString('N')
    $temporary = Join-Path $dir ('.GuanChaoLive.' + $id + '.tmp')
    try {
        $doc.Save($temporary)
        if ($existing) {
            $backup = $file + '.' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.' + $id.Substring(0,8) + '.bak'
            if ([Convert]::ToBase64String($original) -cne [Convert]::ToBase64String([IO.File]::ReadAllBytes($file))) {
                throw 'WPS 配置已变化，请重试。'
            }
            [IO.File]::Replace($temporary, $file, $backup)
            Write-Host "原配置备份：$backup"
        } else {
            [IO.File]::Move($temporary, $file)
        }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
    if ($Uninstall) { Write-Host '已移除本插件。' } else { Write-Host '已写入本插件配置。' }
    Write-Host '请保存文档，完全退出 WPS 后重新打开演示文稿。'
}

$script:useTestDir = $PSBoundParameters.ContainsKey('TestDir')
Write-Host '观潮会集 · WPS 演示页码同步'
$result = 0
try { Update-GuanChaoWps }
catch {
    [Console]::Error.WriteLine('操作未完成。' + $_.Exception.Message)
    $result = 1
}
if (!$NoPause -and !$script:useTestDir -and [Environment]::UserInteractive -and ![Console]::IsInputRedirected) {
    [void](Read-Host '按回车键结束')
}
exit $result
