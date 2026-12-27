'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Bot,
  Database,
  Loader2,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { useVoiceInput, useVoiceOutput } from '@/hooks/use-voice';
import { useLiveMatches } from '@/hooks/use-live-match';
import { ApiError } from '@/services/api-client';
import { askMatchQuestion } from '@/services/companion.service';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import { PageSkeleton } from '@/components/shared/loading';
import { ScoreLine, StatusBadge } from '@/features/matches/match-bits';
import { cn } from '@/lib/utils';

const SUGGESTED_QUESTIONS = [
  'Who is the current top scorer?',
  'What is the current run rate?',
  'How many wickets have fallen?',
  'What happened in the last over?',
  'How many runs are required to win?',
  'Which bowler has taken the most wickets?',
];

interface ConversationEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  grounded?: boolean;
  sources?: string[];
}

export function AskView() {
  const { user, isLoading: authLoading } = useAuth();
  const matchesQuery = useLiveMatches();
  const matches = matchesQuery.data ?? [];
  const match = matches.find((m) => m.status === 'LIVE') ?? matches[0] ?? null;
  const matchId = match?.id ?? 'demo';
  const isFan = user?.role === 'FAN';

  const [entries, setEntries] = React.useState<ConversationEntry[]>([]);
  const [input, setInput] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const conversationRef = React.useRef<HTMLDivElement | null>(null);
  const idRef = React.useRef(0);
  const voiceOutput = useVoiceOutput();

  React.useEffect(() => {
    const el = conversationRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries.length, busy]);

  const ask = async (raw: string) => {
    const question = raw.trim();
    if (busy || question.length < 3) return;
    setError(null);
    setBusy(true);
    const nextId = () => `q-${++idRef.current}`;
    setEntries((prev) => [...prev, { id: nextId(), role: 'user', content: question }]);
    setInput('');

    const history = entries.slice(-6).map((e) => ({ role: e.role, content: e.content }));

    try {
      // Voice uses exactly the same grounded backend endpoint as typed input.
      const res = await askMatchQuestion(matchId, question, history);
      setEntries((prev) => [
        ...prev,
        {
          id: nextId(),
          role: 'assistant',
          content: res.answer,
          grounded: res.grounded,
          sources: res.sources,
        },
      ]);
      // Speak the grounded answer only when the fan has voice output enabled.
      if (voiceOutput.supported && !voiceOutput.muted) voiceOutput.speak(res.answer);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'AI_RATE_LIMITED') {
        setError(
          `You're asking questions too quickly. Try again in ${err.retryAfterSeconds ?? 60}s.`,
        );
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('The AI assistant is temporarily unavailable. Please try again shortly.');
      }
      // Restore the question so it can be retried without retyping.
      setInput(question);
    } finally {
      setBusy(false);
    }
  };

  const voiceInput = useVoiceInput({
    onFinalTranscript: (transcript) => {
      const text = transcript.trim();
      if (!text) return;
      setInput(text);
      // Submit the spoken question through the same grounded Ask flow.
      void ask(text);
    },
    disabled: busy || !isFan,
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void ask(input);
  };

  if (authLoading || matchesQuery.isLoading) return <PageSkeleton />;

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">
          Ask the Match
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Ask the Match
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          Ask questions about the match and get answers built only from the stored ball-by-ball
          data. If the data cannot answer a question, the assistant says so rather than guessing.
        </p>
      </div>

      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="flex min-h-[560px] min-w-0 flex-col">
          <CardHeader className="flex-row items-center justify-between gap-2 border-b border-border">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-accent/10 text-accent">
                <Bot className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <CardTitle className="text-sm">Match assistant</CardTitle>
                <CardDescription>Grounded in stored match data</CardDescription>
              </div>
            </div>
            <Badge variant="accent">AI</Badge>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-4 p-4 sm:p-5">
            {authLoading ? null : !user ? (
              <div className="flex flex-1 items-center justify-center">
                <EmptyState
                  className="w-full border-0 bg-transparent"
                  icon={ShieldAlert}
                  title="Log in to ask the Match"
                  description="Ask the Match uses your fan account for rate limiting. Log in or create a free account to start asking questions."
                  action={
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button asChild size="sm">
                        <Link href="/login">Log in</Link>
                      </Button>
                      <Button asChild size="sm" variant="secondary">
                        <Link href="/signup">Sign up</Link>
                      </Button>
                    </div>
                  }
                />
              </div>
            ) : !isFan ? (
              <div className="flex flex-1 items-center justify-center">
                <EmptyState
                  className="w-full border-0 bg-transparent"
                  icon={ShieldAlert}
                  title="Ask the Match is for fan accounts"
                  description="Admin accounts don't use the fan assistant. Log in with a fan account to ask questions about the match."
                />
              </div>
            ) : (
              <>
                <div
                  ref={conversationRef}
                  className="h-[360px] scrollbar-thin space-y-3 overflow-y-auto pr-1"
                  aria-label="Conversation"
                  data-testid="ask-conversation"
                >
                  {entries.length === 0 ? (
                    <EmptyState
                      className="h-full border-0 bg-transparent py-6"
                      icon={Sparkles}
                      title="Your conversation starts here"
                      description="The assistant answers from the persisted match record — scores, balls, wickets and over summaries. It will never invent statistics."
                    />
                  ) : (
                    <ul className="space-y-3">
                      {entries.map((entry) => (
                        <li
                          key={entry.id}
                          className={cn(
                            'flex items-start gap-2',
                            entry.role === 'user' && 'justify-end',
                          )}
                          data-testid={entry.role === 'assistant' ? 'ask-answer' : 'ask-question'}
                        >
                          {entry.role === 'assistant' && (
                            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
                              <Bot className="h-4 w-4" aria-hidden="true" />
                            </span>
                          )}
                          <div
                            className={cn(
                              'max-w-[85%] rounded-[12px] border px-3 py-2 text-sm leading-relaxed',
                              entry.role === 'user'
                                ? 'border-accent/30 bg-accent/10 text-foreground'
                                : entry.grounded === false
                                  ? 'border-warning/40 bg-warning/5 text-foreground'
                                  : 'border-border bg-surface-secondary/70 text-foreground',
                            )}
                          >
                            <p className="break-words whitespace-pre-wrap">{entry.content}</p>
                            {entry.role === 'assistant' && entry.grounded === false && (
                              <Badge variant="warning" className="mt-2">
                                Insufficient data
                              </Badge>
                            )}
                            {entry.role === 'assistant' &&
                              entry.grounded !== false &&
                              entry.sources &&
                              entry.sources.length > 0 && (
                                <p className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-muted">
                                  <Database className="h-3 w-3" aria-hidden="true" />
                                  From: {entry.sources.join(', ')}
                                </p>
                              )}
                          </div>
                          {entry.role === 'user' && (
                            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-elevated text-muted">
                              <User className="h-4 w-4" aria-hidden="true" />
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {busy && (
                    <p
                      className="flex items-center gap-2 text-xs text-muted"
                      data-testid="ask-loading"
                    >
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Checking the match data…
                    </p>
                  )}
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-[10px] border border-live/40 bg-live/10 px-3 py-2 text-xs text-live"
                    data-testid="ask-error"
                  >
                    {error}
                  </div>
                )}

                <form onSubmit={handleSubmit} className="flex items-center gap-2" noValidate>
                  <label htmlFor="ask-question" className="sr-only">
                    Ask a question about the match
                  </label>
                  <input
                    id="ask-question"
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    disabled={busy}
                    maxLength={500}
                    placeholder="Ask about the score, run rate, top scorer…"
                    className="h-10 min-w-0 flex-1 rounded-[10px] border border-border bg-surface-secondary px-3 text-sm text-foreground placeholder:text-muted/60 focus-visible:border-accent/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/60 disabled:opacity-50"
                  />
                  {voiceInput.state === 'listening' ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="destructive"
                      onClick={voiceInput.stop}
                      aria-label="Stop listening"
                      data-testid="ask-voice-stop"
                    >
                      <Square className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="icon"
                      variant="secondary"
                      disabled={busy || !isFan || voiceInput.supported === false}
                      onClick={voiceInput.start}
                      aria-label="Ask by voice"
                      title={
                        voiceInput.supported
                          ? 'Ask by voice (uses your microphone)'
                          : 'Voice input is not supported in this browser'
                      }
                      data-testid="ask-voice"
                    >
                      {voiceInput.supported ? (
                        <Mic className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <MicOff className="h-4 w-4" aria-hidden="true" />
                      )}
                    </Button>
                  )}
                  <Button
                    type="submit"
                    size="icon"
                    disabled={busy || input.trim().length < 3}
                    aria-label="Ask question"
                    data-testid="ask-send"
                  >
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                  </Button>
                </form>
                {voiceInput.state === 'listening' && (
                  <p
                    className="flex items-center gap-2 rounded-[10px] border border-live/40 bg-live/10 px-3 py-2 text-xs text-live"
                    role="status"
                    aria-live="polite"
                    data-testid="ask-voice-listening"
                  >
                    <span
                      className="animate-live-dot h-2 w-2 rounded-full bg-live"
                      aria-hidden="true"
                    />
                    Listening… speak your question.
                    {voiceInput.interim ? ` “${voiceInput.interim}”` : ''}
                  </p>
                )}
                {voiceInput.message && (
                  <p
                    className="rounded-[10px] border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
                    role="status"
                    data-testid="ask-voice-message"
                  >
                    {voiceInput.message}
                  </p>
                )}
                {voiceInput.supported === false && (
                  <p className="text-[11px] text-muted" data-testid="ask-voice-unsupported">
                    Voice input is not supported in this browser — type your question instead.
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-[11px] text-muted">
                    <ShieldCheck className="h-3 w-3 shrink-0 text-success" aria-hidden="true" />
                    Answers use only stored match data · up to 10 questions per minute
                  </p>
                  {voiceOutput.supported && (
                    <div className="flex items-center gap-1.5">
                      {voiceOutput.speaking && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          onClick={voiceOutput.stop}
                          data-testid="ask-voice-stop-speaking"
                        >
                          <Square className="h-3 w-3" aria-hidden="true" />
                          Stop reading
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px]"
                        aria-pressed={!voiceOutput.muted}
                        onClick={() => voiceOutput.setMuted(!voiceOutput.muted)}
                        data-testid="ask-voice-toggle"
                        title={voiceOutput.muted ? 'Read answers aloud' : 'Mute spoken answers'}
                      >
                        {voiceOutput.muted ? (
                          <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {voiceOutput.muted ? 'Voice answers off' : 'Voice answers on'}
                      </Button>
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Match context</CardTitle>
              <CardDescription>The assistant answers for this match only.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {match ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={match.status} />
                    {match.currentInnings > 0 && (
                      <Badge variant="info">Innings {match.currentInnings}</Badge>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-foreground">{match.title}</p>
                  <div className="space-y-2 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
                    <ScoreLine
                      team={match.homeTeam}
                      runs={match.innings.find((i) => i.inningsNumber === 1)?.totalRuns ?? 0}
                      wickets={match.innings.find((i) => i.inningsNumber === 1)?.wickets ?? 0}
                      legalBalls={match.innings.find((i) => i.inningsNumber === 1)?.legalBalls ?? 0}
                      live={match.status === 'LIVE' && match.currentInnings === 1}
                    />
                    <div className="h-px bg-border" />
                    <ScoreLine
                      team={match.awayTeam}
                      runs={match.innings.find((i) => i.inningsNumber === 2)?.totalRuns ?? 0}
                      wickets={match.innings.find((i) => i.inningsNumber === 2)?.wickets ?? 0}
                      legalBalls={match.innings.find((i) => i.inningsNumber === 2)?.legalBalls ?? 0}
                      live={match.status === 'LIVE' && match.currentInnings === 2}
                    />
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted">No live match data available yet.</p>
              )}
              <div className="flex items-start gap-2 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
                <Database className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
                <p className="text-xs leading-relaxed text-muted">
                  Persisted scores, ball-by-ball events, wickets, overs and over summaries from the
                  database.
                </p>
              </div>
              <div className="flex items-start gap-2 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                <p className="text-xs leading-relaxed text-muted">
                  Every answer cites the stored facts it used. Questions the data cannot answer are
                  declined instead of guessed.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Suggested questions</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={!isFan || busy}
                  onClick={() => void ask(q)}
                  className="w-full rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2.5 text-left text-xs text-muted transition-colors hover:border-accent/40 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
                  data-testid="ask-suggestion"
                >
                  {q}
                </button>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
