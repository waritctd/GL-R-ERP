import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { formatFileSize } from '../../utils/format.js';
import { openBlobInTab } from '../../utils/openBlobInTab.js';
import { shrinkImage } from '../../utils/shrinkImage.js';

// Photos and PDF on a request (spec 0035). The limits here are a courtesy: FeedbackService enforces them all.
export const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];
const WRONG_TYPE = 'รองรับเฉพาะไฟล์ PDF, JPG หรือ PNG';
const TOO_MANY = 'แนบได้ไม่เกิน 5 ไฟล์ต่อเรื่อง';
const isPdf = (mimeType) => mimeType === 'application/pdf';

/**
 * Checks the files a person just picked and shrinks the large photos. `room` is how many more files fit.
 * Returns `{ accepted: [{ file, originalSize }], rejected: [{ name, reason }] }`. Size is checked after shrinking,
 * so a 6 MB phone photo passes once it is small.
 */
export async function prepareFiles(fileList, room) {
  const accepted = [];
  const rejected = [];
  for (const file of Array.from(fileList)) {
    if (!FILE_TYPES.includes(file.type)) {
      rejected.push({ name: file.name, reason: WRONG_TYPE });
    } else if (file.size === 0) {
      rejected.push({ name: file.name, reason: 'ไฟล์ว่างเปล่า' });
    } else if (accepted.length >= room) {
      rejected.push({ name: file.name, reason: TOO_MANY });
    } else {
      const ready = await shrinkImage(file);
      if (ready.size > MAX_FILE_BYTES) rejected.push({ name: file.name, reason: 'ไฟล์ใหญ่เกิน 10 MB' });
      else accepted.push({ file: ready, originalSize: file.size });
    }
  }
  return { accepted, rejected };
}

/** True while the element is on or near the screen. Without IntersectionObserver it is simply true. */
function useInView() {
  const ref = useRef(null);
  const [inView, setInView] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => setInView(entries.some((entry) => entry.isIntersecting)), { rootMargin: '200px 0px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, inView];
}

function useObjectUrl(blob) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!blob) return undefined;
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => { URL.revokeObjectURL(next); setUrl(null); };
  }, [blob]);
  return url;
}

const TILE = 'grid flex-none place-items-center overflow-hidden rounded-md border border-border bg-info-bg text-info';
const fileIcon = (mimeType) => <Icon name={isPdf(mimeType) ? 'fileText' : 'image'} aria-hidden="true" />;

/**
 * The stored photo itself, fetched only while this is mounted. It is dropped from the cache a minute after it
 * leaves the screen, so scrolling up and down a list does not fetch the same photo again and again.
 */
function StoredImage({ file }) {
  const { data } = useQuery({
    queryKey: queryKeys.feedbackFile(file.id), queryFn: () => api.feedback.fileBlob(file.id),
    staleTime: Infinity, gcTime: 60_000, retry: false,
  });
  const url = useObjectUrl(data);
  return url ? <img src={url} alt="" className="size-full object-cover" /> : fileIcon(file.mimeType);
}

/** Square preview of a stored file. A photo loads when it scrolls into view; a PDF is never fetched here. */
function StoredTile({ file, className }) {
  const [ref, inView] = useInView();
  return (
    <span ref={ref} className={`${TILE} ${className}`}>
      {!isPdf(file.mimeType) && inView ? <StoredImage file={file} /> : fileIcon(file.mimeType)}
    </span>
  );
}

/** Square preview of a file picked in the form, straight from the device. */
function LocalTile({ file }) {
  const url = useObjectUrl(isPdf(file.type) ? null : file);
  return (
    <span className={`${TILE} size-14`}>
      {url ? <img src={url} alt="" className="size-full object-cover" /> : fileIcon(file.type)}
    </span>
  );
}

/** Opens a stored file full size in a new tab; never navigates the portal away. */
export function useOpenFeedbackFile(showToast) {
  return async (file) => {
    const result = await openBlobInTab(() => api.feedback.fileBlob(file.id));
    if (result === 'blocked') showToast?.('error', 'เปิดไฟล์ไม่ได้ กรุณาอนุญาตให้เปิดแท็บใหม่');
    else if (result === 'failed') showToast?.('error', 'ไม่พบไฟล์นี้');
  };
}

const ROW = 'flex min-h-[68px] items-center gap-3 py-1.5 pl-3 pr-1 [&+li]:border-t [&+li]:border-border-subtle';
const NAME = 'block overflow-hidden text-ellipsis whitespace-nowrap text-[0.9375rem] font-bold';
const SUB = 'block text-xs text-text-muted';
const LIST = 'm-0 list-none rounded-lg border border-border bg-surface p-0';

/**
 * Files picked in the form, before sending. `locked` is true from the tap on send: the files are already on
 * their way, so a row can no longer be removed. `sending` is `{ done, total }` once the text is saved and the files
 * upload one by one: each row then shows แนบแล้ว, กำลังแนบ or รอคิว.
 */
