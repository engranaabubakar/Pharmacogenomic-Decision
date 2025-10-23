// Minimal in-browser rPPG demo (HR only; experimental)
(function () {
  function init() {
  const video = document.getElementById('cam');
  const canvas = document.getElementById('camCanvas');
  const overlay = document.getElementById('roiOverlay');
  const roiHint = document.getElementById('roiHint');
  const force241El = document.getElementById('force241');
  const lockRoiEl = document.getElementById('lockRoi');
  const roiOffsetEl = document.getElementById('roiOffset');
  const roiHeightEl = document.getElementById('roiHeight');
  const roiOffsetVal = document.getElementById('roiOffsetVal');
  const roiHeightVal = document.getElementById('roiHeightVal');
  const useWholeFaceEl = document.getElementById('useWholeFace');
  const showDebugEl = document.getElementById('showDebug');
 
  const hrEl = document.getElementById('hr');
  const spo2El = document.getElementById('spo2');
  const sigqEl = document.getElementById('sigq');
  const startBtn = document.getElementById('startCam');
  const stopBtn = document.getElementById('stopCam');
  const vitalsMode = () => (document.querySelector('input[name="vitalsMode"]:checked')?.value || 'classical');
  const dlStatusEl = document.getElementById('dlstatus');
  const tfBackendEl = document.getElementById('tfbackend');

  let stream = null;
  let rafId = null;
  let buf = [];
  let tbuf = [];
  let rgbBuf = [];
  let dlModel = null;
  let dlInputKind = 'seq'; // 'seq' ([1,T,C]) or 'video' ([1,T,H,W,3])
  let dlT = 128, dlH = 64, dlW = 64, dlC = 3;
  let faceMesh = null;
  let faceBox = null; // {x,y,w,h} in pixels
  let faceLm = null;  // latest landmarks (normalized)
  let lastFaceReq = 0;
  const roiCanvas = document.createElement('canvas');
  const roiCtx = roiCanvas.getContext('2d', { willReadFrequently: true });
  let frameBuf = [];
  // Debug panel element (created once)
  const dbgPanel = document.createElement('div');
  dbgPanel.id = 'rppgDebug';
  dbgPanel.style.position = 'fixed';
  dbgPanel.style.right = '10px';
  dbgPanel.style.bottom = '10px';
  dbgPanel.style.background = 'rgba(0,0,0,0.7)';
  dbgPanel.style.color = '#fff';
  dbgPanel.style.fontSize = '12px';
  dbgPanel.style.padding = '8px';
  dbgPanel.style.borderRadius = '6px';
  dbgPanel.style.zIndex = '9999';
  dbgPanel.style.display = 'none';
  document.body.appendChild(dbgPanel);
  // initialize visibility according to checkbox or debug flag
  try { dbgPanel.style.display = ((showDebugEl && showDebugEl.checked) || DEBUG_RPPG()) ? 'block' : 'none'; } catch(_) {}
  window.__rppg_last = { autocorr: null, dl: null, recentBPM: recentBPM };
  // Signal quality + stability for gating UI/HR
  let lastQuality = 0;
  let stableSec = 0;
  // Diagnostic and smoothing. Toggle by setting window.DEBUG_RPPG = true or
  // localStorage.setItem('DEBUG_RPPG','1') then reloading the page.
  const DEBUG_RPPG = () => (window.DEBUG_RPPG === true) || (localStorage.getItem('DEBUG_RPPG') === '1');
  const recentBPM = [];
  const RECENT_BPM_LEN = 7;
  const QUAL_THRESH = 0.20; // relax threshold so ROI can turn green more often
  const STABLE_TARGET = 20; // seconds

  const cfg = {
    width: 640,
    height: 480,
    roi: { x: 0.35, y: 0.18, w: 0.30, h: 0.15 }, // fallback ROI if no face
    windowSec: 12,
    // Classical estimator search range (tighten to avoid 180 lock)
    classicalMinBPM: 45,
    classicalMaxBPM: 120,
    // Band-pass for classical estimator (Hz)
    bandLowHz: 0.7,
    bandHighHz: 2.0,
    updateEveryMs: 1000,
    dlWindow: 128,
  };

  function getROIRect(w, h) {
    // If user requests whole-face, prefer that
    if (useWholeFaceEl && useWholeFaceEl.checked) {
      if (faceLm && faceLm.length > 0) {
        // compute bounding box from landmarks
        let minx = 1, miny = 1, maxx = 0, maxy = 0;
        for (let i = 0; i < faceLm.length; i++) {
          const p = faceLm[i]; minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x); miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y);
        }
        const rx = Math.max(0, Math.floor(minx * w));
        const ry = Math.max(0, Math.floor(miny * h));
        const rw = Math.min(w, Math.floor((maxx - minx) * w));
        const rh = Math.min(h, Math.floor((maxy - miny) * h));
        return { rx, ry, rw, rh };
      } else if (faceBox) {
        // reset smoothing so overlay updates immediately when switching mode
        prevROI = null;
        return { rx: faceBox.x, ry: faceBox.y, rw: faceBox.w, rh: faceBox.h };
      }
      // If requests whole face but no detection yet, return a generous centered box
      const fallbackRx = Math.floor(0.15 * w);
      const fallbackRw = Math.floor(0.7 * w);
      const fallbackRy = Math.floor(0.08 * h);
      const fallbackRh = Math.floor(0.84 * h);
      prevROI = null;
      return { rx: fallbackRx, ry: fallbackRy, rw: fallbackRw, rh: fallbackRh };
    }
    // Prefer landmark-guided forehead ROI; else bbox; else fallback
    let rx, ry, rw, rh;
    if (faceLm && faceLm.length > 0) {
      // Use eye landmarks to center ROI on forehead
      // Left eye upper landmarks
      const le = [159,158,157,173];
      const re = [386,387,388,466];
      const avgPt = (idxs) => {
        let sx=0, sy=0; for (const i of idxs) { sx += faceLm[i].x; sy += faceLm[i].y; }
        return { x: (sx/idxs.length)*w, y: (sy/idxs.length)*h };
      };
      const L = avgPt(le), R = avgPt(re);
      const cx = (L.x + R.x) / 2;
      const eyeTopY = Math.min(L.y, R.y);
      const interEye = Math.max(12, Math.hypot(R.x - L.x, R.y - L.y));
      // Apply UI overrides if present
      const offPct = roiOffsetEl ? (parseInt(roiOffsetEl.value) || 30) : 30;
      const hPct = roiHeightEl ? (parseInt(roiHeightEl.value) || 35) : 35;
      if (roiOffsetVal) roiOffsetVal.textContent = offPct + '%';
      if (roiHeightVal) roiHeightVal.textContent = hPct + '%';
      rw = Math.floor(0.9 * interEye);
      rh = Math.floor((hPct / 100) * interEye);
      rx = Math.max(0, Math.floor(cx - rw / 2));
      ry = Math.max(0, Math.floor(eyeTopY - rh - (offPct / 100) * interEye));
      if (rx + rw > w) rx = Math.max(0, w - rw);
      if (ry + rh > h) ry = Math.max(0, h - rh);
    } else if (faceBox) {
      const fx = faceBox.x, fy = faceBox.y, fw = faceBox.w, fh = faceBox.h;
      const cx = fx + 0.5 * fw;
      // Forehead: top band, centered horizontally
      rw = Math.floor(Math.max(8, 0.45 * fw));
      rh = Math.floor(Math.max(4, 0.16 * fh));
      rx = Math.max(0, Math.floor(cx - rw / 2));
      ry = Math.max(0, Math.floor(fy + 0.10 * fh));
      // Clamp to canvas
      if (rx + rw > w) rx = Math.max(0, w - rw);
      if (ry + rh > h) ry = Math.max(0, h - rh);
    } else {
      rx = Math.floor(cfg.roi.x * w); ry = Math.floor(cfg.roi.y * h);
      rw = Math.floor(cfg.roi.w * w); rh = Math.floor(cfg.roi.h * h);
    }
    if (typeof prevROI !== 'undefined' && prevROI) { rx = Math.round(0.8*prevROI.rx + 0.2*rx); ry = Math.round(0.8*prevROI.ry + 0.2*ry); rw = Math.round(0.8*prevROI.rw + 0.2*rw); rh = Math.round(0.8*prevROI.rh + 0.2*rh); } prevROI = { rx, ry, rw, rh }; return prevROI;
  }

  function meanRGBROI(ctx, w, h) {
    const { rx, ry, rw, rh } = getROIRect(w, h);
    const img = ctx.getImageData(rx, ry, rw, rh);
    const data = img.data;
    let rsum = 0, gsum = 0, bsum = 0;
    for (let i = 0; i < data.length; i += 4) {
      rsum += data[i];
      gsum += data[i + 1];
      bsum += data[i + 2];
    }
    const n = data.length / 4;
    return { r: rsum / n, g: gsum / n, b: bsum / n };
  }

  function detrend(x, w = 30) {
    // subtract moving average
    const y = new Array(x.length).fill(0);
    let sum = 0;
    for (let i = 0; i < x.length; i++) {
      sum += x[i];
      if (i >= w) sum -= x[i - w];
      const m = i >= w - 1 ? sum / w : sum / (i + 1);
      y[i] = x[i] - m;
    }
    return y;
  }

  // Simple first-order IIR high-pass and low-pass; chained for band-pass
  function iirHighpass(x, dt, fcut) {
    if (!x.length) return x;
    const rc = 1 / (2 * Math.PI * fcut);
    const alpha = rc / (rc + dt);
    const y = new Array(x.length).fill(0);
    y[0] = 0;
    for (let i = 1; i < x.length; i++) {
      y[i] = alpha * (y[i - 1] + x[i] - x[i - 1]);
    }
    return y;
  }
  function iirLowpass(x, dt, fcut) {
    if (!x.length) return x;
    const rc = 1 / (2 * Math.PI * fcut);
    const alpha = dt / (rc + dt);
    const y = new Array(x.length).fill(0);
    y[0] = x[0];
    for (let i = 1; i < x.length; i++) {
      y[i] = y[i - 1] + alpha * (x[i] - y[i - 1]);
    }
    return y;
  }
  function bandpass(x, dt, fLow = 0.7, fHigh = 3.0) {
    // chain HP then LP
    const hp = iirHighpass(x, dt, fLow);
    return iirLowpass(hp, dt, fHigh);
  }

  function autocorrHR(x, timestamps) {
    if (x.length < 40) return { bpm: null, quality: 0 };
    // Estimate fps, then clamp to a realistic range (15..35 Hz)
    // Use median dt to be robust to dropped frames
    const dts = [];
    for (let i = 1; i < timestamps.length; i++) dts.push(timestamps[i] - timestamps[i - 1]);
    const sortedDts = dts.slice().sort((a, b) => a - b);
    const mid = Math.floor(sortedDts.length / 2);
    const dtAvg = sortedDts.length ? (sortedDts.length % 2 === 1 ? sortedDts[mid] : (sortedDts[mid - 1] + sortedDts[mid]) / 2) : 33;
    let fs = dtAvg > 0 ? 1000 / dtAvg : 30;
    fs = Math.max(15, Math.min(35, fs));

    // Pre-filter: detrend and band-pass 0.7–2.0 Hz to suppress harmonics/noise
    const dt = 1 / fs;
    const xd = detrend(x, Math.round(fs));
    const xb = bandpass(xd, dt, cfg.bandLowHz, cfg.bandHighHz);

    // Normalize
    const mean = xb.reduce((a, b) => a + b, 0) / xb.length;
    const xc = xb.map(v => v - mean);
    const var0 = xc.reduce((a, b) => a + b * b, 0);
  if (var0 <= 1e-8) return { bpm: null, quality: 0 };

    // Translate BPM bounds to lag bounds with clamped fs
    const lagMin = Math.max(1, Math.floor(fs * 60 / cfg.classicalMaxBPM));
    const lagMax = Math.min(xc.length - 2, Math.floor(fs * 60 / cfg.classicalMinBPM));
    if (lagMax <= lagMin + 2) return { bpm: null, quality: 0 };

    // Autocorrelation search in-band (integer lag)
    let bestLag = lagMin, bestVal = -Infinity;
    const vals = new Array(lagMax - lagMin + 1).fill(0);
    for (let k = lagMin; k <= lagMax; k++) {
      let s = 0;
      for (let i = 0; i < xc.length - k; i++) s += xc[i] * xc[i + k];
      vals[k - lagMin] = s;
      if (s > bestVal) { bestVal = s; bestLag = k; }
    }
    // Parabolic interpolation around bestLag for sub-sample peak (reduce discretization)
    let bestLagFrac = bestLag;
    try {
      const idx = bestLag - lagMin;
      const s0 = vals[idx] || 0;
      const s1 = (idx - 1 >= 0) ? vals[idx - 1] : s0;
      const s2 = (idx + 1 < vals.length) ? vals[idx + 1] : s0;
      const denom = (2 * s0 - s1 - s2);
      if (Math.abs(denom) > 1e-12) {
        const delta = 0.5 * (s1 - s2) / denom; // sub-sample correction
        if (Math.abs(delta) < 1.0) bestLagFrac = bestLag + delta;
      }
    } catch (e) { /* ignore interpolation errors */ }
    const bpm = 60 * fs / bestLagFrac;
    const quality = Math.max(0, Math.min(1, bestVal / var0));
    if (DEBUG_RPPG()) {
      console.debug('[rPPG][AUTOCORR] fs, dtAvg, lagMin, lagMax, bestLag, bestLagFrac, bpm, bestVal, var0', { fs, dtAvg, lagMin, lagMax, bestLag, bestLagFrac, bpm, bestVal, var0 });
    }
    return { bpm, quality };
  }

  // Heuristic harmonic correction: suppress 2x/0.5x locks when quality is moderate
  function harmonicCorrect(bpm, quality) {
    let v = bpm;
    // If estimator snaps near upper band, prefer half-rate unless quality is very high
    if (v > 110 && quality < 0.7) v = v / 2;
    // If estimator snaps near very low rate, consider doubling (common sub-harmonic)
    if (v < 50 && quality < 0.7) v = v * 2;
    return v;
  }

  let lastUpdate = 0;
  async function tick() {
    if (!video || video.readyState < 2) {
      rafId = requestAnimationFrame(tick);
      return;
    }
    const w = video.videoWidth || cfg.width;
    const h = video.videoHeight || cfg.height;
    if (!canvas.width) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, w, h);
    // Resize overlay to match video client size
    if (overlay) {
      const vw = video.clientWidth || w; const vh = video.clientHeight || h;
  if (overlay.width !== vw || overlay.height !== vh) { overlay.width = vw; overlay.height = vh; }
      const octx = overlay.getContext('2d');
      octx.clearRect(0, 0, overlay.width, overlay.height);
  const { rx, ry, rw, rh } = getROIRect(w, h);
  const sx = overlay.width / w; const sy = overlay.height / h;
  const isWholeFace = useWholeFaceEl && useWholeFaceEl.checked;
      // Determine if ROI sits above eyes (forehead)
      let eyeTopY = null;
      if (faceLm && faceLm.length) {
        const le = [159,158,157,173], re=[386,387,388,466];
        const avgY = (idxs)=> idxs.reduce((s,i)=>s+faceLm[i].y,0)/idxs.length;
        eyeTopY = Math.min(avgY(le), avgY(re)) * h;
      }
      const foreheadOK = eyeTopY!=null ? (ry + rh) < (eyeTopY + 0.10*h) : !!faceBox;
      const good = foreheadOK && lastQuality >= QUAL_THRESH;
      if (isWholeFace) {
        // whole-face: blue stroke and translucent fill
        octx.fillStyle = 'rgba(59,130,246,0.12)';
        octx.fillRect(Math.floor(rx * sx), Math.floor(ry * sy), Math.floor(rw * sx), Math.floor(rh * sy));
        octx.strokeStyle = 'rgba(59,130,246,0.95)';
        octx.lineWidth = 3;
        octx.strokeRect(Math.floor(rx * sx), Math.floor(ry * sy), Math.floor(rw * sx), Math.floor(rh * sy));
        // label
        octx.font = '16px sans-serif';
        octx.fillStyle = 'rgba(59,130,246,0.95)';
        octx.fillText('WHOLE FACE MODE', Math.floor(rx * sx) + 6, Math.floor(ry * sy) + 20);
      } else {
        octx.strokeStyle = good ? 'rgba(16,185,129,0.95)' : 'rgba(239,68,68,0.95)';
        octx.lineWidth = 2;
        octx.strokeRect(Math.floor(rx * sx), Math.floor(ry * sy), Math.floor(rw * sx), Math.floor(rh * sy));
      }
      if (roiHint) {
        if (useWholeFaceEl && useWholeFaceEl.checked) {
          roiHint.textContent = good ? `Hold steady: ${Math.max(0, Math.ceil(STABLE_TARGET - stableSec))}s` : 'Position your face inside the box.';
        } else {
          roiHint.textContent = good ? `Hold steady: ${Math.max(0, Math.ceil(STABLE_TARGET - stableSec))}s` : 'Position your forehead inside the box.';
        }
      }
    }
    // Update face box ~3x/sec if faceMesh available
    const now = performance.now();
    if (faceMesh && now - lastFaceReq > 300) {
      lastFaceReq = now;
      // Run detector asynchronously; onResults callback updates faceBox
      faceMesh.send({ image: video }).catch(()=>{});
    }

    const { r, g, b } = meanRGBROI(ctx, w, h);
    buf.push(g); tbuf.push(now); rgbBuf.push([r, g, b]);
    // For video models, also accumulate resized ROI frames
    if (dlInputKind === 'video') {
      // Determine same ROI rectangle used above
      const { rx, ry, rw, rh } = getROIRect(w, h);
      if (!roiCanvas.width) { roiCanvas.width = dlW; roiCanvas.height = dlH; }
      roiCtx.clearRect(0, 0, dlW, dlH);
      roiCtx.drawImage(canvas, rx, ry, rw, rh, 0, 0, dlW, dlH);
      const id = roiCtx.getImageData(0, 0, dlW, dlH).data;
      const arr = new Float32Array(dlW * dlH * 3);
      for (let i = 0, j = 0; i < id.length; i += 4) {
        arr[j++] = (id[i] - 127.5) / 127.5;
        arr[j++] = (id[i + 1] - 127.5) / 127.5;
        arr[j++] = (id[i + 2] - 127.5) / 127.5;
      }
      frameBuf.push(arr);
    }

    // Keep sliding window
    const cutoff = now - cfg.windowSec * 1000;
    while (tbuf.length && tbuf[0] < cutoff) { tbuf.shift(); buf.shift(); rgbBuf.shift(); }

    // Update HR once per second
    if (now - lastUpdate > cfg.updateEveryMs) {
      lastUpdate = now;
      if (vitalsMode() === 'dl' && dlModel) {
        let x = null;
        if (dlInputKind === 'video') {
          if (frameBuf.length >= dlT) {
            const windowFrames = frameBuf.slice(-dlT);
            x = tf.tidy(() => {
              const frames = windowFrames.map(f => tf.tensor(f, [dlH, dlW, 3]));
              const stack = tf.stack(frames); // [T,H,W,3]
              frames.forEach(t => t.dispose());
              return stack.reshape([1, dlT, dlH, dlW, 3]);
            });
          }
        } else {
          // Sequence feed with band-pass and fixed T based on model (fallback 24)
          let Ttarget = Number.isFinite(dlT) && dlT > 3 ? dlT : 24;
          if (force241El && force241El.checked) { Ttarget = 24; }
          const T = Math.min(Ttarget, rgbBuf.length);
          if (T >= 8) {
            const seq = rgbBuf.slice(-T);
            // Use a clamped FPS for stable filtering (default 30fps)
            let dt = 1 / 30;
            // If we have timestamps, estimate then clamp to 15..35 fps
            if (tbuf.length >= T) {
              let dtSum = 0;
              for (let i = tbuf.length - T + 1; i < tbuf.length; i++) dtSum += (tbuf[i] - tbuf[i - 1]);
              const estDt = dtSum > 0 ? (dtSum / (T - 1)) / 1000 : (1 / 30);
              const estFs = 1 / estDt;
              const fsClamped = Math.max(15, Math.min(35, estFs));
              dt = 1 / fsClamped;
            }
            const useC1 = (dlC === 1) || (force241El && force241El.checked);
            if (useC1) {
              const g = seq.map(v => v[1]);
              const bp = bandpass(g, dt, 0.7, 3.0);
              const m = bp.reduce((a, b) => a + b, 0) / bp.length;
              const vv = bp.reduce((a, b) => a + (b - m) * (b - m), 0) / (bp.length || 1);
              const s = Math.sqrt(Math.max(vv, 1e-8));
              const gz = bp.map(v => (v - m) / s);
              try { console.log('[DL] Feeding seq (C=1)', { T, dt, fs: (1/dt).toFixed(2) }); } catch(_) {}
              x = tf.tidy(() => tf.tensor(gz.map(v => [v])).reshape([1, T, 1]));
            } else {
              // C=3: band-pass and z-score each channel
              const r = seq.map(v => v[0]);
              const g = seq.map(v => v[1]);
              const b = seq.map(v => v[2]);
              const filtZ = (arr) => {
                const bp = bandpass(arr, dt, 0.7, 3.0);
                const m = bp.reduce((a, b) => a + b, 0) / bp.length;
                const vv = bp.reduce((a, b) => a + (b - m) * (b - m), 0) / (bp.length || 1);
                const s = Math.sqrt(Math.max(vv, 1e-8));
                return bp.map(v => (v - m) / s);
              };
              const rz = filtZ(r), gz = filtZ(g), bz = filtZ(b);
              const arr = new Array(T).fill(0).map((_, i) => [rz[i], gz[i], bz[i]]);
              try { console.log('[DL] Feeding seq (C=3)', { T, dt, fs: (1/dt).toFixed(2) }); } catch(_) {}
              x = tf.tidy(() => tf.tensor(arr).reshape([1, T, 3]));
            }
          }
        }
        if (x) {
        try {
          let y;
          if (typeof dlModel.executeAsync === 'function') {
            try { y = await dlModel.executeAsync(x); } catch (_) { y = dlModel.execute(x); }
          } else {
            y = dlModel.predict(x);
          }
          const vals = Array.isArray(y) ? y : [y];
          const pred = (vals[0].dataSync ? vals[0].dataSync() : await vals[0].data());
          const rawPredHR = Number.isFinite(pred[0]) ? pred[0] : NaN;
          const rawPredSpO2 = Number.isFinite(pred[1]) ? pred[1] : NaN;
          // Clip predictions to reasonable physiologic bounds but keep raw for debug
          const predHR = Math.max(40, Math.min(180, rawPredHR));
          const predSpO2 = Math.max(70, Math.min(100, rawPredSpO2 || 95));
          if (DEBUG_RPPG()) console.debug('[rPPG][DL] rawPredHR, clipped predHR, rawPredSpO2, clipped predSpO2', { rawPredHR, predHR, rawPredSpO2, predSpO2 });
          // Estimate signal quality from recent green data via autocorr
          const Nq = Math.min(64, buf.length);
          const { quality } = autocorrHR(buf.slice(-Nq), tbuf.slice(-Nq));
          lastQuality = quality || 0;
          sigqEl.textContent = (lastQuality * 100).toFixed(0) + '%';
          // Accumulate stability time
          if (lastQuality >= QUAL_THRESH) { stableSec += cfg.updateEveryMs/1000; } else { stableSec = 0; }
          // Only update displayed HR after some stability; keep prompting up to 20s
          if (stableSec >= 2) {
            // Keep a short recent buffer for DL inference as well
            recentBPM.push(predHR);
            if (recentBPM.length > RECENT_BPM_LEN) recentBPM.shift();
            const rsorted = [...recentBPM].sort((a,b)=>a-b);
            const mid = Math.floor(rsorted.length/2);
            const medianDL = rsorted.length%2===1 ? rsorted[mid] : (rsorted[mid-1]+rsorted[mid])/2;
            window.__hr_ema = window.__hr_ema === undefined ? medianDL : (0.3*medianDL + 0.7*window.__hr_ema);
            hrEl.textContent = Math.round(window.__hr_ema);
            spo2El.textContent = Math.round(predSpO2);
          } else {
            hrEl.textContent = '--';
          }
          // publish last DL info for debug panel
          window.__rppg_last.dl = { rawPredHR, predHR, rawPredSpO2, predSpO2, stableSec, lastQuality };
          if (!Array.isArray(y)) y.dispose?.();
        } catch (e) {
          // Fallback to classical if inference fails
          const { bpm, quality } = autocorrHR(buf, tbuf);
          if (bpm) hrEl.textContent = Math.round(bpm);
          sigqEl.textContent = (quality * 100).toFixed(0) + '%';
          spo2El.textContent = '--';
        } finally { x.dispose && x.dispose(); }
        }
      } else {
        // Classical rPPG path
        const { bpm, quality } = autocorrHR(buf, tbuf);
        let hb = bpm;
        if (hb) {
          hb = harmonicCorrect(hb, quality);
          // Push into recent buffer and compute median to avoid single-frame locks
          recentBPM.push(hb);
          if (recentBPM.length > RECENT_BPM_LEN) recentBPM.shift();
          const sorted = [...recentBPM].sort((a, b) => a - b);
          const mid = Math.floor(sorted.length / 2);
          const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
          // Smooth with EMA on median to reduce jitter
          const prev = window.__hr_ema_classic;
          const ema = prev === undefined ? median : (0.35 * median + 0.65 * prev);
          window.__hr_ema_classic = ema;
          // Only show HR when signal quality is reasonable or median is stable
          const show = (quality >= QUAL_THRESH) || (sorted.length === RECENT_BPM_LEN && (Math.max(...sorted) - Math.min(...sorted) < 6));
          hrEl.textContent = show ? Math.round(ema) : '--';
        } else {
          hrEl.textContent = '--';
        }
        sigqEl.textContent = (quality * 100).toFixed(0) + '%';
        // SpO2 via RGB webcam is unreliable; keep placeholder
        spo2El.textContent = '--';
        if (DEBUG_RPPG) console.debug('[rPPG][CLASSICAL] fs, bpm, quality, recent:', { fs: (() => {
          try { const dtAvg = (tbuf.length>1) ? tbuf.slice(1).map((v,i)=>v-tbuf[i]).reduce((a,b)=>a+b,0)/(tbuf.length-1) : 0; return dtAvg>0 ? Math.round(1000/dtAvg) : null; } catch (_) { return null; }
        })(), bpm, quality, recent: recentBPM.slice() });
        // publish last autocorr info for debug panel
        window.__rppg_last.autocorr = { fs: (() => { try { const dts = []; for (let i=1;i<tbuf.length;i++) dts.push(tbuf[i]-tbuf[i-1]); const sd = dts.slice().sort((a,b)=>a-b); const m = sd.length? (sd.length%2?sd[Math.floor(sd.length/2)]: (sd[sd.length/2-1]+sd[sd.length/2])/2) : 33; return Math.round(1000/m); } catch(_) { return null; } })(), bpm, quality, recentBPM: recentBPM.slice() };
      }
    }

    rafId = requestAnimationFrame(tick);
  }

  async function initFaceMesh() {
    if (!window.FaceMesh) return;
    try {
      faceMesh = new FaceMesh({ locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}` });
      faceMesh.setOptions({ maxNumFaces: 1, refineLandmarks: true, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
      faceMesh.onResults((res) => {
        if (!res || !res.multiFaceLandmarks || !res.multiFaceLandmarks.length) { faceBox = null; return; }
        const lm = res.multiFaceLandmarks[0];
        faceLm = lm;
        // Landmarks are normalized [0,1] relative to image
        let minx = 1, miny = 1, maxx = 0, maxy = 0;
        for (let i = 0; i < lm.length; i++) {
          const p = lm[i];
          minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x);
          miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y);
        }
        // Convert to pixels based on current video size
        const vw = video.videoWidth || cfg.width;
        const vh = video.videoHeight || cfg.height;
        faceBox = {
          x: Math.max(0, Math.floor(minx * vw)),
          y: Math.max(0, Math.floor(miny * vh)),
          w: Math.floor((maxx - minx) * vw),
          h: Math.floor((maxy - miny) * vh),
        };
      });
    } catch (e) {
      faceMesh = null;
    }
  }

  async function startCamera() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: cfg.width }, height: { ideal: cfg.height } }, audio: false });
      video.srcObject = stream;
      buf = []; tbuf = []; rgbBuf = [];
      // Init face mesh (optional)
      await initFaceMesh();
      // Try load DL model (optional)
      if (typeof tf !== 'undefined') {
        try {
          // Prefer WebGPU if available, else WebGL, else default backend
          if (tf.engine().registryFactory['webgpu']) {
            await tf.setBackend('webgpu');
          } else if (tf.engine().registryFactory['webgl']) {
            await tf.setBackend('webgl');
          }
          await tf.ready();
          tfBackendEl && (tfBackendEl.textContent = tf.getBackend());
        } catch (_) {}
        try {
          dlModel = await tf.loadLayersModel('/static/models/vitals_model/model.json');
          // Detect input shape and warm up
          let inShape = null;
          try { inShape = dlModel.inputs && dlModel.inputs[0] && dlModel.inputs[0].shape; } catch (_) {}
          if (inShape && inShape.length === 5) {
            dlInputKind = 'video';
            dlT = inShape[1] || cfg.dlWindow; dlH = inShape[2] || 64; dlW = inShape[3] || 64;
            roiCanvas.width = dlW; roiCanvas.height = dlH;
            const x0 = tf.zeros([1, dlT, dlH, dlW, 3]); dlModel.predict(x0).dispose?.(); x0.dispose();
          } else {
            dlInputKind = 'seq';
            dlT = (inShape && inShape[1]) || cfg.dlWindow;
            dlC = (inShape && inShape[2]) || 3;
            const x0 = tf.zeros([1, dlT, dlC]);
            dlModel.predict(x0).dispose?.();
            x0.dispose();
          }
          console.log('[DL] Loaded LayersModel', { inShape, dlInputKind, dlT, dlC, dlH, dlW, backend: (tf.getBackend && tf.getBackend()) });
          dlStatusEl && (dlStatusEl.textContent = 'loaded');
        } catch (e1) {
          // Fallback to GraphModel loader
          try {
            if (typeof tf.loadGraphModel !== 'function') { throw new Error('tf.loadGraphModel unavailable'); }
            dlModel = await tf.loadGraphModel('/static/models/vitals_model/model.json');
            // Try to determine expected input by warmup
            let warmed = false;
            try { const x0 = tf.zeros([1, dlT, 3]); if (typeof dlModel.executeAsync === 'function') { await dlModel.executeAsync(x0); } else { dlModel.execute(x0); } x0.dispose(); dlInputKind = 'seq'; dlC = 3; warmed = true; } catch (_) {} if (!warmed) { try { const x1 = tf.zeros([1, dlT, 1]); if (typeof dlModel.executeAsync === 'function') { await dlModel.executeAsync(x1); } else { dlModel.execute(x1); } x1.dispose(); dlInputKind = 'seq'; dlC = 1; warmed = true; } catch (_) {} } if (!warmed) { try { const xf = tf.zeros([1, 24]); if (typeof dlModel.executeAsync === 'function') { await dlModel.executeAsync(xf); } else { dlModel.execute(xf); } xf.dispose(); dlInputKind = 'seq'; dlC = 0; dlT = 24; warmed = true; } catch (_) {} }
            if (!warmed) {
              try {
                const x2 = tf.zeros([1, dlT, dlH, dlW, 3]);
                if (typeof dlModel.executeAsync === 'function') { await dlModel.executeAsync(x2); } else { dlModel.execute(x2); }
                x2.dispose();
                dlInputKind = 'video'; warmed = true;
              } catch (_) {}
            }
            console.log('[DL] Loaded GraphModel', { dlInputKind, dlT, dlC, dlH, dlW, backend: (tf.getBackend && tf.getBackend()) });
            dlStatusEl && (dlStatusEl.textContent = 'loaded');
          } catch (e2) {
            console.error('DL model load error:', e1, e2);
            dlModel = null;
            dlStatusEl && (dlStatusEl.textContent = 'not found');
          }
        }
      }
      if (!rafId) rafId = requestAnimationFrame(tick);
    } catch (e) {
      console.error('Camera error', e);
      hrEl.textContent = '--'; sigqEl.textContent = 'camera blocked';
    }
  }

  function stopCamera() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null;
    }
  }

  if (startBtn) startBtn.addEventListener('click', startCamera);
  if (stopBtn) stopBtn.addEventListener('click', stopCamera);
  if (useWholeFaceEl) useWholeFaceEl.addEventListener('change', () => { prevROI = null; });
  if (showDebugEl) showDebugEl.addEventListener('change', () => { dbgPanel.style.display = showDebugEl.checked ? 'block' : 'none'; try { if (showDebugEl.checked) localStorage.setItem('DEBUG_RPPG','1'); else localStorage.removeItem('DEBUG_RPPG'); } catch(_){} });

  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  // Debug panel updater
  setInterval(() => {
    if (showDebugEl && showDebugEl.checked) {
      const last = window.__rppg_last || {};
      const ac = last.autocorr || {};
      const dl = last.dl || {};
      dbgPanel.style.display = 'block';
      dbgPanel.innerHTML = `<div style="font-weight:600;margin-bottom:4px">rPPG Debug</div>
        <div>fs: ${ac.fs ?? '--'}</div>
        <div>autocorr bpm: ${ac.bpm ? ac.bpm.toFixed(1) : '--'}</div>
        <div>quality: ${ (ac.quality!==undefined) ? (ac.quality*100).toFixed(0)+'%' : '--' }</div>
        <div>recent: ${ (last.recentBPM||[]).map(v=>Math.round(v)).join(',') }</div>
        <hr style='border-color:rgba(255,255,255,0.1)' />
        <div>DL raw: ${ dl.rawPredHR ? dl.rawPredHR.toFixed(1) : '--' } -> ${ dl.predHR ? Math.round(dl.predHR) : '--' }</div>
        <div>stableSec: ${ dl.stableSec ?? '--' }, sig: ${ dl.lastQuality ? Math.round(dl.lastQuality*100)+'%' : '--' }</div>`;
    } else {
      dbgPanel.style.display = 'none';
    }
  }, 500);
})();



















