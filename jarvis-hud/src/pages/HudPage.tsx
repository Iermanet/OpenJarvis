import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Cpu,
  DoorOpen,
  Droplets,
  Fan,
  Lightbulb,
  Loader2,
  Lock,
  Pause,
  Play,
  Power,
  Send,
  Sparkles,
  Thermometer,
  Tv,
  Wind,
  X,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import { callHaService, fetchHaStates, type HaState } from '../lib/ha';
import { streamChat, type ChatRequest } from '../lib/sse';
import { useAppStore } from '../lib/store';
import { serializeToolCallArguments } from '../lib/tool-call';
import type { ToolCallInfo } from '../types';
import { JarvisOrb } from '../components/Orb/JarvisOrb';
import type { OrbState } from '../components/Orb/orbScene';

type AssistantState = 'idle' | 'thinking' | 'responding' | 'error';
type EntityKind = 'light' | 'climate' | 'vacuum' | 'tv' | 'gate';

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'streaming' | 'done' | 'error';
  toolCalls?: ToolCallInfo[];
  timestamp: number;
}

interface EntityRuntime {
  on: boolean | null;
  haState: string | null;
  pending: boolean;
  lastCommand: string | null;
  lastResult: 'idle' | 'sent' | 'failed';
}

interface EntityConfig {
  id: EntityKind;
  haEntityId: string;
  name: string;
  room: string;
  icon: typeof Lightbulb;
  onLabel: string;
  offLabel: string;
  onStatus: string;
  offStatus: string;
  onCommand: string;
  offCommand: string;
  frame: string;
  requiresConfirmation?: boolean;
}

interface SensorConfig {
  id: string;
  label: string;
  value: string;
  unit: string;
  icon: typeof Thermometer;
  tone: string;
}

// Script HA che cambia canale alla TV (allowlist backend).
const CHANNEL_SCRIPT = 'script.cambia_canale_sony';
// Cancello: solo con conferma esplicita dell'utente (backend non lo attua).
const GATE_ENTITY = 'cover.giardino_cancello_30';

function lightEntity(haEntityId: string, name: string, room: string): EntityConfig {
  return {
    id: 'light',
    haEntityId,
    name,
    room,
    icon: Lightbulb,
    onLabel: 'Accendi',
    offLabel: 'Spegni',
    onStatus: 'Accesa',
    offStatus: 'Spenta',
    onCommand: `Accendi ${name.toLowerCase()}.`,
    offCommand: `Spegni ${name.toLowerCase()}.`,
    frame: 'border-cyan-300/25 bg-cyan-400/10 text-cyan-300',
  };
}

function climateEntity(haEntityId: string, name: string, room: string): EntityConfig {
  return {
    id: 'climate',
    haEntityId,
    name,
    room,
    icon: Thermometer,
    onLabel: 'Accendi',
    offLabel: 'Spegni',
    onStatus: 'Acceso',
    offStatus: 'Spento',
    onCommand: `Accendi ${name.toLowerCase()}.`,
    offCommand: `Spegni ${name.toLowerCase()}.`,
    frame: 'border-sky-300/25 bg-sky-400/10 text-sky-300',
  };
}

const ENTITIES: EntityConfig[] = [
  lightEntity('light.faretti', 'Faretti', 'Casa'),
  lightEntity('light.lampadario', 'Lampadario', 'Casa'),
  lightEntity('light.lampadario_2', 'Lampadario 2', 'Casa'),
  lightEntity('light.shellyswitch25_e8db84a97b8e_channel_2', 'Luce canale 2', 'Casa'),
  lightEntity('light.cameretta', 'Luce cameretta', 'Cameretta'),
  lightEntity('light.camerona', 'Luce camerona', 'Camerona'),
  climateEntity('climate.clima_salotto', 'Clima salotto', 'Salotto'),
  climateEntity('climate.clima_cameretta', 'Clima cameretta', 'Cameretta'),
  climateEntity('climate.clima_camerona', 'Clima camerona', 'Camerona'),
  {
    id: 'vacuum',
    haEntityId: 'vacuum.scintilla',
    name: 'Scintilla',
    room: 'Dock',
    icon: Fan,
    onLabel: 'Avvia',
    offLabel: 'Alla base',
    onStatus: 'In funzione',
    offStatus: 'A riposo',
    onCommand: "Avvia l'aspirapolvere.",
    offCommand: "Metti in pausa l'aspirapolvere.",
    frame: 'border-violet-300/25 bg-violet-400/10 text-violet-300',
  },
  {
    id: 'tv',
    haEntityId: 'media_player.sony_tv',
    name: 'TV Sony',
    room: 'Soggiorno',
    icon: Tv,
    onLabel: 'Accendi',
    offLabel: 'Spegni',
    onStatus: 'Accesa',
    offStatus: 'Spenta',
    onCommand: 'Accendi la TV.',
    offCommand: 'Spegni la TV.',
    frame: 'border-emerald-300/25 bg-emerald-400/10 text-emerald-300',
  },
  {
    id: 'gate',
    haEntityId: GATE_ENTITY,
    name: 'Cancello',
    room: 'Giardino',
    icon: DoorOpen,
    onLabel: 'Apri',
    offLabel: 'Chiudi',
    onStatus: 'Aperto',
    offStatus: 'Chiuso',
    onCommand: 'Apri il cancello.',
    offCommand: 'Chiudi il cancello.',
    frame: 'border-amber-300/30 bg-amber-400/10 text-amber-300',
    requiresConfirmation: true,
  },
];

