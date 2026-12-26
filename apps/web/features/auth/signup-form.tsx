'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Check, Eye, EyeOff, Loader2, UserPlus, X } from 'lucide-react';
import { signupSchema, type SignupInput } from '@krikbuzz/shared';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import { ApiError } from '@/services/api-client';
import { AuthLayout } from '@/features/auth/auth-layout';
import { FormField } from '@/features/auth/form-field';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type SignupFormValues = SignupInput & { confirmPassword: string };

const signupFormSchema = signupSchema
  .extend({ confirmPassword: signupSchema.shape.password })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

const STRENGTH_RULES = [
  { label: 'At least 8 characters', test: (v: string) => v.length >= 8 },
  { label: 'Contains a letter', test: (v: string) => /[a-zA-Z]/.test(v) },
  { label: 'Contains a number', test: (v: string) => /[0-9]/.test(v) },
  { label: '12+ characters for extra strength', test: (v: string) => v.length >= 12 },
];

export function SignupForm() {
  const router = useRouter();
  const { signup } = useAuth();
  const [showPassword, setShowPassword] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm<SignupFormValues>({
    resolver: zodResolver(signupFormSchema),
    defaultValues: { name: '', email: '', password: '', confirmPassword: '' },
  });

  const password = useWatch({ control, name: 'password' }) ?? '';
  const passed = STRENGTH_RULES.filter((r) => r.test(password)).length;
  const strengthLabel =
    passed <= 1 ? 'Weak' : passed === 2 ? 'Fair' : passed === 3 ? 'Good' : 'Strong';
  const strengthColor =
    passed <= 1 ? 'bg-live' : passed === 2 ? 'bg-warning' : passed === 3 ? 'bg-info' : 'bg-success';

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const user = await signup(values.name, values.email, values.password);
      toast.success(`Welcome to Krikbuzz Live, ${user.name}!`);
      router.push('/');
      router.refresh();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : 'Unable to create your account. Please try again.';
      setFormError(message);
      toast.error(message);
    }
  });

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Join thousands of fans following every ball live."
      footer={
        <p className="text-sm text-muted">
          Already have an account?{' '}
          <Link
            href="/login"
            className="font-medium text-accent underline-offset-4 hover:underline"
          >
            Log in
          </Link>
        </p>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {formError && (
          <div
            role="alert"
            className="rounded-[10px] border border-live/40 bg-live/10 px-4 py-3 text-sm text-live"
          >
            {formError}
          </div>
        )}

        <FormField label="Name" htmlFor="name" error={errors.name?.message}>
          <input
            id="name"
            type="text"
            autoComplete="name"
            placeholder="Demo User"
            aria-invalid={Boolean(errors.name)}
            className="flex h-11 w-full rounded-[10px] border border-border bg-surface-secondary px-3.5 text-sm text-foreground placeholder:text-muted/60 focus-visible:border-accent/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/60 aria-[invalid=true]:border-live/70"
            {...register('name')}
          />
        </FormField>

        <FormField label="Email" htmlFor="email" error={errors.email?.message}>
          <input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            aria-invalid={Boolean(errors.email)}
            className="flex h-11 w-full rounded-[10px] border border-border bg-surface-secondary px-3.5 text-sm text-foreground placeholder:text-muted/60 focus-visible:border-accent/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/60 aria-[invalid=true]:border-live/70"
            {...register('email')}
          />
        </FormField>

        <FormField label="Password" htmlFor="password" error={errors.password?.message}>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Create a password"
              aria-invalid={Boolean(errors.password)}
              className="flex h-11 w-full rounded-[10px] border border-border bg-surface-secondary px-3.5 pr-11 text-sm text-foreground placeholder:text-muted/60 focus-visible:border-accent/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/60 aria-[invalid=true]:border-live/70"
              {...register('password')}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1.5 text-muted transition-colors hover:text-foreground"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <div className="mt-2 space-y-2" aria-live="polite">
            <div className="flex items-center gap-2">
              <div className="flex flex-1 gap-1" aria-hidden="true">
                {Array.from({ length: 4 }).map((_, i) => (
                  <span
                    key={i}
                    className={cn(
                      'h-1.5 flex-1 rounded-full transition-colors',
                      i < passed ? strengthColor : 'bg-surface-elevated',
                    )}
                  />
                ))}
              </div>
              <span className="text-xs font-medium text-muted">
                {password ? strengthLabel : 'Password strength'}
              </span>
            </div>
            <ul className="grid gap-1 text-xs text-muted sm:grid-cols-2">
              {STRENGTH_RULES.map((rule) => {
                const ok = rule.test(password);
                return (
                  <li
                    key={rule.label}
                    className={cn('flex items-center gap-1.5', ok && 'text-success')}
                  >
                    {ok ? (
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <X className="h-3.5 w-3.5 opacity-50" aria-hidden="true" />
                    )}
                    {rule.label}
                  </li>
                );
              })}
            </ul>
          </div>
        </FormField>

        <FormField
          label="Confirm password"
          htmlFor="confirmPassword"
          error={errors.confirmPassword?.message}
        >
          <input
            id="confirmPassword"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="Re-enter your password"
            aria-invalid={Boolean(errors.confirmPassword)}
            className="flex h-11 w-full rounded-[10px] border border-border bg-surface-secondary px-3.5 text-sm text-foreground placeholder:text-muted/60 focus-visible:border-accent/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/60 aria-[invalid=true]:border-live/70"
            {...register('confirmPassword')}
          />
        </FormField>

        <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Creating account…
            </>
          ) : (
            <>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              Create account
            </>
          )}
        </Button>
      </form>
    </AuthLayout>
  );
}
