#!/usr/bin/env python3
"""Hidden POSIX PTY runner for capturing Claude Code /usage and /model output."""

import argparse
import errno
import fcntl
import json
import os
import pty
import re
import select
import signal
import struct
import sys
import termios
import time

PTY_ROWS = 40
PTY_COLS = 120


def strip_ansi(raw: str) -> str:
    """Strips ANSI escape sequences and control characters matching claude-usage-pty.ps1."""
    if not raw:
        return ''
    s = raw.replace('\r\n', '\n').replace('\r', '\n')
    s = re.sub(r'\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)', '', s)
    s = re.sub(r'\x1b\[[0-9;?]*[mhlK]', '', s)
    s = re.sub(r'\x1b\[[0-9;?]*C', ' ', s)
    s = re.sub(r'\x1b\[[0-9;?]*[HJGfABDE]', '\n', s)
    s = re.sub(r'\x1b\[[0-9;?]*[A-Za-z]', ' ', s)
    s = re.sub(r'\x1b[()][A-Z0-9]', '', s)
    s = re.sub(r'\x1b.', '', s)
    s = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', s)
    s = re.sub(r'[ \t]{2,}', ' ', s)
    s = re.sub(r'\n{2,}', '\n', s)
    return s.strip()


def _detect_error_reason(clean_text: str) -> str | None:
    """Detects known blocking/error states in stripped Claude CLI output."""
    if re.search(
        r'(?i)(Quick\s+safety\s+check|trust\s+this\s+folder|Yes,\s*I\s+trust\s+this\s+folder|Do\s+you\s+trust\s+the\s+files|trust\s+the\s+files\s+in\s+this\s+folder)',
        clean_text,
    ):
        return 'untrusted_folder'
    if re.search(r'(?i)(Unable\s+to\s+connect|Failed\s+to\s+connect|ENOTFOUND|ECONNREFUSED)', clean_text):
        return 'network_error'
    if re.search(
        r'(?i)((rate\s*limit|too\s+many\s+requests|\b429\b).*(error|try\s+again|exceeded|later)|(error|try\s+again).*(rate\s*limit|\b429\b))',
        clean_text,
    ):
        return 'rate_limited'
    if re.search(r'(?i)(Not\s+logged\s+in|Please\s+sign\s+in|claude\s+auth\s+login)', clean_text):
        return 'not_logged_in'
    return None


def _write_all(fd: int, data: bytes) -> None:
    """Writes all bytes to a file descriptor, handling partial writes and EAGAIN."""
    view = memoryview(data)
    total = 0
    while total < len(view):
        try:
            written = os.write(fd, view[total:])
            if written <= 0:
                break
            total += written
        except OSError as exc:
            if exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK, errno.EINTR):
                time.sleep(0.01)
                continue
            raise


def _safe_write(fd: int, data: bytes) -> bool:
    """Writes bytes to fd, returning False if the PTY closed."""
    try:
        _write_all(fd, data)
        return True
    except OSError:
        return False


def _drain_pty(master_fd: int, raw_bytes: bytearray, wait_s: float) -> tuple[bool, bool]:
    """Reads available PTY bytes waiting up to wait_s. Returns (got_data, eof)."""
    got_data = False
    deadline = time.monotonic() + max(0.0, wait_s)
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0 and got_data:
            break
        timeout = max(0.0, remaining) if not got_data else 0.01
        try:
            rlist, _, _ = select.select([master_fd], [], [], timeout)
        except (OSError, ValueError):
            return got_data, True
        if not rlist:
            break
        try:
            chunk = os.read(master_fd, 4096)
        except OSError as exc:
            if exc.errno in (errno.EIO, errno.EBADF):
                return got_data, True
            if exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                break
            return got_data, True
        if not chunk:
            return got_data, True
        raw_bytes.extend(chunk)
        got_data = True
        if time.monotonic() >= deadline:
            for _ in range(16):
                try:
                    r2, _, _ = select.select([master_fd], [], [], 0)
                except (OSError, ValueError):
                    return got_data, True
                if not r2:
                    break
                try:
                    c2 = os.read(master_fd, 4096)
                except OSError:
                    return got_data, True
                if not c2:
                    return got_data, True
                raw_bytes.extend(c2)
            break
    return got_data, False


def _handle_dsr(master_fd: int, cur_raw: str, dsr_count: int, last_dsr_idx: int) -> tuple[int, int]:
    """Responds to ANSI Device Status Report queries (ESC[6n) so TUI apps do not stall."""
    while dsr_count < 5 and len(cur_raw) > last_dsr_idx:
        pos = cur_raw.find('\x1b[6n', last_dsr_idx)
        if pos < 0:
            break
        last_dsr_idx = pos + 4
        dsr_count += 1
        try:
            _write_all(master_fd, b'\x1b[1;1R')
        except OSError:
            break
    return dsr_count, last_dsr_idx


