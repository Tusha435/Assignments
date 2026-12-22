"""Serve the web page on this computer, and pass its questions on to models."""

import base64
import binascii
import io
import json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from PIL import Image, UnidentifiedImageError

WEB = Path(__file__).parent / "web"
MOST_BYTES = 20_000_000


class BadRequest(Exception):
    pass


class PageHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB), **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def from_this_computer(self) -> bool:
        """Turn away other websites: they could spend the user's money through the browser."""
        port = self.server.server_port
        ours = {f"localhost:{port}", f"127.0.0.1:{port}"}
        origin = self.headers.get("Origin")
        return self.headers.get("Host") in ours and (
            origin is None or origin.removeprefix("http://") in ours
        )

    def send_json(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if not self.from_this_computer():
            self.send_json(403, {"error": "Open this page at http://localhost."})
        elif self.path == "/api/models":
            self.send_json(200, {"models": list(self.server.models)})
        else:
            super().do_GET()

    def do_POST(self):
        self.close_connection = True  # a refused body is never read
        if not self.from_this_computer():
            self.send_json(403, {"error": "Only this page may ask."})
        elif self.path != "/api/ask":
            self.send_json(404, {"error": "Not found."})
        else:
            try:
                model, prompt, image = self.read_question()
            except BadRequest as problem:
                self.send_json(400, {"error": str(problem)})
                return
            try:
                self.send_json(200, {"text": model.reply(prompt, image)})
            except Exception as problem:  # whatever a provider raises belongs on the page
                self.send_json(502, {"error": f"{type(problem).__name__}: {problem}"[:300]})

    def read_question(self):
        # Browsers let other sites post plain text without asking, but not JSON.
        if self.headers.get_content_type() != "application/json":
            raise BadRequest("Send JSON.")
        length = self.headers.get("Content-Length", "")
        if not length.isdecimal() or int(length) > MOST_BYTES:
            raise BadRequest("The question is too big, or has no length.")
        try:
            body = json.loads(self.rfile.read(int(length)))
            model, prompt = self.server.models[body["model"]], body["prompt"]
            picture = base64.b64decode(body["image"], validate=True)
            image = Image.open(io.BytesIO(picture)).convert("RGB")
        except (ValueError, KeyError, TypeError, binascii.Error, OSError, UnidentifiedImageError):
            raise BadRequest("Expected a known model, a prompt and a picture.") from None
        if not isinstance(prompt, str) or not prompt.strip():
            raise BadRequest("The prompt is empty.")
        return model, prompt, image


def make_server(models: dict[str, object], port: int) -> ThreadingHTTPServer:
    """`models` maps the names shown on the page to objects with a reply() method."""
    server = ThreadingHTTPServer(("127.0.0.1", port), PageHandler)
    server.models = models
    return server
