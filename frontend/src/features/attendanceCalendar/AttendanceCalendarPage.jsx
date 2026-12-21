import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { PhoneSegmented } from '../../components/common/phone.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { PageStack } from '../../components/common/Layout.jsx';
import { Tabs, TabPanel } from '../../components/common/Tabs.jsx';
import { ATTENDANCE_CALENDAR_TABS, resolveAttendanceCalendarTab } from './attendanceCalendarTabs.js';
import { HolidaysTab } from './HolidaysTab.jsx';
import { WorkSchedulesTab } from './WorkSchedulesTab.jsx';
import { AssignmentsTab } from './AssignmentsTab.jsx';

const TAB_ID_PREFIX = 'attendance-calendar';

/** PR #480 shipped a complete HR/CEO write API for hr.holiday and hr.work_schedule_assignment with no UI at
 * all. This page is that UI. */
export function AttendanceCalendarPage({ showToast }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = resolveAttendanceCalendarTab(searchParams.get('tab'));
  const isMobile = useIsMobile();

  function setActiveTab(tabId) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tabId);
      return next;
    }, { replace: true });
  }

  return (
    <PageStack>
      {isMobile ? (
        <>
          <PhoneHeader title="ปฏิทินและตารางเวลาทำงาน" back={{ to: '/menu', label: 'เมนู' }} />
          <PhoneSegmented items={ATTENDANCE_CALENDAR_TABS} value={activeTab} onChange={setActiveTab} label="ปฏิทินวันหยุดและตารางเวลาทำงาน" idPrefix={TAB_ID_PREFIX} />
          {activeTab === 'workSchedules' ? (
            <p className="m-0 text-sm text-text-muted">วันหยุดบริษัท ตารางเวลาทำงาน และการมอบหมายตารางให้พนักงาน/แผนก/ฝ่าย</p>
          ) : null}
        </>
      ) : (
        <>
          <PageHeader
            title="ปฏิทินวันหยุดและตารางเวลาทำงาน"
            subtitle="วันหยุดบริษัท ตารางเวลาทำงาน และการมอบหมายตารางให้พนักงาน/แผนก/ฝ่าย"
          />

          <Tabs
            items={ATTENDANCE_CALENDAR_TABS}
            value={activeTab}
            onChange={setActiveTab}
            ariaLabel="ปฏิทินวันหยุดและตารางเวลาทำงาน"
            idPrefix={TAB_ID_PREFIX}
          />
        </>
      )}

      <TabPanel id="holidays" idPrefix={TAB_ID_PREFIX} active={activeTab === 'holidays'}>
        <HolidaysTab showToast={showToast} />
      </TabPanel>

      <TabPanel id="workSchedules" idPrefix={TAB_ID_PREFIX} active={activeTab === 'workSchedules'}>
        <WorkSchedulesTab />
      </TabPanel>

      <TabPanel id="assignments" idPrefix={TAB_ID_PREFIX} active={activeTab === 'assignments'}>
        <AssignmentsTab showToast={showToast} />
      </TabPanel>
    </PageStack>
  );
}
