export type OrbState = 'idle' | 'thinking' | 'responding' | 'active' | 'error';

export interface OrbSceneOptions {
  /** Particle/glow tint. Defaults to #7df9ff. */
  color?: string;
  /** Number of orb particles. Defaults to 6000. */
  count?: number;
  /** Upper bound for device pixel ratio. Defaults to 1.75. */
  dprCap?: number;
  /** Animate continuously. When false a single frame is rendered. Defaults to true. */
  animate?: boolean;
}

export interface OrbSceneHandle {
  setState(state: OrbState): void;
  setLevel(value: number): void;
  resize(width: number, height: number): void;
  setRunning(running: boolean): void;
  renderOnce(): void;
  dispose(): void;
  readonly size: { width: number; height: number };
}

/** Returns null when WebGL contexts cannot be created. */
export function createOrbScene(
  canvas: HTMLCanvasElement,
  options?: OrbSceneOptions,
): OrbSceneHandle | null;
