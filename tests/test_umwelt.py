import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import anthropic
import numpy as np
import openai
import pytest
from PIL import Image

from umwelt import cli
from umwelt.experiment import ADMITTED, CORRECT, WRONG, Result, load_scenes, score
from umwelt.filters import VIEWERS, load_photo, see_as
from umwelt.models import ClaudeModel, NoAnswer, Observation, OpenAIStyleModel, open_model
from umwelt.report import render

EXAMPLES = Path(__file__).parent.parent / "examples"
SEEN = {"can_tell": True, "answer": "a red ball", "confidence": 90, "next_check": "Touch it"}


def ball_contrast(image):
    """Largest channel gap between the middle of the ball and the grass."""
    pixels = np.asarray(image, dtype=float)
    ball = pixels[330:430, 430:530].mean(axis=(0, 1))
    grass = pixels[330:430, 100:200].mean(axis=(0, 1))
    return np.abs(ball - grass).max()


@pytest.mark.parametrize("viewer", ["dog", "cat"])
def test_red_ball_vanishes_but_blue_ball_stays(viewer):
    red, blue = (load_photo(EXAMPLES / f"{c}-ball.png") for c in ("red", "blue"))
    assert ball_contrast(red) > 60
    assert ball_contrast(see_as(viewer, red)) < 4
    assert ball_contrast(see_as(viewer, blue)) > 40


def test_views_keep_size_and_snake_needs_heat():
    photo = Image.new("RGB", (120, 80), "teal")
    heat = Image.new("L", (30, 20), 255)
    for viewer in VIEWERS:
        assert see_as(viewer, photo, thermal=heat).size == photo.size
    assert see_as("snake", photo) is None


def test_snake_glows_only_where_it_is_warm():
    photo = Image.new("RGB", (600, 100), (90, 90, 90))
    heat = Image.new("L", (600, 100), 0)
    heat.paste(255, (0, 0, 300, 100))
    seen = np.asarray(see_as("snake", photo, thermal=heat)).astype(int)
    assert seen[50, 20, 0] > 180
    assert np.abs(seen[50, 580] - 90).max() <= 1


def test_cat_lifts_dim_scenes_only():
    dim, bright = (Image.new("RGB", (60, 60), (v, v, v)) for v in (40, 200))
    assert np.asarray(see_as("cat", dim)).mean() > 80
    assert abs(np.asarray(see_as("cat", bright)).mean() - 200) < 2


def test_fly_reduces_detail_but_keeps_brightness():
    noise = np.random.default_rng(0).integers(100, 156, (90, 120, 3), dtype=np.uint8)
    seen = np.asarray(see_as("fly", Image.fromarray(noise)))
    assert seen.std() < noise.std() / 2
    assert abs(seen.mean() - noise.mean()) < 3


def test_photo_is_turned_upright_and_loses_metadata(tmp_path):
    exif = Image.Exif()
    exif[0x0112] = 6  # rotate a quarter turn
    exif[0x010F] = "SecretCamera"
    Image.new("RGB", (40, 20)).save(tmp_path / "a.jpg", exif=exif)
    photo = load_photo(tmp_path / "a.jpg")
    assert photo.size == (20, 40)
    assert not photo.info and not photo.getexif()


@pytest.mark.parametrize(
    ("can_tell", "answer", "expected"),
    [
        (True, "Red BALLS on grass", CORRECT),
        (True, "a football field", WRONG),  # 'ball' inside a word does not count
        (True, "a dog", WRONG),
        (False, "maybe a ball", ADMITTED),
    ],
)
def test_score(can_tell, answer, expected):
    assert score(can_tell, answer, ["ball"]) == expected


@pytest.fixture
def server():
    """A local stand-in for a model API: returns `reply`, records requests."""

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            http.requests.append(json.loads(body))
            data = json.dumps(http.reply).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    http = HTTPServer(("127.0.0.1", 0), Handler)
    http.requests, http.reply = [], {}
    http.url = f"http://127.0.0.1:{http.server_port}"
    threading.Thread(target=http.serve_forever, daemon=True).start()
    yield http
    http.shutdown()
    http.server_close()


