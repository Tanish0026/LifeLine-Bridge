import { useEffect, useRef, useState, type ChangeEvent, type ReactElement } from 'react';
import { LIMITS, CATEGORY_LABELS } from '../../src/shared/constants';
import type { IntakeReceipt } from '../../src/shared/schemas';
import { ApiError, api, type ReportDraft } from '../lib/api';
import { OUTCOME_LABELS, bandTone, outcomeTone, verificationTone } from '../lib/badges';
import { confidencePercent, verificationLabel } from '../lib/format';
import { Alert, Badge, Button, Card, Field } from '../components/ui';

interface PhotoState {
  dataUrl: string;
  base64: string;
  mimeType: string;
  name: string;
}

interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type RecognitionConstructor = new () => Recognition;

function getRecognitionConstructor(): RecognitionConstructor | null {
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function IntakePage({ signedIn }: { signedIn: boolean }): ReactElement {
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<PhotoState | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [voiceState, setVoiceState] = useState<'idle' | 'listening' | 'unsupported'>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  // Provenance is cumulative: editing dictated text must not turn a voice report
  // into a typed one, and a photo report stays a photo report.
  const [voiceUsed, setVoiceUsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<IntakeReceipt | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);

  useEffect(
    () => () => {
      recognitionRef.current?.stop();
      if (photo?.dataUrl) URL.revokeObjectURL(photo.dataUrl);
    },
    [photo],
  );

  const reset = (): void => {
    setReceipt(null);
    setText('');
    setPhoto(null);
    setPhotoError(null);
    setVoiceUsed(false);
    setError(null);
  };

  const toggleVoice = (): void => {
    setVoiceError(null);
    if (voiceState === 'listening') {
      recognitionRef.current?.stop();
      setVoiceState('idle');
      return;
    }

    const Constructor = getRecognitionConstructor();
    if (!Constructor) {
      setVoiceState('unsupported');
      setVoiceError(
        'This browser does not support live dictation. Type the report instead — the pipeline is identical.',
      );
      return;
    }

    try {
      const recognition = new Constructor();
      recognition.lang = 'en-IN';
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        let transcript = '';
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index];
          if (result?.isFinal) transcript += `${result[0].transcript} `;
        }
        if (transcript.trim()) {
          setText((current) => `${current}${current && !current.endsWith(' ') ? ' ' : ''}${transcript.trim()}`);
          setVoiceUsed(true);
        }
      };
      recognition.onerror = (event) => {
        setVoiceError(
          event.error === 'not-allowed'
            ? 'Microphone permission was denied. Type the report instead.'
            : 'Dictation stopped unexpectedly. You can keep typing.',
        );
        setVoiceState('idle');
      };
      recognition.onend = () => setVoiceState('idle');
      recognitionRef.current = recognition;
      recognition.start();
      setVoiceState('listening');
      setVoiceUsed(true);
    } catch {
      setVoiceState('unsupported');
      setVoiceError('Dictation could not start. Type the report instead.');
    }
  };

  const onPhotoChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    setPhotoError(null);
    if (!file) return;

    if (!LIMITS.allowedPhotoTypes.includes(file.type as (typeof LIMITS.allowedPhotoTypes)[number])) {
      setPhotoError('Use a JPEG, PNG or WebP image.');
      return;
    }
    if (file.size > LIMITS.maxPhotoBytes) {
      setPhotoError('Images must be 4 MB or smaller.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.slice(result.indexOf(',') + 1) : '';
      if (!base64) {
        setPhotoError('That image could not be read.');
        return;
      }
      if (photo?.dataUrl) URL.revokeObjectURL(photo.dataUrl);
      setPhoto({ dataUrl: URL.createObjectURL(file), base64, mimeType: file.type, name: file.name });
    };
    reader.onerror = () => setPhotoError('That image could not be read.');
    reader.readAsDataURL(file);
  };

  const clearPhoto = (): void => {
    if (photo?.dataUrl) URL.revokeObjectURL(photo.dataUrl);
    setPhoto(null);
  };

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const payload: ReportDraft = {
        text: text.trim(),
        sourceType: photo ? 'photo' : voiceUsed ? 'voice' : 'text',
        language: 'en',
        ...(photo ? { photo: { mimeType: photo.mimeType, dataBase64: photo.base64 } } : {}),
      };

      const result = await api.submitReport(payload);
      setReceipt(result.receipt);
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : 'The report could not be submitted. Check your connection and try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  if (receipt) {
    return (
      <div className="stack intake">
        <header className="page-heading">
          <div>
            <p className="eyebrow">Report received</p>
            <h1>Your report is in the response queue</h1>
            <p className="page-heading__lede">
              Reference <code>{receipt.id.slice(0, 8)}</code>. A coordinator reviews every report before any action is
              dispatched. If this is a life-threatening emergency, call your local emergency number now.
            </p>
          </div>
        </header>

        <Card title="What we understood">
          <div className="badge-row">
            <Badge tone={bandTone(receipt.priorityBand)}>{receipt.priorityBand}</Badge>
            <Badge tone="neutral">{CATEGORY_LABELS[receipt.category]}</Badge>
            <Badge tone={verificationTone(receipt.verificationStatus)}>
              {verificationLabel(receipt.verificationStatus)}
            </Badge>
            <Badge tone="neutral">{confidencePercent(receipt.confidence)} evidence</Badge>
          </div>

          <h2 className="receipt-title">{receipt.title}</h2>
          <p>{receipt.summary}</p>
          <dl className="fact-grid fact-grid--two">
            <div>
              <dt>Location</dt>
              <dd>{receipt.locationText}</dd>
            </div>
            <div>
              <dt>People affected</dt>
              <dd>{receipt.peopleAffected === null ? 'unknown' : String(receipt.peopleAffected)}</dd>
            </div>
          </dl>

          {receipt.engineNote ? (
            <Alert tone="warning" title="How this was processed">
              {receipt.engineNote}
            </Alert>
          ) : (
            <Alert tone="success" title="Extracted with Gemini">
              The report was parsed by the configured Gemini model and validated against the extraction schema.
            </Alert>
          )}

          <h3>What was checked</h3>
          <ul className="check-list">
            {receipt.checks.map((check) => (
              <li key={check.id}>
                <div className="check-list__head">
                  <span className="check-list__label">{check.label}</span>
                  <Badge tone={outcomeTone(check.outcome)}>{OUTCOME_LABELS[check.outcome]}</Badge>
                </div>
                <p className="check-list__detail">{check.detail}</p>
              </li>
            ))}
          </ul>

          {receipt.duplicateSuspected ? (
            <Alert tone="warning" title="Possible duplicate">
              A similar report was received recently. Coordinators will merge them if they describe the same situation.
            </Alert>
          ) : null}

          <h3>Actions proposed for a coordinator</h3>
          <ol className="action-list">
            {receipt.actions.map((action) => (
              <li key={action.title} className="action">
                <h4>{action.title}</h4>
                <p className="action__meta">
                  {action.ownerRole} · {action.timeframe}
                </p>
              </li>
            ))}
          </ol>

          <div className="button-row">
            <Button variant="primary" onClick={reset}>
              Report another situation
            </Button>
            {signedIn ? (
              <a className="btn btn--secondary" href={`#/incidents/${receipt.id}`}>
                Open in console
              </a>
            ) : (
              <a className="btn btn--secondary" href="#/login">
                Operator sign in
              </a>
            )}
          </div>
        </Card>
      </div>
    );
  }

  const canSubmit = Boolean(photo) || text.trim().length >= 8;

  return (
    <div className="stack intake">
      <header className="page-heading">
        <div>
          <p className="eyebrow">Public report intake</p>
          <h1>Tell us what is happening</h1>
          <p className="page-heading__lede">
            Write it in your own words — messy is fine. Add a photo or dictate it. We turn it into a structured report,
            check it against other sources, and put it in front of a coordinator.
          </p>
        </div>
      </header>

      <Alert tone="warning" title="This is not an emergency line">
        If someone is in immediate danger, call your local emergency number first. This form is for coordinating
        community response.
      </Alert>

      {error ? (
        <Alert tone="danger" title="Report not submitted">
          {error}
        </Alert>
      ) : null}

      <Card title="Your report" description="Nothing is sent to responders automatically; a person reviews it first.">
        <div className="field">
          <label htmlFor="report-text">
            What is happening?{' '}
            <span className="field__required" aria-hidden="true">
              *
            </span>
          </label>
          <p className="field__hint" id="report-text-hint">
            Include where it is, how many people are affected, and what is needed most. Do not include ID numbers.
          </p>
          <textarea
            id="report-text"
            rows={7}
            maxLength={LIMITS.maxReportTextLength}
            value={text}
            aria-describedby="report-text-hint report-text-counter"
            onChange={(event) => setText(event.target.value)}
            placeholder="e.g. Water is rising near the Adyar bridge, my uncle and three kids are stuck on the first floor. We need a boat."
          />
          <p className="counter" id="report-text-counter">
            {text.length} / {LIMITS.maxReportTextLength} characters
          </p>
        </div>

        <div className="input-row">
          <Button
            variant={voiceState === 'listening' ? 'danger' : 'secondary'}
            onClick={toggleVoice}
            aria-pressed={voiceState === 'listening'}
          >
            {voiceState === 'listening' ? 'Stop dictation' : 'Dictate instead'}
          </Button>
          <span className="muted" aria-live="polite">
            {voiceState === 'listening'
              ? 'Listening… speak clearly, then press stop.'
              : 'Voice input uses your browser’s speech recognition; nothing is recorded by this app.'}
          </span>
        </div>
        {voiceError ? <p className="field__hint">{voiceError}</p> : null}

        <hr className="divider" />

        <Field
          label="Photo (optional)"
          htmlFor="report-photo"
          hint="JPEG, PNG or WebP up to 4 MB. Photos are analysed by the configured model and are not stored."
          error={photoError ?? undefined}
        >
          <input
            id="report-photo"
            type="file"
            accept={LIMITS.allowedPhotoTypes.join(',')}
            capture="environment"
            onChange={onPhotoChange}
          />
        </Field>

        {photo ? (
          <div className="photo-preview">
            <img src={photo.dataUrl} alt="Preview of what you selected" width={320} height={200} />
            <div>
              <p>{photo.name}</p>
              <Button variant="ghost" onClick={clearPhoto}>
                Remove photo
              </Button>
            </div>
          </div>
        ) : null}

        <div className="button-row button-row--end">
          <a className="btn btn--ghost" href={signedIn ? '#/incidents' : '#/login'}>
            Cancel
          </a>
          <Button variant="primary" busy={busy} disabled={!canSubmit} onClick={() => void submit()}>
            Submit report
          </Button>
        </div>
        {!canSubmit ? (
          <p className="muted">Add a short description (at least 8 characters) or a photo to continue.</p>
        ) : null}
      </Card>

      <Card title="What happens next">
        <ol className="steps">
          <li>
            <strong>Structured extraction.</strong> Names, places and needs are pulled out of your words into a strict
            schema; unreadable details are marked unknown rather than guessed.
          </li>
          <li>
            <strong>Independent checks.</strong> The report is compared with weather, traffic and partner signals for
            the same area. Contradictions are shown, not hidden.
          </li>
          <li>
            <strong>Human approval.</strong> A coordinator reviews the evidence and approves, blocks or escalates each
            proposed action. Every decision is logged.
          </li>
        </ol>
      </Card>
    </div>
  );
}
