import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { formatFileSize, formatThaiDate } from '../../utils/format.js';
import {
  AddFilesButton, FileProblems, FileStrip, MAX_FILES, PickedFileRows, StoredFileRows, prepareFiles, useOpenFeedbackFile,
} from './FeedbackFiles.jsx';
import { FEEDBACK_AREAS, FEEDBACK_KINDS, PROGRESS_STEPS, areaForPath, statusView } from './feedbackMeta.js';
import { getLastPage } from './lastPage.js';

/** Characters, not UTF-16 units: matches the server and Postgres char_length (an emoji counts once). */
export const charCount = (text) => [...text].length;
const clip = (text, max) => [...text].slice(0, max).join('');

export const isoDateLabel = (iso) => (iso ? formatThaiDate(`${iso}T00:00`) : 'ยังไม่กำหนด');
const areaLabel = (code) => FEEDBACK_AREAS.find(([id]) => id === code)?.[1] ?? code;
const when = (iso) => new Date(iso).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** 4-step progress for an accepted request. */
export function Progress({ status }) {
  const index = Math.max(0, PROGRESS_STEPS.findIndex(([id]) => id === status));
  return (
    <ol className="m-0 flex list-none flex-wrap gap-1.5 p-0 text-xs"
      aria-label={`ความคืบหน้า ขั้นที่ ${index + 1} จาก 4: ${PROGRESS_STEPS[index][1]}`}>
      {PROGRESS_STEPS.map(([id, label], n) => (
        <li key={id} aria-current={n === index ? 'step' : undefined}
          className={`rounded-pill border px-2.5 py-1 font-bold ${n === index ? 'border-primary bg-primary text-surface'
            : n < index ? 'border-border bg-surface-muted text-text-secondary' : 'border-border text-text-muted'}`}>
          {label}
        </li>
      ))}
    </ol>
  );
}

/** The files of one of my requests. The reporter adds and removes while it is รอพิจารณา; everyone else only opens. */
function MyFiles({ item, user, showToast }) {
  const queryClient = useQueryClient();
  const files = item.files ?? [];
  const isReporter = user?.id === item.reporterEmployeeId;
  const canEdit = isReporter && item.status === 'PENDING';
  const [problems, setProblems] = useState([]);
  const [removing, setRemoving] = useState(null);
  const openFile = useOpenFeedbackFile(showToast);
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.feedbackMine() });

  const add = useMutation({
    mutationFn: async (picked) => {
      const { accepted, rejected } = await prepareFiles(picked, MAX_FILES - files.length);
      for (let index = 0; index < accepted.length; index += 1) {
        try {
          await api.feedback.addFile(item.id, accepted[index].file);
        } catch (error) {
          // A 409 or 401 stops the loop: nothing after it can pass, so the rest are listed with the same reason.
          const stop = error.status === 409 || error.status === 401;
          (stop ? accepted.slice(index) : [accepted[index]])
            .forEach(({ file }) => rejected.push({ name: file.name, reason: error.message }));
          if (stop) break;
        }
      }
      return rejected;
    },
    onSuccess: setProblems,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (file) => api.feedback.removeFile(file.id),
    // The server's own reason (already decided, already gone) beats the general line.
    onError: (error) => showToast?.('error',
      [403, 404, 409].includes(error.status) ? error.message : 'ลบไฟล์ไม่สำเร็จ ลองใหม่อีกครั้ง'),
    onSettled: () => { setRemoving(null); refresh(); },
  });

  if (!canEdit) {
    return files.length === 0 ? null : (
      <>
        <FileStrip files={files} onOpen={openFile} />
        <p className="m-0 text-xs text-text-muted">
          {isReporter ? 'แตะรูปหรือไฟล์เพื่อเปิดดู เรื่องที่พิจารณาแล้วแก้ไฟล์ไม่ได้' : 'ผู้ขอร่วมเปิดดูไฟล์ได้ แต่เพิ่มหรือลบไม่ได้'}
        </p>
      </>
    );
  }
  return (
    <>
      <StoredFileRows files={files} onOpen={openFile} onRemove={setRemoving} />
      <AddFilesButton count={files.length} busy={add.isPending}
        onPick={(picked) => { setProblems([]); add.mutate(picked); }} />
      <FileProblems problems={problems} />
      <p className="m-0 text-xs text-text-muted">เพิ่มหรือลบไฟล์ได้จนกว่าแอดมินจะรับเรื่องหรือไม่รับ</p>
      {/* On the body: the tab panel's fade makes its own layer, which would put the phone's bottom bar over the sheet. */}
      {createPortal(
        <ConfirmDialog open={Boolean(removing)} title="ลบไฟล์นี้ใช่ไหม" tone="danger" confirmLabel="ลบไฟล์"
          busy={remove.isPending}
          message={removing ? `${removing.fileName} · ${formatFileSize(removing.fileSize)} ลบแล้วกู้คืนไม่ได้` : ''}
          onConfirm={() => remove.mutate(removing)} onCancel={() => setRemoving(null)} />,
        document.body)}
    </>
  );
}

