import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import newYearStationArtworkUrl from '../assets/images/agnks_limon_newyear_hd_1798706630037.jpg';

interface NewYearStationScene3DProps {
  className?: string;
}

const IMAGE_ASPECT = 16 / 9;
const MAX_BURSTS = 4;
const FW_POOL_SIZE = 1500;
const SNOW_COUNT = 720;
const SPARKLE_COUNT = 160;

// Module-level reusable math objects (zero GC in render loop)
const _camSmooth = new THREE.Vector2(0, 0);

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

// ============================================================================
// 1. 2.5D Relief Festive Station Shader
//    - Flowing Northern Lights Aurora Borealis curtains in winter sky
//    - Running warm gold / champagne / emerald / ruby canopy garland waves
//    - Twinkling New Year fir tree ornaments & pulsing 6-ray star topper
//    - Real-time firework sky flash + dynamic snow rim glow + mirrored ice reflections
// ============================================================================
const NEWYEAR_STATION_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uIgnition;

  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec3 pos = position;

    // 2.5D architectural relief: canopy center, right Christmas tree & icy foreground pop subtly closer
    float canopyBell = exp(-pow((uv.x - 0.50) * 2.3, 2.0) - pow((uv.y - 0.54) * 2.4, 2.0));
    float treeBell = exp(-pow((uv.x - 0.90) * 5.2, 2.0) - pow((uv.y - 0.44) * 3.0, 2.0));
    float foregroundLift = smoothstep(0.36, 0.03, uv.y) * 0.25;
    float depth = canopyBell * 0.30 + treeBell * 0.22 + foregroundLift;

    float breathe = sin(uTime * 0.48 + uv.x * 2.2) * 0.02 * (canopyBell + treeBell * 0.7);
    pos.z += depth * 0.46 + breathe;
    pos.z -= (1.0 - uIgnition) * 0.32;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const NEWYEAR_STATION_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uTexture;
  uniform float uTime;
  uniform vec2 uPointer;
  uniform float uIgnition;
  uniform vec2 uViewportAspect;
  uniform vec2 uTexelSize;

  // Live firework flash feedback (4 active burst slots in UV space)
  uniform vec2 uBurstPos[4];
  uniform vec3 uBurstColor[4];
  uniform float uBurstIntensity[4];

  varying vec2 vUv;

  // Festive holiday garland spectrum: Champagne Gold -> Warm Amber -> Festive Ruby -> CNG Emerald -> Frost Cyan
  vec3 festiveSpectrum(float phase) {
    vec3 champagne = vec3(1.00, 0.92, 0.56);
    vec3 lemonGold = vec3(1.00, 0.84, 0.20);
    vec3 rubyWarm  = vec3(1.00, 0.32, 0.42);
    vec3 emerald   = vec3(0.18, 0.94, 0.60);
    vec3 frostCyan = vec3(0.36, 0.88, 1.00);

    float p = fract(phase) * 5.0;
    if (p < 1.0) return mix(champagne, lemonGold, smoothstep(0.0, 1.0, p));
    if (p < 2.0) return mix(lemonGold, rubyWarm, smoothstep(1.0, 2.0, p));
    if (p < 3.0) return mix(rubyWarm, emerald, smoothstep(2.0, 3.0, p));
    if (p < 4.0) return mix(emerald, frostCyan, smoothstep(3.0, 4.0, p));
    return mix(frostCyan, champagne, smoothstep(4.0, 5.0, p));
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  // Contrast-aware 5-tap micro-sharpen so architectural snow & lights stay razor crisp
  vec3 sampleCrisp(vec2 uv) {
    vec3 center = texture2D(uTexture, uv).rgb;
    vec3 n = texture2D(uTexture, uv + vec2(0.0, uTexelSize.y)).rgb;
    vec3 s = texture2D(uTexture, uv - vec2(0.0, uTexelSize.y)).rgb;
    vec3 e = texture2D(uTexture, uv + vec2(uTexelSize.x, 0.0)).rgb;
    vec3 w = texture2D(uTexture, uv - vec2(uTexelSize.x, 0.0)).rgb;
    vec3 blur = (n + s + e + w) * 0.25;
    vec3 detail = clamp(center - blur, vec3(-0.13), vec3(0.13));
    return clamp(center + detail * 0.34, vec3(0.0), vec3(1.0));
  }

  void main() {
    float vpAspect = uViewportAspect.x;
    float imgAspect = uViewportAspect.y;
    vec2 uv = vUv;

    if (vpAspect > imgAspect) {
      float scaleY = imgAspect / vpAspect;
      uv.y = (uv.y - 0.5) * scaleY + 0.5;
    } else {
      float scaleX = vpAspect / imgAspect;
      uv.x = (uv.x - 0.5) * scaleX + 0.5;
    }

    // Smooth 2.5D depth parallax
    float approxDepth =
      exp(-pow((uv.x - 0.50) * 2.3, 2.0) - pow((uv.y - 0.54) * 2.4, 2.0)) * 0.56 +
      exp(-pow((uv.x - 0.90) * 5.2, 2.0) - pow((uv.y - 0.44) * 3.0, 2.0)) * 0.34 +
      smoothstep(0.35, 0.04, uv.y) * 0.42;
    vec2 parallax = uPointer * (approxDepth - 0.36) * 0.014;
    vec2 sampleUv = clamp(uv - parallax, vec2(0.002), vec2(0.998));

    // Gentle liquid frost-ice shimmer on foreground wet asphalt (bottom 26%)
    float wetZone = smoothstep(0.28, 0.03, sampleUv.y);
    vec2 iceRipple = vec2(
      sin(sampleUv.y * 46.0 - uTime * 2.0 + sampleUv.x * 11.0) * 0.00085,
      cos(sampleUv.x * 28.0 + uTime * 1.45) * 0.00045
    ) * wetZone;

    vec3 col = sampleCrisp(clamp(sampleUv + iceRipple, vec2(0.002), vec2(0.998)));

    float maxC = max(col.r, max(col.g, col.b));
    float minC = min(col.r, min(col.g, col.b));
    float chroma = maxC - minC;
    float luma = dot(col, vec3(0.299, 0.587, 0.114));

    // ------------------------------------------------------------------
    // 1. Spatial Zones anchored to the New Year АГНКС «Лимон» artwork
    // ------------------------------------------------------------------
    // Dark winter night sky (upper portion + dark sky pixels only)
    float skyLuminanceMask = smoothstep(0.42, 0.18, luma) * smoothstep(0.54, 0.70, sampleUv.y);
    float inSky = skyLuminanceMask * smoothstep(0.22, 0.08, col.r - col.b);

    // Canopy garland & icicle curtain band (fascia + icicle drops)
    float inCanopyGarland =
      smoothstep(0.10, 0.16, sampleUv.x) *
      smoothstep(0.91, 0.85, sampleUv.x) *
      smoothstep(0.48, 0.55, sampleUv.y) *
      smoothstep(0.75, 0.68, sampleUv.y);

    // Canopy snowy roof ridge (catches firework & aurora bounce light)
    float inSnowRidge =
      smoothstep(0.11, 0.17, sampleUv.x) *
      smoothstep(0.90, 0.84, sampleUv.x) *
      smoothstep(0.66, 0.72, sampleUv.y) *
      smoothstep(0.84, 0.76, sampleUv.y) *
      smoothstep(0.48, 0.76, luma);

    // Christmas tree zone on the right forecourt
    float inTree =
      smoothstep(0.81, 0.85, sampleUv.x) *
      smoothstep(0.99, 0.96, sampleUv.x) *
      smoothstep(0.22, 0.28, sampleUv.y) *
      smoothstep(0.68, 0.61, sampleUv.y);

    // Operator building warm glowing windows & office garlands
    float inOfficeGarland =
      smoothstep(0.51, 0.56, sampleUv.x) *
      smoothstep(0.87, 0.83, sampleUv.x) *
      smoothstep(0.34, 0.41, sampleUv.y) *
      smoothstep(0.54, 0.47, sampleUv.y);

    // Warm golden fairy lights, yellow trim, ornaments & reflections
    float warmLightMask =
      smoothstep(0.50, 0.84, col.r) *
      smoothstep(0.42, 0.76, col.g) *
      smoothstep(0.64, 0.22, col.b) *
      smoothstep(0.12, 0.34, chroma);

    // Sparkling bright white-gold icicle bulbs
    float brightBulbMask =
      smoothstep(0.70, 0.94, luma) *
      smoothstep(0.64, 0.90, col.r) *
      (inCanopyGarland + inTree + inOfficeGarland * 0.7 + wetZone * 0.65);

    // Emerald / cyan CNG cylinder rings, column strips, wreaths & icy reflections
    float emeraldMask =
      smoothstep(0.28, 0.62, max(col.g, col.b)) *
      smoothstep(0.06, 0.22, max(col.g, col.b) - col.r * 0.85) *
      smoothstep(0.08, 0.28, chroma);

    // Festive ruby ornaments on the tree & wreaths
    float rubyMask =
      smoothstep(0.44, 0.76, col.r) *
      smoothstep(0.42, 0.18, col.g) *
      smoothstep(0.42, 0.18, col.b) *
      (inTree + inCanopyGarland * 0.4 + wetZone * 0.4);

    // ------------------------------------------------------------------
    // 2. Dynamic Flowing Northern Lights (Aurora Borealis) Curtains
    // ------------------------------------------------------------------
    float ax = sampleUv.x * 3.8;
    float curtain1 = sin(ax + uTime * 0.34 + sin(sampleUv.y * 5.2 - uTime * 0.25) * 0.85);
    float curtain2 = sin(ax * 1.65 - uTime * 0.24 + cos(sampleUv.x * 6.0 + uTime * 0.4) * 0.7);
    float ribbonA = pow(max(0.0, 0.5 + 0.5 * curtain1), 2.8);
    float ribbonB = pow(max(0.0, 0.5 + 0.5 * curtain2), 3.2);
    float verticalPillars = 0.65 + 0.35 * sin(sampleUv.x * 38.0 + uTime * 0.75 + curtain1 * 2.5);
    float auroraHeight = smoothstep(0.56, 0.78, sampleUv.y) * smoothstep(1.02, 0.78, sampleUv.y);
    vec3 auroraColA = mix(vec3(0.08, 0.86, 0.64), vec3(0.24, 0.76, 1.00), 0.5 + 0.5 * sin(uTime * 0.22 + sampleUv.x * 2.5));
    vec3 auroraColB = mix(vec3(0.56, 0.96, 0.42), vec3(0.96, 0.84, 0.32), 0.35 + 0.35 * cos(uTime * 0.18 - sampleUv.x * 2.0));
    vec3 aurora =
      inSky * auroraHeight * verticalPillars *
      (ribbonA * auroraColA * 0.36 + ribbonB * auroraColB * 0.20);

    // ------------------------------------------------------------------
    // 3. Running Canopy Garland Chase Waves & Sparkle Twinkle
    // ------------------------------------------------------------------
    // Dual counter-running luminous chase waves across the canopy fairy lights
    float chaseA = fract(uTime * 0.24);
    float chaseAX = mix(0.10, 0.92, chaseA);
    float waveA = exp(-pow((sampleUv.x - chaseAX) * 9.0, 2.0));

    float chaseB = fract(-uTime * 0.17 + 0.52);
    float chaseBX = mix(0.10, 0.92, chaseB);
    float waveB = exp(-pow((sampleUv.x - chaseBX) * 8.5, 2.0));

    // Alternating festive twinkle grid along the fairy light strings
    vec2 bulbCell = floor(sampleUv * vec2(150.0, 90.0));
    float bulbRnd = hash21(bulbCell);
    float bulbTwinkle = 0.5 + 0.5 * sin(uTime * (3.6 + bulbRnd * 5.2) + bulbRnd * 6.2831);
    float sharpGlint = pow(bulbTwinkle, 3.2);

    vec3 garlandColorA = festiveSpectrum(sampleUv.x * 1.4 - uTime * 0.18);
    vec3 garlandColorB = festiveSpectrum(-sampleUv.x * 1.1 + uTime * 0.14 + 0.35);

    vec3 canopyGarlandGlow =
      (warmLightMask * (inCanopyGarland + wetZone * 0.72) + brightBulbMask * 0.85) *
      mix(vec3(1.0, 0.89, 0.48), garlandColorA, 0.34) *
      (0.28 + sharpGlint * 0.68 + waveA * 0.95 + waveB * 0.55);

    // ------------------------------------------------------------------
    // 4. Twinkling Christmas Tree & Pulsing Golden Star Topper
    // ------------------------------------------------------------------
    float treeTwinkle = 0.45 + 0.55 * sin(uTime * (4.2 + bulbRnd * 6.0) + sampleUv.y * 28.0 + bulbRnd * 12.0);
    float treeSpark = pow(max(0.0, treeTwinkle), 2.8);
    vec3 treeOrnamentGlow =
      inTree * (
        warmLightMask * vec3(1.0, 0.88, 0.38) * (0.35 + treeSpark * 0.95) +
        rubyMask * vec3(1.0, 0.24, 0.36) * (0.45 + (1.0 - treeSpark) * 0.85) +
        emeraldMask * vec3(0.22, 0.96, 0.58) * (0.25 + treeSpark * 0.55)
      );

    // Radiant pulsing 6-ray star halo anchored right on the golden star atop the tree
    vec2 starCenter = vec2(0.906, 0.642);
    vec2 starDelta = (sampleUv - starCenter) * vec2(imgAspect, 1.0);
    float starDist = length(starDelta);
    float starAngle = atan(starDelta.y, starDelta.x) + uTime * 0.16;
    float starRays = pow(abs(cos(starAngle * 3.0)), 14.0) * exp(-starDist * 22.0);
    float starCore = exp(-starDist * starDist * 1450.0);
    float starHalo = exp(-starDist * 18.0) * 0.26;
    float starPulse = 0.78 + 0.28 * sin(uTime * 2.6) + 0.14 * cos(uTime * 5.1);
    vec3 starGlow = vec3(1.0, 0.92, 0.52) * (starCore * 0.95 + starRays * 0.85 + starHalo) * starPulse;

    // ------------------------------------------------------------------
    // 5. CNG Emerald Rings, Lemon Logo Sun & Office Window Warmth
    // ------------------------------------------------------------------
    float cngPulse = 0.62 + 0.38 * sin(uTime * 2.2 - sampleUv.y * 16.0 + sampleUv.x * 8.0);
    vec3 cngGlow =
      emeraldMask *
      mix(vec3(0.16, 0.95, 0.68), garlandColorB, 0.24) *
      (0.22 + 0.34 * cngPulse + waveB * 0.50 * (inCanopyGarland + wetZone));

    // Gentle radiant golden breathing on the central "Лимон" sun emblem
    vec2 logoCenter = vec2(0.50, 0.80);
    float logoDist = length((sampleUv - logoCenter) * vec2(1.4, 1.8));
    float logoAura = exp(-logoDist * logoDist * 6.5) * (0.09 + 0.04 * sin(uTime * 1.4));
    vec3 logoGlow = vec3(1.0, 0.90, 0.30) * logoAura;

    // ------------------------------------------------------------------
    // 6. Real-Time 3D Firework Illumination & Mirrored Ice Reflections
    // ------------------------------------------------------------------
    vec3 fwSkyHalo = vec3(0.0);
    vec3 fwSnowBounce = vec3(0.0);
    vec3 fwIceReflect = vec3(0.0);

    for (int i = 0; i < 4; i++) {
      float inten = uBurstIntensity[i];
      if (inten > 0.004) {
        vec2 bPos = uBurstPos[i];
        vec3 bCol = uBurstColor[i];

        // Atmospheric bloom halo in winter night sky around active burst
        vec2 dSky = (sampleUv - bPos) * vec2(imgAspect, 1.0);
        float skyGlow = exp(-dot(dSky, dSky) * 4.2) * (0.55 + 0.45 * inSky);
        fwSkyHalo += bCol * skyGlow * inten * 0.52;

        // Warm/colored flash bounce across the snowy canopy roof & trees
        float roofProximity = exp(-pow((sampleUv.x - bPos.x) * 2.4, 2.0));
        fwSnowBounce += bCol * (inSnowRidge * 0.55 + inTree * 0.22) * roofProximity * inten * 0.45;

        // Dynamic rippled mirror reflection on the glossy winter icy asphalt!
        float reflX = sampleUv.x - bPos.x + sin(sampleUv.y * 55.0 - uTime * 3.4) * 0.012;
        float reflY = sampleUv.y - (0.24 - (bPos.y - 0.62) * 0.45);
        float iceStreak =
          exp(-pow(reflX * 5.2, 2.0)) *
          exp(-pow(reflY * 6.5, 2.0)) *
          wetZone *
          (0.65 + 0.35 * sin(sampleUv.y * 90.0 + uTime * 4.5));
        fwIceReflect += bCol * iceStreak * inten * 0.72;
      }
    }

    // ------------------------------------------------------------------
    // 7. Launch Frost-Gold Ignition Wave & Soft HDR Rolloff
    // ------------------------------------------------------------------
    float ignFront = mix(-0.08, 1.08, uIgnition);
    float ignEdge = exp(-pow((sampleUv.x - ignFront) * 10.0, 2.0)) * (1.0 - smoothstep(0.86, 1.0, uIgnition));
    float ignActive = smoothstep(ignFront + 0.04, ignFront - 0.10, sampleUv.x);
    float powerLevel = mix(0.55, 1.0, ignActive);

    vec3 ignitionFlash =
      (warmLightMask + emeraldMask * 0.7 + inSnowRidge * 0.6) *
      ignEdge * vec3(1.0, 0.93, 0.62) * 1.1;

    col = col * mix(vec3(0.84, 0.88, 0.94), vec3(1.0), powerLevel);
    vec3 additiveLight =
      (aurora + canopyGarlandGlow + treeOrnamentGlow + starGlow + cngGlow + logoGlow + fwSkyHalo + fwSnowBounce + fwIceReflect) *
        powerLevel +
      ignitionFlash;

    // Soft screen rolloff preserves crisp texture details inside bright festive lights
    col = col + additiveLight * (1.0 - col * 0.36);

    // Seamless blend into deep winter midnight slate #0B1219 at edges
    vec3 bgWinter = vec3(0.043, 0.071, 0.098);
    float edgeFade =
      smoothstep(0.0, 0.025, sampleUv.x) *
      smoothstep(1.0, 0.975, sampleUv.x) *
      smoothstep(0.0, 0.025, sampleUv.y) *
      smoothstep(1.0, 0.975, sampleUv.y);
    col = mix(bgWinter, col, edgeFade);

    float vig = smoothstep(1.30, 0.42, length((vUv - 0.5) * vec2(1.18, 1.04)));
    col = mix(bgWinter * 0.92, col, 0.84 + 0.16 * vig);

    gl_FragColor = vec4(col, 1.0);
  }
`;

// ============================================================================
// 2. Dynamic 3D Multi-Stage Fireworks Particle Shader
//    - Hot incandescent core + chromatic glow halo + 4-point diamond star flare
// ============================================================================
const FIREWORK_VERTEX_SHADER = /* glsl */ `
  uniform float uPixelRatio;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  attribute float aGlint;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlint;

  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vGlint = aGlint;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float ptSize = aSize * uPixelRatio * (26.0 / max(1.5, -mvPosition.z));
    gl_PointSize = clamp(ptSize, 0.0, 56.0);
  }
