/**
 * The page a phone's web browser opens to send its camera to Tariro Studio on this computer (served
 * over HTTPS by the camera link, so the browser allows the camera). No app needed. It explains why
 * it wants the camera, asks, and says clearly what to do when the answer is no; then it sends the
 * camera by WebRTC (low delay), or as JPEG pictures if WebRTC cannot connect on this network.
 */
export function cameraPage(code: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tariro Studio · Phone camera</title>
<style>
  :root { color-scheme: light dark; --brand: #00897b; --bg: #f4f6f8; --card: #fff; --text: #1b1f24; --muted: #5b6470; }
  @media (prefers-color-scheme: dark) { :root { --bg: #16191e; --card: #22262d; --text: #eef1f4; --muted: #a3acb8; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); }
  main { max-width: 560px; margin: 0 auto; padding: 16px; display: grid; gap: 12px; }
  h1 { font-size: 20px; margin: 4px 0 0; }
  .card { background: var(--card); border-radius: 14px; padding: 14px; display: grid; gap: 10px; box-shadow: 0 1px 3px rgba(0,0,0,.12); }
  video { width: 100%; aspect-ratio: 4/3; background: #111; border-radius: 10px; object-fit: cover; }
  button { font: inherit; font-weight: 700; border: 0; border-radius: 10px; padding: 12px 14px; background: var(--brand); color: #fff; }
  button.ghost { background: transparent; color: var(--brand); border: 2px solid var(--brand); }
  button:disabled { opacity: .5; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  select { font: inherit; padding: 8px; border-radius: 8px; flex: 1; min-width: 0; }
  #status { font-weight: 700; }
  .muted { color: var(--muted); font-size: 14px; }
  .bad { color: #d32f2f; }
</style>
</head>
<body>
<main>
  <h1>Tariro Studio · Phone camera</h1>
  <div class="card" id="ask">
    <p>Tariro Studio on the computer wants to use this phone’s camera: for photos, videos and computer vision. The pictures go only to that computer, over this Wi-Fi or hotspot.</p>
    <button id="allow">Use the camera</button>
    <p class="muted">Your browser will ask for permission. Choose “Allow”.</p>
  </div>
  <div class="card" id="denied" hidden>
    <p class="bad"><b>The camera was not allowed.</b></p>
    <p id="deniedHow">To allow it: tap the lock or settings icon next to the address, open Permissions, set Camera to Allow, then press Try again.</p>
    <button id="retry">Try again</button>
  </div>
  <div class="card" id="cam" hidden>
    <video id="preview" playsinline muted autoplay></video>
    <div class="row">
      <select id="facing" aria-label="Camera">
        <option value="environment">Back camera</option>
        <option value="user">Front camera</option>
      </select>
      <select id="res" aria-label="Resolution">
        <option value="640x480">640 × 480</option>
        <option value="1280x720">1280 × 720</option>
        <option value="320x240">320 × 240</option>
      </select>
    </div>
    <div class="row">
      <button id="start">Start sending</button>
      <button id="stop" class="ghost" disabled>Stop</button>
    </div>
    <div id="status">Not sending</div>
    <div class="muted" id="detail"></div>
  </div>
  <p class="muted">Keep this page open and the screen on while it sends. Code ${code}.</p>
</main>
<script>
(() => {
  const CODE = ${JSON.stringify(code)};
  const base = location.origin + '/' + CODE;
  const $ = (id) => document.getElementById(id);
  let stream = null, pc = null, sending = false, jpegTimer = null, frames = [], mode = '';

  function status(text, detail) { $('status').textContent = text; $('detail').textContent = detail || ''; }
  function fps() { const now = performance.now(); frames = frames.filter((t) => now - t < 2000); frames.push(now); return Math.round(frames.length / 2); }

  async function openCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('ask').hidden = true; $('denied').hidden = false;
      $('deniedHow').textContent = 'This browser cannot use the camera here. Open this page in Chrome (Android) or Safari (iPhone).';
      return;
    }
    const [w, h] = $('res').value.split('x').map(Number);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: $('facing').value }, width: { ideal: w }, height: { ideal: h } } });
    } catch (e) {
      $('ask').hidden = true; $('cam').hidden = true; $('denied').hidden = false;
      if (e && e.name === 'NotFoundError') $('deniedHow').textContent = 'This phone has no camera that the browser can use.';
      else if (e && e.name === 'NotReadableError') $('deniedHow').textContent = 'The camera is busy: close other apps using it, then press Try again.';
      return;
    }
    $('ask').hidden = true; $('denied').hidden = true; $('cam').hidden = false;
    $('preview').srcObject = stream;
    if (sending) await restartSending();
  }

  async function viaWebRtc() {
    pc = new RTCPeerConnection({ iceServers: [] });
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    // All the network addresses first (no server in between on a local network).
    await new Promise((ok) => { if (pc.iceGatheringState === 'complete') return ok(); const t = setTimeout(ok, 2500); pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } }; });
    const r = await fetch(base + '/offer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sdp: pc.localDescription.sdp }) });
    if (!r.ok) throw new Error('the computer answered ' + r.status);
    const { sdp } = await r.json();
    await pc.setRemoteDescription({ type: 'answer', sdp });
    await new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error('no connection')), 8000);
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') { clearTimeout(t); ok(); }
        if (pc.connectionState === 'failed') { clearTimeout(t); fail(new Error('the connection failed')); }
      };
    });
    mode = 'webrtc';
    pc.onconnectionstatechange = () => {
      if (!sending) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') { status('Reconnecting…'); setTimeout(() => sending && restartSending(), 1500); }
    };
    status('Sending to the computer (live video)', 'WebRTC');
  }

  function viaJpeg() {
    mode = 'jpeg';
    const c = document.createElement('canvas'); const g = c.getContext('2d');
    let failures = 0;
    const tick = async () => {
      if (!sending || mode !== 'jpeg') return;
      const v = $('preview');
      if (v.videoWidth) {
        c.width = 640; c.height = Math.round(640 * v.videoHeight / v.videoWidth);
        g.drawImage(v, 0, 0, c.width, c.height);
        const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.7));
        try {
          const r = await fetch(base + '/frame', { method: 'POST', body: blob, headers: { 'Content-Type': 'image/jpeg' } });
          if (!r.ok) throw new Error(r.status);
          failures = 0; status('Sending to the computer (pictures)', fps() + ' pictures/s');
        } catch (e) { if (++failures > 3) status('Reconnecting…', 'The computer is not answering. Is Tariro Studio’s Phone camera still open there?'); }
      }
      jpegTimer = setTimeout(tick, 80);
    };
    tick();
  }

  async function restartSending() {
    if (pc) { pc.close(); pc = null; }
    clearTimeout(jpegTimer);
    status('Connecting…');
    try {
      const ping = await fetch(base + '/ping');
      if (!ping.ok) throw new Error(ping.status === 404 ? 'the code is no longer valid: scan the computer’s new code' : 'the computer answered ' + ping.status);
    } catch (e) { status('Cannot reach the computer', String(e.message || e)); setTimeout(() => sending && restartSending(), 3000); return; }
    try { await viaWebRtc(); } catch (e) { if (pc) { pc.close(); pc = null; } viaJpeg(); $('detail').textContent = 'Live video could not connect on this network (' + (e.message || e) + '), so pictures are sent instead.'; }
  }

  $('allow').onclick = openCamera;
  $('retry').onclick = openCamera;
  $('facing').onchange = openCamera;
  $('res').onchange = openCamera;
  $('start').onclick = async () => { sending = true; $('start').disabled = true; $('stop').disabled = false; await restartSending(); };
  $('stop').onclick = () => { sending = false; if (pc) { pc.close(); pc = null; } clearTimeout(jpegTimer); $('start').disabled = false; $('stop').disabled = true; status('Not sending'); };
  // Skip the question if the camera is already allowed for this page.
  if (navigator.permissions) navigator.permissions.query({ name: 'camera' }).then((p) => { if (p.state === 'granted') openCamera(); }).catch(() => {});
})();
</script>
</body>
</html>`;
}
