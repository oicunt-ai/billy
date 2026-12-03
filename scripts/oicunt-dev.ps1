<#
.SYNOPSIS
  Start, inspect, or stop the local OICUNT stack.
.EXAMPLE
  .\oicunt-dev.ps1 start
  .\oicunt-dev.ps1 status
  .\oicunt-dev.ps1 stop
#>
param(
  [ValidateSet('start', 'status', 'stop', 'help')]
  [string]$Action = 'start',
  [Parameter(DontShow)]
  [ValidatePattern('^[a-f0-9]{32}$')]
  [string]$SupervisorRun
)

$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
$StateDir = Join-Path $Root '.oicunt-dev'
$LogDir = Join-Path $StateDir 'logs'
$StateFile = Join-Path $StateDir 'pids.json'
$BillyUrl = 'http://127.0.0.1:3100'
$Infrastructure = [ordered]@{
  postgres = @{ Name = 'oicunt-postgres-local' }
  rabbitmq = @{ Name = 'oicunt-rabbitmq-local' }
}
$Groups = @(
  @{ Name = 'usage'; Repo = 'platform'; Tool = 'pnpm'; Arguments = 'usage'; Services = [ordered]@{ Usage = 8090 }; Timeout = 60 },
  @{ Name = 'identity'; Repo = 'platform'; Tool = 'pnpm'; Arguments = 'identity'; Services = [ordered]@{ Identity = 8091 }; Timeout = 90 },
  @{ Name = 'ai-platform'; Repo = 'ai-platform'; Tool = 'pnpm'; Arguments = 'dev'; Services = [ordered]@{
    'Model Registry' = 3001; 'Model Gateway' = 3002; Memory = 3005; Inference = 3004; 'AI Orchestrator' = 3003
  }; Timeout = 180 },
  @{ Name = 'gateway'; Repo = 'platform'; Tool = 'pnpm'; Arguments = 'dev'; Services = [ordered]@{ Gateway = 3000 }; Timeout = 90 },
  @{ Name = 'billy'; Repo = 'billy'; Tool = 'npm'; Arguments = 'run dev:local'; Services = [ordered]@{ BILLY = 3100 }; Timeout = 120 }
)