`;

const FIREWORK_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlint;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;

    float core = exp(-d * d * 42.0);
    float halo = pow(max(0.0, 1.0 - d * 2.0), 2.4) * 0.78;

    // 4-point diffraction star spikes on incandescent bursts & glitter crackle
    float spikes =
      exp(-abs(c.x) * 28.0) * exp(-abs(c.y) * 5.2) +
      exp(-abs(c.y) * 28.0) * exp(-abs(c.x) * 5.2);
    float star = spikes * vGlint * 0.72;

    vec3 col = mix(vColor, vec3(1.0, 0.99, 0.95), clamp(core * 0.78 + star * 0.55, 0.0, 1.0));
    float alpha = clamp((core + halo + star) * vAlpha, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`;

// ============================================================================
// 3. Dynamic 3D Layered Snowfall Shader (Procedural 6-Pointed Ice Crystals + Bokeh)
// ============================================================================
const SNOW_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uWind;
  uniform vec2 uPointer;
  uniform float uIgnition;

  attribute float aScale;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aLayer; // 0 = far flurry, 1 = mid crisp crystal, 2 = near soft bokeh

  varying float vAlpha;
  varying float vLayer;
  varying float vSpin;
  varying float vWarmth;

  void main() {
    vec3 pos = position;

    // Vertical falling loop across full 3D depth volume
    float fallSpeed = mix(0.32, 0.76, aLayer * 0.5) * aSpeed;
    float yLoop = 4.2 - mod(4.2 - pos.y + uTime * fallSpeed, 8.4);

    // Dynamic horizontal wind drift + sinusoidal winter gust swirl
    float windDrift = uTime * (0.35 + aLayer * 0.22) + uWind * (0.85 + aLayer * 0.45);
    float swayX = sin(uTime * (0.65 + aSpeed * 0.45) + aPhase) * (0.28 + aLayer * 0.16);
    float xLoop = mod(pos.x + windDrift + swayX + 7.2, 14.4) - 7.2;

    pos.x = xLoop + uPointer.x * (pos.z + 1.2) * 0.24;
    pos.y = yLoop + uPointer.y * (pos.z + 1.2) * 0.14;
    pos.z += cos(uTime * 0.42 + aPhase) * 0.22;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // Snowflakes passing near the warm golden canopy & Christmas tree catch warm rim light
    float nearCanopy = exp(-pow(pos.x * 0.32, 2.0) - pow((pos.y - 0.1) * 0.55, 2.0));
    vWarmth = clamp(nearCanopy * 0.75, 0.0, 1.0);

    float fadeY = smoothstep(-4.2, -3.1, yLoop) * smoothstep(4.2, 3.1, yLoop);
    float twinkle = 0.72 + 0.28 * sin(uTime * (2.4 + aSpeed) + aPhase * 3.1);
    float layerOpacity = aLayer < 0.5 ? 0.58 : (aLayer < 1.5 ? 0.88 : 0.46);

    vAlpha = fadeY * twinkle * layerOpacity * (0.2 + 0.8 * uIgnition);
    vLayer = aLayer;
    vSpin = uTime * (0.45 + aSpeed * 0.55) * (mod(aPhase, 2.0) > 1.0 ? 1.0 : -1.0) + aPhase;

    float ptSize = aScale * uPixelRatio * (18.0 / max(1.2, -mvPosition.z));
    gl_PointSize = clamp(ptSize, 2.0, 44.0);
  }
