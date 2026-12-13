import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/index.js';
import { Modal } from '../../components/common/Modal.jsx';
import { Button } from '../../components/common/Button.jsx';
import { ThaiAddressFields, emptyThaiAddress, completeThaiAddress } from '../locations/ThaiAddressFields.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { SearchableCombobox } from '../../components/common/SearchableCombobox.jsx';
import { QUOTATION_FIELD_IDS } from './quotationMeta.js';
import { queryKeys } from '../../api/queryKeys.js';

const EDIT_FIELDS = ['name', 'taxId', 'phone', 'address'];

function editsFrom(customer) {
  return {
    name: customer?.name ?? '',
    taxId: customer?.taxId ?? '',
    phone: customer?.phone ?? '',
    address: customer?.address ?? '',
  };
}

/** The SELECTED customer's ชื่อ / เลขที่ผู้เสียภาษี / โทร. / ที่อยู่, editable in place and saved back to the
 * customer master on blur (PUT /api/customers/{id}). History: F7 (owner, 2026-09-10) made tax id and phone
 * editable inside DealCustomerCard. */
export function CustomerDetailsFields({ customer, onChange, showToast, disabled = false }) {
  // Own local state rather than editing `customer` on every keystroke, so a half-typed value never becomes what
  // a save would snapshot.
  const [edits, setEdits] = useState(() => editsFrom(customer));
  const [savingField, setSavingField] = useState(null);
  const closeAddressEdit = () => { if (!savingField) setAddressEdit(null); };
  const queryClient = useQueryClient();
  const [addressEdit, setAddressEdit] = useState(null);
  // "ลูกค้าต่างประเทศ / ที่อยู่นอกประเทศไทย" — see the component doc above. Only meaningful while
  // `customer?.provinceCode` is set (a currently-structured customer); reset per customer below and on a refused
  // switch, so it never survives onto a different record.
  const [foreignSwitch, setForeignSwitch] = useState(false);
  // What this component itself last put into each field (the record's value, or a save's own
  // in-flight/rolled-back value) — the baseline a field is compared against to tell "still what we seeded" (safe
  // to re-seed) from "the rep typed something else" (leave it alone).
  const lastSeededRef = useRef({ id: customer?.id, ...editsFrom(customer) });

  // รหัสลูกค้า: picked from accounting's list, never typed. Empty until someone picks one.
  const codesQuery = useQuery({ queryKey: queryKeys.accountingCodes(), queryFn: () => api.customers.codes().then((r) => r.codes ?? []), staleTime: 5 * 60 * 1000 });
  const codeOptions = (codesQuery.data ?? []).map((c) => ({ code: c.code, nameTh: `${c.code} · ${c.name}` }));
  // The quotation editor can hand over a snapshot with no customerCode key while the master record loads (or when
  // it cannot be found). The picker stays locked then, so an existing code is never shown as empty and overwritten.
  const codeKnown = customer?.customerCode !== undefined;
  // What the parent holds NOW, so a failed save puts back only its own field and not an older copy of the record.
  const latestRef = useRef(customer);
  useEffect(() => { latestRef.current = customer; });
  async function saveCode(code) {
    if (!customer?.id || !codeKnown || code === (customer.customerCode ?? '')) return;
    setSavingField('customerCode');
    try {
      const res = await api.customers.update(customer.id, { customerCode: code });
      onChange(res?.customer ?? { ...customer, customerCode: code || null });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
    } catch (error) {
      showToast?.('error', error.message || 'บันทึกรหัสลูกค้าไม่สำเร็จ');
    } finally { setSavingField(null); }
  }

  async function saveAddress() {
    if (!completeThaiAddress(addressEdit)) return;
    setSavingField('address');
    try {
      const res = await api.customers.update(customer.id, addressEdit);
      // The structured-address modal is the authoritative source for ที่อยู่ once used — apply its result to the
      // field directly (and mark it clean) rather than relying on the dirty check above, since the free-text ที่อยู่
      // field may have been left dirty from typing before the modal was ever opened.
      const nextAddress = res.customer?.address ?? '';
      setEdits((prev) => ({ ...prev, address: nextAddress }));
      lastSeededRef.current = { ...lastSeededRef.current, address: nextAddress };
      onChange(res.customer);
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      setAddressEdit(null);
    } catch (error) {
      showToast?.('error', error.message || 'บันทึกที่อยู่ไม่สำเร็จ');
    } finally { setSavingField(null); }
  }

  useEffect(() => {
    // Read fields directly (not via `editsFrom(customer)`) so eslint's exhaustive-deps rule can verify this
    // against the deps array below field by field, same as the deps themselves.
    const record = {
      name: customer?.name ?? '', taxId: customer?.taxId ?? '', phone: customer?.phone ?? '',
      address: customer?.address ?? '',
    };
    // Snapshot the OLD baseline before reassigning the ref below. Closing over this snapshot instead keeps the
    // comparison correct regardless of when React actually calls the updater.
    const wasSeeded = lastSeededRef.current;
    const idChanged = customer?.id !== wasSeeded.id;
    if (idChanged) setForeignSwitch(false); // a dirty ลูกค้าต่างประเทศ toggle belonged to the OLD customer
    setEdits((prev) => {
      if (idChanged) return record; // a different customer — the rep's dirty text belonged to the old one
      const merged = { ...prev };
      for (const field of EDIT_FIELDS) {
        if (prev[field] === wasSeeded[field]) merged[field] = record[field]; // clean — take the record else: the rep has typed something else since it was seeded — keep their text
      }
      return merged;
    });
    lastSeededRef.current = { id: customer?.id, ...record };
  }, [customer?.id, customer?.name, customer?.taxId, customer?.phone, customer?.address]);

  /** Persists ONE field on blur. Sends only that field, never the whole record: the endpoint has PATCH semantics
   * (an omitted key is left alone), so a one-field PUT cannot clobber a value some other session changed
   * meanwhile. */
  async function saveField(field) {
    if (!customer?.id) return;
    const previous = customer[field] ?? '';
    // An address keeps its internal line breaks (it is printed as typed); only the ends are trimmed.
    const next = (edits[field] ?? '').trim();
    if (next === previous.trim()) return; // untouched (or re-typed identically) — no request at all
    const restore = customer;
    setSavingField(field);
    // Mark this field clean — both the ref AND the displayed text — at `next` (the value being sent) BEFORE the
    // optimistic onChange below.
    lastSeededRef.current = { ...lastSeededRef.current, [field]: next };
    setEdits((prev) => ({ ...prev, [field]: next }));
    onChange({ ...customer, [field]: next || null });
    try {
      const res = await api.customers.update(customer.id, { [field]: next });
      onChange(res?.customer ?? { ...customer, [field]: next || null });
      // Any cached customer search / record still holds the stale row.
      queryClient.invalidateQueries({ queryKey: ['customers'] });
    } catch (error) {
      onChange({ ...latestRef.current, [field]: restore[field] });
      setEdits((prev) => ({ ...prev, [field]: previous }));
      lastSeededRef.current = { ...lastSeededRef.current, [field]: previous };
      // A refused switch-to-foreign leaves the customer structured (restored above) — drop the toggle too, so the
      // textarea goes back to readOnly rather than looking "unlocked" over a value that was never actually saved.
      if (field === 'address') setForeignSwitch(false);
      showToast?.('error', error.message || 'บันทึกข้อมูลลูกค้าไม่สำเร็จ');
    } finally {
      setSavingField(null);
    }
  }

  const hint = 'แก้ไขได้ บันทึกกลับไปที่ข้อมูลลูกค้าอัตโนมัติ ใช้ต่อได้ในใบเสนอราคาถัดไป';
  return (
    <div className="grid grid-cols-2 gap-3 mobile:grid-cols-1" data-testid="customer-details">
      {/* Owner feedback (2026-09-14): "sometimes there's a typo in the name so they should be able to correct it" — a
       * plain rename of the customer MASTER record (not a different customer, not a deal reassignment), same PUT the
       * other three fields already use. */}
      <div className="col-span-full">
        <FormField label="ชื่อลูกค้า" htmlFor={QUOTATION_FIELD_IDS.customerName} hint={hint}>
          <input
            id={QUOTATION_FIELD_IDS.customerName}
            value={edits.name}
            maxLength={200}
            disabled={disabled || savingField === 'name'}
            onChange={(e) => setEdits((prev) => ({ ...prev, name: e.target.value }))}
            onBlur={() => saveField('name')}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          />
        </FormField>
      </div>
      <div className="col-span-full">
        <FormField label="รหัสลูกค้า" htmlFor="customer-code" hint="เลือกจากรายการของบัญชี เว้นว่างได้ถ้ายังไม่ทราบ"
          error={codesQuery.isError ? 'โหลดรายการรหัสลูกค้าไม่สำเร็จ ลองเปิดหน้านี้ใหม่' : undefined}>
          <SearchableCombobox id="customer-code" label="รหัสลูกค้า" value={customer?.customerCode ?? ''} options={codeOptions}
            onChange={saveCode} loading={codesQuery.isLoading} disabled={disabled || !codeKnown || Boolean(savingField)}
            placeholder="พิมพ์รหัสหรือชื่อเพื่อค้นหา…" />
        </FormField>
      </div>
      <FormField label="เลขที่ผู้เสียภาษี" htmlFor={QUOTATION_FIELD_IDS.customerTaxId}>
        <input
          id={QUOTATION_FIELD_IDS.customerTaxId}
          value={edits.taxId}
          placeholder="0105xxxxxxxxx"
          maxLength={20}
          disabled={disabled || savingField === 'taxId'}
          onChange={(e) => setEdits((prev) => ({ ...prev, taxId: e.target.value }))}
          onBlur={() => saveField('taxId')}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        />
      </FormField>
      <FormField label="โทร." htmlFor={QUOTATION_FIELD_IDS.customerPhone}>
        <input
          id={QUOTATION_FIELD_IDS.customerPhone}
          value={edits.phone}
          placeholder="02-xxx-xxxx"
          maxLength={50}
          disabled={disabled || savingField === 'phone'}
          onChange={(e) => setEdits((prev) => ({ ...prev, phone: e.target.value }))}
          onBlur={() => saveField('phone')}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        />
      </FormField>
      {/* Multi-line: the reference documents print a two-line Thai address. No Enter-to-blur here, because Enter is
       * how a second line is typed. 2000 = CreateCustomerRequest's @Size. */}
      <div className="col-span-full">
        <FormField label="ที่อยู่" htmlFor={QUOTATION_FIELD_IDS.customerAddress}>
          <textarea
            id={QUOTATION_FIELD_IDS.customerAddress}
            rows={3}
            className="min-h-20"
            value={edits.address}
            placeholder="เลขที่ ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด รหัสไปรษณีย์"
            maxLength={2000}
            disabled={disabled || savingField === 'address'}
            readOnly={Boolean(customer?.provinceCode) && !foreignSwitch}
            onChange={(e) => setEdits((prev) => ({ ...prev, address: e.target.value }))}
            onBlur={() => saveField('address')}
          />
        </FormField>
        {customer?.provinceCode ? (
          <label className="m-0 mb-1 flex items-center gap-1.5 text-2xs">
            <input
              type="checkbox"
              checked={foreignSwitch}
              disabled={disabled || savingField === 'address'}
              onChange={(e) => setForeignSwitch(e.target.checked)}
            />
            ลูกค้าต่างประเทศ / ที่อยู่นอกประเทศไทย
          </label>
        ) : null}
        <Button variant="text" disabled={disabled || Boolean(savingField)} onClick={() => {
          const draft = emptyThaiAddress();
          Object.keys(draft).forEach((key) => { draft[key] = customer[key] ?? ''; });
          setAddressEdit(draft);
        }}>แก้ไขที่อยู่แบบแยกจังหวัด</Button>
        {addressEdit ? <Modal title="แก้ไขที่อยู่ลูกค้า" onClose={closeAddressEdit} footer={(
          <div className="flex flex-wrap justify-end gap-2">
            <Button disabled={!completeThaiAddress(addressEdit) || Boolean(savingField)} loading={savingField === 'address'} onClick={saveAddress}>บันทึกที่อยู่</Button>
            <Button variant="secondary" disabled={Boolean(savingField)} onClick={closeAddressEdit}>ยกเลิก</Button>
          </div>
        )}>
          {!customer.provinceCode && customer.address ? <p className="mb-3 whitespace-pre-wrap text-sm text-text-muted">ที่อยู่เดิม: {customer.address}</p> : null}
          <ThaiAddressFields value={addressEdit} onChange={(patch) => setAddressEdit((prev) => ({ ...prev, ...patch }))} disabled={Boolean(savingField)} />
        </Modal> : null}
      </div>
    </div>
  );
}
