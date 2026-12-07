// WebGL real-time photo grading engine + pure state & LR slider helpers.
// Uses the exact same WebGL fragment shader for lightweight preview proxies
// and full-resolution JPEG Fine export (100% WYSIWYG, zero server cost).

export const HSL_CHANNELS = [
  { key: 'red', label: 'Red', swatch: '#ef4444', centerDeg: 0 },
  { key: 'orange', label: 'Orange', swatch: '#f97316', centerDeg: 30 },
  { key: 'yellow', label: 'Yellow', swatch: '#eab308', centerDeg: 60 },
  { key: 'green', label: 'Green', swatch: '#22c55e', centerDeg: 120 },
  { key: 'aqua', label: 'Aqua', swatch: '#06b6d4', centerDeg: 180 },
  { key: 'blue', label: 'Blue', swatch: '#3b82f6', centerDeg: 225 },
  { key: 'purple', label: 'Purple', swatch: '#a855f7', centerDeg: 275 },
  { key: 'magenta', label: 'Magenta', swatch: '#ec4899', centerDeg: 320 },
];

export function createDefaultEditSettings() {
  const hsl = {};
  for (const ch of HSL_CHANNELS) {
    hsl[ch.key] = { h: 0, s: 0, l: 0 };
  }
  return {
    exposure: 0,    // -4.00 .. +4.00 EV
    contrast: 0,    // -100 .. +100
    highlights: 0,  // -100 .. +100
    shadows: 0,     // -100 .. +100
    whites: 0,      // -100 .. +100
    blacks: 0,      // -100 .. +100
    temp: 0,        // -100 .. +100
    tint: 0,        // -100 .. +100
    vibrance: 0,    // -100 .. +100
    saturation: 0,  // -100 .. +100
    texture: 0,     // -100 .. +100
    clarity: 0,     // -100 .. +100
    dehaze: 0,      // -100 .. +100
    hsl,
  };
}

export function cloneEditSettings(settings) {
  const base = createDefaultEditSettings();
  if (!settings || typeof settings !== 'object') return base;
  for (const key of Object.keys(base)) {
    if (key === 'hsl') continue;
    const val = Number(settings[key]);
    if (Number.isFinite(val)) base[key] = val;
  }
  if (settings.hsl && typeof settings.hsl === 'object') {
    for (const ch of HSL_CHANNELS) {
      const src = settings.hsl[ch.key];
      if (!src || typeof src !== 'object') continue;
      base.hsl[ch.key] = {
        h: Number.isFinite(Number(src.h)) ? Number(src.h) : 0,
        s: Number.isFinite(Number(src.s)) ? Number(src.s) : 0,
        l: Number.isFinite(Number(src.l)) ? Number(src.l) : 0,
      };
    }
  }
  return base;
}

export function hasActiveEdits(settings) {
  if (!settings || typeof settings !== 'object') return false;
  const keys = [
    'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
    'temp', 'tint', 'vibrance', 'saturation', 'texture', 'clarity', 'dehaze',
  ];
  for (const k of keys) {
    if (Math.abs(Number(settings[k] || 0)) > 0.0001) return true;
  }
  if (settings.hsl && typeof settings.hsl === 'object') {
    for (const ch of HSL_CHANNELS) {
      const c = settings.hsl[ch.key];
      if (!c) continue;
      if (Math.abs(Number(c.h || 0)) > 0.0001) return true;
      if (Math.abs(Number(c.s || 0)) > 0.0001) return true;
      if (Math.abs(Number(c.l || 0)) > 0.0001) return true;
    }
  }
  return false;
}

export function clampSliderValue(value, min, max, step = 1) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.min(max, Math.max(min, num));
  if (!step || step <= 0) return clamped;
  const inv = Math.round(1 / step);
  if (inv > 1 && Math.abs(inv * step - 1) < 1e-6) {
    return Math.round(clamped * inv) / inv;
  }
  return Math.round(clamped / step) * step;
}