function MyRow({ item, user, showToast }) {
  const view = statusView(item.status);
  const accepted = !['PENDING', 'DENIED'].includes(item.status);
  return (
    <li className="grid gap-1.5 rounded-lg border border-border bg-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-text-muted">
          <b className="text-text">{FEEDBACK_KINDS[item.kind].title}</b> · #{item.id} · {areaLabel(item.area)}
        </span>
        <StatusBadge tone={view.tone}>{view.label}</StatusBadge>
      </div>
      <p className="m-0 whitespace-pre-wrap break-words">{item.details}</p>
      <p className="m-0 text-xs text-text-muted">แจ้งเมื่อ {when(item.createdAt)}</p>
      {(item.requesters ?? []).length > 1 ? (
        <p className="m-0 break-words text-xs text-text-muted">ผู้ขอร่วม: {item.requesters.map((r) => r.name).join(', ')}</p>
      ) : null}
      <MyFiles item={item} user={user} showToast={showToast} />
      {accepted ? (
        <>
          <p className="m-0 text-sm"><b>กำหนดเสร็จ:</b> {isoDateLabel(item.eta)}</p>
          <Progress status={item.status} />
        </>
      ) : null}
      {item.status === 'DENIED' ? (
        <p className="m-0 rounded-md bg-surface-muted px-3 py-2 text-sm"><b>เหตุผลที่ไม่รับ:</b> {item.denyReason}</p>
      ) : null}
    </li>
  );
}

/** The error report that goes with the request. It cannot be removed: it is why the person is here. */
function AttachedReport({ id }) {
  return (
    <div className="flex min-h-[68px] items-center gap-3 rounded-lg border border-border bg-surface px-3 py-1.5">
      <span aria-hidden="true" className="grid size-14 flex-none place-items-center rounded-md border border-border bg-info-bg text-info"><Icon name="fileText" /></span>
      <span className="min-w-0 flex-1">
        <b className="block text-[0.9375rem]">รายงานข้อผิดพลาด <span translate="no">ER-{id}</span></b>
        <span className="block text-xs text-text-muted">แนบให้แล้ว มีหน้า เวลา และเวอร์ชันที่เกิด</span>
      </span>
      <StatusBadge tone="success">แนบแล้ว</StatusBadge>
    </div>
  );
}

/** Staff view of แจ้งปัญหา / ขอฟีเจอร์: the form, and their own submissions with status. `errorReport` ({ id, page }) is
 * the report of a crashed screen to attach. `onSent` is told when a request has been saved. */
