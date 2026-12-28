import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PHONE_BTN, PHONE_PAD, PhoneCallout, PhoneCard, PhonePill, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { POLICY_PDF_HREF } from './LeavePolicyBar.jsx';

// M87: what the system checks on a leave request, in the words of §5 of the company announcement. The rules
// themselves live in the backend (LeaveRuleMessages); this page only summarises them for the reader.
const BLEED = 'mobile:-mt-[var(--deal-scroll-pad-y)] mobile:-mr-[var(--deal-scroll-pad-x)] mobile:-ml-[var(--deal-scroll-pad-left)]';

const RULES = [
  { title: '5.1 ลาป่วย', note: 'ต้องแนบใบรับรองแพทย์ · ไม่มีใบรับรองแพทย์ได้จำนวนครั้งจำกัดต่อเดือน · ถ้าใช้ครบแล้ว หรือยื่นใบรับรองช้า ยังส่งคำขอได้ แต่ถ้าอนุมัติจะไม่ได้รับค่าจ้างทั้งคำขอ' },
  {
    title: '5.2 ลากิจ',
    note: 'ยังไม่ผ่านทดลองงาน หรือใช้สิทธิ์ลาฉุกเฉินของเดือนครบแล้ว ยังส่งคำขอได้ แต่ถ้าอนุมัติจะไม่ได้รับค่าจ้างทั้งคำขอ · เพดานวันลาปีแรก และพิธีสมรส 3 วัน ถ้าเกิน เฉพาะวันที่เกินจะไม่ได้รับค่าจ้าง',
    reasons: ['ทำใบขับขี่ / ติดต่องานราชการ', 'กิจธุระอันจำเป็นของครอบครัว', 'ปฏิบัติธรรมทางศาสนาตามธรรมเนียมปฏิบัติ', 'พิธีสมรส (ของตนเองหรือบุตร) ลาได้ไม่เกิน 3 วัน', 'งานศพของบุคคลในครอบครัว', 'อื่นๆ'],
  },
  { title: '5.3 เงื่อนไขทั่วไป', note: 'อายุงานไม่ถึงเกณฑ์ ยังส่งคำขอได้ แต่ถ้าอนุมัติจะไม่ได้รับค่าจ้างทั้งคำขอ · ส่งคำขอไม่ได้ ถ้าไม่เหลือคนทำงานในแผนก (5.3.2) ลากิจติดกับลาพักร้อน (5.3.3) หรือยื่นใบลาออกแล้วขอลากิจหรือลาพักร้อน (5.3.4)' },
  { title: '5.6 สิทธิ์ครั้งเดียวตลอดการทำงาน', note: 'ลาบางประเภทใช้ได้ครั้งเดียวตลอดการทำงาน' },
  { title: 'แจ้งล่วงหน้า', note: 'แจ้งล่วงหน้าไม่ครบกำหนดตามข้อ 5 ยังส่งคำขอได้ แต่ถ้าอนุมัติจะไม่ได้รับค่าจ้างทั้งคำขอ (ยกเว้นลากิจฉุกเฉินที่ยังไม่เกินสิทธิ์ของเดือน) ระบบจะเตือนก่อนส่ง' },
];

