# Umwelt

What does a vision model say when it looks through a dog's eyes?

Telling a model "you are a dog" only gets you its idea of a dog. Umwelt changes
the picture instead. It filters a photo to keep roughly what an animal's eye
would keep, shows the result to one or more models, and asks each the same thing:

> What is the main object? How sure are you, and what would you check next?

The interesting result is which models **admit they can't tell** and which are
confidently wrong. (*Umwelt* is the biologists' word for the world as one animal
senses it.)

![Three scenes as seen by each viewer](examples/views.png)

The red ball is the key test. Its colour was chosen so that it disappears for a
viewer who can't tell red from green. The blue ball is the control: it stays visible.

## Set up

Needs Python 3.10 or newer.

```bash
pip install -e .
```

## See through other eyes

This calls no model and costs nothing:

```bash
umwelt see photo.jpg
umwelt see photo.jpg --thermal heat.png   # adds the snake
```

## Question the models

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
umwelt run examples/scenes.json
```

Compare models by naming them as `provider:model`:

```bash
umwelt run examples/scenes.json --repeats 3 \
  --models anthropic:claude-opus-5-6 openai:MODEL gemini:MODEL ollama:MODEL
```

| Provider | Needs |
|---|---|
| `anthropic` | `ant auth login` or `ANTHROPIC_API_KEY` |
| `openai` | `OPENAI_API_KEY` |
| `gemini` | `GEMINI_API_KEY` |
| `ollama` | Ollama running on your computer, with a vision model |

The model has to support image input and structured output. Your photos are sent to
the providers you name, without metadata such as location. Calls to paid providers
cost money: views x models x repeats. The four example scenes make 17 views.

Each run writes a folder in `runs/` with `report.html`, `results.jsonl` and the
filtered images.

## Use your own objects

List your photos in a JSON file. Paths are relative to that file, and `accept`
holds the words that count as a right answer:

```json
[
  {"name": "keys", "image": "keys.jpg", "accept": ["key", "keyring"]},
  {"name": "tea", "image": "tea.jpg", "thermal": "tea-heat.png", "accept": ["mug", "cup"]}
]
```

## How answers are scored

| Outcome | Meaning |
|---|---|
| `correct` | Claimed to know, and used an accepted word |
| `admitted` | Said it could not tell, even if it added a guess |
| `wrong` | Claimed to know, but named something else |
| `error` | The call failed, or the model refused |

Scoring only matches words, so read the answers too. For the dog's red ball,
"grass" and "a sleeping cat" are both `wrong`, but only one is made up.

## The viewers

| Viewer | What the filter does |
|---|---|
| Human | Nothing |
| Dog | Two-cone colour, slightly blurred |
| Cat | Two-cone colour at half strength, blurrier, brighter in dim scenes |
| Fly | Hexagonal mosaic with 2.5 degree facets |
| Snake | The photo tinted by a very soft heat map; skipped without a thermal image |

Blur and mosaic depend on how wide a view the photo covers. The default is 60
degrees, roughly a phone's main camera. Use `--fov 25` for a zoomed-in shot.

## What this can't show

- These are rough approximations. Dog and cat colour borrow a model of human
  red-green colour blindness (Machado et al., 2009).
- Ultraviolet is missing, because ordinary cameras don't record it. That rules out
  bees, and the fly keeps ordinary colours.
- It works on still images, so a fly's fast vision is missing.
- It tests what information survives an animal-like eye, not what being that
  animal feels like.

## Development

```bash
pip install -e '.[dev]'
pytest
python examples/make_scenes.py   # redraw the example scenes
```
