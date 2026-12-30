import * as THREE from "../vendor/three.module.min.js";
import { setVfxQuality } from "./vfx.js";

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = position;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunColor;
  uniform float uCloudCover;
  uniform float uTime;
  uniform float uLightning;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.04;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, 0.0, 1.0);
    float horizonCurve = pow(1.0 - h, 2.35);

    vec3 sky = mix(uZenithColor, uHorizonColor, horizonCurve);

    // Mie forward scattering + crisp photorealistic Sun Disc
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    float sunHalo = pow(sunDot, 12.0) * 0.42 + pow(sunDot, 96.0) * 0.65;
    float sunDisc = smoothstep(0.99915, 0.99965, sunDot);
    sky += uSunColor * (sunHalo + sunDisc * 2.4) * (1.0 - uCloudCover * 0.62);

    // Procedural drifting Texas cumulus / storm cloud layer
    if (dir.y > 0.02) {
      vec2 cloudUv = dir.xz / (dir.y + 0.18) * 1.45 + vec2(uTime * 0.012, uTime * 0.005);
      float c = fbm(cloudUv);
      float threshold = mix(0.62, 0.34, uCloudCover);
      float cloudAlpha = smoothstep(threshold, threshold + 0.24, c) * smoothstep(0.02, 0.22, dir.y);
      vec3 cloudLit = mix(vec3(0.98, 0.95, 0.91), uHorizonColor * 1.08, 0.35);
      vec3 cloudStorm = vec3(0.20, 0.24, 0.30);
      vec3 cloudCol = mix(cloudLit, cloudStorm, uCloudCover * 0.78);
      cloudCol += uSunColor * pow(sunDot, 8.0) * 0.38;
      sky = mix(sky, cloudCol, cloudAlpha * mix(0.55, 0.92, uCloudCover));
    }

    // Monsoon lightning flash across cloud deck
    sky += vec3(0.75, 0.85, 1.0) * uLightning * 0.85;

    // Ground bounce below horizon
    if (dir.y < 0.0) {
      sky = mix(uHorizonColor, uHorizonColor * 0.42, clamp(-dir.y * 4.0, 0.0, 1.0));
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

// "Season 01: Dustfall" colour grade targets (see docs/ART-PIPELINE.md)
const DUSTFALL_HAZE = new THREE.Color(0xdcb98d);
const DUSTFALL_GROUND_HAZE = new THREE.Color(0xb88f63);

export class DynamicSkyWeather {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.weatherMode = "dynamic"; // "dynamic" | "clear" | "sunset" | "rain"
    this.particleQuality = "high";
    this.drawDistanceMode = "far";

    // Cycle starts in bright afternoon Texas sun (~0.28) and evolves slowly
    this.cycleTime = 0.28;
    this.elapsed = 0;
    this.lightningTimer = 4.0;
    this.lightningFlash = 0;
    this.rainIntensity = 0;
    this.dustIntensity = 0;
    this._envRefreshAccum = 0;

    // 1. Atmospheric Sky Dome
    this.skyUniforms = {
      uSunDir: { value: new THREE.Vector3(0.55, 0.62, 0.45) },
      uZenithColor: { value: new THREE.Color(0x2b6cb0) },
      uHorizonColor: { value: new THREE.Color(0xd9b38c) },
      uSunColor: { value: new THREE.Color(0xfff1d0) },
      uCloudCover: { value: 0.28 },
      uTime: { value: 0 },
      uLightning: { value: 0 },
    };

    const skyGeo = new THREE.SphereGeometry(3600, 28, 18);
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyDome = new THREE.Mesh(skyGeo, this.skyMat);
    scene.add(this.skyDome);

    // 2. Dynamic Sun & Bounce Hemisphere Lighting
    this.hemiLight = new THREE.HemisphereLight(0xcbe4ff, 0x8f623c, 1.15);
    scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff2d6, 1.9);
    this.sunLight.position.set(400, 520, 320);
    scene.add(this.sunLight);

    // 3. Procedural PMREM Environment Map for realistic PBR clearcoat/glass/chrome reflections
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();
    this.envScene = new THREE.Scene();
    this.envDome = new THREE.Mesh(new THREE.SphereGeometry(40, 16, 12), this.skyMat);
    this.envScene.add(this.envDome);
    this.envTarget = null;
    this._bakeEnvironment();

    // 4. Instanced Monsoon Rain & Texas Haboob Dust Streaks around player camera
    const rainGeo = new THREE.BoxGeometry(0.035, 1.65, 0.035);
    const rainMat = new THREE.MeshBasicMaterial({ color: 0xcbe5ff, transparent: true, opacity: 0.42 });
    this.rainCount = 180;
    this.rainInst = new THREE.InstancedMesh(rainGeo, rainMat, this.rainCount);
    this.rainInst.frustumCulled = false;
    this.rainDrops = Array.from({ length: this.rainCount }, () => ({
      x: (Math.random() - 0.5) * 56,
      y: Math.random() * 24,
      z: (Math.random() - 0.5) * 56,
      spd: 24 + Math.random() * 10,
    }));
    scene.add(this.rainInst);

    this._dummy = new THREE.Object3D();
    this.currentLabel = "02:30 PM • CLEAR TEXAS";
  }

  _bakeEnvironment() {
    const prevTarget = this.envTarget;
    this.envTarget = this.pmrem.fromScene(this.envScene, 0.04);
    this.scene.environment = this.envTarget.texture;
    if (prevTarget) prevTarget.dispose();
  }

  setConfig({ weatherMode, particleQuality, drawDistanceMode }) {
    const changedWeather = weatherMode && weatherMode !== this.weatherMode;
    if (weatherMode) this.weatherMode = weatherMode;
    if (particleQuality) {
      this.particleQuality = particleQuality;
      setVfxQuality(particleQuality); // vehicle dust / tracks / sparks follow the same setting
    }
    if (drawDistanceMode) this.drawDistanceMode = drawDistanceMode;
    if (changedWeather) {
      this._envRefreshAccum = 99;
    }
  }

  getRoadGripMultiplier() {
    // Rain subtly makes Texas asphalt slicker (forza-style wet road feel!)
    return 1.0 - this.rainIntensity * 0.22;
  }

  getWeatherLabel() {
    return this.currentLabel;
  }

  update(dt, camera, fog, targetPos) {
    this.elapsed += dt;
    this.skyUniforms.uTime.value = this.elapsed;

    // Keep sky dome centered on camera so horizon never clips
    this.skyDome.position.copy(camera.position);

    // Determine sun angle & weather weights
    let sunElev = 0.72;
    let sunAzimuth = 0.65;
    let cloudTarget = 0.22;
    let rainTarget = 0.0;
    let dustTarget = 0.0;
    let timeStr = "02:30 PM";
    let condStr = "CLEAR SUN";

    if (this.weatherMode === "clear") {
      sunElev = 0.85;
      sunAzimuth = 0.55;
      cloudTarget = 0.16;
      timeStr = "01:45 PM";
      condStr = "TEXAS SUN";
    } else if (this.weatherMode === "sunset") {
      sunElev = 0.19;
      sunAzimuth = -0.85;
      cloudTarget = 0.42;
      timeStr = "06:40 PM";
      condStr = "GOLDEN HOUR";
    } else if (this.weatherMode === "dusk") {
      sunElev = 0.13;
      sunAzimuth = -1.15;
      cloudTarget = 0.56;
      dustTarget = 0.48;
      timeStr = "07:35 PM";
      condStr = "RED MESA DUSK";
    } else if (this.weatherMode === "rain") {
      sunElev = 0.34;
      sunAzimuth = 0.9;
      cloudTarget = 0.92;
      rainTarget = 1.0;
      timeStr = "05:15 PM";
      condStr = "MONSOON STORM";
    } else {
      // Dynamic ~5.5 minute full weather & solar cycle
      this.cycleTime = (this.cycleTime + dt / 330) % 1.0;
      const phaseAngle = this.cycleTime * Math.PI * 2;
      sunElev = THREE.MathUtils.clamp(0.42 + Math.sin(phaseAngle) * 0.42, 0.11, 0.88);
      sunAzimuth = phaseAngle * 0.5 + 0.4;

      if (this.cycleTime < 0.35) {
        cloudTarget = 0.2;
        timeStr = "02:15 PM";
        condStr = "TEXAS SUN";
      } else if (this.cycleTime < 0.55) {
        cloudTarget = 0.46;
        dustTarget = 0.65;
        timeStr = "04:50 PM";
        condStr = "DUST SQUALL";
      } else if (this.cycleTime < 0.78) {
        cloudTarget = 0.88;
        rainTarget = 0.85;
        timeStr = "06:05 PM";
        condStr = "MONSOON";
      } else {
        cloudTarget = 0.35;
        timeStr = "07:10 PM";
        condStr = "GOLDEN HOUR";
      }
    }

    this.currentLabel = `${timeStr} • ${condStr}`;
    this.rainIntensity = THREE.MathUtils.lerp(this.rainIntensity, rainTarget, Math.min(1, dt * 0.8));
    this.dustIntensity = THREE.MathUtils.lerp(this.dustIntensity, dustTarget, Math.min(1, dt * 0.8));

    // Sun vector
    const sunDir = new THREE.Vector3(
      Math.cos(sunAzimuth) * Math.cos(sunElev),
      Math.sin(sunElev),
      Math.sin(sunAzimuth) * Math.cos(sunElev)
    ).normalize();
    this.skyUniforms.uSunDir.value.copy(sunDir);
    this.sunLight.position.copy(sunDir).multiplyScalar(600);

    // Photorealistic Sky & Sunlight Color Interpolation
    const lowSun = 1.0 - THREE.MathUtils.clamp((sunElev - 0.1) / 0.55, 0, 1);

    const zenithDay = new THREE.Color(0x2867a8);
    const zenithSunset = new THREE.Color(0x3a436e);
    const zenithStorm = new THREE.Color(0x242c38);
    const zenith = zenithDay.clone().lerp(zenithSunset, lowSun).lerp(zenithStorm, this.rainIntensity * 0.85);

    const horizonDay = new THREE.Color(0xdfd3be);
    const horizonSunset = new THREE.Color(0xe68b4e);
    const horizonDust = new THREE.Color(0xc9915d);
    const horizonStorm = new THREE.Color(0x52606e);
    const horizon = horizonDay
      .clone()
      .lerp(horizonSunset, lowSun * 0.9)
      .lerp(horizonDust, this.dustIntensity * 0.75)
      .lerp(horizonStorm, this.rainIntensity * 0.82)
      // Season 01 "Dustfall" grade: permanent sun-bleached dust haze on the horizon (fades in storms)
      .lerp(DUSTFALL_HAZE, 0.2 * (1 - this.rainIntensity));

    const sunDay = new THREE.Color(0xfff4de);
    const sunGolden = new THREE.Color(0xff9c4a);
    const sunStorm = new THREE.Color(0x9cb3c9);
    const sunCol = sunDay.clone().lerp(sunGolden, lowSun).lerp(sunStorm, this.rainIntensity * 0.7);

    this.skyUniforms.uZenithColor.value.copy(zenith);
    this.skyUniforms.uHorizonColor.value.copy(horizon);
    this.skyUniforms.uSunColor.value.copy(sunCol);
    this.skyUniforms.uCloudCover.value = THREE.MathUtils.lerp(
      this.skyUniforms.uCloudCover.value,
      cloudTarget,
      Math.min(1, dt * 0.7)
    );

    // Lightning in monsoon storms
    if (this.rainIntensity > 0.45) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningFlash = 1.0;
        this.lightningTimer = 4.5 + Math.random() * 8.0;
      }
    }
    this.lightningFlash = Math.max(0, this.lightningFlash - dt * 3.8);
    this.skyUniforms.uLightning.value = this.lightningFlash;

    // Light intensities & colors
    this.sunLight.color.copy(sunCol);
    this.sunLight.intensity =
      (2.15 - lowSun * 0.45 - this.rainIntensity * 0.95) + this.lightningFlash * 2.4;
    this.hemiLight.color.copy(zenith).lerp(new THREE.Color(0xffffff), 0.38);
    this.hemiLight.groundColor.copy(horizon).multiplyScalar(0.55);
    this.hemiLight.intensity = (1.15 - this.rainIntensity * 0.28) + this.lightningFlash * 0.75;

    // Fog & Draw Distance synced to horizon color
    if (fog) {
      // Warm, slightly darker ground haze than the sky horizon so distant terrain melts into dust
      fog.color.copy(horizon).lerp(DUSTFALL_GROUND_HAZE, 0.22 * (1 - this.rainIntensity));
      const baseDensity =
        this.drawDistanceMode === "near"
          ? 0.00145
          : this.drawDistanceMode === "standard"
          ? 0.00082
          : 0.00046;
      fog.density = baseDensity * (1 + this.dustIntensity * 0.75 + this.rainIntensity * 0.65);
    }

    // Update Instanced Monsoon Rain Streaks
    const allowRain = this.particleQuality !== "off" && this.rainIntensity > 0.12;
    this.rainInst.visible = allowRain;
    if (allowRain) {
      const activeCount = this.particleQuality === "low" ? 70 : this.rainCount;
      this.rainInst.count = activeCount;
      this.rainInst.material.opacity = Math.min(0.45, this.rainIntensity * 0.46);
      const cx = targetPos ? targetPos.x : camera.position.x;
      const cy = targetPos ? targetPos.y : camera.position.y;
      const cz = targetPos ? targetPos.z : camera.position.z;

      for (let i = 0; i < activeCount; i++) {
        const drop = this.rainDrops[i];
        drop.y -= drop.spd * dt;
        drop.x -= 4.2 * dt;
        if (drop.y < -2) {
          drop.y = 22 + Math.random() * 4;
          drop.x = (Math.random() - 0.5) * 56;
          drop.z = (Math.random() - 0.5) * 56;
        }
        this._dummy.position.set(cx + drop.x, cy + drop.y, cz + drop.z);
        this._dummy.rotation.set(0, 0, -0.18);
        this._dummy.updateMatrix();
        this.rainInst.setMatrixAt(i, this._dummy.matrix);
      }
      this.rainInst.instanceMatrix.needsUpdate = true;
    }

    // Periodically refresh IBL environment map so car clearcoat reflections follow the sun & weather
    this._envRefreshAccum += dt;
    if (this._envRefreshAccum >= 6.0) {
      this._envRefreshAccum = 0;
      this._bakeEnvironment();
    }
  }

  dispose() {
    if (this.envTarget) this.envTarget.dispose();
    this.pmrem.dispose();
  }
}