# Each launcher gets a hidden, private console for Ctrl+C and a named Windows
# job for ownership. Assign it before resuming so every child belongs to the job.
if (-not ('OicuntProcessJob' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class OicuntProcessJob {
    private static readonly Dictionary<string, IntPtr> OwnedJobs = new Dictionary<string, IntPtr>();

    [StructLayout(LayoutKind.Sequential)]
    private struct JobLimits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint Priority, SchedulingClass;
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int information, ref JobLimits limits, int size);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo {
        public int Size;
        public string Reserved, Desktop, Title;
        public int X, Y, XSize, YSize, XCountChars, YCountChars, FillAttribute, Flags;
        public ushort ShowWindow, ReservedSize;
        public IntPtr ReservedBytes, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr OpenJobObject(uint access, bool inherit, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttributes,
        IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory,
        ref StartupInfo startup, out ProcessInfo process);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll")]
    private static extern bool TerminateProcess(IntPtr process, uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr job, uint exitCode);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool MoveFileEx(string existingName, string newName, uint flags);
    public static void ReplaceStateFile(string source, string destination) {
        if (!MoveFileEx(source, destination, 0x1 | 0x8)) throw new Win32Exception();
    }
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(IntPtr job, int information, IntPtr buffer, int size, IntPtr returned);
    [DllImport("kernel32.dll")]
    private static extern IntPtr OpenProcess(uint access, bool inherit, uint id);
    [DllImport("kernel32.dll")]
    private static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool member);
    [DllImport("kernel32.dll")]
    private static extern uint GetConsoleProcessList(uint[] ids, uint count);
    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentProcessId();
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool FreeConsole();
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AttachConsole(uint processId);
    [DllImport("kernel32.dll")]
    private static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GenerateConsoleCtrlEvent(uint controlEvent, uint processGroup);

    public static void Start(string name, string shell, string command, string directory) {
        IntPtr job = CreateJobObject(IntPtr.Zero, name);
        int jobError = Marshal.GetLastWin32Error();
        if (job == IntPtr.Zero) throw new Win32Exception(jobError);
        try {
            if (jobError == 183) throw new InvalidOperationException("Launcher job already exists.");
            var limits = new JobLimits();
            limits.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(JobLimits))))
                throw new Win32Exception();
            var startup = new StartupInfo();
            startup.Size = Marshal.SizeOf(typeof(StartupInfo));
            startup.Flags = 1; // STARTF_USESHOWWINDOW with SW_HIDE
            ProcessInfo process;
            if (!CreateProcess(shell, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, false,
                0x14, IntPtr.Zero, directory, ref startup, out process)) // CREATE_NEW_CONSOLE | CREATE_SUSPENDED
                throw new Win32Exception();
            try {
                if (!AssignProcessToJobObject(job, process.Process) || ResumeThread(process.Thread) == UInt32.MaxValue)
                    throw new Win32Exception();
            } catch {
                TerminateProcess(process.Process, 1);
                throw;
            } finally {
                CloseHandle(process.Thread);
                CloseHandle(process.Process);
            }
            OwnedJobs.Add(name, job);
            job = IntPtr.Zero;
        } finally {
            if (job != IntPtr.Zero) CloseHandle(job);
        }
    }

    private static IntPtr OpenJob(string name, uint access) {
        IntPtr job = OpenJobObject(access, false, name);
        int error = Marshal.GetLastWin32Error();
        if (job == IntPtr.Zero && error != 2) throw new Win32Exception(error);
        return job;
    }

    private static uint[] Members(IntPtr job) {
        // JobObjectBasicProcessIdList begins with two DWORD counts.
        for (int size = 256; ; size *= 2) {
            IntPtr buffer = Marshal.AllocHGlobal(size);
            try {
                if (QueryInformationJobObject(job, 3, buffer, size, IntPtr.Zero)) {
                    var ids = new uint[Marshal.ReadInt32(buffer, 4)];
                    for (int i = 0; i < ids.Length; i++)
                        ids[i] = (uint)Marshal.ReadIntPtr(buffer, 8 + i * IntPtr.Size).ToInt64();
                    return ids;
                }
                if (Marshal.GetLastWin32Error() != 234) throw new Win32Exception();
            } finally {
                Marshal.FreeHGlobal(buffer);
            }
        }
    }

    public static uint[] Members(string name) {
        IntPtr job = OpenJob(name, 4); // JOB_OBJECT_QUERY
        if (job == IntPtr.Zero) return new uint[0];
        try { return Members(job); }
        finally { CloseHandle(job); }
    }

    public static bool Interrupt(string name) {
        IntPtr job = OpenJob(name, 4);
        if (job == IntPtr.Zero) return false;
        try {
            foreach (uint id in Members(job)) {
                IntPtr process = OpenProcess(0x1000, false, id); // PROCESS_QUERY_LIMITED_INFORMATION
                if (process == IntPtr.Zero) continue;
                try {
                    bool member;
                    if (IsProcessInJob(process, job, out member) && member && InterruptConsole(id)) return true;
                } finally {
                    CloseHandle(process);
                }
            }
            return false;
        } finally { CloseHandle(job); }
    }

    private static bool InterruptConsole(uint target) {
        uint[] original = new uint[8];
        uint count = GetConsoleProcessList(original, (uint)original.Length);
        if (count > original.Length) {
            original = new uint[count];
            count = GetConsoleProcessList(original, (uint)original.Length);
        }
        uint self = GetCurrentProcessId();
        uint restore = 0;
        foreach (uint id in original)
            if (id != 0 && id != self) { restore = id; break; }
        if (count > 0 && !FreeConsole()) return false;
        try {
            if (!AttachConsole(target)) return false;
            try {
                if (!SetConsoleCtrlHandler(IntPtr.Zero, true)) return false;
                if (!GenerateConsoleCtrlEvent(0, 0)) return false; // CTRL_C_EVENT, private console only
                System.Threading.Thread.Sleep(250);
                return true;
            } finally { FreeConsole(); }
        } finally {
            if (restore != 0) AttachConsole(restore);
        }
    }

    public static void Terminate(string name) {
        IntPtr job = OpenJob(name, 8); // JOB_OBJECT_TERMINATE
        if (job == IntPtr.Zero) return;
        try {
            if (!TerminateJobObject(job, 1)) throw new Win32Exception();
        } finally { CloseHandle(job); }
    }
}
'@
}

function Write-Step([string]$Message) {
  Write-Host "[oicunt-dev] $Message"
}

