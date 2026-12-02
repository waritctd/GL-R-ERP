import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { PHONE_BTN, PHONE_PAD, PhoneCard, PhoneSection } from '../../components/common/phone.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';

// UX-03: the only validation rule this form has ever had — price is required and must be > 0. Every other
// field is genuinely optional; do not add required-ness here without an explicit product decision, it would
// block legitimate saves (many catalog rows are missing grade/collection/etc).
const productFormSchema = z.object({
  productCode: z.string(),
  grade: z.string(),
  collection: z.string(),
  productName: z.string(),
  color: z.string(),
  surface: z.string(),
  sizeRaw: z.string(),
  price: z.string().refine((value) => value !== '' && Number(value) > 0, 'กรุณาใส่ราคา'),
  currency: z.string(),
  priceUnit: z.string(),
});

export function ProductFormModal({ product, factoryId, factories, onClose, onSaved }) {
  const phone = useIsMobile();
  const [pickedFactory, setPickedFactory] = useState(factoryId ?? '');
  const isEdit = !!product?.priceId;
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(productFormSchema),
    defaultValues: {
      productCode: product?.productCode ?? '',
      grade:       product?.grade       ?? '',
      collection:  product?.collection  ?? '',
      productName: product?.productName ?? '',
      color:       product?.color       ?? '',
      surface:     product?.surface     ?? '',
      sizeRaw:     product?.sizeRaw     ?? '',
      price:       product?.price != null ? String(product.price) : '',
      currency:    product?.currency    ?? 'EUR',
      priceUnit:   product?.priceUnit   ?? 'per_sqm',
    },
    mode: 'onChange',
    reValidateMode: 'onChange',
  });

  async function submit(values) {
    setSubmitError('');
    if (!isEdit && factories && factoryId == null && pickedFactory === '') { setSubmitError('เลือกโรงงานก่อนบันทึก'); return; }
    // Payload shape is an API contract detail — preserved byte-identical to the pre-migration hand-rolled version:
    // every text field normalises '' -> null, price becomes a Number, currency/priceUnit pass through.
    const payload = {
      productCode: values.productCode || null,
      grade:       values.grade       || null,
      collection:  values.collection  || null,
      productName: values.productName || null,
      color:       values.color       || null,
      surface:     values.surface     || null,
      sizeRaw:     values.sizeRaw     || null,
      price:       Number(values.price),
      currency:    values.currency,
      priceUnit:   values.priceUnit,
    };
    setSaving(true);
    try {
      if (isEdit) {
        await api.catalog.updateProduct(product.priceId, payload);
      } else {
        await api.catalog.addProduct({ ...payload, factoryId: factoryId ?? (pickedFactory === '' ? undefined : Number(pickedFactory)) });
      }
      onSaved();
    } catch (err) {
      setSubmitError(err.message || 'บันทึกไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  }

  const field = (label, id, name, extra = {}) => (
    <FormField label={label} htmlFor={id} {...extra.field}>
      <input id={id} type="text" {...extra.input} {...register(name)} />
    </FormField>
  );
  const priceLabel = phone ? <>ราคา <span className="font-normal text-text-muted">(จำเป็น)</span></> : 'ราคา';
  const priceField = (
    <FormField label={priceLabel} htmlFor="pf-price" error={errors.price?.message} required={!phone}>
      <input id="pf-price" type="number" step="0.01" min="0" aria-required="true" {...register('price')} />
    </FormField>
  );
  const currencyField = (
    <FormField label="สกุลเงิน" htmlFor="pf-currency">
      <select id="pf-currency" {...register('currency')}>
        <option>EUR</option>
        <option>USD</option>
        <option>THB</option>
        <option>GBP</option>
      </select>
    </FormField>
  );
  const unitField = (
    <FormField label="หน่วย" htmlFor="pf-unit">
      <select id="pf-unit" {...register('priceUnit')}>
        <option value="per_sqm">ม²</option>
        <option value="per_piece">แผ่น</option>
        <option value="per_box">กล่อง</option>
        <option value="per_linear_m">ม.</option>
      </select>
    </FormField>
  );
  const sizeField = field('ขนาด', 'pf-size', 'sizeRaw', phone ? { field: { hint: 'เช่น 60x60, 30x90' } } : { input: { placeholder: 'เช่น 60x60, 30x90' } });
  // Adding from the phone list with "ทุกโรงงาน" on: the factory is picked here.
  const factoryField = !isEdit && factories && factoryId == null ? (
    <FormField label="โรงงาน" htmlFor="pf-factory">
      <select id="pf-factory" value={pickedFactory} onChange={(e) => setPickedFactory(e.target.value)}>
        <option value="">— เลือกโรงงาน —</option>
        {factories.map((f) => <option key={f.factoryId} value={f.factoryId}>{f.name}</option>)}
      </select>
    </FormField>
  ) : null;
  const error = submitError && <p className="text-sm text-red-600" role="alert">{submitError}</p>;

  return (
    <Modal
      title={isEdit ? 'แก้ไขสินค้า' : 'เพิ่มสินค้า'}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button type="submit" form="product-form" variant="primary" className={phone ? PHONE_BTN : undefined} disabled={saving}>
            {saving ? 'กำลังบันทึก…' : 'บันทึก'}
          </Button>
        </>
      }
    >
      {phone ? (
        <SafeForm id="product-form" onSubmit={handleSubmit(submit)} className="grid gap-[18px]" noValidate>
          <PhoneSection title="ข้อมูลสินค้า">
            <PhoneCard className={PHONE_PAD}>
              {factoryField}
              <div className="grid grid-cols-2 gap-3">{field('รหัสสินค้า', 'pf-code', 'productCode')}{field('Grade', 'pf-grade', 'grade')}</div>
              {field('Collection', 'pf-collection', 'collection')}
              {field('ชื่อสินค้า', 'pf-name', 'productName')}
            </PhoneCard>
          </PhoneSection>
          <PhoneSection title="ลักษณะ">
            <PhoneCard className={PHONE_PAD}>
              <div className="grid grid-cols-2 gap-3">{field('สี', 'pf-color', 'color')}{field('ผิว', 'pf-surface', 'surface')}</div>
              {sizeField}
            </PhoneCard>
          </PhoneSection>
          <PhoneSection title="ราคา">
            <PhoneCard className={PHONE_PAD}>
              {priceField}
              <div className="grid grid-cols-2 gap-3">{currencyField}{unitField}</div>
            </PhoneCard>
          </PhoneSection>
          {error}
        </SafeForm>
      ) : (
        <SafeForm id="product-form" onSubmit={handleSubmit(submit)} className="space-y-3" noValidate>
          {factoryField}
          <div className="grid grid-cols-2 gap-3">{field('รหัสสินค้า', 'pf-code', 'productCode')}{field('Grade', 'pf-grade', 'grade')}</div>
          {field('Collection', 'pf-collection', 'collection')}
          {field('ชื่อสินค้า', 'pf-name', 'productName')}
          <div className="grid grid-cols-2 gap-3">{field('สี', 'pf-color', 'color')}{field('ผิว', 'pf-surface', 'surface')}</div>
          {sizeField}
          <div className="grid grid-cols-3 gap-3">{priceField}{currencyField}{unitField}</div>
          {error}
        </SafeForm>
      )}
    </Modal>
  );
}
