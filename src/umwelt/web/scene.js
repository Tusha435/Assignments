/* What keeps the page moving: one clock, a meadow on a canvas that adapts to slow
   machines, a line to drag across a picture, and rows of eyes to choose from. */
(function () {
  "use strict";
  const U = (window.Umwelt = window.Umwelt || {});
  const less = matchMedia("(prefers-reduced-motion: reduce)");

  U.calm = () => less.matches;
  /** Move a value towards a goal at a steady rate, however long the last frame took. */
  U.ease = (from, to, elapsed, time) => from + (to - from) * (1 - Math.exp(-elapsed / time));

  const parts = [];
  let last = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    const elapsed = now - last;
    if (elapsed < 9.5) return; // on fast screens, every other frame is plenty
    last = now;
    for (const part of parts) part(Math.min(elapsed, 2000), now);
  }
  U.everyFrame = (part) => {
    if (!parts.length) requestAnimationFrame(tick);
    parts.push(part);
  };

  /** Call `change(true or false)` as an element comes on and off screen. */
  U.onScreen = (element, change) =>
    new IntersectionObserver((seen) => change(seen[seen.length - 1].isIntersecting), { rootMargin: "80px" }).observe(element);

  const MOST_PIXELS = 1.8e6;

  U.Scene = class {
    /** `layout(aspect)` returns what Meadow.layout needs. */
    constructor(canvas, layout, { hour = 0, blades = 38000 } = {}) {
      Object.assign(this, { canvas, layout, hour, blades });
      this.strips = [["human", 0, 1]];
      this.sway = [0, 0];
      this.time = 40;
      this.speed = 1;
      this.scale = 1; // sharpness, lowered on slow machines
      this.still = false; // then movement goes too
      this.changed = true;
      this.frames = 0; // since it came on screen
      this.recent = [];
      if (!this.start()) return;
      canvas.style.visibility = "hidden"; // black until the first picture is drawn
      canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); this.meadow = null; });
      canvas.addEventListener("webglcontextrestored", () => this.start());
      new ResizeObserver(() => { this.changed = true; }).observe(canvas);
      U.onScreen(canvas, (on) => { this.visible = on; this.changed = true; this.frames = 0; this.recent = []; });
      U.everyFrame((elapsed) => this.step(elapsed));
    }

    start() {
      const gl = U.context(this.canvas);
      if (!gl) return false;
      this.meadow = new U.Meadow(gl, { blades: this.blades });
      this.eyes = new U.Eyes(gl);
      this.aspect = 0;
      this.changed = true;
      return true;
    }

    step(elapsed) {
      if (!this.visible || !this.meadow) return;
      const resting = this.still || U.calm();
      if (resting && !this.changed) return;
      this.changed = false;
      if (!resting) {
        this.time += (elapsed / 1000) * this.speed;
        this.pace(elapsed);
      }
      const { clientWidth, clientHeight } = this.canvas;
      if (!clientWidth || !clientHeight) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const fit = Math.min(1, Math.sqrt(MOST_PIXELS / (clientWidth * clientHeight * ratio * ratio)));
      this.paint(Math.round(clientWidth * ratio * fit * this.scale), Math.round(clientHeight * ratio * fit * this.scale), this.strips);
    }

    /** See whether the machine is keeping up. Starting is slow everywhere, so the first
        few frames don't count, and one hiccup among many doesn't either. */
    pace(elapsed) {
      if (U.steady || ++this.frames <= 4) return;
      this.recent.push(elapsed);
      if (this.recent.length < 3 || this.recent.reduce((a, b) => a + b) < 600) return;
      const usual = this.recent.sort((a, b) => a - b)[this.recent.length >> 1];
      this.recent = [];
      if (usual > 90 && (usual > 250 || this.scale === 0.5)) this.still = true;
      if (usual > 26) this.scale = Math.max(0.5, this.scale * Math.max(0.6, 18 / usual));
    }

    paint(width, height, strips) {
      const { canvas, meadow } = this;
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      this.arrange(width / height);
      meadow.hour = this.hour;
      this.eyes.draw(meadow.draw(width, height, this.time, this.sway), strips);
      canvas.style.visibility = "";
    }

    /** Lay the meadow out for a picture of this shape, unless it already is. */
    arrange(aspect) {
      if (this.aspect && Math.abs(aspect / this.aspect - 1) < 0.01) return;
      this.aspect = aspect;
      this.meadow.layout({ aspect, ...this.layout(aspect) });
    }

    /** Forget the layout, for new hiding places. */
    rearrange() {
      this.aspect = 0;
      this.changed = true;
    }

    /** A picture of the whole scene through one eye, as a file. */
    capture(eye, width = 1200) {
      const { clientWidth, clientHeight } = this.canvas;
      this.paint(width, Math.round((width * clientHeight) / clientWidth), [[eye, 0, 1]]);
      const file = new Promise((done) => this.canvas.toBlob(done, "image/jpeg", 0.93));
      this.changed = true;
      return file;
    }
  };

  /** A line that can be dragged across a picture, or moved with the arrow keys. */
  U.Divider = class {
    constructor(box, move) {
      this.box = box;
      this.move = move;
      this.line = box.querySelector(".divider");
      this.active = false;
      let held = null;
      const to = (event) => {
        const { left, width } = box.getBoundingClientRect();
        this.move(Math.min(1, Math.max(0, (event.clientX - left) / width)));
      };
      box.addEventListener("pointerdown", (event) => {
        if (!this.active || event.button) return;
        held = event.pointerId;
        box.setPointerCapture(held);
        to(event);
      });
      box.addEventListener("pointermove", (event) => { if (event.pointerId === held) to(event); });
      for (const end of ["pointerup", "pointercancel"]) box.addEventListener(end, () => { held = null; });
      this.line.addEventListener("keydown", (event) => {
        const step = { ArrowLeft: -0.02, ArrowDown: -0.02, ArrowRight: 0.02, ArrowUp: 0.02, PageDown: -0.1, PageUp: 0.1, Home: -1, End: 1 }[event.key];
        if (!step) return;
        event.preventDefault();
        this.move(Math.min(1, Math.max(0, this.at + step)));
      });
    }

    show(on) {
      this.active = on;
      this.line.hidden = !on;
      this.box.classList.toggle("compare", on);
    }

    place(at) {
      if (at === this.at) return;
      this.at = at;
      this.line.style.left = `${at * 100}%`;
      // On a round picture the line is only as long as the circle is tall there.
      this.line.style.setProperty("--cut", `${this.round ? 50 - Math.sqrt(0.25 - (at - 0.5) ** 2) * 100 : 0}%`);
      this.line.setAttribute("aria-valuenow", Math.round(at * 100));
    }
  };

  /* ---------- eyes that follow the pointer ---------- */

  const NAMES = { human: "Human", dog: "Dog", cat: "Cat", fly: "Fly", bee: "Bee", snake: "Snake" };
  U.NAMES = NAMES;

  const pointer = { x: innerWidth / 2, y: 0, moved: -1e9 };
  addEventListener("pointermove", (event) => Object.assign(pointer, { x: event.clientX, y: event.clientY, moved: performance.now() }), { passive: true });
  addEventListener("pointerdown", (event) => Object.assign(pointer, { x: event.clientX, y: event.clientY, moved: performance.now() }), { passive: true });
  U.pointer = pointer;

  /** Keep an eyeball looking about. `wide` returns how far its pupil should open. */
  U.watch = function (canvas, kind, wide = () => 0.3) {
    const eye = new U.Eyeball(canvas, kind);
    let visible = false, glance = [0, 0], until = 0, drawn = 0;
    U.onScreen(canvas, (on) => { visible = on; });
    U.everyFrame((elapsed, now) => {
      if (!visible || !canvas.clientWidth) return;
      if (U.calm()) {
        const size = canvas.clientWidth * devicePixelRatio, open = wide();
        if (drawn === size + open) return;
        drawn = size + open;
        eye.wide = open;
        return eye.draw();
      }
      if (now - pointer.moved < 5000) {
        const box = canvas.getBoundingClientRect();
        const dx = pointer.x - box.left - box.width / 2, dy = pointer.y - box.top - box.height / 2;
        const far = Math.hypot(dx, dy), pull = Math.min(1, far / 260) / (far || 1);
        glance = [dx * pull, dy * pull];
      } else if (now > until) { // nobody is moving, so look around
        until = now + 900 + Math.random() * 2600;
        glance = [Math.random() * 1.6 - 0.8, Math.random() * 1.1 - 0.7];
      }
      eye.update(...glance, wide(), elapsed);
    });
    return eye;
  };

  /** Fill `box` with one button per eye. Returns a function that marks the chosen one. */
  U.eyeButtons = function (box, kinds, choose, wide) {
    const buttons = kinds.map((kind) => {
      const button = document.createElement("button");
      const canvas = document.createElement("canvas");
      const name = document.createElement("span");
      button.type = "button";
      button.dataset.eye = kind;
      name.textContent = NAMES[kind];
      button.append(canvas, name);
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => choose(kind));
      box.append(button);
      U.watch(canvas, kind, wide);
      return button;
    });
    return (chosen) => buttons.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.eye === chosen)));
  };
})();
