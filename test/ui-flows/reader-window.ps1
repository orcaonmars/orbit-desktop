param(
    [Parameter(Mandatory)][long]$WindowHandle,
    [Parameter(Mandatory)][int]$FixtureProcess
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

# Read this Electron fixture only. Never search the desktop or an unrelated window.
if ($WindowHandle -le 0 -or $FixtureProcess -le 0) { throw 'Missing fixture window.' }
$window = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]$WindowHandle)
if (!$window -or $window.Current.ProcessId -ne $FixtureProcess) { throw 'Unexpected fixture window.' }

$cache = [Windows.Automation.CacheRequest]::new()
$cache.Add([Windows.Automation.AutomationElement]::NameProperty)
$cache.Add([Windows.Automation.AutomationElement]::ControlTypeProperty)
$cache.Add([Windows.Automation.AutomationElement]::IsEnabledProperty)
$cache.Push()
try {
    $items = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
    $names = foreach ($item in $items) {
        $node = $item.Cached
        if ($node.Name) {
            [PSCustomObject]@{ name = $node.Name; button = $node.ControlType -eq [Windows.Automation.ControlType]::Button -and $node.IsEnabled }
        }
    }
    ConvertTo-Json -InputObject @($names) -Compress
} finally {
    $cache.Pop()
}
