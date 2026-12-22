"""Filters that keep roughly the information an animal's eye would keep.

Blur and mosaic sizes are set in degrees of visual angle, so they need to know
how wide a view the photo covers (`fov`). All mixing happens in linear light.
"""

from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

MAX_EDGE = 1568  # longest side sent to a model, in pixels
DEFAULT_FOV = 60.0  # degrees across the photo; roughly a phone's main camera

# Red-green colour blindness (deuteranopia), Machado et al. 2009, severity 1.0.
# Dogs also have two cone types, so this human model is a common stand-in.
TWO_CONE = np.array(
    [
        [0.367322, 0.860646, -0.227968],
        [0.280085, 0.672501, 0.047413],
        [-0.011820, 0.042940, 0.968881],
    ]
)

DOG_ACUITY = 8.0  # finest visible stripes, in cycles per degree (humans: ~60)
CAT_ACUITY = 6.0
FLY_FACET = 2.5  # degrees between neighbouring facets
PIT_BLUR = 2.0  # degrees; a soft heat image, about 5 degrees across at half height

VIEWERS = ("human", "dog", "cat", "fly", "snake")


def load_photo(path: str | Path) -> Image.Image:
    """Load upright and downsized. Metadata such as GPS is not carried over."""
    with Image.open(path) as source:
        photo = ImageOps.exif_transpose(source).convert("RGB")
    photo.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
    return Image.fromarray(np.asarray(photo))


def to_linear(image: Image.Image) -> np.ndarray:
    s = np.asarray(image, dtype=np.float32) / 255
    return np.where(s <= 0.04045, s / 12.92, ((s + 0.055) / 1.055) ** 2.4)


def to_image(linear: np.ndarray) -> Image.Image:
    x = np.clip(linear, 0, 1)
    s = np.where(x <= 0.0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - 0.055)
    return Image.fromarray(np.round(s * 255).astype(np.uint8))


def blur(channels: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian blur of an H x W x C array, with `sigma` in pixels."""
    radius = max(1, int(np.ceil(3 * sigma)))
    offsets = np.arange(-radius, radius + 1)
    kernel = np.exp(-(offsets**2) / (2 * sigma**2))
    kernel /= kernel.sum()
    for axis in (0, 1):
        pad = [(0, 0)] * channels.ndim
        pad[axis] = (radius, radius)
        padded = np.pad(channels, pad, mode="edge")
        channels = np.apply_along_axis(np.convolve, axis, padded, kernel, mode="valid")
    return channels


def acuity_sigma(cycles_per_degree: float, pixels_per_degree: float) -> float:
    """Blur (in pixels) that leaves 10% contrast at the eye's finest detail."""
    return np.sqrt(np.log(10) / 2) / (np.pi * cycles_per_degree) * pixels_per_degree


def dog(photo: Image.Image, fov: float = DEFAULT_FOV) -> Image.Image:
    seen = to_linear(photo) @ TWO_CONE.T
    return to_image(blur(seen, acuity_sigma(DOG_ACUITY, photo.width / fov)))


def cat(photo: Image.Image, fov: float = DEFAULT_FOV) -> Image.Image:
    seen = to_linear(photo) @ TWO_CONE.T
    grey = seen @ np.array([0.2126, 0.7152, 0.0722])
    seen = 0.5 * seen + 0.5 * grey[..., None]
    # Lift dim scenes towards ordinary brightness, by at most 6x. Leave bright ones.
    seen = seen * np.clip(0.18 / max(float(grey.mean()), 1e-6), 1, 6)
    return to_image(blur(seen, acuity_sigma(CAT_ACUITY, photo.width / fov)))


def fly(photo: Image.Image, fov: float = DEFAULT_FOV) -> Image.Image:
    """Average the photo inside hexagonal facets."""
    linear = to_linear(photo)
    height, width, _ = linear.shape
    pitch = max(2.0, FLY_FACET * width / fov)
    row_gap = pitch * np.sqrt(3) / 2
    y, x = np.mgrid[0:height, 0:width]

    # The nearest facet centre is always in one of the two closest rows.
    first_row = np.floor(y / row_gap).astype(int)
    best = np.full((height, width), np.inf)
    facet = np.zeros((height, width), dtype=int)
    columns = int(width / pitch) + 3
    for row in (first_row, first_row + 1):
        shift = (row % 2) * pitch / 2
        column = np.round((x - shift) / pitch).astype(int)
        distance = (x - shift - column * pitch) ** 2 + (y - row * row_gap) ** 2
        closer = distance < best
        best[closer] = distance[closer]
        facet[closer] = (row * columns + column + 1)[closer]

    ids = facet.ravel()
    counts = np.maximum(np.bincount(ids), 1)
    means = [np.bincount(ids, linear[..., c].ravel()) / counts for c in range(3)]
    return to_image(np.stack([mean[facet] for mean in means], axis=-1))


def snake(photo: Image.Image, thermal: Image.Image, fov: float = DEFAULT_FOV) -> Image.Image:
    """Tint the photo by a blurred heat map. In `thermal`, brighter means hotter."""
    heat = thermal.convert("L").resize(photo.size, Image.Resampling.BILINEAR)
    warmth = np.asarray(heat, dtype=np.float32)[..., None] / 255
    warmth = np.clip(blur(warmth, PIT_BLUR * photo.width / fov), 0, 1)
    glow = np.array([1.0, 0.25, 0.02])
    return to_image(to_linear(photo) * (1 - 0.7 * warmth) + glow * 0.7 * warmth)


def see_as(
    viewer: str,
    photo: Image.Image,
    fov: float = DEFAULT_FOV,
    thermal: Image.Image | None = None,
) -> Image.Image | None:
    """Return the viewer's version, or None for a snake with no thermal image."""
    if viewer == "human":
        return photo
    if viewer == "snake":
        return snake(photo, thermal, fov) if thermal else None
    return {"dog": dog, "cat": cat, "fly": fly}[viewer](photo, fov)
