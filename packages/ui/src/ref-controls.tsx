import type { GraphView, Ref } from '@openkraken/ipc-contract';
import { useRepository } from './store.js';
import { toggleHideRef, togglePinRef, toggleSoloRef } from './context-menu.js';

export function RefControls({ reference }: { reference: Ref }) {
  const { snapshot, busy: active, syncing, setView } = useRepository();
  const busy = syncing ? undefined : active;
  if (!snapshot || (reference.objectType !== 'commit' && reference.peeledType !== 'commit'))
    return null;
  const view = snapshot.view,
    name = reference.name;
  const hidden = view.hiddenRefs.includes(name),
    solo = view.soloRef === name,
    pinned = view.pinnedRef === name;
  const change = (next: GraphView) => void setView(next);
  return (
    <div className="ref-controls" aria-label={`View controls for ${reference.shortName}`}>
      <button
        disabled={!!busy}
        aria-label={`Hide ${reference.name}`}
        title={hidden ? 'Show' : 'Hide'}
        aria-pressed={hidden}
        onClick={() => change(toggleHideRef(view, name))}
      >
        {hidden ? 'Show' : 'Hide'}
      </button>
      <button
        disabled={!!busy}
        aria-label={`Solo ${reference.name}`}
        title="Solo"
        aria-pressed={solo}
        onClick={() => change(toggleSoloRef(view, name))}
      >
        Solo
      </button>
      {reference.kind !== 'stash' && (
        <button
          disabled={!!busy}
          aria-label={`Pin ${reference.name}`}
          title="Pin"
          aria-pressed={pinned}
          onClick={() => change(togglePinRef(view, name))}
        >
          Pin
        </button>
      )}
    </div>
  );
}
