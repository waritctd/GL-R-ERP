import { Component } from 'react';
import { reportClientError } from '../../app/errorReporter.js';
import { Button } from './Button.jsx';
import { ErrorReportStrip } from './ErrorReportStrip.jsx';
import { StatePanel } from './StatePanel.jsx';

export class ErrorBoundary extends Component {
  state = { error: null, report: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('UI ErrorBoundary caught:', error, info);
    this.setState({ report: reportClientError(error) });
  }

  reset = () => {
    this.setState({ error: null, report: null });
  };

  render() {
    const { error, report } = this.state;
    const { fallback, children } = this.props;

    if (error) {
      if (typeof fallback === 'function') {
        return fallback({ error, reset: this.reset });
      }
      return <DefaultErrorFallback reset={this.reset} report={report} />;
    }

    return children;
  }
}

function DefaultErrorFallback({ reset, report }) {
  return (
    <div className="mx-auto w-full max-w-[520px]">
      <StatePanel
        state="error"
        className="not-last:rounded-b-none"
        title="โหลดหน้านี้ไม่สำเร็จ"
        description="ลองใหม่อีกครั้ง หรือโหลดหน้าใหม่หากข้อมูลยังไม่แสดง"
        action={(
          <Button type="button" variant="secondary" onClick={reset}>
            ลองใหม่
          </Button>
        )}
        secondaryAction={(
          <Button type="button" variant="primary" onClick={() => window.location.reload()}>
            โหลดหน้าใหม่
          </Button>
        )}
      />
      <ErrorReportStrip report={report} />
    </div>
  );
}
