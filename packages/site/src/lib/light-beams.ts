import { cancelFrame, frame, inView } from "motion";

/**
 * Slanted beams of light in Peal's yellow, lavender, and blue, seen through ribbed glass. Drawn with
 * WebGL on a clear canvas, so any page color shows through. Without WebGL the canvas stays empty and
 * the page looks finished without it.
 */
/** `night` is for a dark page: mostly lavender and blue, because yellow turns green on black. */
const SCENES = { backdrop: 1, footer: 2, hero: 0, night: 3 } as const;

export type BeamScene = keyof typeof SCENES;

const isBeamScene = (value: string): value is BeamScene => value in SCENES;

export const parseBeamScene = (value = "hero"): BeamScene =>
  isBeamScene(value) ? value : "hero";

/** Thirty frames a second. A bit under a thirtieth, because a frame can come slightly early. */
const FRAME_MS = 30;
const MAX_PIXEL_RATIO = 1.5;

/** The still picture is a moment of the same scene, chosen because it looks good. */
const STILL_SECONDS = 4;

const VERTEX = `
attribute vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }
`;

const FRAGMENT = `
precision highp float;
uniform vec2 size;
uniform float ratio;
uniform float time;
uniform int scene;

const vec3 YELLOW = vec3(1.0, 0.792, 0.0);
const vec3 CREAM = vec3(1.0, 0.886, 0.62);
const vec3 HAZE = vec3(0.985, 0.875, 0.93);
const vec3 LAVENDER = vec3(0.573, 0.471, 0.961);
const vec3 BLUE = vec3(0.255, 0.369, 0.933);
const float SLANT = 0.268;

float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float bell(float x) { return exp(-x * x); }

vec3 ramp(float t) {
  vec3 c = mix(YELLOW, CREAM, smoothstep(0.12, 0.34, t));
  c = mix(c, HAZE, smoothstep(0.3, 0.44, t));
  c = mix(c, LAVENDER, smoothstep(0.42, 0.6, t));
  return mix(c, BLUE, smoothstep(0.6, 0.8, t));
}

// One bundle of beams: color across it, and light that grows from its top edge down.
vec4 bundle(float u, float y, float center, float width, float top, float reach) {
  float across = (u - center) / width + 0.5;
  float edge = smoothstep(0.0, 0.16, across) * (1.0 - smoothstep(0.84, 1.0, across));
  float down = smoothstep(top, top + reach, y + sin(u * 0.006 + time * 0.35) * 46.0);
  return vec4(ramp(across), edge * down);
}

vec4 over(vec4 a, vec4 b) {
  float alpha = a.a + b.a * (1.0 - a.a);
  return vec4(mix(b.rgb, a.rgb, a.a / max(alpha, 0.001)), alpha);
}

vec4 hero(float u, vec2 p, vec2 s) {
  float drift = sin(time * 0.22) * 26.0;
  float narrow = smoothstep(1100.0, 500.0, s.x);
  float right = mix(s.x * 0.86, s.x * 1.12, narrow) + drift;
  float top = mix(40.0, 300.0, narrow);
  vec4 main = bundle(u, p.y, right, mix(560.0, 330.0, narrow), top, 360.0);
  vec4 low = bundle(u, p.y, s.x * 0.12 + drift * 0.6, 420.0, s.y * 0.5, 420.0);
  low.a *= 0.85;
  vec4 light = over(main, low);
  light.a *= 1.0 - smoothstep(s.y - 420.0, s.y - 30.0, p.y);
  return light;
}

vec4 backdrop(float u, vec2 p, vec2 s) {
  float t = u / (s.x + s.y * SLANT) + sin(time * 0.18 + p.y * 0.002) * 0.05;
  float sweep = 0.5 + 0.5 * sin(t * 6.2 + 0.9 + p.y * 0.0018);
  vec3 c = ramp(clamp(sweep * 0.8 + 0.06, 0.0, 1.0));
  return vec4(mix(c, HAZE, 0.18 * (1.0 - p.y / s.y)), 1.0);
}

vec4 footer(float id, float f, vec2 p, vec2 s) {
  float up = (s.y - p.y) / s.y;
  float wave = 0.11 * sin(id * 0.31 + time * 0.4) + 0.05 * sin(id * 0.83 - time * 0.27);
  float t = up + wave + (f - 0.5) * 0.1;
  vec3 c = ramp(clamp(0.98 - t * 1.02, 0.0, 1.0));
  return vec4(c, 1.0 - smoothstep(0.58, 0.9, t));
}

vec4 night(float u, vec2 p, vec2 s) {
  float wide = s.x + s.y * SLANT;
  float t = u / wide + sin(time * 0.2 + p.y * 0.003) * 0.04;
  vec3 c = mix(LAVENDER, BLUE, smoothstep(0.35, 0.72, t));
  c = mix(vec3(1.0, 0.76, 0.32), c, smoothstep(0.14, 0.34, t));
  float pulse = 0.55 + 0.45 * sin(t * 13.0 + time * 0.25);
  return vec4(c, mix(0.35, 0.95, pulse));
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y * ratio - gl_FragCoord.y) / ratio;
  float slat = scene == 2 ? 62.0 : 54.0;
  float u = p.x + p.y * SLANT;
  float id = floor(u / slat);
  float f = fract(u / slat);
  float bent = (id + 0.5 + (f - 0.5) * 2.1 + (hash(id) - 0.5) * 0.35) * slat;

  vec4 light;
  if (scene == 0) light = hero(bent, p, size);
  else if (scene == 1) light = backdrop(bent, p, size);
  else if (scene == 2) light = footer(id, f, p, size);
  else light = night(bent, p, size);

  // Every rib is brighter on one side, and ends in a thin line of light.
  float shine = scene == 3 ? 0.16 : 0.34;
  light.rgb = mix(light.rgb, vec3(1.0), shine * smoothstep(0.62, 1.0, f));
  float line = bell((f - 0.985) * slat * 1.15);
  float glow = scene == 0 ? 0.55 * smoothstep(0.0, 260.0, p.y) : shine * 1.6 * light.a;
  light = over(vec4(1.0, 1.0, 1.0, line * glow), light);
  light.rgb += (hash(p.x * 1.7 + p.y * 91.3) - 0.5) * 0.026;
  gl_FragColor = vec4(light.rgb * light.a, light.a);
}
`;

