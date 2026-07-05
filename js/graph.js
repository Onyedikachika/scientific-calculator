/*
 * Interactive multi-function SVG grapher. Reads expressions through
 * CalcEngine so it shares variables/functions/angle-mode with the
 * calculator and script runner.
 */
(function (global) {
  'use strict';

  const PALETTE = ['#3dd5ff', '#76ffb4', '#ffb84d', '#ff70a6', '#c792ea', '#7ee787'];

  function splitTopLevel(input) {
    const parts = [];
    let depth = 0;
    let current = '';
    for (const ch of input) {
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      if (ch === ',' && depth === 0) { parts.push(current); current = ''; continue; }
      current += ch;
    }
    if (current.trim()) parts.push(current);
    return parts.map((p) => p.trim()).filter(Boolean);
  }

  function niceStep(range, targetTicks) {
    if (!Number.isFinite(range) || range <= 0) return 1;
    const rough = range / targetTicks;
    const mag = 10 ** Math.floor(Math.log10(rough));
    const norm = rough / mag;
    let step;
    if (norm < 1.5) step = 1;
    else if (norm < 3) step = 2;
    else if (norm < 7) step = 5;
    else step = 10;
    return step * mag;
  }

  function formatTick(v) {
    const rounded = Math.round(v * 1000) / 1000;
    return Object.is(rounded, -0) ? '0' : rounded.toString();
  }

  function escapeXml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  class GraphView {
    constructor(svgEl, options) {
      this.svg = svgEl;
      this.env = options.env;
      this.functions = options.functions;
      this.getAngleMode = options.getAngleMode;
      this.onHover = options.onHover || (() => {});
      this.onError = options.onError || (() => {});
      this.width = options.width || 560;
      this.height = options.height || 360;
      this.margin = 42;
      this.expressions = [];
      this.series = [];
      this.xMin = -10;
      this.xMax = 10;
      this.attachInteraction();
    }

    plot(expressionsInput, xMin, xMax) {
      this.expressions = splitTopLevel(expressionsInput || '');
      if (Number.isFinite(xMin) && Number.isFinite(xMax) && xMin < xMax) {
        this.xMin = xMin;
        this.xMax = xMax;
      }
      this.render();
    }

    resetDomain(xMin, xMax) {
      this.xMin = xMin;
      this.xMax = xMax;
      this.render();
    }

    zoom(factor) {
      const center = (this.xMin + this.xMax) / 2;
      const half = ((this.xMax - this.xMin) / 2) * factor;
      this.xMin = center - half;
      this.xMax = center + half;
      this.render();
    }

    sample(expr) {
      const sampleCount = 400;
      const points = [];
      const angleMode = this.getAngleMode();
      for (let i = 0; i <= sampleCount; i += 1) {
        const x = this.xMin + ((this.xMax - this.xMin) * i) / sampleCount;
        const localEnv = new global.CalcEngine.Environment(this.env);
        localEnv.define('x', x);
        try {
          const y = global.CalcEngine.evaluateExpression(expr, localEnv, this.functions, angleMode);
          points.push({ x, y: typeof y === 'number' && Number.isFinite(y) ? y : null });
        } catch (error) {
          points.push({ x, y: null });
        }
      }
      return points;
    }

    valueAt(expr, x) {
      const localEnv = new global.CalcEngine.Environment(this.env);
      localEnv.define('x', x);
      return global.CalcEngine.evaluateExpression(expr, localEnv, this.functions, this.getAngleMode());
    }

    render() {
      if (!this.expressions.length) {
        this.svg.innerHTML = '<text x="50%" y="50%" text-anchor="middle" fill="#8bb8e9">Enter an expression and press Plot.</text>';
        this.series = [];
        return;
      }
      if (!Number.isFinite(this.xMin) || !Number.isFinite(this.xMax) || this.xMin >= this.xMax) {
        this.svg.innerHTML = '<text x="50%" y="50%" text-anchor="middle" fill="#ff7070">Please use a valid x-range.</text>';
        this.series = [];
        return;
      }

      const { width, height, margin } = this;
      const innerWidth = width - margin * 2;
      const innerHeight = height - margin * 2;

      this.series = this.expressions.map((expr, idx) => ({
        expr, color: PALETTE[idx % PALETTE.length], points: this.sample(expr),
      }));

      const finiteYs = [];
      this.series.forEach((s) => s.points.forEach((p) => { if (p.y !== null) finiteYs.push(p.y); }));

      if (!finiteYs.length) {
        this.svg.innerHTML = '<text x="50%" y="50%" text-anchor="middle" fill="#ff7070">No plottable points in this range.</text>';
        return;
      }

      finiteYs.sort((a, b) => a - b);
      let minY = finiteYs[Math.floor(finiteYs.length * 0.02)];
      let maxY = finiteYs[Math.ceil(finiteYs.length * 0.98) - 1];
      if (minY === maxY) { minY -= 1; maxY += 1; }
      const yPad = (maxY - minY) * 0.08;
      minY -= yPad;
      maxY += yPad;

      const xToPx = (x) => margin + ((x - this.xMin) / (this.xMax - this.xMin)) * innerWidth;
      const yToPx = (y) => margin + innerHeight - ((y - minY) / (maxY - minY)) * innerHeight;
      this.minY = minY;
      this.maxY = maxY;

      const gridLines = [];
      const xStep = niceStep(this.xMax - this.xMin, 8);
      const yStep = niceStep(maxY - minY, 6);

      for (let gx = Math.ceil(this.xMin / xStep) * xStep; gx <= this.xMax; gx += xStep) {
        const px = xToPx(gx);
        gridLines.push(`<line x1="${px}" y1="${margin}" x2="${px}" y2="${height - margin}" stroke="rgba(255,255,255,0.08)" />`);
        gridLines.push(`<text x="${px}" y="${height - margin + 16}" text-anchor="middle" fill="#8bb8e9" font-size="11">${formatTick(gx)}</text>`);
      }
      for (let gy = Math.ceil(minY / yStep) * yStep; gy <= maxY; gy += yStep) {
        const py = yToPx(gy);
        gridLines.push(`<line x1="${margin}" y1="${py}" x2="${width - margin}" y2="${py}" stroke="rgba(255,255,255,0.08)" />`);
        gridLines.push(`<text x="${margin - 8}" y="${py + 4}" text-anchor="end" fill="#8bb8e9" font-size="11">${formatTick(gy)}</text>`);
      }

      const axisColor = '#8bb8e9';
      const axes = [];
      if (this.xMin <= 0 && this.xMax >= 0) {
        const zx = xToPx(0);
        axes.push(`<line x1="${zx}" y1="${margin}" x2="${zx}" y2="${height - margin}" stroke="${axisColor}" stroke-width="1.6" />`);
      }
      if (minY <= 0 && maxY >= 0) {
        const zy = yToPx(0);
        axes.push(`<line x1="${margin}" y1="${zy}" x2="${width - margin}" y2="${zy}" stroke="${axisColor}" stroke-width="1.6" />`);
      }

      const paths = this.series.map((s) => {
        let d = '';
        let started = false;
        let prevPy = null;
        s.points.forEach((p) => {
          if (p.y === null) { started = false; prevPy = null; return; }
          const px = xToPx(p.x);
          const py = yToPx(p.y);
          if (prevPy !== null && Math.abs(py - prevPy) > innerHeight * 0.9) started = false;
          d += `${started ? 'L' : 'M'} ${px.toFixed(2)} ${py.toFixed(2)} `;
          started = true;
          prevPy = py;
        });
        return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.2" />`;
      });

      const legend = this.series.map((s, idx) => `<text x="${margin + idx * 130}" y="16" fill="${s.color}" font-size="12">${escapeXml(s.expr)}</text>`).join('');
      const border = `<rect x="${margin}" y="${margin}" width="${innerWidth}" height="${innerHeight}" fill="none" stroke="rgba(255,255,255,0.12)" />`;

      this.svg.innerHTML = `${gridLines.join('')}${axes.join('')}${border}${paths.join('')}${legend}<g id="hoverLayer"></g>`;
      this._xToPx = xToPx;
    }

    attachInteraction() {
      let isDragging = false;
      let dragStartPx = 0;
      let dragStartRange = null;

      const toLocalX = (event) => {
        const rect = this.svg.getBoundingClientRect();
        const scaleX = this.width / rect.width;
        return (event.clientX - rect.left) * scaleX;
      };

      this.svg.addEventListener('mousemove', (event) => {
        if (!this.series.length) return;
        const px = toLocalX(event);
        const innerWidth = this.width - this.margin * 2;
        const x = this.xMin + ((px - this.margin) / innerWidth) * (this.xMax - this.xMin);
        this.drawCrosshair(px);
        try {
          const readings = this.series.map((s) => ({ expr: s.expr, color: s.color, y: this.valueAt(s.expr, x) }));
          this.onHover(x, readings);
        } catch (error) {
          this.onHover(x, []);
        }
        if (isDragging) {
          const dx = px - dragStartPx;
          const innerW = this.width - this.margin * 2;
          const rangeWidth = dragStartRange.max - dragStartRange.min;
          const shift = (-dx / innerW) * rangeWidth;
          this.xMin = dragStartRange.min + shift;
          this.xMax = dragStartRange.max + shift;
          this.render();
        }
      });

      this.svg.addEventListener('mouseleave', () => {
        this.onHover(null, []);
        const layer = this.svg.querySelector('#hoverLayer');
        if (layer) layer.innerHTML = '';
      });

      this.svg.addEventListener('mousedown', (event) => {
        isDragging = true;
        dragStartPx = toLocalX(event);
        dragStartRange = { min: this.xMin, max: this.xMax };
      });

      window.addEventListener('mouseup', () => { isDragging = false; });

      this.svg.addEventListener('wheel', (event) => {
        event.preventDefault();
        this.zoom(event.deltaY > 0 ? 1.15 : 0.87);
      }, { passive: false });
    }

    drawCrosshair(px) {
      const layer = this.svg.querySelector('#hoverLayer');
      if (!layer) return;
      if (px < this.margin || px > this.width - this.margin) { layer.innerHTML = ''; return; }
      layer.innerHTML = `<line x1="${px}" y1="${this.margin}" x2="${px}" y2="${this.height - this.margin}" stroke="rgba(255,255,255,0.35)" stroke-dasharray="4 3" />`;
    }
  }

  global.CalcGraph = { GraphView, splitTopLevel };
})(window);
