import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import heroStationArtworkUrl from '../assets/images/agnks_limon_hero_single_hd_1798575009022.jpg';
import loginStationArtworkUrl from '../assets/images/agnks_limon_login_hd_1798573570213.jpg';

export type StationSceneMode = 'splash' | 'login' | 'screensaver';

interface StationScene3DProps {
  mode: StationSceneMode;
  className?: string;
}

const IMAGE_ASPECT = 16 / 9;

// Module-level reusable helpers (zero GC inside animation loop)
const _pointerTarget = new THREE.Vector2(0, 0);
const _pointerSmooth = new THREE.Vector2(0, 0);

const detectSoftwareWebGL = (): boolean => {
  if (typeof document === 'undefined') return false;
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
};

const STATION_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uIgnition;
  uniform float uIsLogin;

  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec3 pos = position;

    // 2.5D spatial relief: centered canopy and wet foreground asphalt subtly closer
    float centerX = mix(0.50, 0.69, uIsLogin);
    float heroBell = exp(-pow((uv.x - centerX) * 2.4, 2.0) - pow((uv.y - 0.50) * 2.2, 2.0));
    float foregroundLift = smoothstep(0.40, 0.04, uv.y) * 0.24;
    float canopyLift = smoothstep(0.42, 0.78, uv.y) * heroBell * 0.22;
    float depth = heroBell * 0.30 + foregroundLift + canopyLift;

    // Subtle organic 3D breathing relief
    float breathe = sin(uTime * 0.52 + uv.x * 2.4) * 0.022 * heroBell;
    pos.z += depth * 0.48 + breathe;
    pos.z -= (1.0 - uIgnition) * 0.35;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const STATION_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uTexture;
  uniform float uTime;
  uniform vec2 uPointer;
  uniform float uIgnition;
  uniform float uIsLogin; // 1.0 = login split artwork, 0.0 = full-frame HD hero artwork
  uniform vec2 uViewportAspect; // (viewportAspect, imageAspect)
  uniform vec2 uTexelSize;

  varying vec2 vUv;

  // Smooth 5-stop iridescent neon spectrum: Lemon Gold -> Solar Amber -> Electric Lime -> CNG Emerald -> Neon Cyan
  vec3 neonSpectrum(float phase) {
    vec3 lemonGold    = vec3(1.00, 0.91, 0.22);
    vec3 solarAmber   = vec3(1.00, 0.62, 0.12);
    vec3 electricLime = vec3(0.64, 0.98, 0.20);
    vec3 cngEmerald   = vec3(0.08, 0.93, 0.62);
    vec3 neonCyan     = vec3(0.10, 0.88, 1.00);

    float p = fract(phase) * 5.0;
    if (p < 1.0) return mix(lemonGold, solarAmber, smoothstep(0.0, 1.0, p));
    if (p < 2.0) return mix(solarAmber, electricLime, smoothstep(1.0, 2.0, p));
    if (p < 3.0) return mix(electricLime, cngEmerald, smoothstep(2.0, 3.0, p));
    if (p < 4.0) return mix(cngEmerald, neonCyan, smoothstep(3.0, 4.0, p));
    return mix(neonCyan, lemonGold, smoothstep(4.0, 5.0, p));
  }

  // Contrast-aware 5-tap micro-sharpen so every architectural line and reflection stays crisp
  vec3 sampleCrisp(vec2 uv) {
    vec3 center = texture2D(uTexture, uv).rgb;
    vec3 n = texture2D(uTexture, uv + vec2(0.0, uTexelSize.y)).rgb;
    vec3 s = texture2D(uTexture, uv - vec2(0.0, uTexelSize.y)).rgb;
    vec3 e = texture2D(uTexture, uv + vec2(uTexelSize.x, 0.0)).rgb;
    vec3 w = texture2D(uTexture, uv - vec2(uTexelSize.x, 0.0)).rgb;
    vec3 blur = (n + s + e + w) * 0.25;
    vec3 detail = clamp(center - blur, vec3(-0.14), vec3(0.14));
    return clamp(center + detail * 0.36, vec3(0.0), vec3(1.0));
  }

  void main() {
    // Native 1:1 cover-fit mapping with ZERO digital crop/zoom blur
    float vpAspect = uViewportAspect.x;
    float imgAspect = uViewportAspect.y;
    vec2 uv = vUv;

    if (vpAspect > imgAspect) {
      float scaleY = imgAspect / vpAspect;
      uv.y = (uv.y - 0.5) * scaleY + 0.5;
    } else {
      float scaleX = vpAspect / imgAspect;
      // Anchor slightly toward station center on narrow portrait/tablet screens
      float anchorX = mix(0.50, 0.68, uIsLogin);
      uv.x = (uv.x - 0.5) * scaleX + anchorX;
    }

    // Smooth 2.5D depth parallax offset
    float focusX = mix(0.50, 0.69, uIsLogin);
    float approxDepth =
      exp(-pow((uv.x - focusX) * 2.4, 2.0) - pow((uv.y - 0.50) * 2.2, 2.0)) * 0.62 +
      smoothstep(0.38, 0.06, uv.y) * 0.38;
    vec2 parallax = uPointer * (approxDepth - 0.35) * 0.014;
    vec2 sampleUv = clamp(uv - parallax, vec2(0.002), vec2(0.998));

    // Gentle liquid shimmer ripple on wet asphalt reflection area (bottom 26%)
    float wetZone = smoothstep(0.30, 0.05, sampleUv.y);
    vec2 wetOffset = vec2(
      sin(sampleUv.y * 42.0 - uTime * 2.1 + sampleUv.x * 10.0) * 0.0009,
      cos(sampleUv.x * 26.0 + uTime * 1.5) * 0.0005
    ) * wetZone;
    vec3 col = sampleCrisp(clamp(sampleUv + wetOffset, vec2(0.002), vec2(0.998)));

    // ------------------------------------------------------------------
    // 1. Spatial & Chromatic Masks anchored to the real station pixels
    // ------------------------------------------------------------------
    float leftBound = mix(0.04, 0.38, uIsLogin);
    float inStation =
      smoothstep(leftBound, leftBound + 0.08, sampleUv.x) *
      smoothstep(0.99, 0.93, sampleUv.x) *
      smoothstep(0.01, 0.07, sampleUv.y) *
      smoothstep(0.98, 0.90, sampleUv.y);

    // Canopy / Gallery cornice & column zone
    float inCanopyBand =
      smoothstep(leftBound + 0.06, leftBound + 0.14, sampleUv.x) *
      smoothstep(0.95, 0.87, sampleUv.x) *
      smoothstep(0.46, 0.55, sampleUv.y) *
      smoothstep(0.86, 0.74, sampleUv.y);

    // Under-canopy recessed LED spotlights zone
    float inCeilingLights =
      smoothstep(leftBound + 0.12, leftBound + 0.20, sampleUv.x) *
      smoothstep(0.90, 0.82, sampleUv.x) *
      smoothstep(0.47, 0.53, sampleUv.y) *
      smoothstep(0.69, 0.61, sampleUv.y);

    // Holograms, charts, rising beams & top logo zone
    float inUpperHolo =
      smoothstep(leftBound + 0.02, leftBound + 0.10, sampleUv.x) *
      smoothstep(0.97, 0.90, sampleUv.x) *
      smoothstep(0.54, 0.66, sampleUv.y) *
      smoothstep(0.96, 0.86, sampleUv.y);

    float maxC = max(col.r, max(col.g, col.b));
    float minC = min(col.r, min(col.g, col.b));
    float chroma = maxC - minC;
    float luma = dot(col, vec3(0.299, 0.587, 0.114));

    // Bright yellow / golden LED gallery trim, logo sun & asphalt reflections
    float yellowMask =
      smoothstep(0.42, 0.76, col.r) *
      smoothstep(0.36, 0.68, col.g) *
      smoothstep(0.52, 0.24, col.b) *
      smoothstep(0.14, 0.38, chroma) *
      inStation;

    // Electric cyan / emerald / lime accents (canopy neon edge, CNG rings, holograms, wet mirror reflections)
    float cyanEmeraldMask =
      smoothstep(0.28, 0.62, max(col.g, col.b)) *
      smoothstep(0.05, 0.22, max(col.g, col.b) - col.r * 0.82) *
      smoothstep(0.10, 0.32, chroma) *
      inStation;

    // Warm recessed LED spotlights under the gallery ceiling
    float spotMask =
      smoothstep(0.62, 0.90, luma) *
      smoothstep(0.54, 0.82, col.r) *
      inCeilingLights;

    // ------------------------------------------------------------------
    // 2. Flowing Iridescent Neon Gradients & Dual Plasma Sweeps
    // ------------------------------------------------------------------
    float flowCoord =
      sampleUv.x * 1.85 - uTime * 0.26 +
      sin(uTime * 0.42 + sampleUv.y * 3.4) * 0.16;
    vec3 neonWaveA = neonSpectrum(flowCoord);
    vec3 neonWaveB = neonSpectrum(-sampleUv.x * 1.35 + uTime * 0.19 + 0.42);

    // Primary luminous neon pulse racing left-to-right across the gallery roof & mirrored on wet floor
    float sweepA = fract(uTime * 0.21);
    float sweepAX = mix(leftBound, 0.96, sweepA);
    float galleryPulseA = exp(-pow((sampleUv.x - sweepAX) * 9.5, 2.0)) * (inCanopyBand + wetZone * 0.75);

    // Counter-traveling neon cyan/lime pulse racing right-to-left
    float sweepB = fract(-uTime * 0.14 + 0.55);
    float sweepBX = mix(leftBound, 0.96, sweepB);
    float galleryPulseB = exp(-pow((sampleUv.x - sweepBX) * 8.0, 2.0)) * (inCanopyBand + wetZone * 0.65);

    // Launch "ignition wave" sweeping across the entire station
    float ignFront = mix(leftBound - 0.08, 1.08, uIgnition);
    float ignEdge = exp(-pow((sampleUv.x - ignFront) * 11.0, 2.0)) * (1.0 - smoothstep(0.88, 1.0, uIgnition));
    float ignActive = smoothstep(ignFront + 0.04, ignFront - 0.10, sampleUv.x);
    float powerLevel = mix(0.46, 1.0, ignActive);

    // Vivid iridescent gradient flowing along the yellow canopy trim & reflections
    float canopyRipple = 0.36 + 0.28 * sin(uTime * 1.65 + sampleUv.x * 6.5 - sampleUv.y * 2.2);
    vec3 galleryGlow =
      yellowMask *
      mix(neonWaveA, vec3(1.0, 0.94, 0.48), 0.28) *
      (canopyRipple + galleryPulseA * 1.15 + galleryPulseB * 0.55) *
      (0.58 + 0.62 * (inCanopyBand + wetZone * 0.55));

    // Iridescent cyan / emerald / lime neon flow on trim edges, CNG cylinder rings, holograms & wet mirror
    float holoPulse = 0.5 + 0.5 * sin(sampleUv.y * 24.0 - uTime * 3.2 + sampleUv.x * 11.0);
    float wetRipple = 0.5 + 0.5 * sin(sampleUv.x * 18.0 + uTime * 2.4 - sampleUv.y * 20.0);
    vec3 cyanGlow =
      cyanEmeraldMask *
      mix(neonWaveB, vec3(0.18, 0.96, 0.82), 0.35) *
      (0.30 + 0.42 * holoPulse * (0.45 + 0.55 * inUpperHolo) + 0.38 * wetRipple * wetZone + galleryPulseB * 0.95);

    // Warm golden breathing ceiling spotlights + dynamic colorful under-canopy bay wash
    float spotPulse = 0.78 + 0.22 * sin(uTime * 1.9 + sampleUv.x * 10.0 + sampleUv.y * 5.0);
    vec3 ceilingGlow = spotMask * vec3(1.0, 0.92, 0.64) * 0.52 * spotPulse;

    float bayZone =
      exp(-pow((sampleUv.x - focusX) * 3.6, 2.0)) *
      exp(-pow((sampleUv.y - 0.40) * 4.2, 2.0));
    vec3 bayWashColor = neonSpectrum(uTime * 0.085 + sampleUv.x * 0.55);
    vec3 bayWash = bayZone * bayWashColor * (0.075 + 0.035 * sin(uTime * 1.15));

    // Subtle iridescent ambient aurora drifting behind the station roof
    float auraDist = length((sampleUv - vec2(focusX, 0.60)) * vec2(1.3, 1.75));
    float aura = exp(-auraDist * auraDist * 2.5);
    vec3 auraCol = neonSpectrum(uTime * 0.07 + sampleUv.x * 0.45 + sampleUv.y * 0.25);
    vec3 ambientAura = aura * auraCol * (0.085 + 0.03 * sin(uTime * 0.8));

    // Silky diagonal neon highlight ribbon gliding gently across the wet asphalt & glass
    float diagCoord = sampleUv.x * 0.75 + sampleUv.y * 0.55 - fract(uTime * 0.09) * 2.2 + 0.5;
    float diagSheen = exp(-pow(diagCoord * 9.5, 2.0)) * (wetZone * 0.45 + inCanopyBand * 0.30);
    vec3 sheenGlow = diagSheen * neonWaveA * 0.16;

    // Launch ignition front flash
    vec3 ignitionFlash =
      (yellowMask + cyanEmeraldMask * 0.9 + spotMask + inCanopyBand * 0.16) *
      ignEdge * mix(vec3(1.0, 0.92, 0.45), vec3(0.22, 0.96, 0.88), 0.35) * 1.2;

    // Compose final HDR-like glow with soft highlight rolloff so colors stay rich and never clip harshly
    col = col * mix(vec3(0.84, 0.87, 0.92), vec3(1.0), powerLevel);
    vec3 additiveLight =
      (galleryGlow + cyanGlow + ceilingGlow + bayWash + ambientAura + sheenGlow) * powerLevel +
      ignitionFlash;

    // Soft screen-like rolloff keeps crisp texture detail visible inside intense neon glows
    col = col + additiveLight * (1.0 - col * 0.34);

    // Seamless blend into deep #11161C slate at edges & left login column
    vec3 bgSlate = vec3(0.067, 0.086, 0.110); // #11161C
    float leftScrim = smoothstep(0.0, 0.36, vUv.x);
    float loginLeftFade = mix(1.0, mix(0.66, 1.0, leftScrim), uIsLogin);

    float edgeFade =
      smoothstep(0.0, 0.035, sampleUv.x) *
      smoothstep(1.0, 0.965, sampleUv.x) *
      smoothstep(0.0, 0.035, sampleUv.y) *
      smoothstep(1.0, 0.965, sampleUv.y);

    col = mix(bgSlate, col * loginLeftFade, edgeFade);

    // Refined studio vignette
    float vig = smoothstep(1.26, 0.40, length((vUv - 0.5) * vec2(1.22, 1.04)));
    col = mix(bgSlate * 0.90, col, 0.80 + 0.20 * vig);

    gl_FragColor = vec4(col, 1.0);
  }
