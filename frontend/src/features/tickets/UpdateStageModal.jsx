import { useState } from 'react';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { dealStageLabel } from '../../utils/format.js';
import { goodsArrived, goodsNotArrivedWarning } from '../importProgress/importSteps.js';
import { Optional, Required } from '../salesBoard/fieldMarks.jsx';
import { RadioRows } from './dealDialogParts.jsx';
import { EntryChannelFix } from './EntryChannelFix.jsx';

/** Manual stage-change modal. **It renders a decision; it does not make one.** Every stage in `stageDecisions`
 * arrives from the backend already carrying: • `allowed`. The select still offers only what will actually be
 * accepted. */
export function UpdateStageModal({
  deal, stageDecisions = [], onClose, onSubmit, submitting,
  entryChannelAction, onSetEntryChannel,
}) {
  const phone = useIsMobile();
  const options = stageDecisions.filter((decision) => decision.allowed);
  const blocked = stageDecisions.filter(
    (decision) => !decision.allowed && decision.stage !== deal?.salesStage,
  );
  const [stage, setStage] = useState(options[0]?.stage ?? '');
  const [note, setNote] = useState('');
  const [showBlocked, setShowBlocked] = useState(false);

  const selected = options.find((decision) => decision.stage === stage) ?? null;
  const noteRequired = Boolean(selected?.requiresReason);
  const canSave = stage !== '' && (!noteRequired || note.trim() !== '') && !submitting;

  // Direction is used ONLY to choose between two pieces of copy — never to decide whether the note is required,
  // which is `requiresReason` above and nothing else.
  const current = stageDecisions.find((decision) => decision.stage === deal?.salesStage) ?? null;
  const backward = Boolean(selected && current && selected.no < current.no);
  // W3-09: leaving ขั้น 12 forward by hand while the goods have not all arrived.
  const goodsWarning = deal?.salesStage === 'PROCUREMENT' && selected && current && selected.no > current.no
    && !goodsArrived(deal.fulfillmentStatus);

  return (
    <Modal
      title="แก้ไขสถานะงาน"
      subtitle="ขั้นตอนที่เลือกได้คือขั้นตอนที่ระบบยืนยันแล้วว่างานนี้ไปได้จริง"
      testId="update-stage-modal"
      onClose={onClose}
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button
            type="button"
            variant="primary"
            disabled={!canSave}
            onClick={() => onSubmit({ stage, note: note.trim() || undefined })}
          >
            {submitting ? 'กำลังบันทึก…' : phone ? 'บันทึกสถานะ' : 'บันทึก'}
          </Button>
        </>
      )}
    >
      <div className="flex flex-col gap-3">
        {options.length === 0 ? (
          <div
            className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-xs text-text-muted"
            data-testid="update-stage-none-available"
          >
            ตอนนี้ยังไม่มีขั้นตอนที่ย้ายไปได้ — ดูเหตุผลของแต่ละขั้นตอนด้านล่าง
          </div>
        ) : phone ? (
          // M46: a radio list of the stages the server allows, the ones that go back tagged ย้อนกลับ.
          <RadioRows
            label={<>สถานะใหม่ {current ? <span className="font-normal text-text-muted">ตอนนี้ขั้น {current.no}</span> : null}</>}
            value={stage}
            onChange={setStage}
            options={options.map((decision) => ({
              value: decision.stage,
              label: `${decision.no}. ${dealStageLabel(decision.stage, deal?.entryChannel).label}`,
              tag: current && decision.no < current.no ? 'ย้อนกลับ' : null,
            }))}
          />
        ) : (
          <label className="flex flex-col gap-1.5 text-sm font-bold text-text-secondary">
            สถานะใหม่
            <select value={stage} onChange={(event) => setStage(event.target.value)}>
              {options.map((decision) => (
                <option key={decision.stage} value={decision.stage}>
                  {decision.no}. {dealStageLabel(decision.stage, deal?.entryChannel).label}
                </option>
              ))}
            </select>
          </label>
        )}

        {goodsWarning ? <p className="m-0 text-xs font-bold text-warning-dark">{goodsNotArrivedWarning(selected.no)}</p> : null}

        {noteRequired ? (
          <div className="flex items-start gap-2 rounded-lg border border-warning-border bg-warning-bg-soft px-3 py-2 text-xs text-warning-dark mobile:text-md">
            {phone ? <Icon name="triangleAlert" size={18} className="mt-0.5 flex-none" /> : null}
            <span>
              {backward
                ? 'กำลังย้อนสถานะกลับ — ต้องระบุเหตุผลประกอบการแก้ไข'
                : 'กำลังข้ามขั้นตอนสำคัญ — ต้องระบุเหตุผลประกอบการแก้ไข'}
            </span>
          </div>
        ) : null}

        {options.length > 0 ? (
          <label className="flex flex-col gap-1.5 text-sm font-bold text-text-secondary">
            {phone
              ? <span>หมายเหตุ {noteRequired ? <Required /> : <Optional />}</span>
              : <>หมายเหตุ {noteRequired ? '(จำเป็น)' : '(ถ้ามี)'}</>}
            <textarea
              className="min-h-20"
              value={note}
              placeholder="ระบุรายละเอียด…"
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        ) : null}

        {blocked.length > 0 ? (
          <div className="rounded-lg border border-border bg-surface-muted">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-2 border-0 bg-transparent px-3 py-2 text-left text-xs font-bold text-text-secondary"
              aria-expanded={showBlocked}
              onClick={() => setShowBlocked((open) => !open)}
              data-testid="update-stage-blocked-toggle"
            >
              <span>ขั้นตอนที่ยังไปไม่ได้ ({blocked.length})</span>
              <span className="text-text-muted">{showBlocked ? 'ซ่อน' : 'ดูเหตุผล'}</span>
            </button>
            {showBlocked ? (
              <ul
                className="m-0 flex list-none flex-col gap-2 border-t border-border px-3 py-2.5"
                data-testid="update-stage-blocked-list"
              >
                {blocked.map((decision) => (
                  <li key={decision.stage} className="grid grid-cols-[24px_1fr] gap-2.5">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-surface-subtle text-2xs font-extrabold text-text-muted">
                      {decision.no}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-text-secondary">
                        {dealStageLabel(decision.stage, deal?.entryChannel).label}
                      </span>
                      {/* The server's own refusal message, verbatim — so the tooltip a rep reads before clicking is exactly the error
                       * they would have got by clicking. */}
                      <span className="block text-2xs leading-snug text-text-muted [overflow-wrap:anywhere]">
                        {decision.blockedReason}
                      </span>
                      {/* "…— แก้ช่องทางรับงานก่อน" is the server's remedy; this is the control that does it, INLINE because this
                       * component is already a dialog. Only rows the server itself marked off-route: a row blocked for permission or
                       * a payment fact would be offered a remedy that cannot clear it. */}
                      {decision.onRoute === false ? (
                        <EntryChannelFix
                          entryChannel={deal?.entryChannel}
                          action={entryChannelAction}
                          onSubmit={onSetEntryChannel}
                          disabled={submitting}
                          context={dealStageLabel(decision.stage, deal?.entryChannel).label}
                        />
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
