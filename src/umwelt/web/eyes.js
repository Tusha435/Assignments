/* The same eye filters as src/umwelt/filters.py, on the graphics card.
   tests/test_web.py checks that the numbers in EYES match the Python ones. */
(function () {
  "use strict";
  const U = (window.Umwelt = window.Umwelt || {});

  const EYES = (U.EYES = {
    FOV: 60, // degrees across a photo
    DOG_ACUITY: 8.0, // cycles per degree
    CAT_ACUITY: 6.0,
    FLY_FACET: 2.5, // degrees between facets
    BEE_FACET: 1.0,
    PIT_BLUR: 2.0, // degrees; about 5 degrees across at half height
    TWO_CONE: [
      [0.367322, 0.860646, -0.227968],
      [0.280085, 0.672501, 0.047413],
      [-0.01182, 0.04294, 0.968881],
    ],
  });

  U.ORDER = ["human", "dog", "cat", "fly", "bee", "snake"];
  U.LUMA = [0.2126, 0.7152, 0.0722];

  U.toLinear = (s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
  U.toScreen = (x) => {
    x = Math.min(1, Math.max(0, x));
    return x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055;
  };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  /** What one flat linear colour becomes. `uv` is how much ultraviolet it reflects. */
  U.seeColor = function (eye, rgb, uv = 0) {
    if (eye === "bee") return [rgb[1], rgb[2], uv];
    if (eye !== "dog" && eye !== "cat") return rgb;
    const seen = EYES.TWO_CONE.map((row) => dot(row, rgb));
    if (eye === "dog") return seen;
    const grey = dot(U.LUMA, seen);
    return seen.map((c) => 0.5 * c + 0.5 * grey);
  };

  /** Blur, in pixels, that leaves 10% contrast at the eye's finest detail. */
  U.acuitySigma = (cyclesPerDegree, pixelsPerDegree) =>
    (Math.sqrt(Math.log(10) / 2) / (Math.PI * cyclesPerDegree)) * pixelsPerDegree;

  const BLUR = `
    uniform sampler2D uSource;
    uniform vec2 uStep;
    uniform float uSigma, uLevel;
    out vec4 result;
    void main() {
      vec2 size = vec2(textureSize(uSource, int(uLevel)));
      vec2 at = gl_FragCoord.xy / size;
      int radius = int(min(ceil(3.0 * uSigma), 80.0));
      vec4 sum = vec4(0.0);
      float total = 0.0;
      for (int i = -radius; i <= radius; i++) {
        float weight = exp(-float(i * i) / (2.0 * uSigma * uSigma));
        sum += weight * textureLod(uSource, at + uStep * float(i) / size, uLevel);
        total += weight;
      }
      result = sum / total;
    }`;

  // Measures the average colour of the picture once per corner, not once per pixel. The last
  // mip level would be simpler, but it leaves out part of any picture whose size isn't a power of two.
  const MEASURE = `
    uniform sampler2D uColor;
    flat out vec3 vAverage;
    void main() {
      vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
      vec2 size = vec2(textureSize(uColor, 0));
      float level = max(0.0, log2(max(size.x, size.y) / 16.0));
      vAverage = vec3(0.0);
      for (int i = 0; i < 256; i++) {
        vAverage += textureLod(uColor, (vec2(i % 16, i / 16) + 0.5) / 16.0, level).rgb / 256.0;
      }
    }`;

  const VIEW = `
    flat in vec3 vAverage;
    uniform sampler2D uColor, uHidden, uSoft, uWarm;
    uniform vec2 uSize;
    uniform int uEye;
    uniform float uPitch;
    uniform mat3 uTwoCone;
    out vec4 result;
    const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

    vec3 encode(vec3 x) {
      x = clamp(x, 0.0, 1.0);
      return mix(x * 12.92, 1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, x));
    }

    // Colour (rgb) and ultraviolet (a), averaged over the facet this pixel falls in.
    vec4 facet(vec2 pixel) {
      vec2 p = vec2(pixel.x, uSize.y - pixel.y) - 0.5;
      float gap = uPitch * 0.8660254;
      float first = floor(p.y / gap);
      vec2 centre = vec2(0.0);
      float best = 1e9;
      for (float k = 0.0; k < 2.0; k++) {
        float row = first + k;
        float shift = mod(row, 2.0) * uPitch * 0.5;
        vec2 c = vec2(shift + floor((p.x - shift) / uPitch + 0.5) * uPitch, row * gap);
        float d = dot(p - c, p - c);
        if (d < best) { best = d; centre = c; }
      }
      centre = vec2(centre.x + 0.5, uSize.y - centre.y - 0.5);
      float level = max(0.0, log2(uPitch * 0.33));
      vec4 sum = vec4(0.0);
      for (int i = 0; i < 7; i++) {
        float angle = float(i) * 1.0471976 + 0.5235988;
        vec2 offset = i == 6 ? vec2(0.0) : vec2(cos(angle), sin(angle)) * uPitch * 0.33;
        vec2 at = (centre + offset) / uSize;
        sum += vec4(textureLod(uColor, at, level).rgb, textureLod(uHidden, at, level).r);
      }
      return sum / 7.0;
    }

    void main() {
      vec2 at = gl_FragCoord.xy / uSize;
      vec3 seen;
      if (uEye == 0) {
        seen = textureLod(uColor, at, 0.0).rgb;
      } else if (uEye == 1) {
        seen = uTwoCone * textureLod(uSoft, at, 0.0).rgb;
      } else if (uEye == 2) {
        seen = uTwoCone * textureLod(uSoft, at, 0.0).rgb;
        seen = mix(seen, vec3(dot(seen, LUMA)), 0.5);
        float average = dot(uTwoCone * vAverage, LUMA); // lift dim scenes, by at most 6x
        seen *= clamp(0.18 / max(average, 1e-6), 1.0, 6.0);
      } else if (uEye == 3) {
        seen = facet(gl_FragCoord.xy).rgb;
      } else if (uEye == 4) {
        // The usual bee picture: green shown as red, blue as green, ultraviolet as blue.
        seen = facet(gl_FragCoord.xy).gba;
      } else {
        float warmth = clamp(texture(uWarm, at).g, 0.0, 1.0);
        seen = textureLod(uColor, at, 0.0).rgb * (1.0 - 0.7 * warmth)
             + vec3(1.0, 0.25, 0.02) * 0.7 * warmth;
      }
      float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      result = vec4(encode(seen) + (grain - 0.5) / 255.0, 1.0);
    }`;

  /** Draws a source through one or more eyes, side by side.
      A source is { color, hidden, width, height, pixelsPerDegree }: `color` is an
      sRGB texture and `hidden` holds ultraviolet in red and heat in green, both with mips. */
  U.Eyes = class {
    constructor(gl) {
      this.gl = gl;
      this.blur = U.program(gl, U.COVER, BLUR);
      this.view = U.program(gl, MEASURE, VIEW);
      this.empty = gl.createVertexArray();
      this.nothing = U.target(gl, 1, 1);
      this.scratch = [];
    }

    resize(width, height) {
      if (this.width === width && this.height === height) return;
      this.scratch.forEach((t) => t.free());
      this.width = width;
      this.height = height;
      this.half = U.target(this.gl, width, height, { srgb: true });
      this.soft = U.target(this.gl, width, height, { srgb: true });
      this.scratch = [this.half, this.soft];
      this.warm = null;
    }

    pass(from, to, step, sigma, level, clip) {
      const { gl, blur } = this;
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame);
      gl.viewport(0, 0, to.width, to.height);
      gl.scissor(clip[0], 0, clip[1], to.height);
      gl.useProgram(blur.handle);
      U.useTexture(gl, 0, from, blur.at.uSource);
      gl.uniform2fv(blur.at.uStep, step);
      gl.uniform1f(blur.at.uSigma, sigma);
      gl.uniform1f(blur.at.uLevel, level);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    warmth(source) {
      const { gl } = this;
      const full = EYES.PIT_BLUR * source.pixelsPerDegree;
      const level = Math.max(0, Math.floor(Math.log2(full / 6)));
      const width = Math.max(1, source.width >> level);
      const height = Math.max(1, source.height >> level);
      if (!this.warm || this.warm[0].width !== width || this.warm[0].height !== height) {
        this.warm = [U.target(gl, width, height), U.target(gl, width, height)];
        this.scratch.push(...this.warm);
      }
      const sigma = full / 2 ** level;
      this.pass(source.hidden, this.warm[0], [1, 0], sigma, level, [0, width]);
      this.pass(this.warm[0].texture, this.warm[1], [0, 1], sigma, 0, [0, width]);
      return this.warm[1].texture;
    }

    /** `strips` is a list of [eye, from, to], with from and to between 0 and 1. */
    draw(source, strips) {
      const { gl, view } = this;
      const { width, height, pixelsPerDegree } = source;
      this.resize(width, height);
      gl.bindVertexArray(this.empty);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.SCISSOR_TEST);

      const visible = strips
        .map(([eye, a, b]) => [eye, Math.round(a * width), Math.round(b * width)])
        .filter(([, a, b]) => b > a);
      let warm = this.nothing.texture;
      for (const [eye, a, b] of visible) {
        const acuity = { dog: EYES.DOG_ACUITY, cat: EYES.CAT_ACUITY }[eye];
        if (acuity) {
          const sigma = U.acuitySigma(acuity, pixelsPerDegree);
          this.pass(source.color, this.half, [1, 0], sigma, 0, [a, b - a]);
          this.pass(this.half.texture, this.soft, [0, 1], sigma, 0, [a, b - a]);
        } else if (eye === "snake" && source.hidden) {
          warm = this.warmth(source);
        }
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.useProgram(view.handle);
      U.useTexture(gl, 0, source.color, view.at.uColor);
      U.useTexture(gl, 1, source.hidden || this.nothing.texture, view.at.uHidden);
      U.useTexture(gl, 2, this.soft.texture, view.at.uSoft);
      U.useTexture(gl, 3, warm, view.at.uWarm);
      gl.uniform2f(view.at.uSize, width, height);
      gl.uniformMatrix3fv(view.at.uTwoCone, true, EYES.TWO_CONE.flat());
      for (const [eye, a, b] of visible) {
        const facet = eye === "bee" ? EYES.BEE_FACET : EYES.FLY_FACET;
        gl.scissor(a, 0, b - a, height);
        gl.uniform1i(view.at.uEye, U.ORDER.indexOf(eye));
        gl.uniform1f(view.at.uPitch, Math.max(2, facet * pixelsPerDegree));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.SCISSOR_TEST);
    }
  };

  /** Make a source from a canvas or image. It has no ultraviolet and no heat. */
  U.pictureSource = function (gl, picture, width, height, fov = EYES.FOV) {
    const target = U.target(gl, width, height, { srgb: true, mips: true });
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    return { color: target.texture, hidden: null, width, height, pixelsPerDegree: width / fov, free: target.free };
  };
})();
