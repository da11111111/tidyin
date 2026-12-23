import { useCallback, useEffect, useState } from 'react';

import type { useLabels } from './labels';
import type { Failure } from './statusSummary';

/** Screen messages that the status card shows. A success passes by itself and a
 * failure stays until it is closed. */
export function useNotices(text: ReturnType<typeof useLabels>) {
  const [messages, setMessages] = useState<readonly string[]>([]);
  const [succeeded, setSucceeded] = useState(0);
  const { coverSaved, favoriteAdded, searchPartial } = text;

  const setNotice = useCallback((value: string) => {
    // Starting something else clears an old success, never an unread failure.
    if (!value) setSucceeded(0);
    else if (value === coverSaved || value === favoriteAdded) setSucceeded((count) => count + 1);
    // Partial search results are on screen already.
    else if (value !== searchPartial) setMessages((current) => current.includes(value) ? current : [...current, value]);
  }, [coverSaved, favoriteAdded, searchPartial]);

  const succeed = useCallback(() => setSucceeded((count) => count + 1), []);

  // For a screen where each new attempt replaces the answer to the last one.
  const clear = useCallback(() => { setMessages([]); setSucceeded(0); }, []);

  useEffect(() => {
    if (!succeeded) return;
    const timer = setTimeout(() => setSucceeded(0), 2000);
    return () => clearTimeout(timer);
  }, [succeeded]);

  const failures: Failure[] = messages.map((message) => ({
    key: message, title: message, detail: '', actions: [],
    dismiss: () => setMessages((current) => current.filter((other) => other !== message)),
  }));

  return { setNotice, succeed, clear, failures, succeeded: succeeded > 0 };
}
