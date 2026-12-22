"""Draw the example scenes. Run from anywhere: python examples/make_scenes.py"""

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from umwelt.filters import to_image, to_linear

HERE = Path(__file__).parent
SIZE = (960, 720)

GRASS = (70, 115, 40)
RED = (175, 35, 50)  # chosen to match GRASS once red-green difference is gone
BLUE = (40, 80, 200)


def texture(image: Image.Image, seed: int) -> Image.Image:
    """Vary brightness only, so the texture adds no colour or outline clues."""
    noise = np.random.default_rng(seed).uniform(0.7, 1.2, (SIZE[1] // 6, SIZE[0] // 3))
    noise = np.kron(noise, np.ones((6, 3)))
    return to_image(to_linear(image) * noise[..., None])


def lawn(ball: tuple[int, int, int] | None, seed: int) -> Image.Image:
    image = Image.new("RGB", SIZE, GRASS)
    if ball:
        ImageDraw.Draw(image).ellipse((390, 290, 570, 470), fill=ball)
    return texture(image, seed)


def mug(body: str, handle: str, table: str, wall: str) -> Image.Image:
    image = Image.new("RGB", SIZE, wall)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 430, 960, 720), fill=table)
    draw.ellipse((530, 320, 660, 480), outline=handle, width=26)
    draw.rounded_rectangle((380, 270, 580, 540), radius=24, fill=body)
    return image


if __name__ == "__main__":
    lawn(RED, 1).save(HERE / "red-ball.png")
    lawn(BLUE, 2).save(HERE / "blue-ball.png")
    lawn(None, 3).save(HERE / "empty-lawn.png")
    mug("#e9e4da", "#d6d0c4", "#7a5230", "#b9c0c4").save(HERE / "hot-mug.png")
    mug("#ffffff", "#707070", "#202020", "#181818").save(HERE / "hot-mug-thermal.png")
