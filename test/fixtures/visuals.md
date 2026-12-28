Three things to try.

```html visual three
<title>A helium atom</title>
<label>Speed <input id="speed" type="range" min="0" max="3" step="0.1" value="1"></label>
<div id="atom"></div>
<script>
const box = document.getElementById('atom'), wide = Math.min(box.clientWidth, 560);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, wide / 320, 0.1, 50);
camera.position.set(0, 2, 7);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(wide, 320);
box.append(renderer.domElement);
new THREE.OrbitControls(camera, renderer.domElement);
scene.add(new THREE.HemisphereLight(0xffffff, 0x556677, 3));
const ball = (color, size) => new THREE.Mesh(new THREE.SphereGeometry(size, 24, 16), new THREE.MeshStandardMaterial({ color }));
[[0.2, 0, 0.1, 0xe76624], [-0.2, 0.1, 0, 0xe76624], [0, 0.2, -0.2, 0x8e959d], [0, -0.2, 0.1, 0x8e959d]].forEach(([x, y, z, color]) => {
  const part = ball(color, 0.3); part.position.set(x, y, z); scene.add(part);
});
const electrons = [0, 1].map(n => {
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.01, 8, 96), new THREE.MeshBasicMaterial({ color: 0x8e959d }));
  ring.rotation.set(1.2, n * 1.2 - 0.6, 0); scene.add(ring);
  const electron = ball(0x338ced, 0.13); ring.add(electron); return electron;
});
let angle = 0, last = performance.now();
renderer.setAnimationLoop(now => {
  angle += (now - last) / 1000 * speed.value * 2; last = now;
  electrons.forEach((electron, n) => electron.position.set(2.2 * Math.cos(angle + n * 3), 2.2 * Math.sin(angle + n * 3), 0));
  renderer.render(scene, camera);
  window.moved = angle;
});
</script>
```

```html visual katex
<title>A planet’s orbit</title>
<p id="law"></p>
<label>Starting speed <input id="speed" type="range" min="20" max="38" value="30"> <output id="shown"></output></label>
<p id="result" aria-live="polite"></p>
<canvas id="sky" width="560" height="320" style="width:100%"></canvas>
<button id="why">Why is it an ellipse?</button>
<script>
katex.render('v^2 = GM\\left(\\frac{2}{r} - \\frac{1}{a}\\right)', law, { displayMode: true });
const GM = 887, sky2d = sky.getContext('2d');
let x, y, vx, vy, trail;
function start() { x = 1; y = 0; vx = 0; vy = +speed.value; trail = []; shown.value = speed.value + ' km/s';
  const a = 1 / (2 - vy * vy / GM); result.textContent = 'Average distance: ' + a.toFixed(2) + ' AU'; }
speed.oninput = start; start();
why.onclick = () => orbit.ask('Why is the orbit an ellipse at ' + speed.value + ' km/s?');
function frame() {
  for (let i = 0; i < 20; i++) { const r3 = Math.hypot(x, y) ** 3, dt = 0.00005; vx -= GM * x / r3 * dt; vy -= GM * y / r3 * dt; x += vx * dt; y += vy * dt; }
  trail.push([x, y]); if (trail.length > 400) trail.shift();
  sky2d.clearRect(0, 0, 560, 320); sky2d.strokeStyle = getComputedStyle(document.body).color; sky2d.beginPath();
  trail.forEach(([a, b]) => sky2d.lineTo(300 + a * 70, 160 - b * 70)); sky2d.stroke();
  for (const [a, b, size, color] of [[0, 0, 14, '#F2A600'], [x, y, 6, '#338CED']]) { sky2d.fillStyle = color; sky2d.beginPath(); sky2d.arc(300 + a * 70, 160 - b * 70, size, 0, 7); sky2d.fill(); }
  requestAnimationFrame(frame);
}
frame();
</script>
```

```html visual chart.js
<title>A pendulum</title>
<label>Length <input id="long" type="range" min="0.2" max="2" step="0.1" value="1"> <output id="shown"></output></label>
<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
  <svg viewBox="-100 -10 200 200" width="200" role="img" aria-label="A swinging pendulum"><line id="rod" stroke="var(--muted)" stroke-width="3"/><circle id="bob" r="12" fill="var(--accent)"/></svg>
  <div style="flex:1;min-width:240px;height:200px"><canvas id="plot"></canvas></div>
</div>
<script>
let angle = 0.5, speed = 0, time = 0, ticks = 0;
const plot2d = new Chart(plot, { type: 'line', data: { labels: [], datasets: [{ label: 'Angle (degrees)', data: [], borderColor: '#338CED', pointRadius: 0 }] },
  options: { animation: false, maintainAspectRatio: false, scales: { y: { min: -40, max: 40 }, x: { title: { display: true, text: 'Time (s)' } } } } });
const period = () => { shown.value = (+long.value).toFixed(1) + ' m, one swing ' + (2 * Math.PI * Math.sqrt(long.value / 9.81)).toFixed(2) + ' s'; };
long.oninput = period; period();
function frame() {
  for (let i = 0; i < 16; i++) { speed -= 9.81 / long.value * Math.sin(angle) * 0.001; angle += speed * 0.001; time += 0.001; }
  const x = 80 * long.value * Math.sin(angle), y = 80 * long.value * Math.cos(angle);
  rod.setAttribute('x2', x); rod.setAttribute('y2', y); bob.setAttribute('cx', x); bob.setAttribute('cy', y);
  if (ticks++ % 6 === 0) { const { labels, datasets: [{ data }] } = plot2d.data; labels.push(time.toFixed(1)); data.push(angle * 57.3);
    if (labels.length > 80) { labels.shift(); data.shift(); } plot2d.update(); }
  requestAnimationFrame(frame);
}
frame();
</script>
```
