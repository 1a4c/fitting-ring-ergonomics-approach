import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import type { DisturbanceScenario, InstantTelemetry } from '../types/twin';
import {
  EARTH_FIELD_UT,
  generateCalibrationPointCloud,
  HARD_IRON_OFFSET,
  WAVELENGTH_META,
} from '../math/simulation';

interface RingViewport3DProps {
  telemetryRef: React.MutableRefObject<InstantTelemetry>;
  scenario: DisturbanceScenario;
  onScenarioChange: (scenario: DisturbanceScenario) => void;
  calibrated: boolean;
  onCalibratedChange: (value: boolean) => void;
  exploded: number;
  onExplodedChange: (value: number) => void;
  showEllipsoid: boolean;
  onShowEllipsoidChange: (value: boolean) => void;
}

const SCENARIO_BUTTONS: { id: DisturbanceScenario; label: string }[] = [
  { id: 'nominal', label: '靜止基準' },
  { id: 'rotation', label: '姿態旋轉' },
  { id: 'external_mag', label: '外部磁干擾' },
  { id: 'motion_artifact', label: '動作偽影' },
];

// Reusable math objects outside render loop (Zero GC)
const _vDir = new THREE.Vector3();
const _vOrigin = new THREE.Vector3(0, 0, 0);
const _upVec = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _targetEuler = new THREE.Euler();

function createBrushedTitaniumTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#8b95a5';
  ctx.fillRect(0, 0, 512, 512);

  for (let y = 0; y < 512; y++) {
    const shade = 128 + Math.round(Math.sin(y * 0.13) * 10 + (Math.random() - 0.5) * 26);
    ctx.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 10})`;
    ctx.fillRect(0, y, 512, 1);
  }
  // Fine horizontal machining streaks
  for (let i = 0; i < 650; i++) {
    const y = Math.random() * 512;
    const x = Math.random() * 512;
    const w = 40 + Math.random() * 140;
    const alpha = 0.05 + Math.random() * 0.1;
    ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${alpha})` : `rgba(20,26,34,${alpha})`;
    ctx.fillRect(x, y, w, 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCalibrationGridTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);

  const cx = 256;
  const cy = 256;
  // Concentric calibrated polar rings
  [70, 140, 210, 248].forEach((r, idx) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = idx === 3 ? 'rgba(6,182,212,0.28)' : 'rgba(148,163,184,0.16)';
    ctx.lineWidth = idx === 3 ? 1.5 : 1;
    ctx.stroke();
  });

  // Cardinal crosshair ticks
  for (let a = 0; a < 360; a += 15) {
    const rad = (a * Math.PI) / 180;
    const inner = a % 90 === 0 ? 20 : 230;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(rad) * inner, cy + Math.sin(rad) * inner);
    ctx.lineTo(cx + Math.cos(rad) * 248, cy + Math.sin(rad) * 248);
    ctx.strokeStyle = a % 90 === 0 ? 'rgba(6,182,212,0.24)' : 'rgba(148,163,184,0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(148,163,184,0.65)';
  ctx.font = '600 18px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('+Y (N)', cx, 26);
  ctx.fillText('-Y (S)', cx, 502);
  ctx.fillText('+X', 488, cy + 6);
  ctx.fillText('-X', 26, cy + 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRingProfile(rInner: number, rOuter: number, halfH: number, bevel: number) {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(rInner, -halfH + bevel),
    new THREE.Vector2(rInner + bevel, -halfH),
    new THREE.Vector2(rOuter - bevel, -halfH),
    new THREE.Vector2(rOuter, -halfH + bevel),
    new THREE.Vector2(rOuter, halfH - bevel),
    new THREE.Vector2(rOuter - bevel, halfH),
    new THREE.Vector2(rInner + bevel, halfH),
    new THREE.Vector2(rInner, halfH - bevel),
    new THREE.Vector2(rInner, -halfH + bevel),
  ];
  return new THREE.LatheGeometry(pts, 72);
}

