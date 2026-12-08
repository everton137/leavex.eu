// Bluesky ⇄ Fediverse bridge helper for /bridge/. Loaded only by layouts/bridge/single.html.
// Links like #fediverse open that question.
const target = location.hash && document.getElementById(location.hash.slice(1));
if (target instanceof HTMLDetailsElement) target.open = true;

const API = 'https://public.api.bsky.app/xrpc';
const BRIDGE_ACCOUNT = 'ap.brid.gy';
const BRIDGE_URL = 'https://bsky.app/profile/ap.brid.gy';
const FEDIVERSE_BRIDGE_DOMAIN = 'bsky.brid.gy';
// Handles of Fediverse accounts bridged into Bluesky end with this.
const FEDIVERSE_SUFFIX = '.ap.brid.gy';
const FALLBACK = 'You can still build the bridge with the button above.';
// Bluesky's "share" link: opens the post composer with the text filled in.
const COMPOSE_URL = 'https://bsky.app/intent/compose';

const root = document.getElementById('check');
const toggle = root.querySelector('.bridge-toggle');
const panel = document.getElementById('check-panel');
const form = document.getElementById('lookup');
const input = document.getElementById('account-input');
const listbox = document.getElementById('suggestions');
const message = document.getElementById('message');
const result = document.getElementById('result');

root.hidden = false;
const PAGE_URL = root.dataset.pageUrl || location.href.split('#')[0];

toggle.addEventListener('click', () => {
  const isOpen = toggle.getAttribute('aria-expanded') === 'true';
  toggle.setAttribute('aria-expanded', String(!isOpen));
  panel.hidden = isOpen;
  if (!isOpen) input.focus();
});

// ---------- Bluesky public API calls ----------

async function xrpc(method, params, signal) {
  const url = `${API}/${method}?${new URLSearchParams(params)}`;
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.message || `HTTP ${response.status}`), { status: response.status });
  }
  return response.json();
}

let bridgeDid = null;
function getBridgeDid() {
  bridgeDid ??= xrpc('com.atproto.identity.resolveHandle', { handle: BRIDGE_ACCOUNT })
    .then((r) => r.did)
    .catch((err) => {
      bridgeDid = null; // retry on the next attempt
      throw err;
    });
  return bridgeDid;
}

// ---------- DOM building (always with textContent) ----------

/** Avatar thumbnail: the Bluesky CDN has a ready-made small size. */
const thumbnail = (url) => url.replace('/img/avatar/', '/img/avatar_thumbnail/');

function renderAvatar(account) {
  const img = document.createElement('img');
  img.className = 'bridge-avatar';
  img.alt = '';
  img.width = 40;
  img.height = 40;
  img.referrerPolicy = 'no-referrer';
  if (account.avatar) img.src = thumbnail(account.avatar);
  return img;
}

function renderIdentity(account) {
  const box = document.createElement('span');
  box.className = 'bridge-identity';
  const name = document.createElement('strong');
  name.textContent = account.displayName?.trim() || account.handle;
  const handle = document.createElement('span');
  handle.textContent = `@${account.handle}`;
  box.append(name, handle);
  return box;
}

function renderWho(account) {
  const who = document.createElement('div');
  who.className = 'bridge-who';
  who.append(renderAvatar(account), renderIdentity(account));
  return who;
}

function renderBridgeButton() {
  const a = document.createElement('a');
  a.className = 'bridge-button';
  a.href = BRIDGE_URL;
  a.textContent = 'Build the bridge on Bluesky';
  return a;
}

/** Status line. Strings are text; [text] items are shown emphasized. */
function renderStatus(...parts) {
  const p = document.createElement('p');
  p.className = 'bridge-status';
  for (const part of parts) {
    if (typeof part === 'string') {
      p.append(part);
    } else {
      const em = document.createElement('em');
      em.textContent = part[0];
      p.append(em);
    }
  }
  return p;
}

/** "Not your account?" link: a Bluesky post asking the account to bridge. */
function renderAskLink(account) {
  const text =
    `Hi @${account.handle}! People on the Fediverse would love to follow you! ` +
    `One follow of @${BRIDGE_ACCOUNT} bridges your account. More details: ${PAGE_URL}`;
  const p = document.createElement('p');
  p.className = 'bridge-ask';
  const a = document.createElement('a');
  a.href = `${COMPOSE_URL}?${new URLSearchParams({ text })}`;
  a.textContent = 'Ask them on Bluesky';
  p.append('Not your account? ', a);
  return p;
}

/** Label, address and (when the browser allows it) a copy button. */
function renderAddress(label, address) {
  const addressLabel = document.createElement('p');
  addressLabel.className = 'bridge-address-label';
  addressLabel.textContent = label;

  const addressEl = document.createElement('span');
  addressEl.className = 'bridge-address';
  addressEl.textContent = address;

  const parts = [addressLabel, addressEl];
  if (navigator.clipboard) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'bridge-secondary-button bridge-copy';
    copy.textContent = 'Copy address';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(address);
        copy.textContent = 'Copied!';
      } catch {
        copy.textContent = "Couldn't copy";
      }
    });
    parts.push(copy);
  }
  return parts;
}