`;

const PARTICLES_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec2 uPointer;
  uniform float uIgnition;

  attribute float aScale;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aHueOffset;
  attribute float aHueSpeed;
  attribute float aKind; // 0 = bokeh orb/spark, 1 = rising energy mote

  varying float vHue;
  varying float vAlpha;
  varying float vSparkle;
  varying float vKind;

  void main() {
    vec3 pos = position;

    // Hypnotic 3D laminar updraft + gentle orbital swirl
    float verticalSpeed = mix(0.32, 0.62, aKind) * aSpeed;
    float driftY = mod(pos.y + uTime * verticalSpeed + 3.5, 7.0) - 3.5;

    float swirlAngle = uTime * (0.28 + aSpeed * 0.22) + aPhase;
    float swayX = sin(swirlAngle) * mix(0.45, 0.18, aKind) + cos(uTime * 0.17 + aPhase * 1.7) * 0.22;
    float swayZ = cos(swirlAngle * 0.85) * 0.28;

    pos.x += swayX + uPointer.x * (pos.z + 1.4) * 0.28;
    pos.y = driftY + uPointer.y * (pos.z + 1.4) * 0.20;
    pos.z += swayZ;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // Iridescent color shimmer phase continuously shifting per particle
    vHue = fract(aHueOffset + uTime * aHueSpeed + pos.x * 0.055 + driftY * 0.045);

    // Sparkling twinkle modulation
    float wave1 = sin(uTime * (1.8 + aSpeed * 1.7) + aPhase * 2.3);
    float wave2 = cos(uTime * (3.1 + aSpeed * 1.2) + aPhase * 4.1);
    float twinkle = 0.45 + 0.35 * wave1 + 0.20 * wave2;
    vSparkle = smoothstep(0.55, 0.98, 0.5 + 0.5 * wave1 * wave2);

    float edgeFadeY = smoothstep(-3.5, -2.35, driftY) * smoothstep(3.5, 2.35, driftY);
    vAlpha = clamp(twinkle, 0.18, 1.0) * edgeFadeY * (0.25 + 0.75 * uIgnition);
    vKind = aKind;

    float pulseSize = 1.0 + vSparkle * 0.32;
    float size = aScale * pulseSize * uPixelRatio * (19.5 / max(1.4, -mvPosition.z));
    gl_PointSize = clamp(size, 2.2, 42.0);
  }
`;