`;

const SNOW_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying float vAlpha;
  varying float vLayer;
  varying float vSpin;
  varying float vWarmth;

  void main() {
    vec2 p = gl_PointCoord - vec2(0.5);
    float r = length(p);
    if (r > 0.5) discard;

    float shape = 0.0;
    if (vLayer > 0.5 && vLayer < 1.5) {
      // Crisp rotating 6-pointed crystalline snowflake for mid-ground depth
      float cs = cos(vSpin);
      float sn = sin(vSpin);
      vec2 rp = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
      float a = atan(rp.y, rp.x);
      float hex = abs(cos(a * 3.0));
      float arms = smoothstep(0.42, 0.06, r / (0.48 + 0.52 * pow(hex, 2.6)));
      float core = exp(-r * r * 28.0);
      float softGlow = pow(max(0.0, 1.0 - r * 2.0), 2.2) * 0.48;
      shape = clamp(arms * 0.78 + core * 0.55 + softGlow, 0.0, 1.0);
    } else if (vLayer >= 1.5) {
      // Dreamy large foreground bokeh snow disc
      float disc = smoothstep(0.5, 0.14, r);
      float rim = exp(-pow((r - 0.34) * 12.0, 2.0)) * 0.25;
      shape = disc * 0.72 + rim;
    } else {
      // Fine distant snow flurry dot
      shape = pow(max(0.0, 1.0 - r * 2.0), 1.8);
    }

    vec3 iceTint = vec3(0.86, 0.94, 1.0);
    vec3 warmTint = vec3(1.0, 0.95, 0.80);
    vec3 col = mix(iceTint, warmTint, vWarmth * 0.55);

    gl_FragColor = vec4(col, shape * vAlpha);
  }
`;

