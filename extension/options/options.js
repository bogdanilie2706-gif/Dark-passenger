/* global DPStorage, browser */
(async function () {
  'use strict';
  const form = document.getElementById('add');
  const input = document.getElementById('site');
  const message = document.getElementById('message');
  const list = document.getElementById('forced');
  const title = document.getElementById('listTitle');
  const known = document.getElementById('native');
  document.getElementById('version').textContent = browser.runtime.getManifest().version;

  // In a private window the choice lives in memory only, as in the popup (6.11a).
  const incognito = !!(browser.extension && browser.extension.inIncognitoContext);
  const area = incognito
    ? DPStorage.privateArea(browser.storage.local, DPStorage.messageStore(browser.runtime))
    : browser.storage.local;

  /** The site's own look is read again before theming, so its open tabs need a fresh page. */
  async function reloadTabs(host) {
    for (const tab of await browser.tabs.query({})) {
      if (!!tab.incognito === incognito && DPStorage.hostOf(tab.url) === host) browser.tabs.reload(tab.id);
    }
  }

  async function setForced(host, on) {
    await DPStorage.updateSite(area, host, Date.now(), (entry) => DPStorage.withForce(entry, on));
    await reloadTabs(host);
    await show();
  }

  async function show() {
    const sites = await DPStorage.readAll(area);
    const hosts = Object.keys(sites).sort();
    const forced = hosts.filter((h) => DPStorage.isForced(sites[h]));
    title.hidden = !forced.length;
    list.replaceChildren(...forced.map((host) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = host;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${host}`);
      remove.addEventListener('click', async () => {
        await setForced(host, false);
        message.textContent = `${host} follows its own dark theme again.`;
        input.focus();
      });
      li.append(name, remove);
      return li;
    }));
    // Offered while typing: the sites that were left alone.
    known.replaceChildren(...hosts.filter((h) => DPStorage.skipsTheme(sites[h])).map((h) => {
      const o = document.createElement('option');
      o.value = h;
      return o;
    }));
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const host = DPStorage.hostOf(input.value);
    if (!host) {
      message.textContent = 'Enter a site address, for example www.example.com.';
      return;
    }
    await setForced(host, true);
    input.value = '';
    message.textContent = `Dark theme forced on ${host}.`;
  });

  // The popup opens this page with its site in the address.
  input.value = DPStorage.hostOf(decodeURIComponent(location.hash.slice(1))) || '';
  await show();
  input.focus();
})();
