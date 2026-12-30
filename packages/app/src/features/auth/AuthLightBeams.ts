import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Component } from "effect/ui";
import { Mount } from "effect/ui";
import { Html } from "effect/ui/html";

const FRAME_MS = 1000 / 30;
const MAX_PIXEL_RATIO = 1.5;

/** The still picture is a moment of the same scene, chosen because it looks good. */
const STILL_SECONDS = 4;

const VERTEX = `
attribute vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }
`;

/**
 * The light of the site's home page: slanted beams in Peal's yellow, lavender, and blue, seen
 * through ribbed glass. The dark theme drops most of the yellow, which turns green on black.
 */
const FRAGMENT = `
precision highp float;
uniform vec2 size;
uniform float ratio;
uniform float time;
uniform bool dark;

const vec3 YELLOW = vec3(1.0, 0.792, 0.0);
const vec3 CREAM = vec3(1.0, 0.886, 0.62);
const vec3 HAZE = vec3(0.985, 0.875, 0.93);
const vec3 LAVENDER = vec3(0.573, 0.471, 0.961);
const vec3 BLUE = vec3(0.255, 0.369, 0.933);
const float SLANT = 0.268;
const float SLAT = 54.0;

float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float bell(float x) { return exp(-x * x); }

vec3 ramp(float t) {
  vec3 c = mix(YELLOW, CREAM, smoothstep(0.12, 0.34, t));
  c = mix(c, HAZE, smoothstep(0.3, 0.44, t));
  c = mix(c, LAVENDER, smoothstep(0.42, 0.6, t));
  return mix(c, BLUE, smoothstep(0.6, 0.8, t));
}

vec3 nightRamp(float t) {
  vec3 c = mix(LAVENDER, BLUE, smoothstep(0.35, 0.72, t));
  return mix(vec3(1.0, 0.76, 0.32), c, smoothstep(0.02, 0.24, t));
}

vec4 over(vec4 a, vec4 b) {
  float alpha = a.a + b.a * (1.0 - a.a);
  return vec4(mix(b.rgb, a.rgb, a.a / max(alpha, 0.001)), alpha);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y * ratio - gl_FragCoord.y) / ratio;
  float u = p.x + p.y * SLANT;
  float id = floor(u / SLAT);
  float f = fract(u / SLAT);
  float bent = (id + 0.5 + (f - 0.5) * 2.1 + (hash(id) - 0.5) * 0.35) * SLAT;

  float across = (bent - sin(time * 0.22) * 26.0 - size.x * 0.22) / (size.x * 0.96);
  float edge = smoothstep(0.0, 0.16, across) * (1.0 - smoothstep(0.84, 1.0, across));
  float down = smoothstep(0.0, size.y * 0.42, p.y + sin(bent * 0.006 + time * 0.35) * 46.0);
  float foot = 1.0 - smoothstep(size.y * 0.6, size.y * 0.84, p.y);
  vec4 light = vec4(dark ? nightRamp(across) : ramp(across), edge * down * foot);
  if (dark) light.a *= 0.8;

  // Every rib is brighter on one side, and ends in a thin line of light.
  light.rgb = mix(light.rgb, vec3(1.0), (dark ? 0.16 : 0.34) * smoothstep(0.62, 1.0, f));
  float line = bell((f - 0.985) * SLAT * 1.15) * light.a * (dark ? 0.26 : 0.55);
  light = over(vec4(1.0, 1.0, 1.0, line), light);
  light.rgb += (hash(p.x * 1.7 + p.y * 91.3) - 0.5) * 0.026;
  gl_FragColor = vec4(light.rgb * light.a, light.a);
}
`;