// ============================================================================
// 4. Festive Sky Stars & Rising Golden Champagne Sparkles Shader
// ============================================================================
const SPARKLE_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform vec2 uPointer;
  uniform float uIgnition;

  attribute float aScale;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aKind; // 0 = twinkling winter star, 1 = rising golden festive ember

  varying float vAlpha;
  varying float vKind;
  varying float vHue;
  varying float vTwinkle;

  void main() {
    vec3 pos = position;

    if (aKind > 0.5) {
      float riseY = mod(pos.y + uTime * (0.28 * aSpeed) + 2.8, 5.6) - 2.8;
      pos.y = riseY;
      pos.x += sin(uTime * 0.6 + aPhase) * 0.24 + uPointer.x * 0.26;
      pos.y += uPointer.y * 0.16;
    } else {
      pos.x += uPointer.x * 0.06;
      pos.y += uPointer.y * 0.04;
    }

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float tw = 0.5 + 0.5 * sin(uTime * (2.2 + aSpeed * 2.4) + aPhase * 4.0);
    vTwinkle = pow(tw, 2.2);
    vKind = aKind;
    vHue = fract(aPhase * 0.37 + uTime * 0.05);

    float edgeY = aKind > 0.5
      ? smoothstep(-2.8, -1.8, pos.y) * smoothstep(2.8, 1.6, pos.y)
      : 1.0;

    vAlpha = (0.25 + 0.75 * vTwinkle) * edgeY * uIgnition * mix(0.75, 0.85, aKind);

    float size = aScale * (0.85 + 0.38 * vTwinkle) * uPixelRatio * (18.0 / max(1.5, -mvPosition.z));
    gl_PointSize = clamp(size, 2.0, 32.0);
  }
`;

const SPARKLE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying float vAlpha;
  varying float vKind;
  varying float vHue;
  varying float vTwinkle;

  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;

    float core = exp(-d * d * 36.0);
    float halo = pow(max(0.0, 1.0 - d * 2.0), 2.4) * 0.55;
    float crossGlint =
      (exp(-abs(c.x) * 26.0) * exp(-abs(c.y) * 5.0) +
       exp(-abs(c.y) * 26.0) * exp(-abs(c.x) * 5.0)) * vTwinkle * 0.65;

    vec3 starCol = mix(vec3(0.76, 0.92, 1.0), vec3(1.0, 0.96, 0.84), vHue);
    vec3 emberCol = mix(vec3(1.0, 0.88, 0.32), vec3(0.24, 0.95, 0.68), smoothstep(0.55, 0.92, vHue));
    vec3 col = mix(starCol, emberCol, vKind);
    col = mix(col, vec3(1.0, 0.99, 0.96), clamp(core * 0.7 + crossGlint * 0.4, 0.0, 1.0));

    gl_FragColor = vec4(col, clamp((core + halo + crossGlint) * vAlpha, 0.0, 1.0));
  }
`;

