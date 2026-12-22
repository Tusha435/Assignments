/* Six animal eyes that look where you point. Mammals blink. Snakes, flies and bees
   have no eyelids, so theirs never do. */
(function () {
  "use strict";
  const U = (window.Umwelt = window.Umwelt || {});
  const TAU = Math.PI * 2;

  const path = (d) => new Path2D(d);

  /* Shapes sit in a 100 x 100 box. `upper` and `lower` are the edges of the lids. */
  const EYES = {
    human: {
      upper: [3, 55, 20, 16, 70, 10, 97, 47], lower: [97, 47, 80, 82, 28, 88, 3, 55],
      white: "#f3eee6", rim: "#2a1a14", line: 3.2, iris: 25, colors: ["#8a9a52", "#4d7a63", "#1f3a3c"], inner: "#b98a3c", pupil: [7, 15],
    },
    dog: {
      upper: [5, 56, 20, 8, 74, 6, 95, 46], lower: [95, 46, 84, 90, 26, 96, 5, 56],
      white: "#d9cfc0", rim: "#17100c", line: 6, iris: 34, colors: ["#a5682a", "#6b3b14", "#2d1607"], inner: "#c88a3a", pupil: [11, 21],
    },
    cat: {
      upper: [3, 62, 18, 0, 72, -4, 97, 36], lower: [97, 36, 92, 92, 28, 102, 3, 62],
      white: "#8c9a3e", rim: "#15110c", line: 4.6, iris: 47, colors: ["#d3d95c", "#98ad38", "#4c6420"], inner: "#e8d86a", pupil: [4, 25], slit: 38,
    },
    snake: { round: 43, rim: "#1c130a", line: 3, iris: 43, colors: ["#e8a83a", "#b8641c", "#5a2a0e"], inner: "#f4cf62", pupil: [3.4, 20], slit: 36, scales: true },
    fly: { dome: [44, 48, 0], base: ["#c2402c", "#7d1a1b", "#2f070c"], pitch: 8.4, lines: "rgba(40,4,8,.55)", shine: "rgba(255,190,150,.5)" },
    bee: { dome: [34, 48, 0.16], base: ["#5b4330", "#26180f", "#080504"], pitch: 5.6, lines: "rgba(190,150,100,.20)", shine: "rgba(235,240,255,.55)", hair: true },
  };

  function layer(size, draw) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ink = canvas.getContext("2d");
    ink.scale(size / 100, size / 100);
    draw(ink);
    return canvas;
  }

  function paintIris(ink, eye, random) {
    const r = eye.iris;
    ink.translate(50, 50);
    const base = ink.createRadialGradient(0, 0, r * 0.12, 0, 0, r);
    base.addColorStop(0, eye.colors[0]);
    base.addColorStop(0.62, eye.colors[1]);
    base.addColorStop(1, eye.colors[2]);
    ink.fillStyle = base;
    ink.beginPath();
    ink.arc(0, 0, r, 0, TAU);
    ink.fill();
    ink.save();
    ink.clip();
    for (let i = 0; i < 230; i++) { // fibres
      const turn = random() * TAU, from = r * (0.16 + random() * 0.22), to = r * (0.55 + random() * 0.42);
      const bend = (random() - 0.5) * 0.12;
      ink.strokeStyle = random() < 0.5 ? eye.inner : eye.colors[2];
      ink.globalAlpha = 0.10 + random() * 0.24;
      ink.lineWidth = 0.3 + random() * 0.9;
      ink.beginPath();
      ink.moveTo(Math.cos(turn) * from, Math.sin(turn) * from);
      ink.quadraticCurveTo(Math.cos(turn + bend) * (from + to) * 0.5, Math.sin(turn + bend) * (from + to) * 0.5, Math.cos(turn) * to, Math.sin(turn) * to);
      ink.stroke();
    }
    ink.restore();
    ink.globalAlpha = 1;
    const ring = ink.createRadialGradient(0, 0, r * 0.74, 0, 0, r);
    ring.addColorStop(0, "rgba(0,0,0,0)");
    ring.addColorStop(1, "rgba(8,5,2,.72)");
    ink.fillStyle = ring;
    ink.beginPath();
    ink.arc(0, 0, r, 0, TAU);
    ink.fill();
  }

  function domePath(eye, grow = 0) {
    const p = new Path2D();
    p.ellipse(50, 50, eye.dome[0] + grow, eye.dome[1] + grow, eye.dome[2], 0, TAU);
    return p;
  }

  function paintDome(ink, eye, random) {
    const [rx, ry, tilt] = eye.dome;
    if (eye.hair) {
      ink.lineCap = "round";
      for (let i = 0; i < 110; i++) {
        const turn = random() * TAU, long = 2 + random() * 4;
        const x = Math.cos(turn) * rx, y = Math.sin(turn) * ry;
        const px = 50 + x * Math.cos(tilt) - y * Math.sin(tilt), py = 50 + x * Math.sin(tilt) + y * Math.cos(tilt);
        ink.strokeStyle = random() < 0.6 ? "#d8b06a" : "#8f6a36";
        ink.lineWidth = 0.8;
        ink.beginPath();
        ink.moveTo(px, py);
        ink.lineTo(px + (Math.cos(turn) + (random() - 0.5) * 0.6) * long, py + (Math.sin(turn) + (random() - 0.5) * 0.6) * long);
        ink.stroke();
      }
    }
    ink.save();
    ink.clip(domePath(eye));
    const base = ink.createRadialGradient(36, 30, 4, 50, 52, 54);
    base.addColorStop(0, eye.base[0]);
    base.addColorStop(0.55, eye.base[1]);
    base.addColorStop(1, eye.base[2]);
    ink.fillStyle = base;
    ink.fillRect(0, 0, 100, 100);
    // Facets on a dome crowd together towards its edge.
    const step = eye.pitch / 48;
    for (let row = -14; row <= 14; row++) {
      for (let col = -14; col <= 14; col++) {
        const u = (col + (row & 1) * 0.5) * step, v = row * step * 0.866, far = Math.hypot(u, v);
        if (far > 1.35) continue;
        const squeeze = far < 1e-4 ? 1 : Math.sin(Math.min(far, 1.35) * 1.1) / far / 0.98;
        const x = 50 + u * squeeze * rx, y = 50 + v * squeeze * ry, size = eye.pitch * 0.56 * Math.cos(Math.min(1.3, far * 0.85));
        ink.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * TAU + Math.PI / 6;
          ink.lineTo(x + Math.cos(a) * size, y + Math.sin(a) * size);
        }
        ink.closePath();
        ink.fillStyle = `rgba(255,220,190,${0.02 + random() * 0.09})`;
        ink.fill();
        ink.strokeStyle = eye.lines;
        ink.lineWidth = 0.7;
        ink.stroke();
      }
    }
    ink.restore();
  }

  U.Eyeball = class {
    constructor(canvas, kind) {
      this.canvas = canvas;
      this.kind = kind;
      this.eye = EYES[kind];
      this.x = this.y = 0; // where it looks, -1 to 1
      this.wide = 0.3; // how far the pupil is open
      this.lid = 0; // 1 is shut
      this.nextBlink = 1500 + Math.random() * 5000;
    }

    prepare() {
      const size = Math.round(this.canvas.clientWidth * Math.min(3, window.devicePixelRatio || 1));
      if (!size || size === this.size) return Boolean(this.size);
      this.size = this.canvas.width = this.canvas.height = size;
      const random = U.random(this.kind.length * 97 + this.kind.charCodeAt(0));
      this.art = layer(size, (ink) => (this.eye.dome ? paintDome : paintIris)(ink, this.eye, random));
      return true;
    }

    /** Move towards looking at (x, y), open the pupil by `wide`, and maybe blink. */
    update(x, y, wide, elapsed) {
      const ease = 1 - Math.exp(-elapsed / 90);
      this.x += (x - this.x) * ease;
      this.y += (y - this.y) * ease;
      this.wide += (wide - this.wide) * (1 - Math.exp(-elapsed / 260));
      if (this.eye.upper) {
        this.nextBlink -= elapsed;
        this.lid = this.nextBlink > 0 ? 0 : Math.sin(Math.min(1, -this.nextBlink / 190) * Math.PI);
        if (this.nextBlink < -190) this.nextBlink = 2200 + Math.random() * 6500;
      }
      this.draw();
    }

    draw() {
      if (!this.prepare()) return;
      const { eye, size } = this;
      const ink = this.canvas.getContext("2d");
      ink.setTransform(1, 0, 0, 1, 0, 0);
      ink.clearRect(0, 0, size, size);
      ink.scale(size / 100, size / 100);
      if (eye.dome) this.drawDome(ink);
      else this.drawIris(ink);
    }

    drawDome(ink) {
      const { eye } = this;
      ink.drawImage(this.art, 0, 0, 100, 100);
      ink.save();
      ink.clip(domePath(eye));
      // The dark spot in an insect's eye really does seem to follow you.
      const px = 50 + this.x * eye.dome[0] * 0.42, py = 50 + this.y * eye.dome[1] * 0.42;
      for (let i = 0; i < 7; i++) {
        const a = (i / 6) * TAU, off = i === 6 ? 0 : eye.pitch * 1.75, r = eye.pitch * (i === 6 ? 1.25 : 0.62);
        const x = px + Math.cos(a) * off, y = py + Math.sin(a) * off;
        const spot = ink.createRadialGradient(x, y, 0, x, y, r);
        spot.addColorStop(0, `rgba(6,2,2,${i === 6 ? 0.95 : 0.55})`);
        spot.addColorStop(1, "rgba(6,2,2,0)");
        ink.fillStyle = spot;
        ink.fillRect(x - r, y - r, r * 2, r * 2);
      }
      const shine = ink.createRadialGradient(34, 22, 0, 34, 24, 22);
      shine.addColorStop(0, eye.shine);
      shine.addColorStop(1, "rgba(255,255,255,0)");
      ink.fillStyle = shine;
      ink.fillRect(0, 0, 100, 100);
      ink.restore();
    }

    drawIris(ink) {
      const { eye } = this;
      let opening;
      if (eye.round) {
        if (eye.scales) this.drawScales(ink);
        opening = new Path2D();
        opening.arc(50, 50, eye.round, 0, TAU);
      } else {
        const [x0, y0, a, b, c, d, x1, y1] = eye.upper, [, , e, f, g, h] = eye.lower;
        const shut = (y, end) => y + (((end - y) * 0.72 + 14) * this.lid);
        opening = path(`M${x0} ${y0}C${a} ${shut(b, y0)} ${c} ${shut(d, y1)} ${x1} ${y1}C${e} ${f} ${g} ${h} ${x0} ${y0}Z`);
      }
      ink.save();
      ink.clip(opening);
      ink.fillStyle = eye.white || eye.colors[1];
      ink.fillRect(0, 0, 100, 100);
      const reach = eye.iris > 40 ? 5 : 13;
      const cx = 50 + this.x * reach, cy = 50 + this.y * reach * 0.7;
      ink.drawImage(this.art, cx - 50, cy - 50, 100, 100);
      const open = eye.pupil[0] + (eye.pupil[1] - eye.pupil[0]) * this.wide;
      ink.fillStyle = "#050404";
      ink.beginPath();
      if (eye.slit) { // two arcs that meet in points
        const h = eye.slit * (1 - 0.12 * this.wide);
        ink.moveTo(cx, cy - h);
        ink.bezierCurveTo(cx + open * 1.33, cy - h * 0.42, cx + open * 1.33, cy + h * 0.42, cx, cy + h);
        ink.bezierCurveTo(cx - open * 1.33, cy + h * 0.42, cx - open * 1.33, cy - h * 0.42, cx, cy - h);
      } else {
        ink.arc(cx, cy, open, 0, TAU);
      }
      ink.fill();
      // Shade from the upper lid, then the sky reflected in the wet surface.
      const shade = ink.createLinearGradient(0, 6, 0, 62);
      shade.addColorStop(0, "rgba(10,6,4,.62)");
      shade.addColorStop(1, "rgba(10,6,4,0)");
      ink.fillStyle = shade;
      ink.fillRect(0, 0, 100, 100);
      ink.fillStyle = "rgba(255,255,255,.92)";
      ink.beginPath();
      ink.ellipse(39 + this.x * 3, 34 + this.y * 2, 5.2, 6.4, 0.5, 0, TAU);
      ink.fill();
      ink.fillStyle = "rgba(214,232,255,.34)";
      ink.beginPath();
      ink.ellipse(60 + this.x * 3, 66 + this.y * 2, 9, 4.2, -0.5, 0, TAU);
      ink.fill();
      ink.restore();
      ink.strokeStyle = eye.rim;
      ink.lineWidth = eye.line;
      ink.lineJoin = "round";
      ink.stroke(opening);
    }

    drawScales(ink) {
      for (let i = 0; i < 15; i++) {
        const a = (i / 15) * TAU, x = 50 + Math.cos(a) * 43, y = 50 + Math.sin(a) * 43;
        const tone = ink.createRadialGradient(x - 2, y - 3, 0, x, y, 10);
        tone.addColorStop(0, i % 3 ? "#a4854f" : "#7d6236");
        tone.addColorStop(1, "#3f2f18");
        ink.fillStyle = tone;
        ink.beginPath();
        ink.ellipse(x, y, 7, 9.4, a, 0, TAU);
        ink.fill();
      }
    }
  };
})();
