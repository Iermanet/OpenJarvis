import { useEffect, useRef, useState } from 'react';
import { createOrbScene, type OrbSceneHandle, type OrbState } from './orbScene';
import { OrbFallback } from './OrbFallback';
import './orb.css';

export type JarvisOrbState = OrbState;

export interface JarvisOrbProps {
  /** Drives the orb animation. Defaults to idle. */
  state?: JarvisOrbState;
  /** `dock` = compact floating badge, `core` = large HUD nucleus. */
  variant?: 'dock' | 'core';
  className?: string;
  /** When provided the orb becomes an accessible labelled image. */
  label?: string;
}

function webglSupported(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext
      && (canvas.getContext('webgl2') || canvas.getContext('webgl')),
    );
  } catch {
    return false;
  }
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  return reduced;
}

export function JarvisOrb({
  state = 'idle',
  variant = 'dock',
  className = '',
  label,
}: JarvisOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const handleRef = useRef<OrbSceneHandle | null>(null);
  const stateRef = useRef<JarvisOrbState>(state);
  const visibleRef = useRef(true);
  const [fallback, setFallback] = useState(false);
  const reduced = usePrefersReducedMotion();
  const use2d = fallback || reduced;

  useEffect(() => {
    stateRef.current = state;
    handleRef.current?.setState(state);
  }, [state]);

  useEffect(() => {
    if (reduced || fallback) return;
    if (!webglSupported()) {
      setFallback(true);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handle = createOrbScene(canvas, {});
    if (!handle) {
      setFallback(true);
      return;
    }
    handleRef.current = handle;
    handle.setState(stateRef.current);

    const applyRunning = () => {
      handle.setRunning(visibleRef.current && !document.hidden);
    };

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) handle.resize(Math.round(rect.width), Math.round(rect.height));
    });
    ro.observe(canvas);

    const rect = canvas.getBoundingClientRect();
    if (rect.width && rect.height) handle.resize(Math.round(rect.width), Math.round(rect.height));

    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
        visibleRef.current = entries[0]?.isIntersecting ?? true;
        applyRunning();
      })
      : null;
    io?.observe(canvas);

    document.addEventListener('visibilitychange', applyRunning);

    const onContextLost = (event: Event) => {
      event.preventDefault();
      setFallback(true);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    applyRunning();

    return () => {
      ro.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', applyRunning);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      handle.dispose();
      if (handleRef.current === handle) handleRef.current = null;
    };
  }, [reduced, fallback]);

  return (
    <div
      className={`jarvis-orb jarvis-orb--${variant} ${className}`.trim()}
      data-state={state}
      data-orb-2d={use2d ? 'true' : 'false'}
      role={label ? 'img' : undefined}
      aria-label={label ? `${label} — ${state}` : undefined}
      aria-hidden={label ? undefined : true}
    >
      {!use2d && <canvas ref={canvasRef} className="jarvis-orb__canvas" />}
      {use2d && <OrbFallback />}
    </div>
  );
}
