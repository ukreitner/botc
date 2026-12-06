import { useState } from 'react';
import { FileUp } from 'lucide-react';
import { parseScript } from '../engine/data';
import type { Script } from '../engine/types';
import { useApp } from '../store';
import { Sheet, toast } from './kit';

export function ScriptImport({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported?: (s: Script) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const addScript = useApp((s) => s.addScript);

  const finish = (raw: unknown) => {
    try {
      const s = parseScript(raw, 'custom');
      addScript(s);
      toast(`Imported ${s.name} (${s.characters.length} characters)`);
      setText('');
      setError(null);
      onImported?.(s);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const submit = async () => {
    const t = text.trim();
    if (!t) return;
    setError(null);
    if (/^https?:\/\//.test(t)) {
      setBusy(true);
      try {
        const res = await fetch(t);
        finish(await res.json());
      } catch {
        setError("Couldn't download that link. Paste the JSON instead (open the link, copy everything).");
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      finish(JSON.parse(t));
    } catch {
      // Maybe a comma-separated list of names
      const ids = t.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
      if (ids.length > 3) finish([{ id: '_meta', name: 'Custom script' }, ...ids]);
      else setError("That doesn't look like script JSON.");
    }
  };

  const fromFile = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        finish(JSON.parse(await f.text()));
      } catch {
        setError('That file is not valid JSON.');
      }
    };
    input.click();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Import a script"
      footer={
        <>
          <button className="btn" onClick={fromFile}>
            <FileUp size={18} /> File
          </button>
          <button className="btn primary block" disabled={!text.trim() || busy} onClick={submit}>
            {busy ? 'Downloading…' : 'Import'}
          </button>
        </>
      }
    >
      <p className="small muted" style={{ marginTop: 0 }}>
        Paste the JSON from the official script tool (script.bloodontheclocktower.com) or botcscripts, a link to a .json file, or just a list of character names. Homebrew characters defined inline are supported.
      </p>
      <textarea className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder='[{"id":"_meta","name":"My script"},"washerwoman","librarian",…]' style={{ minHeight: 180, fontFamily: 'ui-monospace, monospace', fontSize: 13 }} />
      {error && (
        <div className="hint warn" style={{ marginTop: 10 }}>
          {error}
        </div>
      )}
    </Sheet>
  );
}