export function RingViewport3D({
  telemetryRef,
  scenario,
  onScenarioChange,
  calibrated,
  onCalibratedChange,
  exploded,
  onExplodedChange,
  showEllipsoid,
  onShowEllipsoidChange,
}: RingViewport3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [dockOpen, setDockOpen] = useState(true);
  const resetTriggerRef = useRef(0);

  // Store changing React props inside refs so Three.js scene mounts once
  const stateRef = useRef({ calibrated, exploded, showEllipsoid });
  useEffect(() => {
    stateRef.current = { calibrated, exploded, showEllipsoid };
  }, [calibrated, exploded, showEllipsoid]);

  const cloudData = useMemo(() => generateCalibrationPointCloud(220), []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 520;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f14);
    scene.fog = new THREE.FogExp2(0x0b0f14, 0.065);

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    const defaultCamPos = new THREE.Vector3(3.8, 2.75, 4.75);
    camera.position.copy(defaultCamPos);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    // Mandatory Studio RoomEnvironment for crisp brushed metal & sapphire glass reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 2.6;
    controls.maxDistance = 12;
    controls.maxPolarAngle = Math.PI * 0.72;
    controls.target.set(0, 0.15, 0);

    // Cancel camera reset interpolation when user interacts
    let resettingCam = false;
    const onControlStart = () => {
      resettingCam = false;
    };
    controls.addEventListener('start', onControlStart);

    // Balanced 3-point warm/cool studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0xbcd7f7, 0x1e2430, 0.65);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.1);
    keyLight.position.set(5, 7, 5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 20;
    const d = 4.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.9);
    rimLight.position.set(-5, 3, -4);
    scene.add(rimLight);

    // Grounded calibration stage disc
    const stageGeo = new THREE.PlaneGeometry(5.6, 5.6);
    const stageTex = createCalibrationGridTexture();
    stageTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const stageMat = new THREE.MeshBasicMaterial({
      map: stageTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const stagePlane = new THREE.Mesh(stageGeo, stageMat);
    stagePlane.rotation.x = -Math.PI / 2;
    stagePlane.position.y = -1.35;
    scene.add(stagePlane);

    // Soft contact shadow disc
    const floorGeo = new THREE.CircleGeometry(3.4, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0e131b,
      roughness: 0.92,
      metalness: 0.1,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -1.37;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    // ---------------- Composite Multi-Part Smart Ring (8 distinct sub-assemblies) ----------------
    const ringRoot = new THREE.Group();
    ringRoot.position.y = 0.15;
    scene.add(ringRoot);

    const titaniumTex = createBrushedTitaniumTexture();
    titaniumTex.anisotropy = renderer.capabilities.getMaxAnisotropy();

    // Part 1: Brushed Titanium Outer Shell
    const outerShellGeo = createRingProfile(0.99, 1.15, 0.36, 0.045);
    const outerShellMat = new THREE.MeshPhysicalMaterial({
      color: 0xd0d7e2,
      map: titaniumTex,
      metalness: 0.94,
      roughness: 0.22,
      anisotropy: 0.6,
      clearcoat: 0.2,
    });
    const outerShell = new THREE.Mesh(outerShellGeo, outerShellMat);
    outerShell.castShadow = true;
    outerShell.receiveShadow = true;
    ringRoot.add(outerShell);

    // Part 2: Matte Inner Epoxy Liner (high roughness >= 0.72 contrast against metal)
    const innerLinerGeo = createRingProfile(0.84, 0.92, 0.33, 0.03);
    const innerLinerMat = new THREE.MeshStandardMaterial({
      color: 0x161b22,
      metalness: 0.08,
      roughness: 0.78,
    });
    const innerLiner = new THREE.Mesh(innerLinerGeo, innerLinerMat);
    innerLiner.castShadow = true;
    ringRoot.add(innerLiner);

    // Part 3: Curved Li-Po Pouch Battery Cell (iron source inside bottom-left arc)
    const batteryGeo = new THREE.CylinderGeometry(0.975, 0.975, 0.42, 32, 1, true, 0.4, 2.1);
    const batteryMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.78,
      roughness: 0.38,
      side: THREE.DoubleSide,
    });
    const batteryArc = new THREE.Mesh(batteryGeo, batteryMat);
    ringRoot.add(batteryArc);

    // Part 4: Flexible Copper/Gold BLE Antenna Strip (top arc)
    const bleAntennaGeo = new THREE.CylinderGeometry(0.98, 0.98, 0.14, 28, 1, true, 3.05, 1.5);
    const bleAntennaMat = new THREE.MeshStandardMaterial({
      color: 0xc28e3a,
      metalness: 0.92,
      roughness: 0.26,
      side: THREE.DoubleSide,
    });
    const bleAntenna = new THREE.Mesh(bleAntennaGeo, bleAntennaMat);
    ringRoot.add(bleAntenna);

    // Part 5: Flex PCB arc carrying sensors
    const pcbGroup = new THREE.Group();
    const pcbArcGeo = new THREE.CylinderGeometry(0.945, 0.945, 0.46, 28, 1, true, -1.05, 1.25);
    const pcbArcMat = new THREE.MeshStandardMaterial({
      color: 0x114232,
      metalness: 0.2,
      roughness: 0.62,
      side: THREE.DoubleSide,
    });
    const pcbArc = new THREE.Mesh(pcbArcGeo, pcbArcMat);
    pcbGroup.add(pcbArc);

    // Part 6: 6-axis IMU + 3-axis Magnetometer IC Chip
    const icGeo = new THREE.BoxGeometry(0.14, 0.18, 0.08);
    const icMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.35,
      roughness: 0.42,
    });
    const icChip = new THREE.Mesh(icGeo, icMat);
    icChip.position.set(0.95, 0.08, 0.18);
    icChip.rotation.y = Math.PI / 2;
    pcbGroup.add(icChip);
    ringRoot.add(pcbGroup);

    // Part 7: Optical PPG LED Emitter Array + Photodiode (facing inward toward finger)
    const opticalGroup = new THREE.Group();
    const ledGeo = new THREE.BoxGeometry(0.055, 0.09, 0.035);
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 2.2,
      roughness: 0.2,
      metalness: 0.1,
    });
    const ledMesh = new THREE.Mesh(ledGeo, ledMat);
    ledMesh.position.set(0.0, 0.0, 0.855);
    opticalGroup.add(ledMesh);

    const pdGeo = new THREE.BoxGeometry(0.11, 0.11, 0.03);
    const pdMat = new THREE.MeshStandardMaterial({
      color: 0x0b1016,
      metalness: 0.72,
      roughness: 0.18,
    });
    const pdMesh = new THREE.Mesh(pdGeo, pdMat);
    pdMesh.position.set(0.14, 0.0, 0.852);
    opticalGroup.add(pdMesh);

    // Part 8: Sapphire Optical Window Lens
    const lensGeo = new THREE.BoxGeometry(0.32, 0.18, 0.028);
    const lensMat = new THREE.MeshPhysicalMaterial({
      color: 0xdbeafe,
      metalness: 0,
      roughness: 0.05,
      transmission: isSoftwareGl ? 0 : 0.88,
      transparent: true,
      opacity: isSoftwareGl ? 0.38 : 1,
      ior: 1.76,
      thickness: 0.08,
      clearcoat: 1.0,
      depthWrite: false,
    });
    const lensMesh = new THREE.Mesh(lensGeo, lensMat);
    lensMesh.position.set(0.06, 0.0, 0.835);
    lensMesh.renderOrder = 2;
    opticalGroup.add(lensMesh);
    ringRoot.add(opticalGroup);

    // Subtle Titanium Trim Bezel Ring
    const trimGeo = new THREE.TorusGeometry(1.07, 0.012, 16, 72);
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      metalness: 0.85,
      roughness: 0.28,
    });
    const trimRing = new THREE.Mesh(trimGeo, trimMat);
    trimRing.rotation.x = Math.PI / 2;
    trimRing.position.y = 0.355;
    ringRoot.add(trimRing);

    // ---------------- Hard/Soft Iron Ellipsoid Calibration Cloud ----------------
    const cloudScale = 1 / 28; // 50 uT -> radius ~1.78 units in 3D view
    const cloudGroup = new THREE.Group();
    cloudGroup.position.y = 0.15;
    scene.add(cloudGroup);

    const sphereRadius = EARTH_FIELD_UT * cloudScale;
    const wireGeo = new THREE.SphereGeometry(sphereRadius, 24, 16);
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x06b6d4,
      wireframe: true,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
    });
    const referenceSphere = new THREE.Mesh(wireGeo, wireMat);
    cloudGroup.add(referenceSphere);

    const pointCount = cloudData.raw.length;
    const positions = new Float32Array(pointCount * 3);
    const colors = new Float32Array(pointCount * 3);
    const cRaw = new THREE.Color(0xf59e0b);
    const cCal = new THREE.Color(0x22d3ee);
    for (let i = 0; i < pointCount; i++) {
      positions[i * 3] = cloudData.calibrated[i][0] * cloudScale;
      positions[i * 3 + 1] = cloudData.calibrated[i][1] * cloudScale;
      positions[i * 3 + 2] = cloudData.calibrated[i][2] * cloudScale;
      colors[i * 3] = cCal.r;
      colors[i * 3 + 1] = cCal.g;
      colors[i * 3 + 2] = cCal.b;
    }
    const cloudGeo = new THREE.BufferGeometry();
    cloudGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    cloudGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const cloudMat = new THREE.PointsMaterial({
      size: 0.068,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      sizeAttenuation: true,
    });
    const cloudPoints = new THREE.Points(cloudGeo, cloudMat);
    cloudGroup.add(cloudPoints);

    // Hard Iron Offset Center Marker
    const offsetMarkerGeo = new THREE.SphereGeometry(0.055, 16, 16);
    const offsetMarkerMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    const offsetMarker = new THREE.Mesh(offsetMarkerGeo, offsetMarkerMat);
    cloudGroup.add(offsetMarker);

    // ---------------- 3D Vector Arrows ----------------
    const vectorGroup = new THREE.Group();
    vectorGroup.position.y = 0.15;
    scene.add(vectorGroup);

    const bArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0.4, 0.7, -0.4).normalize(),
      _vOrigin,
      1.8,
      0x22d3ee,
      0.26,
      0.13,
    );
    vectorGroup.add(bArrow);

    const earthArrow = new THREE.ArrowHelper(
      new THREE.Vector3(24, 38, -21.8).normalize(),
      _vOrigin,
      sphereRadius,
      0x64748b,
      0.18,
      0.09,
    );
    vectorGroup.add(earthArrow);

    const omegaArrow = new THREE.ArrowHelper(
      _upVec,
      _vOrigin,
      0.8,
      0x10b981,
      0.16,
      0.08,
    );
    vectorGroup.add(omegaArrow);

    // World coordinate axes
    const axesHelper = new THREE.AxesHelper(2.2);
    axesHelper.position.set(0, -1.33, 0);
    scene.add(axesHelper);

    // ResizeObserver for crisp layout integrity
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width;
        const h = entry.contentRect.height;
        if (w > 10 && h > 10) {
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        }
      }
    });
    ro.observe(container);

    // Pre-warm shaders on real GPUs
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Track damped state scalars
    let curExploded = stateRef.current.exploded;
    let curCalBlend = stateRef.current.calibrated ? 1 : 0;
    let lastResetCount = resetTriggerRef.current;
    let lastTime = performance.now();
    let frameId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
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
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const tel = telemetryRef.current;
      const st = stateRef.current;

      // Smoothly reset camera when button clicked
      if (resetTriggerRef.current !== lastResetCount) {
        lastResetCount = resetTriggerRef.current;
        resettingCam = true;
      }
      if (resettingCam) {
        camera.position.x = THREE.MathUtils.damp(camera.position.x, defaultCamPos.x, 6, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, defaultCamPos.y, 6, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, defaultCamPos.z, 6, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, 0.15, 6, dt);
        if (camera.position.distanceTo(defaultCamPos) < 0.02) {
          resettingCam = false;
        }
      }

      // Smoothly damp ring orientation quaternion from live telemetry Euler angles
      _targetEuler.set(tel.ringEuler[0], tel.ringEuler[1], tel.ringEuler[2], 'YXZ');
      _quat.setFromEuler(_targetEuler);
      ringRoot.quaternion.slerp(_quat, 1 - Math.exp(-8 * dt));

      // Smooth exploded view layer separation
      curExploded = THREE.MathUtils.damp(curExploded, st.exploded, 7, dt);
      outerShell.position.y = curExploded * 0.72;
      trimRing.position.y = 0.355 + curExploded * 0.72;
      innerLiner.position.y = -curExploded * 0.68;
      batteryArc.position.x = -curExploded * 0.55;
      bleAntenna.position.z = -curExploded * 0.52;
      pcbGroup.position.x = curExploded * 0.58;
      opticalGroup.position.z = curExploded * 0.55;

      // Update active optical LED wavelength color
      const wlHex = WAVELENGTH_META[tel.activeWavelength].hex;
      ledMat.color.set(wlHex);
      ledMat.emissive.set(wlHex);

      // Update 3D measured magnetic vector B(t)
      _vDir.set(tel.bx, tel.by, tel.bz);
      const bLen = Math.max(0.45, Math.min(2.9, _vDir.length() * cloudScale));
      _vDir.normalize();
      bArrow.setDirection(_vDir);
      bArrow.setLength(bLen, 0.25, 0.12);
      const bColor =
        tel.couplingClass === '外部靜態磁干擾源靠近'
          ? 0xef4444
          : tel.couplingClass === '高動態動作偽影'
            ? 0xf59e0b
            : 0x22d3ee;
      bArrow.setColor(bColor);

      // Update IMU angular velocity vector
      _vDir.set(tel.imuAxis[0], tel.imuAxis[1], tel.imuAxis[2]).normalize();
      omegaArrow.setDirection(_vDir);
      const omegaLen = Math.max(0.2, Math.min(1.9, tel.imuOmega * 0.55));
      omegaArrow.visible = tel.imuOmega > 0.22;
      omegaArrow.setLength(omegaLen, 0.16, 0.08);

      // Smoothly morph point cloud between raw ellipsoid & calibrated unit sphere
      const targetCal = st.calibrated ? 1 : 0;
      const prevCal = curCalBlend;
      curCalBlend = THREE.MathUtils.damp(curCalBlend, targetCal, 6, dt);
      cloudGroup.visible = st.showEllipsoid;

      if (st.showEllipsoid && Math.abs(curCalBlend - prevCal) > 0.0005) {
        const posAttr = cloudGeo.getAttribute('position') as THREE.BufferAttribute;
        const colAttr = cloudGeo.getAttribute('color') as THREE.BufferAttribute;
        for (let i = 0; i < pointCount; i++) {
          const rx = cloudData.raw[i][0] * cloudScale;
          const ry = cloudData.raw[i][1] * cloudScale;
          const rz = cloudData.raw[i][2] * cloudScale;
          const cx = cloudData.calibrated[i][0] * cloudScale;
          const cy = cloudData.calibrated[i][1] * cloudScale;
          const cz = cloudData.calibrated[i][2] * cloudScale;
          posAttr.setXYZ(
            i,
            rx + (cx - rx) * curCalBlend,
            ry + (cy - ry) * curCalBlend,
            rz + (cz - rz) * curCalBlend,
          );
          colAttr.setXYZ(
            i,
            cRaw.r + (cCal.r - cRaw.r) * curCalBlend,
            cRaw.g + (cCal.g - cRaw.g) * curCalBlend,
            cRaw.b + (cCal.b - cRaw.b) * curCalBlend,
          );
        }
        posAttr.needsUpdate = true;
        colAttr.needsUpdate = true;
      }

      // Hard iron center marker shifts from b offset to origin after calibration
      offsetMarker.position.set(
        HARD_IRON_OFFSET[0] * cloudScale * (1 - curCalBlend),
        HARD_IRON_OFFSET[1] * cloudScale * (1 - curCalBlend),
        HARD_IRON_OFFSET[2] * cloudScale * (1 - curCalBlend),
      );
      offsetMarker.visible = st.showEllipsoid && curCalBlend < 0.96;

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      envTex.dispose();
      titaniumTex.dispose();
      stageTex.dispose();
      outerShellGeo.dispose();
      outerShellMat.dispose();
      innerLinerGeo.dispose();
      innerLinerMat.dispose();
      batteryGeo.dispose();
      batteryMat.dispose();
      bleAntennaGeo.dispose();
      bleAntennaMat.dispose();
      pcbArcGeo.dispose();
      pcbArcMat.dispose();
      icGeo.dispose();
      icMat.dispose();
      ledGeo.dispose();
      ledMat.dispose();
      pdGeo.dispose();
      pdMat.dispose();
      lensGeo.dispose();
      lensMat.dispose();
      trimGeo.dispose();
      trimMat.dispose();
      stageGeo.dispose();
      stageMat.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      wireGeo.dispose();
      wireMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
      offsetMarkerGeo.dispose();
      offsetMarkerMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [cloudData, telemetryRef]);

  return (
    <div className="relative w-full h-[500px] lg:h-[580px] bg-[#0B0F14] border border-slate-800 rounded-md overflow-hidden select-none">
      {/* Dedicated empty mount ref outside sibling React overlays */}
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Minimal Top-Left Legend Overlay (solid rgba, NO backdrop-filter over WebGL) */}
      <div
        className="absolute top-3.5 left-3.5 px-3 py-2 rounded border border-slate-800 text-[11px] font-mono text-slate-300 pointer-events-none"
        style={{ backgroundColor: 'rgba(13, 18, 26, 0.88)' }}
      >
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-0.5 bg-cyan-400" />
            B(t) 向量
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-0.5 bg-slate-400" />
            B_earth 基準
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-0.5 bg-emerald-400" />
            ω_IMU 軸
          </span>
        </div>
      </div>

      {/* Top-Right Compact RMS Readout */}
      <div
        className="absolute top-3.5 right-3.5 px-3 py-1.5 rounded border border-slate-800 text-[11px] font-mono tabular-nums text-slate-300 pointer-events-none"
        style={{ backgroundColor: 'rgba(13, 18, 26, 0.88)' }}
      >
        <span className="text-slate-400">橢球擬合 RMS </span>
        <span className={calibrated ? 'text-cyan-400 font-semibold' : 'text-amber-400 font-semibold'}>
          {calibrated ? cloudData.calRmsUt.toFixed(2) : cloudData.rawRmsUt.toFixed(2)} μT
        </span>
      </div>

      {/* Collapsible Unified Bottom Control Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 w-[min(780px,95%)] flex flex-col items-center">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="px-3 py-1 text-[11px] font-medium text-slate-300 hover:text-white border border-slate-800 border-b-0 rounded-t flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          style={{ backgroundColor: 'rgba(17, 23, 32, 0.94)' }}
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          {dockOpen ? '收合控制列' : '展開控制列'}
        </button>

        {dockOpen && (
          <div
            className="w-full px-4 py-3 border border-slate-800 rounded-md flex flex-wrap items-center justify-between gap-3"
            style={{ backgroundColor: 'rgba(15, 20, 28, 0.94)' }}
          >
            {/* Disturbance Scenario Selector */}
            <div className="flex items-center gap-1 p-0.5 bg-[#0B0F14] border border-slate-800 rounded">
              {SCENARIO_BUTTONS.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => onScenarioChange(btn.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    scenario === btn.id
                      ? 'bg-cyan-500/20 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {btn.label}
                </button>
              ))}
            </div>

            {/* Calibration & Cloud Toggles */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onCalibratedChange(!calibrated)}
                className={`px-2.5 py-1.5 text-xs font-medium border rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  calibrated
                    ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300'
                    : 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                }`}
              >
                {calibrated ? '橢球擬合已校正' : '未校正原始橢球'}
              </button>
              <button
                type="button"
                onClick={() => onShowEllipsoidChange(!showEllipsoid)}
                className={`px-2.5 py-1.5 text-xs font-medium border rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showEllipsoid
                    ? 'border-slate-600 bg-slate-800 text-slate-100'
                    : 'border-slate-800 bg-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                點雲
              </button>
            </div>

            {/* Exploded View Slider + Reset */}
            <div className="flex items-center gap-3 min-w-[175px]">
              <label className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                爆炸拆解
              </label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={exploded}
                onChange={(e) => onExplodedChange(Number(e.target.value))}
                className="lab-slider w-24"
                aria-label="結構爆炸拆解程度"
              />
              <button
                type="button"
                onClick={() => {
                  resetTriggerRef.current += 1;
                }}
                title="重設 3D 視角"
                className="p-1.5 text-slate-400 hover:text-cyan-300 border border-slate-800 rounded transition-colors cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
