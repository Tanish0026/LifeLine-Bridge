import { useEffect, useRef, useState } from 'react';

/**
 * Browser dictation (the Web Speech API) behind one hook.
 *
 * The API is still vendor-prefixed and typed inconsistently across browsers, so
 * its shims live here instead of inside the intake page: the page keeps only the
 * form state and decides where dictated text goes.
 */

export type DictationState = 'idle' | 'listening' | 'unsupported';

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

export interface Dictation {
  state: DictationState;
  error: string | null;
  /** True once dictation has contributed text, even if it is edited afterwards. */
  used: boolean;
  toggle: () => void;
  reset: () => void;
}

/**
 * @param onTranscript Receives each finished utterance, already trimmed. The
 * caller decides how it joins the text it already holds.
 */
export function useDictation(onTranscript: (transcript: string) => void): Dictation {
  const [state, setState] = useState<DictationState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [used, setUsed] = useState(false);
  const recognitionRef = useRef<Recognition | null>(null);
  // Held in a ref so a new callback identity never rebuilds the recognition session.
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  // Stop the microphone if the page unmounts mid-sentence.
  useEffect(
    () => () => {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
    },
    [],
  );

  const toggle = (): void => {
    setError(null);
    if (state === 'listening') {
      recognitionRef.current?.stop();
      setState('idle');
      return;
    }

    const Constructor = getRecognitionConstructor();
    if (!Constructor) {
      setState('unsupported');
      setError('This browser does not support live dictation. Type the report instead — the pipeline is identical.');
      return;
    }

    try {
      const recognition = new Constructor();
      recognition.lang = 'en-IN';
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        // Each final utterance is trimmed before it is joined, so a phrase split
        // across results does not reach the caller with doubled spaces.
        const utterances: string[] = [];
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index];
          const utterance = result?.isFinal ? result[0].transcript.trim() : '';
          if (utterance) utterances.push(utterance);
        }
        if (utterances.length > 0) {
          onTranscriptRef.current(utterances.join(' '));
          setUsed(true);
        }
      };
      recognition.onerror = (event) => {
        setError(
          event.error === 'not-allowed'
            ? 'Microphone permission was denied. Type the report instead.'
            : 'Dictation stopped unexpectedly. You can keep typing.',
        );
        setState('idle');
      };
      recognition.onend = () => setState('idle');
      recognitionRef.current = recognition;
      recognition.start();
      setState('listening');
      setUsed(true);
    } catch {
      setState('unsupported');
      setError('Dictation could not start. Type the report instead.');
    }
  };

  const reset = (): void => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setState('idle');
    setError(null);
    setUsed(false);
  };

  return { state, error, used, toggle, reset };
}