export function LeavePolicyPage() {
  const [openError, setOpenError] = useState('');
  const availability = useQuery({
    queryKey: queryKeys.leavePolicyDocumentAvailable(),
    queryFn: () => api.leave.policyDocumentAvailable(),
  });
  const status = availability.isError ? 'check-failed' : availability.data;

  async function openPdf() {
    setOpenError('');
    if (status !== 'available') {
      window.open(POLICY_PDF_HREF, '_blank', 'noopener');
      return;
    }
    try {
      const blob = await api.leave.downloadPolicyDocument();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      setOpenError(error?.message || 'เปิดเอกสารไม่สำเร็จ');
    }
  }

  return (
    <PhoneStack>
      <PhoneHeader title="ประกาศวันลา" back={{ to: '/leave', label: 'การลา' }} />
      <header className={`grid gap-2 bg-surface px-4 pt-3 pb-3.5 ${BLEED}`}>
        <h1 className="m-0 text-xl font-bold leading-[1.25]">กฎระเบียบพนักงาน เรื่องวันเวลาทำงานและการลาหยุดงาน</h1>
        <div className="flex flex-wrap gap-1.5">
          <PhonePill tone="ok">ฉบับที่ใช้อยู่</PhonePill>
          <PhonePill>มีผล 1 ต.ค. 2567</PhonePill>
        </div>
        <p className="m-0 text-md text-text-muted">ข้อ 5 คือที่มาของกฎการลาทั้งหมด ระบบใช้ข้อนี้ตรวจคำขอลาของคุณก่อนส่งทุกครั้ง</p>
      </header>

      <PhoneSection title="สรุปกฎที่ระบบตรวจให้" meta="ข้อ 5">
        {RULES.map((rule) => (
          <PhoneCard key={rule.title} className={PHONE_PAD}>
            <p className="m-0 text-lg font-bold">{rule.title}</p>
            <p className="m-0 text-md text-text-muted">{rule.note}</p>
            {rule.reasons ? (
              <>
                <p className="m-0 mt-1 text-sm text-text-muted">เหตุผลการลากิจที่ระบุได้</p>
                <ul className="m-0 grid list-none gap-1 p-0 text-phone-md">
                  {rule.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                </ul>
              </>
            ) : null}
          </PhoneCard>
        ))}
      </PhoneSection>

      <PhoneSection title="เกณฑ์ตามกฎหมาย">
        <PhoneCallout tone="info" icon="info">
          อ้างอิง พ.ร.บ. คุ้มครองแรงงาน พ.ศ. 2541: ลากิจธุระจำเป็นไม่น้อยกว่า 3 วันต่อปี, ลาป่วยได้รับค่าจ้างไม่เกิน 30 วันทำงานต่อปี และลาพักร้อนไม่น้อยกว่า 6 วันต่อปีหลังทำงานครบ 1 ปี
        </PhoneCallout>
        <a href="https://www.mol.go.th/employee/สิทธิตามกฎหมายแรงงาน" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center self-start px-1 text-phone-md font-bold text-link no-underline">กระทรวงแรงงาน</a>
      </PhoneSection>

      <PhoneSection title="เอกสารฉบับจริง">
        <PhoneCard className={PHONE_PAD}>
          <p className="m-0">ไฟล์ที่เห็นในหน้า “การลา” เปลี่ยนตามฉบับที่มีผลบังคับใช้ ระบบตรวจกับเซิร์ฟเวอร์ก่อนเปิดทุกครั้ง</p>
          <p className="m-0 text-md text-text-muted">ถ้าตรวจกับเซิร์ฟเวอร์ไม่ได้ จะแสดงไฟล์สำรองที่ติดมากับระบบแทน</p>
        </PhoneCard>
        {status === 'check-failed' ? (
          <>
            <PhoneCallout tone="warn" icon="triangleAlert"><span role="alert">ตรวจสอบฉบับล่าสุดจากระบบไม่สำเร็จ ไฟล์ที่แสดงอาจไม่ใช่ฉบับปัจจุบัน</span></PhoneCallout>
            <Button type="button" variant="secondary" className={`${PHONE_BTN} text-link`} onClick={() => availability.refetch()}>ลองใหม่</Button>
          </>
        ) : null}
        {openError ? <p role="alert" className="m-0 px-1 text-sm font-bold text-danger">{openError}</p> : null}
      </PhoneSection>

      <PhoneActionBar>
        <Button type="button" className={PHONE_BTN} onClick={openPdf} disabled={availability.isPending}>
          <Icon name="fileText" size={18} />เปิดประกาศวันลา (PDF)
        </Button>
      </PhoneActionBar>
    </PhoneStack>
  );
}

export default LeavePolicyPage;
