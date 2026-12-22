import base64
import http.client
import io
import json
import re
import threading

import pytest
from PIL import Image

from umwelt import cli, filters
from umwelt.models import PROMPT, NoAnswer
from umwelt.serve import WEB, make_server


def script(name):
    return (WEB / name).read_text(encoding="utf-8")


def test_page_uses_the_same_eyes_as_python():
    eyes = script("eyes.js")
    for ours, theirs in {
        "DEFAULT_FOV": "FOV", "DOG_ACUITY": "DOG_ACUITY", "CAT_ACUITY": "CAT_ACUITY",
        "FLY_FACET": "FLY_FACET", "PIT_BLUR": "PIT_BLUR",
    }.items():
        value = re.search(rf"\b{theirs}: ([\d.]+)", eyes).group(1)
        assert float(value) == getattr(filters, ours), ours
    matrix = re.search(r"TWO_CONE: \[(.*?)\n    \],", eyes, re.S).group(1)
    assert [float(n) for n in re.findall(r"-?[\d.]+\d", matrix)] == filters.TWO_CONE.ravel().tolist()


def test_page_asks_about_photos_in_the_same_words():
    pieces = re.search(r"U\.PHOTO_PROMPT = (.*?);\n", script("honest.js"), re.S).group(1)
    assert "".join(re.findall(r'"([^"]*)"', pieces)) == PROMPT


def test_every_file_the_page_names_exists():
    page, styles = script("index.html"), script("style.css")
    names = re.findall(r'(?:src|href)="([^":#]+)"', page) + re.findall(r'url\("([^"]+)"\)', styles)
    assert "meadow.js" in names
    assert [name for name in names if not (WEB / name).is_file()] == []


class Parrot:
    def reply(self, prompt, image):
        if prompt == "refuse":
            raise NoAnswer("stopped with refusal")
        return f"{prompt} {image.size} {image.mode}"


@pytest.fixture
def ask():
    server = make_server({"test:parrot": Parrot()}, 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def send(method, path, body=None, **headers):
        connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
        headers = {name.replace("_", "-"): value for name, value in headers.items()}
        connection.request(method, path, body, headers)
        reply = connection.getresponse()
        return reply.status, reply.read()

    send.port = server.server_port
    yield send
    server.shutdown()
    server.server_close()


def question(**changes):
    picture = io.BytesIO()
    Image.new("RGBA", (30, 20)).save(picture, "PNG")
    image = base64.b64encode(picture.getvalue()).decode()
    return json.dumps({"model": "test:parrot", "prompt": "hello", "image": image, **changes})


def test_port_in_use_is_explained(ask, monkeypatch, capsys):
    monkeypatch.setattr(cli, "open_model", lambda spec: Parrot())
    assert cli.main(["serve", "--port", str(ask.port)]) == 2
    assert f"port {ask.port}" in capsys.readouterr().err


JSON = {"Content_Type": "application/json"}


def test_server_gives_out_the_page_and_the_models(ask):
    status, page = ask("GET", "/")
    assert status == 200 and b"<title>Umwelt</title>" in page
    assert ask("GET", "/api/models") == (200, b'{"models": ["test:parrot"]}')
    assert ask("GET", "/../serve.py")[0] == 404


def test_server_passes_questions_on(ask):
    home = {"Origin": f"http://127.0.0.1:{ask.port}"}
    assert ask("POST", "/api/ask", question(), **JSON, **home) == (200, b'{"text": "hello (30, 20) RGB"}')
    status, body = ask("POST", "/api/ask", question(prompt="refuse"), **JSON)
    assert status == 502 and b"stopped with refusal" in body


@pytest.mark.parametrize("change", [
    {"model": "test:other"}, {"prompt": " "}, {"prompt": 5}, {"image": "!"}, {"image": "aGVsbG8="},
])
def test_server_refuses_bad_questions(ask, change):
    assert ask("POST", "/api/ask", question(**change), **JSON)[0] == 400


def test_server_refuses_other_websites(ask):
    assert ask("POST", "/api/ask", question(), Content_Type="text/plain")[0] == 400
    assert ask("POST", "/api/ask", question(), **JSON, Origin="https://example.com")[0] == 403
    assert ask("POST", "/api/ask", question(), **JSON, Host="example.com")[0] == 403
    assert ask("GET", "/api/models", Host="example.com")[0] == 403
    assert ask("POST", "/api/ask", "", **JSON, Content_Length="99999999999")[0] == 400
