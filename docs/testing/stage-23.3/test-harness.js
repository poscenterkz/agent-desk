/**
 * Test harness used during Stage 23.3 & 23.4 browser acceptance tests.
 * Evaluated inside isolated browser context on http://localhost:3002/login.
 * Does not contain real credentials or production endpoints.
 */

// 1. Mock interceptor for /api/auth/login, /api/auth/register, /api/auth/me, /api/auth/refresh
export function setupMockAuth(options = {}) {
  const origFetch = window.fetch;
  window.__mockAuthCalls = [];

  window.fetch = async function(input, init) {
    const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');

    if (url.includes('/api/auth/login')) {
      window.__mockAuthCalls.push({ type: 'login', time: Date.now() });
      if (options.loginResponse) return options.loginResponse(input, init);
    }

    if (url.includes('/api/auth/register')) {
      window.__mockAuthCalls.push({ type: 'register', time: Date.now() });
      if (options.registerResponse) return options.registerResponse(input, init);
    }

    if (url.includes('/api/auth/me')) {
      return new Response(JSON.stringify({
        id: 'mock-user-1',
        email: 'test@example.com',
        name: 'Tester',
        role: 'OWNER'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url.includes('/api/auth/refresh')) {
      return new Response(JSON.stringify({
        accessToken: 'mock-refreshed-token'
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url.includes(':4000/api/')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return origFetch.apply(this, arguments);
  };

  return () => {
    window.fetch = origFetch;
    delete window.__mockAuthCalls;
  };
}

// 2. React input setter helper (updates React internal state via native setter + dispatchEvent)
export function setReactInputValue(selector, value) {
  const el = document.querySelector(selector);
  if (!el) return;
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value'
  ).set;
  nativeSetter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

// 3. Form submit helper (uses HTMLFormElement.requestSubmit with submit button)
export function submitLoginForm() {
  const form = document.querySelector('form');
  const btn = document.querySelector('button[type="submit"]');
  form.requestSubmit(btn);
}
