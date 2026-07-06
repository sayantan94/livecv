"use client";

import { useState, useCallback, useRef, useEffect, useMemo, memo } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import {
  SPEC_DATA_PART,
  SPEC_DATA_PART_TYPE,
  type SpecDataPart,
} from "@json-render/core";
import { useJsonRenderMessage, type Spec } from "@json-render/react";
import {
  ArrowUp,
  Loader2,
  ArrowUpRight,
  RotateCcw,
  ChevronRight,
  Share2,
  Check,
  Code2,
  Play,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import type { PersonaConfig, SamplePrompt } from "./types";
import { BespokeRenderer } from "./BespokeRenderer";
import { renderPreview } from "./components/previews";
import { DEFAULT_SAMPLES } from "./samples";
import { ThemeToggle } from "./ThemeToggle";
import { trackSpotlight } from "./spotlight";

type AppDataParts = { [SPEC_DATA_PART]: SpecDataPart };
type AppMessage = UIMessage<unknown, AppDataParts>;

interface PersonaSiteProps {
  config: PersonaConfig;
  /** Optional API endpoint override. Default: /api/generate */
  apiPath?: string;
  /** Optional custom header content (replaces the default site mark + links). */
  header?: React.ReactNode;
  /** Optional custom hero — receives the identity, returns JSX. */
  renderHero?: (config: PersonaConfig) => React.ReactNode;
}

function textOf(m: AppMessage): string {
  return m.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("");
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0]![0]! + parts[parts.length - 1]![0]!).toLowerCase();
  return parts[0]!.slice(0, 2).toLowerCase();
}

/** Types out `text` character by character, once, on mount. */
function Typewriter({ text, speed = 55 }: { text: string; speed?: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let i = 0;
    const t = setInterval(() => {
      i += 1;
      setN(i);
      if (i >= text.length) clearInterval(t);
    }, speed);
    return () => clearInterval(t);
  }, [text, speed]);
  return <>{text.slice(0, n)}</>;
}

/** Ticking local clock for the persona's timezone — proof of presence. */
function LiveClock({ timezone, location }: { timezone: string; location?: string }) {
  const [now, setNow] = useState<string | null>(null);
  useEffect(() => {
    try {
      const fmt = new Intl.DateTimeFormat("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        timeZone: timezone,
      });
      const tick = () => setNow(fmt.format(new Date()));
      tick();
      const t = setInterval(tick, 1000);
      return () => clearInterval(t);
    } catch {
      return;
    }
  }, [timezone]);
  if (!now) return null;
  const city = location?.split(",")[0]?.trim();
  return (
    <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] font-mono tabular-nums uppercase tracking-[0.14em] text-[var(--lc-faint)]">
      {city && <span>{city}</span>}
      <span className="text-[var(--lc-muted-foreground)]">{now}</span>
    </span>
  );
}

/** Cycle through phrases while `active`. Resets when re-activated. */
function useRotatingPhrase(phrases: string[], active: boolean, interval = 2200): string {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!active) return;
    setI(0);
    const t = setInterval(() => setI((v) => v + 1), interval);
    return () => clearInterval(t);
  }, [active, interval]);
  return phrases[i % phrases.length]!;
}

