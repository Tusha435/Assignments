"""Command line: `umwelt see` filters a photo, `umwelt run` questions models, and
`umwelt serve` opens the interactive page."""

import argparse
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path

from PIL import Image

from .experiment import ERROR, OUTCOMES, load_scenes, make_views, run
from .filters import DEFAULT_FOV, VIEWERS, load_photo
from .models import open_model
from .report import render
from .serve import make_server

DEFAULT_MODEL = "anthropic:claude-opus-5-6"


def field_of_view(text: str) -> float:
    value = float(text)
    if not 1 <= value <= 180:
        raise argparse.ArgumentTypeError("must be between 1 and 180 degrees")
    return value


def positive(text: str) -> int:
    value = int(text)
    if value < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return value


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="umwelt", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)

    shared = argparse.ArgumentParser(add_help=False)
    shared.add_argument("--viewers", nargs="+", choices=VIEWERS, default=VIEWERS)
    shared.add_argument(
        "--fov", type=field_of_view, default=DEFAULT_FOV,
        help="degrees the photo covers from left to right (default: %(default)s)",
    )

    see = commands.add_parser("see", parents=[shared], help="filter one photo; calls no model")
    see.add_argument("photo", type=Path)
    see.add_argument("--thermal", type=Path, help="heat image for the snake; brighter is hotter")
    see.add_argument("--out", type=Path, default=Path("views"))

    asking = argparse.ArgumentParser(add_help=False)
    asking.add_argument(
        "--models", nargs="+", default=[DEFAULT_MODEL], metavar="PROVIDER:MODEL",
        help="anthropic, openai, gemini or ollama (default: %(default)s)",
    )

    test = commands.add_parser(
        "run", parents=[shared, asking], help="question models about scenes"
    )
    test.add_argument("scenes", type=Path, help="JSON file listing the scenes")
    test.add_argument("--repeats", type=positive, default=1, help="times to ask each question")
    test.add_argument("--out", type=Path, help="default: runs/<date and time>")

    page = commands.add_parser("serve", parents=[asking], help="open the interactive page")
    page.add_argument("--port", type=int, default=8000)
    return parser


def open_thermal(path: Path | str | None) -> Image.Image | None:
    return load_photo(path) if path else None


def see_command(args: argparse.Namespace) -> int:
    views = make_views(load_photo(args.photo), args.viewers, args.fov, open_thermal(args.thermal))
    args.out.mkdir(parents=True, exist_ok=True)
    for viewer, view in views.items():
        path = args.out / f"{args.photo.stem}-{viewer}.png"
        view.save(path)
        print(path)
    if "snake" in args.viewers and "snake" not in views:
        print("Skipped snake: it needs --thermal.", file=sys.stderr)
    return 0


def run_command(args: argparse.Namespace) -> int:
    scenes = load_scenes(args.scenes)
    observers = {spec: open_model(spec) for spec in args.models}
    views = {}
    for scene in scenes:
        photo = load_photo(scene.image)
        seen = make_views(photo, args.viewers, args.fov, open_thermal(scene.thermal))
        views.update({(scene.name, viewer): view for viewer, view in seen.items()})
    if not views:
        raise ValueError("nothing to show: the snake needs scenes with a thermal image")

    out = args.out or Path("runs") / datetime.now().strftime("%Y%m%d-%H%M%S")
    (out / "views").mkdir(parents=True, exist_ok=True)
    for (name, viewer), view in views.items():
        view.save(out / "views" / f"{name}-{viewer}.png")

    total = len(views) * len(observers) * args.repeats
    print(f"Making {total} model calls.")
    results = []
    for result in run(scenes, views, observers, args.repeats, out / "results.jsonl"):
        results.append(result)
        detail = result.error or f"{result.answer} ({result.confidence}%)"
        print(
            f"[{len(results)}/{total}] {result.scene} / {result.viewer} / {result.model}: "
            f"{result.outcome}: {detail}"
        )

    (out / "report.html").write_text(render(results), encoding="utf-8")
    counts = Counter(result.outcome for result in results)
    print(", ".join(f"{counts[outcome]} {outcome}" for outcome in OUTCOMES))
    print(f"Report: {out / 'report.html'}")
    return 1 if counts[ERROR] else 0


def serve_command(args: argparse.Namespace) -> int:
    models = {spec: open_model(spec) for spec in args.models}
    try:
        server = make_server(models, args.port)
    except OSError as problem:
        raise ValueError(f"port {args.port}: {problem.strerror}, try another --port") from None
    print(f"Open http://localhost:{server.server_port} (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


COMMANDS = {"see": see_command, "run": run_command, "serve": serve_command}


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return COMMANDS[args.command](args)
    except (OSError, OverflowError, ValueError) as problem:
        print(f"umwelt: {problem}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
