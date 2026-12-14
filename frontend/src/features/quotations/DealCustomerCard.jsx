/* Hallmark · genre: modern-minimal · macrostructure: Workbench · design-system: design.md · designed-as-app · pre-emit critique: P4 H4 E4 S4 R4 V4 */
import { useEffect, useRef, useState } from 'react';
import { ThaiAddressFields, emptyThaiAddress, completeThaiAddress } from '../locations/ThaiAddressFields.jsx';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PHONE_RADIO_ROW, PhoneRadioMark } from '../../components/common/phone.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { dealStageLabel, entryChannelLabel } from '../../utils/format.js';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { CustomerDetailsFields } from './CustomerDetailsFields.jsx';
import { DealPicker } from './DealPicker.jsx';
import { QUOTATION_RECIPIENT_OPTIONS } from './quotationMeta.js';
import { DESK_PICK } from './deskForm.js';
import { recipientRouteRefusal, useStageCatalog } from '../tickets/stageCatalog.js';
import { InfoNote } from '../tickets/dealDialogParts.jsx';
import { PhoneMark } from '../salesBoard/fieldMarks.jsx';

// The app's one pill-choice voice (ช่องทางรับงาน below, and the ดีล / ผู้รับ choices): indigo tint
// when chosen, --radius-md, 38px desktop / 44px phone. `whitespace-nowrap` keeps a Thai label on
// one line — the ROW wraps on a narrow screen, never the label.
const PILL_BASE = 'min-h-[38px] mobile:min-h-[44px] whitespace-nowrap rounded-md border px-3 text-xs font-bold';
const PILL_ON = 'border-primary bg-primary/10 text-primary';
const PILL_OFF = 'border-border bg-surface';

// "ดีล" step: which way the quotation gets its deal.
const DEAL_MODES = [
  { code: 'pick', label: 'เลือกงานที่มีอยู่' },
  { code: 'create', label: 'สร้างงานใหม่' },
];

// Boards M22 / DK08 list the buyer first.
const RECIPIENT_CHOICES = [...QUOTATION_RECIPIENT_OPTIONS].reverse();

/**
 * ผู้รับใบเสนอราคา* — three pill radios in S-order (ผู้ออกแบบ · เจ้าของโครงการ · ผู้ซื้อ / ผู้รับเหมา),
 * required on a direct quotation (the server 400s a DEAL_DIRECT create without one; the PDF prints
 * its เรียน line from it). A real radiogroup: one tab stop (roving tabindex), arrow keys move the
 * choice, every pill keeps the global :focus-visible ring. Exported for the editor's existing-DRAFT
 * path, which renders the same field inside ข้อมูลลูกค้าและผู้ขาย.
 *
 * This field does not move — or promise to move — the deal's stage (the deal-stage rule is owned
 * elsewhere).
 *
 * Off-route recipient (owner ruling 2026-11-07): the server 409s a direct quotation addressed to a party off the
 * deal's route, so that party's pill is DISABLED and the reason is printed under the pills in the server's own
 * sentence (DESIGN.md §14: a disabled action says why). `entryChannel` is the deal's channel (on the new-deal
 * card: the one being chosen there); the route is READ from the served stage catalog, never a local table.
 * With no `entryChannel`, or a channel with no route (UNSPECIFIED), every pill stays enabled. A stored
 * recipient that is now off-route stays checked (the server accepts it unchanged) but cannot be re-picked.
 */
