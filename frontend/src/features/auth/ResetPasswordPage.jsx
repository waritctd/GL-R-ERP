import React, { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { AuthBody, AuthFrame, AuthNotice, AuthTitle } from './authLayout.jsx';

const PASSWORD_TOO_SHORT_MESSAGE = 'รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร';
const PASSWORD_MISMATCH_MESSAGE = 'รหัสผ่านใหม่และการยืนยันไม่ตรงกัน';
const INVALID_LINK_MESSAGE = 'ลิงก์สำหรับตั้งรหัสผ่านใหม่ไม่ถูกต้องหรือหมดอายุแล้ว กรุณาขอลิงก์ใหม่อีกครั้ง';
const GENERIC_RETRY_MESSAGE = 'ตั้งรหัสผ่านใหม่ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';

// Non-jarring auto-redirect after a successful reset: long enough to read the confirmation, short enough not
// to feel stuck. The manual "เข้าสู่ระบบ" button below always works immediately regardless of this timer.
const AUTO_REDIRECT_MS = 4000;

const RESET_BAR = { title: 'ตั้งรหัสผ่านใหม่' };

/** Self-service "forgot password" step 2 — lands here from the emailed /reset-password?token=... link. Rendered
 * by App.jsx's logged-out branch alongside LoginPage / ForgotPasswordPage (see that file's routing comment). */
export function ResetPasswordPage({ onNavigateToLogin, onNavigateToForgotPassword }) {
  const isMobile = useIsMobile();
  const location = useLocation();
  const token = useMemo(() => new URLSearchParams(location.search).get('token'), [location.search]);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [succeeded, setSucceeded] = useState(false);

  useEffect(() => {
    if (!succeeded) return undefined;
    const timer = setTimeout(onNavigateToLogin, AUTO_REDIRECT_MS);
    return () => clearTimeout(timer);
  }, [succeeded, onNavigateToLogin]);

  // No token at all in the URL: this is the same invalid/expired state a rejected token gets, shown immediately
  // rather than attempting a call with an empty token.
  if (!token) {
    return (
      <InvalidLinkCard onNavigateToForgotPassword={onNavigateToForgotPassword} onNavigateToLogin={onNavigateToLogin} />
    );
  }

  async function submit(event) {
    event.preventDefault();
    setError('');

    if (newPassword.length < 8) {
      setError(PASSWORD_TOO_SHORT_MESSAGE);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(PASSWORD_MISMATCH_MESSAGE);
      return;
    }

    setLoading(true);
    try {
      await api.auth.resetPassword({ token, newPassword });
      setSucceeded(true);
    } catch (err) {
      // The server's own message is safe to show verbatim here (unlike login): it reveals only whether THIS caller's
      // token is currently valid, never whether any account exists.
      setError(err?.message || GENERIC_RETRY_MESSAGE);
    } finally {
      setLoading(false);
    }
  }

  if (succeeded) {
    return (
      <AuthFrame bar={RESET_BAR}>
        <AuthBody>
          <AuthTitle title="ตั้งรหัสผ่านใหม่เรียบร้อย" inBar />
          <AuthNotice tone="success" title="ตั้งรหัสผ่านใหม่เรียบร้อย">ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่ของคุณ</AuthNotice>
          <Button type="button" variant="text" className="mobile:self-center mobile:text-lg" onClick={onNavigateToLogin} data-testid="reset-password-go-to-login">
            เข้าสู่ระบบ
          </Button>
        </AuthBody>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame bar={RESET_BAR}>
      <AuthBody onSubmit={submit}>
        <AuthTitle title="ตั้งรหัสผ่านใหม่" subtitle="กรุณากำหนดรหัสผ่านใหม่สำหรับบัญชีของคุณ" inBar />

          <label>
            รหัสผ่านใหม่
            <span className="relative block">
              <Icon name="lock" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
              <input
                data-testid="reset-password-new"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                className="pl-10"
              />
            </span>
            <small className="hidden font-normal text-text-muted mobile:block">อย่างน้อย 8 ตัวอักษร</small>
          </label>

          <label>
            ยืนยันรหัสผ่านใหม่
            <span className="relative block">
              <Icon name="lock" className="absolute left-3 top-1/2 -translate-y-1/2 text-text-faint" />
              <input
                data-testid="reset-password-confirm"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                className="pl-10"
              />
            </span>
          </label>

          {error ? <div className="py-2.5 px-3 rounded-md bg-danger-bg text-danger-dark font-bold text-[length:var(--text-sm)]">{error}</div> : null}

          <Button type="submit" data-testid="reset-password-submit" disabled={loading}>
            {isMobile ? null : <Icon name="check" />}
            {loading ? 'กำลังบันทึก…' : 'ตั้งรหัสผ่านใหม่'}
          </Button>

          <Button type="button" variant="text" className="self-start mobile:self-center mobile:text-lg" onClick={onNavigateToLogin}>
            กลับไปหน้าเข้าสู่ระบบ
          </Button>
      </AuthBody>
    </AuthFrame>
  );
}

function InvalidLinkCard({ onNavigateToForgotPassword, onNavigateToLogin }) {
  return (
    <AuthFrame bar={RESET_BAR}>
      <AuthBody>
        <AuthTitle title="ลิงก์ไม่ถูกต้อง" inBar />
        <AuthNotice tone="danger" title="ลิงก์ไม่ถูกต้อง" testId="reset-password-invalid">{INVALID_LINK_MESSAGE}</AuthNotice>
        <Button type="button" onClick={onNavigateToForgotPassword} data-testid="reset-password-request-new">
          <Icon name="mail" />
          ขอลิงก์ใหม่
        </Button>
        <Button type="button" variant="text" className="self-start mobile:self-center mobile:text-lg" onClick={onNavigateToLogin}>
          กลับไปหน้าเข้าสู่ระบบ
        </Button>
      </AuthBody>
    </AuthFrame>
  );
}
