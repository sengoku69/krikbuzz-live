'use client';

import * as React from 'react';

/**
 * Minimal typings for the Web Speech API (not in the standard TypeScript DOM
 * library). Only the members used here are declared.
 */
interface SpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}
interface SpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}
interface SpeechRecognitionResultList {
  length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}
interface SpeechRecognitionEvent extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}
interface SpeechRecognitionErrorEvent extends Event {
  error: string;
  message?: string;
}
interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type VoiceInputState = 'idle' | 'listening' | 'unsupported' | 'denied' | 'error';

export interface VoiceInput {
  supported: boolean;
  state: VoiceInputState;
  /** Live interim transcript while listening. */
  interim: string;
  /** Human-readable message for denied / unsupported / error states. */
  message: string | null;
  start: () => void;
  stop: () => void;
  clearMessage: () => void;
}

/**
 * Speech-to-text for Ask the Match using the browser's Web Speech API.
 *
 * - Never listens in the background: recognition starts only on an explicit
 *   user action and stops on end-of-speech, on `stop()`, or on unmount.
 * - No audio is recorded, stored or sent anywhere except the browser's own
 *   speech recognition service; only the resulting text is used.
 * - Falls back gracefully: unsupported browsers and denied microphones leave
 *   the text input fully usable and show a clear message.
 */
export function useVoiceInput(options: {
  onFinalTranscript: (transcript: string) => void;
  disabled?: boolean;
  lang?: string;
}): VoiceInput {
  const { onFinalTranscript, disabled = false, lang = 'en-IN' } = options;
  const supported = React.useSyncExternalStore(
    subscribeNoop,
    () => getRecognitionCtor() !== null,
    () => false,
  );
  const [state, setState] = React.useState<VoiceInputState>('idle');
  const [interim, setInterim] = React.useState('');
  const [message, setMessage] = React.useState<string | null>(null);
  const recognitionRef = React.useRef<SpeechRecognitionLike | null>(null);
  const callbackRef = React.useRef(onFinalTranscript);
  React.useEffect(() => {
    callbackRef.current = onFinalTranscript;
  }, [onFinalTranscript]);

  React.useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    };
  }, []);

  const start = React.useCallback(() => {
    if (disabled) return;
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setState('unsupported');
      setMessage(
        'Voice input is not supported in this browser. You can keep typing your question below.',
      );
      return;
    }
    try {
      recognitionRef.current?.abort();
    } catch {
      // ignore
    }
    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognitionRef.current = recognition;

    let finalTranscript = '';
    recognition.onstart = () => {
      setState('listening');
      setInterim('');
      setMessage(null);
    };
    recognition.onresult = (event) => {
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i]!;
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) finalTranscript += text;
        else interimText += text;
      }
      setInterim(interimText);
      if (finalTranscript.trim()) {
        const finalText = finalTranscript.trim();
        finalTranscript = '';
        setInterim('');
        callbackRef.current(finalText);
      }
    };
    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setState('denied');
        setMessage(
          'Microphone access was denied. Allow microphone permission or type your question instead.',
        );
      } else if (event.error === 'no-speech') {
        setState('idle');
        setMessage('No speech was detected. Press the microphone and try again.');
      } else if (event.error === 'aborted') {
        setState('idle');
      } else {
        setState('error');
        setMessage('Voice input failed. Please try again or type your question.');
      }
      setInterim('');
    };
    recognition.onend = () => {
      setInterim('');
      setState((prev) => (prev === 'listening' ? 'idle' : prev));
      recognitionRef.current = null;
    };
    try {
      recognition.start();
    } catch {
      setState('error');
      setMessage('Voice input could not start. Please type your question instead.');
    }
  }, [disabled, lang]);

  const stop = React.useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    setState((prev) => (prev === 'listening' ? 'idle' : prev));
    setInterim('');
  }, []);

  const clearMessage = React.useCallback(() => setMessage(null), []);

  return { supported, state, interim, message, start, stop, clearMessage };
}

export interface VoiceOutput {
  supported: boolean;
  speaking: boolean;
  /** True when the fan has muted spoken answers. */
  muted: boolean;
  setMuted: (muted: boolean) => void;
  speak: (text: string) => void;
  stop: () => void;
}

/**
 * Text-to-speech for Ask the Match answers using `window.speechSynthesis`.
 * Respects the OS reduced-motion setting by defaulting to muted, and is fully
 * optional — answers are always shown as text.
 */
const MUTE_STORAGE_KEY = 'krikbuzz:voice-muted';
const muteListeners = new Set<() => void>();
let mutedCache: boolean | null = null;

function readMuted(): boolean {
  if (typeof window === 'undefined') return false;
  if (mutedCache !== null) return mutedCache;
  try {
    const stored = window.localStorage.getItem(MUTE_STORAGE_KEY);
    if (stored === '1') mutedCache = true;
    else if (stored === '0') mutedCache = false;
    else mutedCache = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    mutedCache = false;
  }
  return mutedCache;
}

function writeMuted(next: boolean): void {
  mutedCache = next;
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, next ? '1' : '0');
  } catch {
    // ignore storage errors
  }
  for (const listener of muteListeners) listener();
}

function subscribeMute(listener: () => void): () => void {
  muteListeners.add(listener);
  return () => {
    muteListeners.delete(listener);
  };
}

export function useVoiceOutput(): VoiceOutput {
  const supported = React.useSyncExternalStore(
    subscribeNoop,
    () =>
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof SpeechSynthesisUtterance !== 'undefined',
    () => false,
  );
  const muted = React.useSyncExternalStore(subscribeMute, readMuted, () => false);
  const [speaking, setSpeaking] = React.useState(false);

  React.useEffect(() => {
    return () => {
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // ignore
      }
    };
  }, []);

  const setMuted = React.useCallback((next: boolean) => {
    writeMuted(next);
    if (next) {
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // ignore
      }
      setSpeaking(false);
    }
  }, []);

  const speak = React.useCallback(
    (text: string) => {
      if (muted) return;
      const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
      if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;
      const clean = text.trim();
      if (!clean) return;
      try {
        synth.cancel();
        const utterance = new SpeechSynthesisUtterance(clean.slice(0, 1200));
        utterance.lang = 'en-IN';
        utterance.rate = 1;
        utterance.onstart = () => setSpeaking(true);
        utterance.onend = () => setSpeaking(false);
        utterance.onerror = () => setSpeaking(false);
        synth.speak(utterance);
      } catch {
        setSpeaking(false);
      }
    },
    [muted],
  );

  const stop = React.useCallback(() => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // ignore
    }
    setSpeaking(false);
  }, []);

  return { supported, speaking, muted, setMuted, speak, stop };
}

const subscribeNoop = () => () => undefined;
