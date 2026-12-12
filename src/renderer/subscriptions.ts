import { useEffect, useRef, useState } from 'react';
import { errorMessage } from './notices';

type Follow = { repo: string; folders: string[]; added: string[]; error?: string };
const preference = 'followed-repositories-v1';

function readSubscriptions(): Follow[] {
  try {
    const items: Follow[] = JSON.parse(localStorage.getItem(preference) ?? '[]');
    return items.filter((item) => typeof item?.repo === 'string' &&
      Array.isArray(item.folders) && Array.isArray(item.added) &&
      [...item.folders, ...item.added].every((path) => typeof path === 'string'));
  } catch { return []; }
}

// Remember the last complete tree separately from unread folders. A transient
// failure must not turn every existing skill into a new notification.
export function useSubscriptions() {
  const [items, setItems] = useState(readSubscriptions);
  const latest = useRef(items);
  const [checking, setChecking] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState('');

  function save(next: Follow[]) {
    const data = next.map(({ repo, folders, added }) => ({ repo, folders, added }));
    try { localStorage.setItem(preference, JSON.stringify(data)); }
    catch { setError('Couldn’t save repository preferences.'); return; }
    latest.current = next;
    setItems(next);
  }

  async function check(input?: string) {
    if (running.current) return;
    running.current = true;
    setChecking(true);
    setError('');
    try {
      if (input) {
        const result = await window.skillsFather.repositoryFolders(input);
        if (!latest.current.some(({ repo }) => repo === result.repo)) {
          save([{ ...result, added: [] }, ...latest.current]);
        }
      } else {
        for (const { repo } of latest.current) {
          try {
            const { folders } = await window.skillsFather.repositoryFolders(repo);
            save(latest.current.map((item) => {
              if (repo !== item.repo) return item;
              const known = new Set(item.folders);
              const unread = new Set(item.added);
              return { repo, folders, added: folders.filter((folder) => !known.has(folder) || unread.has(folder)) };
            }));
          } catch (issue) {
            save(latest.current.map((item) => item.repo === repo ? { ...item, error: errorMessage(issue) } : item));
          }
        }
      }
    } catch (issue) { setError(errorMessage(issue)); }
    finally { running.current = false; setChecking(false); }
  }

  useEffect(() => {
    if (latest.current.length) void check();
    const timer = window.setInterval(() => { if (latest.current.length) void check(); }, 6 * 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  return {
    items, error, checking, check, unread: items.reduce((total, item) => total + item.added.length, 0),
    remove: (repo: string) => save(latest.current.filter((item) => item.repo !== repo)),
    markRead: (repo: string) => save(latest.current.map((item) => item.repo === repo ? { ...item, added: [] } : item)),
  };
}

export type Subscriptions = ReturnType<typeof useSubscriptions>;
