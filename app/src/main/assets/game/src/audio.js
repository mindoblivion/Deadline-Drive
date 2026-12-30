export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.masterVolume = 0.85;
    this.engineVolume = 0.8;
    this.sfxVolume = 0.9;
    this.engineOsc = null;
    this.engineSubOsc = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.noiseBuffer = null;
    this.surfaceNoise = null;
    this.surfaceFilter = null;
    this.surfaceGain = null;
    this.rainNoise = null;
    this.rainFilter = null;
    this.rainGain = null;
    this.chopperOsc = null;
    this.chopperFilter = null;
    this.chopperLfo = null;
    this.chopperLfoGain = null;
    this.chopperGain = null;
    this.started = false;
  }

  unlock() {
    if (this.started) {
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.engineOsc = this.ctx.createOscillator();
      this.engineSubOsc = this.ctx.createOscillator();
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineGain = this.ctx.createGain();

      this.engineOsc.type = "sawtooth";
      this.engineSubOsc.type = "triangle";
      this.engineOsc.frequency.value = 48;
      this.engineSubOsc.frequency.value = 24;

      this.engineFilter.type = "lowpass";
      this.engineFilter.frequency.value = 180;

      this.engineGain.gain.value = 0.0;

      this.engineOsc.connect(this.engineFilter);
      this.engineSubOsc.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.ctx.destination);

      this.engineOsc.start();
      this.engineSubOsc.start();

      // Shared 2-second white noise buffer for tire skid, gravel rumble, and monsoon rain
      const len = this.ctx.sampleRate * 2;
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      this.surfaceNoise = this.ctx.createBufferSource();
      this.surfaceNoise.buffer = this.noiseBuffer;
      this.surfaceNoise.loop = true;
      this.surfaceFilter = this.ctx.createBiquadFilter();
      this.surfaceFilter.type = "bandpass";
      this.surfaceFilter.frequency.value = 800;
      this.surfaceFilter.Q.value = 1.6;
      this.surfaceGain = this.ctx.createGain();
      this.surfaceGain.gain.value = 0.0;
      this.surfaceNoise.connect(this.surfaceFilter);
      this.surfaceFilter.connect(this.surfaceGain);
      this.surfaceGain.connect(this.ctx.destination);
      this.surfaceNoise.start();

      this.rainNoise = this.ctx.createBufferSource();
      this.rainNoise.buffer = this.noiseBuffer;
      this.rainNoise.loop = true;
      this.rainFilter = this.ctx.createBiquadFilter();
      this.rainFilter.type = "lowpass";
      this.rainFilter.frequency.value = 1800;
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0.0;
      this.rainNoise.connect(this.rainFilter);
      this.rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.ctx.destination);
      this.rainNoise.start();

      // Rescue Chopper Rotor Loop (14.5 Hz LFO modulating warm lowpass rotor thump)
      this.chopperOsc = this.ctx.createOscillator();
      this.chopperOsc.type = "triangle";
      this.chopperOsc.frequency.value = 44;
      this.chopperFilter = this.ctx.createBiquadFilter();
      this.chopperFilter.type = "lowpass";
      this.chopperFilter.frequency.value = 120;
      this.chopperLfo = this.ctx.createOscillator();
      this.chopperLfo.type = "sine";
      this.chopperLfo.frequency.value = 14.5;
      this.chopperLfoGain = this.ctx.createGain();
      this.chopperLfoGain.gain.value = 75;
      this.chopperGain = this.ctx.createGain();
      this.chopperGain.gain.value = 0.0;

      this.chopperLfo.connect(this.chopperLfoGain);
      this.chopperLfoGain.connect(this.chopperFilter.frequency);
      this.chopperOsc.connect(this.chopperFilter);
      this.chopperFilter.connect(this.chopperGain);
      this.chopperGain.connect(this.ctx.destination);
      this.chopperOsc.start();
      this.chopperLfo.start();

      this.started = true;
    } catch (_) {
      this.started = false;
    }
  }

  /** Suspends/resumes the whole AudioContext (app background, pause). Safe before unlock(). */
  setContextSuspended(suspended) {
    if (!this.ctx) return;
    try {
      if (suspended && this.ctx.state === "running") {
        this.ctx.suspend().catch(() => {});
      } else if (!suspended && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    } catch {
      // ignore: some WebViews throw if the context is closing
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.muted && this.ctx) {
      const now = this.ctx.currentTime;
      if (this.engineGain) this.engineGain.gain.setTargetAtTime(0, now, 0.05);
      if (this.surfaceGain) this.surfaceGain.gain.setTargetAtTime(0, now, 0.05);
      if (this.rainGain) this.rainGain.gain.setTargetAtTime(0, now, 0.05);
      if (this.chopperGain) this.chopperGain.gain.setTargetAtTime(0, now, 0.05);
    }
  }

  setVolumes({ masterVolume, engineVolume, sfxVolume, muteAll }) {
    if (typeof masterVolume === "number") {
      this.masterVolume = Math.max(0, Math.min(1, masterVolume));
    }
    if (typeof engineVolume === "number") {
      this.engineVolume = Math.max(0, Math.min(1, engineVolume));
    }
    if (typeof sfxVolume === "number") {
      this.sfxVolume = Math.max(0, Math.min(1, sfxVolume));
    }
    if (typeof muteAll === "boolean") {
      this.setMuted(muteAll);
    }
  }

  setEngineProfile(chassisType = "starter_truck") {
    this.engineProfileKey = chassisType || "starter_truck";
    if (!this.engineOsc || !this.engineSubOsc) return;
    if (chassisType === "challenger_widebody") {
      this.engineOsc.type = "sawtooth";
      this.engineSubOsc.type = "square";
    } else if (chassisType === "wrx_rally" || chassisType === "dakar_coupe") {
      this.engineOsc.type = "triangle";
      this.engineSubOsc.type = "sawtooth";
    } else if (chassisType === "desert_buggy") {
      this.engineOsc.type = "square";
      this.engineSubOsc.type = "triangle";
    } else {
      this.engineOsc.type = "sawtooth";
      this.engineSubOsc.type = "triangle";
    }
  }

  updateEngine(active, speedRatio, throttle, engineTier = 0, nitroActive = false, rpmNorm = null) {
    if (!this.started || !this.ctx || !this.engineGain) return;
    const now = this.ctx.currentTime;
    const engineScale = this.masterVolume * this.engineVolume;
    if (this.muted || !active || engineScale <= 0.005) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }
    const key = this.engineProfileKey || "starter_truck";
    const profileMult =
      key === "challenger_widebody"
        ? { base: 34, sub: 0.5, range: 94, filter: 420 }
        : key === "wrx_rally"
          ? { base: 52, sub: 0.66, range: 118, filter: 560 }
          : key === "dakar_coupe"
            ? { base: 58, sub: 0.75, range: 132, filter: 620 }
            : key === "desert_buggy"
              ? { base: 64, sub: 0.5, range: 145, filter: 680 }
              : key === "cargo_van" || key === "starter_truck"
                ? { base: 36, sub: 0.5, range: 86, filter: 360 }
                : { base: 42, sub: 0.5, range: 102, filter: 460 };
    const baseFreq = profileMult.base + engineTier * 5;
    const pitchDrive = typeof rpmNorm === "number" ? rpmNorm : speedRatio;
    const revFreq = baseFreq + pitchDrive * profileMult.range + (throttle > 0 ? 14 : 0) + (nitroActive ? 28 : 0);
    this.engineOsc.frequency.setTargetAtTime(revFreq, now, 0.05);
    this.engineSubOsc.frequency.setTargetAtTime(revFreq * profileMult.sub, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(160 + pitchDrive * profileMult.filter + (nitroActive ? 280 : 0), now, 0.07);
    this.engineGain.gain.setTargetAtTime((0.05 + Math.abs(throttle) * 0.045) * engineScale, now, 0.07);
  }

  updateSurfaceAudio(active, slipIntensity, offroadSpeedRatio, lockedBrakes = false) {
    if (!this.started || !this.ctx || !this.surfaceGain) return;
    const now = this.ctx.currentTime;
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || !active || scale <= 0.005) {
      this.surfaceGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }
    const skidAmt = Math.min(1, slipIntensity + (lockedBrakes ? 0.65 : 0));
    const targetFreq = skidAmt > 0.25 ? 1150 + skidAmt * 650 : 320 + offroadSpeedRatio * 480;
    const targetQ = skidAmt > 0.25 ? 4.2 : 0.9;
    const gainVal = Math.max(skidAmt * 0.045, offroadSpeedRatio * 0.035) * scale;
    this.surfaceFilter.frequency.setTargetAtTime(targetFreq, now, 0.06);
    this.surfaceFilter.Q.setTargetAtTime(targetQ, now, 0.06);
    this.surfaceGain.gain.setTargetAtTime(gainVal, now, 0.06);
  }

  updateWeatherAudio(rainIntensity, thunderTrigger = false) {
    if (!this.started || !this.ctx || !this.rainGain) return;
    const now = this.ctx.currentTime;
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || scale <= 0.005 || rainIntensity <= 0.08) {
      this.rainGain.gain.setTargetAtTime(0, now, 0.2);
      return;
    }
    this.rainFilter.frequency.setTargetAtTime(1100 + rainIntensity * 1400, now, 0.2);
    this.rainGain.gain.setTargetAtTime(rainIntensity * 0.042 * scale, now, 0.2);
    if (thunderTrigger) {
      this.playThunder();
    }
  }

  updateChopperAudio(active, distMeters = 9999) {
    if (!this.started || !this.ctx || !this.chopperGain) return;
    const now = this.ctx.currentTime;
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || !active || scale <= 0.005 || distMeters > 280) {
      this.chopperGain.gain.setTargetAtTime(0, now, 0.14);
      return;
    }
    const prox = Math.max(0, 1 - distMeters / 280);
    const gainVal = prox * prox * 0.075 * scale;
    this.chopperGain.gain.setTargetAtTime(gainVal, now, 0.12);
  }

  playTurboBlowoff(intensity = 0.7) {
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || !this.ctx || !this.noiseBuffer || scale <= 0.005) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = 3.2;
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(680, now + 0.22);
    const gain = this.ctx.createGain();
    const peak = Math.max(0.002, Math.min(0.11, 0.055 + intensity * 0.045) * scale);
    gain.gain.setValueAtTime(peak, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.26);
  }

  playThunder() {
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || !this.ctx || !this.noiseBuffer || scale <= 0.005) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(180, now);
    filter.frequency.exponentialRampToValueAtTime(48, now + 1.6);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.002, 0.18 * scale), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 1.85);
  }

  playPitStopService() {
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || !this.ctx || scale <= 0.005) return;
    const now = this.ctx.currentTime;
    [520, 780].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(Math.max(0.002, 0.09 * scale), now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.16);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.18);
    });
  }

  playWrenchInstall() {
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || !this.ctx || scale <= 0.005) return;
    const now = this.ctx.currentTime;
    const tones = [420, 620, 860];
    tones.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now + idx * 0.06);
      gain.gain.setValueAtTime(Math.max(0.002, 0.11 * scale), now + idx * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.12);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.13);
    });
  }

  playEngineStart() {
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || !this.ctx || scale <= 0.005) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(34, now);
    osc.frequency.exponentialRampToValueAtTime(128, now + 0.28);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.65);
    gain.gain.setValueAtTime(Math.max(0.002, 0.14 * scale), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.72);
  }

  playImpact(intensity = 0.6) {
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || !this.ctx || scale <= 0.005) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.18);
    gain.gain.setValueAtTime(Math.max(0.002, Math.min(0.18, 0.08 + intensity * 0.1) * scale), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  playAirLand(intensity = 0.7) {
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || !this.ctx || scale <= 0.005) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.22);
    gain.gain.setValueAtTime(Math.max(0.002, Math.min(0.22, 0.11 + intensity * 0.1) * scale), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);

    if (this.noiseBuffer) {
      const gravel = this.ctx.createBufferSource();
      gravel.buffer = this.noiseBuffer;
      const gFilter = this.ctx.createBiquadFilter();
      gFilter.type = "lowpass";
      gFilter.frequency.setValueAtTime(620, now);
      gFilter.frequency.exponentialRampToValueAtTime(150, now + 0.18);
      const gGain = this.ctx.createGain();
      gGain.gain.setValueAtTime(Math.max(0.002, Math.min(0.14, 0.06 + intensity * 0.06) * scale), now);
      gGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      gravel.connect(gFilter);
      gFilter.connect(gGain);
      gGain.connect(this.ctx.destination);
      gravel.start(now);
      gravel.stop(now + 0.2);
    }
  }

  playExplosion() {
    const scale = this.masterVolume * this.sfxVolume;
    if (this.muted || !this.ctx || !this.noiseBuffer || scale <= 0.005) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(55, now + 0.6);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.002, 0.22 * scale), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.7);
  }
}
