import {
  buildDemoAttendanceCorrectionRequests,
  buildDemoLeaveRequests, buildDemoOvertimeRequests, buildDemoSpecialMoneyRequests,
  buildDemoProfileRequests, buildDemoNotifications,
} from './demoHr.js';
import { buildDemoSalesSeed } from './demoSales.js';

const divisions = [
  { id: 'SAL', th: 'ขายและการตลาด', en: 'Sales & Marketing' },
  { id: 'WHL', th: 'คลังสินค้าและจัดส่ง', en: 'Warehouse & Logistics' },
  { id: 'PRC', th: 'จัดซื้อ', en: 'Procurement' },
  { id: 'FIN', th: 'บัญชีและการเงิน', en: 'Accounting & Finance' },
  { id: 'HRD', th: 'ทรัพยากรบุคคล', en: 'Human Resources' },
  { id: 'IT', th: 'เทคโนโลยีสารสนเทศ', en: 'Information Technology' },
];

const departments = {
  SAL: ['ขายปลีก', 'ขายโครงการ', 'การตลาด'],
  WHL: ['คลังสินค้า', 'ขนส่ง', 'ควบคุมสต็อก'],
  PRC: ['จัดซื้อในประเทศ', 'นำเข้า'],
  FIN: ['บัญชี', 'การเงิน'],
  HRD: ['สรรหาบุคลากร', 'ค่าตอบแทน'],
  IT: ['พัฒนาระบบ', 'ไอทีซัพพอร์ต'],
};

const statuses = [
  { id: 'ACT', th: 'ทำงานปกติ', en: 'Active', tone: 'success' },
  { id: 'PRB', th: 'ทดลองงาน', en: 'Probation', tone: 'warning' },
  { id: 'RSG', th: 'ลาออก', en: 'Resigned', tone: 'danger' },
];

const positions = [
  { th: 'ผู้จัดการฝ่าย', en: 'Division Manager', level: 'M3', salary: 152000 },
  { th: 'ผู้จัดการแผนก', en: 'Department Manager', level: 'M2', salary: 92000 },
  { th: 'หัวหน้างาน', en: 'Supervisor', level: 'M1', salary: 56000 },
  { th: 'เจ้าหน้าที่อาวุโส', en: 'Senior Officer', level: 'S2', salary: 41000 },
  { th: 'เจ้าหน้าที่', en: 'Officer', level: 'O2', salary: 27500 },
  { th: 'พนักงานขาย', en: 'Sales Representative', level: 'O1', salary: 21000 },
  { th: 'พนักงานคลังสินค้า', en: 'Warehouse Officer', level: 'O1', salary: 17500 },
  { th: 'พนักงานขับรถ', en: 'Driver', level: 'O1', salary: 16500 },
];

const firstNames = [
  ['นาย', 'สมชาย', 'Somchai', 'ชาย', 'ชาย'],
  ['นางสาว', 'นภาพร', 'Napaporn', 'นก', 'หญิง'],
  ['นาย', 'วีรพงษ์', 'Weerapong', 'พงษ์', 'ชาย'],
  ['นางสาว', 'ปิยะนุช', 'Piyanuch', 'ปุ๊ก', 'หญิง'],
  ['นาย', 'กิตติศักดิ์', 'Kittisak', 'กิต', 'ชาย'],
  ['นางสาว', 'รัตนา', 'Rattana', 'นา', 'หญิง'],
  ['นาย', 'ชัยวัฒน์', 'Chaiwat', 'ชัย', 'ชาย'],
  ['นางสาว', 'จิราพร', 'Jiraporn', 'ฝน', 'หญิง'],
  ['นาย', 'ภาคภูมิ', 'Pakphum', 'ภูมิ', 'ชาย'],
  ['นางสาว', 'ชุติมา', 'Chutima', 'ตุ๊ก', 'หญิง'],
];

const lastNames = [
  ['ใจดี', 'Jaidee'],
  ['รุ่งเรือง', 'Rungrueang'],
  ['ศรีสุข', 'Srisuk'],
  ['วงศ์สวัสดิ์', 'Wongsawat'],
  ['แสงทอง', 'Saengthong'],
  ['บุญมี', 'Bunmee'],
  ['พงษ์พานิช', 'Pongpanich'],
  ['สุขสวัสดิ์', 'Suksawat'],
  ['ทองคำ', 'Thongkham'],
  ['เจริญสุข', 'Charoensuk'],
];

const avatarPalette = [
  ['#e0e7ff', '#4338ca'],
  ['#ccfbf1', '#0f766e'],
  ['#fef3c7', '#b45309'],
  ['#ffe4e6', '#be123c'],
  ['#e0f2fe', '#0369a1'],
  ['#dcfce7', '#15803d'],
];

