export class ApiError extends Error {
  constructor(message, status, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);

function readCookie(name) {
  const prefix = `${name}=`;
  const entry = document.cookie.split('; ').find((part) => part.startsWith(prefix));
  return entry ? decodeURIComponent(entry.slice(prefix.length)) : null;
}

/** `fetch`, but a request that never reaches the server says so in Thai, not "Failed to fetch". */
export async function apiFetch(url, init) {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (error instanceof TypeError) throw new ApiError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองอีกครั้ง', 0);
    throw error;
  }
}

const THAI = /[\u0E00-\u0E7F]/;

/** What a failed answer says. The server's own Thai message wins. A page that is not the API's (a gateway's HTML, a bare
 * text body) or an English or empty 5xx never reaches the user: it becomes one short Thai line. */
function errorMessage(status, payload) {
  const text = typeof payload === 'string' ? payload.trim() : payload?.message;
  if (typeof payload === 'string' && (/^\s*</.test(payload) || !THAI.test(payload))) {
    return status >= 500 ? 'ระบบขัดข้องชั่วคราว ลองอีกครั้งในอีกสักครู่' : 'คำขอไม่สำเร็จ';
  }
  if (status >= 500 && !(text && THAI.test(text))) return 'ระบบขัดข้องชั่วคราว ลองอีกครั้งในอีกสักครู่';
  return text || 'คำขอไม่สำเร็จ';
}

export async function apiRequest(path, options = {}) {
  const { method = 'GET', body, headers, signal } = options;
  const response = await apiFetch(`${API_BASE_URL}${path}`, {
    method,
    credentials: 'include',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...csrfHeaders(method),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });

  if (response.status === 204) return null;

  const contentType = response.headers.get('content-type') ?? '';
  const payload = contentType.includes('application/json') ? await response.json() : await response.text();

  if (!response.ok) {
    throw new ApiError(errorMessage(response.status, payload), response.status, payload);
  }

  return payload;
}

export function csrfHeaders(method = 'POST') {
  const csrfToken = SAFE_METHODS.has(method.toUpperCase()) ? null : readCookie('XSRF-TOKEN');
  return csrfToken ? { 'X-XSRF-TOKEN': csrfToken } : {};
}