function showMessage(text) {
  message.textContent = text;
}

// ---------- suggestions combobox ----------

let suggestions = [];
let activeIndex = -1;
let debounceTimer;
let searchController = null;

function closeList() {
  listbox.hidden = true;
  listbox.replaceChildren();
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  suggestions = [];
  activeIndex = -1;
}

function setActive(index) {
  activeIndex = index;
  listbox.querySelectorAll('[role=option]').forEach((li, i) => {
    li.setAttribute('aria-selected', String(i === index));
    if (i === index) li.scrollIntoView({ block: 'nearest' });
  });
  if (index >= 0) input.setAttribute('aria-activedescendant', `suggestion-${index}`);
  else input.removeAttribute('aria-activedescendant');
}

function showList(accounts) {
  suggestions = accounts;
  activeIndex = -1;
  if (!accounts.length) {
    closeList();
    return;
  }
  listbox.replaceChildren(
    ...accounts.map((account, i) => {
      const li = document.createElement('li');
      li.id = `suggestion-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      li.append(renderAvatar(account), renderIdentity(account));
      // pointerdown + preventDefault: picks without taking focus away from the input.
      li.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        selectAccount(account);
      });
      return li;
    }),
  );
  listbox.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  input.removeAttribute('aria-activedescendant');
}

input.addEventListener('input', () => {
  clearTimeout(debounceTimer);
  searchController?.abort();
  const query = input.value.trim().replace(/^@/, '');
  if (query.length < 2) {
    closeList();
    return;
  }
  debounceTimer = setTimeout(async () => {
    searchController = new AbortController();
    try {
      const r = await xrpc('app.bsky.actor.searchActorsTypeahead', { q: query, limit: '6' }, searchController.signal);
      showList(r.actors ?? []);
    } catch (err) {
      if (err.name !== 'AbortError') closeList();
    }
  }, 250);
});

input.addEventListener('keydown', (e) => {
  const isOpen = !listbox.hidden && suggestions.length > 0;
  if (e.key === 'ArrowDown' && isOpen) {
    e.preventDefault();
    setActive((activeIndex + 1) % suggestions.length);
  } else if (e.key === 'ArrowUp' && isOpen) {
    e.preventDefault();
    setActive(activeIndex <= 0 ? suggestions.length - 1 : activeIndex - 1);
  } else if (e.key === 'Enter' && isOpen && activeIndex >= 0) {
    e.preventDefault();
    selectAccount(suggestions[activeIndex]);
  } else if (e.key === 'Escape' && isOpen) {
    e.preventDefault();
    closeList();
  }
});

input.addEventListener('blur', () => closeList());

// Submitting the form: looks up exactly the handle that was typed.
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearTimeout(debounceTimer);
  searchController?.abort();
  closeList();
  let handle = input.value.trim().replace(/^@/, '').toLowerCase();
  if (!handle) {
    showMessage('Type your name or your @ on Bluesky.');
    return;
  }
  // "maria" becomes "maria.bsky.social", the most common format.
  if (!handle.includes('.')) handle += '.bsky.social';
  showMessage('Searching…');
  result.replaceChildren();
  try {
    const account = await xrpc('app.bsky.actor.getProfile', { actor: handle });
    selectAccount(account);
  } catch (err) {
    showMessage(
      err.status === 400 || err.status === 404
        ? `We couldn't find @${handle}. Check the @, or start typing your name and pick your picture from the list. ${FALLBACK}`
        : `We can't reach Bluesky right now. ${FALLBACK}`,
    );
  }
});

// ---------- checking the bridge for the selected account ----------

async function selectAccount(account) {
  closeList();
  input.value = `@${account.handle}`;
  result.replaceChildren();

  // A Fediverse account that already shows up on Bluesky through the bridge,
  // e.g. user.instance.social.ap.brid.gy: show its original address instead.
  if (account.handle.endsWith(FEDIVERSE_SUFFIX)) {
    const [user, ...instance] = account.handle.slice(0, -FEDIVERSE_SUFFIX.length).split('.');
    showMessage('');
    result.replaceChildren(
      renderWho(account),
      ...renderAddress('Original Fediverse address:', `@${user}@${instance.join('.')}`),
      renderStatus('This is a Fediverse account that already shows up on Bluesky through the bridge. Nothing to do.'),
    );
    return;
  }

  showMessage('Checking your account…');

  let isBridged;
  try {
    const bridge = await getBridgeDid();
    const r = await xrpc('app.bsky.graph.getRelationships', { actor: account.did, others: bridge });
    isBridged = Boolean(r.relationships?.[0]?.following);
  } catch {
    showMessage(`We couldn't check your account right now. ${FALLBACK}`);
    return;
  }

  const parts = [
    renderWho(account),
    ...renderAddress('Your Fediverse address:', `@${account.handle}@${FEDIVERSE_BRIDGE_DOMAIN}`),
    isBridged
      ? renderStatus('This account is already bridged. Nothing else to do.')
      : renderStatus("This account isn't bridged ", ['yet'], '.'),
  ];
  if (!isBridged) parts.push(renderAskLink(account), renderBridgeButton());

  showMessage('');
  result.replaceChildren(...parts);
}