// ============================================================================
// Fireworks Physics Engine Data Structures (Zero-Allocation Typed Pool)
// ============================================================================
type BurstArchetype = 'chrysanthemum' | 'willow' | 'ring' | 'double';

interface FireworkRocket {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  targetY: number;
  trailTimer: number;
  primaryColor: THREE.Color;
  secondaryColor: THREE.Color;
  archetype: BurstArchetype;
}

const FESTIVE_PALETTES: [number, number][] = [
  [0xffe04a, 0xfff5cc], // Lemon Gold + Champagne White
  [0x2ee89e, 0x56ecff], // CNG Emerald + Glacial Cyan
  [0xff4b6e, 0xffd15c], // Festive Ruby + Warm Gold
  [0xffc43d, 0x3bf0a8], // Warm Amber + Mint Emerald
  [0x70d6ff, 0xffe66d], // Ice Blue + Lemon Gold
];

export const NewYearStationScene3D: React.FC<NewYearStationScene3DProps> = ({ className = '' }) => {
  const mountRef = useRef<HTMLDivElement>(null);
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
    renderer.setClearColor(0x0b1219, 1);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1219);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 40);
    camera.position.set(0, 0, 5.2);

    const computePlaneSize = (aspect: number) => {
      const dist = camera.position.z;
      const visibleH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * dist;
      const visibleW = visibleH * aspect;
      return { w: visibleW * 1.045, h: visibleH * 1.045 };
    };

    const initialPlane = computePlaneSize(width / height);
    const planeGeo = new THREE.PlaneGeometry(initialPlane.w, initialPlane.h, 42, 26);

    const textureLoader = new THREE.TextureLoader();
    const texelSize = new THREE.Vector2(1 / 1920, 1 / 1080);
    const texture = textureLoader.load(newYearStationArtworkUrl, (loadedTex) => {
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

    const burstPositions = Array.from({ length: MAX_BURSTS }, () => new THREE.Vector2(0.5, 0.8));
    const burstColors = Array.from({ length: MAX_BURSTS }, () => new THREE.Color(0xffe04a));
    const burstIntensities = [0, 0, 0, 0];

    const stationMat = new THREE.ShaderMaterial({
      uniforms: {
        uTexture: { value: texture },
        uTime: { value: 0 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uIgnition: { value: 0 },
        uViewportAspect: { value: new THREE.Vector2(width / height, IMAGE_ASPECT) },
        uTexelSize: { value: texelSize },
        uBurstPos: { value: burstPositions },
        uBurstColor: { value: burstColors },
        uBurstIntensity: { value: burstIntensities },
      },
      vertexShader: NEWYEAR_STATION_VERTEX_SHADER,
      fragmentShader: NEWYEAR_STATION_FRAGMENT_SHADER,
      depthWrite: true,
    });

    const stationMesh = new THREE.Mesh(planeGeo, stationMat);
    scene.add(stationMesh);

    // ------------------------------------------------------------------
    // Layer 2: Twinkling Winter Stars & Rising Festive Golden Embers
    // ------------------------------------------------------------------
    const spPos = new Float32Array(SPARKLE_COUNT * 3);
    const spScale = new Float32Array(SPARKLE_COUNT);
    const spPhase = new Float32Array(SPARKLE_COUNT);
    const spSpeed = new Float32Array(SPARKLE_COUNT);
    const spKind = new Float32Array(SPARKLE_COUNT);

    for (let i = 0; i < SPARKLE_COUNT; i++) {
      const i3 = i * 3;
      const isEmber = i >= 85 ? 1.0 : 0.0;
      if (isEmber > 0.5) {
        spPos[i3] = (Math.random() - 0.5) * 9.8;
        spPos[i3 + 1] = (Math.random() - 0.5) * 5.6;
        spPos[i3 + 2] = 0.55 + Math.random() * 1.65;
        spScale[i] = 0.55 + Math.random() * 0.95;
        spSpeed[i] = 0.55 + Math.random() * 0.85;
      } else {
        // Upper winter sky twinkling stars
        spPos[i3] = (Math.random() - 0.5) * 10.6;
        spPos[i3 + 1] = 0.65 + Math.random() * 2.1;
        spPos[i3 + 2] = 0.25 + Math.random() * 0.45;
        spScale[i] = 0.35 + Math.random() * 0.62;
        spSpeed[i] = 0.45 + Math.random() * 0.95;
      }
      spPhase[i] = Math.random() * Math.PI * 2;
      spKind[i] = isEmber;
    }

    const sparkleGeo = new THREE.BufferGeometry();
    sparkleGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3));
    sparkleGeo.setAttribute('aScale', new THREE.BufferAttribute(spScale, 1));
    sparkleGeo.setAttribute('aPhase', new THREE.BufferAttribute(spPhase, 1));
    sparkleGeo.setAttribute('aSpeed', new THREE.BufferAttribute(spSpeed, 1));
    sparkleGeo.setAttribute('aKind', new THREE.BufferAttribute(spKind, 1));

    const sparkleMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uIgnition: { value: 0 },
      },
      vertexShader: SPARKLE_VERTEX_SHADER,
      fragmentShader: SPARKLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const sparklePoints = new THREE.Points(sparkleGeo, sparkleMat);
    sparklePoints.frustumCulled = false;
    scene.add(sparklePoints);

    // ------------------------------------------------------------------
    // Layer 3: Real-Time 3D Multi-Stage Fireworks Pool
    // ------------------------------------------------------------------
    const fwPos = new Float32Array(FW_POOL_SIZE * 3);
    const fwVel = new Float32Array(FW_POOL_SIZE * 3);
    const fwColor = new Float32Array(FW_POOL_SIZE * 3);
    const fwSize = new Float32Array(FW_POOL_SIZE);
    const fwAlpha = new Float32Array(FW_POOL_SIZE);
    const fwGlint = new Float32Array(FW_POOL_SIZE);
    const fwAge = new Float32Array(FW_POOL_SIZE);
    const fwLife = new Float32Array(FW_POOL_SIZE);
    const fwDrag = new Float32Array(FW_POOL_SIZE);
    const fwGravity = new Float32Array(FW_POOL_SIZE);
    const fwStrobe = new Float32Array(FW_POOL_SIZE);
    const fwPhase = new Float32Array(FW_POOL_SIZE);

    let fwCursor = 0;

    const spawnFireworkParticle = (
      x: number,
      y: number,
      z: number,
      vx: number,
      vy: number,
      vz: number,
      r: number,
      g: number,
      b: number,
      size: number,
      life: number,
      drag: number,
      gravity: number,
      strobe: number
    ) => {
      const idx = fwCursor;
      fwCursor = (fwCursor + 1) % FW_POOL_SIZE;
      const i3 = idx * 3;
      fwPos[i3] = x;
      fwPos[i3 + 1] = y;
      fwPos[i3 + 2] = z;
      fwVel[i3] = vx;
      fwVel[i3 + 1] = vy;
      fwVel[i3 + 2] = vz;
      fwColor[i3] = r;
      fwColor[i3 + 1] = g;
      fwColor[i3 + 2] = b;
      fwSize[idx] = size;
      fwAlpha[idx] = 1.0;
      fwGlint[idx] = strobe > 0.5 ? 1.0 : 0.45;
      fwAge[idx] = 0.0001;
      fwLife[idx] = life;
      fwDrag[idx] = drag;
      fwGravity[idx] = gravity;
      fwStrobe[idx] = strobe;
      fwPhase[idx] = Math.random() * Math.PI * 2;
    };

    const fwPosAttr = new THREE.BufferAttribute(fwPos, 3);
    fwPosAttr.setUsage(THREE.DynamicDrawUsage);
    const fwColorAttr = new THREE.BufferAttribute(fwColor, 3);
    fwColorAttr.setUsage(THREE.DynamicDrawUsage);
    const fwSizeAttr = new THREE.BufferAttribute(fwSize, 1);
    fwSizeAttr.setUsage(THREE.DynamicDrawUsage);
    const fwAlphaAttr = new THREE.BufferAttribute(fwAlpha, 1);
    fwAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    const fwGlintAttr = new THREE.BufferAttribute(fwGlint, 1);
    fwGlintAttr.setUsage(THREE.DynamicDrawUsage);

    const fireworkGeo = new THREE.BufferGeometry();
    fireworkGeo.setAttribute('position', fwPosAttr);
    fireworkGeo.setAttribute('aColor', fwColorAttr);
    fireworkGeo.setAttribute('aSize', fwSizeAttr);
    fireworkGeo.setAttribute('aAlpha', fwAlphaAttr);
    fireworkGeo.setAttribute('aGlint', fwGlintAttr);

    const fireworkMat = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: pixelRatio },
      },
      vertexShader: FIREWORK_VERTEX_SHADER,
      fragmentShader: FIREWORK_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const fireworkPoints = new THREE.Points(fireworkGeo, fireworkMat);
    fireworkPoints.frustumCulled = false;
    scene.add(fireworkPoints);

    // Pre-allocated rocket slots + burst illumination feedback slots
    const rockets: FireworkRocket[] = Array.from({ length: 6 }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0.75,
      vx: 0,
      vy: 0,
      targetY: 1.4,
      trailTimer: 0,
      primaryColor: new THREE.Color(0xffe04a),
      secondaryColor: new THREE.Color(0xfff5cc),
      archetype: 'chrysanthemum' as BurstArchetype,
    }));

    let burstSlotCursor = 0;
    const registerBurstFlash = (worldX: number, worldY: number, color: THREE.Color) => {
      const slot = burstSlotCursor;
      burstSlotCursor = (burstSlotCursor + 1) % MAX_BURSTS;
      // Map firework world position into station UV space (approximate 16:9 sky projection)
      const uvX = THREE.MathUtils.clamp(worldX / (initialPlane.w * 0.92) + 0.5, 0.08, 0.92);
      const uvY = THREE.MathUtils.clamp(worldY / (initialPlane.h * 0.92) + 0.5, 0.58, 0.94);
      burstPositions[slot].set(uvX, uvY);
      burstColors[slot].copy(color);
      burstIntensities[slot] = 1.0;
    };

    const launchRocket = (preferredSide?: 'left' | 'right' | 'center') => {
      const slot = rockets.find((r) => !r.active);
      if (!slot) return;

      const palette = FESTIVE_PALETTES[Math.floor(Math.random() * FESTIVE_PALETTES.length)];
      const archetypes: BurstArchetype[] = ['chrysanthemum', 'willow', 'ring', 'double'];
      const archetype = archetypes[Math.floor(Math.random() * archetypes.length)];

      // Aim bursts into the clean upper winter sky flanks and high center above the lemon emblem
      let startX = 0;
      let targetY = 1.15;
      if (preferredSide === 'left') {
        startX = -2.85 + Math.random() * 1.45;
        targetY = 0.85 + Math.random() * 0.65;
      } else if (preferredSide === 'right') {
        startX = 1.35 + Math.random() * 1.55;
        targetY = 0.92 + Math.random() * 0.62;
      } else if (preferredSide === 'center') {
        startX = (Math.random() - 0.5) * 1.4;
        targetY = 1.28 + Math.random() * 0.36;
      } else {
        const roll = Math.random();
        if (roll < 0.42) {
          startX = -2.9 + Math.random() * 1.65;
          targetY = 0.82 + Math.random() * 0.68;
        } else if (roll < 0.84) {
          startX = 1.25 + Math.random() * 1.65;
          targetY = 0.90 + Math.random() * 0.62;
        } else {
          startX = (Math.random() - 0.5) * 1.4;
          targetY = 1.32 + Math.random() * 0.32;
        }
      }

      slot.active = true;
      slot.x = startX;
      slot.y = -0.35;
      slot.z = 0.55 + Math.random() * 0.45;
      slot.vx = (Math.random() - 0.5) * 0.32;
      slot.vy = 2.65 + Math.random() * 0.55;
      slot.targetY = targetY;
      slot.trailTimer = 0;
      slot.primaryColor.setHex(palette[0]);
      slot.secondaryColor.setHex(palette[1]);
      slot.archetype = archetype;
    };

    const explodeRocket = (r: FireworkRocket) => {
      registerBurstFlash(r.x, r.y, r.primaryColor);

      const c1 = r.primaryColor;
      const c2 = r.secondaryColor;

      // Central incandescent flash core
      for (let i = 0; i < 10; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.12 + Math.random() * 0.35;
        spawnFireworkParticle(
          r.x,
          r.y,
          r.z,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd,
          (Math.random() - 0.5) * 0.2,
          1.0,
          0.98,
          0.90,
          1.6 + Math.random() * 0.9,
          0.35 + Math.random() * 0.25,
          3.2,
          0.1,
          1.0
        );
      }

      if (r.archetype === 'ring') {
        // Tilted 3D Saturn ring + inner sparkle core
        const tiltX = (Math.random() - 0.5) * 0.95;
        const tiltZ = (Math.random() - 0.5) * 0.7;
        const cosX = Math.cos(tiltX);
        const sinX = Math.sin(tiltX);
        const cosZ = Math.cos(tiltZ);
        const sinZ = Math.sin(tiltZ);
        const count = 68;
        for (let i = 0; i < count; i++) {
          const theta = (i / count) * Math.PI * 2;
          const speed = 1.55 + Math.random() * 0.2;
          const lx = Math.cos(theta) * speed;
          const ly = Math.sin(theta) * speed;
          const lz = (Math.random() - 0.5) * 0.14;
          const rx = lx * cosZ - ly * sinZ;
          const ry0 = lx * sinZ + ly * cosZ;
          const ry = ry0 * cosX - lz * sinX;
          const rz = ry0 * sinX + lz * cosX;
          const useSecondary = i % 3 === 0;
          const col = useSecondary ? c2 : c1;
          spawnFireworkParticle(
            r.x,
            r.y,
            r.z,
            rx,
            ry,
            rz,
            col.r,
            col.g,
            col.b,
            0.78 + Math.random() * 0.45,
            1.35 + Math.random() * 0.45,
            1.75,
            0.42,
            useSecondary ? 1.0 : 0.35
          );
        }
        // Inner core burst
        for (let i = 0; i < 36; i++) {
          const phi = Math.acos(1 - 2 * Math.random());
          const theta = Math.random() * Math.PI * 2;
          const speed = 0.55 + Math.random() * 0.5;
          spawnFireworkParticle(
            r.x,
            r.y,
            r.z,
            Math.sin(phi) * Math.cos(theta) * speed,
            Math.cos(phi) * speed,
            Math.sin(phi) * Math.sin(theta) * speed,
            c2.r,
            c2.g,
            c2.b,
            0.72 + Math.random() * 0.4,
            1.05 + Math.random() * 0.4,
            2.1,
            0.35,
            1.0
          );
        }
      } else if (r.archetype === 'willow') {
        // Long weeping champagne-gold cascading arcs
        const count = 96;
        for (let i = 0; i < count; i++) {
          const phi = Math.acos(1 - 2 * Math.random());
          const theta = Math.random() * Math.PI * 2;
          const speed = 0.75 + Math.random() * 1.15;
          const mixT = Math.random() * 0.45;
          spawnFireworkParticle(
            r.x,
            r.y,
            r.z,
            Math.sin(phi) * Math.cos(theta) * speed,
            Math.cos(phi) * speed + 0.25,
            Math.sin(phi) * Math.sin(theta) * speed * 0.65,
            THREE.MathUtils.lerp(c1.r, c2.r, mixT),
            THREE.MathUtils.lerp(c1.g, c2.g, mixT),
            THREE.MathUtils.lerp(c1.b, c2.b, mixT),
            0.85 + Math.random() * 0.55,
            1.95 + Math.random() * 0.85,
            1.15,
            0.68,
            Math.random() < 0.55 ? 1.0 : 0.25
          );
        }
      } else if (r.archetype === 'double') {
        // Dual-layer outer shell + inner contrasting starburst
        for (let i = 0; i < 82; i++) {
          const phi = Math.acos(1 - 2 * Math.random());
          const theta = Math.random() * Math.PI * 2;
          const speed = 1.45 + Math.random() * 0.42;
          spawnFireworkParticle(
            r.x,
            r.y,
            r.z,
            Math.sin(phi) * Math.cos(theta) * speed,
            Math.cos(phi) * speed,
            Math.sin(phi) * Math.sin(theta) * speed * 0.7,
            c1.r,
            c1.g,
            c1.b,
            0.82 + Math.random() * 0.45,
            1.45 + Math.random() * 0.55,
            1.7,
            0.48,
            Math.random() < 0.45 ? 1.0 : 0.3
          );
        }
        for (let i = 0; i < 48; i++) {
          const phi = Math.acos(1 - 2 * Math.random());
          const theta = Math.random() * Math.PI * 2;
          const speed = 0.72 + Math.random() * 0.34;
          spawnFireworkParticle(
            r.x,
            r.y,
            r.z,
            Math.sin(phi) * Math.cos(theta) * speed,
            Math.cos(phi) * speed,
            Math.sin(phi) * Math.sin(theta) * speed * 0.7,
            c2.r,
            c2.g,
            c2.b,
            0.78 + Math.random() * 0.42,
            1.15 + Math.random() * 0.45,
            1.95,
            0.38,
            1.0
          );
        }
      } else {
        // Classic bright Chrysanthemum sphere with trailing tips
        const count = 108;
        for (let i = 0; i < count; i++) {
          const phi = Math.acos(1 - 2 * Math.random());
          const theta = Math.random() * Math.PI * 2;
          const shell = 0.92 + Math.random() * 0.85;
          const col = Math.random() < 0.32 ? c2 : c1;
          spawnFireworkParticle(
            r.x,
            r.y,
            r.z,
            Math.sin(phi) * Math.cos(theta) * shell,
            Math.cos(phi) * shell,
            Math.sin(phi) * Math.sin(theta) * shell * 0.7,
            col.r,
            col.g,
            col.b,
            0.84 + Math.random() * 0.48,
            1.4 + Math.random() * 0.55,
            1.55,
            0.46,
            Math.random() < 0.4 ? 1.0 : 0.3
          );
        }
      }
    };

    // ------------------------------------------------------------------
    // Layer 4: Multi-Depth 3D Snowfall with Rotating Crystalline Flakes
    // ------------------------------------------------------------------
    const snowPos = new Float32Array(SNOW_COUNT * 3);
    const snowScale = new Float32Array(SNOW_COUNT);
    const snowPhase = new Float32Array(SNOW_COUNT);
    const snowSpeed = new Float32Array(SNOW_COUNT);
    const snowLayer = new Float32Array(SNOW_COUNT);

    for (let i = 0; i < SNOW_COUNT; i++) {
      const i3 = i * 3;
      const roll = Math.random();
      const layer = roll < 0.45 ? 0.0 : roll < 0.86 ? 1.0 : 2.0;

      snowPos[i3] = (Math.random() - 0.5) * 14.4;
      snowPos[i3 + 1] = (Math.random() - 0.5) * 8.4;
      snowPos[i3 + 2] =
        layer < 0.5
          ? 0.35 + Math.random() * 0.7
          : layer < 1.5
            ? 1.05 + Math.random() * 1.15
            : 2.2 + Math.random() * 1.05;

      snowScale[i] =
        layer < 0.5
          ? 0.32 + Math.random() * 0.36
          : layer < 1.5
            ? 0.68 + Math.random() * 0.78
            : 1.55 + Math.random() * 1.45;

      snowPhase[i] = Math.random() * Math.PI * 2;
      snowSpeed[i] = 0.58 + Math.random() * 0.72;
      snowLayer[i] = layer;
    }

    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
    snowGeo.setAttribute('aScale', new THREE.BufferAttribute(snowScale, 1));
    snowGeo.setAttribute('aPhase', new THREE.BufferAttribute(snowPhase, 1));
    snowGeo.setAttribute('aSpeed', new THREE.BufferAttribute(snowSpeed, 1));
    snowGeo.setAttribute('aLayer', new THREE.BufferAttribute(snowLayer, 1));

    const snowMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uWind: { value: 0 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uIgnition: { value: 0 },
      },
      vertexShader: SNOW_VERTEX_SHADER,
      fragmentShader: SNOW_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const snowPoints = new THREE.Points(snowGeo, snowMat);
    snowPoints.frustumCulled = false;
    scene.add(snowPoints);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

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

    // Kick off an opening festive volley immediately so the scene feels dynamic right on entry
    let nextLaunchIn = 0.45;
    let volleyCounter = 0;

    const clock = new THREE.Clock();
    let elapsed = 0;
    let ignition = 0;
    let windIntegral = 0;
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

      const delta = Math.min(clock.getDelta(), 0.08);
      if (document.visibilityState === 'visible' && !contextLost) {
        elapsed += delta;

        ignition = Math.min(1, ignition + delta * 0.85);
        const easedIgnition = 1 - Math.pow(1 - ignition, 3);

        // Smooth dynamic winter wind gust wave
        const gustSpeed = 0.35 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(elapsed * 0.32), 2.0);
        windIntegral += delta * gustSpeed;

        // Cinematic figure-8 camera orbital drift + breathing zoom
        const targetX = Math.sin(elapsed * 0.34) * 0.52 + Math.cos(elapsed * 0.19) * 0.22;
        const targetY = Math.cos(elapsed * 0.27) * 0.28 + Math.sin(elapsed * 0.15) * 0.12;
        _camSmooth.x = THREE.MathUtils.damp(_camSmooth.x, targetX, 2.4, delta);
        _camSmooth.y = THREE.MathUtils.damp(_camSmooth.y, targetY, 2.4, delta);

        stationMesh.rotation.y = _camSmooth.x * 0.036;
        stationMesh.rotation.x = -_camSmooth.y * 0.024;
        camera.position.z = 5.2 - easedIgnition * 0.10 + Math.sin(elapsed * 0.34) * 0.06;

        // ------------------------------------------------------------------
        // Choreographed Fireworks Scheduler (Solo, Twin Salvos & Grand Volleys)
        // ------------------------------------------------------------------
        nextLaunchIn -= delta;
        if (nextLaunchIn <= 0) {
          volleyCounter++;
          if (volleyCounter === 1 || volleyCounter % 6 === 0) {
            // Symmetrical celebratory double salvo (left + right sky)
            launchRocket('left');
            launchRocket('right');
            if (volleyCounter % 12 === 0) {
              launchRocket('center');
            }
            nextLaunchIn = 2.6 + Math.random() * 1.1;
          } else {
            launchRocket();
            nextLaunchIn = 1.35 + Math.random() * 1.25;
          }
        }

        // Update ascending rockets & emit golden spark trails
        for (let i = 0; i < rockets.length; i++) {
          const r = rockets[i];
          if (!r.active) continue;

          r.x += r.vx * delta;
          r.y += r.vy * delta;
          r.vy -= 0.95 * delta;

          r.trailTimer -= delta;
          if (r.trailTimer <= 0) {
            r.trailTimer = 0.024;
            spawnFireworkParticle(
              r.x + (Math.random() - 0.5) * 0.03,
              r.y,
              r.z,
              (Math.random() - 0.5) * 0.14,
              -0.35 - Math.random() * 0.25,
              (Math.random() - 0.5) * 0.1,
              1.0,
              0.88,
              0.46,
              0.48 + Math.random() * 0.3,
              0.32 + Math.random() * 0.22,
              2.5,
              0.35,
              0.25
            );
          }

          if (r.y >= r.targetY || r.vy <= 0.35) {
            r.active = false;
            explodeRocket(r);
          }
        }

        // Update firework particle physics pool (zero allocations)
        for (let i = 0; i < FW_POOL_SIZE; i++) {
          const age = fwAge[i];
          if (age <= 0) continue;

          const nextAge = age + delta;
          const life = fwLife[i];
          if (nextAge >= life) {
            fwAge[i] = 0;
            fwAlpha[i] = 0;
            fwSize[i] = 0;
            continue;
          }

          fwAge[i] = nextAge;
          const t = nextAge / life;
          const i3 = i * 3;
          const damp = Math.exp(-fwDrag[i] * delta);

          fwVel[i3] *= damp;
          fwVel[i3 + 1] = fwVel[i3 + 1] * damp - fwGravity[i] * delta;
          fwVel[i3 + 2] *= damp;

          fwPos[i3] += fwVel[i3] * delta;
          fwPos[i3 + 1] += fwVel[i3 + 1] * delta;
          fwPos[i3 + 2] += fwVel[i3 + 2] * delta;

          const fade = Math.pow(Math.max(0, 1 - t), 1.35);
          if (fwStrobe[i] > 0.5 && t > 0.35) {
            // Shimmering festive glitter crackle in final stages
            const strobeWave = 0.5 + 0.5 * Math.sin(elapsed * 26.0 + fwPhase[i] * 5.0);
            fwAlpha[i] = fade * (0.28 + 0.92 * strobeWave);
            fwGlint[i] = 0.4 + 0.85 * strobeWave;
          } else {
            fwAlpha[i] = fade;
            fwGlint[i] = fade * 0.65;
          }
        }

        fwPosAttr.needsUpdate = true;
        fwColorAttr.needsUpdate = true;
        fwSizeAttr.needsUpdate = true;
        fwAlphaAttr.needsUpdate = true;
        fwGlintAttr.needsUpdate = true;

        // Smooth decay of firework illumination feedback uniforms on station snow & wet ice
        for (let i = 0; i < MAX_BURSTS; i++) {
          if (burstIntensities[i] > 0.001) {
            burstIntensities[i] *= Math.exp(-2.15 * delta);
          } else {
            burstIntensities[i] = 0;
          }
        }

        // Update shader uniforms
        stationMat.uniforms.uTime.value = elapsed;
        stationMat.uniforms.uPointer.value.copy(_camSmooth);
        stationMat.uniforms.uIgnition.value = easedIgnition;

        snowMat.uniforms.uTime.value = elapsed;
        snowMat.uniforms.uWind.value = windIntegral;
        snowMat.uniforms.uPointer.value.copy(_camSmooth);
        snowMat.uniforms.uIgnition.value = easedIgnition;

        sparkleMat.uniforms.uTime.value = elapsed;
        sparkleMat.uniforms.uPointer.value.copy(_camSmooth);
        sparkleMat.uniforms.uIgnition.value = easedIgnition;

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
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      planeGeo.dispose();
      stationMat.dispose();
      texture.dispose();
      sparkleGeo.dispose();
      sparkleMat.dispose();
      fireworkGeo.dispose();
      fireworkMat.dispose();
      snowGeo.dispose();
      snowMat.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (fallbackStatic) {
    return (
      <div className={`absolute inset-0 overflow-hidden bg-[#0B1219] ${className}`}>
        <img
          src={newYearStationArtworkUrl}
          alt="АГНКС «Лимон» — Новогодняя станция"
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
      className={`absolute inset-0 overflow-hidden bg-[#0B1219] ${className}`}
    />
  );
};
