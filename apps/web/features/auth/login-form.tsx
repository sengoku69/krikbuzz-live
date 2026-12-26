'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff, Loader2, LogIn } from 'lucide-react';
import { loginSchema, type LoginInput } from '@krikbuzz/shared';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import { ApiError } from '@/services/api-client';
import { AuthLayout } from '@/features/auth/auth-layout';
import { FormField } from '@/features/auth/form-field';
import { Button } from '@/components/ui/button';

export function LoginForm() {
  const router = useRouter();
  const { login } = useAuth();
  const [showPassword, setShowPassword] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const user = await login(values.email, values.password);
      toast.success(`Welcome back, ${user.name}`);
      router.push('/');
      router.refresh();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to log in. Please try again.';
      setFormError(message);
      toast.error(message);
    }
  });

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Log in to follow the live match, make predictions and join the fan chat."
      footer={
        <p className="text-sm text-muted">
          New to Krikbuzz?{' '}
          <Link
            href="/signup"
            className="font-medium text-accent underline-offset-4 hover:underline"
          >
            Create an account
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
              autoComplete="current-password"
              placeholder="Enter your password"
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
        </FormField>

        <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Logging in…
            </>
          ) : (
            <>
              <LogIn className="h-4 w-4" aria-hidden="true" />
              Log in
            </>
          )}
        </Button>
      </form>
    </AuthLayout>
  );
}