const PARTICLES_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying float vHue;
  varying float vAlpha;
  varying float vSparkle;
  varying float vKind;

  // Smooth iridescent neon palette for shimmering particles
  vec3 particleNeonColor(float phase) {
    vec3 lemonGold    = vec3(1.00, 0.91, 0.25);
    vec3 warmAmber    = vec3(1.00, 0.68, 0.18);
    vec3 electricLime = vec3(0.68, 1.00, 0.26);
    vec3 cngEmerald   = vec3(0.14, 0.95, 0.66);
    vec3 neonCyan     = vec3(0.18, 0.92, 1.00);

    float p = fract(phase) * 5.0;
    if (p < 1.0) return mix(lemonGold, warmAmber, smoothstep(0.0, 1.0, p));
    if (p < 2.0) return mix(warmAmber, electricLime, smoothstep(1.0, 2.0, p));
    if (p < 3.0) return mix(electricLime, cngEmerald, smoothstep(2.0, 3.0, p));
    if (p < 4.0) return mix(cngEmerald, neonCyan, smoothstep(3.0, 4.0, p));
    return mix(neonCyan, lemonGold, smoothstep(4.0, 5.0, p));
  }

  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    // Elongate rising energy motes subtly vertically while keeping bokeh orbs round
    vec2 shaped = vec2(c.x * mix(1.0, 1.75, vKind), c.y * mix(1.0, 0.85, vKind));
    float d = length(shaped);
    if (d > 0.5) discard;

    // Chromatic iridescent shift between hot core and outer neon halo
    vec3 coreTint = particleNeonColor(vHue);
    vec3 haloTint = particleNeonColor(vHue + 0.18);

    float core = exp(-d * d * 26.0);
    float halo = pow(max(0.0, 1.0 - d * 2.0), 2.3) * 0.62;

    // Subtle 4-point diamond star glint on peak twinkle sparks
    float starCross =
      exp(-abs(c.x) * 24.0) * exp(-abs(c.y) * 5.5) +
      exp(-abs(c.y) * 24.0) * exp(-abs(c.x) * 5.5);
    float star = starCross * vSparkle * (1.0 - vKind) * 0.42;

    vec3 col = mix(haloTint, coreTint, smoothstep(0.45, 0.12, d));
    col = mix(col, vec3(1.0, 0.99, 0.94), clamp(core * 0.62 + star * 0.5, 0.0, 1.0));

    float alpha = (core + halo + star) * vAlpha;
    gl_FragColor = vec4(col, alpha);
  }
