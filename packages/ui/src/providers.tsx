import { CreateRemoteRepository } from './create-remote-repository.js';
import { SshKeysButton } from './ssh-keys.js';
import { SavedMergeDrafts } from './saved-merge-drafts.js';
import { SavedPullDrafts } from './saved-pull-drafts.js';
import { SavedIssueDrafts } from './saved-issue-drafts.js';
import { SavedReviewDrafts } from './saved-review-drafts.js';
import { CommandButton } from './commands.js';
import { useDialogFocusRestore } from './dialog-focus.js';
import { useMessages } from './messages.js';
import { useEffect, useRef, useState } from 'react';
import type { ProviderAccount, ProviderAccounts, Request } from '@openkraken/ipc-contract';
import { GitLabSignIn } from './gitlab-sign-in.js';
import { GitHubSignIn } from './github-sign-in.js';
import { BitbucketSignIn } from './bitbucket-sign-in.js';
type ProviderRequest = Extract<
  Request,
  { method: 'providerAccounts' | 'providerConnect' | 'providerDisconnect' | 'providerVerify' }
>;

function AccountsDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const token = useRef<HTMLInputElement>(null);
  const active = useRef<string | undefined>(undefined);
  const alive = useRef(true);
  const [state, setState] = useState<ProviderAccounts>();
  const [provider, setProvider] = useState<ProviderAccount['provider']>('github');
  const [origin, setOrigin] = useState('https://github.com');
  const [pending, setPending] = useState(false);
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [error, setError] = useState<string>();
  const perform = async (request: ProviderRequest) => {
    active.current = request.id;
    setPending(true);
    setError(undefined);
    try {
      const result = await window.openkraken.request(request);
      if (!alive.current) return;
      if (result.kind === 'error') setError(result.message);
      else if (result.kind === 'providerAccounts') setState(result.state);
    } catch {
      if (alive.current) setError('The provider account request could not be completed.');
    } finally {
      active.current = undefined;
      if (alive.current) setPending(false);
    }
  };
  useDialogFocusRestore(dialog);
  useEffect(() => {
    alive.current = true;
    void perform({ id: crypto.randomUUID(), method: 'providerAccounts' });
    return () => {
      alive.current = false;
      if (active.current) void window.openkraken.cancel(active.current);
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="reference-dialog provider-dialog"
      aria-label="Provider accounts"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2>Provider accounts</h2>
      <p>
        Connect GitHub, GitHub Enterprise, GitLab, Bitbucket Cloud, Bitbucket Data Center, or Azure
        DevOps to your local app.
      </p>
      {state && !state.keychainAvailable && (
        <p role="status">Unlock or enable your operating-system keychain to connect a provider.</p>
      )}
      {state?.warning && (
        <p role="alert">
          {state.warning === 'corrupt-metadata'
            ? 'Saved provider account metadata was damaged and backed up. Reconnect your accounts to restore them.'
            : state.warning === 'unreadable-metadata'
              ? 'Saved provider account metadata could not be read. Check the profile directory before reconnecting.'
              : state.warning === 'corrupt-credentials'
                ? 'One or more saved provider credentials could not be read. Reconnect or forget affected accounts.'
                : state.warning === 'missing-credentials'
                  ? 'One or more accounts are missing saved credentials. Reconnect or forget affected accounts.'
                  : 'Unused orphaned credential files were detected and will be cleaned up when you reconnect or forget an account.'}
        </p>
      )}
      {state?.accounts.map((account) => (
        <section key={account.id} className="remote-entry">
          <strong>{account.login}</strong>
          {account.credentialStatus && (
            <p role="alert">
              {account.credentialStatus === 'missing'
                ? 'Saved credential is missing. Reconnect or forget this account.'
                : 'Saved credential is unreadable or damaged. Reconnect or forget this account.'}
            </p>
          )}
          <p>
            {account.provider === 'bitbucket-dc'
              ? 'Bitbucket Data Center'
              : account.provider === 'azure'
                ? 'Azure DevOps'
                : account.provider === 'bitbucket'
                  ? 'Bitbucket Cloud'
                  : account.provider === 'gitlab'
                    ? 'GitLab'
                    : 'GitHub'}{' '}
            · {account.origin}
          </p>
          {account.provider !== 'bitbucket' &&
            account.provider !== 'bitbucket-dc' &&
            account.provider !== 'azure' && (
              <CreateRemoteRepository
                key={account.login}
                account={account}
                disabled={!state.keychainAvailable || pending || deviceBusy}
              />
            )}
          {account.provider !== 'bitbucket-dc' && account.provider !== 'azure' && (
            <SavedIssueDrafts account={account} />
          )}
          {account.provider !== 'azure' && <SavedPullDrafts account={account} />}
          {account.provider !== 'azure' && <SavedMergeDrafts account={account} />}
          {account.provider === 'github' && <SavedReviewDrafts scope={{ accountId: account.id }} />}
          <button
            disabled={pending || deviceBusy}
            onClick={() =>
              void perform({
                id: crypto.randomUUID(),
                method: 'providerDisconnect',
                accountId: account.id,
              })
            }
          >
            Forget {account.login}
          </button>
          <button
            disabled={pending || deviceBusy}
            onClick={() =>
              void perform({
                id: crypto.randomUUID(),
                method: 'providerVerify',
                accountId: account.id,
              })
            }
          >
            Verify {account.login}
          </button>
        </section>
      ))}
      {state?.accounts.length === 0 && <p>No provider accounts connected.</p>}
      <label>
        Provider type
        <select
          aria-label="Provider type"
          value={provider}
          disabled={pending || deviceBusy}
          onChange={(event) => {
            const selected =
              event.target.value === 'bitbucket-dc'
                ? 'bitbucket-dc'
                : event.target.value === 'azure'
                  ? 'azure'
                  : event.target.value === 'bitbucket'
                    ? 'bitbucket'
                    : event.target.value === 'gitlab'
                      ? 'gitlab'
                      : 'github';
            setProvider(selected);
            setOrigin(
              selected === 'bitbucket-dc'
                ? 'https://'
                : selected === 'azure'
                  ? 'https://dev.azure.com/'
                  : selected === 'bitbucket'
                    ? 'https://bitbucket.org'
                    : selected === 'gitlab'
                      ? 'https://gitlab.com'
                      : 'https://github.com',
            );
            if (token.current) token.current.value = '';
            setError(undefined);
          }}
        >
          <option value="github">GitHub / GitHub Enterprise</option>
          <option value="gitlab">GitLab / Self-Managed</option>
          <option value="bitbucket">Bitbucket Cloud</option>
          <option value="bitbucket-dc">Bitbucket Data Center / Server</option>
          <option value="azure">Azure DevOps / Server</option>
        </select>
      </label>
      <label>
        Provider host
        <input
          type="url"
          form="provider-token-form"
          required
          value={origin}
          readOnly={provider === 'bitbucket'}
          placeholder={
            provider === 'azure'
              ? 'https://dev.azure.com/organization or https://server/collection'
              : undefined
          }
          maxLength={2048}
          disabled={pending || deviceBusy}
          onChange={(event) => setOrigin(event.target.value)}
        />
      </label>
      {provider === 'github' ? (
        <GitHubSignIn
          enabled={!!state?.keychainAvailable && !pending}
          onBusy={setDeviceBusy}
          onConnected={(state) => {
            setState(state);
            setError(undefined);
          }}
        />
      ) : provider === 'gitlab' ? (
        <GitLabSignIn
          origin={origin}
          enabled={!!state?.keychainAvailable && !pending}
          onBusy={setDeviceBusy}
          onConnected={(state) => {
            setState(state);
            setError(undefined);
          }}
        />
      ) : provider === 'bitbucket' ? (
        <BitbucketSignIn
          enabled={!!state?.keychainAvailable && !pending}
          onBusy={setDeviceBusy}
          onConnected={(state) => {
            setState(state);
            setError(undefined);
          }}
        />
      ) : null}
      <form
        id="provider-token-form"
        onSubmit={(event) => {
          event.preventDefault();
          const value = token.current?.value ?? '';
          if (token.current) token.current.value = '';
          void perform({
            id: crypto.randomUUID(),
            method: 'providerConnect',
            options: { provider, origin, token: value },
          });
        }}
      >
        <label>
          {provider === 'bitbucket-dc'
            ? 'HTTP access token'
            : provider === 'bitbucket'
              ? 'API token'
              : 'Personal access token'}
          <input
            ref={token}
            type="password"
            required
            autoComplete="off"
            spellCheck={false}
            maxLength={16384}
            disabled={pending || deviceBusy || !state?.keychainAvailable}
          />
        </label>
        {provider === 'bitbucket' && (
          <p>
            Use a scoped API token with read:user:bitbucket, read:workspace:bitbucket and
            read:repository:bitbucket. Pull-request and issue collaboration also requires
            read:pullrequest:bitbucket, write:pullrequest:bitbucket and issue scopes. Pushing also
            requires write:repository:bitbucket.
          </p>
        )}
        {provider === 'bitbucket-dc' && (
          <p>
            Enter your self-hosted Bitbucket Data Center HTTPS origin and an HTTP access token
            created in your account settings.
          </p>
        )}
        {provider === 'azure' && (
          <p>
            Enter https://dev.azure.com/organization or your self-hosted Azure DevOps Server
            collection URL. Use a Personal Access Token with Code (Read &amp; Write), Pull Request
            Threads, and Work Items scopes as needed.
          </p>
        )}
        <p>
          Your token is sent only to the selected provider and stored using operating-system
          protection. Forgetting an account removes the local credential; revoke it at the provider
          if needed.
        </p>
        <button disabled={pending || deviceBusy || !state?.keychainAvailable}>
          Connect account
        </button>
      </form>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <SshKeysButton disabled={pending || deviceBusy} />
        <button
          disabled={pending || deviceBusy}
          onClick={() => void perform({ id: crypto.randomUUID(), method: 'providerAccounts' })}
        >
          Refresh accounts
        </button>
        <button onClick={close}>Close accounts</button>
      </div>
    </dialog>
  );
}
export function ProviderAccountsControl() {
  const { messages } = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <>
      <CommandButton command="providers.accounts" onClick={() => setOpen(true)}>
        {messages.providerAccountsButton}
      </CommandButton>
      {open && <AccountsDialog close={() => setOpen(false)} />}
    </>
  );
}