const compile = (
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null => {
  const shader = gl.createShader(type);

  if (shader !== null) {
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
  }

  return shader;
};

const buildProgram = (gl: WebGLRenderingContext): WebGLProgram | null => {
  const program = gl.createProgram();

  for (const shader of [
    compile(gl, gl.VERTEX_SHADER, VERTEX),
    compile(gl, gl.FRAGMENT_SHADER, FRAGMENT),
  ]) {
    if (shader !== null) {
      gl.attachShader(program, shader);
    }
  }

  gl.linkProgram(program);

  return gl.getProgramParameter(program, gl.LINK_STATUS) === true
    ? program
    : null;
};

/** Resizing clears a canvas, so it only happens when the size is new. */
const fitCanvas = (
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): void => {
  if (canvas.width !== width) {
    canvas.width = width;
  }

  if (canvas.height !== height) {
    canvas.height = height;
  }
};

/** Returns a function that draws the scene at a moment, or null when the browser can't. */
const createBeamPainter = (
  canvas: HTMLCanvasElement,
  scene: BeamScene
): ((seconds: number) => void) | null => {
  const gl = canvas.getContext("webgl", { antialias: false, depth: false });
  const program = gl === null ? null : buildProgram(gl);

  if (gl === null || program === null) {
    return null;
  }

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW
  );
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(
    gl.getAttribLocation(program, "corner"),
    2,
    gl.FLOAT,
    false,
    0,
    0
  );
  gl.uniform1i(gl.getUniformLocation(program, "scene"), SCENES[scene]);

  const size = gl.getUniformLocation(program, "size");
  const ratio = gl.getUniformLocation(program, "ratio");
  const time = gl.getUniformLocation(program, "time");

  return (seconds) => {
    const pixels = Math.min(globalThis.devicePixelRatio, MAX_PIXEL_RATIO);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;

    fitCanvas(canvas, Math.round(width * pixels), Math.round(height * pixels));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(size, width, height);
    gl.uniform1f(ratio, pixels);
    gl.uniform1f(time, seconds);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
};

/** Moves the light while it is on screen. It stays still for readers who asked for less motion. */
export const runBeams = (
  canvas: HTMLCanvasElement,
  scene: BeamScene,
  signal: AbortSignal
): void => {
  const paint = createBeamPainter(canvas, scene);

  if (paint === null) {
    return;
  }

  const still = globalThis.matchMedia("(prefers-reduced-motion: reduce)");
  let onScreen = false;
  let last = 0;
  let seconds = STILL_SECONDS;

  const tick = ({ timestamp: now }: { readonly timestamp: number }): void => {
    if (now - last >= FRAME_MS) {
      seconds += Math.min(now - last, 100) / 1000;
      last = now;
      paint(seconds);
    }
  };

  const sync = (): void => {
    cancelFrame(tick);

    if (onScreen && !document.hidden && !still.matches) {
      last = performance.now();
      frame.render(tick, true);
    }
  };

  const stopWatching = inView(canvas, () => {
    onScreen = true;
    sync();

    return () => {
      onScreen = false;
      sync();
    };
  });

  const resized = new ResizeObserver(() => {
    paint(seconds);
  });

  resized.observe(canvas);
  document.addEventListener("visibilitychange", sync, { signal });
  still.addEventListener("change", sync, { signal });
  signal.addEventListener("abort", () => {
    cancelFrame(tick);
    stopWatching();
    resized.disconnect();
  });
};
