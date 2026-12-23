"use client";

import { useEffect, useRef } from "react";

type Star = {
  x: number;
  y: number;
  size: number;
  alpha: number;
  speed: number;
  drift: number;
  phase: number;
  cool: boolean;
};

export function Starfield() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let width = 0;
    let height = 0;
    let frame = 0;
    let running = true;
    const stars: Star[] = Array.from({ length: 128 }, (_, index) => ({
      x: Math.random(),
      y: Math.random(),
      size: 0.6 + (index % 5) * 0.22,
      alpha: 0.28 + (index % 7) * 0.08,
      speed: 0.012 + (index % 6) * 0.004,
      drift: 0.006 + (index % 4) * 0.003,
      phase: index * 0.7,
      cool: index % 3 === 0,
    }));

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const draw = (now: number) => {
      ctx.clearRect(0, 0, width, height);
      const t = now / 1000;
      for (const star of stars) {
        if (!reduce) {
          star.x += star.drift * 0.016;
          star.y += star.speed * 0.016;
          if (star.x > 1.02) star.x = -0.02;
          if (star.y > 1.02) star.y = -0.02;
        }
        const twinkle = reduce ? 1 : 0.72 + Math.sin(t * 1.4 + star.phase) * 0.28;
        ctx.globalAlpha = Math.min(0.9, star.alpha * twinkle);
        ctx.fillStyle = star.cool ? "#d5dde6" : "#f4f4f0";
        const px = star.x * width;
        const py = star.y * height;
        ctx.fillRect(px, py, star.size, star.size);
      }
      ctx.globalAlpha = 1;
    };

    const tick = (now: number) => {
      if (!running) return;
      draw(now);
      if (!reduce) frame = requestAnimationFrame(tick);
    };

    const sync = () => {
      const hidden = document.hidden;
      if (hidden || reduce) {
        running = false;
        cancelAnimationFrame(frame);
        draw(performance.now());
        return;
      }
      if (!running) {
        running = true;
        frame = requestAnimationFrame(tick);
      }
    };

    draw(performance.now());
    if (!reduce) frame = requestAnimationFrame(tick);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", sync);

    return () => {
      running = false;
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  return <canvas ref={canvasRef} className="starfield" aria-hidden="true" />;
}
