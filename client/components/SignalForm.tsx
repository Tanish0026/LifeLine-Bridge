import { useState, type FormEvent, type ReactElement } from 'react';
import { CATEGORIES, CATEGORY_LABELS, SEVERITIES, type Category } from '../../src/shared/constants';
import type { SignalInput } from '../../src/shared/schemas';
import { ApiError, api } from '../lib/api';
import { titleCase } from '../lib/format';
import { Alert, Button, Field } from './ui';

/**
 * Manual signal entry. The form owns its fields and their validation; the page
 * only decides what happens once a signal has been stored.
 */

type SignalKind = SignalInput['kind'];

export interface SignalFormValues {
  kind: SignalKind;
  headline: string;
  body: string;
  area: string;
  category: Category | '';
  severity: SignalInput['severity'];
  observedAt: string;
  sourceName: string;
  sourceUrl: string;
}

/** A `datetime-local` value (no zone suffix) for the current local time. */
function currentLocalDateTime(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function emptyValues(): SignalFormValues {
  return {
    kind: 'field',
    headline: '',
    body: '',
    area: '',
    category: '',
    severity: 'moderate',
    observedAt: currentLocalDateTime(),
    sourceName: '',
    sourceUrl: '',
  };
}

/**
 * Maps the form onto the API contract: text is trimmed and an empty optional
 * field is omitted rather than sent as an empty string the schema would reject.
 */
export function toSignalInput(values: SignalFormValues): SignalInput {
  const observedAt = new Date(values.observedAt);
  if (Number.isNaN(observedAt.getTime())) {
    throw new Error('Choose a valid date and time for when this was observed.');
  }

  const sourceUrl = values.sourceUrl.trim();
  return {
    kind: values.kind,
    headline: values.headline.trim(),
    body: values.body.trim(),
    area: values.area.trim(),
    category: values.category || null,
    severity: values.severity,
    observedAt: observedAt.toISOString(),
    sourceName: values.sourceName.trim(),
    ...(sourceUrl ? { sourceUrl } : {}),
  };
}

export interface SignalFormProps {
  /** Called after the signal is stored, so the page can refresh its list. */
  onSaved: () => Promise<void>;
}

export function SignalForm({ onSaved }: SignalFormProps): ReactElement {
  const [values, setValues] = useState<SignalFormValues>(emptyValues);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const update = <K extends keyof SignalFormValues>(key: K, value: SignalFormValues[K]): void => {
    setValues((current) => ({ ...current, [key]: value }));
  };

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setFormError(null);
    setFields({});
    try {
      await api.createSignal(toSignalInput(values));
      setValues(emptyValues());
      await onSaved();
    } catch (cause) {
      if (cause instanceof ApiError) {
        setFormError(cause.message);
        setFields(cause.fields);
      } else {
        setFormError(cause instanceof Error ? cause.message : 'The signal could not be saved.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      {formError ? (
        <Alert tone="danger" title="Signal not saved">
          {formError}
        </Alert>
      ) : null}

      <div className="filter-grid filter-grid--two">
        <Field label="Signal type" htmlFor="signal-kind" required error={fields.kind}>
          <select
            id="signal-kind"
            value={values.kind}
            onChange={(event) => update('kind', event.target.value as SignalKind)}
          >
            <option value="weather">Weather</option>
            <option value="traffic">Traffic</option>
            <option value="news">News</option>
            <option value="field">Field / partner</option>
          </select>
        </Field>

        <Field label="Severity" htmlFor="signal-severity" required error={fields.severity}>
          <select
            id="signal-severity"
            value={values.severity}
            onChange={(event) => update('severity', event.target.value as SignalInput['severity'])}
          >
            {SEVERITIES.map((severity) => (
              <option key={severity} value={severity}>
                {titleCase(severity)}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <Field label="Headline" htmlFor="signal-headline" required error={fields.headline}>
        <input
          id="signal-headline"
          value={values.headline}
          maxLength={160}
          required
          onChange={(event) => update('headline', event.target.value)}
        />
      </Field>

      <Field label="Detail" htmlFor="signal-body" hint="What exactly was observed or issued?" error={fields.body}>
        <textarea
          id="signal-body"
          rows={3}
          maxLength={1000}
          value={values.body}
          onChange={(event) => update('body', event.target.value)}
        />
      </Field>

      <Field
        label="Area"
        htmlFor="signal-area"
        hint="The place names a report would mention, e.g. “Adyar Chennai”."
        required
        error={fields.area}
      >
        <input
          id="signal-area"
          value={values.area}
          maxLength={120}
          required
          onChange={(event) => update('area', event.target.value)}
        />
      </Field>

      <Field label="Hazard category (optional)" htmlFor="signal-category" error={fields.category}>
        <select
          id="signal-category"
          value={values.category}
          onChange={(event) => update('category', event.target.value as Category | '')}
        >
          <option value="">Not specific</option>
          {CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {CATEGORY_LABELS[category]}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Observed at" htmlFor="signal-observed" required error={fields.observedAt}>
        <input
          id="signal-observed"
          type="datetime-local"
          value={values.observedAt}
          required
          onChange={(event) => update('observedAt', event.target.value)}
        />
      </Field>

      <Field label="Source name" htmlFor="signal-source" required error={fields.sourceName}>
        <input
          id="signal-source"
          value={values.sourceName}
          maxLength={80}
          required
          placeholder="e.g. Regional Meteorological Centre"
          onChange={(event) => update('sourceName', event.target.value)}
        />
      </Field>

      <Field label="Source URL (optional)" htmlFor="signal-url" error={fields.sourceUrl}>
        <input
          id="signal-url"
          type="url"
          value={values.sourceUrl}
          maxLength={500}
          placeholder="https://…"
          onChange={(event) => update('sourceUrl', event.target.value)}
        />
      </Field>

      <Button type="submit" variant="primary" busy={busy} className="btn--block">
        Save signal
      </Button>
    </form>
  );
}
