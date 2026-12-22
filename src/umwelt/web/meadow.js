/* A meadow drawn entirely in code. Besides colour, every surface records how much
   ultraviolet it reflects and how warm it is, so a bee and a snake have something to see.
   Positions are in metres: x to the right, y up, and depth away from the viewer. */
(function () {
  "use strict";
  const U = (window.Umwelt = window.Umwelt || {});

  const EYE_HEIGHT = 0.62;
  const FAR = 16; // where the blades of grass stop
  const LETTERS_AT = 9;
  const TAU = Math.PI * 2;

  /* ---------- shaders ---------- */

  const NOISE = `
    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
                 mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    float cloudy(vec2 p) {
      float sum = 0.0, size = 0.5;
      for (int i = 0; i < 5; i++) { sum += size * noise(p); p = p * 2.03 + 17.1; size *= 0.5; }
      return sum;
    }`;

  const WORLD = NOISE + `
    uniform vec4 uProjection; // 1/tan(half width), 1/tan(half height), vertical shift, shear
    uniform vec3 uCamera;
    uniform float uTime, uWind;

    vec4 project(vec3 p) {
      const float near = 0.2, far = 90.0;
      vec3 q = p - uCamera;
      return vec4(q.x * uProjection.x + uProjection.w * q.z,
                  q.y * uProjection.y + uProjection.z * q.z,
                  (q.z * (far + near) - 2.0 * far * near) / (far - near), q.z);
    }
    vec2 wind(vec2 p) {
      float gust = noise(p * 0.35 - vec2(uTime * 0.42, uTime * 0.08));
      float flutter = sin(p.x * 1.7 + p.y * 0.9 - uTime * 1.9) * 0.5
                    + sin(p.x * 3.1 - p.y * 2.3 - uTime * 3.1) * 0.22;
      return vec2(gust * 1.5 - 0.35 + flutter * (0.25 + gust * 0.5), flutter * 0.35) * uWind;
    }
    // A point part-way up a stem that leans and bends in the wind.
    vec3 stem(vec2 root, float height, float direction, float lean, float flex, float up, out vec2 bend) {
      bend = vec2(cos(direction), sin(direction)) * lean + wind(root) * 0.36 * flex;
      vec2 across = root + bend * height * up * up;
      return vec3(across.x, height * up * (1.0 - 0.3 * min(dot(bend, bend), 1.2) * up), across.y);
    }`;

  const LIGHT = NOISE + `
    uniform vec3 uSunDirection, uSun, uSky, uBounce, uHaze, uCamera;
    uniform float uHazeDensity, uTime, uUltraviolet;
    layout(location = 0) out vec4 outColor;
    layout(location = 1) out vec4 outHidden; // ultraviolet, and warmth above the air

    float sunlight(vec2 p) { // slow cloud shadows
      return mix(0.42, 1.0, smoothstep(0.30, 0.62, noise(p * 0.17 + vec2(uTime * 0.035, 3.0))));
    }
    vec3 lit(vec3 albedo, vec3 n, vec3 at, float open, float wrap) {
      float facing = max(0.0, (dot(n, uSunDirection) + wrap) / (1.0 + wrap));
      vec3 sky = mix(uBounce, uSky, 0.5 + 0.5 * n.y);
      return albedo * (uSun * facing * sunlight(at.xz) * open + sky * open);
    }
    vec3 film(vec3 x) { // rolls bright light off gently, keeps shadows deep
      x = max(x, 0.0) * 0.82;
      return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }
    void write(vec3 light, float distance, float ultraviolet, float heat) {
      vec3 seen = mix(uHaze, light, exp(-max(distance - 3.0, 0.0) * uHazeDensity));
      outColor = vec4(film(seen), 1.0);
      outHidden = vec4(film(vec3(ultraviolet * uUltraviolet)).r, heat, 0.0, 1.0);
    }`;

  const BLADE_VERTEX = WORLD + `
    layout(location = 0) in vec2 aAt;    // across, up
    layout(location = 1) in vec4 aRoot;  // x, depth, height, half width
    layout(location = 2) in vec4 aPose;  // facing, lean direction, lean, flex
    layout(location = 3) in vec3 aLook;  // hue, openness, is a stem
    out vec3 vNormal, vPlace, vLook;
    out vec2 vAt;
    void main() {
      vec2 bend;
      vec3 p = stem(aRoot.xy, aRoot.z, aPose.y, aPose.z, aPose.w, aAt.y, bend);
      vec3 side = vec3(cos(aPose.x), 0.0, sin(aPose.x));
      vec3 along = normalize(vec3(bend.x * 2.0 * aAt.y, 1.0, bend.y * 2.0 * aAt.y));
      float taper = mix(1.0 - pow(aAt.y, 1.7), 1.0, aLook.z * 0.8);
      p += side * aAt.x * aRoot.w * taper;
      vNormal = normalize(cross(side, along) + side * aAt.x * 0.75);
      vPlace = p; vAt = aAt; vLook = aLook;
      gl_Position = project(p);
    }`;

  const BLADE_FRAGMENT = LIGHT + `
    in vec3 vNormal, vPlace, vLook;
    in vec2 vAt;
    void main() {
      vec3 toEye = normalize(uCamera - vPlace);
      vec3 n = normalize(vNormal);
      if (dot(n, toEye) < 0.0) n = -n;
      float up = vAt.y;
      vec3 fresh = mix(vec3(0.110, 0.270, 0.026), vec3(0.270, 0.360, 0.040), smoothstep(0.15, 0.85, vLook.x));
      vec3 tip = mix(fresh, vec3(0.42, 0.34, 0.12), smoothstep(0.93, 1.0, vLook.x));
      vec3 albedo = mix(vec3(0.020, 0.058, 0.012), tip, pow(up, 1.15));
      albedo = mix(albedo, vec3(0.085, 0.17, 0.035), vLook.z);
      float open = mix(0.12, 1.0, smoothstep(0.0, 0.80, up)) * vLook.y;
      vec3 light = lit(albedo, n, vPlace, open, 0.45);
      float shine = pow(max(0.0, dot(reflect(-uSunDirection, n), toEye)), 14.0);
      light += uSun * shine * 0.055 * open;
      write(light, length(uCamera - vPlace), 0.045, 0.0);
    }`;

  const PETAL_VERTEX = WORLD + `
    layout(location = 0) in vec2 aAt;     // across, out from the centre
    layout(location = 1) in vec4 aRoot;   // x, depth, height, lean direction
    layout(location = 2) in vec4 aHead;   // normal x and y, lean, flex
    layout(location = 3) in vec4 aPetal;  // angle, length, half width, cup
    layout(location = 4) in vec3 aKind;   // kind, hue, openness
    out vec3 vNormal, vPlace, vKind;
    out vec2 vAt;
    float outline(float kind, float v) {
      if (kind < 0.5) return pow(sin(3.1416 * min(v * 0.86 + 0.10, 1.0)), 0.55);
      if (kind < 1.5) return 0.22 + 0.95 * v * v;
      return pow(max(0.0, sin(3.1416 * (v * 0.88 + 0.10))), 0.62);
    }
    void main() {
      vec2 bend;
      vec3 centre = stem(aRoot.xy, aRoot.z, aRoot.w, aHead.z, aHead.w, 1.0, bend);
      vec3 n = vec3(aHead.xy, -sqrt(max(0.0, 1.0 - dot(aHead.xy, aHead.xy))));
      n = normalize(n + vec3(bend.x, 0.0, bend.y) * 0.35);
      vec3 a = normalize(cross(n, vec3(0.03, 0.05, 1.0))), b = cross(n, a);
      float u = aAt.x, v = aAt.y;
      vec3 p;
      if (aKind.x > 9.5) { // the dome in the middle
        float turn = u * 3.14159265;
        vec3 out2 = a * cos(turn) + b * sin(turn);
        p = centre + out2 * v * aPetal.y + n * aPetal.w * (1.0 - v * v);
        vNormal = normalize(n + out2 * v * 0.9);
      } else {
        vec3 out2 = a * cos(aPetal.x) + b * sin(aPetal.x);
        vec3 side = -a * sin(aPetal.x) + b * cos(aPetal.x);
        float cup = aPetal.w * v;
        float ruffle = aKind.x < 0.5 ? sin(u * 9.0 + aPetal.x * 5.0) * 0.07 * v : 0.0;
        p = centre + out2 * aPetal.y * v * cos(cup)
          + n * aPetal.y * (v * sin(cup) + ruffle + u * u * 0.16 * v)
          + side * u * aPetal.z * outline(aKind.x, v);
        vNormal = normalize(n * cos(cup) - out2 * sin(cup) - side * u * 0.55);
      }
      vPlace = p; vAt = aAt; vKind = aKind;
      gl_Position = project(p);
    }`;

  const PETAL_FRAGMENT = LIGHT + `
    in vec3 vNormal, vPlace, vKind;
    in vec2 vAt;
    void main() {
      vec3 toEye = normalize(uCamera - vPlace);
      vec3 n = normalize(vNormal);
      bool back = dot(n, toEye) < 0.0;
      if (back) n = -n;
      float v = vAt.y, vein = noise(vec2(vAt.x * 9.0 + vKind.y * 40.0, v * 2.0));
      vec3 albedo; float ultraviolet;
      if (vKind.x < 0.5) { // poppy: red to us, ultraviolet to a bee
        albedo = mix(vec3(0.36, 0.006, 0.008), vec3(0.52, 0.018, 0.010), vKind.y) * (0.62 + 0.55 * vein);
        albedo *= mix(0.08, 1.0, smoothstep(0.10, 0.36, v)) * mix(1.0, 0.72, abs(vAt.x));
        ultraviolet = 0.62 * smoothstep(0.12, 0.36, v);
      } else if (vKind.x < 1.5) { // cornflower
        albedo = mix(vec3(0.045, 0.075, 0.62), vec3(0.13, 0.12, 0.72), vKind.y) * (0.75 + 0.35 * v);
        ultraviolet = 0.38;
      } else if (vKind.x < 2.5) { // yellow, with a target only ultraviolet shows
        albedo = mix(vec3(0.86, 0.47, 0.012), vec3(0.92, 0.62, 0.030), vKind.y) * (0.84 + 0.2 * vein);
        ultraviolet = 0.90 * smoothstep(0.50, 0.60, v);
      } else if (vKind.x < 3.5) { // daisy
        albedo = vec3(0.80, 0.80, 0.75) * (0.86 + 0.14 * vein);
        ultraviolet = 0.07;
      } else if (vKind.x < 4.5) { // the same yellow, without the target
        albedo = mix(vec3(0.86, 0.47, 0.012), vec3(0.92, 0.62, 0.030), vKind.y) * (0.84 + 0.2 * vein);
        ultraviolet = 0.03;
      } else if (vKind.x < 10.5) { // poppy middle
        albedo = mix(vec3(0.05, 0.09, 0.03), vec3(0.012), step(0.55, v)); ultraviolet = 0.03;
      } else if (vKind.x < 11.5) { // cornflower middle
        albedo = vec3(0.10, 0.03, 0.30); ultraviolet = 0.20;
      } else if (vKind.x < 12.5) { // yellow flower's middle
        albedo = mix(vec3(0.17, 0.075, 0.015), vec3(0.075, 0.030, 0.010), v); ultraviolet = 0.02;
      } else { // daisy middle
        albedo = vec3(0.80, 0.46, 0.015); ultraviolet = 0.04;
      }
      vec3 light = lit(albedo, n, vPlace, vKind.z, 0.55);
      light += albedo * uSun * 0.12 * (back ? 1.8 : 1.0) * vKind.z; // light through the petal
      float distance = length(uCamera - vPlace);
      write(light, distance, ultraviolet * exp(-max(distance - 2.0, 0.0) * 0.03), 0.0);
    }`;

  const SOLID_VERTEX = WORLD + `
    layout(location = 0) in vec3 aAt;
    layout(location = 1) in vec3 aNormal;
    layout(location = 2) in vec4 aCentre; // x, y, depth, heat
    layout(location = 3) in vec4 aSize;   // three radii, ultraviolet
    layout(location = 4) in vec3 aTurn;   // yaw, pitch, kind
    layout(location = 5) in vec4 aPaint;  // colour, gloss
    out vec3 vNormal, vPlace, vPaint, vAt;
    out vec4 vHidden; // ultraviolet, heat, kind, gloss
    void main() {
      float cp = cos(aTurn.y), sp = sin(aTurn.y), cy = cos(aTurn.x), sy = sin(aTurn.x);
      mat3 pitch = mat3(cp, sp, 0.0, -sp, cp, 0.0, 0.0, 0.0, 1.0);
      mat3 yaw = mat3(cy, 0.0, sy, 0.0, 1.0, 0.0, -sy, 0.0, cy);
      mat3 turn = yaw * pitch;
      vec3 p = aCentre.xyz + turn * (aAt * aSize.xyz);
      vNormal = turn * (aNormal / aSize.xyz);
      vPlace = p; vAt = aAt; vPaint = aPaint.rgb;
      vHidden = vec4(aSize.w, aCentre.w, aTurn.z, aPaint.a);
      gl_Position = project(p);
    }`;

  const SOLID_FRAGMENT = LIGHT + `
    in vec3 vNormal, vPlace, vPaint, vAt;
    in vec4 vHidden;
    void main() {
      vec3 toEye = normalize(uCamera - vPlace), n = normalize(vNormal), albedo = vPaint;
      float kind = vHidden.z;
      if (kind > 0.5 && kind < 1.5) { // fur
        float hair = noise(vec2(vAt.x * 26.0 + vAt.y * 9.0, vAt.y * 60.0 + vAt.z * 44.0));
        albedo *= 0.62 + 0.75 * hair;
        albedo = mix(albedo, albedo * vec3(1.5, 1.5, 1.6), smoothstep(-0.25, -0.75, vAt.y));
        n = normalize(n + (hair - 0.5) * 0.5);
      } else if (kind > 1.5 && kind < 2.5) { // feathers
        float bar = noise(vec2(vAt.x * 7.0 + vAt.z * 5.0, vAt.y * 15.0));
        albedo *= 0.45 + 1.0 * smoothstep(0.3, 0.7, bar);
      } else if (kind > 2.5) { // weathered wood
        albedo *= 0.6 + 0.8 * noise(vec2(vPlace.x * 90.0 + vPlace.z * 70.0, vPlace.y * 6.0));
      }
      float open = mix(0.30, 1.0, smoothstep(-0.01, 0.16, vPlace.y));
      vec3 light = lit(albedo, n, vPlace, open, 0.18);
      vec3 halfway = normalize(uSunDirection + toEye);
      light += uSun * pow(max(0.0, dot(n, halfway)), 48.0) * vHidden.w * open;
      light += uSky * pow(1.0 - max(0.0, dot(n, toEye)), 5.0) * vHidden.w * 0.4;
      float distance = length(uCamera - vPlace);
      write(light, distance, vHidden.x, vHidden.y * exp(-max(distance - 2.2, 0.0) * 0.5));
    }`;

  const LETTER_VERTEX = WORLD + `
    layout(location = 0) in vec4 aAt; // x, y, texture x, texture y
    uniform float uDepth;
    out vec2 vAt;
    out vec3 vPlace;
    flat out float vBehind;
    void main() {
      float layer = 15.0 - float(gl_InstanceID); // back to front
      vPlace = vec3(aAt.xy, uDepth + layer * 0.022);
      vAt = aAt.zw; vBehind = layer;
      gl_Position = project(vPlace);
    }`;

  const LETTER_FRAGMENT = LIGHT + `
    uniform sampler2D uLetters;
    in vec2 vAt;
    in vec3 vPlace;
    flat in float vBehind;
    void main() {
      float ink = texture(uLetters, vAt).a;
      float cover = clamp((ink - 0.5) / max(fwidth(ink), 1e-4) + 0.5, 0.0, 1.0);
      if (cover < 0.02) discard;
      vec3 paint = vec3(0.47, 0.012, 0.014) * (0.86 + 0.20 * noise(vPlace.xy * vec2(34.0, 2.5)) + 0.07 * vPlace.y);
      vec3 n = vBehind < 0.5 ? vec3(0.0, 0.0, -1.0) : vec3(0.92, -0.25, -0.2);
      float open = mix(0.40, 1.0, smoothstep(0.1, 1.1, vPlace.y));
      vec3 light = lit(paint, n, vec3(3.0, 0.0, 1.0), open, 0.25) * (vBehind < 0.5 ? 1.0 : 0.62);
      write(light, 2.0, 0.03, 0.85); // warm from standing in the sun all day
      outColor.a = cover;
    }`;

  const GROUND_VERTEX = WORLD + `
    out vec3 vPlace;
    void main() {
      vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
      float depth = mix(0.35, 70.0, corner.y);
      vPlace = vec3((corner.x * 2.0 - 1.0) * (depth * 1.3 + 2.0), 0.0, depth);
      gl_Position = project(vPlace);
    }`;

  const GROUND_FRAGMENT = LIGHT + `
    in vec3 vPlace;
    void main() {
      float far = smoothstep(6.0, 16.0, vPlace.z);
      float patches = noise(vPlace.xz * vec2(1.2, 0.5)) * 0.6 + noise(vPlace.xz * vec2(7.0, 1.6)) * 0.4;
      vec3 grass = mix(vec3(0.090, 0.180, 0.022), vec3(0.230, 0.290, 0.040), patches);
      vec3 albedo = mix(vec3(0.016, 0.034, 0.010), grass, far);
      vec3 light = lit(albedo, vec3(0.0, 1.0, 0.0), vPlace, mix(0.4, 0.85, far), 0.4);
      write(light, min(length(uCamera - vPlace), 13.0), 0.045, 0.0);
    }`;

  const SKY_VERTEX = `
    void main() { // covers the screen, behind everything else
      vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position = vec4(p * 2.0 - 1.0, 1.0, 1.0);
    }`;

  const SKY_FRAGMENT = LIGHT + `
    uniform vec4 uProjection;
    uniform vec2 uSize;
    uniform vec3 uLow, uMid, uHigh;
    uniform float uStars;

    // Rounded tree crowns. Returns how far inside a crown the point is; q is its position in the crown.
    float crowns(vec2 at, float density, float seed, out vec2 q) {
      float best = -1.0, cell = floor(at.x * density);
      q = vec2(0.0);
      for (float i = -2.0; i <= 2.0; i++) {
        float id = cell + i, a = hash(vec2(id, seed)), b = hash(vec2(id, seed + 7.3));
        float radius = (0.75 + 0.75 * b) / density;
        vec2 c = vec2((id + 0.5 + (a - 0.5) * 0.7) / density, radius * (0.55 + 0.75 * a));
        vec2 to = (at - c) / radius;
        to.y *= 0.86;
        float inside = 1.0 - length(to) + (cloudy(at * density * 6.0 + id) - 0.5) * 0.42;
        if (inside > best) { best = inside; q = to; }
      }
      return best;
    }
    void main() {
      vec2 screen = gl_FragCoord.xy / uSize * 2.0 - 1.0;
      vec2 at = vec2((screen.x - uProjection.w) / uProjection.x, (screen.y - uProjection.z) / uProjection.y);
      float up = at.y;
      vec3 sky = mix(uLow, uMid, smoothstep(-0.03, 0.17, up));
      sky = mix(sky, uHigh, smoothstep(0.10, 0.75, up));

      vec2 q = vec2(at.x + 0.35, 1.0) / (max(up, 0.0) + 0.24);
      vec2 drift = q * vec2(0.85, 1.5) + vec2(uTime * 0.008, 0.0);
      float thick = cloudy(drift), toward = cloudy(drift + vec2(-0.16, 0.10));
      float cover = smoothstep(0.44, 0.64, thick) * smoothstep(0.015, 0.14, up);
      float bright = clamp((thick - toward) * 4.2 + 0.55, 0.0, 1.0);
      vec3 cloud = mix(uMid * 0.72 + uLow * 0.16, uLow * 0.55 + uSun * 0.34, bright);
      sky = mix(sky, cloud, cover * 0.92);

      vec2 cell = floor(at * 95.0);
      float star = hash(cell), twinkle = 0.7 + 0.3 * sin(uTime * 2.0 + star * 60.0);
      float spot = smoothstep(0.32, 0.0, length(fract(at * 95.0) - 0.5 - (vec2(hash(cell + 3.0), hash(cell + 9.0)) - 0.5) * 0.4));
      sky += uStars * step(0.982, star) * spot * twinkle * (1.0 - cover) * vec3(0.75, 0.82, 1.0) * smoothstep(0.03, 0.2, up);

      vec3 color = sky;
      float ultraviolet = mix(0.70, 0.95, smoothstep(0.0, 0.5, up));

      float ridge = 0.058 + 0.050 * noise(vec2(at.x * 1.9 + 3.0, 1.0)) + 0.010 * noise(vec2(at.x * 8.0, 2.0));
      if (up < ridge) {
        color = mix(uHaze * vec3(0.72, 0.86, 1.05), (uSky + uSun * 0.35) * vec3(0.09, 0.17, 0.12), 0.42 + 0.16 * noise(at * vec2(16.0, 70.0)));
        ultraviolet = 0.16;
      }
      float nearer = 0.030 + 0.034 * noise(vec2(at.x * 2.7 + 9.0, 4.0));
      if (up < nearer) {
        float field = noise(vec2(at.x * 9.0, up * 90.0));
        color = mix(uHaze, (uSky * 0.7 + uSun * 0.55) * mix(vec3(0.07, 0.16, 0.035), vec3(0.24, 0.25, 0.05), field), 0.74);
        ultraviolet = 0.09;
      }
      vec2 crown;
      for (float row = 0.0; row < 2.0 && up < 0.14; row++) {
        float inside = crowns(at - vec2(row * 0.4, -0.012 * row), 36.0 + row * 14.0, 3.0 + row * 11.0, crown);
        if (inside > 0.0 || up < 0.010) {
          vec3 n = normalize(vec3(crown, -0.75));
          float leaf = smoothstep(0.22, 0.72, cloudy(mat2(0.8, 0.6, -0.6, 0.8) * at * 230.0));
          float facing = max(0.0, dot(n, uSunDirection)) * (0.35 + 0.75 * leaf);
          vec3 albedo = mix(vec3(0.024, 0.066, 0.016), vec3(0.085, 0.145, 0.022), leaf);
          color = mix(uHaze, albedo * (uSun * facing * 0.9 + uSky * (0.40 + 0.35 * crown.y)), row < 0.5 ? 0.86 : 0.95);
          ultraviolet = 0.05;
        }
      }
      write(color, 0.0, ultraviolet, 0.0);
    }`;

  /* ---------- light through the day ---------- */

  const DAY = [
    { // afternoon
      uSun: [2.30, 2.12, 1.72], uSky: [0.42, 0.55, 0.78], uBounce: [0.10, 0.13, 0.05],
      uLow: [0.66, 0.84, 1.00], uMid: [0.28, 0.55, 0.96], uHigh: [0.06, 0.22, 0.70],
      uHaze: [0.46, 0.64, 0.82], uUltraviolet: [1.10],
    },
    { // last sun
      uSun: [2.75, 1.66, 0.74], uSky: [0.27, 0.35, 0.56], uBounce: [0.09, 0.08, 0.03],
      uLow: [1.25, 0.72, 0.40], uMid: [0.40, 0.52, 0.78], uHigh: [0.07, 0.20, 0.56],
      uHaze: [0.62, 0.50, 0.42], uUltraviolet: [0.95],
    },
    { // night
      uSun: [0.050, 0.066, 0.105], uSky: [0.012, 0.019, 0.036], uBounce: [0.002, 0.003, 0.002],
      uLow: [0.060, 0.082, 0.115], uMid: [0.020, 0.036, 0.074], uHigh: [0.005, 0.012, 0.034],
      uHaze: [0.026, 0.040, 0.060], uUltraviolet: [0.05],
    },
  ];

  /* Eyes adapt to brightness by ratios, so blend the logarithms. */
  function daylight(hour) {
    const at = Math.min(1.9999, Math.max(0, hour * 2));
    const from = DAY[Math.floor(at)], to = DAY[Math.floor(at) + 1], k = at % 1;
    const blend = {};
    for (const name in from) {
      blend[name] = from[name].map((a, i) => Math.exp(Math.log(a) * (1 - k) + Math.log(to[name][i]) * k));
    }
    blend.uStars = [Math.max(0, (hour - 0.72) / 0.28) * 0.9];
    return blend;
  }

  /* ---------- shapes ---------- */

  function strip(rows) {
    const points = [];
    for (let i = 0; i < rows; i++) points.push(-1, i / rows, 1, i / rows);
    points.push(0, 1);
    return new Float32Array(points);
  }

  function sheet(across, along) {
    const points = [], order = [];
    for (let j = 0; j <= along; j++) {
      for (let i = 0; i <= across; i++) points.push((i / across) * 2 - 1, j / along);
    }
    for (let j = 0; j < along; j++) {
      for (let i = 0; i < across; i++) {
        const a = j * (across + 1) + i, b = a + across + 1;
        order.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    return { points: new Float32Array(points), order: new Uint16Array(order) };
  }

  function ball(around, rings) {
    const points = [], order = [];
    for (let j = 0; j <= rings; j++) {
      const down = (j / rings) * Math.PI;
      for (let i = 0; i <= around; i++) {
        const turn = (i / around) * TAU;
        const n = [Math.sin(down) * Math.cos(turn), Math.cos(down), Math.sin(down) * Math.sin(turn)];
        points.push(...n, ...n);
      }
    }
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < around; i++) {
        const a = j * (around + 1) + i, b = a + around + 1;
        order.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    return { points: new Float32Array(points), order: new Uint16Array(order) };
  }

  function box() {
    const points = [], order = [];
    for (let axis = 0; axis < 3; axis++) {
      for (const sign of [-1, 1]) {
        const start = points.length / 6;
        for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const p = [0, 0, 0], n = [0, 0, 0];
          p[axis] = n[axis] = sign;
          p[(axis + 1) % 3] = u;
          p[(axis + 2) % 3] = v;
          points.push(...p, ...n);
        }
        order.push(start, start + 1, start + 2, start, start + 2, start + 3);
      }
    }
    return { points: new Float32Array(points), order: new Uint16Array(order) };
  }

  /** Block letters with one stroke width, so each fits its strip at any proportion. */
  function drawLetter(ink, letter, w, h, s) {
    const poly = (...p) => {
      ink.beginPath();
      for (let i = 0; i < p.length; i += 2) ink.lineTo(p[i], p[i + 1]);
      ink.fill();
    };
    const bar = s * 0.9;
    if (letter === "U") {
      ink.lineWidth = s;
      ink.beginPath();
      ink.moveTo(s / 2, 0);
      ink.lineTo(s / 2, h - w / 2);
      ink.arc(w / 2, h - w / 2, w / 2 - s / 2, Math.PI, 0, true);
      ink.lineTo(w - s / 2, 0);
      ink.stroke();
    } else if (letter === "M" || letter === "W") {
      ink.save();
      if (letter === "W") { ink.translate(0, h); ink.scale(1, -1); }
      const t = s * 0.92, low = h * 0.70;
      ink.fillRect(0, 0, t, h);
      ink.fillRect(w - t, 0, t, h);
      poly(0, 0, t * 1.05, 0, w / 2 + t * 0.5, low, w / 2 - t * 0.5, low);
      poly(w, 0, w - t * 1.05, 0, w / 2 - t * 0.5, low, w / 2 + t * 0.5, low);
      ink.restore();
    } else if (letter === "E") {
      ink.fillRect(0, 0, s, h);
      ink.fillRect(0, 0, w, bar);
      ink.fillRect(0, h / 2 - bar / 2, w * 0.88, bar);
      ink.fillRect(0, h - bar, w, bar);
    } else if (letter === "L") {
      ink.fillRect(0, 0, s, h);
      ink.fillRect(0, h - bar, w, bar);
    } else if (letter === "T") {
      ink.fillRect(0, 0, w, bar);
      ink.fillRect(w / 2 - s / 2, 0, s, h);
    }
  }

  /* ---------- the meadow ---------- */

  const FLOWERS = [
    { petals: 5, length: 0.046, half: 0.040, cup: 0.85, middle: 0.011, dome: 0.010 }, // poppy
    { petals: 9, length: 0.027, half: 0.0105, cup: 0.45, middle: 0.009, dome: 0.008 }, // cornflower
    { petals: 13, length: 0.040, half: 0.0098, cup: -0.18, middle: 0.0135, dome: 0.010 }, // yellow
    { petals: 17, length: 0.029, half: 0.0052, cup: 0.05, middle: 0.0095, dome: 0.005 }, // daisy
  ];
  const YELLOW = 2, PLAIN = 4;
  FLOWERS[PLAIN] = FLOWERS[YELLOW];

  U.Meadow = class {
    constructor(gl, { blades = 38000 } = {}) {
      this.gl = gl;
      this.blades = blades;
      this.hour = 0.5;
      this.programs = {
        blade: U.program(gl, BLADE_VERTEX, BLADE_FRAGMENT),
        petal: U.program(gl, PETAL_VERTEX, PETAL_FRAGMENT),
        solid: U.program(gl, SOLID_VERTEX, SOLID_FRAGMENT),
        letter: U.program(gl, LETTER_VERTEX, LETTER_FRAGMENT),
        ground: U.program(gl, GROUND_VERTEX, GROUND_FRAGMENT),
        sky: U.program(gl, SKY_VERTEX, SKY_FRAGMENT),
      };
      this.empty = gl.createVertexArray();
      this.near = this.mesh({ points: strip(6) }, [2], [4, 4, 3]);
      this.far = this.mesh({ points: strip(3) }, [2], [4, 4, 3], this.near.instances);
      this.stems = this.mesh({ points: strip(5) }, [2], [4, 4, 3]);
      this.petals = this.mesh(sheet(4, 5), [2], [4, 4, 4, 3]);
      this.middles = this.mesh(sheet(12, 3), [2], [4, 4, 4, 3]);
      this.rounds = this.mesh(ball(28, 18), [3, 3], [4, 4, 3, 4]);
      this.boxes = this.mesh(box(), [3, 3], [4, 4, 3, 4]);
      this.letters = this.mesh({ points: new Float32Array(0) }, [4], []);
    }

    /** A vertex array with per-vertex and per-instance attributes. */
    mesh({ points, order }, shape, each, shared) {
      const { gl } = this;
      const array = gl.createVertexArray();
      const vertices = gl.createBuffer();
      const instances = shared || gl.createBuffer();
      const lay = (buffer, sizes, first, divisor) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        const stride = sizes.reduce((a, b) => a + b, 0) * 4;
        let offset = 0;
        sizes.forEach((size, i) => {
          gl.enableVertexAttribArray(first + i);
          gl.vertexAttribPointer(first + i, size, gl.FLOAT, false, stride, offset);
          gl.vertexAttribDivisor(first + i, divisor);
          offset += size * 4;
        });
        return stride / 4;
      };
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
      gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
      const width = lay(vertices, shape, 0, 0);
      const span = each.length ? lay(instances, each, shape.length, 1) : 0;
      if (order) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW);
      }
      gl.bindVertexArray(null);
      return { array, vertices, instances, span, each, first: shape.length, count: order ? order.length : points.length / width, amount: 0 };
    }

    fill(mesh, numbers) {
      const { gl } = this;
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.instances);
      gl.bufferData(gl.ARRAY_BUFFER, numbers instanceof Float32Array ? numbers : new Float32Array(numbers), gl.STATIC_DRAW);
      mesh.amount = numbers.length / mesh.span;
    }

    /** How the scene is framed for a given width / height. */
    static frame(aspect) {
      const wide = Math.min(0.62, Math.max(0.30, 0.577 * (aspect / 1.8) ** 0.55));
      const portrait = Math.min(1, Math.max(0, (1.5 - aspect) / 0.95));
      return { wide, tall: wide / aspect, shift: 0.15 + 0.13 * portrait, degrees: (Math.atan(wide) * 360) / Math.PI };
    }

    /** Lay the meadow out. `things` says where each object should appear on screen, as [x, y]
        from 0 to 1 with y down: ball, mouse, owl, and lists of targets and decoys.
        Depth follows, because everything stands on the ground. */
    layout({ aspect, seed = 7, letters = null, things = {} }) {
      const random = U.random(seed);
      const frame = (this.view = U.Meadow.frame(aspect));
      const place = ([x, y], height) => {
        const depth = Math.min(FAR, (EYE_HEIGHT - height) / Math.max(0.02, (frame.shift - 1 + 2 * y) * frame.tall));
        return { x: (x * 2 - 1) * depth * frame.wide, depth };
      };
      this.things = {};
      const clear = [], rounds = [], boxes = [];

      if (things.ball) {
        const r = 0.135, { x, depth } = place(things.ball, r);
        rounds.push(x, r * 0.98, depth, 0.0, r, r, r, 0.04, 0.4, 0, 0, 0.42, 0.020, 0.024, 0.030);
        clear.push({ x, depth, r, reach: 1.5, low: 0.34 });
        this.things.ball = { x, y: r, depth, r };
      }
      if (things.mouse) {
        const { x, depth } = place(things.mouse, 0.08);
        this.mouse(rounds, x, depth, 2.7);
        clear.push({ x, depth, r: 0.115, reach: 0.8, low: things.mouse[2] ?? 0.4 });
        this.things.mouse = { x, y: 0.08, depth, r: 0.14 };
      }
      if (things.owl) {
        // Low and far enough to sit against the dark of the trees.
        const post = 0.50, depth = 7.5, x = (things.owl[0] * 2 - 1) * depth * frame.wide;
        for (const [dx, dd, h] of [[-2.3, 0.3, 0.47], [0, 0, post], [2.4, -0.2, 0.45]]) {
          boxes.push(x + dx, h / 2, depth + dd, 0.0, 0.055, h / 2, 0.055, 0.05, 0.3, dx * 0.02, 3, 0.11, 0.085, 0.06, 0);
        }
        this.owl(rounds, x, post, depth);
        this.things.owl = { x, y: post + 0.21, depth, r: 0.26 };
      }
      this.fill(this.rounds, rounds);
      this.fill(this.boxes, boxes);
      this.grass(random, frame, clear);
      const stand = (list = []) => list.map((at) => ({ ...place(at, 0.30), y: 0.30, r: 0.085 }));
      this.flowers(random, frame, stand(things.targets), stand(things.decoys));
      this.wordmark(letters, frame);
    }

    grass(random, frame, clear) {
      const numbers = new Float32Array(this.blades * 11);
      const power = 0.6, near = 0.5 ** power, far = FAR ** power;
      let nearCount = 0;
      for (let i = 0; i < this.blades; i++) {
        let depth = (near + ((i + random()) / this.blades) * (far - near)) ** (1 / power);
        if (depth < 4.2) nearCount = i + 1;
        let x = (random() * 2 - 1) * (depth * frame.wide * 1.16 + 0.15);
        const tuft = 0.5 + 0.5 * Math.sin(x * 2.3 + depth * 1.1) * Math.sin(depth * 1.9 - x * 0.7);
        let height = (0.13 + random() * 0.13 + tuft * 0.07) * (random() < 0.05 ? 1.45 : 1);
        let open = 1;
        for (const c of clear) {
          const dx = x - c.x, dd = depth - c.depth, away = Math.hypot(dx, dd);
          if (away < c.r) {
            const push = (c.r * (1 + random() * 0.25)) / Math.max(away, 1e-4);
            x = c.x + dx * push;
            depth = c.depth + dd * push;
          }
          // Shorter grass between the object and the viewer, so it can be seen.
          const ahead = c.depth - depth;
          if (ahead > -c.r && ahead < c.reach) {
            const side = Math.abs(x - (c.x * depth) / c.depth) / (c.r * 1.7);
            const k = Math.max(0, 1 - side ** 2) * (1 - Math.max(0, ahead) / c.reach) ** 0.5;
            height *= 1 - k * (1 - c.low);
          }
          open *= 1 - 0.5 * Math.max(0, 1 - Math.max(0, away - c.r) / (c.r * 1.1));
        }
        numbers.set([
          x, depth, height, (0.0021 + random() * 0.0022) * (1 + depth * 0.10),
          (random() - 0.5) * 2.3, random() * TAU, 0.10 + random() * 0.55, 0.75 + random() * 0.5,
          Math.min(1, random() * 0.75 + tuft * 0.3), open, 0,
        ], i * 11);
      }
      this.fill(this.near, numbers);
      this.nearCount = nearCount;
      this.far.amount = this.blades - nearCount;
    }

    /** `targets` are big yellow flowers with an ultraviolet bullseye. `decoys` look the same
        to us but have none, and when there are any, no other yellow flower has one either. */
    flowers(random, frame, targets, decoys) {
      const stems = [], petals = [], middles = [];
      const add = (kind, x, depth, height, size, face) => {
        const f = FLOWERS[kind], direction = random() * TAU, lean = face ? 0.04 : 0.08 + random() * 0.22;
        const flex = face ? 0.22 : 0.45, hue = random(), spin = random() * TAU;
        const nx = face ? face[0] : (random() - 0.5) * 0.8 - 0.10;
        const ny = face ? face[1] : 0.52 + random() * 0.34;
        const scale = Math.min(1, 0.97 / Math.hypot(nx, ny));
        const head = [nx * scale, ny * scale, lean, flex];
        stems.push(x, depth, height, 0.0021 * (1 + depth * 0.10), random() - 0.5, direction, lean, flex, 0.4, 0.9, 1);
        for (let i = 0; i < f.petals; i++) {
          const layer = kind === 0 && i > 2 ? 0.88 : 1;
          petals.push(x, depth, height, direction, ...head,
            spin + (i / f.petals) * TAU + (random() - 0.5) * 0.14,
            f.length * size * layer * (0.92 + random() * 0.16), f.half * size, f.cup * (0.85 + random() * 0.3), kind, hue, 1);
        }
        middles.push(x, depth, height, direction, ...head, 0, f.middle * size, 0, f.dome * size, 10 + (kind === PLAIN ? YELLOW : kind), hue, 1);
      };

      this.things.targets = targets;
      targets.forEach((t) => add(YELLOW, t.x, t.depth, t.y, 2.1, [-0.10, 0.34]));
      decoys.forEach((t) => add(PLAIN, t.x, t.depth, t.y, 2.1, [-0.10, 0.34]));
      const aspect = frame.wide / frame.tall;
      const keep = [...Object.values(this.things).flat(), ...decoys].map((t) => ({ on: this.locate(t), depth: t.depth }));
      const other = decoys.length ? PLAIN : YELLOW;
      // Poppies grow in drifts; the others are scattered between them.
      const count = Math.round(this.blades / 48);
      for (let i = 0; i < count; i++) {
        const depth = 1.15 + 13.5 * random() ** 1.25;
        const x = (random() * 2 - 1) * depth * frame.wide * 1.1;
        const drift = Math.sin(x * 0.9 + depth * 0.55 + 1.0) + Math.sin(depth * 1.3 - x * 0.5);
        const roll = random();
        const kind = drift > 0.1 ? (roll < 0.80 ? 0 : roll < 0.90 ? 3 : 1) : roll < 0.16 ? 0 : roll < 0.44 ? 1 : roll < 0.66 ? other : 3;
        const height = 0.21 + random() * 0.17;
        const size = (0.85 + random() * 0.4) * (1 + depth * 0.045);
        const head = this.locate({ x, y: height, depth, r: 0.05 * size });
        const inTheWay = keep.some(({ on, depth: d }) =>
          depth < d + 0.2 && Math.hypot(head.x - on.x, (head.y - on.y) / aspect) < (on.r + head.r) * 1.6);
        if (!inTheWay) add(kind, x, depth, height, size);
      }
      this.fill(this.stems, stems);
      this.fill(this.petals, petals);
      this.fill(this.middles, middles);
    }

    /** A harvest mouse made of soft shapes. */
    mouse(out, x, depth, yaw, grow = 1.35) {
      const fur = [0.145, 0.098, 0.040], skin = [0.30, 0.15, 0.10];
      const add = (along, y, across, rx, ry, rz, heat, kind, paint, gloss = 0, pitch = 0) => {
        const c = Math.cos(yaw), s = Math.sin(yaw);
        out.push(x + (along * c - across * s) * grow, y * grow, depth + (along * s + across * c) * grow, heat,
          rx * grow, ry * grow, rz * grow, 0.05, yaw, pitch, kind, ...paint, gloss);
      };
      add(-0.045, 0.052, 0, 0.056, 0.047, 0.044, 1, 1, fur, 0, 0.12); // rump
      add(0.010, 0.054, 0, 0.055, 0.043, 0.040, 1, 1, fur);
      add(0.066, 0.068, 0, 0.036, 0.031, 0.030, 1, 1, fur, 0, -0.10); // head
      add(0.098, 0.060, 0, 0.022, 0.0155, 0.016, 0.95, 1, fur, 0, -0.25); // snout
      add(0.117, 0.055, 0, 0.0042, 0.004, 0.0045, 0.8, 0, skin, 0.2);
      for (const side of [-1, 1]) {
        add(0.048, 0.098, side * 0.021, 0.0055, 0.0175, 0.0145, 0.9, 0, skin, 0.02, 0.25); // ears
        add(0.080, 0.074, side * 0.0245, 0.0052, 0.0052, 0.0045, 0.9, 0, [0.004, 0.004, 0.005], 0.9); // eyes
        add(0.050, 0.014, side * 0.022, 0.016, 0.009, 0.008, 0.8, 0, skin);
        add(-0.030, 0.012, side * 0.034, 0.024, 0.010, 0.010, 0.8, 0, skin);
      }
      for (let i = 0; i < 22; i++) { // tail
        const k = i / 21;
        add(-0.095 - k * 0.085, 0.040 + Math.sin(k * 2.6) * 0.040 + k * 0.03, Math.sin(k * 3.0) * 0.045, 0.0062, 0.0040 - k * 0.002, 0.0040 - k * 0.002, 0.6, 0, skin);
      }
    }

    /** A tawny owl sitting on a post. */
    owl(out, x, y, depth) {
      const brown = [0.090, 0.056, 0.028], pale = [0.30, 0.23, 0.145], black = [0.004, 0.004, 0.005];
      const add = (dx, dy, dd, rx, ry, rz, kind, paint, gloss = 0, pitch = 0) =>
        out.push(x + dx, y + dy, depth + dd, 0.9, rx, ry, rz, 0.05, 0, pitch, kind, ...paint, gloss);
      add(0, 0.165, 0, 0.115, 0.175, 0.105, 2, brown);
      add(0, 0.150, -0.030, 0.085, 0.135, 0.085, 2, pale); // breast
      add(-0.098, 0.150, 0.005, 0.040, 0.150, 0.085, 2, brown, 0, -0.10); // wings
      add(0.098, 0.150, 0.005, 0.040, 0.150, 0.085, 2, brown, 0, 0.10);
      add(0, 0.360, -0.005, 0.112, 0.096, 0.100, 2, brown); // head
      for (const side of [-1, 1]) {
        add(side * 0.043, 0.360, -0.072, 0.047, 0.055, 0.036, 0, pale);
        add(side * 0.043, 0.364, -0.099, 0.0175, 0.0185, 0.013, 0, black, 0.9);
        add(side * 0.035, 0.005, -0.050, 0.020, 0.014, 0.030, 0, pale);
      }
      add(0, 0.335, -0.112, 0.0095, 0.021, 0.014, 0, [0.30, 0.22, 0.06], 0.1);
      add(0, -0.035, 0.070, 0.050, 0.095, 0.022, 2, brown);
    }

    /** Stand one letter in the middle of each strip. */
    wordmark(word, frame) {
      const { gl } = this;
      this.word = word;
      if (!word) return;
      const slot = (2 * LETTERS_AT * frame.wide) / word.length;
      const base = 0.25, width = slot * 0.76;
      const top = EYE_HEIGHT + (0.80 - frame.shift) * frame.tall * LETTERS_AT;
      const height = Math.min(top - base, slot * 2.35);
      const stroke = Math.min(width * 0.27, height * 0.155);
      const cell = 256, tall = 640, pad = 12;
      const canvas = document.createElement("canvas");
      canvas.width = cell * word.length;
      canvas.height = tall;
      const ink = canvas.getContext("2d");
      const w = cell - pad * 2, h = tall - pad * 2;
      const corners = [];
      [...word].forEach((letter, i) => {
        ink.setTransform(w / width, 0, 0, h / height, i * cell + pad, pad);
        drawLetter(ink, letter, width, height, stroke);
        const mid = (i + 0.5) * slot - LETTERS_AT * frame.wide;
        const px = (width * pad) / w, py = (height * pad) / h;
        const [l, r, b, t] = [mid - width / 2 - px, mid + width / 2 + px, base - py, base + height + py];
        const [u0, u1] = [i / word.length, (i + 1) / word.length];
        corners.push(l, b, u0, 1, r, b, u1, 1, l, t, u0, 0, r, b, u1, 1, r, t, u1, 0, l, t, u0, 0);
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, this.letters.vertices);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW);
      this.letters.count = corners.length / 4;
      if (this.ink) gl.deleteTexture(this.ink);
      this.ink = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.ink);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }

    /** Where a thing appears on screen: x and y from 0 to 1 (y down), and its size as a share of the width. */
    locate({ x, y, depth, r }) {
      const { wide, tall, shift } = this.view;
      return {
        x: 0.5 + x / depth / wide / 2,
        y: 0.5 - ((y - EYE_HEIGHT) / depth / tall + shift) / 2,
        r: r / depth / wide / 2,
      };
    }

    resize(width, height) {
      if (this.width === width && this.height === height) return;
      const { gl } = this;
      this.width = width;
      this.height = height;
      if (this.color) {
        this.color.free();
        this.hidden.free();
        this.buffers.forEach((b) => gl.deleteRenderbuffer(b));
        gl.deleteFramebuffer(this.frame);
      }
      this.color = U.target(gl, width, height, { srgb: true, mips: true });
      this.hidden = U.target(gl, width, height, { mips: true });
      const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
      this.frame = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
      this.buffers = [
        [gl.SRGB8_ALPHA8, gl.COLOR_ATTACHMENT0],
        [gl.RGBA8, gl.COLOR_ATTACHMENT1],
        [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
      ].map(([format, attachment]) => {
        const buffer = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
        return buffer;
      });
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    }

    use(name) {
      const { gl, view } = this;
      const { handle, at } = this.programs[name];
      gl.useProgram(handle);
      const { wide, tall, shift } = view;
      const [sway, rise] = this.sway;
      gl.uniform4f(at.uProjection, 1 / wide, 1 / tall, shift + rise / (LETTERS_AT * tall), sway / (LETTERS_AT * wide));
      gl.uniform3f(at.uCamera, sway, EYE_HEIGHT + rise, 0);
      gl.uniform1f(at.uTime, this.time);
      gl.uniform1f(at.uWind, 0.8);
      gl.uniform2f(at.uSize, this.width, this.height);
      gl.uniform3f(at.uSunDirection, -0.60, 0.45, -0.66);
      gl.uniform1f(at.uHazeDensity, 0.017);
      for (const uniform in this.daylight) {
        const value = this.daylight[uniform];
        if (value.length === 3) gl.uniform3fv(at[uniform], value);
        else gl.uniform1f(at[uniform], value[0]);
      }
      return at;
    }

    drawEach(mesh, amount = mesh.amount) {
      const { gl } = this;
      if (!amount) return;
      gl.bindVertexArray(mesh.array);
      gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0, amount);
    }

    /** Point the per-instance attributes of `mesh` at a later instance. */
    startAt(mesh, first) {
      const { gl } = this;
      gl.bindVertexArray(mesh.array);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.instances);
      let offset = first * mesh.span * 4;
      mesh.each.forEach((size, i) => {
        gl.vertexAttribPointer(mesh.first + i, size, gl.FLOAT, false, mesh.span * 4, offset);
        offset += size * 4;
      });
    }

    /** Draw one moment. Returns a source for Eyes.draw. */
    draw(width, height, time, sway = [0, 0]) {
      const { gl } = this;
      this.resize(width, height);
      this.time = time;
      this.sway = sway;
      this.daylight = daylight(this.hour);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
      gl.viewport(0, 0, width, height);
      gl.disable(gl.SCISSOR_TEST);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      // Near things first, so that whatever they hide is never shaded.
      this.use("solid");
      this.drawEach(this.rounds);
      this.drawEach(this.boxes);
      this.use("petal");
      this.drawEach(this.petals);
      this.drawEach(this.middles);
      this.use("blade");
      gl.bindVertexArray(this.stems.array);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, this.stems.count, this.stems.amount);
      gl.bindVertexArray(this.near.array);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, this.near.count, this.nearCount);
      this.startAt(this.far, this.nearCount);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, this.far.count, this.far.amount);
      if (this.word) {
        const at = this.use("letter");
        U.useTexture(gl, 0, this.ink, at.uLetters);
        gl.uniform1f(at.uDepth, LETTERS_AT);
        gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.bindVertexArray(this.letters.array);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, this.letters.count, 16);
        gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      }
      gl.bindVertexArray(this.empty);
      this.use("ground");
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.depthMask(false);
      this.use("sky");
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthMask(true);
      return this.resolve();
    }

    /** Smooth the edges and hand the result over as ordinary textures. */
    resolve() {
      const { gl, width, height } = this;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.frame);
      [this.color, this.hidden].forEach((target, i) => {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.frame);
        gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      });
      for (const target of [this.color, this.hidden]) {
        gl.bindTexture(gl.TEXTURE_2D, target.texture);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      return {
        color: this.color.texture, hidden: this.hidden.texture,
        width, height, pixelsPerDegree: width / this.view.degrees,
      };
    }
  };
})();