def _sleep_and_drain(
    master_fd: int,
    raw_bytes: bytearray,
    duration_s: float,
    dsr_count: int,
    last_dsr_idx: int,
) -> tuple[int, int, bool]:
    """Sleeps for duration_s while draining PTY output and answering DSR queries."""
    end_ts = time.monotonic() + max(0.0, duration_s)
    eof = False
    while time.monotonic() < end_ts:
        step = min(0.05, max(0.0, end_ts - time.monotonic()))
        got_data, eof = _drain_pty(master_fd, raw_bytes, step)
        if got_data:
            cur_raw = raw_bytes.decode('utf-8', errors='replace')
            dsr_count, last_dsr_idx = _handle_dsr(master_fd, cur_raw, dsr_count, last_dsr_idx)
        if eof:
            break
    return dsr_count, last_dsr_idx, eof


def _terminate_child(pid: int) -> None:
    """Terminates the spawned child process group cleanly and reaps it."""
    if pid <= 0:
        return
    for sig, wait_s in ((signal.SIGTERM, 0.4), (signal.SIGKILL, 0.5)):
        try:
            os.killpg(pid, sig)
        except ProcessLookupError:
            return
        except PermissionError:
            try:
                os.kill(pid, sig)
            except (ProcessLookupError, OSError):
                return
        except OSError:
            try:
                os.kill(pid, sig)
            except (ProcessLookupError, OSError):
                pass
        deadline = time.monotonic() + wait_s
        while time.monotonic() < deadline:
            try:
                wpid, _ = os.waitpid(pid, os.WNOHANG)
                if wpid == pid:
                    return
            except ChildProcessError:
                return
            except OSError:
                return
            time.sleep(0.05)
    try:
        os.waitpid(pid, os.WNOHANG)
    except OSError:
        pass


