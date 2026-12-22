/* Who can answer questions on this page: Claude, when it is open in Claude, or whichever
   models `umwelt serve` was started with. Opened any other way there is nobody to ask. */
(function () {
  "use strict";
  const U = (window.Umwelt = window.Umwelt || {});

  const TIERS = [["quick", "Fast Claude"], ["default", "Everyday Claude"], ["complex", "Strongest Claude"]];
  const PROBLEMS = {
    not_granted: "This page wasn’t allowed to ask Claude. Reload it to choose again.",
    rate_limited: "Too many questions, or your usage limit. Try again later.",
    session_expired: "Your Claude session ended. Sign in, then ask again.",
    refused: "Declined to answer.",
    sampling_disabled: "Claude isn’t available for this account.",
  };

  U.Problem = class extends Error {};

  /** Models wrap JSON in words or code fences, so take the outermost braces. */
  U.readJson = function (text) {
    try {
      const value = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
      if (value && typeof value === "object") return value;
    } catch { /* reported below */ }
    throw new U.Problem("The answer came back garbled.");
  };

  async function claudeModels() {
    const sample = await window.claude?.use("sample");
    if (!sample) return [];
    const limits = await sample.limits().catch(() => null);
    if (!limits?.images) return [];
    return TIERS.map(([tier, name]) => ({
      id: tier, name,
      async ask(prompt, image, signal) {
        try {
          const { text, modelTierApplied } = await sample(prompt, { images: image, modelTier: tier, signal, cache: false });
          // Some plans lack a model, and the platform then answers with another one.
          const stoodIn = modelTierApplied && modelTierApplied !== tier && TIERS.find(([t]) => t === modelTierApplied);
          return { reply: U.readJson(text), answeredBy: stoodIn ? stoodIn[1] : null };
        } catch (problem) {
          if (problem instanceof U.Problem) throw problem;
          throw new U.Problem(PROBLEMS[problem?.code] || "No answer came back. Try again.");
        }
      },
    }));
  }

  async function localModels() {
    if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return [];
    const found = await fetch("api/models");
    if (!found.ok) return [];
    return (await found.json()).models.map((name) => ({
      id: name, name: name.replace(/^\w+:/, ""),
      async ask(prompt, image, signal) {
        const data = await new Promise((done, fail) => {
          const reader = new FileReader();
          reader.onload = () => done(reader.result.split(",")[1]);
          reader.onerror = fail;
          reader.readAsDataURL(image);
        });
        const response = await fetch("api/ask", {
          method: "POST", signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: name, prompt, image: data }),
        }).catch(() => { throw new U.Problem("The local server didn’t answer."); });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new U.Problem(body.error || "The local server had a problem.");
        return { reply: U.readJson(body.text), answeredBy: null };
      },
    }));
  }

  /** Resolves to a list of { id, name, ask(prompt, image, signal) }, empty if there is nobody. */
  U.models = Promise.any(
    [claudeModels, localModels].map(async (find) => {
      const models = await find();
      return models.length ? models : Promise.reject(new Error("nobody here"));
    }),
  ).catch(() => []);
})();