/**
 * Lightroom-style tap-step behavior (works identically for touch, stylus, and mouse):
 * Quick click/tap to the right of the thumb increments by +tapStep (default +5);
 * quick click/tap to the left of the thumb decrements by -tapStep (default -5).
 */
export function computeLrSliderTapValue({
  currentValue,
  tapRatio,
  min,
  max,
  step = 1,
  tapStep = 5,
}) {
  const span = max - min;
  if (span <= 0) return min;
  const thumbRatio = (currentValue - min) / span;
  const delta = tapRatio >= thumbRatio ? Math.abs(tapStep) : -Math.abs(tapStep);
  return clampSliderValue(currentValue + delta, min, max, step);
}

const VERTEX_SHADER_SRC = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `
precision highp float;

uniform sampler2D u_tex;
uniform vec2 u_texelSize;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;
uniform float u_temp;
uniform float u_tint;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_texture;
uniform float u_clarity;
uniform float u_dehaze;
uniform vec3 u_hsl[8]; // x=hue(-1..1), y=sat(-1..1), z=lum(-1..1)

varying vec2 v_uv;

vec3 srgbToLinear(vec3 c) {
  return pow(max(c, 0.0), vec3(2.2));
}

vec3 linearToSrgb(vec3 c) {
  return pow(max(c, 0.0), vec3(1.0 / 2.2));
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 rgbToHsl(vec3 c) {
  float maxC = max(max(c.r, c.g), c.b);
  float minC = min(min(c.r, c.g), c.b);
  float h = 0.0;
  float s = 0.0;
  float l = 0.5 * (maxC + minC);
  float d = maxC - minC;
  if (d > 1e-5) {
    s = l > 0.5 ? d / (2.0 - maxC - minC) : d / (maxC + minC);
    if (maxC == c.r) {
      h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
    } else if (maxC == c.g) {
      h = (c.b - c.r) / d + 2.0;
    } else {
      h = (c.r - c.g) / d + 4.0;
    }
    h /= 6.0;
  }
  return vec3(h, s, l);
}

float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}

vec3 hslToRgb(vec3 hsl) {
  float h = hsl.x;
  float s = hsl.y;
  float l = hsl.z;
  if (s <= 1e-5) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(
    hue2rgb(p, q, h + 1.0 / 3.0),
    hue2rgb(p, q, h),
    hue2rgb(p, q, h - 1.0 / 3.0)
  );
}

float hueWeight(float hDeg, float centerDeg, float widthDeg) {
  float diff = abs(hDeg - centerDeg);
  diff = min(diff, 360.0 - diff);
  float t = clamp(1.0 - diff / widthDeg, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

vec3 sampleBlur(vec2 uv, float radius) {
  vec2 d = u_texelSize * radius;
  vec3 sum = texture2D(u_tex, uv).rgb * 0.25;
  sum += texture2D(u_tex, uv + vec2(d.x, 0.0)).rgb * 0.125;
  sum += texture2D(u_tex, uv - vec2(d.x, 0.0)).rgb * 0.125;
  sum += texture2D(u_tex, uv + vec2(0.0, d.y)).rgb * 0.125;
  sum += texture2D(u_tex, uv - vec2(0.0, d.y)).rgb * 0.125;
  sum += texture2D(u_tex, uv + vec2(d.x, d.y)).rgb * 0.0625;
  sum += texture2D(u_tex, uv + vec2(-d.x, d.y)).rgb * 0.0625;
  sum += texture2D(u_tex, uv + vec2(d.x, -d.y)).rgb * 0.0625;
  sum += texture2D(u_tex, uv + vec2(-d.x, -d.y)).rgb * 0.0625;
  return sum;
}

void main() {
  vec3 col = texture2D(u_tex, v_uv).rgb;

  // 1. Presence pre-pass in sRGB space (Texture = fine micro-contrast, Clarity = midtone local contrast)
  if (abs(u_texture) > 0.001) {
    vec3 fineBlur = sampleBlur(v_uv, 1.25);
    vec3 detail = col - fineBlur;
    col = clamp(col + detail * (u_texture * 0.55), 0.0, 1.0);
  }
  if (abs(u_clarity) > 0.001) {
    vec3 midBlur = sampleBlur(v_uv, 4.5);
    float y = luma(col);
    float midMask = clamp(1.0 - abs(y - 0.5) * 1.8, 0.15, 1.0);
    col = clamp(col + (col - midBlur) * (u_clarity * 0.45 * midMask), 0.0, 1.0);
  }

  // 2. Linear-light Exposure + White Balance (Temp / Tint)
  vec3 lin = srgbToLinear(col);
  lin *= pow(2.0, u_exposure);

  // Smooth warm/cool + green/magenta channel gains
  float tWarm = u_temp * 0.24;
  float tTint = u_tint * 0.18;
  vec3 wbGain = vec3(
    1.0 + tWarm + tTint * 0.35,
    1.0 - tTint * 0.55,
    1.0 - tWarm + tTint * 0.35
  );
  lin *= max(wbGain, vec3(0.2));

  // Soft highlight rolloff before returning to perceptual space
  col = linearToSrgb(clamp(lin, 0.0, 4.0));
  col = clamp(col, 0.0, 1.0);

  // 3. Dehaze (atmospheric dark-channel lift / cut + subtle contrast)
  if (abs(u_dehaze) > 0.001) {
    float minCh = min(min(col.r, col.g), col.b);
    float dh = u_dehaze * 0.38;
    if (dh > 0.0) {
      float t = max(1.0 - dh * minCh, 0.35);
      col = clamp((col - dh * 0.32 * minCh) / t, 0.0, 1.0);
    } else {
      col = mix(col, vec3(0.86, 0.89, 0.94), -dh * 0.45);
    }
  }

  // 4. Tonal Regions: Shadows, Highlights, Blacks, Whites
  float y = luma(col);
  float shadowMask = pow(1.0 - y, 2.2);
  float highlightMask = pow(y, 2.2);
  float blackMask = pow(1.0 - y, 4.5);
  float whiteMask = pow(y, 4.5);

  float toneDelta =
    u_shadows * 0.38 * shadowMask +
    u_highlights * 0.34 * highlightMask +
    u_blacks * 0.22 * blackMask +
    u_whites * 0.22 * whiteMask;

  col = clamp(col + toneDelta, 0.0, 1.0);

  // 5. Contrast (smooth S-curve around 0.5)
  if (abs(u_contrast) > 0.001) {
    float c = u_contrast * 0.55;
    vec3 sCurve = col * col * (3.0 - 2.0 * col);
    col = clamp(mix(col, sCurve, c), 0.0, 1.0);
  }

  // 6. 8-Channel HSL (Red, Orange, Yellow, Green, Aqua, Blue, Purple, Magenta)
  vec3 hsl = rgbToHsl(col);
  if (hsl.y > 0.01) {
    float hDeg = hsl.x * 360.0;
    float w0 = hueWeight(hDeg, 0.0, 35.0);
    float w1 = hueWeight(hDeg, 30.0, 35.0);
    float w2 = hueWeight(hDeg, 60.0, 40.0);
    float w3 = hueWeight(hDeg, 120.0, 55.0);
    float w4 = hueWeight(hDeg, 180.0, 45.0);
    float w5 = hueWeight(hDeg, 225.0, 48.0);
    float w6 = hueWeight(hDeg, 275.0, 45.0);
    float w7 = hueWeight(hDeg, 320.0, 42.0);

    vec3 adj =
      u_hsl[0] * w0 +
      u_hsl[1] * w1 +
      u_hsl[2] * w2 +
      u_hsl[3] * w3 +
      u_hsl[4] * w4 +
      u_hsl[5] * w5 +
      u_hsl[6] * w6 +
      u_hsl[7] * w7;

    hsl.x = fract(hsl.x + adj.x * (30.0 / 360.0));
    hsl.y = clamp(hsl.y * (1.0 + adj.y * 0.85), 0.0, 1.0);
    hsl.z = clamp(hsl.z + adj.z * 0.28 * hsl.y, 0.0, 1.0);
    col = hslToRgb(hsl);
  }

  // 7. Vibrance (skin-tone-aware saturation boost) & Saturation
  float gray = luma(col);
  if (abs(u_vibrance) > 0.001) {
    float maxC = max(max(col.r, col.g), col.b);
    float minC = min(min(col.r, col.g), col.b);
    float sat = maxC - minC;
    // Gently protect warm skin-tone oranges from over-saturation
    float skinProtect = 1.0 - 0.35 * clamp((col.r - col.b) * 2.0, 0.0, 1.0);
    float vibAmt = u_vibrance * 0.65 * (1.0 - sat) * skinProtect;
    col = clamp(mix(vec3(gray), col, 1.0 + vibAmt), 0.0, 1.0);
  }
  if (abs(u_saturation) > 0.001) {
    col = clamp(mix(vec3(gray), col, 1.0 + u_saturation * 0.85), 0.0, 1.0);
  }

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function createProgram(gl) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) || 'Program link error';
    gl.deleteProgram(prog);
    throw new Error(info);
  }
  return prog;
}

export class WebGLPhotoRenderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL is not supported on this browser.');
    this.canvas = canvas;
    this.gl = gl;
    this.program = createProgram(gl);
    this.texture = null;
    this.imageWidth = 0;
    this.imageHeight = 0;

    // Full-screen quad (pos + flipped UV for top-left image origin)
    const quad = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]);
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(this.program, 'a_pos');
    const aUv = gl.getAttribLocation(this.program, 'a_uv');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);

    this.uniforms = {
      tex: gl.getUniformLocation(this.program, 'u_tex'),
      texelSize: gl.getUniformLocation(this.program, 'u_texelSize'),
      exposure: gl.getUniformLocation(this.program, 'u_exposure'),
      contrast: gl.getUniformLocation(this.program, 'u_contrast'),
      highlights: gl.getUniformLocation(this.program, 'u_highlights'),
      shadows: gl.getUniformLocation(this.program, 'u_shadows'),
      whites: gl.getUniformLocation(this.program, 'u_whites'),
      blacks: gl.getUniformLocation(this.program, 'u_blacks'),
      temp: gl.getUniformLocation(this.program, 'u_temp'),
      tint: gl.getUniformLocation(this.program, 'u_tint'),
      vibrance: gl.getUniformLocation(this.program, 'u_vibrance'),
      saturation: gl.getUniformLocation(this.program, 'u_saturation'),
      texture: gl.getUniformLocation(this.program, 'u_texture'),
      clarity: gl.getUniformLocation(this.program, 'u_clarity'),
      dehaze: gl.getUniformLocation(this.program, 'u_dehaze'),
      hsl: gl.getUniformLocation(this.program, 'u_hsl[0]'),
    };
  }

  get maxTextureSize() {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) || 4096;
  }

  setImage(source) {
    const gl = this.gl;
    if (this.texture) {
      gl.deleteTexture(this.texture);
      this.texture = null;
    }
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    this.imageWidth = w;
    this.imageHeight = h;

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.texture = tex;
  }

  render(settings) {
    if (!this.texture || !this.imageWidth || !this.imageHeight) return;
    const gl = this.gl;
    const u = this.uniforms;
    const s = settings || createDefaultEditSettings();

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(u.tex, 0);
    gl.uniform2f(u.texelSize, 1 / this.imageWidth, 1 / this.imageHeight);

    gl.uniform1f(u.exposure, Number(s.exposure || 0));
    gl.uniform1f(u.contrast, Number(s.contrast || 0) / 100);
    gl.uniform1f(u.highlights, Number(s.highlights || 0) / 100);
    gl.uniform1f(u.shadows, Number(s.shadows || 0) / 100);
    gl.uniform1f(u.whites, Number(s.whites || 0) / 100);
    gl.uniform1f(u.blacks, Number(s.blacks || 0) / 100);
    gl.uniform1f(u.temp, Number(s.temp || 0) / 100);
    gl.uniform1f(u.tint, Number(s.tint || 0) / 100);
    gl.uniform1f(u.vibrance, Number(s.vibrance || 0) / 100);
    gl.uniform1f(u.saturation, Number(s.saturation || 0) / 100);
    gl.uniform1f(u.texture, Number(s.texture || 0) / 100);
    gl.uniform1f(u.clarity, Number(s.clarity || 0) / 100);
    gl.uniform1f(u.dehaze, Number(s.dehaze || 0) / 100);

    const hslFlat = new Float32Array(24);
    for (let i = 0; i < HSL_CHANNELS.length; i += 1) {
      const ch = s.hsl?.[HSL_CHANNELS[i].key];
      hslFlat[i * 3] = Number(ch?.h || 0) / 100;
      hslFlat[i * 3 + 1] = Number(ch?.s || 0) / 100;
      hslFlat[i * 3 + 2] = Number(ch?.l || 0) / 100;
    }
    gl.uniform3fv(u.hsl, hslFlat);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  destroy() {
    const gl = this.gl;
    if (this.texture) {
      gl.deleteTexture(this.texture);
      this.texture = null;
    }
    if (this.buffer) gl.deleteBuffer(this.buffer);
    if (this.program) gl.deleteProgram(this.program);
  }
}

export async function createPreviewProxy(file, maxEdge = 1600) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const w = bitmap.width;
    const h = bitmap.height;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const pw = Math.max(1, Math.round(w * scale));
    const ph = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, pw, ph);

    const blob = await new Promise((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.86);
    });
    const finalBlob = blob || await new Promise((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88);
    });
    const thumbScale = Math.min(1, 220 / Math.max(w, h));
    const tw = Math.max(1, Math.round(w * thumbScale));
    const th = Math.max(1, Math.round(h * thumbScale));
    const tCanvas = document.createElement('canvas');
    tCanvas.width = tw;
    tCanvas.height = th;
    tCanvas.getContext('2d').drawImage(bitmap, 0, 0, tw, th);
    const thumbBlob = await new Promise((resolve) => {
      tCanvas.toBlob((b) => resolve(b), 'image/webp', 0.72);
    });

    return {
      proxyUrl: URL.createObjectURL(finalBlob),
      thumbUrl: URL.createObjectURL(thumbBlob || finalBlob),
      width: w,
      height: h,
      proxyBytes: finalBlob?.size || 0,
    };
  } finally {
    bitmap.close();
  }
}

export async function renderEditedImageBlob(
  file,
  settings,
  { format = 'jpeg', quality = 0.9, maxEdge = 0 } = {},
) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const canvas = document.createElement('canvas');
  let renderer = null;
  try {
    renderer = new WebGLPhotoRenderer(canvas);
    const maxTex = renderer.maxTextureSize;
    const targetLimit = maxEdge > 0 ? Math.min(maxEdge, maxTex) : maxTex;
    let source = bitmap;
    let downscaledCanvas = null;

    if (bitmap.width > targetLimit || bitmap.height > targetLimit) {
      const scale = targetLimit / Math.max(bitmap.width, bitmap.height);
      downscaledCanvas = document.createElement('canvas');
      downscaledCanvas.width = Math.max(1, Math.round(bitmap.width * scale));
      downscaledCanvas.height = Math.max(1, Math.round(bitmap.height * scale));
      downscaledCanvas.getContext('2d').drawImage(bitmap, 0, 0, downscaledCanvas.width, downscaledCanvas.height);
      source = downscaledCanvas;
    }

    renderer.setImage(source);
    renderer.render(settings);

    const mime = format === 'webp' ? 'image/webp' : 'image/jpeg';
    const clampedQuality = Math.min(1, Math.max(0.1, Number(quality) || 0.9));

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error(`Could not encode ${format.toUpperCase()} output.`))),
        mime,
        clampedQuality,
      );
    });
    return blob;
  } finally {
    if (renderer) renderer.destroy();
    canvas.width = 1;
    canvas.height = 1;
    bitmap.close();
  }
}

export async function renderFullResJpegBlob(file, settings, quality = 0.9) {
  return renderEditedImageBlob(file, settings, { format: 'jpeg', quality, maxEdge: 0 });
}
