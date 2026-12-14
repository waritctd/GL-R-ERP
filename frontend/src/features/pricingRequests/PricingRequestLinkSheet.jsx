import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { JobChoice, useJobChoice } from './PricingRequestJobPicker.jsx';

/** ผูกกับงาน: ties a request that has no job to an existing one, or to a new one made on the spot (board PN03). */
export function PricingRequestLinkSheet({ summary, user, showToast, onClose }) {
  const queryClient = useQueryClient();
  const choice = useJobChoice(user, { allowNone: false, linking: true, recipientType: summary.recipientType });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function link() {
    setSaving(true);
    setError('');
    try {
      const target = await choice.resolve();
      await api.pricingRequests.link(summary.id, { ticketId: target.ticketId, partyId: target.partyId ?? null });
      queryClient.invalidateQueries({ queryKey: ['pricingRequests'] });
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      showToast?.('success', 'ผูกคำขอราคากับงานแล้ว');
      onClose();
    } catch (err) {
      setError(err.message || 'ผูกกับงานไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="ผูกคำขอราคากับงาน"
      subtitle={summary.requestCode}
      onClose={saving ? () => {} : onClose}
      testId="pcr-link-sheet"
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>ยกเลิก</Button>
          <Button type="button" variant="primary" onClick={link} disabled={saving} data-testid="pcr-link-confirm">
            {saving ? 'กำลังบันทึก…' : choice.mode === 'create' ? 'สร้างงานแล้วผูก' : 'ผูกกับงานนี้'}
          </Button>
        </>
      )}
    >
      <div className="grid gap-3">
        <JobChoice choice={choice} showToast={showToast} />
        {error ? <div role="alert" className="rounded-md bg-danger-bg px-3 py-2.5 text-sm font-bold text-danger-dark">{error}</div> : null}
      </div>
    </Modal>
  );
}
