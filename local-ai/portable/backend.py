"""CPU-only ONNX sessions shared by the four native packages."""
import platform
import sys

import numpy as np
import onnxruntime as ort

if hasattr(ort, "disable_telemetry_events"):
    ort.disable_telemetry_events()
CPU = "CPUExecutionProvider"


def platform_id():
    os_name = {"darwin": "macos", "win32": "windows"}.get(sys.platform)
    arch = {"arm64": "arm64", "aarch64": "arm64", "x86_64": "x64", "amd64": "x64"}.get(
        platform.machine().lower())
    if not (os_name and arch and sys.maxsize > 2**32):
        raise RuntimeError("Unsupported platform")
    return os_name + "-" + arch


def session_options(threads):
    settings = ort.SessionOptions()
    settings.intra_op_num_threads = threads
    settings.inter_op_num_threads = 1
    settings.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    settings.enable_mem_pattern = False
    settings.log_severity_level = 3
    settings.add_session_config_entry("session.intra_op.allow_spinning", "0")
    settings.add_session_config_entry("session.inter_op.allow_spinning", "0")
    return settings


def checked_outputs(out):
    if not out or not all(np.isfinite(x).all() for x in out):
        raise ValueError("Non-finite inference")
    return out


class Backend:
    """Use the same provider for page layout, lines and both formula graphs."""
    def __init__(self, directory, threads):
        self.directory, self.threads = directory, threads

    def cpu(self, name):
        session = ort.InferenceSession(str(self.directory / (name + ".onnx")),
                                       session_options(self.threads), providers=[CPU])
        if session.get_providers() != [CPU]:
            raise RuntimeError("CPU provider required")
        return session
