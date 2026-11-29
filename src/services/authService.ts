import apiClient from './apiClient';

export type AiMode = 'on' | 'off';
// ai_mode is null until the person chooses during onboarding. It is absent only on older servers.
// email_notifications is on unless the person turned it off; an older server omits it.
// usage_analytics is 'unset' until the person says yes or no to Moodie measuring how they use it.
export type UsageChoice = 'unset' | 'on' | 'off';
export interface AuthUser { id: number; email: string; username: string; bio: string; ai_mode?: AiMode | null; email_notifications?: boolean; usage_analytics?: UsageChoice }
export interface AuthResponse { user: AuthUser; recoveryCode?: string }
export const authService = {
  async me(): Promise<AuthUser> { return (await apiClient.get('/auth/me')).data.user; },
  async register(input: { email: string; username: string; password: string }): Promise<AuthResponse> { return (await apiClient.post('/auth/register', input)).data; },
  async login(input: { identifier: string; password: string }): Promise<AuthResponse> { return (await apiClient.post('/auth/login', input)).data; },
  async recover(input: { identifier: string; recoveryCode: string; password: string }): Promise<AuthResponse> { return (await apiClient.post('/auth/recover', input)).data; },
  async logout() { await apiClient.post('/auth/logout'); },
  async profile(bio: string): Promise<AuthUser> { return (await apiClient.patch('/auth/profile', { bio })).data.user; },
  async preferences(aiMode: AiMode): Promise<AuthUser> { return (await apiClient.patch('/auth/preferences', { aiMode })).data.user; },
  async emailNotifications(enabled: boolean): Promise<AuthUser> { return (await apiClient.patch('/auth/preferences', { emailNotifications: enabled })).data.user; },
  async usageAnalytics(choice: 'on' | 'off'): Promise<AuthUser> { return (await apiClient.patch('/auth/preferences', { usageAnalytics: choice })).data.user; },
  /** Everything held about the account, as a file. */
  async exportData(): Promise<Blob> { return new Blob([JSON.stringify((await apiClient.get('/auth/export')).data, null, 2)], { type: 'application/json' }); },
  async password(currentPassword: string, password: string) { await apiClient.post('/auth/password', { currentPassword, password }); },
  async deleteAccount(password: string) { await apiClient.delete('/auth/account', { data: { password } }); },
  clear() {
    for (const key of ['localStorage', 'sessionStorage'] as const) {
      try {
        window[key].removeItem('auth-token');
        window[key].removeItem('auth-user');
      } catch { /* Legacy storage cleanup must not undo a server auth result. */ }
    }
  },
};
