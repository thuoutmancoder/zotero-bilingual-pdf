"""Inspect PE/COFF and Mach-O headers without loading foreign executables."""
from pathlib import PurePosixPath
from struct import unpack_from

CPU = {"x64": 0x01000007, "arm64": 0x0100000c}
PE = {"x64": 0x8664, "arm64": 0xaa64}
FAT = {b"\xca\xfe\xba\xbe": 20, b"\xca\xfe\xba\xbf": 32}
MINIMUM = {"macos-x64": (13, 4, 0), "macos-arm64": (14, 0, 0)}


def version(v):
    return (v >> 16, (v >> 8) & 255, v & 255)


def mach_slice(data, arch):
    entry = FAT.get(data[:4])
    if not entry:
        return data
    count, = unpack_from(">I", data, 4)
    if count > 16:
        raise ValueError("Unexpected FAT header")
    for i in range(count):
        cpu, _, offset, size = unpack_from(">IIQQ" if entry == 32 else ">IIII", data, 8 + entry*i)
        if cpu == CPU[arch] and offset + size <= len(data):
            return memoryview(data)[offset:offset+size]
    raise ValueError(f"Missing Mach-O architecture {arch}")


def mach_info(data, arch):
    buf = mach_slice(data, arch)
    magic, cpu, _, _, count, span = unpack_from("<6I", buf)
    if magic != 0xfeedfacf or cpu != CPU[arch] or span > len(buf) - 32:
        raise ValueError(f"Not a Mach-O {arch} binary")
    pos = 32
    minimum = (0, 0, 0)
    loads, paths, signed = [], [], False
    for _ in range(count):
        cmd, size = unpack_from("<II", buf, pos)
        if size < 8 or pos + size > 32 + span:
            raise ValueError("Bad Mach-O load command")
        if cmd == 0x32:  # LC_BUILD_VERSION
            platform, ver = unpack_from("<II", buf, pos + 8)
            if platform != 1:
                raise ValueError("Expected macOS")
            minimum = version(ver)
        elif cmd == 0x24:
            minimum = version(unpack_from("<I", buf, pos+8)[0])
        elif cmd == 0x1d:  # presence only; codesign verification requires macOS
            offset, length = unpack_from("<II", buf, pos+8)
            signed = length > 0 and offset + length <= len(buf)
        elif cmd in (0xc, 0x8000001f, 0x8000001c):
            delta, = unpack_from("<I", buf, pos+8)
            value = bytes(buf[pos+delta:pos+size]).split(b"\0")[0].decode()
            (paths if cmd == 0x8000001c else loads).append(value)
        pos += size
    if pos != 32 + span:
        raise ValueError("Unexpected Mach-O command size")
    return minimum, loads, paths, signed


def inspect(name, data, platform):
    os_name, arch = platform.split("-")
    short = PurePosixPath(name).name
    if not (short.lower().endswith((".dylib", ".so", ".exe", ".dll", ".pyd")) or short == "python3.12"):
        return
    if os_name == "windows":
        ptr = unpack_from("<I", data, 60)[0]
        if data[:2] != b"MZ" or data[ptr:ptr+4] != b"PE\0\0" or unpack_from("<H", data, ptr+4)[0] != PE[arch]:
            raise ValueError("Wrong Windows machine type: " + name)
        return (0, 0, 0), [], [], False
    minimum, loads, paths, signed = mach_info(data, arch)
    if minimum > MINIMUM[platform]:
        raise ValueError(f"{name} requires macOS {minimum}")
    return minimum, loads, paths, signed


def check_links(binaries):
    """Verify every non-system, required macOS load path stays in the kit."""
    import posixpath as pp
    exe = next(k for k in binaries if k.endswith("/bin/python3.12"))
    exe_dir = pp.dirname(exe)
    def expand(owner, path):
        path = path.replace("@loader_path", pp.dirname(owner)).replace("@executable_path", exe_dir)
        return pp.normpath(path)
    for name, info in binaries.items():
        _, loads, paths, _ = info
        for lib in loads:
            if lib.startswith(("/usr/lib/", "/System/Library/")):
                continue
            choices = [expand(name, lib)]
            if lib.startswith("@rpath/"):
                for owner, dirs in ((name, paths), (exe, binaries[exe][2])):
                    choices.extend(expand(owner, lib.replace("@rpath", p)) for p in dirs)
            if not any(c in binaries for c in choices):
                raise ValueError(f"Unresolved dependency {name} -> {lib}")
