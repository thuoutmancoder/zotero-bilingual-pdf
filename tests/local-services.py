"""Serve the synthetic translation checks on loopback only. No remote clients."""
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

root = (Path(__file__).resolve().parent.parent / '.qa' / sys.argv[1]).resolve()
assert root.parent == Path(__file__).resolve().parent.parent / '.qa' and (root / 'source.pdf').exists()
sample = 'The sample contains iron.'
translated = '样品含铁。'
inputs = {
    "Humidity and the magnetic response of alloy films": ("湿度与合金膜的磁性反应", "湿度与合金薄膜的磁响应"),
    "The specimen was measured at 350 K under dry conditions.": ("在干燥条件下于350 K测量试样。", "在干燥条件下于360 K测量试样。"),
    "The surface temperature did not increase after the treatment.": ("处理后表面温度升高。", "处理后表面温度未升高。"),
    "The corresponding power was 28 W.": ("相应的功率为", "相应的功率为28 W。"),
    "The thickness of the coated film reached 85 nm after heating.": ("加热后涂层厚度增加。", "加热后涂层厚度达到85 nm。")
}
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.do_POST()

    def do_POST(self):
        req = urlparse(self.path)
        name = req.path.strip('/')
        auth = self.headers.get('Authorization')
        key = 'unit-test-only'
        length = int(self.headers.get('Content-Length', 0))
        if not 0 <= length < 262144:
            self.send_error(400)
            return
        buf = self.rfile.read(length)
        # Ordinary translation and proofreading send text, never page files.
        if "multipart/" in self.headers.get("Content-Type", "") or name.endswith("/files"):
            (root/"unexpected-upload.flag").write_text("unexpected", encoding="utf-8")
            self.send_error(400)
            return
        body = json.loads(buf or '{}')
        query = parse_qs(req.query)
        resp = None
        if name in ('deepseek', 'openai', 'ollama') and auth == 'Bearer '+key and body.get('model') == 'fixture':
            if body['messages'][1]['content'] == sample and body['stream'] is False:
                msg = {'message': {'content': translated}}
                resp = msg if name == 'ollama' else {'choices': [msg]}
        if name in ('primary', 'reviewer') and auth == 'Bearer '+key and body.get("model") == 'check':
            raw = body["messages"][1]["content"]
            main = name == 'primary'
            source = raw if main else json.loads(raw)["source"]
            if source in inputs:
                initial, revised = inputs[source]
                if main:
                    if 'Subject context only' not in body["messages"][0]["content"] and '85 nm' in source:
                        initial = revised
                    resp = {"choices": [{"message": {"content": initial}}]}
                else:
                    assert body.get('format') == 'json' and json.loads(raw)["draft"]
                    resp = {"message": {"content": json.dumps({"translation": revised}, ensure_ascii=False)}}
            else:
                print("Unrecognized synthetic input", repr(source)[:140], flush=True)
        if name == 'google' and query.get('q') == [sample] and query.get('tl') == ['zh-CN']:
            resp = [[[translated, sample]]]
        if name == 'custom' and body.get('source_lang') == 'AUTO' and body.get('target_lang') == 'ZH' and body.get('text') == sample:
            resp = {'data': translated}
        if name == 'deepl' and auth == 'DeepL-Auth-Key '+key and body.get('text') == [sample]:
            resp = {'translations': [{'text': translated}]}
        if name == 'microsoft' and self.headers.get('Ocp-Apim-Subscription-Key') == key and body[0]['Text'] == sample and query.get('to')==['zh-Hans']:
            resp = [{'translations': [{'text': translated}]}]
        if name == 'cloud' and self.headers.get('X-Goog-Api-Key') == key and body.get('q') == sample:
            resp = {'data': {'translations': [{'translatedText': translated}]}}
        self.reply(name, resp)

    def reply(self, name, resp):
        data = json.dumps(resp or {}).encode()
        self.send_response(200 if resp else 400)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        print(name.split('/')[0], bool(resp), flush=True)
with HTTPServer(('127.0.0.1',0),Handler) as server:
    server.timeout = .4
    (root/'port.txt').write_text(str(server.server_port))
    end = time.time()+120
    while time.time()<end and not (root/'result.json').exists():
        server.handle_request()
