import React, { useState } from 'react';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { AuthBody, AuthFrame, AuthNotice, AuthTitle } from './authLayout.jsx';

const GENERIC_RETRY_MESSAGE = 'ส่งคำขอไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';

/** Self-service "forgot password" entry (ลืมรหัสผ่าน?) — step 1 of the flow. Only a genuine network/unexpected
 * failure (a REJECTED promise) gets a different, retry-shaped message. */
export function ForgotPasswordPage({ onNavigateToLogin }) {
  const isMobile = useIsMobile();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sentMessage, setSentMessage] = useState('');

  async function submit(event) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const response = await api.auth.forgotPassword({ email: email.trim() });
      // The only shape on success is the generic confirmation - there is no "not found" branch to handle (see class
      // doc above). Fall back to a sensible default if the shape ever changes server-side rather than rendering a
      // blank confirmation.
      setSentMessage(response?.message || 'หากอีเมลนี้มีอยู่ในระบบ เราได้ส่งลิงก์สำหรับตั้งรหัสผ่านใหม่ไปให้แล้ว กรุณาตรวจสอบกล่องอีเมลของคุณ');
    } catch {
      // Deliberately generic and distinct from sentMessage: a thrown error here means the request itself failed
      // (network, 5xx, validation) - not that the address was unknown, which never throws.
      setError(GENERIC_RETRY_MESSAGE);
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthFrame bar={{ title: 'ลืมรหัสผ่าน', back: { label: 'เข้าสู่ระบบ', onClick: onNavigateToLogin } }}>
      {sentMessage ? (
        <AuthBody>
          <AuthTitle title="ตรวจสอบอีเมลของคุณ" inBar />
          <AuthNotice tone="success" title="ตรวจสอบอีเมลของคุณ">{sentMessage}</AuthNotice>
          <Button type="button" variant="text" className="mobile:self-center mobile:text-lg" onClick={onNavigateToLogin}>
            กลับไปหน้าเข้าสู่ระบบ
          </Button>
        </AuthBody>
      ) : (
        <AuthBody onSubmit={submit}>
          <AuthTitle title="ลืมรหัสผ่าน" subtitle="กรอกอีเมลที่ใช้เข้าสู่ระบบ เราจะส่งลิงก์สำหรับตั้งรหัสผ่านใหม่ไปให้คุณ" inBar />

          <label>
            อีเมล
            <span className="relative block">
              <Icon name="mail" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
              <input
                data-testid="forgot-password-email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                type="text"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                className="pl-10"
              />
            </span>
          </label>

          {error ? <div className="py-2.5 px-3 rounded-md bg-danger-bg text-danger-dark font-bold text-[length:var(--text-sm)]">{error}</div> : null}

          <Button type="submit" data-testid="forgot-password-submit" disabled={loading}>
            {isMobile ? null : <Icon name="mail" />}
            {loading ? 'กำลังส่ง…' : 'ส่งลิงก์ตั้งรหัสผ่านใหม่'}
          </Button>

          <Button type="button" variant="text" className="self-start mobile:self-center mobile:text-lg" onClick={onNavigateToLogin}>
            กลับไปหน้าเข้าสู่ระบบ
          </Button>
        </AuthBody>
      )}
    </AuthFrame>
  );
}
