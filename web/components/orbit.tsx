"use client";

import { useEffect, useRef } from "react";

type Node3 = { lat: number; lon: number; hub: boolean };
type Link = { a: number; b: number };

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function project(lat: number, lon: number, rot: number, cx: number, cy: number, radius: number) {
  const x = Math.cos(lat) * Math.sin(lon + rot);
  const y = Math.sin(lat);
  const z = Math.cos(lat) * Math.cos(lon + rot);
  return { x: cx + x * radius, y: cy - y * radius * 0.92, z };
}

/** Fiber-mesh globe and uptime signal rings for the Swiftnet bond desk. */
export function OrbitBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rand = mulberry32(0x4e455442);
    const nodes: Node3[] = Array.from({ length: 28 }, (_, index) => ({
      lat: (rand() - 0.5) * 2.2,
      lon: rand() * Math.PI * 2,
      hub: index < 6,
    }));
    // Minna sits near 9.6N, 6.5E. Keep one hub on the near face as the local link.
    nodes[0] = { lat: 0.17, lon: 0.11, hub: true };
    const links: Link[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const nearest = nodes
        .map((node, index) => ({
          index,
          d: Math.hypot(node.lat - nodes[i].lat, Math.atan2(Math.sin(node.lon - nodes[i].lon), Math.cos(node.lon - nodes[i].lon))),
        }))
        .filter((item) => item.index !== i)
        .sort((a, b) => a.d - b.d)
        .slice(0, 2);
      for (const item of nearest) {
        if (i < item.index) links.push({ a: i, b: item.index });
      }
    }

    let width = 0;
    let height = 0;
    let frame = 0;
    let running = true;
    const pointer = { x: 0, y: 0 };
    const eased = { x: 0, y: 0 };
    let scroll = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const onPointer = (event: PointerEvent) => {
      pointer.x = (event.clientX / Math.max(width, 1) - 0.5) * 2;
      pointer.y = (event.clientY / Math.max(height, 1) - 0.5) * 2;
    };
    const onScroll = () => {
      scroll = window.scrollY;
    };

    const draw = (time: number) => {
      const t = time / 1000;
      const rot = reduce ? 0.35 : t * 0.08;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "#020202";
      ctx.fillRect(0, 0, width, height);

      const depth = ctx.createRadialGradient(width * 0.72, height * 0.32, 20, width * 0.66, height * 0.4, Math.max(width, height) * 0.62);
      depth.addColorStop(0, "rgba(56, 189, 248, 0.1)");
      depth.addColorStop(0.38, "rgba(49, 46, 129, 0.16)");
      depth.addColorStop(1, "rgba(2, 2, 2, 0)");
      ctx.fillStyle = depth;
      ctx.fillRect(0, 0, width, height);

      const parallaxX = reduce ? 0 : eased.x * 16;
      const parallaxY = reduce ? 0 : eased.y * 10 + Math.min(scroll, 520) * 0.035;
      const cx = width * (width < 720 ? 0.7 : 0.74) + parallaxX;
      const cy = height * (width < 720 ? 0.24 : 0.36) + parallaxY;
      const radius = Math.min(width, height) * (width < 720 ? 0.3 : 0.32);

      const atmosphere = ctx.createRadialGradient(cx, cy, radius * 0.7, cx, cy, radius * 1.45);
      atmosphere.addColorStop(0, "rgba(8, 12, 18, 0)");
      atmosphere.addColorStop(0.72, "rgba(16, 185, 129, 0.05)");
      atmosphere.addColorStop(0.86, "rgba(56, 189, 248, 0.12)");
      atmosphere.addColorStop(1, "rgba(2, 2, 2, 0)");
      ctx.fillStyle = atmosphere;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.45, 0, Math.PI * 2);
      ctx.fill();

      const body = ctx.createRadialGradient(cx - radius * 0.3, cy - radius * 0.28, radius * 0.08, cx, cy, radius);
      body.addColorStop(0, "#121820");
      body.addColorStop(0.55, "#080b10");
      body.addColorStop(1, "#040508");
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();

      for (let lat = -1.2; lat <= 1.2; lat += 0.28) {
        ctx.beginPath();
        let started = false;
        for (let lon = 0; lon <= Math.PI * 2 + 0.05; lon += 0.08) {
          const point = project(lat, lon, rot, cx, cy, radius);
          if (point.z < -0.02) {
            started = false;
            continue;
          }
          if (!started) {
            ctx.moveTo(point.x, point.y);
            started = true;
          } else ctx.lineTo(point.x, point.y);
        }
        ctx.strokeStyle = "rgba(170, 173, 176, 0.16)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      for (let lon = 0; lon < Math.PI * 2; lon += 0.32) {
        ctx.beginPath();
        let started = false;
        for (let lat = -1.35; lat <= 1.35; lat += 0.06) {
          const point = project(lat, lon, rot, cx, cy, radius);
          if (point.z < -0.02) {
            started = false;
            continue;
          }
          if (!started) {
            ctx.moveTo(point.x, point.y);
            started = true;
          } else ctx.lineTo(point.x, point.y);
        }
        ctx.strokeStyle = "rgba(56, 189, 248, 0.14)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      const projected = nodes.map((node) => project(node.lat, node.lon, rot, cx, cy, radius * 0.98));
      for (const link of links) {
        const a = projected[link.a];
        const b = projected[link.b];
        if (a.z < 0 || b.z < 0) continue;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2 - 8;
        ctx.quadraticCurveTo(mx, my, b.x, b.y);
        ctx.strokeStyle = `rgba(16, 185, 129, ${0.18 + Math.min(a.z, b.z) * 0.35})`;
        ctx.lineWidth = 1;
        ctx.stroke();

        if (!reduce) {
          const travel = (t * 0.35 + link.a * 0.17) % 1;
          const px = (1 - travel) * (1 - travel) * a.x + 2 * (1 - travel) * travel * mx + travel * travel * b.x;
          const py = (1 - travel) * (1 - travel) * a.y + 2 * (1 - travel) * travel * my + travel * travel * b.y;
          ctx.fillStyle = "rgba(125, 211, 252, 0.9)";
          ctx.beginPath();
          ctx.arc(px, py, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      projected.forEach((point, index) => {
        if (point.z < 0.02) return;
        const hub = nodes[index].hub;
        ctx.fillStyle = hub ? "rgba(16, 185, 129, 0.95)" : "rgba(244, 244, 246, 0.8)";
        ctx.beginPath();
        ctx.arc(point.x, point.y, hub ? 2.6 : 1.5, 0, Math.PI * 2);
        ctx.fill();
      });

      const minna = projected[0];
      if (minna.z > 0) {
        ctx.strokeStyle = "rgba(16, 185, 129, 0.7)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(minna.x, minna.y, 7, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
      ctx.lineWidth = 1.2;
      ctx.stroke();

      const rings = [1.12, 1.28, 1.46];
      rings.forEach((scale, index) => {
        const pulse = reduce ? 0 : (Math.sin(t * 1.1 + index) + 1) / 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, radius * scale, radius * scale * 0.34, -0.35, 0, Math.PI * 2);
        ctx.strokeStyle = index === 1 ? `rgba(16, 185, 129, ${0.22 + pulse * 0.28})` : `rgba(56, 189, 248, ${0.16 + pulse * 0.2})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      });

      if (minna.z > 0.15 && width >= 720) {
        ctx.font = "500 11px ui-monospace, monospace";
        ctx.fillStyle = "rgba(170, 173, 176, 0.9)";
        ctx.fillText("MINNA LINK", minna.x + 12, minna.y - 10);
      }

      const horizon = ctx.createLinearGradient(0, height * 0.7, 0, height);
      horizon.addColorStop(0, "rgba(2, 2, 2, 0)");
      horizon.addColorStop(1, "rgba(2, 2, 2, 0.9)");
      ctx.fillStyle = horizon;
      ctx.fillRect(0, height * 0.7, width, height * 0.3);
    };

    const tick = (time: number) => {
      if (!running) return;
      eased.x += (pointer.x - eased.x) * 0.045;
      eased.y += (pointer.y - eased.y) * 0.045;
      draw(time);
      frame = window.requestAnimationFrame(tick);
    };

    resize();
    draw(0);
    window.addEventListener("resize", resize);
    if (!reduce) {
      window.addEventListener("pointermove", onPointer);
      window.addEventListener("scroll", onScroll, { passive: true });
      frame = window.requestAnimationFrame(tick);
    }

    return () => {
      running = false;
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  return <canvas ref={ref} className="orbit-canvas" aria-hidden="true" />;
}
