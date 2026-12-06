import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, LoadingState, Stat } from '../client/components/ui';

/**
 * The shared primitives carry the console's accessibility contract: every state
 * is announced, every field is described, every card is labelled. These are
 * assertions on the rendered markup, so a refactor cannot quietly drop them.
 */

describe('UI primitives', () => {
  test('a busy button announces its state, refuses activation and keeps focus', () => {
    const busy = renderToStaticMarkup(
      <Button variant="primary" busy>
        Saving
      </Button>,
    );
    expect(busy).toContain('aria-busy="true"');
    // aria-disabled rather than disabled: the focused control must not be
    // removed from the tab order while a request is in flight.
    expect(busy).toContain('aria-disabled="true"');
    expect(busy).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(busy).toContain('class="btn btn--primary');
    expect(busy).toContain('spinner');
    expect(busy).toContain('aria-hidden="true"');

    const idle = renderToStaticMarkup(<Button>Save</Button>);
    expect(idle).toContain('type="button"');
    expect(idle).not.toContain('aria-busy');
    expect(idle).not.toContain('disabled');
  });

  test('a titled card is a labelled section, and an untitled one is not', () => {
    const titled = renderToStaticMarkup(
      <Card title="Verification" description="Evidence, layer by layer." id="verify">
        <p>body</p>
      </Card>,
    );
    expect(titled).toContain('aria-labelledby="verify-heading"');
    expect(titled).toContain('id="verify-heading"');
    expect(titled).toContain('Verification');
    expect(titled).toContain('Evidence, layer by layer.');

    const plain = renderToStaticMarkup(
      <Card>
        <p>body</p>
      </Card>,
    );
    expect(plain).not.toContain('aria-labelledby');
    expect(plain).not.toContain('<h2');
  });

  test('a field associates its hint and error text with the control it describes', () => {
    const markup = renderToStaticMarkup(
      <Field label="Headline" htmlFor="headline" hint="One line" error="Too short" required>
        <input id="headline" />
      </Field>,
    );

    expect(markup).toContain('<label for="headline">');
    expect(markup).toContain('id="headline-hint"');
    expect(markup).toContain('id="headline-error"');
    expect(markup).toContain('role="alert"');
    expect(markup).toContain('aria-invalid="true"');
    expect(markup).toContain('aria-required="true"');
    expect(markup).toContain('aria-describedby="headline-hint headline-error"');
  });

  test('a valid field adds neither an error nor a describedby it does not need', () => {
    const markup = renderToStaticMarkup(
      <Field label="Area" htmlFor="area">
        <input id="area" />
      </Field>,
    );
    expect(markup).not.toContain('aria-invalid');
    expect(markup).not.toContain('role="alert"');
    expect(markup).not.toContain('aria-describedby');
  });

  test('alerts, badges and states use the role their urgency requires', () => {
    expect(
      renderToStaticMarkup(
        <Alert tone="danger" title="Failed">
          no
        </Alert>,
      ),
    ).toContain('role="alert"');
    expect(renderToStaticMarkup(<Alert tone="success">yes</Alert>)).toContain('role="status"');
    expect(renderToStaticMarkup(<Badge tone="success">Corroborated</Badge>)).toContain('badge badge--success');

    const loading = renderToStaticMarkup(<LoadingState />);
    expect(loading).toContain('role="status"');
    expect(loading).toContain('Loading…');

    const failed = renderToStaticMarkup(<ErrorState message="Queue unavailable" onRetry={() => undefined} />);
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('Queue unavailable');
    expect(failed).toContain('Try again');

    expect(renderToStaticMarkup(<ErrorState message="Queue unavailable" />)).not.toContain('Try again');

    const empty = renderToStaticMarkup(<EmptyState title="Nothing here" description="Try again later" />);
    expect(empty).toContain('Nothing here');
    expect(empty).toContain('Try again later');

    const stat = renderToStaticMarkup(<Stat label="Open incidents" value="12" hint="New or acknowledged" />);
    expect(stat).toContain('Open incidents');
    expect(stat).toContain('12');
    expect(stat).toContain('New or acknowledged');
  });
});
