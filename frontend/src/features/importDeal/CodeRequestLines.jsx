import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { formatThaiDateTime } from '../../utils/format.js';
import { codeLineDetail } from '../tickets/IrCodeStep.jsx';
import { IrLineCodeField } from '../tickets/IrLineCodeField.jsx';

function RequestLine({ ticketId, line, showToast }) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const save = useMutation({
    mutationFn: () => api.storedImportRequests.saveLineCodes(ticketId, [{ ticketItemId: line.ticketItemId, code: code.trim() }]),
    onSuccess: () => {
      showToast?.('success', 'บันทึกรหัสแล้ว แจ้งเซลล์ให้แล้ว');
      queryClient.invalidateQueries({ queryKey: queryKeys.storedImportRequests(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.importDeal(ticketId) });
    },
    onError: (e) => showToast?.('error', e?.message ?? 'บันทึกรหัสไม่สำเร็จ'),
  });
  return (
    <SafeForm className="flex items-start justify-between gap-x-6 gap-y-3 border-0 border-t border-solid border-border-subtle px-5 py-3 mobile:flex-col mobile:items-stretch mobile:px-4"
      onSubmit={() => save.mutate()} data-testid={`code-request-${line.ticketItemId}`}>
      <div className="min-w-0 flex-1">
        <strong className="block text-md [overflow-wrap:anywhere]">{line.name}</strong>
        <span className="text-sm text-text-muted">
          {[codeLineDetail(line), line.factoryName ? `โรงงาน ${line.factoryName}` : null, `${line.askedByName ?? 'เซลล์'} ขอเมื่อ ${formatThaiDateTime(line.askedAt)}`].filter(Boolean).join(' · ')}
        </span>
      </div>
      <div className="w-88 max-w-full shrink-0 mobile:w-full">
        <IrLineCodeField id={`code-request-input-${line.ticketItemId}`} value={code} onChange={setCode} seed={line.model} size={line.size} testId={`code-request-input-${line.ticketItemId}`}>
          <Button type="submit" size="sm" variant="primary" className="mobile:min-h-12" disabled={!code.trim() || save.isPending} data-testid={`code-request-save-${line.ticketItemId}`}>บันทึกรหัส</Button>
        </IrLineCodeField>
      </div>
    </SafeForm>
  );
}

/** Board KC1: the product codes sales asked import for before the IR is issued. The caller gives the panel around it. */
export function CodeRequestLines({ ticketId, lines, showToast }) {
  return (
    <div data-testid="import-code-requests">
      {lines.map((l) => <RequestLine key={l.ticketItemId} ticketId={ticketId} line={l} showToast={showToast} />)}
      <p className="m-0 px-5 pb-3 text-sm text-text-muted mobile:px-4">บันทึกแล้วเซลล์ได้แจ้งเตือน และออกใบขอซื้อต่อได้</p>
    </div>
  );
}
