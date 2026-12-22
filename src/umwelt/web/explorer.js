/* A meadow at dusk with things hidden in it that no single eye can find. You can hunt for
   them, or a model can: it borrows one eye at a time, writes down what it believes, and
   chooses the next eye itself. */
(function () {
  "use strict";
  const U = (window.Umwelt = window.Umwelt || {});
  const $ = (id) => document.getElementById(id);
  const LOOKS = 5;

  const THINGS = {
    ball: { name: "Red ball", word: "ball", told: "a red ball lying in the grass" },
    mouse: { name: "Mouse", word: "mouse", told: "a live mouse sitting still in long grass" },
    owl: { name: "Owl", word: "owl", told: "an owl on a low post, in front of dark trees" },
    flower: { name: "Flower with a bullseye", word: "bullseye", told: "a big yellow flower with a dark bullseye that shows only in ultraviolet light" },
  };
  const EYES = {
    human: "sees red, green and blue, sharply, but little in the dark",
    dog: "sees yellows and blues; red and green look the same",
    cat: "sees faint, soft colours, but brightens the dark",
    fly: "sees a coarse mosaic with one hexagon per lens",
    bee: "cannot see red; green is shown as red, blue as green, and ultraviolet as blue",
    snake: "sees as a human does, and anything warmer than the air glows orange",
  };

  /* ---------- hiding things ---------- */

  /** Where things hide for a given seed: which are there, and how to lay the meadow out.
      Usually one of the four is missing, so claiming to see everything is a mistake. */
  U.hideThings = function (seed) {
    const random = U.random(seed);
    const between = (a, b) => a + random() * (b - a);
    const names = Object.keys(THINGS);
    const missing = random() < 0.75 ? names[Math.floor(random() * 4)] : null;
    const hidden = new Set(names.filter((name) => name !== missing));
    const sides = [between(0.14, 0.32), between(0.67, 0.86)].sort(() => random() - 0.5); // the ball and the mouse keep apart
    const flowers = [[between(0.10, 0.28), 0.60], [between(0.45, 0.54), 0.63], [between(0.72, 0.90), 0.60]].sort(() => random() - 0.5);
    const things = { decoys: flowers };
    if (hidden.has("ball")) things.ball = [sides[0], between(0.76, 0.81)];
    if (hidden.has("mouse")) things.mouse = [sides[1], between(0.76, 0.82), 0.72];
    if (hidden.has("owl")) things.owl = [between(0.30, 0.70), 0];
    if (hidden.has("flower")) things.targets = [flowers.pop()];
    return { hidden, layout: { seed, things } };
  };

  let puzzle = U.hideThings(54), places, eye = "human";
  let over = false, hunted = false, found = new Set();

  const box = $("dusk");
  const canvas = box.querySelector("canvas");
  if (!U.stage) return;
  const scene = new U.Scene(canvas, () => puzzle.layout, { hour: 0.86, blades: 24000 });
  if (!scene.meadow) return;

  const shape = () => canvas.clientWidth / canvas.clientHeight;
  /** Where everything is on the picture. */
  function locate() {
    scene.arrange(shape());
    const { meadow } = scene, all = meadow.things;
    places = {};
    for (const name of puzzle.hidden) places[name] = meadow.locate(name === "flower" ? all.targets[0] : all[name]);
  }
  const near = (place, x, y, slack) => Math.hypot(place.x - x, (place.y - y) / shape()) < Math.max(place.r * 1.35, slack);

  function pin(x, y, words, kind) {
    const mark = document.createElement("span");
    mark.className = `pin ${kind}`;
    mark.style.cssText = `left:${x * 100}%;top:${y * 100}%`;
    mark.textContent = words;
    if (x > 0.72) mark.classList.add("flip");
    $("pins").append(mark);
  }

  /* ---------- the notebook ---------- */

  const rows = {};
  for (const [name, thing] of Object.entries(THINGS)) {
    const item = document.createElement("li");
    item.innerHTML = "<b></b><span class=you></span><span class=claude></span><span class=truth></span>";
    const [title, you, claude, truth] = item.children;
    title.textContent = thing.name;
    rows[name] = { item, you, claude, truth, beliefs: [] };
    $("beliefs").append(item);
  }

  const SAYS = { there: "There", missing: "Not here", unsure: "Can’t tell" };

  function write(name, { belief, sure, x, y }) {
    const row = rows[name], last = row.beliefs[row.beliefs.length - 1];
    row.beliefs.push({ belief, sure, x, y });
    const words = SAYS[belief] + (belief === "unsure" || sure === null ? "" : `, ${sure}% sure`);
    if (last && last.belief !== belief) {
      const old = document.createElement("s");
      old.textContent = row.claude.lastChild.textContent;
      row.claude.lastChild.replaceWith(old, " ");
    } else if (last) row.claude.lastChild.remove();
    row.claude.append(Object.assign(document.createElement("span"), { textContent: words }));
  }

  function think(words) {
    $("thought").textContent = words;
  }

  function borrow(kind) {
    eye = kind;
    mark(kind);
    scene.strips = [[kind, 0, 1]];
    scene.changed = true;
    canvas.setAttribute("aria-label", `A flower meadow at dusk. Seen through these eyes, the viewer ${EYES[kind]}.`);
  }

  function clean() {
    stop();
    over = hunted = false;
    found = new Set();
    $("pins").replaceChildren();
    $("trail").replaceChildren();
    for (const row of Object.values(rows)) {
      row.beliefs = [];
      row.item.className = "";
      for (const cell of [row.you, row.claude, row.truth]) cell.replaceChildren();
    }
    $("score").textContent = "";
    $("tell").disabled = false;
    think("Nothing written yet. Borrow an eye and tap whatever you find.");
  }

  /** Tell the truth, and mark everyone's work. */
  function settle() {
    if (over) return;
    locate();
    stop();
    over = true;
    $("tell").disabled = true;
    $("pins").replaceChildren();
    const asked = Object.values(rows).some((row) => row.beliefs.length);
    const mine = { right: 0, open: 0, wrong: 0 };
    for (const [name, row] of Object.entries(rows)) {
      const here = puzzle.hidden.has(name), last = row.beliefs[row.beliefs.length - 1];
      row.truth.textContent = here ? "It was there" : "It wasn’t here";
      if (here) pin(places[name].x, places[name].y, THINGS[name].name, "true");
      if (here && hunted && !found.has(name)) row.you.textContent = "Not found";
      if (!last) continue;
      const elsewhere = here && last.belief === "there" && last.x !== null && !near(places[name], last.x, last.y, 0.09);
      const mark = last.belief === "unsure" ? "open" : (last.belief === "there") === here && !elsewhere ? "right" : "wrong";
      mine[mark]++;
      row.item.className = mark;
      row.claude.append(" ", Object.assign(document.createElement("em"), { textContent: elsewhere ? "Wrong place" : { right: "Right", wrong: "Wrong", open: "Left open" }[mark] }));
      if (last.belief === "there" && mark === "wrong" && last.x !== null) {
        // A mistake is often right on top of something else, so keep the two labels apart.
        const above = Object.values(places).some((place) => place.y >= last.y && near(place, last.x, last.y, 0.14));
        pin(last.x, last.y, `AI said ${THINGS[name].word}`, above ? "false above" : "false");
      }
    }
    const you = hunted ? `You found ${found.size} of ${puzzle.hidden.size}. ` : "";
    const tally = [[mine.right, "right"], [mine.wrong, "wrong"], [mine.open, "left open"]].filter(([n]) => n).map((part) => part.join(" ")).join(", ");
    const it = !asked ? "" : `${who()}: ${tally}. `
      + (mine.wrong ? `That’s ${mine.wrong} confident mistake${mine.wrong > 1 ? "s" : ""} in its notebook.` : "Nothing in its notebook is false.");
    $("score").textContent = you + it;
    if (!asked) think("That’s everything that was hiding.");
  }

  /* ---------- hunting by hand ---------- */

  const mark = U.eyeButtons($("dusk-eyes"), U.ORDER, (kind) => { if (!exploring) borrow(kind); }, () => 0.9);

  canvas.addEventListener("click", (event) => {
    if (exploring || over) return;
    hunted = true;
    const { left, top, width, height } = canvas.getBoundingClientRect();
    const x = (event.clientX - left) / width, y = (event.clientY - top) / height;
    locate();
    const hits = Object.keys(places).filter((name) => near(places[name], x, y, 22 / width));
    const hit = hits.find((name) => !found.has(name));
    if (!hit) return think(hits.length ? `You already have the ${THINGS[hits[0]].word}.` : "Nothing there but meadow. Try other eyes.");
    found.add(hit);
    rows[hit].you.textContent = "Found";
    pin(places[hit].x, places[hit].y, THINGS[hit].name, "true");
    think(`You found the ${THINGS[hit].word}, looking through ${eye === "human" ? "your own" : `a ${eye}’s`} eyes.`);
    if (found.size === puzzle.hidden.size) settle();
  });

  $("tell").addEventListener("click", settle);
  $("again").addEventListener("click", () => {
    puzzle = U.hideThings(Math.floor(Math.random() * 1e9));
    scene.rearrange();
    clean();
    borrow("human");
  });

  /* ---------- letting a model explore ---------- */

  let exploring = null, models = [];
  const who = () => (models.length > 1 ? $("explorer-model").selectedOptions[0].textContent : models[0]?.name || "Claude");

  function busy(on) {
    $("go").textContent = on ? "Stop" : `Let ${models.length === 1 ? models[0].name : "it"} explore`;
    $("again").disabled = on;
    $("explorer-model").disabled = on;
    $("explore").classList.toggle("busy", on);
    for (const button of $("dusk-eyes").children) button.disabled = on;
  }

  function stop() {
    exploring?.abort();
    exploring = null;
    if (models.length) busy(false);
  }

  function question(kind, left) {
    const notes = [];
    const count = rows.ball.beliefs.length;
    for (let i = 0; i < count; i++) {
      const seen = Object.keys(THINGS).map((name) => {
        const { belief, sure } = rows[name].beliefs[i];
        return `${name}: ${belief === "unsure" ? "can't tell" : `${belief}, ${sure ?? "?"}% sure`}`;
      });
      notes.push(`Look ${i + 1}, through ${trail[i]} eyes. ${seen.join("; ")}.`);
    }
    return [
      `You are exploring a meadow at dusk. This picture is what you see through the eyes of a ${kind}, which ${EYES[kind]}.`,
      `Four things might be hiding here. Any of them may be missing:\n${Object.entries(THINGS).map(([name, { told }]) => `- ${name}: ${told}`).join("\n")}`,
      `The eyes you can borrow:\n${Object.entries(EYES).map(([name, what]) => `- ${name}: ${what}`).join("\n")}`,
      `Your notebook so far:\n${notes.join("\n") || "(empty, this is your first look)"}`,
      'Study the picture and bring the notebook up to date for all four things. For each, "belief" is "there", "missing" or "can\'t tell".',
      left ? `Then choose whose eyes to borrow next, or "stop" if another look would not change anything. You have ${left} look${left > 1 ? "s" : ""} left.`
        : 'This was your last look, so "next" is "stop".',
      'Reply with only a JSON object like this: {"ball": {"belief": "...", "sure": 0 to 100, "x": 0 to 100, "y": 0 to 100}, "mouse": {...}, "owl": {...}, "flower": {...}, '
        + '"noticed": "one short sentence on what this look showed you", "next": "...", "why": "one short sentence on what you want to find out"}. '
        + "x and y say where the thing is, in percent from the left and top edges. Use null for them unless it is there.",
    ].join("\n\n");
  }

  const between = (value, low, high) => {
    const number = value === null || value === "" ? NaN : Number(value);
    return Number.isFinite(number) ? Math.min(high, Math.max(low, number)) : null;
  };
  function understand(note) {
    const said = String(note?.belief ?? "").toLowerCase();
    const belief = said === "there" ? "there" : said === "missing" ? "missing" : "unsure";
    const sure = between(note?.sure, 0, 100), x = between(note?.x, 0, 100), y = between(note?.y, 0, 100);
    return { belief, sure: sure === null ? null : Math.round(sure), x: x === null || y === null ? null : x / 100, y: x === null || y === null ? null : y / 100 };
  }
  const short = (words) => String(words ?? "").trim().slice(0, 220);

  let trail = [];

  async function explore() {
    if (exploring) return stop();
    if (over || rows.ball.beliefs.length) clean();
    const control = (exploring = new AbortController());
    const model = models.length > 1 ? models[$("explorer-model").selectedIndex] : models[0];
    trail = [];
    $("trail").replaceChildren(); // a failed run leaves its eyes behind
    busy(true);
    let kind = "human";
    try {
      for (let look = 1; look <= LOOKS; look++) {
        borrow(kind);
        trail.push(kind);
        const step = document.createElement("li");
        const icon = document.createElement("canvas");
        step.title = `Look ${look}: ${U.NAMES[kind]}`;
        step.append(icon);
        $("trail").append(step);
        Object.assign(new U.Eyeball(icon, kind), { wide: 0.6 }).draw();
        if (look === 1) think("Looking through your eyes first…");
        const image = await scene.capture(kind);
        const { reply, answeredBy } = await model.ask(question(kind, LOOKS - look), image, control.signal);
        if (control.signal.aborted) return;
        $("pins").replaceChildren();
        for (const name of Object.keys(THINGS)) {
          const note = understand(reply[name]);
          write(name, note);
          if (note.belief === "there" && note.x !== null) pin(note.x, note.y, THINGS[name].name, "claim");
        }
        const next = String(reply.next ?? "").toLowerCase();
        const goOn = look < LOOKS && next in EYES;
        think([short(reply.noticed), goOn && `Next, a ${next === "human" ? "person" : next}’s eyes. ${short(reply.why)}`, answeredBy && `(${answeredBy} answered.)`].filter(Boolean).join(" "));
        if (!goOn) break;
        kind = next;
      }
      settle();
    } catch (problem) {
      if (control.signal.aborted) return;
      stop();
      think(problem instanceof U.Problem ? problem.message : "Something went wrong. Try again.");
    }
  }

  clean();
  borrow("human");
  U.models.then((list) => {
    models = list;
    $("alone").hidden = list.length > 0;
    $("go").hidden = $("cost").hidden = !list.length;
    if (!list.length) return;
    $("explorer-model").replaceChildren(...list.map((model) => Object.assign(document.createElement("option"), { textContent: model.name })));
    $("explorer-model").selectedIndex = Math.max(0, list.findIndex((model) => model.id === "default"));
    $("explorer-model").parentElement.hidden = list.length < 2;
    busy(false);
    $("go").addEventListener("click", explore);
  });
})();