export function PickedFileRows({ items, onRemove, locked, sending }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label="ไฟล์ที่เลือก" className={LIST}>
      {items.map((item, index) => (
        <li key={item.key} className={ROW}>
          <LocalTile file={item.file} />
          <span className="min-w-0 flex-1">
            <b className={NAME}>{item.file.name}</b>
            <span className={SUB}>
              {item.file.size < item.originalSize
                ? `ย่อแล้ว ${formatFileSize(item.file.size)} จาก ${formatFileSize(item.originalSize)}`
                : formatFileSize(item.file.size)}
            </span>
          </span>
          {locked || sending ? (
            <span className="flex-none pr-3 text-xs font-bold text-text-muted">
              {!sending || index > sending.done ? 'รอคิว' : index < sending.done ? 'แนบแล้ว' : 'กำลังแนบ'}
            </span>
          ) : (
            <Button variant="icon" className="flex-none border-transparent" aria-label={`ลบ ${item.file.name}`}
              onClick={() => onRemove(item.key)}>
              <Icon name="close" aria-hidden="true" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Stored files as rows, for the reporter of a request that is still รอพิจารณา: tap to open, 44 px remove button. */
export function StoredFileRows({ files, onOpen, onRemove }) {
  if (files.length === 0) return null;
  return (
    <ul aria-label="ไฟล์แนบ" className={LIST}>
      {files.map((file) => (
        <li key={file.id} className={ROW}>
          <button type="button" aria-label={`เปิด ${file.fileName}`} onClick={() => onOpen(file)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 border-0 bg-transparent p-0 text-left text-text">
            <StoredTile file={file} className="size-14" />
            <span className="min-w-0 flex-1">
              <b className={NAME}>{file.fileName}</b>
              <span className={SUB}>{formatFileSize(file.fileSize)}</span>
            </span>
          </button>
          <Button variant="icon" className="flex-none border-transparent" aria-label={`ลบ ${file.fileName}`}
            onClick={() => onRemove(file)}>
            <Icon name="trash" aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** Stored files as a strip of previews, read only: a photo is a 72 px square, a PDF an icon with its name. */
export function FileStrip({ files, onOpen }) {
  if (!files || files.length === 0) return null;
  return (
    <ul aria-label="ไฟล์แนบ" className="m-0 flex list-none flex-wrap gap-2 p-0">
      {files.map((file) => (
        <li key={file.id} className="flex min-w-0">
          {isPdf(file.mimeType) ? (
            <button type="button" aria-label={`เปิด ${file.fileName}`} onClick={() => onOpen(file)}
              className="inline-flex min-h-[72px] min-w-0 max-w-[200px] cursor-pointer items-center gap-2 rounded-md border border-border bg-surface-subtle px-3 text-sm font-semibold text-text">
              <span className="flex flex-none text-danger-dark"><Icon name="fileText" aria-hidden="true" /></span>
              <span className="overflow-hidden text-ellipsis whitespace-nowrap">{file.fileName}</span>
            </button>
          ) : (
            <button type="button" aria-label={`เปิด ${file.fileName}`} onClick={() => onOpen(file)}
              className="flex cursor-pointer border-0 bg-transparent p-0">
              <StoredTile file={file} className="size-[72px]" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The "add a photo or PDF" control with its count. At 5 files it turns into a plain note. */
export function AddFilesButton({ count, onPick, busy = false }) {
  const inputId = useId();
  if (count >= MAX_FILES) {
    return (
      <p className="m-0 rounded-lg border border-dashed border-border bg-surface-subtle px-3 py-3 text-sm text-text-secondary">
        <b>ครบ 5 ไฟล์แล้ว</b> ลบไฟล์ก่อน ถ้าต้องการเปลี่ยน
      </p>
    );
  }
  return (
    <label htmlFor={inputId} aria-busy={busy ? 'true' : undefined}
      className={`flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border-[1.5px] border-dashed border-border-input bg-surface px-3 py-2 text-sm font-bold text-primary focus-within:outline focus-within:outline-2 focus-within:outline-primary ${busy ? 'cursor-progress opacity-60' : 'cursor-pointer'}`}>
      <span className="flex items-center gap-2"><Icon name="plus" aria-hidden="true" />{busy ? 'กำลังแนบไฟล์' : 'เพิ่มรูปหรือ PDF'}</span>
      <span className="text-xs font-normal text-text-muted">แนบแล้ว {count} จาก {MAX_FILES} ไฟล์</span>
      <input id={inputId} type="file" multiple accept={FILE_TYPES.join(',')} disabled={busy} className="sr-only"
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (picked.length > 0) onPick(picked);
        }} />
    </label>
  );
}

/** Files that could not be added, one line each: the name and the reason. */
export function FileProblems({ problems }) {
  if (!problems || problems.length === 0) return null;
  return (
    <ul role="alert" className="m-0 grid list-none gap-1 p-0 text-sm text-danger-dark">
      {problems.map((problem, index) => (
        <li key={`${problem.name}-${index}`} className="break-words">
          <b>{problem.name}</b> แนบไม่ได้ {problem.reason}
        </li>
      ))}
    </ul>
  );
}
