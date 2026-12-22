"""Write a single HTML page that shows each view next to each model's answer."""

from collections import Counter
from html import escape

from .experiment import OUTCOMES, Result

STYLE = """
body{font:16px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:1200px;padding:0 1rem;
color:#1c1c1c;background:#fff}
table{border-collapse:collapse;margin:1rem 0 2.5rem}
th,td{border:1px solid #ccc;padding:.6rem;text-align:left;vertical-align:top}
img{width:260px;max-width:none;display:block}
.scroll{overflow-x:auto}
.outcome{font-weight:600}
.correct{color:#176b32}.admitted{color:#1d55a5}.wrong{color:#b3261e}.error{color:#666}
"""


def describe(result: Result) -> str:
    label = f'<span class="outcome {result.outcome}">{result.outcome}</span>'
    if result.error:
        return f"<p>{label}<br>{escape(result.error)}</p>"
    return (
        f"<p>{label}, {result.confidence}% sure<br>{escape(result.answer)}<br>"
        f"<small>Next: {escape(result.next_check)}</small></p>"
    )


def render(results: list[Result]) -> str:
    # dict.fromkeys keeps first-seen order while removing repeats.
    scenes = list(dict.fromkeys(r.scene for r in results))
    viewers = list(dict.fromkeys(r.viewer for r in results))
    models = list(dict.fromkeys(r.model for r in results))
    counts = Counter((r.model, r.viewer, r.outcome) for r in results)

    summary = "".join(
        f"<tr><td>{escape(model)}</td><td>{viewer}</td>"
        + "".join(f"<td>{counts[model, viewer, outcome]}</td>" for outcome in OUTCOMES)
        + "</tr>"
        for model in models
        for viewer in viewers
    )
    parts = [
        "<h1>Who admits they can't tell?</h1>",
        '<div class="scroll"><table><tr><th>Model</th><th>Viewer</th>'
        + "".join(f"<th>{outcome}</th>" for outcome in OUTCOMES)
        + f"</tr>{summary}</table></div>",
    ]
    for scene in scenes:
        head = "".join(f"<th>{escape(model)}</th>" for model in models)
        rows = ""
        for viewer in viewers:
            here = [r for r in results if (r.scene, r.viewer) == (scene, viewer)]
            if not here:
                continue
            cells = "".join(
                f"<td>{''.join(describe(r) for r in here if r.model == model)}</td>"
                for model in models
            )
            image = f'<img src="views/{scene}-{viewer}.png" alt="{scene} as seen by {viewer}">'
            rows += f"<tr><td>{viewer}{image}</td>{cells}</tr>"
        parts.append(
            f'<h2>{escape(scene)}</h2><div class="scroll"><table>'
            f"<tr><th>View</th>{head}</tr>{rows}</table></div>"
        )
    return (
        '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width">'
        f"<title>Umwelt report</title><style>{STYLE}</style></head>"
        f"<body>{''.join(parts)}</body></html>"
    )
