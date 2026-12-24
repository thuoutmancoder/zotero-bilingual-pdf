"""Bounded CPU worker threads and length-prefixed stdio. No listening socket."""
import base64
import io
import json
import os
import struct
import sys


def configure():
    threads = min(4, max(1, (os.cpu_count() or 2) // 2))
    os.environ.update(OMP_NUM_THREADS=str(threads), OPENBLAS_NUM_THREADS="1",
                      MKL_NUM_THREADS=str(threads), VECLIB_MAXIMUM_THREADS=str(threads))
    return threads


def reserve_stdout():
    out = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    return out


def serve(reply, worker):
    from PIL import Image
    while True:
        request = sys.stdin.buffer.readline(12_000_000)
        if not request or not request.endswith(b"\n"):
            return
        try:
            if request[:1] not in (b"S", b"L"):
                raise ValueError("mode")
            head, sep, body = request[1:].partition(b"\t")
            if sep and len(head) > 4096:
                raise ValueError("hints")
            hints = json.loads(head) if sep else []
            if not isinstance(hints, list):
                raise ValueError("hints")
            raw = base64.b64decode((body if sep else head).strip(), validate=True)
            with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG"]) as image:
                if image.width * image.height > 5_000_000:
                    raise ValueError("invalid frame")
                result = worker.run(image, request.startswith(b"S"), hints[:32])
            data = json.dumps(result, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("ascii")
            if len(data) > 1_500_000:
                raise ValueError("response size")
        except Exception as exc:
            # Never send paths, traces, OCR inputs or credentials in errors.
            data = json.dumps({"error": type(exc).__name__}).encode("ascii")
        reply.write(struct.pack("<I", len(data)) + data)
        reply.flush()