function Read-State {
  if (!(Test-Path -LiteralPath $StateFile)) { return }
  $records = ConvertFrom-Json -InputObject (Get-Content -LiteralPath $StateFile -Raw)
  foreach ($record in $records) {
    if ($record.job -match '^Local\\OicuntDev-[a-f0-9]{32}$' -and $record.name -in $Groups.Name) {
      $record
    } elseif ($record.pid -and (Get-Process -Id $record.pid -ErrorAction SilentlyContinue)) {
      throw 'An older launcher PID is still active. Stop that stack from its original console before retrying.'
    } elseif (!$record.pid) {
      throw "Unrecognized launcher state in $StateFile."
    }
  }
}

function Save-State([object[]]$Records) {
  $pending = "$StateFile.new"
  ConvertTo-Json -InputObject $Records | Set-Content -LiteralPath $pending -Encoding UTF8
  if (Test-Path -LiteralPath $StateFile) {
    try {
      [IO.File]::Replace($pending, $StateFile, [NullString]::Value)
    } catch [IO.IOException] {
      [OicuntProcessJob]::ReplaceStateFile($pending, $StateFile)
    }
  } else {
    [IO.File]::Move($pending, $StateFile)
  }
}

function Get-Listeners {
  # TCP table exposes the owning PID and includes wildcard and IPv6 listeners.
  Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue
}

