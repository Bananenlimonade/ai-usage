param(
  [string]$ClaudePath = '',
  [string]$WorkDir = '',
  [int]$TimeoutMs = 18000
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$code = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32.SafeHandles;

public sealed class ClaudeUsagePtyResult {
    public bool ok { get; set; }
    public string reason { get; set; }
    public long elapsedMs { get; set; }
    public string text { get; set; }
    public string modelsText { get; set; }
}

public static class ClaudeUsagePty {
    const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
    const uint CREATE_SUSPENDED = 0x00000004;
    const int PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016;
    const int STARTF_USESHOWWINDOW = 0x00000001;
    const int STARTF_USESTDHANDLES = 0x00000100;
    const short SW_HIDE = 0;
    const int JobObjectExtendedLimitInformation = 9;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;

    [StructLayout(LayoutKind.Sequential)] struct COORD { public short X; public short Y; }
    [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public bool bInheritHandle; }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO {
        public int cb; public string lpReserved; public string lpDesktop; public string lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFOEX { public STARTUPINFO StartupInfo; public IntPtr lpAttributeList; }
    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CreatePipe(out SafeFileHandle hReadPipe, out SafeFileHandle hWritePipe, ref SECURITY_ATTRIBUTES lpPipeAttributes, int nSize);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern int CreatePseudoConsole(COORD size, SafeFileHandle hInput, SafeFileHandle hOutput, uint dwFlags, out IntPtr phPC);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern void ClosePseudoConsole(IntPtr hPC);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool UpdateProcThreadAttribute(IntPtr lpAttributeList, uint dwFlags, IntPtr Attribute, IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr hJob, int JobObjectInfoClass, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(string lpApplicationName, string lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFOEX lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint ResumeThread(IntPtr hThread);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    public static string StripAnsi(string raw) {
        if (string.IsNullOrEmpty(raw)) return string.Empty;
        string s = raw.Replace("\r\n", "\n").Replace("\r", "\n");
        s = Regex.Replace(s, @"\x1b\][^\x07\x1b]*(\x07|\x1b\\)", "");
        s = Regex.Replace(s, @"\x1b\[[0-9;?]*[mhlK]", "");
        s = Regex.Replace(s, @"\x1b\[[0-9;?]*C", " ");
        s = Regex.Replace(s, @"\x1b\[[0-9;?]*[HJGfABDE]", "\n");
        s = Regex.Replace(s, @"\x1b\[[0-9;?]*[A-Za-z]", " ");
        s = Regex.Replace(s, @"\x1b[()][A-Z0-9]", "");
        s = Regex.Replace(s, @"\x1b.", "");
        s = Regex.Replace(s, @"[\x00-\x08\x0b\x0c\x0e-\x1f]", "");
        s = Regex.Replace(s, @"[ \t]{2,}", " ");
        s = Regex.Replace(s, @"\n{2,}", "\n");
        return s.Trim();
    }

    public static ClaudeUsagePtyResult Run(string claudePath, string workDir, int timeoutMs) {
        var sa = new SECURITY_ATTRIBUTES {
            nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)),
            bInheritHandle = false
        };

        SafeFileHandle inRead = null, inWrite = null, outRead = null, outWrite = null;
        IntPtr hPC = IntPtr.Zero;
        IntPtr hJob = IntPtr.Zero;
        IntPtr attrList = IntPtr.Zero;
        var pi = new PROCESS_INFORMATION();
        bool hasProcess = false;
        FileStream reader = null;
        FileStream writer = null;
        Thread readThread = null;
        var sb = new StringBuilder();
        var sw = Stopwatch.StartNew();

        bool ok = false;
        string reason = "timeout";
        string lastClean = string.Empty;
        string modelsText = string.Empty;

        try {
            if (!CreatePipe(out inRead, out inWrite, ref sa, 0)) throw new Exception("CreatePipe in failed");
            if (!CreatePipe(out outRead, out outWrite, ref sa, 0)) throw new Exception("CreatePipe out failed");

            int hr = CreatePseudoConsole(new COORD { X = 120, Y = 40 }, inRead, outWrite, 0, out hPC);
            if (hr != 0) throw new Exception("CreatePseudoConsole failed: " + hr);

            inRead.Dispose(); inRead = null;
            outWrite.Dispose(); outWrite = null;

            IntPtr attrSize = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attrSize);
            attrList = Marshal.AllocHGlobal(attrSize);
            if (!InitializeProcThreadAttributeList(attrList, 1, 0, ref attrSize)) throw new Exception("InitializeProcThreadAttributeList failed");
            if (!UpdateProcThreadAttribute(attrList, 0, (IntPtr)PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, hPC, (IntPtr)IntPtr.Size, IntPtr.Zero, IntPtr.Zero)) {
                throw new Exception("UpdateProcThreadAttribute failed");
            }

            var si = new STARTUPINFOEX();
            si.StartupInfo.cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
            si.StartupInfo.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
            si.StartupInfo.wShowWindow = SW_HIDE;
            si.lpAttributeList = attrList;

            hJob = CreateJobObject(IntPtr.Zero, null);
            if (hJob != IntPtr.Zero) {
                var jobInfo = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
                jobInfo.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                int jobInfoSize = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                IntPtr jobInfoPtr = Marshal.AllocHGlobal(jobInfoSize);
                try {
                    Marshal.StructureToPtr(jobInfo, jobInfoPtr, false);
                    if (!SetInformationJobObject(hJob, JobObjectExtendedLimitInformation, jobInfoPtr, (uint)jobInfoSize)) {
                        CloseHandle(hJob);
                        hJob = IntPtr.Zero;
                    }
                } finally {
                    Marshal.FreeHGlobal(jobInfoPtr);
                }
            }

            string cmdLine = "\"" + claudePath + "\" --safe-mode";
            if (!CreateProcess(null, cmdLine, IntPtr.Zero, IntPtr.Zero, false, EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED, IntPtr.Zero, workDir, ref si, out pi)) {
                throw new Exception("CreateProcess failed err=" + Marshal.GetLastWin32Error());
            }
            hasProcess = true;
            if (hJob != IntPtr.Zero) {
                AssignProcessToJobObject(hJob, pi.hProcess);
            }
            ResumeThread(pi.hThread);

            reader = new FileStream(outRead, FileAccess.Read);
            writer = new FileStream(inWrite, FileAccess.Write);

            readThread = new Thread(() => {
                byte[] buf = new byte[4096];
                try {
                    while (true) {
                        int n = reader.Read(buf, 0, buf.Length);
                        if (n <= 0) break;
                        string chunk = Encoding.UTF8.GetString(buf, 0, n);
                        lock (sb) { sb.Append(chunk); }
                    }
                } catch {}
            });
            readThread.IsBackground = true;
            readThread.Start();

            bool sentUsage = false;
            bool sentConfirm = false;
            int dsrCount = 0;
            int lastDsrIdx = 0;

            while (sw.ElapsedMilliseconds < timeoutMs) {
                Thread.Sleep(200);
                string curRaw;
                lock (sb) { curRaw = sb.ToString(); }

                if (dsrCount < 5 && curRaw.Length > lastDsrIdx) {
                    int pos = curRaw.IndexOf("\x1b[6n", lastDsrIdx, StringComparison.Ordinal);
                    if (pos >= 0) {
                        lastDsrIdx = pos + 4;
                        dsrCount++;
                        byte[] dsr = Encoding.UTF8.GetBytes("\x1b[1;1R");
                        try { writer.Write(dsr, 0, dsr.Length); writer.Flush(); } catch {}
                    }
                }

                lastClean = StripAnsi(curRaw);

                if (Regex.IsMatch(lastClean, @"(?i)(Quick\s+safety\s+check|trust\s+this\s+folder)")) {
                    reason = "untrusted_folder";
                    break;
                }
                if (Regex.IsMatch(lastClean, @"(?i)(Unable\s+to\s+connect|Failed\s+to\s+connect|ENOTFOUND|ECONNREFUSED)")) {
                    reason = "network_error";
                    break;
                }
                if (Regex.IsMatch(lastClean, @"(?i)((rate\s*limit|too\s+many\s+requests|\b429\b).*(error|try\s+again|exceeded|later)|(error|try\s+again).*(rate\s*limit|\b429\b))")) {
                    reason = "rate_limited";
                    break;
                }
                if (Regex.IsMatch(lastClean, @"(?i)(Not\s+logged\s+in|Please\s+sign\s+in|claude\s+auth\s+login)")) {
                    reason = "not_logged_in";
                    break;
                }

                if (!sentUsage && sw.ElapsedMilliseconds >= 2200 && lastClean.Length > 120 &&
                    Regex.IsMatch(lastClean, @"(?i)(Claude\s+Code|shortcuts|❯|>)")) {
                    sentUsage = true;
                    byte[] cmdBytes = Encoding.UTF8.GetBytes("/usage");
                    writer.Write(cmdBytes, 0, cmdBytes.Length);
                    writer.Flush();
                    Thread.Sleep(450);
                    byte[] cr = Encoding.UTF8.GetBytes("\r");
                    writer.Write(cr, 0, cr.Length);
                    writer.Flush();
                } else if (sentUsage && !sentConfirm && sw.ElapsedMilliseconds >= 5200 &&
                           !Regex.IsMatch(lastClean, @"(?i)%\s*(used|left|remaining)")) {
                    sentConfirm = true;
                    byte[] cr = Encoding.UTF8.GetBytes("\r");
                    writer.Write(cr, 0, cr.Length);
                    writer.Flush();
                }

                if (sentUsage &&
                    Regex.IsMatch(lastClean, @"(?i)(Current\s+session|5-hour|five[- ]hour)") &&
                    Regex.IsMatch(lastClean, @"(?i)\d+(\.\d+)?%\s*(used|left|remaining)")) {
                    var settleSw = Stopwatch.StartNew();
                    while (settleSw.ElapsedMilliseconds < 4500) {
                        Thread.Sleep(200);
                        lock (sb) { lastClean = StripAnsi(sb.ToString()); }
                        if (settleSw.ElapsedMilliseconds >= 1000 &&
                            Regex.IsMatch(lastClean, @"(?i)Current\s+week[\s\S]*?\d+(?:\.\d+)?%\s*(used|left|remaining)[\s\S]*?Resets")) {
                            break;
                        }
                    }
                    lock (sb) { lastClean = StripAnsi(sb.ToString()); }
                    ok = true;
                    reason = "ok";

                    try {
                        int modelStartIdx;
                        lock (sb) { modelStartIdx = sb.Length; }
                        byte[] escBytes = Encoding.UTF8.GetBytes("\x1b");
                        writer.Write(escBytes, 0, escBytes.Length);
                        writer.Flush();
                        Thread.Sleep(300);
                        byte[] mCmd = Encoding.UTF8.GetBytes("/model");
                        writer.Write(mCmd, 0, mCmd.Length);
                        writer.Flush();
                        Thread.Sleep(400);
                        byte[] mCr = Encoding.UTF8.GetBytes("\r");
                        writer.Write(mCr, 0, mCr.Length);
                        writer.Flush();

                        var modelSw = Stopwatch.StartNew();
                        while (modelSw.ElapsedMilliseconds < 2800) {
                            Thread.Sleep(200);
                            string tailRaw;
                            lock (sb) { tailRaw = sb.ToString().Substring(modelStartIdx); }
                            string tailClean = StripAnsi(tailRaw);
                            modelsText = tailClean;
                            if (Regex.IsMatch(tailClean, @"(?i)Select\s+model") &&
                                Regex.IsMatch(tailClean, @"(?i)(enter\s+to\s+save|More\s+models|Opus|Sonnet|Haiku)")) {
                                Thread.Sleep(300);
                                lock (sb) { modelsText = StripAnsi(sb.ToString().Substring(modelStartIdx)); }
                                break;
                            }
                        }
                    } catch {}

                    break;
                }
            }
        } finally {
            if (hasProcess) {
                try { TerminateProcess(pi.hProcess, 0); } catch {}
            }
            if (hJob != IntPtr.Zero) {
                try { CloseHandle(hJob); } catch {}
            }
            if (hPC != IntPtr.Zero) {
                try { ClosePseudoConsole(hPC); } catch {}
            }
            if (readThread != null) {
                try { readThread.Join(1000); } catch {}
            }
            if (hasProcess) {
                try { CloseHandle(pi.hThread); } catch {}
                try { CloseHandle(pi.hProcess); } catch {}
            }
            if (attrList != IntPtr.Zero) {
                try { DeleteProcThreadAttributeList(attrList); } catch {}
                try { Marshal.FreeHGlobal(attrList); } catch {}
            }
            if (writer != null) { try { writer.Dispose(); } catch {} }
            if (reader != null) { try { reader.Dispose(); } catch {} }
            if (inRead != null) { try { inRead.Dispose(); } catch {} }
            if (outWrite != null) { try { outWrite.Dispose(); } catch {} }
        }

        return new ClaudeUsagePtyResult {
            ok = ok,
            reason = reason,
            elapsedMs = sw.ElapsedMilliseconds,
            text = lastClean,
            modelsText = modelsText
        };
    }
}
'@

function Initialize-ClaudeUsagePtyType {
  if ('ClaudeUsagePty' -as [type]) {
    return
  }

  try {
    $tempDir = [System.IO.Path]::GetTempPath()
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
      $bytes = [System.Text.Encoding]::UTF8.GetBytes($code)
      $hashBytes = $sha.ComputeHash($bytes)
    } finally {
      $sha.Dispose()
    }
    $hex = -join ($hashBytes | ForEach-Object { $_.ToString('x2') })
    $shortHash = $hex.Substring(0, 16)
    $dllName = "ai-usage-claude-pty-$shortHash.dll"
    $dllPath = Join-Path $tempDir $dllName

    if (-not (Test-Path -LiteralPath $dllPath)) {
      $tmpDll = Join-Path $tempDir ("$dllName.$PID.tmp.dll")
      Add-Type -TypeDefinition $code -OutputAssembly $tmpDll -OutputType Library
      try {
        if (-not (Test-Path -LiteralPath $dllPath)) {
          Move-Item -LiteralPath $tmpDll -Destination $dllPath -Force
        } else {
          Remove-Item -LiteralPath $tmpDll -Force -ErrorAction SilentlyContinue
        }
      } catch {
        Remove-Item -LiteralPath $tmpDll -Force -ErrorAction SilentlyContinue
      }

      Get-ChildItem -LiteralPath $tempDir -Filter 'ai-usage-claude-pty-*.dll' -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -ne $dllName } |
        ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }
    }

    if (Test-Path -LiteralPath $dllPath) {
      Add-Type -Path $dllPath
      if ('ClaudeUsagePty' -as [type]) {
        return
      }
    }
  } catch {
    # Fall back to in-memory compilation when %TEMP% is unwritable or locked
  }

  Add-Type -TypeDefinition $code
}

Initialize-ClaudeUsagePtyType

if ($MyInvocation.InvocationName -ne '.') {
  if ([string]::IsNullOrWhiteSpace($ClaudePath)) {
    throw 'ClaudePath is required.'
  }
  if ([string]::IsNullOrWhiteSpace($WorkDir)) {
    throw 'WorkDir is required.'
  }
  $res = [ClaudeUsagePty]::Run($ClaudePath, $WorkDir, $TimeoutMs)
  $res | ConvertTo-Json -Depth 4 -Compress
}