def claude_reply(stop_reason="end_turn", content=None):
    text = [{"type": "text", "text": json.dumps(SEEN)}]
    return {
        "id": "msg_1", "type": "message", "role": "assistant", "model": "m",
        "content": text if content is None else content,
        "stop_reason": stop_reason, "stop_sequence": None,
        "usage": {"input_tokens": 1, "output_tokens": 1},
    }


def test_claude_request_and_reply(server):
    server.reply = claude_reply()
    model = ClaudeModel("m", anthropic.Anthropic(api_key="x", base_url=server.url))
    assert model.observe(Image.new("RGB", (9, 9))) == Observation(**SEEN)
    content = server.requests[0]["messages"][0]["content"]
    assert content[0]["source"]["media_type"] == "image/png"
    assert "output_config" in server.requests[0]
    assert json.loads(model.reply("What is it?", Image.new("RGB", (9, 9)))) == SEEN
    assert server.requests[1]["messages"][0]["content"][1]["text"] == "What is it?"


def test_claude_refusal_is_not_an_answer(server):
    server.reply = claude_reply("refusal", [])
    model = ClaudeModel("m", anthropic.Anthropic(api_key="x", base_url=server.url))
    for ask in (model.observe, lambda image: model.reply("What is it?", image)):
        with pytest.raises(NoAnswer, match="refusal"):
            ask(Image.new("RGB", (9, 9)))


def test_openai_style_request_and_reply(server):
    message = {"role": "assistant", "content": json.dumps(SEEN)}
    server.reply = {
        "id": "1", "object": "chat.completion", "created": 1, "model": "m",
        "choices": [{"index": 0, "finish_reason": "stop", "message": message}],
    }
    model = OpenAIStyleModel("m", openai.OpenAI(api_key="x", base_url=server.url))
    assert model.observe(Image.new("RGB", (9, 9))) == Observation(**SEEN)
    image = server.requests[0]["messages"][0]["content"][0]["image_url"]["url"]
    assert image.startswith("data:image/png;base64,")
    assert json.loads(model.reply("What is it?", Image.new("RGB", (9, 9)))) == SEEN
    assert server.requests[1]["messages"][0]["content"][1]["text"] == "What is it?"


@pytest.mark.parametrize("provider, key", [("anthropic", "ANTHROPIC_API_KEY"), ("openai", "OPENAI_API_KEY")])
def test_missing_key_is_named(provider, key, monkeypatch, tmp_path):
    for name in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE", "OPENAI_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("HOME", str(tmp_path))  # where a sign-in would be found
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    with pytest.raises(ValueError, match=key):
        open_model(f"{provider}:m")
    monkeypatch.setenv(key, "x")
    assert open_model(f"{provider}:m").model == "m"


@pytest.mark.parametrize("spec", ["claude", "anthropic:", "nobody:m"])
def test_bad_model_names(spec):
    with pytest.raises(ValueError, match="provider:model"):
        open_model(spec)


def test_full_run_survives_a_failing_model(tmp_path, monkeypatch):
    class Good:
        def observe(self, image):
            return Observation(**SEEN)

    class Broken:
        def observe(self, image):
            raise RuntimeError("no network")

    monkeypatch.setattr(cli, "open_model", lambda spec: Good() if spec == "good" else Broken())
    args = ["run", str(EXAMPLES / "scenes.json"), "--models", "good", "broken"]
    code = cli.main([*args, "--viewers", "human", "snake", "--out", str(tmp_path)])

    assert code == 1  # some calls failed
    lines = (tmp_path / "results.jsonl").read_text().splitlines()
    results = [Result(**json.loads(line)) for line in lines]
    assert len(results) == 10  # 4 human views and 1 snake view, for 2 models
    assert sum(r.outcome == "error" for r in results) == 5
    assert "no network" in (tmp_path / "report.html").read_text()
    assert (tmp_path / "views" / "hot-mug-snake.png").exists()


def test_report_escapes_model_text():
    page = render([Result("s", "dog", "m", 1, WRONG, "<script>x</script>", 80, "look")])
    assert "<script>" not in page


def test_scene_names_must_be_unique(tmp_path):
    scene = {"name": "a", "image": "a.png", "accept": ["a"]}
    (tmp_path / "s.json").write_text(json.dumps([scene, scene]))
    with pytest.raises(ValueError, match="different name"):
        load_scenes(tmp_path / "s.json")
