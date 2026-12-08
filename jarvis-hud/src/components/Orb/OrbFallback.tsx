// CSS-only orb used when WebGL is unavailable or the user prefers reduced motion.
// Pure gradients + borders, no assets, no JavaScript animation.
export function OrbFallback() {
  return (
    <div className="jarvis-orb__fallback" aria-hidden="true">
      <span className="jarvis-orb__glow" />
      <span className="jarvis-orb__ring jarvis-orb__ring--a" />
      <span className="jarvis-orb__ring jarvis-orb__ring--b" />
      <span className="jarvis-orb__ticks" />
      <span className="jarvis-orb__core" />
    </div>
  );
}
