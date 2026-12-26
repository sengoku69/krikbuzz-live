'use client';

import * as React from 'react';
import { Bot, Database, Send, ShieldCheck, Sparkles } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';

const SUGGESTED_QUESTIONS = [
  'How many runs has the top scorer made?',
  'What is the current run rate?',
  'How many wickets fell in the last over?',
  'Who is the leading wicket-taker in this match?',
];

export function AskView() {
  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">
          Ask the Match
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Ask the Match
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          Ask questions about the match and get answers built only from the stored ball-by-ball
          data. If the data cannot answer a question, the assistant will say so rather than guess.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="flex min-h-[520px] flex-col">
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
            <Badge variant="info">Phase 5</Badge>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-4 p-5">
            <div className="flex flex-1 items-center justify-center">
              <EmptyState
                className="w-full border-0 bg-transparent"
                icon={Sparkles}
                title="Your conversation starts here"
                description="The assistant answers from the persisted match record — scores, balls, wickets and over summaries. It will never invent statistics."
              />
            </div>

            <form
              className="flex items-center gap-2 rounded-[14px] border border-border bg-surface-secondary/60 p-2"
              onSubmit={(e) => e.preventDefault()}
            >
              <label htmlFor="ask-question" className="sr-only">
                Ask a question about the match
              </label>
              <input
                id="ask-question"
                type="text"
                disabled
                placeholder="Ask the Match opens in Phase 5…"
                className="h-10 flex-1 bg-transparent px-3 text-sm text-foreground placeholder:text-muted/70 focus:outline-none disabled:cursor-not-allowed"
              />
              <Button type="submit" size="icon" disabled aria-label="Ask question">
                <Send className="h-4 w-4" aria-hidden="true" />
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Match context</CardTitle>
              <CardDescription>What the assistant can see.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-start gap-3 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
                <Database className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
                <p className="text-xs leading-relaxed text-muted">
                  Persisted scores, ball-by-ball events, wickets, overs and commentary from the
                  database.
                </p>
              </div>
              <div className="flex items-start gap-3 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                <p className="text-xs leading-relaxed text-muted">
                  Every answer cites the stored facts it used. Questions the data cannot answer are
                  declined.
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
                  disabled
                  className="w-full rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2.5 text-left text-xs text-muted transition-colors hover:border-accent/40 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {q}
                </button>
              ))}
              <p className="pt-1 text-[11px] text-muted/70">
                Suggestions become clickable once the assistant is live in Phase 5.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