function iso(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function thirteenDigits(seed) {
  let text = '';
  for (let index = 0; index < 13; index += 1) text += (seed * 7 + index * 13 + 3) % 10;
  return `${text.slice(0, 1)}-${text.slice(1, 5)}-${text.slice(5, 10)}-${text.slice(10, 12)}-${text.slice(12)}`;
}

export function createDemoDatabase() {
  const divAssign = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 5, 5, 5, 0, 1, 3, 4, 5];
  const divisionManagers = {};
  const employees = divAssign.map((divisionIndex, index) => {
    const first = firstNames[index % firstNames.length];
    const last = lastNames[(index * 5 + 2) % lastNames.length];
    const division = divisions[divisionIndex];
    const department = departments[division.id][index % departments[division.id].length];
    const isFirstInDivision = divisionManagers[division.id] === undefined;
    const position = isFirstInDivision
      ? positions[0]
      : division.id === 'WHL'
        ? positions[[2, 6, 6, 7, 6, 7][index % 6]]
        : division.id === 'SAL'
          ? positions[[2, 5, 5, 4, 3][index % 5]]
          : positions[[2, 3, 4, 4, 3][index % 5]];

    if (isFirstInDivision) divisionManagers[division.id] = index + 1;

    const hireYear = 2012 + ((index * 7) % 12);
    const dobYear = 1978 + ((index * 13) % 24);
    const status = index === 3 || index === 17 || index === 28
      ? statuses[1]
      : index === 24 || index === 29
        ? statuses[2]
        : statuses[0];
    const salary = Math.max(15000, Math.round((position.salary + (((index * 1300) % 9000) - 2500)) / 500) * 500);
    const [avatarBg, avatarFg] = avatarPalette[index % avatarPalette.length];
    const code = `GLR-${1001 + index}`;
    const nameTh = `${first[0]}${first[1]} ${last[0]}`;
    const nameEn = `${first[2]} ${last[1]}`;
    const email = `${first[2].toLowerCase()}.${last[1][0].toLowerCase()}@glr.co.th`;
    const phone = `08${1 + (index % 9)}-${String(123 + index * 3).padStart(3, '0')}-${String(4500 + index * 37).padStart(4, '0')}`;
    const lowPosition = positions[Math.min(positions.indexOf(position) + 1, positions.length - 1)];

    return {
      id: index + 1,
      code,
      badge: `BC-${20250000 + index * 137}`,
      nameTh,
      nameEn,
      nickName: first[3],
      initials: `${first[2][0]}${last[1][0]}`.toUpperCase(),
      avatarBg,
      avatarFg,
      titleTh: first[0],
      genderTh: first[4],
      birthDate: iso(dobYear, (index * 7) % 12 + 1, (index * 11) % 27 + 1),
      age: 2026 - dobYear,
      nationality: 'ไทย',
      maritalStatus: index % 3 === 0 ? 'สมรส' : 'โสด',
      email,
      phone,
      divisionId: division.id,
      divisionTh: division.th,
      divisionEn: division.en,
      departmentTh: department,
      positionTh: position.th,
      positionEn: position.en,
      level: position.level,
      locationTh: ['สำนักงานใหญ่ กรุงเทพฯ', 'คลังสินค้าบางนา', 'สาขานนทบุรี', 'สาขาเชียงใหม่'][index % 4],
      statusId: status.id,
      statusTh: status.th,
      statusTone: status.tone,
      active: status.id !== 'RSG',
      payType: 'รายเดือน',
      salary,
      hireDate: iso(hireYear, (index * 5) % 12 + 1, (index * 3) % 27 + 1),
      confirmationDate: iso(hireYear, Math.min((index * 5) % 12 + 5, 12), (index * 3) % 27 + 1),
      reportsTo: null,
      bank: ['ธนาคารกสิกรไทย', 'ธนาคารไทยพาณิชย์', 'ธนาคารกรุงเทพ', 'ธนาคารกรุงไทย'][index % 4],
      bankAccount: `${String(index * 13).padStart(3, '0')}-${index % 10}-${String(12345 + index * 97).padStart(5, '0')}`,
      currentAddress: {
        line1: `${10 + index}/${(index % 9) + 1} ซอย ${(index % 12) + 1} ถ.สุขุมวิท`,
        district: ['บางนา', 'คลองเตย', 'ห้วยขวาง', 'จตุจักร'][index % 4],
        province: ['กรุงเทพมหานคร', 'นนทบุรี', 'สมุทรปราการ', 'เชียงใหม่'][index % 4],
        postalCode: `10${String(index * 111).padStart(3, '0')}`,
      },
      emergencyContact: {
        name: ['คุณมานพ', 'คุณสุดา', 'คุณวิรัช', 'คุณนงนุช'][index % 4],
        relationship: ['คู่สมรส', 'บิดา', 'มารดา', 'พี่สาว'][index % 4],
        phone: `09${index % 9}-${String(200 + index).padStart(3, '0')}-${String(7800 + index * 11).padStart(4, '0')}`,
      },
      education: [
        {
          level: 'ปริญญาตรี',
          major: ['บริหารธุรกิจ', 'การบัญชี', 'การตลาด', 'วิทยาการคอมพิวเตอร์'][index % 4],
          institution: ['มหาวิทยาลัยเกษตรศาสตร์', 'มหาวิทยาลัยกรุงเทพ', 'มหาวิทยาลัยธรรมศาสตร์'][index % 3],
          yearStart: dobYear + 19,
          yearEnd: dobYear + 23,
        },
      ],
      assignments: [
        {
          from: iso(hireYear, 1, 1),
          to: iso(hireYear + 2, 1, 1),
          title: lowPosition.th,
          division: division.th,
          department,
          current: false,
        },
        {
          from: iso(hireYear + 2, 1, 1),
          to: null,
          title: position.th,
          division: division.th,
          department,
          current: true,
        },
      ],
      salaryHistory: [
        { date: iso(hireYear, 1, 1), oldSalary: 0, newSalary: Math.round(salary * 0.7), note: 'เริ่มงาน' },
        { date: iso(hireYear + 2, 1, 1), oldSalary: Math.round(salary * 0.7), newSalary: Math.round(salary * 0.86), note: 'ปรับประจำปี' },
        { date: iso(2025, 1, 1), oldSalary: Math.round(salary * 0.86), newSalary: salary, note: 'ปรับตามผลประเมิน' },
      ],
      sensitive: {
        nationalId: thirteenDigits(index + 1),
        taxId: thirteenDigits(index + 50).replaceAll('-', ''),
        socialSecurityNo: thirteenDigits(index + 90).replaceAll('-', ''),
        socialSecurityHospital: ['โรงพยาบาลกรุงเทพ', 'โรงพยาบาลบางนา 1', 'โรงพยาบาลพระราม 9'][index % 3],
        providentFundNo: `PVD-${20000 + index * 7}`,
      },
    };
  });

  employees.forEach((employee) => {
    employee.reportsTo = employee.positionTh === 'ผู้จัดการฝ่าย'
      ? 'คุณวิชัย ธนาคาร · กรรมการผู้จัดการ'
      : `${employees[divisionManagers[employee.divisionId] - 1].nameTh} · ผู้จัดการฝ่าย`;
    // Mirrors hr.employee.reports_to_employee_id (the stored self-FK). Division managers have no row above them in
    // this seed (no MD employee row), so their FK is null — same as the real NULL-FK state.
    employee.managerId = employee.positionTh === 'ผู้จัดการฝ่าย'
      ? null
      : divisionManagers[employee.divisionId];
  });

  // Employee records for the role personas below, so each login keeps its own name, division and position (and scans at
  // a site that fits the role). Appended after the 30 base rows; ids 31-36 are contiguous with them.
  [
    // [template row to copy from, id, user email, Thai name, English name, nick name, position index, department]
    [1, 31, 'sales@glr.co.th', 'คุณสมหมาย ขายดี', 'Sommai Khaidee', 'หมาย', 5, 'ขายโครงการ'],
    [7, 32, 'warehouse@glr.co.th', 'คุณคลัง สินค้า', 'Klang Sinkha', 'คลัง', 6, 'คลังสินค้า'],
    [2, 33, 'sales2@glr.co.th', 'คุณอรุณี ขายเก่ง', 'Arunee Khaikeng', 'อรุณ', 5, 'ขายโครงการ'],
    [7, 34, 'qc@glr.co.th', 'คุณคิวซี ตรวจสอบ', 'Qcee Truatsorp', 'คิว', 4, 'ควบคุมสต็อก'],
    [13, 35, 'import@glr.co.th', 'คุณนำเข้า พานิช', 'Namkhao Panich', 'นำ', 3, 'นำเข้า'],
    [16, 36, 'account@glr.co.th', 'คุณบัญชี การเงิน', 'Banchee Kankoen', 'ชี', 3, 'บัญชี'],
  ].forEach(([template, id, personaEmail, nameTh, nameEn, nick, positionIndex, department]) => {
    const base = structuredClone(employees[template]);
    const position = positions[positionIndex];
    const [avatarBg, avatarFg] = avatarPalette[id % avatarPalette.length];
    employees.push({
      ...base,
      id,
      code: `GLR-${1000 + id}`,
      badge: `BC-${20250000 + (id - 1) * 137}`,
      nameTh,
      nameEn,
      nickName: nick,
      initials: nameEn.split(' ').map((part) => part[0]).join('').toUpperCase(),
      avatarBg,
      avatarFg,
      titleTh: 'คุณ',
      email: personaEmail,
      departmentTh: department,
      positionTh: position.th,
      positionEn: position.en,
      level: position.level,
      salary: position.salary,
      active: true,
      statusId: statuses[0].id,
      statusTh: statuses[0].th,
      statusTone: statuses[0].tone,
      sensitive: { ...base.sensitive, nationalId: thirteenDigits(id + 200), taxId: thirteenDigits(id + 250).replaceAll('-', '') },
    });
  });

  const users = [
    { id: 2, email: 'hr@glr.co.th', password: 'demo1234', name: employees[20].nameTh, role: 'hr', employeeId: employees[20].id, active: true, createdAt: iso(2025, 1, 5) },
    // canCreateQuotation: true exercises the Quotation v2 per-employee grant on a non-sales
    // `employee` role (mirrors AuthResponse.canCreateQuotation / hr.employee.can_create_quotation;
    // see quotationMeta.js's hasDealQuotationGrant). canIssueBillingNote: true exercises the
    // billing-note grant on the same persona (on prod the same real person holds both); mirrors
    // AuthResponse.canIssueBillingNote / hr.employee.can_issue_billing_note, see permissions.js's
    // isBillingNoteReleaseUser.
    { id: 4, email: 'employee@glr.co.th', password: 'demo1234', name: employees[8].nameTh, role: 'employee', employeeId: employees[8].id, active: true, createdAt: iso(2025, 2, 11), canCreateQuotation: true, canIssueBillingNote: true },
    // WHL division manager — lets the seeded stage-1 OT approval (OT#1, whose
    // employee reports to this ผู้จัดการฝ่าย) be demoed. role is 'employee' on
    // purpose: a division manager's OT-review authority is derived from the org
    // chart (positionTh 'ผู้จัดการฝ่าย' → publicUser sets manager: true), not from a
    // special role: there is no 'supervisor'/'director' role (ApplicationRoles.java never allowed them).
    { id: 10, email: 'warehouse.manager@glr.co.th', password: 'demo1234', name: employees[5].nameTh, role: 'employee', employeeId: employees[5].id, active: true, createdAt: iso(2025, 2, 11) },
    // Sales module users
    { id: 6, email: 'sales@glr.co.th', password: 'demo1234', name: 'คุณสมหมาย ขายดี', role: 'sales', employeeId: employees[30].id, active: true, createdAt: iso(2025, 6, 1) },
    { id: 7, email: 'import@glr.co.th', password: 'demo1234', name: 'คุณนำเข้า พานิช', role: 'import', employeeId: employees[34].id, active: true, createdAt: iso(2025, 6, 1) },
    { id: 8, email: 'ceo@glr.co.th', password: 'demo1234', name: 'คุณวิชัย ธนาคาร', role: 'ceo', employeeId: employees[0].id, active: true, createdAt: iso(2025, 6, 1), admin: true },
    // employees[0], the SAL ผู้จัดการฝ่าย (not employees[1], an ordinary พนักงานขาย whose managerId
    // is employees[0]): this persona needs direct reports, or api.leave.employees() returns only
    // themselves and /leave shows no "ลูกทีม" or "รอพิจารณา" tab (likewise on every team-scoped
    // self-service surface, which all key off reports_to_employee_id). demoHr.js already assumes
    // this binding. `name` follows the employee row so the topbar (`user.name`) and the tables
    // (`employee.nameTh`) agree; approver-name snapshots in demoPayroll.js keep "คุณมณี
    // ผู้จัดการฝ่ายขาย" on purpose (a recorded approval is a point-in-time fact). Deliberately not
    // an org-chart change: every reports_to FK, OT chain, attendance scope and dashboard count
    // stays as it was.
    { id: 9, email: 'sales.manager@glr.co.th', password: 'demo1234', name: employees[0].nameTh, role: 'sales_manager', employeeId: employees[0].id, active: true, createdAt: iso(2025, 6, 1) },
    // ฝ่ายบัญชี — confirms money receipts (รับยอดมัดจำ / รับชำระเต็มจำนวน) on sales tickets. Real role derivation:
    // division AC-ฝ่ายบัญชี → 'account' (DivisionAccessPolicy), gates mirror TicketService.ACCOUNT_ROLES.
    { id: 11, email: 'account@glr.co.th', password: 'demo1234', name: 'คุณบัญชี การเงิน', role: 'account', employeeId: employees[35].id, active: true, canIssueTaxInvoice: true, createdAt: iso(2025, 6, 1) },
    // Second sales rep: with a single sales user, per-rep scoping and DRAFT-pricing-request
    // privacy (owning rep + CEO/sales_manager only) are never observable locally. Owns tickets
    // 16-18 and their own DRAFT/SUBMITTED pricing requests (see demoSales.js).
    { id: 12, email: 'sales2@glr.co.th', password: 'demo1234', name: 'คุณอรุณี ขายเก่ง', role: 'sales', employeeId: employees[32].id, active: true, createdAt: iso(2025, 6, 1) },
    // A login for employees[9] (id 10, WHL, same manager as employees[8]/id 9 above), so
    // mockApi.specialMoneyScope.test.js can log in as the OWNER of its legacy on-behalf seed row
    // (buildDemoSpecialMoneyRequests id 13) and prove they can still attach/cancel their own
    // confidential row. Placed last and kept role: 'employee' on purpose: api.auth.login({ role:
    // 'employee' }) returns the FIRST matching row, so this entry never changes what role:'employee'
    // logs in as elsewhere (id 4 / employees[8]); it is reachable only by its own email.
    { id: 13, email: employees[9].email, password: 'demo1234', name: employees[9].nameTh, role: 'employee', employeeId: employees[9].id, active: true, createdAt: iso(2025, 2, 11) },
    // คลังสินค้า — checks a delivery round's documents (DeliveryRequestService). Real role derivation: division WH →
    // 'warehouse' (DivisionAccessPolicy). Not a deal reader (TicketAccessPolicy.VIEWER_ROLES): it is notified, and works
    // a round through the round endpoints only (RoundWorkView).
    { id: 14, email: 'warehouse@glr.co.th', password: 'demo1234', name: 'คุณคลัง สินค้า', role: 'warehouse', employeeId: employees[31].id, active: true, createdAt: iso(2025, 6, 1) },
    // QC holding the per-person invoice-issuer grant (hr.employee.can_issue_tax_invoice): a role with no deal page, so it
    // works a forwarded round through RoundWorkView only (and is the case the self-service lock has to let through).
    { id: 15, email: 'qc@glr.co.th', password: 'demo1234', name: 'คุณคิวซี ตรวจสอบ', role: 'qc', employeeId: employees[33].id, active: true, canIssueTaxInvoice: true, createdAt: iso(2025, 6, 1) },
    // Read-all grant (hr.employee.can_read_all_sales): a warehouse and a QC person who may read every deal and the sales/finance
    // pages, never write them. Reachable only by their own email, so no role login ('warehouse' / 'qc') changes.
    { id: 16, email: 'warehouse.readall@glr.co.th', password: 'demo1234', name: 'คุณคลัง ดูทุกงาน', role: 'warehouse', employeeId: null, active: true, readAllSales: true, createdAt: iso(2025, 6, 1) },
    { id: 17, email: 'qc.readall@glr.co.th', password: 'demo1234', name: 'คุณคิวซี ดูทุกงาน', role: 'qc', employeeId: null, active: true, readAllSales: true, createdAt: iso(2025, 6, 1) },
  ];

  const tickets = [
    {
      id: 1, code: 'PR-2026-0001', type: 'PRICE_REQUEST',
      title: 'ห้างสรรพสินค้า Central',
      status: 'approved', priority: 'HIGH',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'ห้างสรรพสินค้า Central',
      note: 'ต้องการราคาพิเศษ Summer 2026',
      createdAt: iso(2026, 6, 14), updatedAt: iso(2026, 6, 18), closedAt: null,
      items: [
        { id: 1, ticketId: 1, brand: 'SCG', model: 'Premium Matte', color: 'ขาว', texture: 'ด้าน', size: '60x60 ซม.', factory: 'SCG Ceramics', qty: 200, qtySqm: 72, rawPrice: 130, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 185, approvedPrice: 185, currency: 'THB', sortOrder: 0 },
        { id: 2, ticketId: 1, brand: 'SCG', model: 'Premium Matte', color: 'ดำ', texture: 'ด้าน', size: '60x60 ซม.', factory: 'SCG Ceramics', qty: 150, qtySqm: 54, rawPrice: 130, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 185, approvedPrice: 185, currency: 'THB', sortOrder: 1 },
        { id: 3, ticketId: 1, brand: 'Cotto', model: 'Stone Series', color: 'กากี', texture: 'หยาบ', size: '30x60 ซม.', factory: 'Cotto Industry', qty: 100, qtySqm: 18, rawPrice: 250, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 320, approvedPrice: 320, currency: 'THB', sortOrder: 2 },
      ],
      events: [
        { id: 1, ticketId: 1, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED', fromStatus: null, toStatus: 'draft', message: null, createdAt: iso(2026, 6, 14) + 'T09:00:00Z' },
        { id: 2, ticketId: 1, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED', fromStatus: 'draft', toStatus: 'submitted', message: null, createdAt: iso(2026, 6, 14) + 'T09:30:00Z' },
        { id: 3, ticketId: 1, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP', fromStatus: 'submitted', toStatus: 'in_review', message: null, createdAt: iso(2026, 6, 15) + 'T08:00:00Z' },
        { id: 4, ticketId: 1, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PRICE_PROPOSED', fromStatus: 'in_review', toStatus: 'price_proposed', message: 'ตรวจสอบราคาจากซัพพลายเออร์แล้ว', createdAt: iso(2026, 6, 17) + 'T14:00:00Z' },
        { id: 5, ticketId: 1, actorId: 8, actorName: 'คุณวิชัย ธนาคาร', kind: 'APPROVED', fromStatus: 'price_proposed', toStatus: 'approved', message: null, createdAt: iso(2026, 6, 18) + 'T10:00:00Z' },
      ],
      quotation: null,
    },
    {
      id: 2, code: 'PR-2026-0002', type: 'PRICE_REQUEST',
      title: 'ABC Corporation',
      status: 'price_proposed', priority: 'NORMAL',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'ABC Corporation', note: null,
      createdAt: iso(2026, 6, 16), updatedAt: iso(2026, 6, 18), closedAt: null,
      items: [
        { id: 4, ticketId: 2, brand: 'Cotto', model: 'Floral Gloss', color: 'ลายดอกไม้', texture: 'มัน', size: '30x30 ซม.', factory: 'Cotto Industry', qty: 500, qtySqm: 45, rawPrice: 75, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 95, approvedPrice: null, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 6, ticketId: 2, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED', fromStatus: null, toStatus: 'draft', message: null, createdAt: iso(2026, 6, 16) + 'T10:00:00Z' },
        { id: 7, ticketId: 2, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED', fromStatus: 'draft', toStatus: 'submitted', message: null, createdAt: iso(2026, 6, 16) + 'T11:00:00Z' },
        { id: 8, ticketId: 2, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP', fromStatus: 'submitted', toStatus: 'in_review', message: null, createdAt: iso(2026, 6, 17) + 'T08:00:00Z' },
        { id: 9, ticketId: 2, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PRICE_PROPOSED', fromStatus: 'in_review', toStatus: 'price_proposed', message: null, createdAt: iso(2026, 6, 18) + 'T14:00:00Z' },
      ],
      quotation: null,
    },
    {
      id: 3, code: 'PR-2026-0003', type: 'PRICE_REQUEST',
      title: 'XYZ Co., Ltd.',
      status: 'in_review', priority: 'HIGH',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'XYZ Co., Ltd.', note: null,
      createdAt: iso(2026, 6, 17), updatedAt: iso(2026, 6, 18), closedAt: null,
      items: [
        { id: 5, ticketId: 3, brand: 'Duragres', model: 'Wood Texture', color: 'ขาว', texture: 'ลายไม้', size: '20x100 ซม.', factory: 'Duragres Thailand', qty: 50, proposedPrice: null, approvedPrice: null, currency: 'THB', sortOrder: 0 },
        { id: 6, ticketId: 3, brand: 'Duragres', model: 'Cement Series', color: 'เทา', texture: 'ด้าน', size: '60x60 ซม.', factory: 'Duragres Thailand', qty: 50, proposedPrice: null, approvedPrice: null, currency: 'THB', sortOrder: 1 },
      ],
      events: [
        { id: 10, ticketId: 3, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED', fromStatus: null, toStatus: 'draft', message: null, createdAt: iso(2026, 6, 17) + 'T09:00:00Z' },
        { id: 11, ticketId: 3, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED', fromStatus: 'draft', toStatus: 'submitted', message: null, createdAt: iso(2026, 6, 17) + 'T11:00:00Z' },
        { id: 12, ticketId: 3, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP', fromStatus: 'submitted', toStatus: 'in_review', message: null, createdAt: iso(2026, 6, 18) + 'T08:30:00Z' },
      ],
      quotation: null,
    },
    {
      id: 4, code: 'PR-2026-0004', type: 'PRICE_REQUEST',
      title: 'ร้านค้าปลีก กรุงเทพ',
      status: 'submitted', priority: 'NORMAL',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: null, assignedToName: null,
      customerName: 'ร้านค้าปลีก กรุงเทพ',
      note: 'ต้องการทราบราคานำเข้า MOQ',
      createdAt: iso(2026, 6, 18), updatedAt: iso(2026, 6, 18), closedAt: null,
      items: [
        { id: 7, ticketId: 4, brand: 'Cotto', model: 'Classic Gloss', color: 'ครีม', texture: 'มัน', size: '30x30 ซม.', factory: 'Cotto Industry', qty: 1000, proposedPrice: null, approvedPrice: null, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 13, ticketId: 4, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED', fromStatus: null, toStatus: 'draft', message: null, createdAt: iso(2026, 6, 18) + 'T07:00:00Z' },
        { id: 14, ticketId: 4, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED', fromStatus: 'draft', toStatus: 'submitted', message: null, createdAt: iso(2026, 6, 18) + 'T07:30:00Z' },
      ],
      quotation: null,
    },
    {
      id: 5, code: 'PR-2026-0005', type: 'PRICE_REQUEST',
      title: 'Event Organizer Co.',
      status: 'submitted', priority: 'LOW',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: null, assignedToName: null,
      customerName: 'Event Organizer Co.', note: null,
      createdAt: iso(2026, 6, 19), updatedAt: iso(2026, 6, 19), closedAt: null,
      items: [
        { id: 8, ticketId: 5, brand: 'SCG', model: 'Granite Black', color: 'ดำ', texture: 'หยาบ', size: '60x60 ซม.', factory: 'SCG Ceramics', qty: 300, proposedPrice: null, approvedPrice: null, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 15, ticketId: 5, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED', fromStatus: null, toStatus: 'submitted', message: null, createdAt: iso(2026, 6, 19) + 'T06:00:00Z' },
      ],
      quotation: null,
    },
    {
      id: 6, code: 'PR-2026-0006', type: 'PRICE_REQUEST',
      title: 'EU Trading Co.',
      status: 'quotation_issued', priority: 'HIGH',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'EU Trading Co.', note: null,
      paymentStatus: null, fulfillmentStatus: null,
      createdAt: iso(2026, 6, 9), updatedAt: iso(2026, 6, 16), closedAt: null,
      items: [
        { id: 9, ticketId: 6, brand: 'Duragres', model: 'Gold Series', color: 'ทอง', texture: 'มัน', size: '60x120 ซม.', factory: 'Duragres Thailand', qty: 200, qtySqm: 144, rawPrice: 900, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 1200, approvedPrice: 1200, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 16, ticketId: 6, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED', fromStatus: null, toStatus: 'draft', message: null, createdAt: iso(2026, 6, 9) + 'T09:00:00Z' },
        { id: 17, ticketId: 6, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED', fromStatus: 'draft', toStatus: 'submitted', message: null, createdAt: iso(2026, 6, 9) + 'T10:00:00Z' },
        { id: 18, ticketId: 6, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP', fromStatus: 'submitted', toStatus: 'in_review', message: null, createdAt: iso(2026, 6, 10) + 'T08:00:00Z' },
        { id: 19, ticketId: 6, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PRICE_PROPOSED', fromStatus: 'in_review', toStatus: 'price_proposed', message: null, createdAt: iso(2026, 6, 12) + 'T15:00:00Z' },
        { id: 20, ticketId: 6, actorId: 8, actorName: 'คุณวิชัย ธนาคาร', kind: 'APPROVED', fromStatus: 'price_proposed', toStatus: 'approved', message: null, createdAt: iso(2026, 6, 14) + 'T11:00:00Z' },
        { id: 21, ticketId: 6, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'QUOTATION_ISSUED', fromStatus: 'approved', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 16) + 'T09:00:00Z' },
      ],
      quotation: { id: 1, ticketId: 6, number: 'QT-2026-0001', issuedById: 6, issuedByName: 'คุณสมหมาย ขายดี', issuedAt: iso(2026, 6, 16) + 'T09:00:00Z', pdfPath: null, totalAmount: 240000, currency: 'THB' },
    },

    // ── Ticket 7: draft ─────────────────────────────────────────────────────
    {
      id: 7, code: 'PR-2026-0007', type: 'PRICE_REQUEST',
      title: 'สยามพารากอน',
      status: 'draft', priority: 'NORMAL',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: null, assignedToName: null,
      customerName: 'สยามพารากอน', note: 'ร่างรายการสินค้า ยังไม่ส่ง',
      paymentStatus: null, fulfillmentStatus: null,
      createdAt: iso(2026, 7, 10), updatedAt: iso(2026, 7, 10), closedAt: null,
      items: [
        { id: 10, ticketId: 7, brand: 'SCG', model: 'Metro White', color: 'ขาว', texture: 'ด้าน', size: '60x60 ซม.', factory: 'SCG Ceramics', qty: 400, proposedPrice: null, approvedPrice: null, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 22, ticketId: 7, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED', fromStatus: null, toStatus: 'draft', message: null, createdAt: iso(2026, 7, 10) + 'T09:00:00Z' },
      ],
      quotation: null,
    },

    // ── Ticket 8: document_issued (old flow) ─────────────────────────────────
    {
      id: 8, code: 'PR-2026-0008', type: 'PRICE_REQUEST',
      title: 'Siam Mall Co., Ltd.',
      status: 'document_issued', priority: 'NORMAL',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'Siam Mall Co., Ltd.', note: null,
      paymentStatus: null, fulfillmentStatus: null,
      createdAt: iso(2026, 5, 1), updatedAt: iso(2026, 5, 15), closedAt: null,
      items: [
        { id: 11, ticketId: 8, brand: 'Cotto', model: 'Basic White', color: 'ขาว', texture: 'ด้าน', size: '30x30 ซม.', factory: 'Cotto Industry', qty: 800, qtySqm: 72, rawPrice: 50, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 65, approvedPrice: 65, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 23, ticketId: 8, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED',          fromStatus: null,              toStatus: 'draft',            message: null,             createdAt: iso(2026, 5, 1)  + 'T09:00:00Z' },
        { id: 24, ticketId: 8, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED',        fromStatus: 'draft',           toStatus: 'submitted',        message: null,             createdAt: iso(2026, 5, 1)  + 'T09:30:00Z' },
        { id: 25, ticketId: 8, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP',        fromStatus: 'submitted',       toStatus: 'in_review',        message: null,             createdAt: iso(2026, 5, 2)  + 'T08:00:00Z' },
        { id: 26, ticketId: 8, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PRICE_PROPOSED',   fromStatus: 'in_review',       toStatus: 'price_proposed',   message: null,             createdAt: iso(2026, 5, 6)  + 'T14:00:00Z' },
        { id: 27, ticketId: 8, actorId: 8, actorName: 'คุณวิชัย ธนาคาร', kind: 'APPROVED',         fromStatus: 'price_proposed',  toStatus: 'approved',         message: null,             createdAt: iso(2026, 5, 7)  + 'T10:00:00Z' },
        { id: 28, ticketId: 8, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'QUOTATION_ISSUED', fromStatus: 'approved',        toStatus: 'quotation_issued', message: null,             createdAt: iso(2026, 5, 8)  + 'T09:00:00Z' },
        { id: 29, ticketId: 8, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'DOCUMENT_ISSUED',  fromStatus: 'quotation_issued',toStatus: 'document_issued',  message: 'DN-2026-0001',   createdAt: iso(2026, 5, 15) + 'T10:00:00Z' },
      ],
      quotation: { id: 2, ticketId: 8, number: 'QT-2026-0002', issuedById: 6, issuedByName: 'คุณสมหมาย ขายดี', issuedAt: iso(2026, 5, 8) + 'T09:00:00Z', pdfPath: null, totalAmount: 52000, currency: 'THB' },
    },

    // ── Ticket 9: closed (old flow via document_issued) ──────────────────────
    {
      id: 9, code: 'PR-2026-0009', type: 'PRICE_REQUEST',
      title: 'เทพสตูดิโอ ดีไซน์',
      status: 'closed', priority: 'HIGH',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'เทพสตูดิโอ ดีไซน์', note: null,
      paymentStatus: null, fulfillmentStatus: null,
      createdAt: iso(2026, 4, 1), updatedAt: iso(2026, 4, 20), closedAt: iso(2026, 4, 20),
      items: [
        { id: 12, ticketId: 9, brand: 'Duragres', model: 'Cement Series', color: 'เทา', texture: 'ด้าน', size: '60x60 ซม.', factory: 'Duragres Thailand', qty: 600, qtySqm: 216, rawPrice: 120, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 160, approvedPrice: 160, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 30, ticketId: 9, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED',          fromStatus: null,              toStatus: 'draft',            message: null,           createdAt: iso(2026, 4, 1)  + 'T09:00:00Z' },
        { id: 31, ticketId: 9, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED',        fromStatus: 'draft',           toStatus: 'submitted',        message: null,           createdAt: iso(2026, 4, 1)  + 'T09:30:00Z' },
        { id: 32, ticketId: 9, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP',        fromStatus: 'submitted',       toStatus: 'in_review',        message: null,           createdAt: iso(2026, 4, 2)  + 'T08:00:00Z' },
        { id: 33, ticketId: 9, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PRICE_PROPOSED',   fromStatus: 'in_review',       toStatus: 'price_proposed',   message: null,           createdAt: iso(2026, 4, 5)  + 'T14:00:00Z' },
        { id: 34, ticketId: 9, actorId: 8, actorName: 'คุณวิชัย ธนาคาร', kind: 'APPROVED',         fromStatus: 'price_proposed',  toStatus: 'approved',         message: null,           createdAt: iso(2026, 4, 7)  + 'T10:00:00Z' },
        { id: 35, ticketId: 9, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'QUOTATION_ISSUED', fromStatus: 'approved',        toStatus: 'quotation_issued', message: null,           createdAt: iso(2026, 4, 8)  + 'T09:00:00Z' },
        { id: 36, ticketId: 9, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'DOCUMENT_ISSUED',  fromStatus: 'quotation_issued',toStatus: 'document_issued',  message: 'DN-2026-0000', createdAt: iso(2026, 4, 14) + 'T10:00:00Z' },
        { id: 37, ticketId: 9, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CLOSED',           fromStatus: 'document_issued', toStatus: 'closed',           message: null,           createdAt: iso(2026, 4, 20) + 'T11:00:00Z' },
      ],
      quotation: { id: 3, ticketId: 9, number: 'QT-2026-0003', issuedById: 6, issuedByName: 'คุณสมหมาย ขายดี', issuedAt: iso(2026, 4, 8) + 'T09:00:00Z', pdfPath: null, totalAmount: 96000, currency: 'THB' },
    },

    // ── Ticket 10: cancelled ─────────────────────────────────────────────────
    {
      id: 10, code: 'PR-2026-0010', type: 'PRICE_REQUEST',
      title: 'บริษัท ยกเลิก จำกัด',
      status: 'cancelled', priority: 'LOW',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'บริษัท ยกเลิก จำกัด', note: 'ลูกค้าแจ้งยกเลิกโปรเจกต์',
      paymentStatus: null, fulfillmentStatus: null,
      createdAt: iso(2026, 3, 15), updatedAt: iso(2026, 3, 20), closedAt: iso(2026, 3, 20),
      items: [
        { id: 13, ticketId: 10, brand: 'SCG', model: 'Wood Look', color: 'น้ำตาล', texture: 'ลายไม้', size: '20x120 ซม.', factory: 'SCG Ceramics', qty: 200, proposedPrice: null, approvedPrice: null, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 38, ticketId: 10, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED',   fromStatus: null,        toStatus: 'draft',      message: null,                 createdAt: iso(2026, 3, 15) + 'T09:00:00Z' },
        { id: 39, ticketId: 10, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED', fromStatus: 'draft',     toStatus: 'submitted',  message: null,                 createdAt: iso(2026, 3, 15) + 'T09:30:00Z' },
        { id: 40, ticketId: 10, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP', fromStatus: 'submitted', toStatus: 'in_review',  message: null,                 createdAt: iso(2026, 3, 16) + 'T08:00:00Z' },
        { id: 41, ticketId: 10, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CANCELLED', fromStatus: 'in_review', toStatus: 'cancelled',  message: 'ลูกค้าแจ้งยกเลิก', createdAt: iso(2026, 3, 20) + 'T14:00:00Z' },
      ],
      quotation: null,
    },

    // ── Ticket 11: quotation_issued + CUSTOMER_CONFIRMED ────────────────────
    {
      id: 11, code: 'PR-2026-0011', type: 'PRICE_REQUEST',
      title: 'The Emporium Co.',
      status: 'quotation_issued', priority: 'NORMAL',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'The Emporium Co.', note: null, projectId: 2,
      paymentStatus: 'CUSTOMER_CONFIRMED', fulfillmentStatus: null,
      createdAt: iso(2026, 6, 20), updatedAt: iso(2026, 7, 1), closedAt: null,
      items: [
        { id: 14, ticketId: 11, brand: 'Cotto', model: 'Marble Series', color: 'ขาว', texture: 'มัน', size: '60x120 ซม.', factory: 'Cotto Industry', qty: 300, qtySqm: 216, rawPrice: 450, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 580, approvedPrice: 580, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 42, ticketId: 11, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED',            fromStatus: null,              toStatus: 'draft',            message: null, createdAt: iso(2026, 6, 20) + 'T09:00:00Z' },
        { id: 43, ticketId: 11, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED',          fromStatus: 'draft',           toStatus: 'submitted',        message: null, createdAt: iso(2026, 6, 20) + 'T09:30:00Z' },
        { id: 44, ticketId: 11, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP',          fromStatus: 'submitted',       toStatus: 'in_review',        message: null, createdAt: iso(2026, 6, 21) + 'T08:00:00Z' },
        { id: 45, ticketId: 11, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PRICE_PROPOSED',     fromStatus: 'in_review',       toStatus: 'price_proposed',   message: null, createdAt: iso(2026, 6, 23) + 'T14:00:00Z' },
        { id: 46, ticketId: 11, actorId: 8, actorName: 'คุณวิชัย ธนาคาร', kind: 'APPROVED',           fromStatus: 'price_proposed',  toStatus: 'approved',         message: null, createdAt: iso(2026, 6, 24) + 'T10:00:00Z' },
        { id: 47, ticketId: 11, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'QUOTATION_ISSUED',   fromStatus: 'approved',        toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 25) + 'T09:00:00Z' },
        { id: 48, ticketId: 11, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CUSTOMER_CONFIRMED', fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 7, 1)  + 'T11:00:00Z' },
      ],
      quotation: { id: 4, ticketId: 11, number: 'QT-2026-0004', issuedById: 6, issuedByName: 'คุณสมหมาย ขายดี', issuedAt: iso(2026, 6, 25) + 'T09:00:00Z', pdfPath: null, totalAmount: 174000, currency: 'THB' },
    },

    // ── Ticket 12: quotation_issued + DEPOSIT_PAID + IR_ISSUED ───────────────
    {
      id: 12, code: 'PR-2026-0012', type: 'PRICE_REQUEST',
      title: 'Terminal 21 Property',
      status: 'quotation_issued', priority: 'HIGH',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'Terminal 21 Property', note: null, projectId: 3,
      paymentStatus: 'DEPOSIT_PAID', fulfillmentStatus: 'IR_ISSUED',
      createdAt: iso(2026, 6, 1), updatedAt: iso(2026, 6, 25), closedAt: null,
      items: [
        { id: 15, ticketId: 12, brand: 'SCG', model: 'Granite Beige', color: 'เบจ', texture: 'หยาบ', size: '60x60 ซม.', factory: 'SCG Ceramics', qty: 1000, qtySqm: 360, rawPrice: 95, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 130, approvedPrice: 130, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 49, ticketId: 12, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED',               fromStatus: null,               toStatus: 'draft',            message: null, createdAt: iso(2026, 6, 1)  + 'T09:00:00Z' },
        { id: 50, ticketId: 12, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED',             fromStatus: 'draft',            toStatus: 'submitted',        message: null, createdAt: iso(2026, 6, 1)  + 'T09:30:00Z' },
        { id: 51, ticketId: 12, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP',             fromStatus: 'submitted',        toStatus: 'in_review',        message: null, createdAt: iso(2026, 6, 2)  + 'T08:00:00Z' },
        { id: 52, ticketId: 12, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PRICE_PROPOSED',        fromStatus: 'in_review',        toStatus: 'price_proposed',   message: null, createdAt: iso(2026, 6, 5)  + 'T14:00:00Z' },
        { id: 53, ticketId: 12, actorId: 8, actorName: 'คุณวิชัย ธนาคาร', kind: 'APPROVED',              fromStatus: 'price_proposed',   toStatus: 'approved',         message: null, createdAt: iso(2026, 6, 7)  + 'T10:00:00Z' },
        { id: 54, ticketId: 12, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'QUOTATION_ISSUED',      fromStatus: 'approved',         toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 9)  + 'T09:00:00Z' },
        { id: 55, ticketId: 12, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CUSTOMER_CONFIRMED',    fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 12) + 'T11:00:00Z' },
        { id: 56, ticketId: 12, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'DEPOSIT_NOTICE_ISSUED', fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 14) + 'T10:00:00Z' },
        { id: 57, ticketId: 12, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'DEPOSIT_PAID',          fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 18) + 'T15:00:00Z' },
        { id: 58, ticketId: 12, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'IR_ISSUED',             fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 25) + 'T09:00:00Z' },
      ],
      quotation: { id: 5, ticketId: 12, number: 'QT-2026-0005', issuedById: 6, issuedByName: 'คุณสมหมาย ขายดี', issuedAt: iso(2026, 6, 9) + 'T09:00:00Z', pdfPath: null, totalAmount: 130000, currency: 'THB' },
    },

    // ── Ticket 13: quotation_issued + AWAITING_FINAL_PAYMENT + GOODS_RECEIVED ─
    {
      id: 13, code: 'PR-2026-0013', type: 'PRICE_REQUEST',
      title: 'Mega Bangna Retail',
      status: 'quotation_issued', priority: 'HIGH',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'Mega Bangna Retail', note: null,
      paymentStatus: 'AWAITING_FINAL_PAYMENT', fulfillmentStatus: 'GOODS_RECEIVED',
      createdAt: iso(2026, 5, 15), updatedAt: iso(2026, 6, 20), closedAt: null,
      items: [
        { id: 16, ticketId: 13, brand: 'Duragres', model: 'Forest Brown', color: 'น้ำตาล', texture: 'ลายไม้', size: '20x100 ซม.', factory: 'Duragres Thailand', qty: 500, qtySqm: 100, rawPrice: 200, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 265, approvedPrice: 265, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 59, ticketId: 13, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED',               fromStatus: null,               toStatus: 'draft',            message: null, createdAt: iso(2026, 5, 15) + 'T09:00:00Z' },
        { id: 60, ticketId: 13, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED',             fromStatus: 'draft',            toStatus: 'submitted',        message: null, createdAt: iso(2026, 5, 15) + 'T09:30:00Z' },
        { id: 61, ticketId: 13, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP',             fromStatus: 'submitted',        toStatus: 'in_review',        message: null, createdAt: iso(2026, 5, 16) + 'T08:00:00Z' },
        { id: 62, ticketId: 13, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PRICE_PROPOSED',        fromStatus: 'in_review',        toStatus: 'price_proposed',   message: null, createdAt: iso(2026, 5, 20) + 'T14:00:00Z' },
        { id: 63, ticketId: 13, actorId: 8, actorName: 'คุณวิชัย ธนาคาร', kind: 'APPROVED',              fromStatus: 'price_proposed',   toStatus: 'approved',         message: null, createdAt: iso(2026, 5, 22) + 'T10:00:00Z' },
        { id: 64, ticketId: 13, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'QUOTATION_ISSUED',      fromStatus: 'approved',         toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 5, 23) + 'T09:00:00Z' },
        { id: 65, ticketId: 13, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CUSTOMER_CONFIRMED',    fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 5, 26) + 'T11:00:00Z' },
        { id: 66, ticketId: 13, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'DEPOSIT_NOTICE_ISSUED', fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 5, 28) + 'T10:00:00Z' },
        { id: 67, ticketId: 13, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'DEPOSIT_PAID',          fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 2)  + 'T15:00:00Z' },
        { id: 68, ticketId: 13, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'IR_ISSUED',             fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 5)  + 'T09:00:00Z' },
        { id: 69, ticketId: 13, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'IR_SENT',               fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 7)  + 'T09:00:00Z' },
        { id: 70, ticketId: 13, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'SHIPPING',              fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 10) + 'T08:00:00Z' },
        { id: 71, ticketId: 13, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'GOODS_RECEIVED',        fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 18) + 'T14:00:00Z' },
        { id: 72, ticketId: 13, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'AWAITING_FINAL_PAYMENT',fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 20) + 'T09:00:00Z' },
      ],
      quotation: { id: 6, ticketId: 13, number: 'QT-2026-0006', issuedById: 6, issuedByName: 'คุณสมหมาย ขายดี', issuedAt: iso(2026, 5, 23) + 'T09:00:00Z', pdfPath: null, totalAmount: 132500, currency: 'THB' },
    },

    // ── Ticket 14: quotation_issued + FULLY_PAID + GOODS_RECEIVED (พร้อมปิด) ─
    {
      id: 14, code: 'PR-2026-0014', type: 'PRICE_REQUEST',
      title: 'IconSiam Riverside',
      status: 'quotation_issued', priority: 'HIGH',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: 7, assignedToName: 'คุณนำเข้า พานิช',
      customerName: 'IconSiam Riverside', note: null,
      paymentStatus: 'FULLY_PAID', fulfillmentStatus: 'GOODS_RECEIVED',
      createdAt: iso(2026, 5, 1), updatedAt: iso(2026, 7, 5), closedAt: null,
      items: [
        { id: 17, ticketId: 14, brand: 'Cotto', model: 'Luxury Gold', color: 'ทอง', texture: 'มัน', size: '60x120 ซม.', factory: 'Cotto Industry', qty: 800, qtySqm: 576, rawPrice: 600, rawCurrency: 'THB', rawUnit: 'piece', proposedPrice: 780, approvedPrice: 780, currency: 'THB', sortOrder: 0 },
      ],
      events: [
        { id: 73, ticketId: 14, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED',               fromStatus: null,               toStatus: 'draft',            message: null, createdAt: iso(2026, 5, 1)  + 'T09:00:00Z' },
        { id: 74, ticketId: 14, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'SUBMITTED',             fromStatus: 'draft',            toStatus: 'submitted',        message: null, createdAt: iso(2026, 5, 1)  + 'T09:30:00Z' },
        { id: 75, ticketId: 14, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PICKED_UP',             fromStatus: 'submitted',        toStatus: 'in_review',        message: null, createdAt: iso(2026, 5, 2)  + 'T08:00:00Z' },
        { id: 76, ticketId: 14, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'PRICE_PROPOSED',        fromStatus: 'in_review',        toStatus: 'price_proposed',   message: null, createdAt: iso(2026, 5, 6)  + 'T14:00:00Z' },
        { id: 77, ticketId: 14, actorId: 8, actorName: 'คุณวิชัย ธนาคาร', kind: 'APPROVED',              fromStatus: 'price_proposed',   toStatus: 'approved',         message: null, createdAt: iso(2026, 5, 8)  + 'T10:00:00Z' },
        { id: 78, ticketId: 14, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'QUOTATION_ISSUED',      fromStatus: 'approved',         toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 5, 9)  + 'T09:00:00Z' },
        { id: 79, ticketId: 14, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CUSTOMER_CONFIRMED',    fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 5, 13) + 'T11:00:00Z' },
        { id: 80, ticketId: 14, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'DEPOSIT_NOTICE_ISSUED', fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 5, 15) + 'T10:00:00Z' },
        { id: 81, ticketId: 14, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'DEPOSIT_PAID',          fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 5, 20) + 'T15:00:00Z' },
        { id: 82, ticketId: 14, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'IR_ISSUED',             fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 5, 22) + 'T09:00:00Z' },
        { id: 83, ticketId: 14, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'IR_SENT',               fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 5, 24) + 'T09:00:00Z' },
        { id: 84, ticketId: 14, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'SHIPPING',              fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 5, 27) + 'T08:00:00Z' },
        { id: 85, ticketId: 14, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'GOODS_RECEIVED',        fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 5)  + 'T14:00:00Z' },
        { id: 86, ticketId: 14, actorId: 7, actorName: 'คุณนำเข้า พานิช', kind: 'AWAITING_FINAL_PAYMENT',fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 6, 6)  + 'T09:00:00Z' },
        { id: 87, ticketId: 14, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'FULLY_PAID',            fromStatus: 'quotation_issued', toStatus: 'quotation_issued', message: null, createdAt: iso(2026, 7, 5)  + 'T10:00:00Z' },
      ],
      quotation: { id: 7, ticketId: 14, number: 'QT-2026-0007', issuedById: 6, issuedByName: 'คุณสมหมาย ขายดี', issuedAt: iso(2026, 5, 9) + 'T09:00:00Z', pdfPath: null, totalAmount: 624000, currency: 'THB' },
    },

    // ── Ticket 15: lightweight lead-stage deal (V50) — DRAFT, no items yet ───
    {
      id: 15, code: 'PR-2026-0015', type: 'PRICE_REQUEST',
      title: 'โครงการ Central Ladprao ชั้น B1',
      status: 'draft', priority: 'NORMAL',
      createdById: 6, createdByName: 'คุณสมหมาย ขายดี',
      assignedToId: null, assignedToName: null,
      customerName: 'บริษัท สมมติก้าวไกล คอนสตรัคชั่น จำกัด', note: 'ผู้ออกแบบสนใจรุ่น Marble Look — นัดนำเสนอสัปดาห์หน้า',
      projectId: 1,
      paymentStatus: null, fulfillmentStatus: null,
      salesStage: 'PRESENTATION', lostReason: null, lostAt: null,
      stageUpdatedAt: iso(2026, 7, 14) + 'T09:00:00Z',
      createdAt: iso(2026, 7, 10), updatedAt: iso(2026, 7, 14), closedAt: null,
      items: [],
      events: [
        { id: 90, ticketId: 15, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'CREATED',       fromStatus: null,            toStatus: 'draft', message: null, createdAt: iso(2026, 7, 10) + 'T09:00:00Z' },
        { id: 91, ticketId: 15, actorId: 6, actorName: 'คุณสมหมาย ขายดี', kind: 'STAGE_CHANGED', fromStatus: 'LEAD_APPROACH', toStatus: 'PRESENTATION', message: 'เข้าพบผู้ออกแบบแล้ว เตรียมนำเสนอสินค้า', createdAt: iso(2026, 7, 14) + 'T09:00:00Z' },
      ],
      quotation: null,
    },
  ];

  // Sales/CRM PricingRequest chain state matrix: demoSales.js owns tickets 16-18 (rep2's deals +
  // the deal hosting the "extra" downstream states) plus every PricingRequest/FactoryQuote/
  // PricingCosting/PricingDecision/CustomerQuotation/DepositNotice/FactoryPurchaseOrder/
  // DealActivity/attachment row. Only its tickets merge into `tickets` here; the rest is exposed
  // via `salesSeed` below for mockApi.js to push into its own module-level stores (those live in
  // mockApi.js, not `db`).
  const salesSeed = buildDemoSalesSeed();
  tickets.push(...salesSeed.tickets);

  // notifications/profileRequests/leaveRequests/overtimeRequests/specialMoneyRequests live in
  // demoHr.js as a full state matrix.
  const notifications = buildDemoNotifications();
  const profileRequests = buildDemoProfileRequests(employees);
  const leaveRequests = buildDemoLeaveRequests(employees);
  const overtimeRequests = buildDemoOvertimeRequests(employees);
  const specialMoneyRequests = buildDemoSpecialMoneyRequests(employees);
  // Without seed rows every role saw /attendance's empty correction state. See demoHr.js.
  const attendanceCorrectionRequests = buildDemoAttendanceCorrectionRequests(employees);

  // Attendance: Daily punch records (for multiple employees over several days)
  const attendanceRecords = [];
  const attendanceEmployeeIds = [8, 12, 2, 15, 5];
  const baseDate = new Date(2026, 6, 28); // July 28, 2026
  for (let dayOffset = 0; dayOffset < 5; dayOffset++) {
    const workDate = new Date(baseDate);
    workDate.setDate(workDate.getDate() + dayOffset);
    const workDateStr = iso(workDate.getFullYear(), workDate.getMonth() + 1, workDate.getDate());

    for (const empId of attendanceEmployeeIds) {
      const emp = employees[empId - 1];
      // Morning punch (in)
      attendanceRecords.push({
        id: attendanceRecords.length + 1,
        employeeId: emp.id, employeeCode: emp.code, employeeName: emp.nameTh,
        badgeCode: `BC-${20250000 + (emp.id - 1) * 137}`,
        workDate: workDateStr,
        punchTime: `${workDateStr}T08:${String(45 + (emp.id % 10)).padStart(2, '0')}:00Z`,
        punchType: 'IN',
        location: ['สำนักงานใหญ่', 'คลังสินค้า', 'สาขานนทบุรี'][emp.id % 3],
      });
      // Afternoon punch (out)
      attendanceRecords.push({
        id: attendanceRecords.length + 1,
        employeeId: emp.id, employeeCode: emp.code, employeeName: emp.nameTh,
        badgeCode: `BC-${20250000 + (emp.id - 1) * 137}`,
        workDate: workDateStr,
        punchTime: `${workDateStr}T17:${String(45 + (emp.id % 10)).padStart(2, '0')}:00Z`,
        punchType: 'OUT',
        location: ['สำนักงานใหญ่', 'คลังสินค้า', 'สาขานนทบุรี'][emp.id % 3],
      });
    }
  }

  // Projects (context for deal pipeline)
  const projects = [
    {
      id: 1, code: 'PRJ-2026-001', name: 'โครงการ Central Ladprao ชั้น B1',
      customerName: 'บริษัท สมมติก้าวไกล คอนสตรัคชั่น จำกัด',
      location: 'ชั้น B1 ห้างสรรพสินค้า Central Ladprao',
      status: 'ACTIVE', priority: 'HIGH',
      estimatedValue: 450000, actualValue: null,
      startDate: iso(2026, 6, 15), endDate: null,
      description: 'ปูกระเบื้องในห้องน้ำและห้องน้ำสำหรับคนพิการ',
    },
    {
      id: 2, code: 'PRJ-2026-002', name: 'โครงการ The Emporium Co.',
      customerName: 'The Emporium Co.',
      location: 'ศูนย์การค้า The Emporium',
      status: 'ACTIVE', priority: 'NORMAL',
      estimatedValue: 174000, actualValue: 174000,
      startDate: iso(2026, 6, 20), endDate: iso(2026, 7, 30),
      description: 'ปูกระเบื้องห้องโถงและอื่นๆ',
    },
    {
      id: 3, code: 'PRJ-2026-003', name: 'โครงการ Terminal 21 Property',
      customerName: 'Terminal 21 Property',
      location: 'Terminal 21 Bangkok',
      status: 'ACTIVE', priority: 'HIGH',
      estimatedValue: 130000, actualValue: 130000,
      startDate: iso(2026, 6, 1), endDate: null,
      description: 'ปูกระเบื้องพื้นห้องสินค้าและพื้นที่ทั่วไป',
    },
  ];

  // Customers (for sales module)
  const customers = [
    {
      id: 1, code: 'CUST-001', name: 'ห้างสรรพสินค้า Central',
      contactPerson: 'นาย สมชาย ใจดี', phone: '02-640-1111', email: 'procurement@central.co.th',
      address: '1027 ชั้น G-3 ถนนเพชรบุรี ห้างสรรพสินค้า Central World',
      city: 'กรุงเทพมหานคร', paymentTerms: 'Net 30',
      status: 'ACTIVE',
    },
    {
      id: 2, code: 'CUST-002', name: 'ABC Corporation',
      contactPerson: 'นางสาว พิมพ์ พิสัยสุข', phone: '033-555-666', email: 'purchasing@abc.co.th',
      address: '123/45 ซอย 20 ถนนลาดพร้าว เขตจตุจักร',
      city: 'กรุงเทพมหานคร', paymentTerms: 'Net 45',
      status: 'ACTIVE',
    },
    {
      id: 3, code: 'CUST-003', name: 'XYZ Co., Ltd.',
      contactPerson: 'นาย วิรัช สุนทรชัย', phone: '038-888-999', email: 'import@xyz.co.th',
      address: '456/7 ชั้น 2 สยามพารากอน ถนนพระรามที่ 1',
      city: 'กรุงเทพมหานคร', paymentTerms: 'Advance Payment',
      status: 'ACTIVE',
    },
    {
      id: 4, code: 'CUST-004', name: 'The Emporium Co.',
      contactPerson: 'นาย สุรเดช ดีไซน์', phone: '02-721-7777', email: 'design@emporium.co.th',
      address: '622 ถนนสุขุมวิท เขตคลองเตย กรุงเทพมหานคร',
      city: 'กรุงเทพมหานคร', paymentTerms: 'Net 60',
      status: 'ACTIVE',
    },
    {
      id: 5, code: 'CUST-005', name: 'Terminal 21 Property',
      contactPerson: 'นาง สิริชัย ปัญญา', phone: '02-100-7777', email: 'purchasing@terminal21.co.th',
      address: '88 ชั้น 2 ถนนสุขุมวิท คลองเตย กรุงเทพมหานคร',
      city: 'กรุงเทพมหานคร', paymentTerms: 'Net 45',
      status: 'ACTIVE',
    },
  ];

  // Product Catalog (tiles/ceramics with pricing)
  const products = [
    {
      id: 1, code: 'SCG-GRANITE-WHITE', brand: 'SCG', model: 'Granite White', color: 'ขาว',
      texture: 'ด้าน', size: '60x60 ซม.', factory: 'SCG Ceramics',
      costPrice: 95, suggestedPrice: 130, minPrice: 115, maxPrice: 150,
      stock: 2500, unit: 'แผ่น', description: 'กระเบื้องแกรนิตโต้สีขาว ผิวด้าน',
    },
    {
      id: 2, code: 'SCG-GRANITE-BLACK', brand: 'SCG', model: 'Granite Black', color: 'ดำ',
      texture: 'หยาบ', size: '60x60 ซม.', factory: 'SCG Ceramics',
      costPrice: 95, suggestedPrice: 135, minPrice: 120, maxPrice: 155,
      stock: 1800, unit: 'แผ่น', description: 'กระเบื้องแกรนิตโต้สีดำ ผิวหยาบ',
    },
    {
      id: 3, code: 'COTTO-MARBLE', brand: 'Cotto', model: 'Marble Series', color: 'ขาว',
      texture: 'มัน', size: '60x120 ซม.', factory: 'Cotto Industry',
      costPrice: 450, suggestedPrice: 580, minPrice: 520, maxPrice: 650,
      stock: 800, unit: 'แผ่น', description: 'กระเบื้องลายหินอ่อน ขาวผิวมัน',
    },
    {
      id: 4, code: 'COTTO-LUXURY-GOLD', brand: 'Cotto', model: 'Luxury Gold', color: 'ทอง',
      texture: 'มัน', size: '60x120 ซม.', factory: 'Cotto Industry',
      costPrice: 600, suggestedPrice: 780, minPrice: 700, maxPrice: 850,
      stock: 400, unit: 'แผ่น', description: 'กระเบื้องลายทองคำ ผิวมัน',
    },
    {
      id: 5, code: 'DURAGRES-WOOD', brand: 'Duragres', model: 'Wood Texture', color: 'ขาว',
      texture: 'ลายไม้', size: '20x100 ซม.', factory: 'Duragres Thailand',
      costPrice: 200, suggestedPrice: 265, minPrice: 240, maxPrice: 300,
      stock: 1200, unit: 'แผ่น', description: 'กระเบื้องลายไม้ ขาวผิวลายไม้',
    },
  ];

  return {
    employees, users, profileRequests, tickets, notifications,
    leaveRequests, overtimeRequests, specialMoneyRequests, attendanceCorrectionRequests, attendanceRecords,
    projects, customers, products,
    // Sales-chain seed rows for mockApi.js's own module-level stores (mockPricingRequests etc. aren't part of `db`
    // — see mockApi.js's wiring near those declarations).
    salesSeed,
  };
}
