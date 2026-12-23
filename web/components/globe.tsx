"use client";

import { useEffect, useRef } from "react";
import { paintLandmass } from "@/lib/landmass";

const MINNA = { lat: 9.6139, lng: 6.5569 };
const UPSTREAM = { lat: 1.6, lng: -28.4 };
const RADIUS = 1;

function latLngToVector(THREE: typeof import("three"), lat: number, lng: number, radius: number) {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lng + 180) * Math.PI) / 180;
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  );
}

export function FiberGlobe({ outage, status }: { outage: boolean; status: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tagRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLElement>(null);
  const outageRef = useRef(outage);
  const labelRef = useRef(status);
  outageRef.current = outage;
  labelRef.current = status;

  useEffect(() => {
    const canvas = canvasRef.current;
    const tag = tagRef.current;
    if (!canvas || !tag) return;

    let disposed = false;
    let cleanup = () => {};

    void import("three").then((THREE) => {
      if (disposed) return;

      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
      renderer.setPixelRatio(dpr);
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
      camera.position.set(0, 0.06, 4.25);

      const group = new THREE.Group();
      scene.add(group);

      const mapCanvas = document.createElement("canvas");
      mapCanvas.width = 2048;
      mapCanvas.height = 1024;
      paintLandmass(mapCanvas);
      const texture = new THREE.CanvasTexture(mapCanvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;

      const earth = new THREE.Mesh(
        new THREE.SphereGeometry(RADIUS, 64, 48),
        new THREE.MeshStandardMaterial({
          map: texture,
          roughness: 0.92,
          metalness: 0.04,
          color: 0xffffff,
        }),
      );
      group.add(earth);

      const atmosphere = new THREE.Mesh(
        new THREE.SphereGeometry(RADIUS * 1.045, 48, 32),
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          side: THREE.BackSide,
          uniforms: {},
          vertexShader: `
            varying vec3 vNormal;
            varying vec3 vView;
            void main() {
              vec4 world = modelViewMatrix * vec4(position, 1.0);
              vNormal = normalize(normalMatrix * normal);
              vView = normalize(-world.xyz);
              gl_Position = projectionMatrix * world;
            }
          `,
          fragmentShader: `
            varying vec3 vNormal;
            varying vec3 vView;
            void main() {
              float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.6);
              float lift = smoothstep(-0.15, 0.85, normalize(vNormal).y * 0.35 - normalize(vNormal).x);
              vec3 silver = vec3(0.86, 0.89, 0.92);
              gl_FragColor = vec4(silver, fresnel * (0.22 + 0.78 * lift));
            }
          `,
        }),
      );
      group.add(atmosphere);

      scene.add(new THREE.AmbientLight(0x8d939c, 0.55));
      const key = new THREE.DirectionalLight(0xf2f4f6, 1.35);
      key.position.set(-2.2, 1.8, 2.4);
      scene.add(key);
      const fill = new THREE.DirectionalLight(0x6d7784, 0.35);
      fill.position.set(2.4, -0.6, 1.2);
      scene.add(fill);

      const minna = latLngToVector(THREE, MINNA.lat, MINNA.lng, RADIUS);
      const upstream = latLngToVector(THREE, UPSTREAM.lat, UPSTREAM.lng, RADIUS);
      const beacon = new THREE.Group();
      beacon.position.copy(minna);
      beacon.lookAt(minna.clone().multiplyScalar(2));
      const coreMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.028, 16, 16), coreMat);
      const haloMat = new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      });
      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 16), haloMat);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.04, 0.052, 32), ringMat);
      beacon.add(core, halo, ring);
      group.add(beacon);

      const mid = minna.clone().add(upstream).multiplyScalar(0.5).normalize().multiplyScalar(RADIUS * 1.78);
      const curve = new THREE.QuadraticBezierCurve3(upstream, mid, minna);
      const tubeMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 80, 0.01, 6, false), tubeMat);
      group.add(tube);

      const packetMat = new THREE.MeshBasicMaterial({ color: 0xd7ffe9 });
      const packets = [0, 0.25, 0.5, 0.75].map((offset) => {
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 10), packetMat);
        group.add(mesh);
        return { mesh, offset };
      });

      // Face Minna toward the camera, with a slight downward tilt like the sample.
      const facing = minna.clone().normalize();
      group.quaternion.setFromUnitVectors(facing, new THREE.Vector3(0, 0.08, 1).normalize());
      const baseQuat = group.quaternion.clone();

      let width = 0;
      let height = 0;
      let yaw = 0;
      let pitch = 0;
      let yawVel = 0;
      let pitchVel = 0;
      let dragging = false;
      let lastX = 0;
      let lastY = 0;
      let frame = 0;
      let visible = true;
      let running = false;
      let lastStatus = "";

      const resize = () => {
        width = canvas.clientWidth || 520;
        height = canvas.clientHeight || width;
        renderer.setSize(width, height, false);
        camera.aspect = width / Math.max(height, 1);
        camera.updateProjectionMatrix();
      };
      resize();

      const setTone = (alert: boolean) => {
        const tone = alert ? 0xf59e0b : 0x34d399;
        const packet = alert ? 0xffd7a1 : 0xd7ffe9;
        coreMat.color.setHex(tone);
        haloMat.color.setHex(tone);
        ringMat.color.setHex(tone);
        tubeMat.color.setHex(tone);
        packetMat.color.setHex(packet);
        tag.classList.toggle("alert", alert);
      };

      const projectLabel = () => {
        group.updateMatrixWorld();
        const world = minna.clone().applyMatrix4(group.matrixWorld);
        const projected = world.clone().project(camera);
        const facingCam = world.clone().normalize().dot(camera.position.clone().sub(world).normalize());
        const x = (projected.x * 0.5 + 0.5) * width;
        const y = (-projected.y * 0.5 + 0.5) * height;
        const opacity = facingCam > 0.12 ? Math.min(1, (facingCam - 0.12) / 0.25) : 0;
        tag.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, calc(-100% - 14px))`;
        tag.style.opacity = String(opacity);
        if (statusRef.current && lastStatus !== labelRef.current) {
          lastStatus = labelRef.current;
          statusRef.current.textContent = lastStatus;
        }
      };

      const render = (now: number) => {
        if (!dragging) {
          yaw += yawVel;
          pitch += pitchVel;
          yawVel *= 0.94;
          pitchVel *= 0.94;
          if (Math.abs(yawVel) < 0.00005) yawVel = 0;
          if (Math.abs(pitchVel) < 0.00005) pitchVel = 0;
          if (!reduce && yawVel === 0 && pitchVel === 0) yaw += 0.00115;
        }
        pitch = Math.max(-0.55, Math.min(0.55, pitch));

        const spin = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, "YXZ"));
        group.quaternion.copy(spin).multiply(baseQuat);

        const alert = outageRef.current;
        setTone(alert);
        const pulse = reduce ? 1 : 1 + Math.sin(now / 280) * 0.18;
        ring.scale.setScalar(pulse);
        ringMat.opacity = alert ? 0.9 : 0.65;
        halo.scale.setScalar(alert && !reduce ? 1 + Math.sin(now / 180) * 0.12 : 1);

        const travel = reduce ? 0.5 : (now / 2200) % 1;
        for (const packet of packets) {
          const t = (travel + packet.offset) % 1;
          packet.mesh.position.copy(curve.getPoint(t));
        }

        projectLabel();
        renderer.render(scene, camera);
      };

      const tick = (now: number) => {
        if (!running) return;
        render(now);
        frame = requestAnimationFrame(tick);
      };

      const start = () => {
        if (running || document.hidden || !visible) return;
        running = true;
        frame = requestAnimationFrame(tick);
      };
      const stop = () => {
        running = false;
        cancelAnimationFrame(frame);
      };
      const sync = () => {
        if (document.hidden || !visible) stop();
        else start();
      };

      const onDown = (event: PointerEvent) => {
        dragging = true;
        lastX = event.clientX;
        lastY = event.clientY;
        yawVel = 0;
        pitchVel = 0;
        canvas.style.cursor = "grabbing";
        canvas.setPointerCapture(event.pointerId);
      };
      const onMove = (event: PointerEvent) => {
        if (!dragging) return;
        const dx = event.clientX - lastX;
        const dy = event.clientY - lastY;
        lastX = event.clientX;
        lastY = event.clientY;
        yaw += dx * 0.005;
        pitch += dy * 0.004;
        yawVel = dx * 0.0009;
        pitchVel = dy * 0.0007;
      };
      const onUp = () => {
        dragging = false;
        canvas.style.cursor = "grab";
      };

      const observer = new IntersectionObserver(
        (entries) => {
          visible = entries.some((entry) => entry.isIntersecting);
          sync();
        },
        { threshold: 0.05 },
      );
      observer.observe(canvas);

      canvas.addEventListener("pointerdown", onDown);
      canvas.addEventListener("pointermove", onMove);
      canvas.addEventListener("pointerup", onUp);
      canvas.addEventListener("pointercancel", onUp);
      window.addEventListener("resize", resize);
      document.addEventListener("visibilitychange", sync);

      render(performance.now());
      start();

      cleanup = () => {
        stop();
        observer.disconnect();
        canvas.removeEventListener("pointerdown", onDown);
        canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerup", onUp);
        canvas.removeEventListener("pointercancel", onUp);
        window.removeEventListener("resize", resize);
        document.removeEventListener("visibilitychange", sync);
        texture.dispose();
        earth.geometry.dispose();
        (earth.material as import("three").Material).dispose();
        atmosphere.geometry.dispose();
        (atmosphere.material as import("three").Material).dispose();
        core.geometry.dispose();
        halo.geometry.dispose();
        ring.geometry.dispose();
        tube.geometry.dispose();
        coreMat.dispose();
        haloMat.dispose();
        ringMat.dispose();
        tubeMat.dispose();
        packetMat.dispose();
        packets.forEach((packet) => packet.mesh.geometry.dispose());
        renderer.dispose();
      };
    });

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return (
    <div className="globe-stage">
      <canvas
        ref={canvasRef}
        className="globe-canvas"
        aria-label="Interactive globe focused on the Swiftnet Minna node"
      />
      <div ref={tagRef} className={`node-tag ${outage ? "alert" : ""}`}>
        <span>Minna node</span>
        <strong ref={statusRef}>{status}</strong>
        <i className="node-stem" aria-hidden="true" />
      </div>
    </div>
  );
}