`;

export const StationScene3D: React.FC<StationScene3DProps> = ({ mode, className = '' }) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const modeRef = useRef<StationSceneMode>(mode);
  modeRef.current = mode;

  const isLoginMode = mode === 'login';
  const activeArtworkUrl = isLoginMode ? loginStationArtworkUrl : heroStationArtworkUrl;
  const [fallbackStatic, setFallbackStatic] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setFallbackStatic(true);
      return;
    }

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setFallbackStatic(true);
      return;
    }

    const pixelRatio = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(0x11161c, 1);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x11161c);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 40);
    camera.position.set(0, 0, 5.2);

    // Tight 1.045 overscan keeps native sharpness high while leaving room for smooth 3D tilt
    const computePlaneSize = (aspect: number) => {
      const dist = camera.position.z;
      const visibleH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * dist;
      const visibleW = visibleH * aspect;
      return { w: visibleW * 1.045, h: visibleH * 1.045 };
    };

    const initialPlane = computePlaneSize(width / height);
    const planeGeo = new THREE.PlaneGeometry(initialPlane.w, initialPlane.h, 40, 26);

    const textureLoader = new THREE.TextureLoader();
    const texelSize = new THREE.Vector2(1 / 1920, 1 / 1080);
    const texture = textureLoader.load(activeArtworkUrl, (loadedTex) => {
      const img = loadedTex.image as { width?: number; height?: number } | undefined;
      if (img?.width && img?.height) {
        texelSize.set(1 / img.width, 1 / img.height);
        stationMat.uniforms.uTexelSize.value.copy(texelSize);
      }
    });
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();

    const stationMat = new THREE.ShaderMaterial({
      uniforms: {
        uTexture: { value: texture },
        uTime: { value: 0 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uIgnition: { value: 0 },
        uIsLogin: { value: isLoginMode ? 1.0 : 0.0 },
        uViewportAspect: { value: new THREE.Vector2(width / height, IMAGE_ASPECT) },
        uTexelSize: { value: texelSize },
      },
      vertexShader: STATION_VERTEX_SHADER,
      fragmentShader: STATION_FRAGMENT_SHADER,
      depthWrite: true,
    });

    const stationMesh = new THREE.Mesh(planeGeo, stationMat);
    scene.add(stationMesh);

    // ------------------------------------------------------------------
    // Iridescent Shimmering 3D Particles Layer (Orbs, Sparks & Energy Motes)
    // ------------------------------------------------------------------
    const particleCount = 240;
    const positions = new Float32Array(particleCount * 3);
    const scales = new Float32Array(particleCount);
    const phases = new Float32Array(particleCount);
    const speeds = new Float32Array(particleCount);
    const hueOffsets = new Float32Array(particleCount);
    const hueSpeeds = new Float32Array(particleCount);
    const kinds = new Float32Array(particleCount);

    for (let i = 0; i < particleCount; i++) {
      const i3 = i * 3;
      const isRisingStreak = i >= 205 ? 1.0 : 0.0;
      const isLargeBokeh = !isRisingStreak && Math.random() < 0.16;

      // Concentrate slightly around the station while still filling the full 3D atmosphere
      const xCenterBias = isLoginMode ? 0.36 : 0.5;
      const spreadX = (Math.random() - xCenterBias) * 11.4;
      const spreadY = (Math.random() - 0.5) * 7.0;
      const spreadZ = isLargeBokeh
        ? 1.8 + Math.random() * 1.15
        : 0.25 + Math.random() * 2.1;

      positions[i3] = spreadX;
      positions[i3 + 1] = spreadY;
      positions[i3 + 2] = spreadZ;

      scales[i] = isRisingStreak
        ? 0.95 + Math.random() * 0.85
        : isLargeBokeh
          ? 1.65 + Math.random() * 1.65
          : 0.42 + Math.random() * 0.95;

      phases[i] = Math.random() * Math.PI * 2;
      speeds[i] = isRisingStreak ? 0.75 + Math.random() * 0.85 : 0.28 + Math.random() * 0.72;
      hueOffsets[i] = Math.random();
      hueSpeeds[i] = 0.07 + Math.random() * 0.14; // each particle shimmers through neon colors continuously
      kinds[i] = isRisingStreak;
    }

    const particlesGeo = new THREE.BufferGeometry();
    particlesGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    particlesGeo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    particlesGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    particlesGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    particlesGeo.setAttribute('aHueOffset', new THREE.BufferAttribute(hueOffsets, 1));
    particlesGeo.setAttribute('aHueSpeed', new THREE.BufferAttribute(hueSpeeds, 1));
    particlesGeo.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));

    const particlesMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uIgnition: { value: 0 },
      },
      vertexShader: PARTICLES_VERTEX_SHADER,
      fragmentShader: PARTICLES_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const particles = new THREE.Points(particlesGeo, particlesMat);
    particles.frustumCulled = false;
    scene.add(particles);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const handlePointerMove = (e: PointerEvent) => {
      if (window.innerWidth <= 0 || window.innerHeight <= 0) return;
      _pointerTarget.set(
        (e.clientX / window.innerWidth) * 2 - 1,
        -((e.clientY / window.innerHeight) * 2 - 1)
      );
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    const handleResize = () => {
      if (!container) return;
      const nextW = Math.max(1, container.clientWidth);
      const nextH = Math.max(1, container.clientHeight);
      const nextAspect = nextW / nextH;

      camera.aspect = nextAspect;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);

      const nextSize = computePlaneSize(nextAspect);
      stationMesh.scale.set(nextSize.w / initialPlane.w, nextSize.h / initialPlane.h, 1);
      stationMat.uniforms.uViewportAspect.value.set(nextAspect, IMAGE_ASPECT);
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    let contextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);

    const clock = new THREE.Clock();
    let elapsed = 0;
    let ignition = 0;
    let frameId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    };

    const tick = () => {
      if (disposed) return;

      const delta = Math.min(clock.getDelta(), 0.1);
      if (document.visibilityState === 'visible' && !contextLost) {
        elapsed += delta;

        ignition = Math.min(1, ignition + delta * 0.8);
        const easedIgnition = 1 - Math.pow(1 - ignition, 3);

        // Organic hypnotic 3D camera drift + smooth damped mouse parallax
        const autoX = Math.sin(elapsed * 0.34) * 0.45 + Math.cos(elapsed * 0.19) * 0.2;
        const autoY = Math.cos(elapsed * 0.28) * 0.26;

        const targetX =
          modeRef.current === 'screensaver'
            ? autoX
            : _pointerTarget.x * 0.72 + autoX * 0.3;
        const targetY =
          modeRef.current === 'screensaver'
            ? autoY
            : _pointerTarget.y * 0.56 + autoY * 0.25;

        _pointerSmooth.x = THREE.MathUtils.damp(_pointerSmooth.x, targetX, 2.8, delta);
        _pointerSmooth.y = THREE.MathUtils.damp(_pointerSmooth.y, targetY, 2.8, delta);

        // Subtle crisp 3D perspective tilt
        stationMesh.rotation.y = _pointerSmooth.x * 0.036;
        stationMesh.rotation.x = -_pointerSmooth.y * 0.024;

        // Subtle breathing camera zoom
        const baseZ = modeRef.current === 'splash' ? 5.1 : 5.2;
        camera.position.z = baseZ - easedIgnition * 0.09 + Math.sin(elapsed * 0.36) * 0.05;

        stationMat.uniforms.uTime.value = elapsed;
        stationMat.uniforms.uPointer.value.copy(_pointerSmooth);
        stationMat.uniforms.uIgnition.value = easedIgnition;

        particlesMat.uniforms.uTime.value = elapsed;
        particlesMat.uniforms.uPointer.value.copy(_pointerSmooth);
        particlesMat.uniforms.uIgnition.value = easedIgnition;

        renderer.render(scene, camera);
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = window.requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      window.removeEventListener('pointermove', handlePointerMove);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      planeGeo.dispose();
      stationMat.dispose();
      texture.dispose();
      particlesGeo.dispose();
      particlesMat.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [activeArtworkUrl, isLoginMode]);

  if (fallbackStatic) {
    return (
      <div className={`absolute inset-0 overflow-hidden bg-[#11161C] ${className}`}>
        <img
          src={activeArtworkUrl}
          alt="АГНКС «Лимон» — Метан CNG"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover select-none"
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      aria-hidden="true"
      className={`absolute inset-0 overflow-hidden bg-[#11161C] ${className}`}
    />
  );
};