const SENSORS: SensorConfig[] = [
  { id: 'temp', label: 'Temperatura', value: '21.4', unit: '°C', icon: Thermometer, tone: 'text-cyan-300' },
  { id: 'humidity', label: 'Umidità', value: '46', unit: '%', icon: Droplets, tone: 'text-sky-300' },
  { id: 'air', label: 'Qualità aria', value: '32', unit: 'AQI', icon: Wind, tone: 'text-emerald-300' },
  { id: 'presence', label: 'Presenza', value: 'Rilevata', unit: '', icon: Activity, tone: 'text-amber-300' },
];

const PANEL =
  'relative flex min-h-0 flex-col overflow-hidden rounded-2xl border border-cyan-300/15 bg-[#07101c]/85 shadow-[0_0_50px_-20px_rgba(34,211,238,0.45)] backdrop-blur';

const HUD_CSS = `
  .deck-grid {
    background-image: linear-gradient(rgba(34, 211, 238, 0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(34, 211, 238, 0.08) 1px, transparent 1px);
    background-size: 48px 48px;
    -webkit-mask-image: radial-gradient(ellipse at center, #000 30%, transparent 78%);
    mask-image: radial-gradient(ellipse at center, #000 30%, transparent 78%);
    opacity: 0.6;
  }
  .deck-glow {
    background-image: radial-gradient(ellipse at 50% -10%, rgba(34, 211, 238, 0.18), transparent 55%), radial-gradient(ellipse at 90% 110%, rgba(139, 92, 246, 0.14), transparent 50%);
  }
  .deck-ticks {
    background: repeating-conic-gradient(from 0deg, rgba(34, 211, 238, 0.65) 0deg 0.5deg, transparent 0.5deg 6deg);
    -webkit-mask: radial-gradient(circle, transparent 58%, #000 59%, #000 62%, transparent 63%);
    mask: radial-gradient(circle, transparent 58%, #000 59%, #000 62%, transparent 63%);
  }
  .deck-scan {
    background: conic-gradient(from 0deg, transparent 0deg 300deg, rgba(34, 211, 238, 0.35) 330deg, transparent 360deg);
    -webkit-mask: radial-gradient(circle, transparent 54%, #000 55%);
    mask: radial-gradient(circle, transparent 54%, #000 55%);
    animation: deck-spin 9s linear infinite;
  }
  .deck-ring--slow { animation: deck-spin 26s linear infinite; }
  .deck-ring--reverse { animation: deck-spin 18s linear infinite reverse; }
  .deck-core {
    background: radial-gradient(circle at 35% 30%, #cffafe 0%, #67e8f9 18%, #22d3ee 45%, #0e7490 70%, #082f49 100%);
    box-shadow: 0 0 32px rgba(34, 211, 238, 0.55), 0 0 90px rgba(34, 211, 238, 0.22), inset 0 0 32px rgba(255, 255, 255, 0.18);
    animation: deck-core-breathe 3.6s ease-in-out infinite;
  }
  .deck-page[data-assistant='thinking'] .deck-core { animation-duration: 1.2s; }
  .deck-page[data-assistant='responding'] .deck-core { animation-duration: 1.6s; }
  .deck-page[data-assistant='thinking'] .deck-ring--slow { animation-duration: 9s; }
  .deck-page[data-assistant='responding'] .deck-ring--reverse { animation-duration: 7s; }
  .deck-page[data-assistant='error'] .deck-core {
    background: radial-gradient(circle at 35% 30%, #fee2e2 0%, #fca5a5 18%, #f87171 45%, #b91c1c 70%, #450a0a 100%);
    box-shadow: 0 0 32px rgba(248, 113, 113, 0.55), 0 0 90px rgba(248, 113, 113, 0.22), inset 0 0 32px rgba(255, 255, 255, 0.14);
  }
  @keyframes deck-spin { to { transform: rotate(360deg); } }
  @keyframes deck-core-breathe {
    0%, 100% { transform: scale(1); filter: brightness(1); }
    50% { transform: scale(1.05); filter: brightness(1.18); }
  }
  @media (prefers-reduced-motion: reduce) {
    .deck-ring--slow, .deck-ring--reverse, .deck-scan, .deck-core { animation: none !important; }
  }
`;

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatClock(date: Date): string {
  return date.toLocaleTimeString('it-IT', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatStamp(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('it-IT', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  });
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : 'Errore sconosciuto';
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object'
    && error !== null
    && 'name' in error
    && (error as { name?: unknown }).name === 'AbortError'
  );
}

function makeWelcomeEntry(): ChatEntry {
  return {
    id: 'hud-welcome',
    role: 'assistant',
    content: 'Nucleo operativo. In attesa di istruzioni.',
    status: 'done',
    timestamp: Date.now(),
  };
}

// Stato indicizzato per entity_id Home Assistant (più entità per tipo).
function makeInitialEntityState(): Record<string, EntityRuntime> {
  return Object.fromEntries(
    ENTITIES.map((entity) => [
      entity.haEntityId,
      { on: null, haState: null, pending: false, lastCommand: null, lastResult: 'idle' as const },
    ]),
  );
}

function entityStatus(entity: EntityConfig, runtime: EntityRuntime): string {
  if (runtime.on === null) return 'Stato non rilevato';
  return runtime.on ? entity.onStatus : entity.offStatus;
}

