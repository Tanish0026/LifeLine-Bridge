import { Component, type ErrorInfo, type ReactElement, type ReactNode } from 'react';
import { EmptyState } from './ui';

/**
 * Last line of defence for the console.
 *
 * A hash route does not reload the page, so a component that throws while
 * rendering (an unexpected payload shape, a stale deep link) would otherwise
 * unmount the tree and leave a blank screen with nothing in the UI to recover
 * from. The boundary keeps a readable page, logs the failure, and lets the
 * operator return to the queue without reloading.
 */

interface Props {
  children: ReactNode;
}

interface State {
  failed: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // The message is logged; the render tree that failed is not sent anywhere.
    console.error(
      JSON.stringify({
        level: 'error',
        message: 'ui_render_failed',
        reason: error.message,
        component: info.componentStack?.trim().split('\n')[1]?.trim() ?? null,
      }),
    );
  }

  private readonly reset = (): void => {
    this.setState({ failed: false });
  };

  override render(): ReactElement {
    if (!this.state.failed) return <>{this.props.children}</>;

    return (
      <main id="main" tabIndex={-1}>
        <div role="alert">
          <EmptyState
            title="This page could not be displayed"
            description="Something in this view failed to render. Your data is safe — go back to the queue and open the report again."
            action={
              <div className="button-row">
                <a className="btn btn--primary" href="#/incidents" onClick={this.reset}>
                  Back to the response queue
                </a>
                <button type="button" className="btn btn--ghost" onClick={this.reset}>
                  Try this page again
                </button>
              </div>
            }
          />
        </div>
      </main>
    );
  }
}
