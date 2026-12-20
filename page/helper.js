// helper.js — the page's contact with what is outside it: the helper on this Mac (the key and
// two calls) and the clipboard.
(function (root) {
  'use strict';
  const KEY_NAME = 'prompts-page-key';
  let key = '';

  // The Desktop shortcut carries the key after "#k=". It is kept in this browser's storage for
  // this page only (other local pages cannot read it) and taken out of the address bar.
  // The helper answers nothing without it.
  function readKey() {
    const m = /[#&]k=([0-9a-f]+)/.exec(location.hash);
    key = m ? m[1] : '';
    try {
      if (m) localStorage.setItem(KEY_NAME, m[1]);
      else key = localStorage.getItem(KEY_NAME) || '';
    } catch (e) { /* storage blocked: a key from the shortcut still works until the tab closes */ }
    if (m) history.replaceState(null, '', location.pathname + location.search);
  }

  // Reads the key now, and again if it arrives later in the address bar of a page that is
  // already open: that changes only the part after "#", which does not reload the page.
  function takeKey(onLater) {
    readKey();
    window.addEventListener('hashchange', function () {
      if (/[#&]k=/.test(location.hash)) { readKey(); onLater(); }
    });
  }

  // Resolves to { status, body }. status 0 = the helper could not be reached; 403 = no valid key.
  async function call(path, options) {
    try {
      const res = await fetch(path, options);
      return { status: res.status, body: await res.json() };
    } catch (e) {
      return { status: 0, body: null };
    }
  }

  // Looks in storage again while there is no key: another tab may have just received it.
  function keyHeader(extra) {
    if (!key) readKey();
    return Object.assign({ 'X-Prompts-Key': key }, extra);
  }

  function getPrompts() {
    return call('/api/prompts', { headers: keyHeader() });
  }

  function act(name, id) {
    return call('/api/act', { method: 'POST', headers: keyHeader({ 'Content-Type': 'application/json' }),
                              body: JSON.stringify({ action: name, id: id || '' }) });
  }

  // Resolves to true only if the text really reached the clipboard.
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {  // older browsers, or a page that is not focused
      const t = document.createElement('textarea');
      t.className = 'offscreen';
      t.value = text;
      document.body.appendChild(t);
      t.select();
      const ok = document.execCommand('copy');
      t.remove();
      return ok;
    }
  }

  root.Helper = { takeKey: takeKey, getPrompts: getPrompts, act: act, copy: copy };
})(window);
