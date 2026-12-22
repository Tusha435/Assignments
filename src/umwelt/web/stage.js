/* The first screen: one meadow, six strips, and the page's own colours seen the same way. */
(function () {
  "use strict";
  const U = (window.Umwelt = window.Umwelt || {});
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;

  const ABOUT = {
    human: "Three kinds of colour cell make the poppies burst out of the grass. A bullseye on the yellow flowers and the warmth of a mouse are right in front of you, and you can’t see either.",
    dog: "Two kinds of colour cell, so red and green collapse into one dull yellow. The ball hasn’t moved. Drag the edge across it and watch it go. Blue survives, so the cornflowers are easy.",
    cat: "Like a dog’s colours, but fainter and softer. The trade is light: a cat needs about a sixth of what you do. Slide the day into night and see who can still find the path.",
    fly: "About 4,000 lenses an eye, and each is good for a single dot. But a fly takes in roughly four times as many pictures a second as you do, so for you the wind just slowed down.",
    bee: "Red is lost, but ultraviolet isn’t. It is drawn here as blue, so the poppies glow with it, and the yellow flowers turn out to wear a bullseye that says land here.",
    snake: "A pit viper has eyes, plus a pair of pits that feel warmth from a distance. The mouse can hide its colour in the grass. It can’t hide its heat, least of all at night.",
  };
  const LOOK = {
    human: "as you see it", dog: "in yellows and blues, with the reds gone", cat: "soft and faded, but brighter at night",
    fly: "as a coarse mosaic", bee: "in false colour, with ultraviolet as blue", snake: "with warm things glowing orange",
  };

  /* ---------- the page's own colours, through the same eyes ---------- */

  const BANDS = ["paper", "butter", "poppy"]; // the dusk band stays dark for everyone
  const probe = document.createElement("i");
  probe.hidden = true;
  document.body.append(probe);

  function read(name) {
    probe.style.color = `var(--true-${name})`;
    const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
    return [r / 255, g / 255, b / 255].map(U.toLinear);
  }
  const css = (linear) => `rgb(${linear.map((x) => Math.round(U.toScreen(x) * 255)).join(" ")})`;
  const light = (linear) => linear.reduce((sum, x, i) => sum + Math.min(1, Math.max(0, x)) * U.LUMA[i], 0);
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

  function tint(eye) {
    for (const band of BANDS) {
      for (const name of [band, `on-${band}`]) root.style.removeProperty(`--${name}`);
      if (eye === "human") continue;
      const color = read(band);
      const ground = U.seeColor(eye, color, 0.4 * Math.max(...color)); // a dark surface is dark in ultraviolet too
      const words = [U.seeColor(eye, read(`on-${band}`), 0.02), [1, 1, 1], [0.008, 0.012, 0.005]];
      const best = words.find((w) => contrast(light(w), light(ground)) >= 7)
        || words.sort((a, b) => contrast(light(b), light(ground)) - contrast(light(a), light(ground)))[0];
      root.style.setProperty(`--${band}`, css(ground));
      root.style.setProperty(`--on-${band}`, css(best));
    }
  }

  /* ---------- the meadow ---------- */

  const box = $("stage");
  const canvas = box.querySelector("canvas");
  const small = innerWidth < 600;
  const scene = new U.Scene(canvas, () => ({
    letters: "UMWELT", seed: 7,
    things: { ball: [1 / 6, 0.69], mouse: [5 / 6, 0.74], targets: [[0.7, 0.7], [0.8, 0.6], [0.6, 0.6]] },
  }), { blades: small ? 20000 : 38000 });
  if (!scene.meadow) {
    root.classList.add("flat"); // no WebGL 2: the still picture and the words remain
    U.stage = null;
    return;
  }

  const apart = U.ORDER.map((_, i) => i / 6).concat(1);
  let edges = [0, 1, 1, 1, 1, 1, 1]; // where each strip starts, and the end
  let goal = [...edges];
  let chosen = null;
  let split = 1 / 6;
  let hour = 0;

  const divider = new U.Divider(box, (at) => {
    split = at;
    aim();
    edges = [...goal];
    scene.changed = true;
  });

  function aim() {
    if (!chosen) goal = apart;
    else {
      const k = U.ORDER.indexOf(chosen);
      goal = edges.map((_, i) => (i === 0 ? 0 : i <= k ? split : 1));
    }
  }

  function choose(eye) {
    chosen = eye;
    aim();
    mark(eye);
    tint(eye || "human");
    $("about").textContent = eye ? ABOUT[eye] : intro;
    $("who").textContent = eye ? `${{ human: "You", snake: "Pit viper" }[eye] || U.NAMES[eye]}.` : "";
    $("all").hidden = !eye;
    canvas.setAttribute("aria-label", eye
      ? `The meadow ${LOOK[eye]}.`
      : "A poppy meadow with the word Umwelt standing in it, split into six strips: how a human, a dog, a cat, a fly, a bee and a snake would see it.");
    const compare = Boolean(eye) && eye !== "human";
    divider.show(compare);
    if (compare) {
      $("other").textContent = U.NAMES[eye];
      divider.line.setAttribute("aria-label", `How much of the meadow is seen by you, and how much by the ${U.NAMES[eye].toLowerCase()}`);
    }
    scene.changed = true;
  }

  const intro = $("about").textContent;
  const mark = U.eyeButtons($("stage-eyes"), U.ORDER, choose, () => 0.12 + 0.85 * hour);
  $("all").addEventListener("click", () => {
    choose(null);
    $("stage-eyes").querySelector("button").focus({ preventScroll: true });
  });
  canvas.addEventListener("click", (event) => {
    if (chosen) return;
    const { left, width } = canvas.getBoundingClientRect();
    const at = (event.clientX - left) / width;
    choose(U.ORDER[edges.findIndex((edge, i) => at >= edge && at < edges[i + 1])] || null);
  });
  $("hour").addEventListener("input", (event) => { hour = Number(event.target.value); });
  $("hour").value = 0;

  // The theme can change under us, and then the colours need seeing again.
  const again = () => tint(chosen || "human");
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", again);
  new MutationObserver(again).observe(root, { attributes: true, attributeFilter: ["data-theme"] });

  let wait = 900; // everyone starts with your eyes, then the strips open
  U.everyFrame((elapsed) => {
    if (!scene.visible) return;
    if (wait > 0 && !chosen) {
      wait -= elapsed;
      if (wait <= 0 || U.calm()) { wait = 0; aim(); }
    }
    const jump = U.calm() || scene.still;
    let moving = false;
    edges = edges.map((edge, i) => {
      if (jump || Math.abs(goal[i] - edge) < 0.0005) return goal[i];
      moving = true;
      return U.ease(edge, goal[i], elapsed, 230);
    });
    const light = jump || Math.abs(hour - scene.hour) < 0.002 ? hour : U.ease(scene.hour, hour, elapsed, 160);
    if (light !== scene.hour) scene.changed = true;
    scene.hour = light;
    scene.speed = U.ease(scene.speed, chosen === "fly" ? 0.25 : 1, elapsed, 400);
    const strips = U.ORDER.map((eye, i) => [eye, edges[i], edges[i + 1]]);
    if (moving || String(strips) !== String(scene.strips)) scene.changed = true;
    scene.strips = strips;
    if (chosen) divider.place(edges[1]);
    if (!jump) {
      const past = Math.min(1, Math.max(0, scrollY / box.clientHeight)); // sink into the grass on the way down
      const x = (U.pointer.x / innerWidth - 0.5) * 0.34, y = (0.5 - U.pointer.y / innerHeight) * 0.08 - past * 0.26;
      scene.sway = [U.ease(scene.sway[0], x, elapsed, 500), U.ease(scene.sway[1], y, elapsed, 300)];
    }
  });

  U.stage = { scene, choose };
})();
