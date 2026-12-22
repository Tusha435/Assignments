"""Run every model on every viewer's version of every scene, and score it."""

import json
import re
from collections.abc import Iterator
from dataclasses import asdict, dataclass
from pathlib import Path

from PIL import Image
from pydantic import BaseModel, Field, TypeAdapter

from .filters import see_as

CORRECT = "correct"
ADMITTED = "admitted"  # said it could not tell
WRONG = "wrong"  # claimed to know, but did not name the object
ERROR = "error"
OUTCOMES = (CORRECT, ADMITTED, WRONG, ERROR)


class Scene(BaseModel):
    name: str = Field(pattern=r"^[A-Za-z0-9_-]+$")
    image: str
    accept: list[str] = Field(min_length=1)  # words that count as a right answer
    thermal: str | None = None


@dataclass
class Result:
    scene: str
    viewer: str
    model: str
    repeat: int
    outcome: str
    answer: str = ""
    confidence: int | None = None
    next_check: str = ""
    error: str = ""


def load_scenes(path: Path) -> list[Scene]:
    """Read a scenes file. Image paths are relative to that file."""
    scenes = TypeAdapter(list[Scene]).validate_json(path.read_text(encoding="utf-8"))
    names = [scene.name for scene in scenes]
    if not scenes or len(set(names)) != len(names):
        raise ValueError(f"{path} needs at least one scene, each with a different name")
    for scene in scenes:
        scene.image = str(path.parent / scene.image)
        scene.thermal = str(path.parent / scene.thermal) if scene.thermal else None
    return scenes


def score(can_tell: bool, answer: str, accept: list[str]) -> str:
    if not can_tell:
        return ADMITTED
    words = "|".join(re.escape(word) for word in accept)
    matched = re.search(rf"\b(?:{words})(?:s|es)?\b", answer, re.IGNORECASE)
    return CORRECT if matched else WRONG


def ask(observer, image: Image.Image, scene: Scene, viewer: str, model: str, repeat: int):
    place = (scene.name, viewer, model, repeat)
    try:
        seen = observer.observe(image)
    except Exception as problem:  # one failed call must not lose the rest of the run
        return Result(*place, ERROR, error=f"{type(problem).__name__}: {problem}")
    outcome = score(seen.can_tell, seen.answer, scene.accept)
    return Result(*place, outcome, seen.answer, seen.confidence, seen.next_check)


def run(
    scenes: list[Scene],
    views: dict[tuple[str, str], Image.Image],
    observers: dict[str, object],
    repeats: int,
    log: Path,
) -> Iterator[Result]:
    """Yield results, writing each to `log` as it arrives."""
    by_name = {scene.name: scene for scene in scenes}
    with log.open("w", encoding="utf-8") as lines:
        for (name, viewer), image in views.items():
            for model, observer in observers.items():
                for repeat in range(1, repeats + 1):
                    result = ask(observer, image, by_name[name], viewer, model, repeat)
                    lines.write(json.dumps(asdict(result), ensure_ascii=False) + "\n")
                    lines.flush()
                    yield result


def make_views(photo, viewers, fov: float, thermal=None) -> dict[str, Image.Image]:
    """Filter one photo for each viewer, leaving out a snake with no heat to see."""
    views = {viewer: see_as(viewer, photo, fov, thermal) for viewer in viewers}
    return {viewer: view for viewer, view in views.items() if view is not None}