export function QuotationRecipientField({ value, onChange, error, idPrefix = 'quotation-recipient', entryChannel = null, desk = false }) {
  const { catalog } = useStageCatalog();
  const reasons = RECIPIENT_CHOICES.map((o) => (entryChannel ? recipientRouteRefusal(catalog, entryChannel, o.code) : null));
  const groupId = `${idPrefix}-group`;
  const enabledIndexes = reasons.map((reason, index) => (reason ? -1 : index)).filter((index) => index >= 0);
  const checkedIndex = RECIPIENT_CHOICES.findIndex((o) => o.code === value);
  const focusIndex = enabledIndexes.includes(checkedIndex) ? checkedIndex : enabledIndexes[0];
  const optionRefs = useRef([]);
  const phone = useIsMobile();

  function choose(index) {
    const option = RECIPIENT_CHOICES[index];
    onChange(option.code);
    optionRefs.current[index]?.focus();
  }

  function handleKeyDown(event, index) {
    // Arrow keys step over the disabled (off-route) pills.
    const at = enabledIndexes.indexOf(index);
    const last = enabledIndexes.length - 1;
    const next = {
      ArrowRight: enabledIndexes[at === last ? 0 : at + 1],
      ArrowDown: enabledIndexes[at === last ? 0 : at + 1],
      ArrowLeft: enabledIndexes[at <= 0 ? last : at - 1],
      ArrowUp: enabledIndexes[at <= 0 ? last : at - 1],
      Home: enabledIndexes[0],
      End: enabledIndexes[last],
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    choose(next);
  }

  return (
    <FormField label={desk ? null : 'ผู้รับใบเสนอราคา'} htmlFor={groupId} required error={error}>
      <div
        id={groupId}
        role="radiogroup"
        aria-label="ผู้รับใบเสนอราคา"
        className={desk ? DESK_PICK : phone ? 'grid gap-2' : 'flex flex-wrap gap-2'}
      >
        {RECIPIENT_CHOICES.map((option, index) => (
          <button
            key={option.code}
            ref={(node) => { optionRefs.current[index] = node; }}
            id={`${idPrefix}-${option.code}`}
            type="button"
            role="radio"
            aria-checked={value === option.code}
            disabled={Boolean(reasons[index])}
            title={reasons[index] ?? undefined}
            tabIndex={index === focusIndex ? 0 : -1}
            className={cn(PILL_BASE, value === option.code ? PILL_ON : PILL_OFF, phone && PHONE_RADIO_ROW, reasons[index] && 'cursor-not-allowed opacity-50')}
            onClick={() => choose(index)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {phone ? <PhoneRadioMark on={value === option.code} /> : null}
            {option.label}
          </button>
        ))}
      </div>
      {/* A persistent polite live region: the reasons are announced when they appear, and the empty
          region takes no space when there are none. 13px (text-sm), info tone, icon + words: status
          is text, never colour alone (DESIGN.md §2.7). One line per disabled pill. */}
      <div role="status" aria-live="polite">
        {reasons.filter(Boolean).map((reason) => (
          <p key={reason} className="mt-1.5 mb-0 flex items-start gap-1.5 text-sm text-info">
            <Icon name="info" size={14} className="mt-[3px] shrink-0" />
            <span>{reason}</span>
          </p>
        ))}
      </div>
    </FormField>
  );
}

/** ช่องทางรับงาน of an existing deal, read-only (the desktop board shows it under ผู้รับใบเสนอราคา). */
export function DealChannelField({ label }) {
  return (
    <FormField label="ช่องทางรับงาน">
      <div className="flex min-h-[40px] items-center rounded-md border-[1.5px] border-solid border-border-input px-3 text-md">{label}</div>
    </FormField>
  );
}

/** The noun for each ผู้รับใบเสนอราคา role, as it reads after "เป็น" / "เสนอแก่". */
const RECIPIENT_ROLE_NOUN = { DESIGNER: 'ผู้ออกแบบ', OWNER: 'เจ้าของโครงการ', BUYER: 'ผู้รับเหมา' };

/**
 * "โครงการนี้มีดีลของคุณอยู่แล้ว" (deal-party-model.md, prototype screen 4). The rep picked a project
 * that already has one of their own open, pre-outcome deals (GET /tickets/open-for-project): one
 * project is one deal, so the default is to add this customer to it as another contractor. Linking
 * is never automatic: "สร้างดีลใหม่แยกต่างหาก" keeps today's path for a genuinely separate job.
 */
export function ExistingDealNotice({
  deal, customerName, recipientType = 'BUYER', repName, choice, onChoice, moreCount = 0,
}) {
  const stage = dealStageLabel(deal.salesStage);
  const buyers = (deal.parties ?? []).filter((p) => p.role === 'BUYER');
  // Not every quotation is for a contractor: the role is the ผู้รับใบเสนอราคา the rep picked.
  const roleLabel = RECIPIENT_ROLE_NOUN[recipientType] ?? RECIPIENT_ROLE_NOUN.BUYER;
  const isBuyer = (recipientType || 'BUYER') === 'BUYER';
  const alreadyBidding = buyers.some((p) => p.customerName === customerName);
  const resultCount = (deal.buyerCount ?? buyers.length) + (alreadyBidding ? 0 : 1);
  const choices = [
    {
      value: 'existing',
      title: `เพิ่ม ${customerName} เป็น${roleLabel}ในงานเดิม (แนะนำ)`,
      hint: isBuyer
        ? 'งานนับใน pipeline ครั้งเดียว · ใบเสนอราคาได้เลขใหม่ของตัวเอง · ผลประมูลบันทึกต่อราย'
        : 'งานนับใน pipeline ครั้งเดียว · ใบเสนอราคาได้เลขใหม่ของตัวเอง',
    },
    {
      value: 'new',
      title: 'สร้างงานใหม่แยกต่างหาก',
      hint: 'ใช้เมื่อเป็นคนละงาน คนละขอบเขต แม้ชื่อโครงการเหมือนกัน',
    },
  ];
  return (
    <div role="group" aria-labelledby="existing-deal-title" data-testid="existing-deal-notice" className="mt-4 grid gap-3 rounded-md border border-info-border bg-info-bg p-3.5 text-sm">
      <div id="existing-deal-title" className="flex items-center gap-2 font-extrabold text-info-dark">
        <Icon name="info" size={16} className="shrink-0" />
        โครงการนี้มีงานของคุณอยู่แล้ว
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-surface px-3 py-2">
        <code className="text-xs text-text-muted">{deal.code}</code>
        <strong className="text-text">{deal.projectName}</strong>
        {repName ? <span className="text-text-secondary">{repName}</span> : null}
        <StatusBadge tone="info">{`${deal.buyerCount ?? buyers.length} ผู้รับเหมา`}</StatusBadge>
        {buyers.length ? <span className="text-xs text-text-muted">{buyers.map((p) => p.customerName).join(' · ')}</span> : null}
        <StatusBadge tone={stage.tone}>{stage.label}</StatusBadge>
      </div>
      <div role="radiogroup" aria-label="เลือกงานเดิมหรือสร้างงานใหม่" className="grid gap-2">
        {choices.map((option) => (
          <label
            key={option.value}
            aria-label={option.title}
            className={cn(
              'flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border bg-surface px-3 py-2.5',
              choice === option.value ? 'border-primary' : 'border-border',
            )}
          >
            <input
              type="radio"
              name="existing-deal-choice"
              className="mt-1 h-4 w-4 shrink-0"
              checked={choice === option.value}
              onChange={() => onChoice(option.value)}
            />
            <span className="flex flex-col gap-0.5">
              <strong className="text-text">{option.title}</strong>
              <span className="text-xs text-text-muted">{option.hint}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="m-0 text-xs font-bold text-info-dark" data-testid="existing-deal-result">
        {choice === 'existing'
          ? `จะสร้างใบเสนอราคาใหม่ภายใต้ ${deal.code}${isBuyer ? ` · ผู้รับเหมา ${resultCount} ราย` : ` · เสนอแก่${roleLabel}`}`
          : 'จะสร้างงานใหม่และใบเสนอราคาใหม่ · งานนี้จะนับแยกใน pipeline'}
        {moreCount > 0 ? ` (โครงการนี้มีงานของคุณอีก ${moreCount} งาน)` : ''}
      </p>
    </div>
  );
}

// ช่องทางรับงาน: the three real channels th.co.glr.hr.ticket.EntryChannel
// accepts as INPUT. UNSPECIFIED is deliberately NOT offered — it is the stored default, and the
// server refuses it as a setEntryChannel input — so it is never a button, matching
// TicketCreateModal.jsx's own ENTRY_CHANNEL_OPTIONS. The form's initial value stays UNSPECIFIED
// (nothing pressed) until the rep picks one.
const ENTRY_CHANNEL_CODES = ['DESIGNER_LED', 'OWNER_DIRECT', 'BUYER_DIRECT'];

const PlainShell = ({ children }) => <div>{children}</div>;

function emptyNewCustomer() {
  return { name: '', taxId: '', phone: '', address: '', ...emptyThaiAddress() };
}

/**
 * "ลูกค้าและโครงการ" -- the inline deal-creation card at the top of QuotationEditorPage when a
 * sales rep opens `/quotations/new` with no `?ticket=`. Lets the rep pick or create a customer, then a project under it, then
 * pick the entry channel -- everything TicketService.create needs that isn't already implied by
 * the quotation items themselves. The parent owns the selected values (`value`/`onChange`, the
 * same controlled-field contract QuotationItemRow.jsx uses for its own patch-upward pattern); this
 * component owns only its own transient search/create UI state, exactly like QuotationItemRow's
 * catalog typeahead.
 *
 * This card does not collect the ผู้ติดต่อ: the editor renders the shared QuotationContactPicker
 * itself, next to this card, on both the inline-create and ?ticket= paths. The ผู้ติดต่อ is picked
 * per quotation (`contactId`) and prints after "เรียน" (never in the ผู้สั่งซื้อ signature slot);
 * the deal's own contact is never inherited.
 *
 * This card is step 1, "ดีล". With `onModeChange` set (the editor always sets it) it leads with a
 * two-way choice — เลือกดีลที่มีอยู่ (DealPicker, which turns the page into the existing ?ticket=
 * path) or สร้างดีลใหม่ (everything below) — then ผู้รับใบเสนอราคา* for either branch. ช่องทางรับงาน
 * belongs to a NEW deal only. Without `onModeChange` the card behaves as the plain customer/project
 * card (`mode` defaults to 'create'), which is what its older tests exercise.
 *
 * `pickOnly`: only the customer and project boxes. "เปลี่ยนลูกค้า" re-points an existing deal, so the
 * customer-record fields (the editor already shows them), the entry channel and the recipient are not
 * its business.
 */
export function DealCustomerCard({
  value, onChange, errors, showToast, suggestedProjectName = '', belowProject = null, pickOnly = false,
  user = null, mode = 'create', onModeChange = null, selectedDeal = null,
  // deal-party-model.md: the "โครงการนี้มีดีลของคุณอยู่แล้ว" node (ExistingDealNotice), rendered under
  // the customer and project; `attachingToDeal` hides ช่องทางรับงาน, which belongs to a NEW deal only.
  existingDealNotice = null, attachingToDeal = false,
  // Per-party live quotation for DealPicker's notice (undefined = the deal-wide summary field).
  selectedDealLive,
  // Desktop (>=1041px) look: ผู้รับ and ช่องทาง get their own panel, and `jobExtra` (ลูกค้า/โครงการ of
  // the picked deal) joins the งาน panel.
  desk = false, jobExtra = null,
  // A host page that owns the งาน panel and asks for ผู้รับ itself (คำขอราคา): no own panel, no ผู้รับใบเสนอราคา.
  bare = false, hideRecipient = false,
}) {
  const { customer, project, entryChannel } = value;
  const phone = useIsMobile();
  const creating = mode === 'create';

  // ── ลูกค้า typeahead ──────────────────────────────────────────────────────────────────────
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerResults, setCustomerResults] = useState([]);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [customerLoading, setCustomerLoading] = useState(false);
  // A PER-INSTANCE debounce timer ref, not a module-level singleton -- see
  // QuotationItemRow.jsx's own comment on why a shared timer is the wrong shape once more than
  // one of these could ever be on screen.
  const customerTimer = useRef(null);
  useEffect(() => () => clearTimeout(customerTimer.current), []);

  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCustomer, setNewCustomer] = useState(emptyNewCustomer());
  const [savingCustomer, setSavingCustomer] = useState(false);
  // Foreign-customer toggle inside เพิ่มลูกค้าใหม่: a customer outside Thailand has no
  // จังหวัด/เขต/แขวง to pick, so ThaiAddressFields' three `required` comboboxes could never be
  // satisfied. Checking this box swaps the structured fields for a plain textarea and, on save,
  // sends a payload with every structured field OMITTED (not merely blank -- CustomerController
  // #structured / mockApi's own structuredCustomerAddress both treat a present-but-empty string as
  // "structured", matching `Objects::nonNull`) so the backend takes its non-structured
  // `customers.create(name, taxId, address, branch, phone)` path (CustomerController ~73-77).
  const [foreignCustomer, setForeignCustomer] = useState(false);

  // The SELECTED customer's เลขที่ผู้เสียภาษี / โทร. / ที่อยู่ are edited through the shared
  // CustomerDetailsFields (see its own doc) — the editor renders the same component on the paths
  // where this card is absent.

  // ── โครงการ / ผู้ติดต่อ, loaded once a customer is selected ─────────────────────────────────
  const [projectOptions, setProjectOptions] = useState([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [savingProject, setSavingProject] = useState(false);

  // โครงการ type-ahead: the full list is already fetched once per
  // customer above (`api.customers.projects`), so this filters CLIENT-SIDE over that already-loaded
  // array rather than adding a search endpoint -- there is no per-keystroke request to debounce.
  // Interaction mirrors the ลูกค้า combobox above (input + `role="listbox"` popup, a chip once
  // something is picked) but adds real keyboard support, which that one does not have: arrow keys
  // move a highlighted row (tracked as an index, not DOM focus, so typing and navigating both stay
  // on the input -- the standard ARIA 1.2 combobox pattern), Enter picks the highlighted row (or
  // opens "เพิ่มโครงการใหม่" when that row is highlighted), Escape closes the popup without
  // picking anything.
  const [projectSearch, setProjectSearch] = useState('');
  const [projectOpen, setProjectOpen] = useState(false);
  const [projectActiveIndex, setProjectActiveIndex] = useState(-1);
  const trimmedProjectSearch = projectSearch.trim().toLowerCase();
  const filteredProjects = trimmedProjectSearch
    ? projectOptions.filter((p) => p.name.toLowerCase().includes(trimmedProjectSearch))
    : projectOptions;
  // The first keyboard row is always "+ เพิ่มโครงการใหม่", followed by the real projects.
  const projectRowCount = filteredProjects.length + 1;

  function openProjectDropdown() {
    if (!customer) return;
    setProjectOpen(true);
  }

  function closeProjectDropdown() {
    setProjectOpen(false);
    setProjectActiveIndex(-1);
  }

  function selectProject(next) {
    onChange({ project: next });
    setProjectSearch('');
    closeProjectDropdown();
  }

  function openNewProjectFromDropdown() {
    // Seed, same idea as เพิ่มลูกค้าใหม่ below: start the new-project name from whatever
    // the rep already typed into the filter instead of a blank field.
    setNewProjectName(projectSearch.trim());
    setShowNewProject(true);
    closeProjectDropdown();
  }

  function handleProjectKeyDown(e) {
    if (!customer) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!projectOpen) { openProjectDropdown(); return; }
      setProjectActiveIndex((i) => (i + 1) % projectRowCount);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!projectOpen) { openProjectDropdown(); return; }
      setProjectActiveIndex((i) => (i - 1 + projectRowCount) % projectRowCount);
    } else if (e.key === 'Enter') {
      if (!projectOpen || projectActiveIndex === -1) return;
      e.preventDefault();
      if (projectActiveIndex === 0) {
        openNewProjectFromDropdown();
      } else {
        selectProject(filteredProjects[projectActiveIndex - 1]);
      }
    } else if (e.key === 'Escape' && projectOpen) {
      e.preventDefault();
      closeProjectDropdown();
    }
  }

  useEffect(() => {
    if (!customer) {
      setProjectOptions([]);
      return undefined;
    }
    let cancelled = false;
    setProjectsLoading(true);
    api.customers.projects(customer.id)
      .then((pr) => { if (!cancelled) setProjectOptions(pr.projects ?? []); })
      .catch(() => { if (!cancelled) setProjectOptions([]); })
      .finally(() => { if (!cancelled) setProjectsLoading(false); });
    return () => { cancelled = true; };
  }, [customer]);

  function debouncedCustomerSearch(q) {
    clearTimeout(customerTimer.current);
    customerTimer.current = setTimeout(async () => {
      setCustomerLoading(true);
      try {
        const res = await api.customers.search(q);
        setCustomerResults(res.customers ?? []);
      } catch {
        // typeahead only -- a failed search just shows no results, not an error toast
      } finally {
        setCustomerLoading(false);
      }
    }, 280);
  }

  function selectCustomer(next) {
    // Picking a NEW customer always resets โครงการ -- it was scoped to the previous customer and cannot carry
    // over. Also drops any in-progress โครงการ filter text/popup state, which otherwise would go on filtering the
    // NEW customer's project list.
    onChange({ customer: next, project: null });
    setCustomerSearch('');
    setCustomerResults([]);
    setCustomerOpen(false);
    setShowNewCustomer(false);
    // "คัดลอกเป็นใบใหม่" (QuotationEditorPage): the copied quotation's project name is offered
    // here, as if the rep had typed it -- so the box filters this customer's projects to that name,
    // and "เพิ่มโครงการใหม่" opens already carrying it. Blank on every ordinary visit, which is
    // exactly the reset this line always did.
    setProjectSearch(suggestedProjectName);
    closeProjectDropdown();
  }

  function clearCustomer() {
    onChange({ customer: null, project: null });
    setProjectSearch('');
    closeProjectDropdown();
  }

  function closeNewCustomer() {
    if (savingCustomer) return;
    setShowNewCustomer(false);
    setNewCustomer(emptyNewCustomer());
    setForeignCustomer(false);
  }

  function closeNewProject() {
    if (savingProject) return;
    setShowNewProject(false);
    setNewProjectName('');
  }

  async function handleCreateCustomer() {
    if (!newCustomer.name.trim()) return;
    if (!foreignCustomer && !completeThaiAddress(newCustomer)) return;
    setSavingCustomer(true);
    try {
      // Foreign mode omits every structured field entirely (not just blanks them) -- see the foreignCustomer state
      // comment above for why that distinction is what actually reaches the backend's non-structured create() path.
      const res = await api.customers.create(foreignCustomer ? {
        name: newCustomer.name.trim(),
        taxId: newCustomer.taxId.trim() || null,
        address: newCustomer.address.trim() || null,
        phone: newCustomer.phone.trim() || null,
      } : {
        name: newCustomer.name.trim(),
        taxId: newCustomer.taxId.trim() || null,
        addressLine: newCustomer.addressLine.trim(),
        provinceCode: newCustomer.provinceCode,
        districtCode: newCustomer.districtCode,
        subdistrictCode: newCustomer.subdistrictCode,
        postalCode: newCustomer.postalCode || null,
        phone: newCustomer.phone.trim() || null,
      });
      selectCustomer(res.customer);
      setNewCustomer(emptyNewCustomer());
      setForeignCustomer(false);
    } catch (error) {
      showToast?.('error', error.message || 'เพิ่มลูกค้าใหม่ไม่สำเร็จ');
    } finally {
      setSavingCustomer(false);
    }
  }

  async function handleCreateProject() {
    if (!customer || !newProjectName.trim()) return;
    setSavingProject(true);
    try {
      const res = await api.customers.createProject(customer.id, { name: newProjectName.trim() });
      setProjectOptions((prev) => [...prev, res.project]);
      selectProject(res.project);
      setNewProjectName('');
      setShowNewProject(false);
    } catch (error) {
      showToast?.('error', error.message || 'เพิ่มโครงการใหม่ไม่สำเร็จ');
    } finally {
      setSavingProject(false);
    }
  }

  // The new-customer and new-project dialogs keep their buttons in the body on wider screens and in the sheet's footer on a
  // phone (M55); the same two buttons either way.
  const newCustomerFooter = (
    <>
      <Button variant="primary" size={phone ? 'md' : 'sm'} loading={savingCustomer} disabled={!newCustomer.name.trim() || (!foreignCustomer && !completeThaiAddress(newCustomer)) || savingCustomer} onClick={handleCreateCustomer}>
        บันทึกลูกค้าใหม่
      </Button>
      <Button variant="secondary" size={phone ? 'md' : 'sm'} disabled={savingCustomer} onClick={closeNewCustomer}>
        ยกเลิก
      </Button>
    </>
  );
  const newProjectFooter = (
    <>
      <Button variant="primary" size={phone ? 'md' : 'sm'} loading={savingProject} disabled={!newProjectName.trim() || savingProject} onClick={handleCreateProject}>
        เพิ่มโครงการ
      </Button>
      <Button variant="secondary" size={phone ? 'md' : 'sm'} disabled={savingProject} onClick={closeNewProject}>
        ยกเลิก
      </Button>
    </>
  );
  // M54: เปลี่ยนลูกค้า on a phone is a plain sheet body, not a titled card inside the sheet.
  const Shell = bare || (pickOnly && phone) ? PlainShell : Panel;
  const channelBlock = creating && !pickOnly && !attachingToDeal;
  const pickedChannel = !creating && selectedDeal?.entryChannel && selectedDeal.entryChannel !== 'UNSPECIFIED'
    ? entryChannelLabel(selectedDeal.entryChannel).label : null;

  // ช่องทางรับงาน — a NEW deal's own field (a real channel is required, UNSPECIFIED is no
  // longer offered, and a missing one shows its error here). Only on the สร้างดีลใหม่ branch: a
  // picked deal already has its channel.
  const channelPills = channelBlock ? (
    <div className={desk ? undefined : 'mt-4'}>
      <span className={desk ? 'mb-[5px] block text-sm font-bold text-text-secondary' : 'mb-1 block text-xs'}>ช่องทางรับงาน</span>
      <div id="deal-entry-channel" role="group" aria-label="ช่องทางรับงาน" aria-describedby={errors?.entryChannel ? 'deal-entry-channel-error' : undefined} tabIndex={-1} className="flex flex-wrap gap-2">
        {ENTRY_CHANNEL_CODES.map((code) => (
          <button
            key={code}
            type="button"
            aria-pressed={entryChannel === code}
            className={cn(PILL_BASE, entryChannel === code ? PILL_ON : PILL_OFF)}
            onClick={() => onChange({ entryChannel: code })}
          >
            {entryChannelLabel(code).label}
          </button>
        ))}
      </div>
      {errors?.entryChannel ? <p id="deal-entry-channel-error" role="alert" className="mt-1 text-xs text-danger">{errors.entryChannel}</p> : null}
    </div>
  ) : null;

  // ผู้รับใบเสนอราคา* — both branches, below the deal choice and (on a new deal) below
  // ช่องทางรับงาน. Required on a direct quotation (S2-B1). No stage promise: which stage the deal
  // sits at is owned elsewhere (owner ruling 2026-09-30, slice-2 scope reduction). The route the
  // off-route pills are judged against is the channel being chosen here on a NEW deal, the picked
  // deal's own channel otherwise (owner ruling 2026-11-07).
  const recipient = pickOnly || hideRecipient ? null : (
    <QuotationRecipientField
      desk={desk}
      value={value.recipientType ?? ''}
      onChange={(code) => onChange({ recipientType: code })}
      error={errors?.recipient}
      entryChannel={creating ? entryChannel : (selectedDeal?.entryChannel ?? null)}
    />
  );

  return (
    <>
    <Shell title="งาน" actions={desk && !selectedDeal ? <span className="text-xs text-text-muted">ต้องเลือกงานก่อน</span> : null}>
      {onModeChange ? (
        // A segmented choice, not a modal (DESIGN.md §16): both branches live on this one panel. aria-pressed toggle
        // buttons in the same pill voice as ช่องทางรับงาน.
        <div role="group" aria-label="วิธีเลือกงาน" className={desk ? cn(DESK_PICK, 'mb-3.5 max-w-[460px]') : 'mb-4 flex flex-wrap gap-2'}>
          {DEAL_MODES.map((option) => (
            <button
              key={option.code}
              type="button"
              aria-pressed={mode === option.code}
              className={cn(PILL_BASE, 'text-sm', mode === option.code ? PILL_ON : PILL_OFF)}
              onClick={() => { if (mode !== option.code) onModeChange(option.code); }}
            >
              {option.label}
            </button>
          ))}
        </div>
      ) : null}

      {!creating ? (
        <DealPicker user={user} selected={selectedDeal} recipientType={value.recipientType} liveOverride={selectedDealLive} error={errors?.deal} showToast={showToast} />
      ) : null}

      {creating ? (
      <>
      <div className="grid grid-cols-2 gap-3 mobile:grid-cols-1">
        <div className="relative">
          <FormField label="ลูกค้า" htmlFor="deal-customer" required phoneMarks error={errors?.customer}>
            {customer ? (
              <div className="flex items-center gap-2 rounded-md border border-border-muted bg-surface-muted px-2.5 py-1.5 text-sm">
                <span className="flex-1">
                  <strong>{customer.name}</strong>
                  {customer.taxId ? <span className="ml-1.5 text-xs text-text-muted">({customer.taxId})</span> : null}
                </span>
                <button
                  type="button"
                  onClick={clearCustomer}
                  className="cursor-pointer border-0 bg-transparent p-0 text-text-faint mobile:min-h-11 mobile:px-2 mobile:text-base mobile:font-bold mobile:text-link"
                  aria-label="ล้างลูกค้าที่เลือก"
                >
                  {phone && pickOnly ? 'ล้าง' : <Icon name="close" size={14} />}
                </button>
              </div>
            ) : (
              <input
                id="deal-customer"
                autoComplete="off"
                placeholder="พิมพ์ค้นหาชื่อบริษัท / ลูกค้า…"
                value={customerSearch}
                onChange={(e) => {
                  setCustomerSearch(e.target.value);
                  setCustomerOpen(true);
                  debouncedCustomerSearch(e.target.value);
                }}
                onFocus={() => { setCustomerOpen(true); debouncedCustomerSearch(customerSearch); }}
                onBlur={() => setTimeout(() => setCustomerOpen(false), 150)}
              />
            )}
          </FormField>
          {!customer && customerOpen ? (
            // `list-none pl-0`: this renders as a real bulleted list without it — measured list-style-type `disc` with a
            // 40 px padding-inline-start, so every suggestion sat behind a bullet and indented off the popup's left edge.
            <ul
              id="customer-typeahead-list"
              role="listbox"
              aria-label="ผลการค้นหาลูกค้า"
              className="absolute z-10 mt-1 max-h-64 w-full list-none overflow-auto rounded-md border border-border bg-surface pl-0 shadow-[var(--shadow-lg-heavy)]"
            >
              <li className="sticky top-0 z-10 border-b border-border-subtle bg-surface-muted">
                <button
                  type="button"
                  className="flex w-full items-center gap-1.5 border-0 bg-transparent px-3 py-2 text-left text-xs font-bold text-link mobile:min-h-11 mobile:text-base"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    // Keep the name the rep already typed in the search box when opening the create form, so adding a new customer
                    // does not require retyping it.
                    setNewCustomer((p) => ({ ...p, name: customerSearch.trim() }));
                    setShowNewCustomer(true);
                    setCustomerOpen(false);
                  }}
                >
                  <Icon name="plus" size={13} />
                  เพิ่มลูกค้าใหม่
                </button>
              </li>
              {customerLoading ? <li role="presentation" className="px-3 py-2 text-xs text-text-muted">กำลังค้นหา…</li> : null}
              {!customerLoading && customerResults.length === 0 ? (
                <li role="presentation" className="px-3 py-2 text-xs text-text-muted">ไม่พบข้อมูล</li>
              ) : null}
              {customerResults.map((c) => (
                // The OPTION is the button, not the : a listbox child must be an option, and putting the role on the wrapper
                // would nest an interactive control inside one.
                <li key={c.id} role="presentation">
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="block w-full border-0 bg-transparent px-3 py-2 text-left text-xs text-text hover:bg-surface-hover mobile:min-h-11 mobile:text-base"
                    onMouseDown={(e) => { e.preventDefault(); selectCustomer(c); }}
                  >
                    <strong>{c.name}</strong>
                    {c.customerCode ? <span className="block text-2xs text-text-muted">รหัส {c.customerCode}</span> : null}
                    {c.taxId ? <span className="block text-2xs text-text-muted">เลขภาษี {c.taxId}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="relative">
          <FormField label="โครงการ" htmlFor="deal-project" required phoneMarks error={errors?.project}>
            {project ? (
              <div className="flex items-center gap-2 rounded-md border border-border-muted bg-surface-muted px-2.5 py-1.5 text-sm">
                <span className="flex-1">{project.name}</span>
                <button
                  type="button"
                  onClick={() => { onChange({ project: null }); setProjectSearch(''); }}
                  className="cursor-pointer border-0 bg-transparent p-0 text-text-faint"
                  aria-label="ล้างโครงการที่เลือก"
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            ) : (
              <input
                id="deal-project"
                role="combobox"
                autoComplete="off"
                disabled={!customer}
                aria-expanded={projectOpen}
                aria-controls="project-typeahead-list"
                aria-autocomplete="list"
                aria-activedescendant={projectOpen && projectActiveIndex >= 0
                  ? (projectActiveIndex === 0 ? 'project-new-option' : `project-option-${projectActiveIndex}`)
                  : undefined}
                placeholder={customer ? (projectsLoading ? 'กำลังโหลด…' : 'พิมพ์ค้นหาโครงการ…') : 'เลือกลูกค้าก่อน'}
                value={projectSearch}
                onChange={(e) => { setProjectSearch(e.target.value); setProjectActiveIndex(-1); openProjectDropdown(); }}
                onFocus={openProjectDropdown}
                onBlur={() => setTimeout(closeProjectDropdown, 150)}
                onKeyDown={handleProjectKeyDown}
              />
            )}
          </FormField>
          {!project && projectOpen && customer ? (
            <ul
              id="project-typeahead-list"
              role="listbox"
              aria-label="ผลการค้นหาโครงการ"
              className={cn('absolute z-10 mt-1 max-h-64 w-full list-none overflow-auto rounded-md border border-border bg-surface pl-0 shadow-[var(--shadow-lg-heavy)]', pickOnly && 'mobile:static mobile:shadow-none')}
            >
              <li className="sticky top-0 z-10 border-b border-border-subtle bg-surface-muted">
                <button
                  type="button"
                  id="project-new-option"
                  role="option"
                  aria-selected={projectActiveIndex === 0}
                  className="flex w-full items-center gap-1.5 border-0 bg-transparent px-3 py-2 text-left text-xs font-bold text-link mobile:min-h-11 mobile:text-base"
                  onMouseEnter={() => setProjectActiveIndex(0)}
                  onMouseDown={(e) => { e.preventDefault(); openNewProjectFromDropdown(); }}
                >
                  <Icon name="plus" size={13} />
                  เพิ่มโครงการใหม่
                </button>
              </li>
              {projectsLoading ? <li role="presentation" className="px-3 py-2 text-xs text-text-muted">กำลังโหลด…</li> : null}
              {!projectsLoading && filteredProjects.length === 0 ? (
                <li role="presentation" className="px-3 py-2 text-xs text-text-muted">ไม่พบโครงการ</li>
              ) : null}
              {filteredProjects.map((p, idx) => (
                <li key={p.id} role="presentation">
                  <button
                    type="button"
                    id={`project-option-${idx + 1}`}
                    role="option"
                    aria-selected={idx + 1 === projectActiveIndex}
                    className={`block w-full border-0 px-3 py-2 text-left text-xs text-text hover:bg-surface-hover mobile:min-h-11 mobile:text-base ${idx + 1 === projectActiveIndex ? 'bg-surface-hover' : 'bg-transparent'}`}
                    onMouseEnter={() => setProjectActiveIndex(idx + 1)}
                    onMouseDown={(e) => { e.preventDefault(); selectProject(p); }}
                  >
                    {p.name}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {/* Whatever qualifies the project (the editor's "ไม่แสดงชื่อโครงการในใบเสนอราคา" tick
              box) sits directly under its box. After the listbox in the DOM, so the open list
              still drops from the box and covers this, as a dropdown covers what is below it. */}
          {belowProject}
        </div>
      </div>

      {pickOnly ? (
        <div className="mt-3 hidden mobile:block">
          <InfoNote>ถ้าแค่พิมพ์ชื่อลูกค้าผิด ให้แก้ที่ช่อง “ชื่อลูกค้า” ในสรุปใบเสนอราคา ไม่ต้องเปลี่ยนลูกค้า</InfoNote>
        </div>
      ) : null}

      {customer && !pickOnly ? (
        // Present, prefilled and editable the moment a customer is selected — deliberately NOT behind an "แก้ไข"
        // affordance, because the point is that the rep sees what the document is about to print, and a repeat
        // customer arrives already filled. Saved on blur; none is required.
        <div className="mt-3">
          <CustomerDetailsFields customer={customer} onChange={(next) => onChange({ customer: next })} showToast={showToast} />
        </div>
      ) : null}

      {existingDealNotice}

      {showNewCustomer && !customer ? (
        <Modal title="เพิ่มลูกค้าใหม่" onClose={closeNewCustomer} footer={phone ? newCustomerFooter : null}>
          <div className="grid grid-cols-2 gap-2 mobile:grid-cols-1 mobile:gap-4">
            {phone ? <h3 className="m-0 text-md font-bold text-text">ข้อมูลลูกค้า</h3> : null}
            <label className="col-span-2 m-0 mobile:col-span-1">
              <span className="text-2xs mobile:text-sm mobile:font-bold">ชื่อบริษัท / ลูกค้า {phone ? <PhoneMark required /> : '*'}</span>
              <input value={newCustomer.name} onChange={(e) => setNewCustomer((p) => ({ ...p, name: e.target.value }))} placeholder="บริษัท … จำกัด" />
            </label>
            <label className="m-0">
              <span className="text-2xs mobile:text-sm mobile:font-bold">เลขประจำตัวผู้เสียภาษี {phone ? <PhoneMark /> : null}</span>
              <input value={newCustomer.taxId} onChange={(e) => setNewCustomer((p) => ({ ...p, taxId: e.target.value }))} placeholder="0105xxxxxxxxx" />
            </label>
            <label className="m-0">
              <span className="text-2xs mobile:text-sm mobile:font-bold">โทรศัพท์ {phone ? <PhoneMark /> : null}</span>
              <input value={newCustomer.phone} onChange={(e) => setNewCustomer((p) => ({ ...p, phone: e.target.value }))} placeholder="02-xxx-xxxx" />
            </label>
            {phone ? <h3 aria-hidden="true" className="m-0 mt-2 text-md font-bold text-text">ที่อยู่</h3> : null}
            <label className="col-span-full m-0 flex items-center gap-1.5 text-2xs mobile:min-h-14 mobile:gap-3 mobile:rounded-md mobile:border mobile:border-border-input mobile:px-3.5 mobile:py-2.5 mobile:text-base">
              <input
                type="checkbox"
                className="mobile:size-6"
                checked={foreignCustomer}
                disabled={savingCustomer}
                onChange={(e) => setForeignCustomer(e.target.checked)}
              />
              <span className="grid">
                <span className="mobile:font-bold">ลูกค้าต่างประเทศ / ที่อยู่นอกประเทศไทย</span>
                {phone ? <small className="text-sm font-normal text-text-muted">ติ๊กแล้วพิมพ์ที่อยู่เองได้ ไม่ต้องเลือกจังหวัด</small> : null}
              </span>
            </label>
            <div className="col-span-full">
              {foreignCustomer ? (
                <FormField label="ที่อยู่" htmlFor="new-customer-foreign-address">
                  <textarea
                    id="new-customer-foreign-address"
                    rows={3}
                    className="min-h-20"
                    maxLength={2000}
                    value={newCustomer.address}
                    disabled={savingCustomer}
                    placeholder="ที่อยู่ลูกค้า (ภาษาใดก็ได้)"
                    onChange={(e) => setNewCustomer((p) => ({ ...p, address: e.target.value }))}
                  />
                </FormField>
              ) : (
                <ThaiAddressFields hideLegend={phone} value={newCustomer} onChange={(patch) => setNewCustomer((prev) => ({ ...prev, ...patch }))} disabled={savingCustomer} />
              )}
            </div>
          </div>
          {phone ? <p className="m-0 mt-4 text-md text-text-muted">ต้องกรอกชื่อ และเลือกจังหวัด เขต/อำเภอ แขวง/ตำบล (หรือติ๊กลูกค้าต่างประเทศ) จึงจะบันทึกได้</p> : <div className="mt-4 flex flex-wrap justify-end gap-2">{newCustomerFooter}</div>}
        </Modal>
      ) : null}

      {showNewProject && customer ? (
        <Modal title="โครงการใหม่" onClose={closeNewProject} footer={phone ? newProjectFooter : null}>
          <div className="flex flex-col gap-3">
            <label className="m-0">
              <span className="text-2xs mobile:text-sm mobile:font-bold">ชื่อโครงการ {phone ? <PhoneMark required /> : '*'}</span>
              <input value={newProjectName} onChange={(e) => setNewProjectName(e.target.value)} placeholder="ชื่อโครงการ" />
            </label>
          </div>
          {phone ? null : <div className="mt-4 flex flex-wrap justify-end gap-2">{newProjectFooter}</div>}
        </Modal>
      ) : null}

      </>
      ) : null}

      {desk ? (jobExtra ? <div className="mt-3.5">{jobExtra}</div> : null) : (
        <>
          {jobExtra ? <div className="mt-3.5">{jobExtra}</div> : null}
          {channelPills}
          {recipient ? <div className="mt-4">{recipient}</div> : null}
          {phone && pickedChannel && !pickOnly ? <div className="mt-4"><DealChannelField label={pickedChannel} /></div> : null}
        </>
      )}
    </Shell>
    {desk && recipient ? (
      <Panel title="ผู้รับใบเสนอราคา">
        <div className="grid gap-3.5">
          {recipient}
          {channelPills}
          {pickedChannel ? <div className="max-w-[460px]"><DealChannelField label={pickedChannel} /></div> : null}
        </div>
      </Panel>
    ) : null}
    </>
  );
}
