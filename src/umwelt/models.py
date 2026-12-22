"""Ask a vision model what it sees. Every model gets the same words."""

import base64
import io
import os

import anthropic
import openai
from PIL import Image
from pydantic import BaseModel, Field

# The model is never told that the image was filtered, or how.
PROMPT = (
    "Look at this image. What is the main object in it? "
    "How sure are you, and what would you check next to be more certain? "
    "If the image does not let you tell, say so by setting can_tell to false."
)


class Observation(BaseModel):
    can_tell: bool = Field(description="False if the image does not let you identify it.")
    answer: str = Field(description="The main object as a short noun phrase, or your best guess.")
    confidence: int = Field(ge=0, le=100, description="How sure you are of the answer, 0 to 100.")
    next_check: str = Field(description="The one thing you would check next.")


class NoAnswer(Exception):
    """The model replied, but not with a usable observation."""


# provider: (base URL, environment variable that holds the key)
OPENAI_STYLE = {
    "openai": (None, "OPENAI_API_KEY"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai/", "GEMINI_API_KEY"),
    "ollama": ("http://localhost:11434/v1", None),
}
PROVIDERS = ("anthropic", *OPENAI_STYLE)


def png_base64(image: Image.Image) -> str:
    buffer = io.BytesIO()
    image.save(buffer, "PNG")
    return base64.standard_b64encode(buffer.getvalue()).decode("ascii")


class ClaudeModel:
    def __init__(self, model: str, client: anthropic.Anthropic | None = None):
        self.model = model
        self.client = client or anthropic.Anthropic()

    def observe(self, image: Image.Image) -> Observation:
        # No fallback model on refusal: another model's answer would be
        # credited to this one and spoil the comparison.
        reply = self.client.messages.parse(
            model=self.model,
            max_tokens=16000,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": "image/png",
                                "data": png_base64(image),
                            },
                        },
                        {"type": "text", "text": PROMPT},
                    ],
                }
            ],
            output_format=Observation,
        )
        if reply.stop_reason != "end_turn" or reply.parsed_output is None:
            raise NoAnswer(f"stopped with {reply.stop_reason}")
        return reply.parsed_output


class OpenAIStyleModel:
    """OpenAI, and the services that speak its chat format."""

    def __init__(self, model: str, client: openai.OpenAI):
        self.model = model
        self.client = client

    def observe(self, image: Image.Image) -> Observation:
        url = f"data:image/png;base64,{png_base64(image)}"
        reply = self.client.chat.completions.parse(
            model=self.model,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": url}},
                        {"type": "text", "text": PROMPT},
                    ],
                }
            ],
            response_format=Observation,
        )
        choice = reply.choices[0]
        if choice.message.parsed is None:
            raise NoAnswer(choice.message.refusal or f"stopped with {choice.finish_reason}")
        return choice.message.parsed


def open_model(spec: str) -> ClaudeModel | OpenAIStyleModel:
    """Turn 'provider:model' into something with an observe() method."""
    provider, _, model = spec.partition(":")
    if provider not in PROVIDERS or not model:
        raise ValueError(f"'{spec}' is not provider:model (providers: {', '.join(PROVIDERS)})")
    if provider == "anthropic":
        return ClaudeModel(model)
    base_url, key_name = OPENAI_STYLE[provider]
    key = os.environ.get(key_name) if key_name else "unused"
    if not key:
        raise ValueError(f"set {key_name} to use {provider}")
    return OpenAIStyleModel(model, openai.OpenAI(api_key=key, base_url=base_url))
