/**
 * Regression test suite for authentication form rate limiting, storage recovery,
 * concurrency protection, and SSR / client hydration parity.
 *
 * Execution harness limitations:
 * - Runs in Node.js using React (v18) and ReactDOMServer.
 * - Simulates client DOM / React component lifecycle using a lightweight hook harness.
 * - This is an isolated unit/integration regression suite executing the actual source code,
 *   not a full browser environment running Chrome DevTools or a live Next.js server.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ts = require('typescript');
const React = require('react');
const ReactDOMServer = require('react-dom/server');

const frontendDir = path.resolve(__dirname, '..');
const pagePath = path.join(frontendDir, 'app', 'login', 'page.tsx');
const apiPath = path.join(frontendDir, 'lib', 'api.ts');

const pageSource = fs.readFileSync(pagePath, 'utf8');
const apiSource = fs.readFileSync(apiPath, 'utf8');

// Transpile actual source files
const transpiledPage = ts.transpileModule(pageSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
  },
});

const transpiledApi = ts.transpileModule(apiSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
});

// Load api.ts module
const apiModule = { exports: {} };
new Function('module', 'exports', 'require', 'process', transpiledApi.outputText)(
  apiModule,
  apiModule.exports,
  mod => {
    if (mod === './types') return {};
    return require(mod);
  },
  process,
);
const { ApiError, api } = apiModule.exports;

// Shared mock components for testing
const mockComponents = {
  Button: ({ children, disabled, type, onClick, ...props }) =>
    React.createElement('button', { type, disabled, onClick, ...props }, children),
  Input: props => React.createElement('input', props),
};

function createStorage(initial = new Map(), shouldThrow = false) {
  const store = new Map(initial);
  return {
    getItem: key => {
      if (shouldThrow) throw new Error('Storage access blocked');
      return store.get(key) || null;
    },
    setItem: (key, val) => {
      if (shouldThrow) throw new Error('Storage access blocked');
      store.set(key, String(val));
    },
    removeItem: key => {
      if (shouldThrow) throw new Error('Storage access blocked');
      store.delete(key);
    },
    dump: () => new Map(store),
  };
}

function loadLoginPage(apiMock, routerMock) {
  const pageModule = { exports: {} };
  const customRequire = mod => {
    if (mod === '@/components/ui') return mockComponents;
    if (mod === 'next/navigation') {
      return { useRouter: () => routerMock || { replace: () => {}, push: () => {} } };
    }
    if (mod === '@/lib/api') {
      return {
        api: apiMock || api,
        setSession: () => {},
        ApiError,
      };
    }
    if (mod === 'react') return React;
    if (mod === 'react/jsx-runtime') return require('react/jsx-runtime');
    return require(mod);
  };

  new Function('module', 'exports', 'require', transpiledPage.outputText)(
    pageModule,
    pageModule.exports,
    customRequire,
  );
  return pageModule.exports.default;
}

function findNode(node, predicate) {
  if (!node || typeof node !== 'object') return null;
  if (predicate(node)) return node;
  if (Array.isArray(node.props?.children)) {
    for (const child of node.props.children) {
      const found = findNode(child, predicate);
      if (found) return found;
    }
  } else if (node.props?.children) {
    return findNode(node.props.children, predicate);
  }
  return null;
}

function extractText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node.props?.children) return extractText(node.props.children);
  return '';
}

function createHarness(Component) {
  let hooks = [];
  let hookIndex = 0;
  let effects = [];
  let cleanups = [];

  const dispatcher = {
    useRef: initialValue => {
      const idx = hookIndex++;
      if (hooks[idx] === undefined) {
        hooks[idx] = { current: initialValue };
      }
      return hooks[idx];
    },
    useState: initialValue => {
      const idx = hookIndex++;
      if (hooks[idx] === undefined) {
        const val = typeof initialValue === 'function' ? initialValue() : initialValue;
        hooks[idx] = [
          val,
          newVal => {
            const next = typeof newVal === 'function' ? newVal(hooks[idx][0]) : newVal;
            hooks[idx][0] = next;
          },
        ];
      }
      return hooks[idx];
    },
    useEffect: (effectFn, deps) => {
      const idx = hookIndex++;
      const prev = hooks[idx];
      let hasChanged = true;
      if (prev && deps) {
        hasChanged = deps.some((d, i) => !Object.is(d, prev.deps[i]));
      }
      hooks[idx] = { effectFn, deps };
      if (hasChanged) {
        effects.push({ idx, effectFn });
      }
    },
    useRouter: () => ({ replace: () => {} }),
  };

  const origDispatcher =
    React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher.current;

  function render() {
    hookIndex = 0;
    React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher.current =
      dispatcher;
    let vdom;
    try {
      vdom = Component();
    } finally {
      React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher.current =
        origDispatcher;
    }
    return vdom;
  }

  function flushEffects() {
    const toRun = [...effects];
    effects = [];
    for (const item of toRun) {
      if (cleanups[item.idx]) cleanups[item.idx]();
      const cleanup = item.effectFn();
      if (typeof cleanup === 'function') cleanups[item.idx] = cleanup;
    }
  }

  function unmount() {
    for (const c of cleanups) {
      if (typeof c === 'function') c();
    }
    cleanups = [];
  }

  return { render, flushEffects, unmount };
}

async function runSuite() {
  console.log('Running auth form regression test suite on actual source code...\n');

  // Scenario 1: Saved deadline in storage, two submits before mount-effects and without rerender
  {
    const storage = createStorage(
      new Map([['ad_auth_lock_login', String(Date.now() + 60000)]]),
    );
    global.window = {
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    };
    global.sessionStorage = storage;

    let apiCalls = 0;
    const mockApi = {
      login: async () => {
        apiCalls++;
        return { accessToken: 't', user: { id: '1' } };
      },
      register: async () => {
        apiCalls++;
        return { accessToken: 't', user: { id: '1' } };
      },
    };

    const LoginPage = loadLoginPage(mockApi);
    const harness = createHarness(LoginPage);
    const vdom = harness.render(); // Before mount-effects
    const form = findNode(vdom, n => n.type === 'form');

    form.props.onSubmit({ preventDefault: () => {} });
    form.props.onSubmit({ preventDefault: () => {} });

    assert.strictEqual(
      apiCalls,
      0,
      'Scenario 1 FAIL: Two submits before mount-effects must not call API',
    );
    console.log('PASS: Scenario 1 - Two submits before mount-effects invoke 0 API calls');
  }

  // Scenario 2: Restoration of lock after mount: alert/disabled button; register mode stays available
  {
    const storage = createStorage(
      new Map([['ad_auth_lock_login', String(Date.now() + 60000)]]),
    );
    global.sessionStorage = storage;

    let registerCalls = 0;
    const mockApi = {
      login: async () => ({ accessToken: 't', user: { id: '1' } }),
      register: async () => {
        registerCalls++;
        return { accessToken: 't', user: { id: '1' } };
      },
    };

    const LoginPage = loadLoginPage(mockApi);
    const harness = createHarness(LoginPage);
    harness.render();
    harness.flushEffects(); // Mount effects run

    const vdomAfterMount = harness.render();
    const text = extractText(vdomAfterMount);
    assert(
      text.includes('Слишком много попыток.'),
      'Scenario 2 FAIL: Restored lock must show rate limit message',
    );

    const submitBtn = findNode(
      vdomAfterMount,
      n => n.type === mockComponents.Button || n.props?.type === 'submit',
    );
    assert(submitBtn, 'Submit button should be found');
    assert.strictEqual(
      submitBtn.props.disabled,
      true,
      'Scenario 2 FAIL: Login submit button must be disabled',
    );

    // Switch to register tab
    const registerTabBtn = findNode(
      vdomAfterMount,
      n => n.type === 'button' && n.props?.children === 'Регистрация',
    );
    registerTabBtn.props.onClick();

    const vdomRegister = harness.render();
    const registerSubmitBtn = findNode(
      vdomRegister,
      n => n.type === mockComponents.Button || n.props?.type === 'submit',
    );
    assert.strictEqual(
      registerSubmitBtn.props.disabled,
      false,
      'Scenario 2 FAIL: Register button must be enabled when only login is locked',
    );

    const regForm = findNode(vdomRegister, n => n.type === 'form');
    regForm.props.onSubmit({ preventDefault: () => {} });
    assert.strictEqual(
      registerCalls,
      1,
      'Scenario 2 FAIL: Register submit should succeed when only login is locked',
    );
    console.log('PASS: Scenario 2 - Lock restored after mount; register remains independently available');
  }

  // Scenario 3: Storage throws exception: form initializes and can submit without hanging
  {
    const brokenStorage = createStorage(new Map(), true);
    global.sessionStorage = brokenStorage;

    let loginCalls = 0;
    const mockApi = {
      login: async () => {
        loginCalls++;
        return { accessToken: 't', user: { id: '1' } };
      },
      register: async () => ({ accessToken: 't', user: { id: '1' } }),
    };

    const LoginPage = loadLoginPage(mockApi);
    const harness = createHarness(LoginPage);
    harness.render();
    harness.flushEffects();

    const vdom = harness.render();
    const submitBtn = findNode(
      vdom,
      n => n.type === mockComponents.Button || n.props?.type === 'submit',
    );
    assert.strictEqual(
      submitBtn.props.disabled,
      false,
      'Scenario 3 FAIL: Button must be enabled even if storage threw error',
    );

    const form = findNode(vdom, n => n.type === 'form');
    form.props.onSubmit({ preventDefault: () => {} });
    assert.strictEqual(
      loginCalls,
      1,
      'Scenario 3 FAIL: Form submit must proceed when storage threw error',
    );
    console.log('PASS: Scenario 3 - Form initializes and submits normally when storage throws exception');
  }

  // Scenario 4: Two submits during normal request: exactly 1 call; tab switch does not allow 2nd submit
  {
    const storage = createStorage();
    global.sessionStorage = storage;

    let apiCalls = 0;
    let deferred = [];
    const mockApi = {
      login: async () => {
        apiCalls++;
        return new Promise((resolve, reject) => deferred.push({ resolve, reject }));
      },
      register: async () => {
        apiCalls++;
        return new Promise((resolve, reject) => deferred.push({ resolve, reject }));
      },
    };

    const LoginPage = loadLoginPage(mockApi);
    const harness = createHarness(LoginPage);
    harness.render();
    harness.flushEffects();

    let vdom = harness.render();
    const form = findNode(vdom, n => n.type === 'form');

    // Two rapid submits
    form.props.onSubmit({ preventDefault: () => {} });
    form.props.onSubmit({ preventDefault: () => {} });

    assert.strictEqual(
      apiCalls,
      1,
      'Scenario 4 FAIL: Rapid duplicate submits must invoke API only once',
    );

    // Switch tab while in flight
    const regBtn = findNode(
      vdom,
      n => n.type === 'button' && n.props?.children === 'Регистрация',
    );
    regBtn.props.onClick();

    vdom = harness.render();
    const regForm = findNode(vdom, n => n.type === 'form');
    regForm.props.onSubmit({ preventDefault: () => {} });

    assert.strictEqual(
      apiCalls,
      1,
      'Scenario 4 FAIL: Switching tab while in flight must not permit second submit',
    );

    // Resolve login request
    deferred[0].resolve({ accessToken: 'tok', user: { id: 'u' } });
    await new Promise(r => setTimeout(r, 0));
    console.log('PASS: Scenario 4 - In-flight ref prevents duplicate submits across rapid clicks and tab switch');
  }

  // Scenario 5: Delayed response after unmount does not write session or navigate
  {
    const storage = createStorage();
    global.sessionStorage = storage;

    let deferred = [];
    let setSessionCalls = 0;
    let replacedUrls = [];
    const mockApi = {
      login: async () =>
        new Promise((resolve, reject) => deferred.push({ resolve, reject })),
      register: async () =>
        new Promise((resolve, reject) => deferred.push({ resolve, reject })),
    };
    const routerMock = { replace: u => replacedUrls.push(u) };

    const pageModule = { exports: {} };
    new Function('module', 'exports', 'require', transpiledPage.outputText)(
      pageModule,
      pageModule.exports,
      mod => {
        if (mod === '@/components/ui') return mockComponents;
        if (mod === 'next/navigation') return { useRouter: () => routerMock };
        if (mod === '@/lib/api') {
          return {
            api: mockApi,
            setSession: () => {
              setSessionCalls++;
            },
            ApiError,
          };
        }
        if (mod === 'react') return React;
        if (mod === 'react/jsx-runtime') return require('react/jsx-runtime');
        return require(mod);
      },
    );

    const LoginPage = pageModule.exports.default;
    const harness = createHarness(LoginPage);
    harness.render();
    harness.flushEffects();

    const vdom = harness.render();
    const form = findNode(vdom, n => n.type === 'form');
    form.props.onSubmit({ preventDefault: () => {} });

    // Unmount before response arrives
    harness.unmount();

    deferred[0].resolve({ accessToken: 'delayed', user: { id: '99' } });
    await new Promise(r => setTimeout(r, 0));

    assert.strictEqual(
      setSessionCalls,
      0,
      'Scenario 5 FAIL: Unmounted component must not call setSession',
    );
    assert.strictEqual(
      replacedUrls.length,
      0,
      'Scenario 5 FAIL: Unmounted component must not call router.replace',
    );
    console.log('PASS: Scenario 5 - Delayed response after unmount safely discarded');
  }

  // Scenario 6: First countdown after 5 minutes on page computes exact 42s without stale gap
  {
    const storage = createStorage();
    global.sessionStorage = storage;

    let deferred = [];
    const mockApi = {
      login: async () =>
        new Promise((resolve, reject) => deferred.push({ resolve, reject })),
      register: async () =>
        new Promise((resolve, reject) => deferred.push({ resolve, reject })),
    };

    const realDateNow = Date.now;
    let simulatedTime = 1000000;
    Date.now = () => simulatedTime;

    const LoginPage = loadLoginPage(mockApi);
    const harness = createHarness(LoginPage);
    harness.render();
    harness.flushEffects();

    // 5 minutes pass without any request
    simulatedTime += 300000;

    let vdom = harness.render();
    const form = findNode(vdom, n => n.type === 'form');
    form.props.onSubmit({ preventDefault: () => {} });

    // Server returns 429 with 42 seconds
    deferred[0].reject(new ApiError('Слишком много попыток', 429, 42));
    await new Promise(r => setTimeout(r, 0));

    const vdomAfterError = harness.render();
    const text = extractText(vdomAfterError);
    assert(
      text.includes('0:42.'),
      'Scenario 6 FAIL: Initial countdown must be 0:42., got text: ' + text,
    );
    assert(
      !text.includes('5:42'),
      'Scenario 6 FAIL: Stale time must not produce 5:42',
    );

    Date.now = realDateNow;
    console.log('PASS: Scenario 6 - First countdown after 5m stay immediately displays 0:42 without stale gap');
  }

  // Scenario 7: SSR and first client render match exactly with saved lock in storage
  {
    const savedWindow = global.window;
    const savedSessionStorage = global.sessionStorage;

    // A. Server render: window and sessionStorage are completely undefined
    delete global.window;
    delete global.sessionStorage;
    const ServerLoginPage = loadLoginPage();
    const serverHtml = ReactDOMServer.renderToString(React.createElement(ServerLoginPage));

    // B. First client render: window and sessionStorage are present throughout renderToString
    const mockStorage = createStorage(
      new Map([['ad_auth_lock_login', String(Date.now() + 42000)]]),
    );
    global.window = {
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      setInterval: global.setInterval,
      clearInterval: global.clearInterval,
    };
    global.sessionStorage = mockStorage;

    const ClientLoginPage = loadLoginPage();
    // Keep window and sessionStorage defined throughout the entire client renderToString
    const clientHtml = ReactDOMServer.renderToString(React.createElement(ClientLoginPage));

    // Restore original globals
    if (savedWindow) global.window = savedWindow; else delete global.window;
    if (savedSessionStorage) global.sessionStorage = savedSessionStorage; else delete global.sessionStorage;

    const serverHasLock = serverHtml.includes('Слишком много попыток');
    const clientHasLock = clientHtml.includes('Слишком много попыток');
    const serverHasDisabled = serverHtml.includes('disabled');
    const clientHasDisabled = clientHtml.includes('disabled');

    assert.strictEqual(
      serverHasLock,
      false,
      'Scenario 7 FAIL: Server render must not show rate limit alert',
    );
    assert.strictEqual(
      clientHasLock,
      false,
      'Scenario 7 FAIL: Client initial render must not show rate limit alert before mount',
    );
    assert.strictEqual(
      serverHasDisabled,
      true,
      'Scenario 7 FAIL: Server button must be disabled during preparation state',
    );
    assert.strictEqual(
      clientHasDisabled,
      true,
      'Scenario 7 FAIL: Client button must be disabled during preparation state',
    );
    assert.strictEqual(
      serverHtml === clientHtml,
      true,
      'Scenario 7 FAIL: Server HTML and initial client HTML must match exactly',
    );
    console.log('PASS: Scenario 7 - Server and first client render match 100% with saved lock present');
  }

  console.log('\nAll 7 regression scenarios passed successfully on actual application code.');
}

runSuite().catch(err => {
  console.error('\nSUITE FAILURE:', err);
  process.exit(1);
});
