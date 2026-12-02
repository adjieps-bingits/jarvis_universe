import type { AuthSessionUser, SSEEventPayload } from '../../shared/types';

class ApiClient {
  private token: string | null = null;

  setToken(token: string | null): void {
    this.token = token;
  }

  getToken(): string | null {
    return this.token;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      ...extra,
    };
    if (this.token) {
      h['Authorization'] = `Bearer ${this.token}`;
    }
    return h;
  }

  async request<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
    const res = await fetch(path, {
      ...options,
      headers: this.headers((options.headers as Record<string, string>) || {}),
    });
    const text = await res.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      const errObj = (data as { error?: { message?: string; code?: string } })?.error;
      throw new Error(errObj?.message || `HTTP ${res.status}`);
    }
    return data as T;
  }

  get<T = unknown>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'GET' });
  }

  post<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: 'POST',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  put<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: 'PUT',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  patch<T = unknown>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, {
      method: 'PATCH',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  delete<T = unknown>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'DELETE' });
  }

  async downloadFile(url: string, fallbackFilename: string): Promise<void> {
    const res = await fetch(url, {
      headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
    });
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = fallbackFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objUrl);
  }

  async streamMessage(
    conversationId: string,
    payload: {
      message: string;
      attachments?: Array<{ name: string; contentText?: string; mimeType?: string }>;
      modelTier?: string;
      providerId?: string;
    },
    onEvent: (event: SSEEventPayload) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const res = await fetch(`/api/v1/conversations/${conversationId}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      },
      body: JSON.stringify({ ...payload, stream: true }),
      signal,
    });

    if (!res.ok) {
      const txt = await res.text();
      let msg = `Stream failed (${res.status})`;
      try {
        const parsed = JSON.parse(txt) as { error?: { message?: string } };
        if (parsed.error?.message) msg = parsed.error.message;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }

    const reader = res.body?.getReader();
    if (!reader) throw new Error('Streaming body unavailable.');

    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        try {
          const ev = JSON.parse(dataStr) as SSEEventPayload;
          onEvent(ev);
        } catch {
          // ignore malformed partial line
        }
      }
    }
  }
}

export const api = new ApiClient();

export interface AuthResponse {
  token: string;
  user: AuthSessionUser;
}
