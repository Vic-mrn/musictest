/* ==========================================================================
   AURA · Web Audio Engine, 3-Band EQ & 4 Monochrome Liquid Glass Visualizers
   ========================================================================== */

(function (global) {
  "use strict";

  const EQ_PRESETS = {
    flat: { low: 0, mid: 0, high: 0 },
    bass: { low: 7.5, mid: -1.5, high: 1.5 },
    crystal: { low: 1.5, mid: 2.5, high: 6.5 },
    night: { low: 4.5, mid: -2.0, high: -3.5 },
  };

  const MONOCHROME_THEMES = {
    dark: {
      shades: ["#ffffff", "#d0d3da", "#8c9099"],
      highlight: "rgba(255, 255, 255, 0.86)",
      rim: "rgba(255, 255, 255, 0.34)",
      horizon: "rgba(255, 255, 255, 0.36)",
    },
    light: {
      shades: ["#141519", "#4b4e57", "#858994"],
      highlight: "rgba(20, 21, 25, 0.82)",
      rim: "rgba(20, 21, 25, 0.24)",
      horizon: "rgba(20, 21, 25, 0.28)",
    },
  };

  class AURAVisualizerEngine {
    constructor(canvasEl, audioEl) {
      this.canvas = canvasEl;
      this.ctx = canvasEl.getContext("2d");
      this.audioEl = audioEl;

      this.audioCtx = null;
      this.sourceNode = null;
      this.analyser = null;
      this.lowFilter = null;
      this.midFilter = null;
      this.highFilter = null;

      this.freqData = null;
      this.timeData = null;
      this.barPeaks = new Float32Array(64);
      this.barSmooth = new Float32Array(64);

      this.mode = "liquid";
      this.theme = "dark";
      this.isPlaying = false;
      this.time = 0;
      this.width = 600;
      this.height = 360;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.particles = this._createParticles(56);
      this._rafId = null;

      this._setupResize();
      this._startLoop();
    }

    initAudioGraph() {
      if (this.audioCtx) {
        if (this.audioCtx.state === "suspended") {
          this.audioCtx.resume().catch(() => {});
        }
        return;
      }

      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;

      this.audioCtx = new AudioCtx();
      this.sourceNode = this.audioCtx.createMediaElementSource(this.audioEl);

      this.lowFilter = this.audioCtx.createBiquadFilter();
      this.lowFilter.type = "lowshelf";
      this.lowFilter.frequency.value = 110;

      this.midFilter = this.audioCtx.createBiquadFilter();
      this.midFilter.type = "peaking";
      this.midFilter.frequency.value = 1100;
      this.midFilter.Q.value = 0.9;

      this.highFilter = this.audioCtx.createBiquadFilter();
      this.highFilter.type = "highshelf";
      this.highFilter.frequency.value = 5200;

      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.82;

      this.sourceNode.connect(this.lowFilter);
      this.lowFilter.connect(this.midFilter);
      this.midFilter.connect(this.highFilter);
      this.highFilter.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);

      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this.timeData = new Uint8Array(this.analyser.fftSize);
    }

    setEqPreset(presetName) {
      const preset = EQ_PRESETS[presetName] || EQ_PRESETS.flat;
      if (!this.audioCtx || !this.lowFilter) return;
      const now = this.audioCtx.currentTime;
      this.lowFilter.gain.setTargetAtTime(preset.low, now, 0.08);
      this.midFilter.gain.setTargetAtTime(preset.mid, now, 0.08);
      this.highFilter.gain.setTargetAtTime(preset.high, now, 0.08);
    }

    setMode(mode) {
      this.mode = mode;
    }

    setTheme(theme) {
      this.theme = theme === "light" ? "light" : "dark";
    }

    setPlaying(playing) {
      this.isPlaying = Boolean(playing);
      if (playing) this.initAudioGraph();
    }

    _getColors() {
      return MONOCHROME_THEMES[this.theme] || MONOCHROME_THEMES.dark;
    }

    _setupResize() {
      const updateSize = () => {
        const rect = this.canvas.parentElement.getBoundingClientRect();
        this.dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.width = Math.max(240, rect.width);
        this.height = Math.max(220, rect.height);
        this.canvas.width = Math.floor(this.width * this.dpr);
        this.canvas.height = Math.floor(this.height * this.dpr);
        this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      };

      updateSize();

      if ("ResizeObserver" in global) {
        const ro = new ResizeObserver(updateSize);
        ro.observe(this.canvas.parentElement);
      } else {
        global.addEventListener("resize", updateSize);
      }
    }

    _createParticles(count) {
      const list = [];
      for (let i = 0; i < count; i++) {
        list.push({
          x: Math.random(),
          y: Math.random(),
          vx: (Math.random() - 0.5) * 0.0013,
          vy: (Math.random() - 0.5) * 0.0013 - 0.00035,
          radius: 4 + Math.random() * 13,
          shadeIdx: i % 3,
          phase: Math.random() * Math.PI * 2,
        });
      }
      return list;
    }

    _hexToRgba(hex, alpha) {
      const clean = (hex || "#ffffff").replace("#", "");
      const num = parseInt(clean, 16);
      const r = (num >> 16) & 255;
      const g = (num >> 8) & 255;
      const b = num & 255;
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    _sampleAudioMetrics() {
      let bass = 0;
      let mid = 0;
      let high = 0;

      if (this.analyser && this.isPlaying) {
        this.analyser.getByteFrequencyData(this.freqData);
        this.analyser.getByteTimeDomainData(this.timeData);

        const len = this.freqData.length;
        for (let i = 0; i < 16; i++) bass += this.freqData[i];
        bass = bass / (16 * 255);

        for (let i = 16; i < 96; i++) mid += this.freqData[i];
        mid = mid / (80 * 255);

        for (let i = 96; i < Math.min(240, len); i++) high += this.freqData[i];
        high = high / (144 * 255);
      } else {
        bass = 0.055 + Math.sin(this.time * 1.4) * 0.022;
        mid = 0.045 + Math.cos(this.time * 1.1) * 0.018;
        high = 0.035 + Math.sin(this.time * 0.9) * 0.014;
      }

      const energy = Math.min(1, bass * 0.52 + mid * 0.33 + high * 0.15);
      const root = document.documentElement;
      root.style.setProperty("--audio-energy", energy.toFixed(3));
      root.style.setProperty("--audio-bass", bass.toFixed(3));

      return { bass, mid, high, energy };
    }

    _startLoop() {
      const render = () => {
        this.time += 0.016;
        const metrics = this._sampleAudioMetrics();
        this.ctx.clearRect(0, 0, this.width, this.height);

        if (this.mode === "liquid") {
          this._drawLiquidWaves(metrics);
        } else if (this.mode === "bars") {
          this._drawCrystalBars();
        } else if (this.mode === "orb") {
          this._drawPrismOrb(metrics);
        } else {
          this._drawRefractionParticles(metrics);
        }

        this._rafId = requestAnimationFrame(render);
      };

      this._rafId = requestAnimationFrame(render);
    }

    /* ----------------------------------------------------------------------
       Modo 1: Ondas Líquidas Monocromáticas
       ---------------------------------------------------------------------- */
    _drawLiquidWaves(metrics) {
      const { ctx, width, height, time } = this;
      const { shades, highlight } = this._getColors();
      const layers = 4;

      for (let layer = 0; layer < layers; layer++) {
        const ratio = layer / (layers - 1);
        const baseY = height * (0.58 + layer * 0.095);
        const ampBase = 16 + (layer + 1) * 12 + metrics.bass * 60;
        const freqStep = 0.008 + layer * 0.003;
        const speed = (layer % 2 === 0 ? 1 : -0.85) * (1.15 + layer * 0.35);

        const points = [];
        const segments = 40;

        for (let i = 0; i <= segments; i++) {
          const x = (i / segments) * width;
          const normX = i / segments;
          const envelope = Math.sin(normX * Math.PI);

          let audioLift = 0;
          if (this.analyser && this.isPlaying && this.freqData) {
            const bin = Math.floor(Math.pow(normX, 1.35) * 120) + layer * 4;
            const val = (this.freqData[Math.min(bin, this.freqData.length - 1)] || 0) / 255;
            audioLift = val * (38 + (layers - layer) * 16);
          }

          const wave =
            Math.sin(x * freqStep + time * speed + layer * 1.4) * ampBase * 0.55 +
            Math.cos(x * freqStep * 1.7 - time * speed * 0.7) * ampBase * 0.25;

          const y = baseY - (wave + audioLift) * (0.35 + envelope * 0.85);
          points.push({ x, y });
        }

        ctx.beginPath();
        ctx.moveTo(0, height);
        ctx.lineTo(points[0].x, points[0].y);

        for (let i = 0; i < points.length - 1; i++) {
          const midX = (points[i].x + points[i + 1].x) / 2;
          const midY = (points[i].y + points[i + 1].y) / 2;
          ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
        }

        const last = points[points.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.lineTo(width, height);
        ctx.closePath();

        const c1 = shades[layer % 3];
        const c2 = shades[(layer + 1) % 3];
        const grad = ctx.createLinearGradient(0, baseY - 120, width, height);
        grad.addColorStop(0, this._hexToRgba(c1, 0.2 - ratio * 0.05));
        grad.addColorStop(0.55, this._hexToRgba(c2, 0.13 - ratio * 0.03));
        grad.addColorStop(1, this._hexToRgba(c1, 0.02));

        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 0; i < points.length - 1; i++) {
          const midX = (points[i].x + points[i + 1].x) / 2;
          const midY = (points[i].y + points[i + 1].y) / 2;
          ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
        }
        ctx.lineTo(last.x, last.y);

        const strokeGrad = ctx.createLinearGradient(0, 0, width, 0);
        strokeGrad.addColorStop(0, this._hexToRgba(c1, 0.06));
        strokeGrad.addColorStop(0.3, this._hexToRgba(c1, 0.55));
        strokeGrad.addColorStop(0.5, highlight);
        strokeGrad.addColorStop(0.75, this._hexToRgba(c2, 0.55));
        strokeGrad.addColorStop(1, this._hexToRgba(c1, 0.06));

        ctx.strokeStyle = strokeGrad;
        ctx.lineWidth = layer === 0 ? 2.1 : 1.3;
        ctx.stroke();
      }
    }

    /* ----------------------------------------------------------------------
       Modo 2: Espectro Cristal Monocromático
       ---------------------------------------------------------------------- */
    _drawCrystalBars() {
      const { ctx, width, height, time } = this;
      const { shades, highlight, rim, horizon } = this._getColors();
      const barCount = Math.min(54, Math.max(28, Math.floor(width / 15)));
      const paddingX = Math.max(20, width * 0.05);
      const usableW = width - paddingX * 2;
      const gap = 5;
      const barW = Math.max(4, (usableW - gap * (barCount - 1)) / barCount);
      const baseline = height * 0.8;
      const maxBarH = height * 0.56;

      for (let i = 0; i < barCount; i++) {
        let target = 0;
        if (this.analyser && this.isPlaying && this.freqData) {
          const norm = i / (barCount - 1);
          const binIndex = Math.floor(Math.pow(norm, 1.65) * 190) + 2;
          target = (this.freqData[Math.min(binIndex, this.freqData.length - 1)] || 0) / 255;
        } else {
          target = 0.06 + Math.abs(Math.sin(time * 1.9 + i * 0.24)) * 0.085;
        }

        this.barSmooth[i] += (target - this.barSmooth[i]) * 0.26;
        const val = this.barSmooth[i];
        const barH = Math.max(8, val * maxBarH);

        if (barH > this.barPeaks[i]) {
          this.barPeaks[i] = barH;
        } else {
          this.barPeaks[i] = Math.max(barH, this.barPeaks[i] - 1.35);
        }

        const x = paddingX + i * (barW + gap);
        const y = baseline - barH;
        const radius = Math.min(barW / 2, 7);

        const barGrad = ctx.createLinearGradient(x, y, x, baseline);
        barGrad.addColorStop(0, highlight);
        barGrad.addColorStop(0.24, this._hexToRgba(shades[0], 0.56));
        barGrad.addColorStop(0.75, this._hexToRgba(shades[1], 0.34));
        barGrad.addColorStop(1, this._hexToRgba(shades[2], 0.1));

        this._roundRect(ctx, x, y, barW, barH, radius);
        ctx.fillStyle = barGrad;
        ctx.fill();
        ctx.strokeStyle = rim;
        ctx.lineWidth = 0.8;
        ctx.stroke();

        const peakY = baseline - this.barPeaks[i] - 6;
        ctx.beginPath();
        ctx.arc(x + barW / 2, peakY, Math.min(barW * 0.3, 2.8), 0, Math.PI * 2);
        ctx.fillStyle = highlight;
        ctx.fill();

        const reflH = barH * 0.26;
        const reflGrad = ctx.createLinearGradient(x, baseline + 3, x, baseline + 3 + reflH);
        reflGrad.addColorStop(0, this._hexToRgba(shades[1], 0.18));
        reflGrad.addColorStop(1, "rgba(0, 0, 0, 0)");

        this._roundRect(ctx, x, baseline + 4, barW, reflH, radius);
        ctx.fillStyle = reflGrad;
        ctx.fill();
      }

      const lineGrad = ctx.createLinearGradient(paddingX, baseline, width - paddingX, baseline);
      lineGrad.addColorStop(0, "rgba(0,0,0,0)");
      lineGrad.addColorStop(0.5, horizon);
      lineGrad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = lineGrad;
      ctx.fillRect(paddingX, baseline + 1, usableW, 1.2);
    }

    /* ----------------------------------------------------------------------
       Modo 3: Orbe de Mercurio Líquido Monocromático
       ---------------------------------------------------------------------- */
    _drawPrismOrb(metrics) {
      const { ctx, width, height, time } = this;
      const { shades, highlight } = this._getColors();
      const cx = width / 2;
      const cy = height / 2 - (this.isPlaying ? 12 : 24);
      const baseRadius = Math.min(width, height) * 0.25 + metrics.bass * 18;

      const glow = ctx.createRadialGradient(cx, cy, baseRadius * 0.45, cx, cy, baseRadius * 2.05);
      glow.addColorStop(0, this._hexToRgba(shades[0], 0.16 + metrics.bass * 0.18));
      glow.addColorStop(0.45, this._hexToRgba(shades[1], 0.08 + metrics.mid * 0.08));
      glow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, baseRadius * 2.05, 0, Math.PI * 2);
      ctx.fill();

      for (let ring = 0; ring < 3; ring++) {
        const pts = 72;
        const rOffset = baseRadius + ring * 16;
        const coords = [];

        for (let i = 0; i < pts; i++) {
          const angle = (i / pts) * Math.PI * 2 - Math.PI / 2;
          let amp = 0;

          if (this.analyser && this.isPlaying && this.freqData) {
            const mirrorIdx = i < pts / 2 ? i : pts - i;
            const bin = Math.floor((mirrorIdx / (pts / 2)) * 96) + ring * 8;
            amp = ((this.freqData[bin] || 0) / 255) * (46 - ring * 9);
          } else {
            amp = Math.sin(angle * 3 + time * 1.8 + ring) * 6 + Math.cos(angle * 5 - time) * 4;
          }

          const organic = Math.sin(angle * 4 + time * (1.4 + ring * 0.5)) * (4 + metrics.mid * 10);
          const r = rOffset + amp + organic;
          coords.push({
            x: cx + Math.cos(angle) * r,
            y: cy + Math.sin(angle) * r,
          });
        }

        ctx.beginPath();
        for (let i = 0; i < pts; i++) {
          const curr = coords[i];
          const next = coords[(i + 1) % pts];
          const midX = (curr.x + next.x) / 2;
          const midY = (curr.y + next.y) / 2;
          if (i === 0) {
            const prev = coords[pts - 1];
            ctx.moveTo((prev.x + curr.x) / 2, (prev.y + curr.y) / 2);
          }
          ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
        }
        ctx.closePath();

        const ringGrad = ctx.createLinearGradient(cx - rOffset, cy - rOffset, cx + rOffset, cy + rOffset);
        ringGrad.addColorStop(0, this._hexToRgba(shades[ring % 3], 0.72));
        ringGrad.addColorStop(0.5, highlight);
        ringGrad.addColorStop(1, this._hexToRgba(shades[(ring + 1) % 3], 0.65));

        ctx.fillStyle = this._hexToRgba(shades[ring % 3], 0.055);
        ctx.fill();
        ctx.strokeStyle = ringGrad;
        ctx.lineWidth = ring === 0 ? 2.4 : 1.4;
        ctx.stroke();
      }
    }

    /* ----------------------------------------------------------------------
       Modo 4: Refracción Monocromática (Gotas de vidrio y filamentos)
       ---------------------------------------------------------------------- */
    _drawRefractionParticles(metrics) {
      const { ctx, width, height, particles, time } = this;
      const { shades, highlight, rim } = this._getColors();
      const speedBoost = 1 + metrics.bass * 5.0;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx * speedBoost;
        p.y += p.vy * speedBoost;

        if (p.x < -0.05) p.x = 1.05;
        if (p.x > 1.05) p.x = -0.05;
        if (p.y < -0.05) p.y = 1.05;
        if (p.y > 1.05) p.y = -0.05;
      }

      const maxDist = Math.min(width, height) * 0.24;
      for (let i = 0; i < particles.length; i++) {
        const ax = particles[i].x * width;
        const ay = particles[i].y * height;

        for (let j = i + 1; j < particles.length; j++) {
          const bx = particles[j].x * width;
          const by = particles[j].y * height;
          const dist = Math.hypot(ax - bx, ay - by);

          if (dist < maxDist) {
            const alpha = (1 - dist / maxDist) * (0.16 + metrics.energy * 0.28);
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = this._hexToRgba(shades[i % 3], alpha);
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const px = p.x * width;
        const py = p.y * height;
        const pulse = 1 + Math.sin(time * 2.5 + p.phase) * 0.14 + metrics.bass * 0.62;
        const r = p.radius * pulse;
        const col = shades[p.shadeIdx];

        const grad = ctx.createRadialGradient(px - r * 0.32, py - r * 0.32, r * 0.1, px, py, r);
        grad.addColorStop(0, highlight);
        grad.addColorStop(0.38, this._hexToRgba(col, 0.34));
        grad.addColorStop(1, this._hexToRgba(col, 0.02));

        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.strokeStyle = rim;
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }

    _roundRect(ctx, x, y, w, h, r) {
      const radius = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + radius, y);
      ctx.arcTo(x + w, y, x + w, y + h, radius);
      ctx.arcTo(x + w, y + h, x, y + h, radius);
      ctx.arcTo(x, y + h, x, y, radius);
      ctx.arcTo(x, y, x + w, y, radius);
      ctx.closePath();
    }
  }

  global.AURAVisualizerEngine = AURAVisualizerEngine;
})(window);
