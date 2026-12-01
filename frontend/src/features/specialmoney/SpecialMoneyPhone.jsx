import { useRef } from 'react';
import { Icon } from '../../components/common/Icon.jsx';
import { formatFileSize } from '../../utils/format.js';

// Phone (≤720px) controls of the welfare request page, board M97.

/** The ประเภทคำขอ control: one select grouped like the picker the wider layouts use. */
export function PhoneTypeSelect({ groups, value, onSelect, labelledBy }) {
  return (
    <select aria-labelledby={labelledBy} value={value} onChange={(event) => onSelect(event.target.value)}>
      <option value="">เลือกประเภทคำขอ</option>
      {groups.filter((group) => group.items.length > 0).map((group) => (
        <optgroup key={group.key} label={group.label}>
          {group.items.map((type) => <option key={type.requestType} value={type.requestType}>{type.thaiLabel}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

const DROP = 'flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border-[1.5px] border-dashed border-border-input bg-surface px-3 text-phone-md font-bold text-text-secondary';

/** M97 evidence picker: the chosen file as a row with an ✕, then ถ่ายรูป / เลือกไฟล์. Same single file as the desktop field. */
export function PhoneEvidencePicker({ file, onFile }) {
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const pick = (event) => {
    onFile(event.target.files?.[0] || null);
    event.target.value = '';
  };
  return (
    <div className="grid gap-2.5">
      {file ? (
        <div className="flex items-center gap-3 py-2">
          <Icon name={file.type?.startsWith('image/') ? 'image' : 'fileText'} size={22} className="flex-none text-icon-muted" />
          <span className="flex min-w-0 flex-1 flex-col">
            <b className="truncate text-lg">{file.name}</b>
            <small className="text-sm text-text-muted">{formatFileSize(file.size)}</small>
          </span>
          <button type="button" aria-label={`เอา${file.name}ออก`} onClick={() => onFile(null)} className="grid size-11 flex-none cursor-pointer place-items-center rounded-md border-0 bg-transparent text-text-muted">
            <Icon name="close" size={18} />
          </button>
        </div>
      ) : null}
      <div className="flex gap-2">
        <button type="button" className={DROP} onClick={() => cameraRef.current?.click()}><Icon name="camera" size={20} />ถ่ายรูป</button>
        <button type="button" className={DROP} onClick={() => fileRef.current?.click()}><Icon name="paperclip" size={20} />เลือกไฟล์</button>
      </div>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={pick} />
      <input ref={fileRef} id="smr-evidence" type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" className="sr-only" tabIndex={-1} aria-label="เลือกไฟล์หลักฐาน" onChange={pick} />
    </div>
  );
}
