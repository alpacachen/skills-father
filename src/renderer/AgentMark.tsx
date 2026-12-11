import { Terminal } from 'lucide-react';
import { useState } from 'react';
import logoFiles from './agent-logo-files.json';

const logos: Partial<Record<string, string>> = logoFiles;

export function AgentMark({ id }: { id: string }) {
  const [failedLogo, setFailedLogo] = useState<string>();
  const logo = Object.hasOwn(logos, id) ? logos[id] : undefined;

  return (
    <span className="agent-mark" data-agent={id} aria-hidden="true">
      {logo && failedLogo !== logo
        ? <img src={`./agents/${logo}`} alt="" draggable={false} onError={() => setFailedLogo(logo)} />
        : <Terminal />}
    </span>
  );
}