const buildProgram = (gl: WebGLRenderingContext): WebGLProgram | null => {
  const program = gl.createProgram();
  const sources = [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const;

  for (const [type, source] of sources) {
    const shader = gl.createShader(type);
    if (shader !== null) {
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
  }

  gl.linkProgram(program);

  return gl.getProgramParameter(program, gl.LINK_STATUS) === true ? program : null;
};

const isDarkTheme = (): boolean => document.documentElement.classList.contains("dark");

/** Gives back what draws the light at a moment, or null when the browser can't. */
const createPainter = (canvas: HTMLCanvasElement): ((seconds: number) => void) | null => {
  const gl = canvas.getContext("webgl", { antialias: false, depth: false });
  const program = gl === null ? null : buildProgram(gl);
  if (gl === null || program === null) {
    return null;
  }

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(gl.getAttribLocation(program, "corner"), 2, gl.FLOAT, false, 0, 0);

  const size = gl.getUniformLocation(program, "size");
  const ratio = gl.getUniformLocation(program, "ratio");
  const time = gl.getUniformLocation(program, "time");
  const dark = gl.getUniformLocation(program, "dark");

  return (seconds) => {
    const pixels = Math.min(globalThis.devicePixelRatio, MAX_PIXEL_RATIO);
    const width = Math.round(canvas.clientWidth * pixels);
    const height = Math.round(canvas.clientHeight * pixels);

    // Resizing clears a canvas, so it only happens when the size is new.
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    gl.viewport(0, 0, width, height);
    gl.uniform2f(size, canvas.clientWidth, canvas.clientHeight);
    gl.uniform1f(ratio, pixels);
    gl.uniform1f(time, seconds);
    gl.uniform1i(dark, isDarkTheme() ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
};

/** Moves the light while the page is visible. It stays still for people who asked for less motion. */
const runLightBeams = (canvas: HTMLCanvasElement): (() => void) => {
  const paint = "matchMedia" in globalThis ? createPainter(canvas) : null;
  if (paint === null) {
    return () => undefined;
  }

  const controller = new AbortController();
  const { signal } = controller;
  const lessMotion = globalThis.matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0;
  let last = 0;
  let seconds = STILL_SECONDS;

  const tick = (now: number): void => {
    frame = requestAnimationFrame(tick);

    if (now - last >= FRAME_MS) {
      seconds += Math.min(now - last, 100) / 1000;
      last = now;
      paint(seconds);
    }
  };

  const sync = (): void => {
    cancelAnimationFrame(frame);

    if (!document.hidden && !lessMotion.matches) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  };

  const repaint = (): void => {
    paint(seconds);
  };

  const resized = new ResizeObserver(repaint);
  const themed = new MutationObserver(repaint);
  resized.observe(canvas);
  themed.observe(document.documentElement, { attributeFilter: ["class"] });
  document.addEventListener("visibilitychange", sync, { signal });
  lessMotion.addEventListener("change", sync, { signal });
  sync();

  return () => {
    controller.abort();
    cancelAnimationFrame(frame);
    resized.disconnect();
    themed.disconnect();
  };
};

const LightBeamsMount = Mount.makeStream("AuthLightBeamsMount", {}, (canvas: HTMLCanvasElement) =>
  Stream.callback<typeof Component.noop>(() =>
    Effect.acquireRelease(
      Effect.sync(() => runLightBeams(canvas)),
      (stop) => Effect.sync(stop),
    ),
  ),
);

/** The panel beside the sign-in form: the site's light, and the two lines its home page opens with. */
export const AuthLightBeams = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "PealAuthLightBeams",
  restore: false,
}).make({
  init: () => null,
  update: () => null,
  view: (h) =>
    h.div
      .class(
        "relative flex w-full flex-1 flex-col justify-end overflow-hidden rounded-lg bg-ui-bg-base p-10 shadow-elevation-card-rest",
      )
      .children(
        h.canvas
          .attr("aria-hidden", "true")
          .class("absolute inset-0 h-full w-full")
          .onMount(LightBeamsMount()),
        h.p.class("relative h1-core text-ui-fg-base").children("Turn agents into marketers"),
        h.p
          .class("relative mt-1 max-w-sm txt-medium text-ui-fg-subtle")
          .children(
            "Open-source marketing platform for teams and agents to publish posts, run ads, and see what works.",
          ),
      ),
});