export function PersonaSite({ config, apiPath = "/api/generate", header, renderHero }: PersonaSiteProps) {
  const [mounted, setMounted] = useState(false);
  const [input, setInput] = useState("");
  // Mirror the draft in a ref so handleSubmit can stay referentially stable
  // across keystrokes — otherwise every character re-creates the callback and
  // re-renders the answer <Scene>, which flickers.
  const inputRef = useRef(input);
  inputRef.current = input;
  const [activeUserId, setActiveUserId] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const demoRunning = useRef(false);
  const autoAsked = useRef(false);

  const transport = useRef(new DefaultChatTransport({ api: apiPath })).current;
  useEffect(() => setMounted(true), []);

  const { messages, sendMessage, setMessages, status, error } =
    useChat<AppMessage>({ transport });
  const isStreaming = status === "streaming" || status === "submitted";
  const isEmpty = messages.length === 0;

  const userMessages = messages.filter((m) => m.role === "user");
  const latestUser = userMessages[userMessages.length - 1];
  const effectiveUserId =
    activeUserId && userMessages.some((m) => m.id === activeUserId)
      ? activeUserId
      : latestUser?.id ?? null;
  const activeUser = userMessages.find((m) => m.id === effectiveUserId);
  const activeUserText = activeUser ? textOf(activeUser) : "";
  const activeUserIndex = activeUser ? messages.findIndex((m) => m.id === activeUser.id) : -1;
  const activeAssistant =
    activeUserIndex >= 0
      ? messages.slice(activeUserIndex + 1).find((m) => m.role === "assistant")
      : undefined;
  const isActivePairStreaming = isStreaming && activeUser?.id === latestUser?.id;

  const handleSubmit = useCallback(
    async (text?: string) => {
      const msg = (text ?? inputRef.current).trim();
      if (!msg || isStreaming) return;
      setInput("");
      setActiveUserId(null);
      await sendMessage({ text: msg });
    },
    [isStreaming, sendMessage],
  );

  // ?q= deep link — a shared answer replays itself on load.
  useEffect(() => {
    if (!mounted || autoAsked.current) return;
    autoAsked.current = true;
    const q = new URLSearchParams(window.location.search).get("q");
    if (q && messages.length === 0) void handleSubmit(q);
  }, [mounted, handleSubmit, messages.length]);

  // ⌘K / ctrl+K command palette.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // Self-running demo: type a question character by character, then ask it.
  const runDemo = useCallback(() => {
    if (isStreaming || demoRunning.current) return;
    const text = "walk me through your career";
    demoRunning.current = true;
    let i = 0;
    const t = setInterval(() => {
      i += 1;
      setInput(text.slice(0, i));
      if (i >= text.length) {
        clearInterval(t);
        setTimeout(() => {
          demoRunning.current = false;
          setInput("");
          void handleSubmit(text);
        }, 400);
      }
    }, 42);
  }, [isStreaming, handleSubmit]);

  const handleClear = useCallback(() => {
    setMessages([]);
    setInput("");
    setActiveUserId(null);
  }, [setMessages]);

  const samples: SamplePrompt[] = config.samples ?? DEFAULT_SAMPLES;
  const firstName = config.identity.name.split(/\s+/)[0]!;
  // Stable across keystrokes (only changes when the message list does) so the
  // memoized <Scene> is not forced to re-render while you type.
  const askedSet = useMemo(
    () => new Set(userMessages.map((m) => textOf(m).trim().toLowerCase())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages],
  );

  if (!mounted) {
    return (
      <div className="h-screen flex flex-col bg-[var(--lc-background)] text-[var(--lc-foreground)]">
        <DefaultHeader config={config} />
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[var(--lc-background)] text-[var(--lc-foreground)] relative">
      {/* atmosphere — fixed glow + grain layers behind/over everything */}
      <div className="lc-atmosphere" aria-hidden />
      <div className="lc-grain" aria-hidden />

      {header ?? <DefaultHeader config={config} onClear={!isEmpty ? handleClear : undefined} />}

      <AnimatePresence>
        {!isEmpty && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.3 }}
            className="border-b border-[var(--lc-border)] bg-[var(--lc-background)]/90 backdrop-blur-md shrink-0 relative z-10"
          >
            <div className="max-w-3xl mx-auto px-6 py-3 space-y-2.5">
              <Composer
                value={input}
                onChange={setInput}
                onSubmit={() => handleSubmit()}
                disabled={isStreaming}
                placeholder="ask another question..."
                size="sm"
              />
              <div className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <ThreadRail
                    items={userMessages}
                    activeId={effectiveUserId}
                    streamingId={isStreaming ? latestUser?.id ?? null : null}
                    onSelect={setActiveUserId}
                  />
                </div>
                <button
                  onClick={() => setPaletteOpen(true)}
                  className="shrink-0 hidden sm:inline-flex items-center gap-1.5 text-[10px] font-mono text-[var(--lc-faint)] hover:text-[var(--lc-foreground)] transition-colors border border-[var(--lc-border)] rounded px-1.5 py-0.5"
                  title="search"
                >
                  ⌘K
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex-1 flex overflow-hidden relative z-10">
        <main className="flex-1 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-auto">
            <AnimatePresence mode="popLayout">
              {isEmpty ? (
                <motion.div
                  key="empty"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="min-h-full flex items-center justify-center px-6 py-12 relative"
                >
                  <div className="lc-hero-grid" aria-hidden />
                  <div className="max-w-3xl w-full space-y-12 relative">
                    {renderHero ? (
                      renderHero(config)
                    ) : (
                      <motion.div
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                        className="text-center space-y-5"
                      >
                        <h1 className="text-[clamp(40px,6.5vw,64px)] font-medium leading-[1.0] tracking-[-0.04em] min-h-[1em]">
                          <span className="bg-gradient-to-b from-[var(--lc-foreground)] to-[var(--lc-foreground)]/65 bg-clip-text text-transparent">
                            <Typewriter text={`Hi, I'm ${firstName}.`} />
                          </span>
                          <span className="lc-cursor" aria-hidden />
                        </h1>
                        <motion.p
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          transition={{ delay: 0.9, duration: 0.5 }}
                          className="text-[14px] text-[var(--lc-muted-foreground)] max-w-lg mx-auto leading-relaxed"
                        >
                          A live persona of me. Ask anything — the page renders the answer.
                        </motion.p>
                        <motion.div
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          transition={{ delay: 1.05, duration: 0.5 }}
                        >
                          <HeroStatus config={config} />
                        </motion.div>
                      </motion.div>
                    )}

                    <motion.div
                      initial={{ opacity: 0, y: 16 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.6, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
                      className="max-w-2xl mx-auto"
                    >
                      <Composer
                        value={input}
                        onChange={setInput}
                        onSubmit={() => handleSubmit()}
                        disabled={isStreaming}
                        autoFocus
                        size="lg"
                        placeholder="ask anything..."
                      />
                      <div className="mt-4 flex items-center justify-center gap-3 flex-wrap">
                        <button
                          onClick={runDemo}
                          disabled={isStreaming}
                          className="group inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.14em] px-3.5 py-1.5 rounded-lg border border-[var(--lc-accent)]/40 bg-[var(--lc-accent)]/[0.07] text-[var(--lc-foreground)] hover:border-[var(--lc-accent)]/70 hover:bg-[var(--lc-accent)]/[0.12] hover:shadow-[0_0_18px_-4px_var(--lc-accent-glow)] transition-all disabled:opacity-40"
                        >
                          <Play className="h-3 w-3 text-[var(--lc-accent)] group-hover:scale-110 transition-transform" />
                          watch it think
                        </button>
                        <button
                          onClick={() => setPaletteOpen(true)}
                          className="inline-flex items-center gap-2 text-[11px] font-mono px-3.5 py-1.5 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-card)] text-[var(--lc-muted-foreground)] hover:text-[var(--lc-foreground)] hover:border-[var(--lc-foreground)]/30 hover:shadow-[0_8px_24px_-12px_color-mix(in_oklab,var(--lc-foreground)_40%,transparent)] transition-all"
                        >
                          <span className="text-[10px] px-1 py-px rounded border border-[var(--lc-border)] bg-[var(--lc-muted)]/60 text-[var(--lc-foreground)]">
                            ⌘K
                          </span>
                          search
                        </button>
                      </div>
                    </motion.div>

                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.5, delay: 0.25 }}
                      className="space-y-4"
                    >
                      <div className="flex items-center gap-3 text-[10px] uppercase tracking-[0.18em] text-[var(--lc-faint)] max-w-md mx-auto">
                        <span className="flex-1 h-px bg-[var(--lc-border)]" />
                        <span>start with one of these</span>
                        <span className="flex-1 h-px bg-[var(--lc-border)]" />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {samples.map((s, i) => (
                          <motion.button
                            key={s.prompt}
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.3 + i * 0.05, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                            whileHover={{ y: -3 }}
                            onClick={() => handleSubmit(s.prompt)}
                            onMouseMove={trackSpotlight}
                            disabled={isStreaming}
                            className="lc-spotlight group text-left rounded-lg border border-[var(--lc-border)] bg-[var(--lc-card)] p-3 hover:border-[var(--lc-foreground)]/30 hover:shadow-[0_12px_32px_-16px_color-mix(in_oklab,var(--lc-foreground)_35%,transparent)] transition-[border-color,box-shadow] duration-300 disabled:opacity-50 disabled:cursor-not-allowed flex flex-col gap-2.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-[12px] font-mono text-[var(--lc-foreground)] leading-snug inline-flex items-baseline gap-1.5">
                                <ChevronRight className="h-3 w-3 text-[var(--lc-accent)] shrink-0 self-center drop-shadow-[0_0_4px_var(--lc-accent-glow)] group-hover:translate-x-0.5 transition-transform" />
                                <span>{s.prompt}</span>
                              </span>
                              <ArrowUpRight className="h-3 w-3 text-[var(--lc-faint)] group-hover:text-[var(--lc-foreground)] transition-colors shrink-0 mt-0.5" />
                            </div>
                            <div className="rounded border border-[var(--lc-border)]/60 bg-[var(--lc-background)]/60 p-2.5 min-h-[72px] flex items-center">
                              <div className="w-full">{renderPreview(s.previewKind, config)}</div>
                            </div>
                            <div className="text-[9px] font-mono uppercase tracking-wider text-[var(--lc-faint)] inline-flex items-center gap-1.5">
                              <ChevronRight className="h-2.5 w-2.5 text-[var(--lc-accent)]/80" />
                              {s.component}
                            </div>
                          </motion.button>
                        ))}
                      </div>
                    </motion.div>

                    <SkillsTicker items={config.identity.knowsAbout ?? []} />

                    <HowItWorks onAsk={handleSubmit} disabled={isStreaming} />
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key={`scene-${effectiveUserId}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="px-8 py-10"
                >
                  <div className="max-w-3xl mx-auto">
                    <Scene
                      config={config}
                      message={activeAssistant}
                      isStreaming={isActivePairStreaming}
                      promptText={activeUserText}
                      onAsk={handleSubmit}
                      samples={samples}
                      asked={askedSet}
                    />
                    {error && (
                      <div className="mt-6 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-500">
                        {error.message}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onAsk={handleSubmit}
        config={config}
        samples={samples}
      />
    </div>
  );
}

function CommandPalette({
  open,
  onClose,
  onAsk,
  config,
  samples,
}: {
  open: boolean;
  onClose: () => void;
  onAsk: (q: string) => void;
  config: PersonaConfig;
  samples: SamplePrompt[];
}) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);

  const items = useMemo(
    () => [
      ...samples.map((s) => ({ label: s.prompt, hint: s.component, ask: s.prompt })),
      ...config.projects.map((p) => ({
        label: `deep dive: ${p.title}`,
        hint: "project",
        ask: `tell me about your project ${p.title}`,
      })),
      ...(config.blog ?? []).map((b) => ({
        label: `writing: ${b.title}`,
        hint: "post",
        ask: `tell me about your post "${b.title}"`,
      })),
    ],
    [config, samples],
  );

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? items.filter(
          (i) => i.label.toLowerCase().includes(needle) || i.ask.toLowerCase().includes(needle),
        )
      : items;
    return list.slice(0, 8);
  }, [items, q]);

  useEffect(() => {
    if (open) {
      setQ("");
      setSel(0);
    }
  }, [open]);
  useEffect(() => setSel(0), [q]);

  const pick = (i: number) => {
    const it = filtered[i];
    if (it) {
      onAsk(it.ask);
      onClose();
    } else if (q.trim()) {
      onAsk(q.trim());
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-50 flex items-start justify-center pt-[16vh] px-4"
        >
          <div
            className="absolute inset-0 bg-[var(--lc-background)]/70 backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="relative w-full max-w-lg rounded-xl border border-[var(--lc-border)] bg-[var(--lc-card)] shadow-2xl shadow-black/30 overflow-hidden"
          >
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSel((s) => Math.min(s + 1, Math.max(filtered.length - 1, 0)));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSel((s) => Math.max(s - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  pick(sel);
                }
              }}
              placeholder="search questions, projects, writing…"
              className="w-full bg-transparent px-4 py-3.5 text-[13px] font-mono focus:outline-none border-b border-[var(--lc-border)] placeholder:text-[var(--lc-faint)]"
            />
            <div className="max-h-[320px] overflow-auto py-1.5">
              {filtered.length === 0 && q.trim() && (
                <button
                  onClick={() => pick(-1)}
                  className="w-full text-left px-4 py-2.5 text-[12px] font-mono text-[var(--lc-foreground)] hover:bg-[var(--lc-muted)]/50 transition-colors"
                >
                  ask: “{q.trim()}”
                </button>
              )}
              {filtered.map((it, i) => (
                <button
                  key={it.label}
                  onClick={() => pick(i)}
                  onMouseEnter={() => setSel(i)}
                  className={`w-full text-left px-4 py-2.5 text-[12px] font-mono flex items-center justify-between gap-3 transition-colors ${
                    i === sel
                      ? "bg-[var(--lc-muted)]/60 text-[var(--lc-foreground)]"
                      : "text-[var(--lc-muted-foreground)]"
                  }`}
                >
                  <span className="truncate">{it.label}</span>
                  <span className="text-[9px] font-mono uppercase tracking-wider text-[var(--lc-faint)] shrink-0">
                    {it.hint}
                  </span>
                </button>
              ))}
            </div>
            <div className="px-4 py-2 border-t border-[var(--lc-border)] flex items-center gap-4 text-[9px] font-mono uppercase tracking-wider text-[var(--lc-faint)]">
              <span>↑↓ navigate</span>
              <span>↵ ask</span>
              <span>esc close</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function HeroStatus({ config }: { config: PersonaConfig }) {
  const { identity } = config;
  const bits = [
    identity.role && identity.employer ? `${identity.role.split("/")[0]!.trim()} @ ${identity.employer}` : identity.role,
    identity.focus,
    identity.location,
  ].filter(Boolean);
  if (bits.length === 0) return null;
  return (
    <div className="flex items-center justify-center gap-2 text-[11px] font-mono text-[var(--lc-muted-foreground)] flex-wrap">
      <span className="lc-pulse-dot h-1.5 w-1.5 rounded-full bg-[var(--lc-accent)] drop-shadow-[0_0_5px_var(--lc-accent-glow)]" />
      {bits.map((b, i) => (
        <span key={i} className="inline-flex items-center gap-2">
          {i > 0 && <span className="text-[var(--lc-faint)]">·</span>}
          {b}
        </span>
      ))}
    </div>
  );
}

function HowItWorks({
  onAsk,
  disabled,
}: {
  onAsk: (text: string) => void;
  disabled: boolean;
}) {
  const stages = ["you ask", "model reads the KB", "typed UI spec", "live render"];
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: 0.7, duration: 0.6 }}
      className="flex flex-col items-center gap-2 pt-1"
    >
      {/* one quiet line at the very end of the hero — never wraps, scrolls if cramped */}
      <div className="flex items-center gap-3 font-mono text-[10.5px] text-[var(--lc-muted-foreground)] whitespace-nowrap overflow-x-auto max-w-full lc-thread-rail px-3">
        <span className="text-[var(--lc-accent)]">$</span>
        {stages.map((s, i) => (
          <span key={s} className="inline-flex items-center gap-3 shrink-0">
            {i > 0 && <span className="text-[var(--lc-faint)] text-[9px]">▸</span>}
            <span
              className="lc-stage inline-flex items-center gap-1.5"
              style={{ animationDelay: `${i * 1.2}s` }}
            >
              {i === stages.length - 1 && (
                <span className="lc-pulse-dot h-1 w-1 rounded-full bg-[var(--lc-accent)] drop-shadow-[0_0_4px_var(--lc-accent-glow)]" />
              )}
              {s}
            </span>
          </span>
        ))}
        <span className="lc-cursor" aria-hidden />
      </div>
      <button
        onClick={() => onAsk("how does this site work?")}
        disabled={disabled}
        className="group text-[10px] font-mono text-[var(--lc-faint)] hover:text-[var(--lc-foreground)] transition-colors inline-flex items-center gap-1 disabled:opacity-50"
      >
        <span className="underline underline-offset-4">see the full breakdown</span>
        <ChevronRight className="h-2.5 w-2.5 group-hover:translate-x-0.5 transition-transform" />
      </button>
    </motion.div>
  );
}

function SkillsTicker({ items }: { items: string[] }) {
  if (items.length < 4) return null;
  const row = (key: string) => (
    <div key={key} className="flex shrink-0 items-center">
      {items.map((s) => (
        <span
          key={`${key}-${s}`}
          className="inline-flex items-center gap-4 pr-4 text-[10px] font-mono uppercase tracking-[0.16em] text-[var(--lc-faint)] whitespace-nowrap"
        >
          {s}
          <span className="h-0.5 w-0.5 rounded-full bg-[var(--lc-faint)]" />
        </span>
      ))}
    </div>
  );
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: 0.8, duration: 0.6 }}
      className="lc-marquee-mask"
      aria-hidden
    >
      <div className="lc-marquee">
        {row("a")}
        {row("b")}
      </div>
    </motion.div>
  );
}

function ThreadRail({
  items,
  activeId,
  streamingId,
  onSelect,
}: {
  items: AppMessage[];
  activeId: string | null;
  streamingId: string | null;
  onSelect: (id: string) => void;
}) {
  if (items.length < 2) return null;
  return (
    <div className="flex gap-1.5 overflow-x-auto pb-0.5 lc-thread-rail">
      {items.map((m) => {
        const isActive = m.id === activeId;
        const isLive = m.id === streamingId;
        const label = textOf(m).trim();
        return (
          <button
            key={m.id}
            onClick={() => onSelect(m.id)}
            title={label}
            className={`shrink-0 max-w-[260px] truncate text-[10px] font-mono px-2 py-1 rounded-md border transition-colors inline-flex items-center gap-1.5 ${
              isActive
                ? "border-[var(--lc-foreground)]/40 bg-[var(--lc-foreground)]/10 text-[var(--lc-foreground)]"
                : "border-[var(--lc-border)] bg-[var(--lc-card)] text-[var(--lc-muted-foreground)] hover:border-[var(--lc-foreground)]/30 hover:text-[var(--lc-foreground)]"
            }`}
          >
            {isLive && (
              <span className="lc-pulse-dot h-1 w-1 rounded-full bg-[var(--lc-accent)] drop-shadow-[0_0_4px_var(--lc-accent-glow)] shrink-0" />
            )}
            <span className="truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

function FollowUps({
  samples,
  asked,
  onAsk,
}: {
  samples: SamplePrompt[];
  asked: Set<string>;
  onAsk: (text: string) => void;
}) {
  const remaining = samples.filter((s) => !asked.has(s.prompt.trim().toLowerCase())).slice(0, 3);
  if (remaining.length === 0) return null;
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.5, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className="mt-10 pt-6 border-t border-[var(--lc-border)] space-y-3"
    >
      <div className="text-[10px] uppercase tracking-[0.18em] text-[var(--lc-faint)]">
        keep digging
      </div>
      <div className="flex flex-wrap gap-2">
        {remaining.map((s) => (
          <button
            key={s.prompt}
            onClick={() => onAsk(s.prompt)}
            className="group text-[11px] font-mono px-2.5 py-1.5 rounded-md border border-[var(--lc-border)] bg-[var(--lc-card)] text-[var(--lc-muted-foreground)] hover:border-[var(--lc-foreground)]/30 hover:text-[var(--lc-foreground)] transition-colors inline-flex items-center gap-1.5"
          >
            <ChevronRight className="h-2.5 w-2.5 text-[var(--lc-foreground)]/60 group-hover:text-[var(--lc-foreground)] transition-colors" />
            {s.prompt}
          </button>
        ))}
      </div>
    </motion.div>
  );
}

function DefaultHeader({
  config,
  onClear,
}: {
  config: PersonaConfig;
  onClear?: () => void;
}) {
  const initials = config.identity.name.split(/\s+/).map((p) => p[0]).join("").slice(0, 1).toLowerCase();
  const siteLabel = config.identity.links.site
    ? config.identity.links.site.replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, "")
    : config.identity.name;
  const Sep = () => <span className="h-3.5 w-px bg-[var(--lc-border)]" aria-hidden />;
  return (
    <header className="border-b border-[var(--lc-border)] px-5 sm:px-6 py-3 flex items-center justify-between shrink-0 relative z-20 bg-[var(--lc-background)]/80 backdrop-blur-md">
      {/* brand — clicking it always brings you back to the start */}
      <button
        onClick={onClear}
        disabled={!onClear}
        title={onClear ? "back to start" : undefined}
        className="group flex items-center gap-2.5 min-w-0 disabled:cursor-default"
      >
        <div className="h-6 w-6 rounded-md bg-[var(--lc-foreground)] text-[var(--lc-background)] font-mono text-[11px] font-semibold flex items-center justify-center shrink-0">
          {initials}
        </div>
        <span className="text-[13px] text-[var(--lc-foreground)] truncate">{siteLabel}</span>
        {onClear && (
          <span className="text-[9px] font-mono uppercase tracking-wider text-[var(--lc-faint)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
            ← home
          </span>
        )}
      </button>

      {/* status cluster — clock · live · new · theme */}
      <div className="flex items-center gap-3 shrink-0">
        {config.identity.timezone && (
          <>
            <LiveClock timezone={config.identity.timezone} location={config.identity.location} />
            <span className="hidden sm:block">
              <Sep />
            </span>
          </>
        )}
        <span className="text-[10px] uppercase tracking-[0.18em] text-[var(--lc-faint)] flex items-center gap-1.5">
          <span className="lc-pulse-dot h-1.5 w-1.5 rounded-full bg-[var(--lc-accent)] drop-shadow-[0_0_5px_var(--lc-accent-glow)]" />
          live
        </span>
        {onClear && (
          <>
            <Sep />
            <button
              onClick={onClear}
              className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.14em] px-2 py-1 rounded-md border border-[var(--lc-border)] text-[var(--lc-muted-foreground)] hover:text-[var(--lc-foreground)] hover:border-[var(--lc-foreground)]/30 transition-colors"
            >
              <RotateCcw className="h-3 w-3" />
              <span className="hidden sm:inline">new question</span>
              <span className="sm:hidden">new</span>
            </button>
          </>
        )}
        <Sep />
        <ThemeToggle />
      </div>
    </header>
  );
}

function Composer({
  value,
  onChange,
  onSubmit,
  disabled,
  autoFocus,
  placeholder,
  size = "md",
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  disabled: boolean;
  autoFocus?: boolean;
  placeholder: string;
  size?: "sm" | "md" | "lg";
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  const pad = size === "lg" ? "py-4 px-5 pr-14 text-[15px]" : size === "sm" ? "py-2.5 px-3.5 pr-12 text-[13px]" : "py-3.5 px-4 pr-14 text-[14px]";
  const rows = size === "lg" ? 2 : size === "sm" ? 1 : 2;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="relative w-full rounded-xl border border-[var(--lc-input)] bg-[var(--lc-card)]/95 backdrop-blur-md shadow-2xl shadow-black/10 transition-all focus-within:border-[var(--lc-foreground)]/40 focus-within:ring-4 focus-within:ring-[var(--lc-foreground)]/5"
    >
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onSubmit();
          }
        }}
        placeholder={placeholder}
        rows={rows}
        className={`w-full resize-none bg-transparent placeholder:text-[var(--lc-faint)] focus:outline-none font-mono leading-snug ${pad}`}
      />
      <button
        type="submit"
        disabled={!value.trim() || disabled}
        className={`absolute right-2.5 ${size === "sm" ? "bottom-1.5 h-7 w-7" : "bottom-2.5 h-8 w-8"} rounded-lg bg-[var(--lc-foreground)] text-[var(--lc-background)] flex items-center justify-center hover:opacity-90 disabled:opacity-30 disabled:cursor-not-allowed transition-opacity`}
        aria-label="send"
      >
        {disabled ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
      </button>
    </form>
  );
}

const Scene = memo(function Scene({
  config,
  message,
  isStreaming,
  promptText,
  onAsk,
  samples,
  asked,
}: {
  config: PersonaConfig;
  message: AppMessage | undefined;
  isStreaming: boolean;
  promptText: string;
  onAsk: (q: string) => void;
  samples: SamplePrompt[];
  asked: Set<string>;
}) {
  const { spec, hasSpec } = useJsonRenderMessage(message?.parts ?? []);
  const [showSpec, setShowSpec] = useState(false);
  const [copied, setCopied] = useState(false);
  const firstName = config.identity.name.split(/\s+/)[0]!;

  const specHasFollowUps = useMemo(
    () =>
      !!spec &&
      Object.values(spec.elements ?? {}).some(
        (el) => (el as { type?: string }).type === "FollowUps",
      ),
    [spec],
  );

  const share = useCallback(() => {
    if (!promptText) return;
    const url = `${window.location.origin}${window.location.pathname}?q=${encodeURIComponent(promptText)}`;
    void navigator.clipboard?.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }, [promptText]);
  const composing = useRotatingPhrase(
    [
      "thinking it through…",
      "flipping through the timeline…",
      "pulling the receipts…",
      "picking the right components…",
      "laying out the answer…",
    ],
    isStreaming,
  );
  return (
    <motion.div
      key={message?.id ?? "loading"}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      className="space-y-6"
    >
      {/* transcript: the visitor's question */}
      {promptText && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.05, duration: 0.3 }}
          className="flex items-start gap-3"
        >
          <span className="mt-0.5 h-6 w-6 rounded-full border border-[var(--lc-border)] bg-[var(--lc-muted)] text-[9px] font-mono uppercase flex items-center justify-center text-[var(--lc-muted-foreground)] shrink-0">
            you
          </span>
          <p className="text-[13px] text-[var(--lc-muted-foreground)] leading-relaxed pt-1">{promptText}</p>
        </motion.div>
      )}

      {/* transcript: the persona answering */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.1, duration: 0.3 }}
        className="flex items-center gap-3"
      >
        <span className="h-6 w-6 rounded-full bg-[var(--lc-foreground)] text-[var(--lc-background)] text-[9px] font-mono font-semibold flex items-center justify-center shrink-0">
          {initialsOf(config.identity.name)}
        </span>
        <span className="text-[12px] font-mono text-[var(--lc-foreground)]">{firstName}</span>
        <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.16em] text-[var(--lc-faint)]">
          <span className="lc-pulse-dot h-1 w-1 rounded-full bg-[var(--lc-accent)] drop-shadow-[0_0_4px_var(--lc-accent-glow)]" />
          {isStreaming ? (
            <AnimatePresence mode="wait">
              <motion.span
                key={composing}
                initial={{ opacity: 0, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -3 }}
                transition={{ duration: 0.25 }}
                className="lc-shimmer"
              >
                {composing}
              </motion.span>
            </AnimatePresence>
          ) : (
            "live"
          )}
        </span>
        <span className="flex-1" />
        {hasSpec && (
          <>
            <button
              onClick={share}
              title="copy a link that replays this answer"
              className="text-[var(--lc-faint)] hover:text-[var(--lc-foreground)] transition-colors p-1"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Share2 className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={() => setShowSpec((v) => !v)}
              title="see the raw spec the model emitted"
              className={`transition-colors p-1 ${
                showSpec
                  ? "text-[var(--lc-foreground)]"
                  : "text-[var(--lc-faint)] hover:text-[var(--lc-foreground)]"
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </motion.div>

      <div className="relative pl-0 sm:pl-9">
        {/* conversation spine — ties the answer back to the speaker */}
        <span
          className="hidden sm:block absolute left-3 top-0 bottom-0 w-px bg-gradient-to-b from-[var(--lc-border)] via-[var(--lc-border)] to-transparent"
          aria-hidden
        />
        {hasSpec ? (
          showSpec ? (
            <SpecView spec={spec!} />
          ) : (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.15, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            >
              <BespokeRenderer config={config} spec={spec} loading={isStreaming} onAsk={onAsk} />
            </motion.div>
          )
        ) : isStreaming ? (
          <LoadingPanel />
        ) : (
          <EmptyAnswer config={config} samples={samples} asked={asked} onAsk={onAsk} />
        )}
        {hasSpec && isStreaming && !showSpec && <StreamingMore />}
        {hasSpec && !isStreaming && !specHasFollowUps && (
          <FollowUps samples={samples} asked={asked} onAsk={onAsk} />
        )}
      </div>
    </motion.div>
  );
});

/** Raw-spec view: the JSONL the model actually emitted, line by line. */
function SpecView({ spec }: { spec: Spec }) {
  const lines = useMemo(() => {
    const out: string[] = [JSON.stringify({ root: spec.root })];
    for (const [key, el] of Object.entries(spec.elements ?? {})) {
      out.push(JSON.stringify({ key, ...(el as object) }));
    }
    return out;
  }, [spec]);
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="rounded-xl border border-[var(--lc-border)] bg-[var(--lc-card)] overflow-hidden"
    >
      <div className="px-4 py-2.5 border-b border-[var(--lc-border)] bg-[var(--lc-muted)]/30 flex items-center justify-between gap-3">
        <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-[var(--lc-muted-foreground)]">
          raw spec — what the model actually emitted
        </span>
        <span className="text-[10px] font-mono text-[var(--lc-faint)] shrink-0">
          {lines.length - 1} elements
        </span>
      </div>
      <div className="p-4 overflow-x-auto space-y-1.5">
        {lines.map((l, i) => (
          <SpecLine key={i} line={l} index={i} />
        ))}
      </div>
    </motion.div>
  );
}

function SpecLine({ line, index }: { line: string; index: number }) {
  const m = line.match(/"type":"([^"]+)"/);
  let pre = line;
  let type = "";
  let post = "";
  if (m && m.index !== undefined) {
    pre = line.slice(0, m.index);
    type = m[0];
    post = line.slice(m.index + m[0].length);
  }
  return (
    <motion.pre
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay: Math.min(index * 0.04, 0.8), duration: 0.25 }}
      className="text-[10.5px] leading-relaxed font-mono whitespace-pre text-[var(--lc-faint)]"
    >
      <span className="text-[var(--lc-muted-foreground)] select-none">
        {String(index).padStart(2, "0")}{"  "}
      </span>
      {pre}
      {type && <span className="text-[var(--lc-foreground)] font-semibold">{type}</span>}
      {post}
    </motion.pre>
  );
}

