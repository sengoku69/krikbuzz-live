import {
  API_ROUTES,
  type InningsSummariesResponse,
  type NotificationPreferences,
  type ProfileResponse,
  type PushConfigResponse,
  type PushSubscriptionPayload,
  type UpdateProfileResponse,
} from '@krikbuzz/shared';
import { apiRequest } from './api-client';

/** The signed-in user's profile, activity stats, notification preferences and push state. */
export async function fetchProfile(signal?: AbortSignal): Promise<ProfileResponse> {
  return apiRequest<ProfileResponse>(API_ROUTES.profile, { signal });
}

/** Updates the display name; the backend also refreshes the session cookie. */
export async function updateProfileName(name: string): Promise<UpdateProfileResponse> {
  return apiRequest<UpdateProfileResponse>(API_ROUTES.profile, {
    method: 'PATCH',
    body: { name },
  });
}

/** Web Push configuration (public VAPID key when the server is configured). */
export async function fetchPushConfig(signal?: AbortSignal): Promise<PushConfigResponse> {
  return apiRequest<PushConfigResponse>(API_ROUTES.pushConfig, { signal });
}

/** Registers this browser's push subscription for the signed-in fan. */
export async function subscribeToPush(
  subscription: PushSubscriptionPayload,
  userAgent?: string,
): Promise<{ subscription: { id: string; endpoint: string; createdAt: string } }> {
  return apiRequest(API_ROUTES.pushSubscribe, {
    method: 'POST',
    body: { subscription, ...(userAgent ? { userAgent } : {}) },
  });
}

/** Removes this browser's push subscription. Idempotent (204). */
export async function unsubscribeFromPush(endpoint: string): Promise<void> {
  await apiRequest<void>('/api/push/unsubscribe', {
    method: 'POST',
    body: { endpoint },
  });
}

/** Updates one or more notification preferences. */
export async function updateNotificationPreferences(
  patch: Partial<NotificationPreferences>,
): Promise<{ preferences: NotificationPreferences }> {
  return apiRequest('/api/push/preferences', { method: 'PUT', body: patch });
}

/** Enqueues a test push notification to this fan's subscriptions. */
export async function sendTestNotification(): Promise<{ queued: boolean; subscriptions: number }> {
  return apiRequest(API_ROUTES.pushTest, { method: 'POST' });
}

/** AI-generated summaries for completed innings of a match cycle. */
export async function fetchInningsSummaries(
  matchId: string,
  options: { cycle?: number; signal?: AbortSignal } = {},
): Promise<InningsSummariesResponse> {
  const query = options.cycle ? `?cycle=${options.cycle}` : '';
  return apiRequest<InningsSummariesResponse>(`${API_ROUTES.summaries(matchId)}${query}`, {
    signal: options.signal,
  });
}