function Test-Http([int]$Port) {
  $path = if ($Port -eq 3100) { '/' } else { '/readyz' }
  try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port$path" -UseBasicParsing -TimeoutSec 5 -MaximumRedirection 0
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Resolve-Executable([string]$Name) {
  # Resolve native applications or Windows command shims, excluding aliases
  # and PowerShell scripts. A native NVM entry point can exist without a .cmd.
  foreach ($extension in '.exe', '.cmd') {
    $application = Get-Command -Name "$Name$extension" -CommandType Application -ErrorAction SilentlyContinue
    if ($application) { return $application.Source }
  }
}

function Get-Container([string]$Docker, [string]$Name) {
  $ErrorActionPreference = 'Continue'
  $result = & $Docker container inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' $Name 2>$null
  if ($LASTEXITCODE -ne 0) { return }
  $state, $health = $result -split ' '
  return @{ State = $state; Health = $health }
}

function Start-Infrastructure([string]$Docker) {
  & $Docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Docker Engine is unavailable. Start Docker Desktop and retry.' }
  $missing = @()
  foreach ($service in $Infrastructure.Keys) {
    $container = $Infrastructure[$service]
    $state = Get-Container $Docker $container.Name
    if (!$state) {
      $missing += $service
    } elseif ($state.State -ne 'running') {
      & $Docker start $container.Name | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Could not start $($container.Name)." }
    }
  }
  if ($missing.Count) {
    $aiRoot = Join-Path $Root 'ai-platform'
    $compose = Join-Path $aiRoot 'infrastructure\docker\docker-compose.local.yml'
    & $Docker compose --env-file (Join-Path $aiRoot '.env') -f $compose up -d --no-recreate --no-deps @missing
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose could not start the missing infrastructure.' }
  }
  $deadline = [DateTime]::UtcNow.AddSeconds(90)
  foreach ($service in $Infrastructure.Keys) {
    $container = $Infrastructure[$service]
    do {
      $state = Get-Container $Docker $container.Name
      if ($state.State -eq 'running' -and $state.Health -eq 'healthy') { break }
      if ($state.State -eq 'running' -and $state.Health -eq 'none') {
        if ($service -eq 'postgres') {
          & $Docker exec $container.Name pg_isready --quiet 2>$null | Out-Null
        } else {
          & $Docker exec $container.Name rabbitmq-diagnostics -q ping 2>$null | Out-Null
        }
        if ($LASTEXITCODE -eq 0) { break }
      }
      if ([DateTime]::UtcNow -ge $deadline) { throw "$($container.Name) did not become ready." }
      Start-Sleep -Seconds 1
    } while ($true)
    Write-Step "$service ready"
  }
}

function Start-Group($Group, [string]$Job, [string]$Executable) {
  $workDir = Join-Path $Root $Group.Repo
  $log = Join-Path $LogDir "$($Group.Name).log"
  $command = '"' + $env:ComSpec + '" /d /s /c "' + ('"' + $Executable + '" ' + $Group.Arguments) + ' < NUL >> "' + $log + '" 2>&1"'
  Add-Content -LiteralPath $log -Value ("--- Start {0:o} ---" -f [DateTime]::Now)
  [OicuntProcessJob]::Start($Job, $env:ComSpec, $command, $workDir)
  $deadline = [DateTime]::UtcNow.AddSeconds($Group.Timeout)
  foreach ($service in $Group.Services.Keys) {
    $port = $Group.Services[$service]
    do {
      $listeners = @(Get-Listeners | Where-Object LocalPort -eq $port)
      $members = @([OicuntProcessJob]::Members($Job))
      if (!$members.Count) { throw "$($Group.Name) exited during startup. See $log." }
      if ($listeners | Where-Object { $_.OwningProcess -notin $members }) {
        throw "Port $port was taken by another process during startup."
      }
      if ($listeners.Count -and (Test-Http $port)) { break }
      if ([DateTime]::UtcNow -ge $deadline) { throw "$service did not become ready on port $port. See $log." }
      Start-Sleep -Milliseconds 750
    } while ($true)
    Write-Step "$service ready ($port)"
  }
}

function Stop-Stack([object[]]$Records) {
  # Signal in reverse launch order. A cancelled startup can leave a job
  # registered before anything was spawned, so an empty job is normal.
  [array]::Reverse($Records)
  $failed = @()
  foreach ($record in $Records) {
    if (!([OicuntProcessJob]::Members($record.job)).Count) { continue }
    Write-Step "stopping $($record.name)"
    try {
      $signalled = [OicuntProcessJob]::Interrupt($record.job)
      $deadline = [DateTime]::UtcNow.AddSeconds(15)
      while ($signalled -and ([OicuntProcessJob]::Members($record.job)).Count -and [DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 250
      }
      if (([OicuntProcessJob]::Members($record.job)).Count) {
        Write-Warning "$($record.name) did not exit gracefully. Terminating only its recorded Windows job."
        [OicuntProcessJob]::Terminate($record.job)
        $deadline = [DateTime]::UtcNow.AddSeconds(5)
        while (([OicuntProcessJob]::Members($record.job)).Count -and [DateTime]::UtcNow -lt $deadline) {
          Start-Sleep -Milliseconds 200
        }
      }
      if (([OicuntProcessJob]::Members($record.job)).Count) { $failed += $record }
    } catch {
      Write-Warning "$($record.name) could not be stopped: $($_.Exception.Message)"
      $failed += $record
    }
  }
  Save-State $failed
  if ($failed.Count) { throw 'Some application processes are still owned by the launcher. Retry stop.' }
}

function Show-Status([object[]]$Records) {
  $listeners = @(Get-Listeners)
  $allReady = $true
  foreach ($group in $Groups) {
    $record = $Records | Where-Object name -eq $group.Name | Select-Object -First 1
    $members = if ($record) { @([OicuntProcessJob]::Members($record.job)) } else { @() }
    foreach ($service in $group.Services.Keys) {
      $port = $group.Services[$service]
      $owners = @($listeners | Where-Object LocalPort -eq $port | Select-Object -ExpandProperty OwningProcess)
      $label = if (!$owners.Count) { 'stopped' }
        elseif ($owners | Where-Object { $_ -notin $members }) { 'port in use (unmanaged)' }
        elseif (Test-Http $port) { 'ready' }
        else { 'not ready' }
      if ($label -ne 'ready') { $allReady = $false }
      Write-Host ('{0,-16} {1,-6} {2}' -f $service, $port, $label)
    }
  }
  $docker = Resolve-Executable 'docker'
  if ($docker) {
    foreach ($service in $Infrastructure.Keys) {
      $state = Get-Container $docker $Infrastructure[$service].Name
      $label = if ($state) { "$($state.State) / $($state.Health)" } else { 'unavailable' }
      Write-Host ('{0,-16} {1}' -f $service, $label)
    }
  }
  if ($allReady) { Write-Step "BILLY: $BillyUrl" }
  Write-Step "Logs: $LogDir"
  return $allReady
}

function Start-Stack {
  $executables = @{}
  foreach ($tool in 'node', 'pnpm', 'npm', 'docker') {
    $executables[$tool] = Resolve-Executable $tool
    if (!$executables[$tool]) { throw "$tool is required on PATH (expected .exe or .cmd)." }
  }
  foreach ($repo in 'platform', 'ai-platform', 'billy') {
    if (!(Test-Path -LiteralPath (Join-Path $Root "$repo\node_modules"))) { throw "$repo dependencies are missing." }
    $envName = if ($repo -eq 'billy') { '.env.local' } else { '.env' }
    if (!(Test-Path -LiteralPath (Join-Path $Root "$repo\$envName"))) { throw "$repo/$envName is missing." }
  }
  $ports = @($Groups | ForEach-Object { $_.Services.Values })
  $conflicts = @(Get-Listeners | Where-Object { $_.LocalPort -in $ports } | Sort-Object LocalPort -Unique)
  if ($conflicts.Count) {
    $details = ($conflicts | ForEach-Object { "$($_.LocalPort) (PID $($_.OwningProcess))" }) -join ', '
    throw "Application ports already in use: $details."
  }

  Start-Infrastructure $executables.docker
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
  $started = @()
  try {
    foreach ($group in $Groups) {
      $job = 'Local\OicuntDev-' + [guid]::NewGuid().ToString('N')
      $started += [pscustomobject]@{ name = $group.Name; job = $job }
      Save-State $started
      Start-Group $group $job $executables[$group.Tool]
    }
  } catch {
    $startupError = $_
    Stop-Stack $started
    throw $startupError
  }
  Write-Step "BILLY: $BillyUrl"
  Write-Step "Logs: $LogDir (AI services are labelled in ai-platform.log)"
}

function Start-Supervisor {
  $records = @(Read-State)
  $active = @($records | Where-Object { ([OicuntProcessJob]::Members($_.job)).Count })
  if ($active.Count -eq $Groups.Count) {
    if (!(Show-Status $records)) { throw 'Managed stack is not ready. See the logs, then stop and start it.' }
    return
  }
  if ($active.Count) {
    Write-Step 'Cleaning up a partial previous start.'
    Stop-Stack $records
  }

  $run = [guid]::NewGuid().ToString('N')
  $output = Join-Path $LogDir 'launcher.log'
  $errors = Join-Path $LogDir 'launcher-errors.log'
  $result = Join-Path $StateDir 'startup-result.txt'
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
  $shell = (Get-Process -Id $PID).Path
  $worker = Start-Process -FilePath $shell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" start -SupervisorRun $run" `
    -WindowStyle Hidden -RedirectStandardOutput $output -RedirectStandardError $errors -PassThru
  $deadline = [DateTime]::UtcNow.AddMinutes(12)
  $linesShown = 0
  $ready = $false
  try {
    while ($true) {
      $lines = @(Get-Content -LiteralPath $output -ErrorAction SilentlyContinue)
      if ($lines.Count -gt $linesShown) {
        $lines | Select-Object -Skip $linesShown | ForEach-Object { Write-Host $_ }
        $linesShown = $lines.Count
      }
      if ((Test-Path -LiteralPath $result) -and (Get-Content -LiteralPath $result -Raw) -eq $run) {
        $ready = $true
        return
      }
      if ($worker.HasExited) {
        Get-Content -LiteralPath $errors -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_ }
        throw "Startup failed. See $LogDir."
      }
      if ([DateTime]::UtcNow -ge $deadline) { throw "Startup timed out. See $LogDir." }
      Start-Sleep -Milliseconds 350
    }
  } finally {
    # Also cover an interrupted foreground start. Windows reaps the owned
    # children if the supervisor exits before it publishes readiness.
    if (!$ready -and !$worker.HasExited) {
      $worker.Kill()
      $worker.WaitForExit()
    }
  }
}

if ($SupervisorRun) {
  Start-Stack
  [IO.File]::WriteAllText((Join-Path $StateDir 'startup-result.txt'), $SupervisorRun)
  $records = @(Read-State)
  # Keeping the job handles here preserves their names for the CLI. If this
  # supervisor exits unexpectedly, Windows tears down only its owned jobs.
  while ($records | Where-Object { ([OicuntProcessJob]::Members($_.job)).Count }) {
    Start-Sleep -Seconds 1
  }
  return
}

if ($Action -eq 'help') {
  Get-Help $PSCommandPath
  return
}

New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
try {
  $lock = [IO.File]::Open((Join-Path $StateDir 'launcher.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
} catch [IO.IOException] {
  throw 'Another OICUNT launcher command is in progress. Retry when it finishes.'
}
try {
  switch ($Action) {
    'start' { Start-Supervisor }
    'status' { Show-Status @(Read-State) | Out-Null }
    'stop' {
      Stop-Stack @(Read-State)
      Write-Step 'Application stopped. Docker containers and volumes retained.'
    }
  }
} finally {
  $lock.Dispose()
}
