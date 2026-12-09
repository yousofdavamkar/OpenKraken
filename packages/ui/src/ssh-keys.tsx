import { useEffect, useRef, useState } from 'react';
import { useDialogFocusRestore } from './dialog-focus.js';
import {
  sshKeyFileNameSchema,
  sshKeyTitleSchema,
  type ProviderAccounts,
  type SshKeyList,
  type SshPublicKey,
  type SshUploadedKey,
} from '@openkraken/ipc-contract';
import { useCommandAction } from './commands.js';

export function SshKeysDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const passphraseRef = useRef<HTMLInputElement>(null);
  const confirmPassphraseRef = useRef<HTMLInputElement>(null);
  const active = useRef<string | undefined>(undefined);
  const alive = useRef(true);

  const [list, setList] = useState<SshKeyList>();
  const [accounts, setAccounts] = useState<ProviderAccounts>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Generate Ed25519 key fields
  const [fileName, setFileName] = useState('id_ed25519_openkraken');
  const [comment, setComment] = useState('');
  const [chooseLocation, setChooseLocation] = useState(false);
  const [generated, setGenerated] = useState<SshPublicKey>();

  // Upload public key fields
  const [selectedKeyId, setSelectedKeyId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [title, setTitle] = useState('OpenKraken');
  const [reviewingUpload, setReviewingUpload] = useState(false);
  const [uploaded, setUploaded] = useState<SshUploadedKey>();
  const [uploadUncertain, setUploadUncertain] = useState(false);

  const loadAll = async () => {
    const listId = crypto.randomUUID();
    const accountsId = crypto.randomUUID();
    active.current = listId;
    setLoading(true);
    setError('');
    try {
      const [keysResult, accountsResult] = await Promise.all([
        window.openkraken.request({ id: listId, method: 'sshKeysList' }),
        window.openkraken.request({ id: accountsId, method: 'providerAccounts' }),
      ]);
      if (!alive.current) return;
      if (keysResult.kind === 'sshKeys') {
        setList(keysResult.list);
        setSelectedKeyId((current) =>
          keysResult.list.keys.some((key) => key.id === current)
            ? current
            : (keysResult.list.keys[0]?.id ?? ''),
        );
      } else if (keysResult.kind === 'error') {
        setError(keysResult.message);
      }
      if (accountsResult.kind === 'providerAccounts') {
        setAccounts(accountsResult.state);
        setAccountId((current) =>
          accountsResult.state.accounts.some((item) => item.id === current)
            ? current
            : (accountsResult.state.accounts[0]?.id ?? ''),
        );
      }
    } catch {
      if (alive.current) setError('SSH keys could not be loaded.');
    } finally {
      active.current = undefined;
      if (alive.current) setLoading(false);
    }
  };

  useDialogFocusRestore(dialog);
  useEffect(() => {
    alive.current = true;
    void loadAll();
    return () => {
      alive.current = false;
      if (active.current) void window.openkraken.cancel(active.current);
    };
  }, []);

  const validFileName = sshKeyFileNameSchema.safeParse(fileName).success;
  const selectedKey = list?.keys.find((key) => key.id === selectedKeyId);
  const selectedAccount = accounts?.accounts.find((account) => account.id === accountId);
  const validTitle = sshKeyTitleSchema.safeParse(title).success;

  const generateKey = async () => {
    if (busy || !validFileName) return;
    const passphrase = passphraseRef.current?.value ?? '';
    const confirmPassphrase = confirmPassphraseRef.current?.value ?? '';
    if (passphrase !== confirmPassphrase) {
      setError('Passphrase confirmation does not match.');
      return;
    }
    // Clear passphrase inputs immediately so secrets are never retained in DOM state.
    if (passphraseRef.current) passphraseRef.current.value = '';
    if (confirmPassphraseRef.current) confirmPassphraseRef.current.value = '';
    const id = crypto.randomUUID();
    active.current = id;
    setBusy(true);
    setError('');
    setGenerated(undefined);
    try {
      const result = await window.openkraken.request({
        id,
        method: 'sshKeyGenerate',
        options: { fileName, comment, passphrase, chooseLocation },
      });
      if (!alive.current) return;
      if (result.kind === 'sshKeyGenerated') {
        setGenerated(result.key);
        setList((current) =>
          current
            ? {
                ...current,
                keys: [
                  ...current.keys.filter((item) => item.id !== result.key.id),
                  result.key,
                ].sort((a, b) => a.fileName.localeCompare(b.fileName)),
              }
            : { directory: '~/.ssh', keys: [result.key], skipped: 0 },
        );
        setSelectedKeyId(result.key.id);
        if (result.key.comment) setTitle(result.key.comment);
      } else if (result.kind === 'error') {
        setError(result.message);
      } else if (result.kind === 'cancelled') {
        setError('SSH key generation cancelled.');
      }
    } catch {
      if (alive.current) setError('SSH key generation could not be completed.');
    } finally {
      active.current = undefined;
      if (alive.current) setBusy(false);
    }
  };

  const confirmUpload = async () => {
    if (busy || !selectedKey || !selectedAccount || !validTitle) return;
    const id = crypto.randomUUID();
    active.current = id;
    setBusy(true);
    setError('');
    setUploaded(undefined);
    setUploadUncertain(false);
    try {
      const result = await window.openkraken.request({
        id,
        method: 'sshKeyUpload',
        options: {
          accountId: selectedAccount.id,
          keyId: selectedKey.id,
          fingerprint: selectedKey.fingerprint,
          title: title.trim(),
        },
      });
      if (!alive.current) return;
      if (result.kind === 'sshKeyUploaded') {
        setUploaded(result.uploaded);
        setReviewingUpload(false);
      } else if (result.kind === 'error') {
        setError(result.message);
        setReviewingUpload(false);
        if (result.code === 'PROVIDER_WRITE_UNCERTAIN') setUploadUncertain(true);
      } else if (result.kind === 'cancelled') {
        setError('SSH key upload cancelled.');
        setReviewingUpload(false);
      }
    } catch {
      if (alive.current) {
        setError(
          'The SSH key upload result is unknown. Check your provider SSH key settings before retrying.',
        );
        setReviewingUpload(false);
        setUploadUncertain(true);
      }
    } finally {
      active.current = undefined;
      if (alive.current) setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="reference-dialog provider-dialog ssh-keys-dialog"
      aria-label="SSH keys"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) close();
      }}
    >
      <h2>SSH keys</h2>
      <p>
        Inspect local OpenSSH public keys (<code>*.pub</code>), generate new Ed25519 keys, and
        upload public keys to connected providers. Private keys are never read.
      </p>

      <section aria-label="Local public keys">
        <h3>Local public keys</h3>
        {list && (
          <p>
            Directory: <code>{list.directory}</code> · {list.keys.length} public key
            {list.keys.length === 1 ? '' : 's'}
            {list.skipped > 0 ? ` · ${list.skipped} unreadable or invalid skipped` : ''}
          </p>
        )}
        {loading && <p role="status">Loading local SSH public keys…</p>}
        {!loading && list?.keys.length === 0 && <p>No OpenSSH public keys found in ~/.ssh.</p>}
        {!!list?.keys.length && (
          <ul aria-label="Public key list">
            {list.keys.map((key) => (
              <li key={key.id}>
                <strong>{key.fileName}</strong> · {key.keyType}
                {key.comment ? ` · ${key.comment}` : ''}
                <div>
                  <code>{key.fingerprint}</code>
                </div>
              </li>
            ))}
          </ul>
        )}
        <button type="button" disabled={loading || busy} onClick={() => void loadAll()}>
          Refresh SSH keys
        </button>
      </section>

      <section aria-label="Generate Ed25519 SSH key">
        <h3>Generate Ed25519 SSH key</h3>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void generateKey();
          }}
        >
          <fieldset disabled={busy}>
            <legend>New Ed25519 key</legend>
            <label>
              Key file name
              <input
                required
                maxLength={128}
                value={fileName}
                onChange={(event) => setFileName(event.target.value)}
              />
            </label>
            {fileName && !validFileName && (
              <p>Use letters, numbers, dots, hyphens or underscores without a .pub extension.</p>
            )}
            <label>
              Comment (optional)
              <input
                maxLength={256}
                placeholder="you@example.com"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
              />
            </label>
            <label>
              Passphrase (optional)
              <input
                ref={passphraseRef}
                type="password"
                autoComplete="new-password"
                maxLength={1024}
              />
            </label>
            <label>
              Confirm passphrase
              <input
                ref={confirmPassphraseRef}
                type="password"
                autoComplete="new-password"
                maxLength={1024}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={chooseLocation}
                onChange={(event) => setChooseLocation(event.target.checked)}
              />{' '}
              Choose destination with save dialog
            </label>
            <p>
              Passphrases are sent directly to <code>ssh-keygen</code> and are never logged or
              stored. Existing key files are never overwritten.
            </p>
            <button type="submit" disabled={!validFileName}>
              Generate Ed25519 key
            </button>
          </fieldset>
        </form>
        {generated && (
          <p role="status">
            Generated <strong>{generated.fileName}</strong> ({generated.keyType}) ·{' '}
            <code>{generated.fingerprint}</code>
          </p>
        )}
      </section>

      <section aria-label="Upload public key to provider">
        <h3>Upload public key to provider</h3>
        {!accounts?.keychainAvailable && accounts && (
          <p>Unlock your operating-system keychain to upload keys to a provider.</p>
        )}
        {accounts?.accounts.length === 0 && (
          <p>Connect a GitHub, GitLab, or Bitbucket account in Provider accounts first.</p>
        )}
        {!!accounts?.accounts.length && !!list?.keys.length && (
          <>
            <fieldset disabled={busy || reviewingUpload || !accounts.keychainAvailable}>
              <legend>Upload target</legend>
              <label>
                Public key
                <select
                  aria-label="Public key to upload"
                  value={selectedKeyId}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    setSelectedKeyId(nextId);
                    setUploaded(undefined);
                    setUploadUncertain(false);
                    const nextKey = list.keys.find((item) => item.id === nextId);
                    if (nextKey?.comment) setTitle(nextKey.comment);
                  }}
                >
                  {list.keys.map((key) => (
                    <option key={key.id} value={key.id}>
                      {key.fileName} ({key.keyType})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Provider account
                <select
                  aria-label="Target provider account"
                  value={accountId}
                  onChange={(event) => {
                    setAccountId(event.target.value);
                    setUploaded(undefined);
                    setUploadUncertain(false);
                  }}
                >
                  {accounts.accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.login} · {account.provider} ({account.origin})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Key title
                <input
                  required
                  maxLength={255}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              {!reviewingUpload && !uploadUncertain && (
                <button
                  type="button"
                  disabled={!selectedKey || !selectedAccount || !validTitle}
                  onClick={() => {
                    setError('');
                    setUploaded(undefined);
                    setReviewingUpload(true);
                  }}
                >
                  Review SSH key upload
                </button>
              )}
            </fieldset>
            {reviewingUpload && selectedKey && selectedAccount && (
              <section aria-label="Confirm SSH key upload">
                <p>
                  Upload public key <strong>{selectedKey.fileName}</strong> ({selectedKey.keyType})
                  as <strong>{title.trim()}</strong> to <strong>{selectedAccount.login}</strong> on{' '}
                  {selectedAccount.origin}?
                </p>
                <p>
                  Fingerprint: <code>{selectedKey.fingerprint}</code>
                </p>
                <p>Only the validated public key text is sent. Your private key stays local.</p>
                <button type="button" disabled={busy} onClick={() => setReviewingUpload(false)}>
                  Edit upload
                </button>
                <button type="button" disabled={busy} onClick={() => void confirmUpload()}>
                  Confirm upload
                </button>
              </section>
            )}
            {uploadUncertain && (
              <section aria-label="Uncertain SSH key upload">
                <p>
                  The upload may have completed on the provider. Check your provider SSH key
                  settings before trying again.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setUploadUncertain(false);
                    setError('');
                  }}
                >
                  I checked; return to upload form
                </button>
              </section>
            )}
          </>
        )}
        {uploaded && (
          <p role="status">
            Uploaded SSH key <strong>{uploaded.title}</strong> (ID: {uploaded.id}) ·{' '}
            <code>{uploaded.fingerprint}</code>
          </p>
        )}
      </section>

      {busy && <p role="status">Working…</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" disabled={busy} onClick={close}>
          Close SSH keys
        </button>
      </div>
    </dialog>
  );
}

export function SshKeysButton({ disabled }: { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" disabled={disabled} onClick={() => setOpen(true)}>
        SSH keys
      </button>
      {open && <SshKeysDialog close={() => setOpen(false)} />}
    </>
  );
}

export function SshKeysCommand() {
  const [open, setOpen] = useState(false);
  useCommandAction('providers.sshKeys', () => setOpen(true));
  return open ? <SshKeysDialog close={() => setOpen(false)} /> : null;
}
