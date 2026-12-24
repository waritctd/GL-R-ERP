import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { FormField } from '../../components/common/FormField.jsx';

export const HEAD_OFFICE = 'สำนักงานใหญ่';
const NO_BRANCH = '';
const NEW_BRANCH = '__new__';

// CustomerPrintRule#branch: a branch prints only with a company's tax id. A person's 13-digit id starts 1-8.
export const companyTaxId = (taxId) => {
  const id = String(taxId ?? '').replace(/[\s-]/g, '');
  return id !== '' && !/^[1-8]\d{12}$/.test(id);
};

/** The customer line the document prints (DocumentSheet.customerLine under CustomerPrintRule#branch). */
export function printedCustomerLine(name, branch, taxId) {
  const tax = String(taxId ?? '').trim();
  const printed = companyTaxId(tax) ? String(branch ?? '').trim() : '';
  return `${String(name ?? '').trim()}${printed ? ` (${printed})` : ''}${tax ? ` / เลขประจำตัวผู้เสียภาษี : ${tax}` : ''}`;
}

/** The branch a form starts on: the stored choice, else (a document saved before the choice existed) the branch it
 * prints today, which may be none. Only a document that does not exist yet starts on สำนักงานใหญ่. */
export function startingPrintedBranch(doc) {
  if (!doc) return HEAD_OFFICE;
  return doc.printedBranch ?? doc.customerBranch ?? '';
}

/**
 * สาขาที่พิมพ์ท้ายชื่อบริษัท (request #153), shared by the deposit notice, the remaining invoice and the billing note.
 * One list, always in this order: สำนักงานใหญ่, ไม่พิมพ์สาขา, the customer's other saved branches, + เพิ่มสาขาใหม่.
 * `value` is the branch name ('' prints none). A new branch is saved on customer `customerId` so later documents offer
 * it; without a customer record it is used on this document only. A customer with no company tax id prints no branch,
 * so the list is not shown; the line under it always shows what the document will print.
 */
export function PrintedBranchField({ idPrefix, customerId = null, customerName, taxId, value, onChange, showToast }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const nameRef = useRef(null);
  // the rep chose + เพิ่มสาขาใหม่ to type one: the caret goes straight to the field
  useEffect(() => { if (adding) nameRef.current?.focus(); }, [adding]);
  const branchesQuery = useQuery({
    queryKey: queryKeys.customerBranches(customerId),
    queryFn: () => api.customers.branches(customerId).then((r) => r.branches ?? []),
    enabled: customerId != null,
  });

  if (!String(customerName ?? '').trim()) return null;
  const hasBranch = companyTaxId(taxId);
  const current = value ?? HEAD_OFFICE;
  const saved = (customerId != null ? branchesQuery.data ?? [] : []).filter((b) => b !== HEAD_OFFICE);
  // a branch typed for this document only, or one of another customer record, still shows as the current choice
  const others = current !== HEAD_OFFICE && current !== NO_BRANCH && !saved.includes(current) ? [...saved, current] : saved;
  const selectId = `${idPrefix}-printed-branch`;
  const newId = `${idPrefix}-new-branch`;

  function closeAdding() {
    setAdding(false);
    setName('');
    setError(null);
  }

  async function applyNewBranch() {
    const branch = name.trim();
    if (!branch) {
      setError('กรุณาระบุชื่อสาขา');
      return;
    }
    if (customerId != null && branch !== HEAD_OFFICE) {
      setSaving(true);
      try {
        const res = await api.customers.addBranch(customerId, branch);
        queryClient.setQueryData(queryKeys.customerBranches(customerId), res.branches ?? []);
      } catch (err) {
        setError(err.message || 'เพิ่มสาขาไม่สำเร็จ');
        showToast?.('error', err.message || 'เพิ่มสาขาไม่สำเร็จ');
        return;
      } finally {
        setSaving(false);
      }
    }
    onChange(branch);
    closeAdding();
  }

  return (
    <div className="col-span-full grid gap-3" data-testid={`${idPrefix}-printed-branch-field`}>
      {hasBranch ? (
        <div className="grid grid-cols-2 gap-3 mobile:grid-cols-1">
          <FormField label="สาขาที่พิมพ์ท้ายชื่อบริษัท" htmlFor={selectId}>
            <select id={selectId} className="min-h-11" value={adding ? NEW_BRANCH : current}
              onChange={(e) => {
                if (e.target.value === NEW_BRANCH) {
                  setAdding(true);
                } else {
                  closeAdding();
                  onChange(e.target.value);
                }
              }}>
              <option value={HEAD_OFFICE}>{HEAD_OFFICE}</option>
              <option value={NO_BRANCH}>ไม่พิมพ์สาขา</option>
              {others.map((b) => <option key={b} value={b}>{b}</option>)}
              <option value={NEW_BRANCH}>+ เพิ่มสาขาใหม่</option>
            </select>
          </FormField>
          {adding ? (
            <div className="grid content-start gap-2">
              <FormField label="สาขาใหม่ของลูกค้านี้" htmlFor={newId} error={error}
                hint={customerId == null ? 'ลูกค้านี้ไม่ได้อยู่ในรายชื่อลูกค้า สาขานี้จะใช้กับเอกสารนี้เท่านั้น' : null}>
                <input id={newId} className="min-h-11" value={name} maxLength={100} ref={nameRef} placeholder="เช่น สาขา 00001"
                  onChange={(e) => { setName(e.target.value); setError(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyNewBranch(); } }} />
              </FormField>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" className="min-h-11" onClick={applyNewBranch} disabled={saving}>
                  {saving ? 'กำลังบันทึก…' : 'ใช้สาขานี้'}
                </Button>
                <Button variant="secondary" className="min-h-11" onClick={closeAdding} disabled={saving}>ยกเลิก</Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      <p className="m-0 text-sm text-text-muted" data-testid={`${idPrefix}-printed-customer-line`}>
        บนเอกสารจะพิมพ์ว่า{' '}
        <strong className="break-words text-text">{printedCustomerLine(customerName, current, taxId)}</strong>
      </p>
    </div>
  );
}