function deriveOn(kind: EntityKind, rawState: string | null): boolean | null {
  if (!rawState) return null;
  const state = rawState.toLowerCase();
  if (state === 'unavailable' || state === 'unknown') return null;

  switch (kind) {
    case 'light':
      return state === 'on';
    case 'climate':
      return state !== 'off';
    case 'vacuum':
      return state === 'cleaning' || state === 'on' || state === 'returning';
    case 'tv':
      return state !== 'off' && state !== 'standby';
    case 'gate':
      if (state === 'open' || state === 'opening') return true;
      if (state === 'closed' || state === 'closing') return false;
      return null;
    default:
      return null;
  }
}

function serviceFor(kind: EntityKind, nextOn: boolean): string | null {
  switch (kind) {
    case 'light':
      return nextOn ? 'light.turn_on' : 'light.turn_off';
    case 'climate':
      return nextOn ? 'climate.turn_on' : 'climate.turn_off';
    case 'vacuum':
      return nextOn ? 'vacuum.start' : 'vacuum.return_to_base';
    case 'tv':
      return nextOn ? 'media_player.turn_on' : 'media_player.turn_off';
    default:
      return null;
  }
}

function detectGateCommand(text: string): { isGate: boolean; nextOn: boolean | null } {
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const isGate = /\b(cancello|cancelletto|gate|serratura|sbarra)\b/.test(normalized);
  if (!isGate) return { isGate: false, nextOn: null };

  const opens = /\b(apri|aprire|apra|open|sblocca|unlock)\b/.test(normalized);
  const closes = /\b(chiudi|chiudere|chiuda|close|blocca|lock)\b/.test(normalized);

  if (opens && !closes) return { isGate: true, nextOn: true };
  if (closes && !opens) return { isGate: true, nextOn: false };
  return { isGate: true, nextOn: null };
}

