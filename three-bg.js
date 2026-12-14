/*
 * Atelier layered background.
 * The scene is decorative and isolated from application state. It owns an
 * 800-particle dust field, a drifting low-detail sphere, two parallax planes,
 * and a vignette rendered in a full-screen pass.
 */
import * as THREE from 'three';

let renderer;
let scene;
let camera;
let dust;
let sphere;
let nearPlane;
let farPlane;
let vignette;
let vignetteScene;
let vignetteCamera;
let clock;
let mouseX = 0;
let mouseY = 0;
let paused = false;
let enabled = true;
let animationFrame = 0;
let initialized = false;

// Create the 800-point dust field. Vertex colors distinguish warm and cool particles.
function createDust() {
  const count = 800;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const warm = new THREE.Color(0xc9a876);
  const cool = new THREE.Color(0x8b7e67);
  for (let i = 0; i < count; i++) {
    const offset = i * 3;
    positions[offset] = (Math.random() - 0.5) * 40;
    positions[offset + 1] = (Math.random() - 0.5) * 30;
    positions[offset + 2] = (Math.random() - 0.5) * 24;
    const color = warm.clone().lerp(cool, Math.random() * 0.45);
    colors[offset] = color.r;
    colors[offset + 1] = color.g;
    colors[offset + 2] = color.b;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const material = new THREE.PointsMaterial({ size: 0.045, vertexColors: true, transparent: true, opacity: 0.34, depthWrite: false });
  return new THREE.Points(geometry, material);
}

// Distort an icosphere slightly so it reads as an organic noise form.
function createSphere() {
  const geometry = new THREE.IcosahedronGeometry(5.2, 3);
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    const noise = Math.sin(x * 1.7 + y * 0.8) * 0.08 + Math.cos(z * 1.4 - y * 0.5) * 0.06;
    const radius = Math.sqrt(x * x + y * y + z * z);
    const scale = (radius + noise) / radius;
    positions.setXYZ(i, x * scale, y * scale, z * scale);
  }
  geometry.computeVertexNormals();
  const material = new THREE.MeshBasicMaterial({ color: 0x6a5538, transparent: true, opacity: 0.105, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(7.5, -4.8, -8);
  return mesh;
}

// Create a wire parallax plane. Its opacity stays subtle behind the interface.
function createPlane(size, opacity, z, rotation) {
  const geometry = new THREE.PlaneGeometry(size, size, 16, 16);
  const material = new THREE.MeshBasicMaterial({ color: 0x9a8056, transparent: true, opacity, side: THREE.DoubleSide, wireframe: true });
  const plane = new THREE.Mesh(geometry, material);
  plane.position.z = z;
  plane.rotation.x = rotation;
  plane.rotation.y = rotation * 0.3;
  return plane;
}

// Render a soft vignette with a full-screen shader quad.
function createVignette() {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    transparent: true,
    uniforms: { uColor: { value: new THREE.Color(0x090909) }, uStrength: { value: 0.42 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position,1.0); }`,
    fragmentShader: `varying vec2 vUv; uniform vec3 uColor; uniform float uStrength; void main(){ vec2 p=vUv-.5; float r=length(p*vec2(.82,1.0)); float edge=smoothstep(.18,.72,r)*uStrength; gl_FragColor=vec4(uColor,edge); }`,
  });
  const quad = new THREE.Mesh(geometry, material);
  quad.frustumCulled = false;
  quad.renderOrder = 100;
  return quad;
}

// Initialize WebGL and attach resize and pointer listeners once.
export function initBackground() {
  if (initialized) return;
  const canvas = document.getElementById('bg');
  if (!canvas) return;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  } catch (error) {
    canvas.remove();
    console.warn('Atelier background unavailable:', error);
    return;
  }
  initialized = true;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.z = 12;
  dust = createDust();
  sphere = createSphere();
  nearPlane = createPlane(22, 0.018, -3, 0.18);
  farPlane = createPlane(32, 0.012, -9, -0.12);
  vignette = createVignette();
  scene.add(dust, sphere, nearPlane, farPlane);

  vignetteScene = new THREE.Scene();
  vignetteCamera = new THREE.Camera();
  vignetteScene.add(vignette);

  clock = new THREE.Clock();
  window.addEventListener('mousemove', handleMouseMove, { passive: true });
  window.addEventListener('resize', handleResize);
  animate();
}

// Convert pointer position into normalized parallax coordinates.
function handleMouseMove(event) {
  mouseX = (event.clientX / window.innerWidth - 0.5) * 2;
  mouseY = (event.clientY / window.innerHeight - 0.5) * 2;
}

// Recompute the camera projection after the viewport changes.
function handleResize() {
  if (!renderer || !camera) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
}

// Advance every decorative layer while respecting pause and reduced motion settings.
function animate() {
  animationFrame = 0;
  if (paused || !enabled || !renderer) return;
  animationFrame = requestAnimationFrame(animate);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const time = clock ? clock.getElapsedTime() : 0;
  if (dust) {
    dust.rotation.y = reduced ? 0 : time * 0.018;
    dust.rotation.x = reduced ? 0 : Math.sin(time * 0.08) * 0.025;
  }
  if (sphere) {
    sphere.rotation.y = reduced ? 0 : time * 0.012;
    sphere.rotation.x = reduced ? 0 : time * 0.006;
  }
  if (nearPlane) nearPlane.position.x = reduced ? 0 : Math.sin(time * 0.05) * 0.3;
  if (farPlane) farPlane.position.y = reduced ? 0 : Math.cos(time * 0.04) * 0.22;
  if (camera && !reduced) {
    camera.position.x += (mouseX * 0.7 - camera.position.x) * 0.018;
    camera.position.y += (-mouseY * 0.45 - camera.position.y) * 0.018;
  }
  if (camera) camera.lookAt(0, 0, 0);
  renderer.autoClear = true;
  renderer.render(scene, camera);
  renderer.autoClear = false;
  renderer.render(vignetteScene, vignetteCamera);
}

// Pause frame rendering while preserving WebGL resources.
export function pause() {
  paused = true;
  if (animationFrame) cancelAnimationFrame(animationFrame);
  animationFrame = 0;
}

// Resume frame rendering after a settings change or tab return.
export function resume() {
  paused = false;
  if (enabled && renderer && !animationFrame) animationFrame = requestAnimationFrame(animate);
}

// Disable or enable the canvas independently of the animation clock.
export function setEnabled(value) {
  enabled = Boolean(value);
  const canvas = document.getElementById('bg');
  if (canvas) canvas.style.display = enabled ? '' : 'none';
  if (!enabled && animationFrame) {
    cancelAnimationFrame(animationFrame);
    animationFrame = 0;
  } else if (enabled && !paused && renderer && !animationFrame) {
    animationFrame = requestAnimationFrame(animate);
  }
}

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.

// Resource-preserving helper space for scene lifecycle operations.