export function FeedbackTab({ user, showToast, errorReport = null, onSent }) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState('BUG');
  const [report, setReport] = useState(errorReport);
  const [area, setArea] = useState(() => areaForPath(errorReport?.page) || areaForPath(getLastPage()));
  const [details, setDetails] = useState('');
  const [extra, setExtra] = useState('');
  const [impact, setImpact] = useState('');
  const [errors, setErrors] = useState({});
  // { id, attached, failed: [{ name, reason }] } once a request is sent.
  const [sent, setSent] = useState(null);
  // Files picked for this request: [{ key, file, originalSize }], and the ones refused at pick time.
  const [picked, setPicked] = useState([]);
  const [problems, setProblems] = useState([]);
  const [preparing, setPreparing] = useState(false);
  // { id, done, total } while the files upload one by one, after the text is saved.
  const [sending, setSending] = useState(null);
  const nextKey = useRef(0);
  const areaRef = useRef(null);
  const detailsRef = useRef(null);
  const meta = FEEDBACK_KINDS[kind];

  const mineQuery = useQuery({ queryKey: queryKeys.feedbackMine(), queryFn: () => api.feedback.listMine() });
  const mine = Array.isArray(mineQuery.data) ? mineQuery.data : [];

  const submit = useMutation({
    // The text is saved first. If that fails nothing uploads and the form keeps the text and the files. Then each
    // file goes up alone: one failure does not stop the rest, but a 409 or 401 does (nothing after it can pass).
    mutationFn: async ({ payload, files }) => {
      const saved = await api.feedback.submit(payload);
      const failed = [];
      let attached = 0;
      for (let index = 0; index < files.length; index += 1) {
        setSending({ id: saved.id, done: index, total: files.length });
        try {
          await api.feedback.addFile(saved.id, files[index].file, true);
          attached += 1;
        } catch (error) {
          const stop = error.status === 409 || error.status === 401;
          (stop ? files.slice(index) : [files[index]])
            .forEach(({ file }) => failed.push({ name: file.name, reason: error.message }));
          if (stop) break;
        }
      }
      return { id: saved.id, attached, failed };
    },
    onSuccess: (result) => {
      setSent(result);
      setDetails('');
      setExtra('');
      setImpact('');
      setPicked([]);
      setProblems([]);
      setReport(null);
      onSent?.(result);
    },
    onError: (error) => showToast?.('error', error.message || 'ส่งไม่สำเร็จ'),
    onSettled: () => {
      setSending(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.feedbackMine() });
    },
  });

  async function pickFiles(fileList) {
    setPreparing(true);
    try {
      const { accepted, rejected } = await prepareFiles(fileList, MAX_FILES - picked.length);
      setProblems(rejected);
      setPicked((current) => [...current, ...accepted.map((entry) => {
        nextKey.current += 1;
        return { ...entry, key: nextKey.current };
      })].slice(0, MAX_FILES));
    } finally {
      setPreparing(false);
    }
  }

  function changeKind(next) {
    setKind(next);
    setImpact('');
    setErrors({});
    setSent(null);
  }

  function onSubmit(event) {
    event.preventDefault();
    const next = {};
    if (!area) next.area = 'เลือกหน้าที่เกี่ยวข้อง ถ้าไม่แน่ใจเลือก "อื่น ๆ / ไม่แน่ใจ"';
    if (charCount(details.trim()) < 10) next.details = 'เล่าอย่างน้อยหนึ่งประโยค เพื่อให้คนรับเรื่องเข้าใจ';
    setErrors(next);
    if (next.area || next.details) {
      setSent(null);
      (next.area ? areaRef : detailsRef).current?.focus();
      return;
    }
    setSent(null);
    submit.mutate({
      payload: {
        kind, area, details: details.trim(), extra: extra.trim() || null, impact: impact || null,
        pagePath: report?.page || getLastPage(),
        userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
        viewport: typeof window === 'undefined' ? null : `${window.innerWidth}x${window.innerHeight}`,
        errorEventId: report?.id ?? null,
      },
      files: picked,
    });
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <SafeForm onSubmit={onSubmit} noValidate className="grid gap-4 rounded-lg border border-border bg-surface p-4">
        {sent && sent.failed.length > 0 ? (
          <div role="status" className="grid gap-1.5 rounded-md bg-surface-muted px-3 py-2.5 text-sm">
            <p className="m-0 flex gap-2 font-bold">
              <Icon name="triangleAlert" aria-hidden="true" />
              <span>ส่งเรื่อง #{sent.id} แล้ว แต่แนบไฟล์ไม่สำเร็จ {sent.failed.length} ไฟล์ เพิ่มอีกครั้งได้ที่ &quot;ที่ฉันแจ้ง&quot;</span>
            </p>
            <ul className="m-0 grid list-none gap-0.5 p-0">
              {sent.failed.map((file, index) => (
                <li key={`${file.name}-${index}`} className="break-words">{file.name} · {file.reason}</li>
              ))}
            </ul>
            <p className="m-0 text-text-muted">
              {sent.attached > 0 ? `แนบแล้ว ${sent.attached} ไฟล์ ` : ''}แอดมินได้รับแจ้งเตือนเรื่องนี้แล้ว
            </p>
          </div>
        ) : sent ? (
          <div role="status" className="flex gap-2 rounded-md bg-surface-muted px-3 py-2.5 text-sm">
            <Icon name="check" aria-hidden="true" />
            <span>ส่งแล้ว เลขที่ #{sent.id}{sent.attached > 0 ? ` พร้อมไฟล์แนบ ${sent.attached} ไฟล์` : ''} แอดมินได้รับแจ้งเตือนแล้ว จะรับเรื่องพร้อมกำหนดเสร็จ หรือไม่รับพร้อมเหตุผล ดูได้ที่ &quot;ที่ฉันแจ้ง&quot;</span>
          </div>
        ) : null}
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-bold text-text-secondary">เรื่องอะไร</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.entries(FEEDBACK_KINDS).map(([id, k]) => (
              <label key={id} className="grid min-h-11 cursor-pointer grid-cols-[auto_1fr] items-start gap-x-2 rounded-md border border-border p-3 has-[:checked]:border-primary has-[:checked]:bg-surface-muted">
                <input type="radio" name="kind" value={id} checked={kind === id} onChange={() => changeKind(id)} className="mt-1" />
                <b className="text-sm">{k.title}</b>
                <span className="col-start-2 text-sm text-text-muted">{k.desc}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <FormField label="เกี่ยวกับหน้าไหน" htmlFor="feedback-area" error={errors.area}
          hint={area ? 'เลือกให้แล้วจากหน้าที่เปิดล่าสุด เปลี่ยนได้' : undefined}>
          <select id="feedback-area" ref={areaRef} value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">เลือกหน้า</option>
            {FEEDBACK_AREAS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </FormField>
        <FormField label={meta.q1} htmlFor="feedback-details" hint={report && kind === 'BUG' ? 'เล่าสั้น ๆ ว่ากดอะไรก่อนหน้าจอขึ้นข้อผิดพลาด' : meta.hint} error={errors.details}>
          <textarea id="feedback-details" ref={detailsRef} className="min-h-28" value={details}
            onChange={(e) => setDetails(clip(e.target.value, 4000))} />
        </FormField>
        <FormField label={`${meta.q2} (ไม่บังคับ)`} htmlFor="feedback-extra">
          <textarea id="feedback-extra" className="min-h-16" value={extra} onChange={(e) => setExtra(clip(e.target.value, 4000))} />
        </FormField>
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-bold text-text-secondary">{meta.impactLabel} (ไม่บังคับ)</legend>
          {meta.impacts.map(([id, label]) => (
            <label key={id} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm mobile:min-h-14 mobile:rounded-md mobile:border-[1.5px] mobile:border-solid mobile:border-border-input mobile:px-3.5 mobile:text-lg mobile:font-bold mobile:has-[:checked]:border-primary mobile:has-[:checked]:bg-primary-bg">
              <input type="radio" name="imp" value={id} checked={impact === id} onChange={() => setImpact(id)} />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <div className="grid min-w-0 gap-2">
          <span className="text-sm font-bold text-text-secondary">รูปหรือไฟล์ประกอบ (ไม่บังคับ)</span>
          {report ? <AttachedReport id={report.id} /> : null}
          <PickedFileRows items={picked} locked={submit.isPending} sending={sending}
            onRemove={(key) => setPicked((current) => current.filter((entry) => entry.key !== key))} />
          <FileProblems problems={problems} />
          {submit.isPending ? null : <AddFilesButton count={picked.length} busy={preparing} onPick={pickFiles} />}
          <span className="text-xs text-text-muted">รูป JPG PNG หรือ PDF สูงสุด 5 ไฟล์ ไฟล์ละไม่เกิน 10 MB รูปใหญ่จะถูกย่อให้อัตโนมัติ</span>
        </div>
        <p className="m-0 text-xs text-text-muted">ระบบแนบชื่อ ฝ่าย บทบาท หน้าที่เปิดล่าสุด และขนาดจอให้อัตโนมัติ</p>
        <div className="flex flex-wrap items-center gap-3">
          {/* While files upload the button shows the count, so it is disabled, not `loading` (which hides its text). */}
          <Button type="submit" className="mobile:min-h-12 mobile:w-full" loading={submit.isPending && !sending}
            disabled={preparing || Boolean(sending)}>
            {sending ? `กำลังแนบไฟล์ ${sending.done + 1}/${sending.total}` : 'ส่งเรื่อง'}
          </Button>
          {sending ? (
            <span role="status" className="text-xs text-text-muted mobile:w-full mobile:text-center">บันทึกเรื่อง #{sending.id} แล้ว กำลังส่งไฟล์ทีละไฟล์ อย่าปิดหน้านี้</span>
          ) : (
            <span className="text-xs text-text-muted mobile:w-full mobile:text-center">แอดมินระบบจะรับหรือไม่รับเรื่อง แล้วแจ้งกลับที่นี่</span>
          )}
        </div>
      </SafeForm>
      <section className="grid min-w-0 gap-2.5">
        <h3 className="m-0 text-base font-bold">ที่ฉันแจ้ง ({mine.length})</h3>
        {mine.length > 0 ? (
          <ul aria-label="ที่ฉันแจ้ง" className="m-0 grid list-none gap-2.5 p-0">
            {mine.map((item) => <MyRow key={item.id} item={item} user={user} showToast={showToast} />)}
          </ul>
        ) : <p className="m-0 text-sm text-text-muted">ยังไม่เคยแจ้ง</p>}
      </section>
    </div>
  );
}