export function HudPage() {
  const selectedModel = useAppStore((state) => state.selectedModel);
  const setCommandPaletteOpen = useAppStore((state) => state.setCommandPaletteOpen);

  const [messages, setMessages] = useState<ChatEntry[]>(() => [makeWelcomeEntry()]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [assistantState, setAssistantState] = useState<AssistantState>('idle');
  const [phase, setPhase] = useState('');
  const [activeTools, setActiveTools] = useState<ToolCallInfo[]>([]);
  const [entityState, setEntityState] = useState<Record<string, EntityRuntime>>(makeInitialEntityState);
  const [gatePending, setGatePending] = useState<{
    nextOn: boolean | null;
    command: string;
    direct: boolean;
  } | null>(null);
  const [clock, setClock] = useState(() => formatClock(new Date()));
  const [haStatus, setHaStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [haError, setHaError] = useState<string | null>(null);
  const [targetTemp, setTargetTemp] = useState(21);

  const messagesRef = useRef(messages);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(formatClock(new Date())), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const applyStates = useCallback((states: HaState[]) => {
    const byId = new Map<string, HaState>();
    for (const state of states) byId.set(state.entity_id, state);

    setEntityState((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const entity of ENTITIES) {
        const ha = byId.get(entity.haEntityId);
        if (!ha) continue;
        const on = deriveOn(entity.id, ha.state);
        const current = next[entity.haEntityId];
        if (current.on !== on || current.haState !== ha.state) {
          next[entity.haEntityId] = { ...current, on, haState: ha.state };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const refreshStates = useCallback(async () => {
    try {
      const states = await fetchHaStates();
      applyStates(states);
      setHaStatus('ready');
      setHaError(null);
    } catch (error) {
      setHaStatus('error');
      setHaError(errorMessage(error));
    }
  }, [applyStates]);

  useEffect(() => {
    void refreshStates();

    const interval = window.setInterval(() => {
      if (document.hidden) return;
      void refreshStates();
    }, 15000);

    const handleVisibility = () => {
      if (!document.hidden) void refreshStates();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshStates]);

  const updateAssistant = useCallback((id: string, patch: Partial<ChatEntry>) => {
    setMessages((prev) => prev.map((message) => (
      message.id === id ? { ...message, ...patch } : message
    )));
  }, []);

  const sendToAssistant = useCallback(async (raw: string): Promise<boolean> => {
    const text = raw.trim();
    if (!text || busyRef.current) return false;

    if (!selectedModel) {
      setMessages((prev) => [
        ...prev,
        {
          id: createId(),
          role: 'assistant',
          content: 'Nessun modello selezionato. Apri la palette comandi (Ctrl/⌘ + K) e scegli un modello per attivare il nucleo.',
          status: 'error',
          timestamp: Date.now(),
        },
      ]);
      setAssistantState('error');
      setPhase('Modello non selezionato');
      return false;
    }

    busyRef.current = true;
    setBusy(true);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const userEntry: ChatEntry = {
      id: createId(),
      role: 'user',
      content: text,
      status: 'done',
      timestamp: Date.now(),
    };
    const assistantId = createId();
    const priorMessages = messagesRef.current;
    const tools: ToolCallInfo[] = [];

    setMessages((prev) => [
      ...prev,
      userEntry,
      {
        id: assistantId,
        role: 'assistant',
        content: '',
        status: 'streaming',
        toolCalls: [],
        timestamp: Date.now(),
      },
    ]);
    setAssistantState('thinking');
    setPhase('Analisi del comando');
    setActiveTools([]);

    const history = [...priorMessages, userEntry]
      .filter((message) => message.id !== 'hud-welcome' && message.content.trim().length > 0)
      .map((message) => ({ role: message.role, content: message.content }));

    const payload: ChatRequest = {
      model: selectedModel,
      messages: history,
      stream: true,
      temperature: 0.2,
      max_tokens: 800,
    };

    let accumulated = '';
    let failed = false;

    const finalizeTools = (): ToolCallInfo[] | undefined => {
      for (const tool of tools) {
        if (tool.status === 'running') tool.status = 'error';
      }
      return tools.length > 0 ? [...tools] : undefined;
    };

    try {
      for await (const event of streamChat(payload, controller.signal)) {
        if (event.event === 'agent_turn_start') {
          setPhase('Pianificazione');
        } else if (event.event === 'inference_start') {
          setPhase('Inferenza');
        } else if (event.event === 'tool_call_start') {
          try {
            const data = JSON.parse(event.data);
            const tool: ToolCallInfo = {
              id: createId(),
              tool: String(data.tool ?? 'tool'),
              arguments: serializeToolCallArguments(data.arguments),
              status: 'running',
            };
            tools.push(tool);
            setActiveTools([...tools]);
            setPhase(`Esecuzione ${tool.tool}`);
            setAssistantState('thinking');
            updateAssistant(assistantId, { toolCalls: [...tools] });
          } catch {}
        } else if (event.event === 'tool_call_end') {
          try {
            const data = JSON.parse(event.data);
            const tool = [...tools].reverse().find(
              (candidate) => candidate.tool === data.tool && candidate.status === 'running',
            );
            if (tool) {
              tool.status = data.success ? 'success' : 'error';
              tool.latency = typeof data.latency === 'number' ? data.latency : undefined;
              tool.result = typeof data.result === 'string' ? data.result : undefined;
            }
            setActiveTools([...tools]);
            setPhase('Composizione risposta');
            updateAssistant(assistantId, { toolCalls: [...tools] });
          } catch {}
        } else {
          try {
            const data = JSON.parse(event.data);
            const delta = data?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta) {
              accumulated += delta;
              setAssistantState('responding');
              setPhase('Trasmissione risposta');
              updateAssistant(assistantId, { content: accumulated });
            }
            if (data?.choices?.[0]?.finish_reason === 'stop') break;
          } catch {}
        }
      }

      if (!accumulated) failed = true;
      updateAssistant(assistantId, {
        content: accumulated || 'Nessuna risposta ricevuta dal nucleo.',
        status: accumulated ? 'done' : 'error',
        toolCalls: finalizeTools(),
      });
    } catch (error) {
      if (isAbortError(error)) {
        updateAssistant(assistantId, {
          content: accumulated || 'Trasmissione interrotta.',
          status: accumulated ? 'done' : 'error',
          toolCalls: finalizeTools(),
        });
      } else {
        failed = true;
        const detail = errorMessage(error);
        updateAssistant(assistantId, {
          content: accumulated
            ? `${accumulated}\n\nErrore: ${detail}`
            : `Errore di comunicazione con il nucleo: ${detail}`,
          status: 'error',
          toolCalls: finalizeTools(),
        });
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
      setActiveTools([]);
      setPhase(failed ? 'Anomalia di comunicazione' : '');
      setAssistantState(failed ? 'error' : 'idle');
      abortRef.current = null;
    }

    return !failed;
  }, [selectedModel, updateAssistant]);

  const submitInput = useCallback(() => {
    const text = input.trim();
    if (!text || busyRef.current) return;

    if (!selectedModel) {
      setInput('');
      void sendToAssistant(text);
      return;
    }

    const gate = detectGateCommand(text);
    if (gate.isGate) {
      setGatePending({ command: text, nextOn: gate.nextOn, direct: true });
      return;
    }

    setInput('');
    void sendToAssistant(text);
  }, [input, selectedModel, sendToAssistant]);

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const markEntity = useCallback((id: string, patch: Partial<EntityRuntime>) => {
    setEntityState((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }, []);

  const runEntityCommand = useCallback(async (entity: EntityConfig, nextOn: boolean) => {
    if (entity.id === 'gate') return;
    const service = serviceFor(entity.id, nextOn);
    if (!service) return;
    const key = entity.haEntityId;

    markEntity(key, { pending: true, lastCommand: service, lastResult: 'idle' });

    try {
      await callHaService(key, service);
      markEntity(key, { on: nextOn, pending: false, lastCommand: service, lastResult: 'sent' });
      void refreshStates();
    } catch {
      markEntity(key, { pending: false, lastCommand: service, lastResult: 'failed' });
    }
  }, [markEntity, refreshStates]);

  const setClimateTemperature = useCallback(async (entity: EntityConfig, temperature: number) => {
    const key = entity.haEntityId;
    const label = `climate.set_temperature ${temperature}°C`;

    markEntity(key, { pending: true, lastCommand: label, lastResult: 'idle' });

    try {
      await callHaService(key, 'climate.set_temperature', { temperature });
      markEntity(key, { pending: false, lastCommand: label, lastResult: 'sent' });
      void refreshStates();
    } catch {
      markEntity(key, { pending: false, lastCommand: label, lastResult: 'failed' });
    }
  }, [markEntity, refreshStates]);

  const changeChannel = useCallback(async (entity: EntityConfig) => {
    const key = entity.haEntityId;
    const label = `script.turn_on (${CHANNEL_SCRIPT})`;
    markEntity(key, { pending: true, lastCommand: label, lastResult: 'idle' });

    try {
      await callHaService(CHANNEL_SCRIPT, 'script.turn_on');
      markEntity(key, { pending: false, lastCommand: label, lastResult: 'sent' });
      void refreshStates();
    } catch {
      markEntity(key, { pending: false, lastCommand: label, lastResult: 'failed' });
    }
  }, [markEntity, refreshStates]);

  const requestGateAction = useCallback((nextOn: boolean) => {
    if (busyRef.current) return;
    const gate = ENTITIES.find((entity) => entity.id === 'gate');
    if (!gate) return;
    setGatePending({
      nextOn,
      command: nextOn ? gate.onCommand : gate.offCommand,
      direct: false,
    });
  }, []);

  const confirmGateAction = useCallback(async () => {
    const pending = gatePending;
    if (!pending) return;
    setGatePending(null);
    setInput('');

    const ok = await sendToAssistant(pending.command);

    setEntityState((prev) => ({
      ...prev,
      [GATE_ENTITY]: {
        ...prev[GATE_ENTITY],
        lastCommand: pending.command,
        lastResult: ok ? 'sent' : 'failed',
      },
    }));
  }, [gatePending, sendToAssistant]);

  const statusLabel = assistantState === 'thinking'
    ? 'Elaborazione'
    : assistantState === 'responding'
      ? 'Risposta'
      : assistantState === 'error'
        ? 'Anomalia'
        : 'In ascolto';

  const orbState: OrbState = assistantState;

  return (
    <div
      className="deck-page relative flex h-full flex-col overflow-hidden bg-[#04070d] text-slate-100"
      data-assistant={assistantState}
    >
      <style>{HUD_CSS}</style>
      <div className="deck-glow pointer-events-none absolute inset-0" aria-hidden="true" />
      <div className="deck-grid pointer-events-none absolute inset-0" aria-hidden="true" />

      <div className="relative z-10 flex h-full min-h-0 flex-col">
        <header className="shrink-0 border-b border-cyan-300/10 bg-[#04070d]/70 backdrop-blur">
          <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center gap-3 px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="relative grid h-9 w-9 place-items-center rounded-full border border-cyan-300/30" aria-hidden="true">
                <span className="deck-ring--slow absolute inset-1 rounded-full border border-dashed border-cyan-300/40" />
                <span className="h-2 w-2 rounded-full bg-cyan-300 shadow-[0_0_10px_#22d3ee]" />
              </div>
              <div>
                <p className="font-mono text-[9px] uppercase tracking-[0.38em] text-cyan-300/80">OpenJarvis</p>
                <h1 className="font-mono text-sm font-semibold tracking-[0.18em] text-slate-100">COMMAND DECK</h1>
              </div>
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <StatusPill state={assistantState} />
              <div className="flex items-center gap-2 rounded-md border border-cyan-300/15 bg-[#07101c] px-2.5 py-1.5 font-mono text-[10px] text-slate-300">
                <Cpu size={12} className="text-cyan-300" aria-hidden="true" />
                <span className="max-w-[160px] truncate" title={selectedModel || 'Nessun modello selezionato'}>
                  {selectedModel || 'Nessun modello'}
                </span>
                {!selectedModel && (
                  <button
                    type="button"
                    onClick={() => setCommandPaletteOpen(true)}
                    className="text-cyan-300 underline underline-offset-2 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70"
                  >
                    Seleziona
                  </button>
                )}
              </div>
              <div
                role="timer"
                className="rounded-md border border-cyan-300/15 bg-[#07101c] px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-cyan-200"
                aria-label={`Ora locale ${clock}`}
              >
                {clock}
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto grid w-full max-w-[1600px] flex-1 min-h-0 auto-rows-max gap-4 overflow-y-auto p-4 xl:auto-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.85fr)_minmax(0,1fr)] xl:overflow-hidden">
          <section
            aria-label="Pannello comunicazioni"
            aria-busy={busy}
            className={`${PANEL} order-2 h-[70vh] min-h-[440px] xl:order-1 xl:h-auto xl:min-h-0`}
          >
            <PanelHeader icon={Sparkles} title="COMUNICAZIONE" subtitle="Canale assistente" />
            <div
              ref={logRef}
              role="log"
              aria-live="polite"
              aria-relevant="additions text"
              className="flex-1 min-h-0 space-y-3 overflow-y-auto px-3 py-3"
            >
              {messages.map((entry) => (
                <ChatMessageRow key={entry.id} entry={entry} />
              ))}
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                submitInput();
              }}
              className="shrink-0 border-t border-cyan-300/10 p-3"
            >
              <label htmlFor="hud-command" className="sr-only">Comando per l&apos;assistente</label>
              <div className="flex items-end gap-2">
                <textarea
                  id="hud-command"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      submitInput();
                    }
                  }}
                  rows={2}
                  disabled={busy}
                  autoComplete="off"
                  placeholder={selectedModel ? 'Trasmetti un comando…' : 'Seleziona un modello per iniziare…'}
                  className="min-h-[52px] flex-1 resize-none rounded-lg border border-cyan-300/15 bg-[#03080f] px-3 py-2 text-[13px] leading-relaxed text-slate-100 placeholder:text-slate-400 focus-visible:border-cyan-300/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/50 disabled:cursor-not-allowed disabled:opacity-60"
                />
                {busy ? (
                  <button
                    type="button"
                    onClick={stopStreaming}
                    aria-label="Interrompi risposta"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-rose-400/40 bg-rose-500/15 text-rose-200 transition-colors hover:bg-rose-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/70"
                  >
                    <X size={17} aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!input.trim() || !selectedModel}
                    aria-label="Invia comando"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-cyan-300/40 bg-cyan-400/15 text-cyan-100 transition-colors hover:bg-cyan-400/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Send size={17} aria-hidden="true" />
                  </button>
                )}
              </div>
              <p className="mt-2 font-mono text-[9px] uppercase tracking-wider text-slate-400">
                Enter invia · Shift+Enter nuova riga
              </p>
            </form>
          </section>

          <section
            aria-label="Nucleo dell'assistente"
            className={`${PANEL} order-1 min-h-[400px] items-center xl:order-2 xl:min-h-0`}
          >
            <div className="flex w-full items-center justify-between border-b border-cyan-300/10 px-3 py-2.5">
              <div className="flex items-center gap-2">
                <Sparkles size={13} className="text-cyan-300" aria-hidden="true" />
                <h2 className="font-mono text-[10px] uppercase tracking-[0.3em] text-slate-200">Nucleo operativo</h2>
              </div>
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300 motion-reduce:animate-none" aria-hidden="true" />
            </div>

            <div className="relative flex min-h-[300px] w-full flex-1 items-center justify-center px-4 py-8">
              <div className="flex w-full max-w-[320px] flex-col items-center gap-5">
                <div className="relative aspect-square w-full max-w-[300px]">
                  <JarvisOrb
                    state={orbState}
                    variant="core"
                    className="absolute inset-0 h-full w-full rounded-full ring-1 ring-cyan-300/25 shadow-[0_0_70px_-18px_#7df9ff]"
                    label={`Nucleo JARVIS — ${statusLabel}`}
                  />
                </div>

                <div className="text-center">
                  <p className="text-lg font-semibold text-white">{statusLabel}</p>
                  <p className="mt-1 max-w-[220px] text-xs text-cyan-100/70">
                    {phase || (assistantState === 'idle' ? 'Sistemi nominali' : 'Attendere…')}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid w-full grid-cols-3 gap-2 border-t border-cyan-300/10 p-3">
              <CoreStat label="Modello" value={selectedModel || '—'} />
              <CoreStat label="Tool" value={String(activeTools.length)} />
              <CoreStat label="Stato" value={statusLabel} />
            </div>
          </section>

          <section
            aria-label="Entità casa"
            className={`${PANEL} order-3 xl:order-3 xl:min-h-0`}
          >
            <PanelHeader icon={DoorOpen} title="ENTITÀ CASA" subtitle="Dispositivi e sensori" />
            <div className="flex-1 space-y-4 overflow-y-auto p-3">
              {haStatus === 'loading' && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center gap-2 rounded-lg border border-cyan-300/20 bg-cyan-400/5 px-2.5 py-1.5 font-mono text-[10px] text-cyan-200"
                >
                  <Loader2 size={11} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  Lettura stati Home Assistant…
                </div>
              )}
              {haStatus === 'error' && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-1.5 text-[10px] leading-relaxed text-rose-200"
                >
                  <AlertTriangle size={11} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1">Home Assistant non raggiungibile: {haError}</span>
                  <button
                    type="button"
                    onClick={() => void refreshStates()}
                    className="shrink-0 underline underline-offset-2 hover:text-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/70"
                  >
                    Riprova
                  </button>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                {ENTITIES.map((entity) => (
                  <EntityCard
                    key={entity.haEntityId}
                    entity={entity}
                    runtime={entityState[entity.haEntityId]}
                    busy={busy}
                    targetTemp={targetTemp}
                    onChangeTargetTemp={setTargetTemp}
                    onSetTemperature={() => void setClimateTemperature(entity, targetTemp)}
                    onChangeChannel={() => void changeChannel(entity)}
                    onAction={runEntityCommand}
                    onGate={requestGateAction}
                  />
                ))}
              </div>

              <div>
                <div className="mb-2 flex items-center gap-2">
                  <Lock size={12} className="text-slate-400" aria-hidden="true" />
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.25em] text-slate-300">Sensori · sola lettura</h3>
                </div>
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Sensori in sola lettura">
                  {SENSORS.map((sensor) => (
                    <SensorCard key={sensor.id} sensor={sensor} />
                  ))}
                </div>
                <p className="mt-2 text-[10px] leading-relaxed text-slate-400">
                  Valori di anteprima locali; i sensori sono in sola lettura.
                </p>
              </div>

              <p className="text-[10px] leading-relaxed text-slate-400">
                Gli stati dei dispositivi sono letti da Home Assistant ogni 15 secondi, con pausa quando la pagina è in
                background. Il cancello è in sola lettura e richiede il dialogo di conferma per qualsiasi comando.
              </p>
            </div>
          </section>
        </main>
      </div>

      <Dialog
        open={gatePending !== null}
        onOpenChange={(open) => {
          if (!open) setGatePending(null);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="border border-amber-300/30 bg-[#07101c] text-slate-100 shadow-[0_0_60px_-20px_rgba(245,165,36,0.55)]"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base text-amber-100">
              <AlertTriangle size={18} className="text-amber-300" aria-hidden="true" />
              Conferma comando cancello
            </DialogTitle>
            <DialogDescription className="text-sm leading-relaxed text-slate-300">
              Il messaggio riguarda il cancello principale e può muoverlo. Conferma esplicitamente per inviare al
              backend il comando{' '}
              <span className="font-mono text-amber-200">{gatePending?.command}</span>.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setGatePending(null)}
              className="inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-400/20 bg-slate-400/5 px-3 font-mono text-[10px] uppercase tracking-wider text-slate-300 transition-colors hover:bg-slate-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300/60"
            >
              Annulla
            </button>
            <button
              type="button"
              onClick={() => void confirmGateAction()}
              className="inline-flex min-h-9 items-center justify-center rounded-lg border border-amber-300/40 bg-amber-400/15 px-3 font-mono text-[10px] uppercase tracking-wider text-amber-100 transition-colors hover:bg-amber-400/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70"
            >
              Conferma e invia
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PanelHeader({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: typeof Sparkles;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-cyan-300/10 px-3 py-2.5">
      <Icon size={13} className="text-cyan-300" aria-hidden="true" />
      <div className="min-w-0">
        <h2 className="truncate font-mono text-[10px] uppercase tracking-[0.28em] text-slate-200">{title}</h2>
        <p className="truncate text-[10px] text-slate-400">{subtitle}</p>
      </div>
    </div>
  );
}

function StatusPill({ state }: { state: AssistantState }) {
  const config: Record<AssistantState, { label: string; classes: string; dot: string }> = {
    idle: {
      label: 'Nucleo pronto',
      classes: 'border-emerald-300/30 bg-emerald-400/10 text-emerald-200',
      dot: 'bg-emerald-300',
    },
    thinking: {
      label: 'Elaborazione',
      classes: 'border-cyan-300/30 bg-cyan-400/10 text-cyan-200',
      dot: 'bg-cyan-300 animate-pulse motion-reduce:animate-none',
    },
    responding: {
      label: 'Trasmissione',
      classes: 'border-cyan-300/30 bg-cyan-400/10 text-cyan-200',
      dot: 'bg-cyan-300 animate-pulse motion-reduce:animate-none',
    },
    error: {
      label: 'Anomalia',
      classes: 'border-rose-300/30 bg-rose-400/10 text-rose-200',
      dot: 'bg-rose-300',
    },
  };
  const current = config[state];

  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider ${current.classes}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${current.dot}`} aria-hidden="true" />
      {current.label}
    </span>
  );
}

function ChatMessageRow({ entry }: { entry: ChatEntry }) {
  const isUser = entry.role === 'user';
  const isError = entry.status === 'error';

  return (
    <article className={isUser ? 'flex justify-end' : 'flex justify-start'}>
      <div
        className={`max-w-[88%] rounded-xl border px-3 py-2 ${
          isUser
            ? 'border-cyan-300/25 bg-cyan-400/10'
            : isError
              ? 'border-rose-400/25 bg-rose-400/10'
              : 'border-slate-400/10 bg-[#0a1421]'
        }`}
      >
        <div className="mb-1 flex items-center gap-2 font-mono text-[9px] uppercase tracking-wider">
          <span className={isUser ? 'text-cyan-200' : isError ? 'text-rose-200' : 'text-slate-400'}>
            {isUser ? 'Tu' : 'Nucleo'}
          </span>
          <span className="text-slate-400">{formatStamp(entry.timestamp)}</span>
          {entry.status === 'streaming' && (
            <Loader2 size={10} className="animate-spin text-cyan-300 motion-reduce:animate-none" aria-hidden="true" />
          )}
        </div>

        {entry.content ? (
          <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-100">{entry.content}</p>
        ) : entry.status === 'streaming' ? (
          <p className="flex items-center gap-1.5 py-0.5 text-xs text-slate-400">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300 motion-reduce:animate-none" aria-hidden="true" />
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300/70 motion-reduce:animate-none [animation-delay:120ms]" aria-hidden="true" />
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300/40 motion-reduce:animate-none [animation-delay:240ms]" aria-hidden="true" />
            <span className="sr-only">Il nucleo sta elaborando</span>
          </p>
        ) : null}

        {entry.toolCalls && entry.toolCalls.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Strumenti usati">
            {entry.toolCalls.map((tool) => (
              <li
                key={tool.id}
                className="inline-flex items-center gap-1 rounded-full border border-slate-400/15 bg-slate-400/5 px-2 py-0.5 font-mono text-[9px] text-slate-300"
                title={tool.arguments}
              >
                {tool.status === 'running' ? (
                  <Loader2 size={9} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : tool.status === 'success' ? (
                  <Check size={9} className="text-emerald-300" aria-hidden="true" />
                ) : (
                  <X size={9} className="text-rose-300" aria-hidden="true" />
                )}
                {tool.tool}
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

function EntityCard({
  entity,
  runtime,
  busy,
  targetTemp,
  onChangeTargetTemp,
  onSetTemperature,
  onChangeChannel,
  onAction,
  onGate,
}: {
  entity: EntityConfig;
  runtime: EntityRuntime;
  busy: boolean;
  targetTemp: number;
  onChangeTargetTemp: (value: number) => void;
  onSetTemperature: () => void;
  onChangeChannel: () => void;
  onAction: (entity: EntityConfig, nextOn: boolean) => void;
  onGate: (nextOn: boolean) => void;
}) {
  const Icon = entity.icon;
  const status = runtime.pending ? 'Invio…' : entityStatus(entity, runtime);
  const statusDot = runtime.pending
    ? 'bg-cyan-300 animate-pulse motion-reduce:animate-none'
    : runtime.on === null
      ? 'bg-amber-300'
      : runtime.on
        ? 'bg-emerald-300'
        : 'bg-slate-400';
  const disabled = busy || runtime.pending;

  const run = (nextOn: boolean) => {
    if (entity.requiresConfirmation) {
      onGate(nextOn);
    } else {
      onAction(entity, nextOn);
    }
  };

  const step = (delta: number) => {
    onChangeTargetTemp(Math.min(30, Math.max(16, targetTemp + delta)));
  };

  return (
    <article
      aria-label={`${entity.name}, ${entity.room}, ${status}`}
      className="rounded-xl border border-slate-400/10 bg-[#0a1421]/80 p-3"
    >
      <div className="flex items-start gap-2.5">
        <div className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border ${entity.frame}`} aria-hidden="true">
          <Icon size={16} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-medium text-slate-100">{entity.name}</h3>
            <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-400/15 bg-slate-400/5 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-slate-300">
              <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} aria-hidden="true" />
              {status}
            </span>
          </div>
          <p className="truncate text-[11px] text-slate-400">{entity.room}</p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => run(true)}
          disabled={disabled}
          aria-label={`${entity.onLabel} ${entity.name}`}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-cyan-300/30 bg-cyan-400/15 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-cyan-100 transition-colors hover:bg-cyan-400/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {entity.id === 'vacuum' ? <Play size={11} aria-hidden="true" /> : <Power size={11} aria-hidden="true" />}
          {entity.onLabel}
        </button>
        <button
          type="button"
          onClick={() => run(false)}
          disabled={disabled}
          aria-label={`${entity.offLabel} ${entity.name}`}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-slate-400/15 bg-slate-400/5 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-300 transition-colors hover:bg-slate-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300/60 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {entity.id === 'vacuum' ? <Pause size={11} aria-hidden="true" /> : <Power size={11} aria-hidden="true" />}
          {entity.offLabel}
        </button>
        {entity.id === 'tv' && (
          <button
            type="button"
            onClick={onChangeChannel}
            disabled={disabled}
            aria-label={`Cambia canale ${entity.name}`}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-emerald-300/25 bg-emerald-400/10 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-emerald-100 transition-colors hover:bg-emerald-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Sparkles size={11} aria-hidden="true" />
            Canale
          </button>
        )}
        {entity.requiresConfirmation && (
          <span className="inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-amber-300/90">
            <AlertTriangle size={10} aria-hidden="true" />
            Conferma
          </span>
        )}
      </div>

      {entity.id === 'climate' && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Thermometer size={12} className="text-sky-300" aria-hidden="true" />
          <span className="font-mono text-[9px] uppercase tracking-wider text-slate-400">Target</span>
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={disabled}
            aria-label="Riduci temperatura"
            className="grid h-6 w-6 place-items-center rounded-md border border-slate-400/15 bg-slate-400/5 font-mono text-[12px] text-slate-300 transition-colors hover:bg-slate-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            −
          </button>
          <span className="min-w-[44px] text-center font-mono text-[11px] tabular-nums text-slate-100">{targetTemp}°C</span>
          <button
            type="button"
            onClick={() => step(1)}
            disabled={disabled}
            aria-label="Aumenta temperatura"
            className="grid h-6 w-6 place-items-center rounded-md border border-slate-400/15 bg-slate-400/5 font-mono text-[12px] text-slate-300 transition-colors hover:bg-slate-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            +
          </button>
          <button
            type="button"
            onClick={onSetTemperature}
            disabled={disabled}
            aria-label={`Imposta ${targetTemp} gradi`}
            className="inline-flex min-h-6 items-center rounded-md border border-sky-300/25 bg-sky-400/10 px-2 font-mono text-[9px] uppercase tracking-wider text-sky-100 transition-colors hover:bg-sky-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Imposta
          </button>
        </div>
      )}

      {runtime.lastCommand && (
        <p className="mt-2 truncate font-mono text-[9px] text-slate-400" title={runtime.lastCommand}>
          {runtime.lastResult === 'sent' ? 'Inviato' : runtime.lastResult === 'failed' ? 'Non inviato' : 'In coda'}
          {': '}
          {runtime.lastCommand}
        </p>
      )}
    </article>
  );
}

function SensorCard({ sensor }: { sensor: SensorConfig }) {
  const Icon = sensor.icon;
  return (
    <article
      className="rounded-xl border border-slate-400/10 bg-[#0a1421]/70 p-2.5"
      aria-label={`${sensor.label}: ${sensor.value}${sensor.unit}, sola lettura`}
    >
      <div className="flex items-center gap-1.5">
        <Icon size={12} className={sensor.tone} aria-hidden="true" />
        <span className="text-[10px] uppercase tracking-wider text-slate-400">{sensor.label}</span>
      </div>
      <p className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-slate-100">
        {sensor.value}
        {sensor.unit && <span className="ml-1 text-[10px] font-normal text-slate-400">{sensor.unit}</span>}
      </p>
    </article>
  );
}

function CoreStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 text-center">
      <p className="font-mono text-[8px] uppercase tracking-[0.25em] text-slate-400">{label}</p>
      <p className="mt-1 truncate font-mono text-[10px] text-cyan-100" title={value}>{value}</p>
    </div>
  );
}
