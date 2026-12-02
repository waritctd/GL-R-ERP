import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { deskPage } from '../../components/common/desk.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { useIsDesktop, useIsMobile } from '../../hooks/useIsMobile.js';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { cn } from '../../utils/cn.js';
import { OvertimePanel } from '../overtime/OvertimePanel.jsx';
import { SpecialMoneyPanel } from '../specialmoney/SpecialMoneyPanel.jsx';

const TABS = [
  { key: 'ot', label: 'ล่วงเวลา' },
  { key: 'welfare', label: 'สวัสดิการ / เงินพิเศษ' },
];

// Combined "คำขอ" page: one shell, two tabs (overtime + welfare/special-money), tab state carried in the query
// string so a tab is linkable/shareable/back-button-safe (?tab=ot | ?tab=welfare, default ot).
export function RequestsPage({ user, currentEmployee, showToast }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const activeTab = rawTab === 'welfare' ? 'welfare' : 'ot';
  const isDesktop = useIsDesktop();
  const isMobile = useIsMobile();
  const queryClient = useQueryClient();

  function selectTab(key) {
    const next = new URLSearchParams(searchParams);
    if (key === 'ot') next.delete('tab');
    else next.set('tab', key);
    setSearchParams(next, { replace: false });
  }

  const ActivePanel = activeTab === 'ot' ? OvertimePanel : SpecialMoneyPanel;

  // Desktop: the summary on the head row comes from the active tab's own data, so the tab renders the head.
  const renderHead = (summary) => (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3.5">
      <div className="grid justify-items-start gap-2.5">
        <h1 className="m-0 text-2xl font-bold leading-[1.25]">คำขอเงินพิเศษ</h1>
        <div role="tablist" aria-label="ประเภทคำขอ" className="inline-flex gap-0.5 rounded-md border border-solid border-border bg-surface-subtle p-[3px]">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              className={cn(
                'min-h-[38px] appearance-none whitespace-nowrap rounded-[6px] border-0 px-4 py-0 text-md font-bold',
                activeTab === tab.key ? 'bg-surface text-primary shadow-[var(--shadow-sm)]' : 'bg-transparent text-link',
              )}
              onClick={() => selectTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>
      <p className="m-0 text-md text-text-muted [&_b]:tabular-nums [&_b]:text-text">{summary}</p>
    </header>
  );

  // One tree for both widths: a different shape per width would remount the tab on a resize or tablet rotation
  // and throw away an unsent request.
  return (
    <PageStack className={isDesktop ? cn(deskPage, 'px-2') : undefined}>
      {isDesktop ? null : (
        <>
          {/* Renamed from "คำขอ" (owner, 2026-08-10). The subtitle no longer has to carry the whole meaning, so it drops
           * "ในที่เดียว": with the correction tab gone to /attendance (#643) there are only two tabs left, and "in one
           * place" was describing a three-tab page that no longer exists. */}
          {isMobile ? <PhoneHeader
            title={activeTab === 'welfare' ? (user.role === 'ceo' ? 'สวัสดิการ / เงินพิเศษ' : 'ขอเงินสวัสดิการ') : 'คำขอเงินพิเศษ'} back={activeTab === 'welfare' ? { to: '/employee-requests', label: user.role === 'ceo' ? 'คำขอเงินพิเศษ' : 'คำขอ' } : user.role === 'hr' ? undefined : { to: '/', label: 'หน้าหลัก' }}
            // hr's อนุมัติ tab (board H06): no back, one refresh.
            action={activeTab !== 'welfare' && user.role === 'hr' ? (
              <Button type="button" variant="icon" aria-label="รีเฟรช" className="border-0 bg-transparent text-primary" onClick={() => { queryClient.invalidateQueries({ queryKey: ['overtime'] }); queryClient.invalidateQueries({ queryKey: ['specialMoney'] }); }}>
                <Icon name="refresh" size={22} />
              </Button>
            ) : undefined}
          /> : <PageHeader title="คำขอเงินพิเศษ" subtitle="ค่าล่วงเวลา และสวัสดิการ/เงินพิเศษ" />}

          <div role="tablist" aria-label="ประเภทคำขอ" className="flex gap-2 border-b border-border mobile:-mx-4 mobile:gap-0 mobile:bg-surface mobile:px-2">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.key}
                className={cn(
                  // `appearance-none bg-transparent border-x-0 border-t-0 border-solid` FIRST, for the same reason Tabs.jsx
                  // spells it out: no Tailwind preflight ships here, so a bare <button> keeps the UA's chrome.
                  'appearance-none bg-transparent border-x-0 border-t-0 border-solid',
                  'px-4 py-2.5 text-sm font-bold border-b-2 -mb-px transition-colors mobile:min-h-11 mobile:flex-1 mobile:border-b-[3px] mobile:text-md',
                  activeTab === tab.key
                    ? 'border-primary text-primary'
                    : 'border-transparent text-icon-muted hover:text-text',
                )}
                onClick={() => selectTab(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </>
      )}

      <ActivePanel
        key={activeTab}
        user={user}
        currentEmployee={currentEmployee}
        showToast={showToast}
        renderHead={isDesktop ? renderHead : undefined}
      />
    </PageStack>
  );
}