def run_pty(claude_path: str, work_dir: str, timeout_ms: int) -> dict:
    """Runs Claude Code inside a POSIX PTY, executes /usage and /model, and returns JSON result."""
    start_ts = time.monotonic()
    deadline_ts = start_ts + (max(1000, timeout_ms) / 1000.0)
    master_fd = -1
    pid = -1

    ok = False
    reason = 'timeout'
    last_clean = ''
    models_text = ''
    raw_bytes = bytearray()

    try:
        pid, master_fd = pty.fork()
        if pid == 0:
            try:
                winsize = struct.pack('HHHH', PTY_ROWS, PTY_COLS, 0, 0)
                fcntl.ioctl(sys.stdout.fileno(), termios.TIOCSWINSZ, winsize)
            except OSError:
                pass
            try:
                os.chdir(work_dir)
                env = dict(os.environ)
                for key in ('CLAUDECODE', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_ENTRYPOINT'):
                    env.pop(key, None)
                env['TERM'] = 'xterm-256color'
                os.execvpe(claude_path, [claude_path, '--safe-mode'], env)
            except BaseException:
                pass
            os._exit(127)

        try:
            winsize = struct.pack('HHHH', PTY_ROWS, PTY_COLS, 0, 0)
            fcntl.ioctl(master_fd, termios.TIOCSWINSZ, winsize)
        except OSError:
            pass

        sent_usage = False
        sent_usage_ts = 0.0
        sent_confirm = False
        dsr_count = 0
        last_dsr_idx = 0
        first_output_ts = None
        last_output_ts = None

        while time.monotonic() < deadline_ts:
            prev_len = len(raw_bytes)
            _, eof = _drain_pty(master_fd, raw_bytes, 0.2)
            now = time.monotonic()
            if len(raw_bytes) > prev_len:
                last_output_ts = now

            cur_raw = raw_bytes.decode('utf-8', errors='replace')
            dsr_count, last_dsr_idx = _handle_dsr(master_fd, cur_raw, dsr_count, last_dsr_idx)
            last_clean = strip_ansi(cur_raw)
            if last_clean and first_output_ts is None:
                first_output_ts = now

            detected = _detect_error_reason(last_clean)
            if detected:
                reason = detected
                break

            elapsed_ms = (now - start_ts) * 1000.0
            has_prompt = bool(re.search(r'(?i)(Try\s+"|claude>|for\s+shortcuts|Claude\s+Code|❯|>|\?)', last_clean))
            settled_after_initial = (
                first_output_ts is not None
                and last_output_ts is not None
                and (now - first_output_ts) >= 1.2
                and (now - last_output_ts) >= 1.2
                and len(last_clean) > 40
            )

            if not sent_usage and ((has_prompt and elapsed_ms >= 1200 and len(last_clean) > 40) or settled_after_initial):
                sent_usage = True
                sent_usage_ts = now
                if not _safe_write(master_fd, b'/usage'):
                    eof = True
                else:
                    dsr_count, last_dsr_idx, eof = _sleep_and_drain(master_fd, raw_bytes, 0.4, dsr_count, last_dsr_idx)
                    if not eof and not _safe_write(master_fd, b'\r'):
                        eof = True
                    last_clean = strip_ansi(raw_bytes.decode('utf-8', errors='replace'))
            elif (
                sent_usage
                and not sent_confirm
                and (now - sent_usage_ts) >= 3.0
                and not re.search(r'(?i)%\s*(used|left|remaining)', last_clean)
            ):
                sent_confirm = True
                if not _safe_write(master_fd, b'\r'):
                    eof = True

            if (
                sent_usage
                and re.search(r'(?i)(Current\s+session|5-hour|five[- ]hour)', last_clean)
                and re.search(r'(?i)\d+(?:\.\d+)?%\s*(used|left|remaining)', last_clean)
            ):
                settle_start = time.monotonic()
                settle_end = min(deadline_ts, settle_start + 4.5)
                while time.monotonic() < settle_end:
                    _drain_pty(master_fd, raw_bytes, 0.2)
                    cur_raw = raw_bytes.decode('utf-8', errors='replace')
                    dsr_count, last_dsr_idx = _handle_dsr(master_fd, cur_raw, dsr_count, last_dsr_idx)
                    last_clean = strip_ansi(cur_raw)
                    if (
                        (time.monotonic() - settle_start) >= 1.0
                        and re.search(
                            r'(?i)Current\s+week[\s\S]*?\d+(?:\.\d+)?%\s*(used|left|remaining)[\s\S]*?Resets',
                            last_clean,
                        )
                    ):
                        break

                cur_raw = raw_bytes.decode('utf-8', errors='replace')
                last_clean = strip_ansi(cur_raw)
                ok = True
                reason = 'ok'

                try:
                    model_start_idx = len(raw_bytes)
                    _write_all(master_fd, b'\x1b')
                    dsr_count, last_dsr_idx, _ = _sleep_and_drain(master_fd, raw_bytes, 0.25, dsr_count, last_dsr_idx)
                    _write_all(master_fd, b'/model')
                    dsr_count, last_dsr_idx, _ = _sleep_and_drain(master_fd, raw_bytes, 0.35, dsr_count, last_dsr_idx)
                    _write_all(master_fd, b'\r')

                    model_start = time.monotonic()
                    model_end = model_start + 2.8
                    while time.monotonic() < model_end:
                        _drain_pty(master_fd, raw_bytes, 0.2)
                        cur_raw = raw_bytes.decode('utf-8', errors='replace')
                        dsr_count, last_dsr_idx = _handle_dsr(master_fd, cur_raw, dsr_count, last_dsr_idx)
                        tail_raw = bytes(raw_bytes[model_start_idx:]).decode('utf-8', errors='replace')
                        models_text = strip_ansi(tail_raw)
                        if (
                            (time.monotonic() - model_start) >= 1.2
                            and re.search(r'(?i)Select\s+model', models_text)
                            and re.search(r'(?i)(enter\s+to\s+save|More\s+models|Opus|Sonnet|Haiku)', models_text)
                        ):
                            dsr_count, last_dsr_idx, _ = _sleep_and_drain(
                                master_fd, raw_bytes, 0.3, dsr_count, last_dsr_idx
                            )
                            tail_raw = bytes(raw_bytes[model_start_idx:]).decode('utf-8', errors='replace')
                            models_text = strip_ansi(tail_raw)
                            break
                except OSError:
                    pass

                break

            if eof:
                detected_final = _detect_error_reason(last_clean)
                reason = detected_final if detected_final else 'process_exited'
                break
    except Exception as exc:
        reason = 'pty_error'
        if not last_clean:
            last_clean = str(exc)
    finally:
        if master_fd >= 0:
            try:
                os.close(master_fd)
            except OSError:
                pass
        if pid > 0:
            _terminate_child(pid)

    return {
        'ok': ok,
        'reason': reason,
        'elapsedMs': int((time.monotonic() - start_ts) * 1000),
        'text': last_clean,
        'modelsText': models_text,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description='Capture Claude Code /usage output via PTY.')
    parser.add_argument('--claude-path', required=True, help='Path to claude executable')
    parser.add_argument('--work-dir', required=True, help='Working directory for claude')
    parser.add_argument('--timeout-ms', type=int, default=18000, help='Probe timeout in milliseconds')
    args = parser.parse_args()

    result = run_pty(args.claude_path, args.work_dir, args.timeout_ms)
    sys.stdout.write(json.dumps(result) + '\n')
    sys.stdout.flush()


if __name__ == '__main__':
    main()