/**
 * Terminal state when the stream finished but produced no renderable spec —
 * e.g. an off-domain prompt ("tell me a joke") the model can't answer from
 * the KB. Without this the skeleton loader would animate forever. Steers the
 * visitor back to what the persona CAN answer.
 */
function EmptyAnswer({
  config,
  samples,
  asked,
  onAsk,
}: {
  config: PersonaConfig;
  samples: SamplePrompt[];
  asked: Set<string>;
  onAsk: (q: string) => void;
}) {
  const firstName = config.identity.name.split(/\s+/)[0]!;
  const picks = samples.filter((s) => !asked.has(s.prompt.trim().toLowerCase())).slice(0, 3);
  const topics = (config.identity.knowsAbout ?? []).slice(0, 5);
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      className="space-y-4"
    >
      <div className="relative pl-5 py-1">
        <span className="absolute left-0 top-0 bottom-0 w-0.5 rounded-full bg-gradient-to-b from-[var(--lc-accent)]/60 to-[var(--lc-accent)]/0" />
        <p className="text-[15px] leading-relaxed text-[var(--lc-foreground)]/95">
          That one's off my map — this page only answers from what {firstName} actually has on
          record. Point me at the real stuff{topics.length ? ` — ${topics.slice(0, 3).join(", ")}, the patent, what I'm building` : ""}.
        </p>
      </div>
      {picks.length > 0 && (
        <div className="flex flex-wrap gap-2 pl-5">
          {picks.map((s) => (
            <button
              key={s.prompt}
              onClick={() => onAsk(s.prompt)}
              className="group text-[11px] font-mono px-2.5 py-1.5 rounded-md border border-[var(--lc-border)] bg-[var(--lc-card)] text-[var(--lc-muted-foreground)] hover:border-[var(--lc-foreground)]/30 hover:text-[var(--lc-foreground)] transition-colors inline-flex items-center gap-1.5"
            >
              <ChevronRight className="h-2.5 w-2.5 text-[var(--lc-accent)]" />
              {s.prompt}
            </button>
          ))}
        </div>
      )}
    </motion.div>
  );
}

function LoadingPanel() {
  return (
    <div className="space-y-4 py-1">
      <div className="space-y-3">
        <div className="h-3 w-2/3 rounded bg-[var(--lc-foreground)]/[0.06] animate-pulse" />
        <div className="h-28 w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-foreground)]/[0.025] animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="h-20 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-foreground)]/[0.025] animate-pulse" />
          <div className="h-20 rounded-lg border border-[var(--lc-border)] bg-[var(--lc-foreground)]/[0.025] animate-pulse" />
        </div>
        <div className="h-3 w-1/2 rounded bg-[var(--lc-foreground)]/[0.06] animate-pulse" />
      </div>
    </div>
  );
}

function StreamingMore() {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
      className="space-y-3 pt-2"
    >
      <div className="space-y-2">
        <div className="h-3 w-1/2 rounded bg-[var(--lc-foreground)]/[0.06] animate-pulse" />
        <div className="h-20 w-full rounded-lg border border-[var(--lc-border)] bg-[var(--lc-foreground)]/[0.025] animate-pulse" />
        <div className="h-3 w-1/3 rounded bg-[var(--lc-foreground)]/[0.06] animate-pulse" />
      </div>
    </motion.div>
  );
}
