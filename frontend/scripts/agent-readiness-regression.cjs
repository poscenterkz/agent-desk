/**
 * Regression test suite for Stage 27.4:
 * - Baseline 10 AgentReadinessCard states.
 * - WhatsApp polling error freshness and stale CONNECTED invalidation.
 * - Exact curator reproduction: all intermediate callbacks during A -> B switch
 *   strictly isolate state (no connection data leaked under new agentId).
 * - A -> B -> A race condition: stale first A response must NOT overwrite newer A state.
 * - Unmount with pending request.
 * - Overlapping refresh for same agent with out-of-order responses.
 * - Error -> Success and Success -> Error transitions.
 * - Mutating actions generation isolation across agent switch (connect, pairingCode).
 * - Mutating action catch sequence guard (mockScan) and ordering.
 * - Real action handler execution for Switch focus from #agent-active.
 * - Real AgentForm hook-harness lifecycle: load, edit draft, pending save,
 *   rejected save rollback, successful save snapshot confirmation, and draft revert.
 * - Form agentId switch (A -> B) keyed remount & synchronous state reset.
 * - OPERATOR readOnly integration in AgentForm.
 * - Stage 27.4 Operation Busy Ownership & Channel Decoupling:
 *   - Scenario 28: Disconnect -> internal refresh DISCONNECTED -> busy=false, connect available.
 *   - Scenario 29: Disconnect succeeded, internal refresh failed -> busy=false, error visible.
 *   - Scenario 30: Connect superseded by refresh drops stale status but releases busy.
 *   - Scenario 31: Pairing code channel decoupled from polling status sequence.
 *   - Scenario 32: Stale generation/unmount cannot clear busy of new generation.
 *
 * Runs in Node.js using React (v18) and ReactDOMServer.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ts = require('typescript');
const React = require('react');
const ReactDOMServer = require('react-dom/server');

const frontendDir = path.resolve(__dirname, '..');

const domListeners = { window: {}, document: {} };
const activeIntervals = new Set();
global.window = {
  setInterval: (fn, ms) => {
    const id = setInterval(fn, ms);
    activeIntervals.add(id);
    return id;
  },
  clearInterval: id => {
    activeIntervals.delete(id);
    clearInterval(id);
  },
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id),
  addEventListener: (event, handler) => {
    domListeners.window[event] = domListeners.window[event] || [];
    domListeners.window[event].push(handler);
  },
  removeEventListener: (event, handler) => {
    if (domListeners.window[event]) {
      domListeners.window[event] = domListeners.window[event].filter(
        h => h !== handler,
      );
    }
  },
};
global.document = {
  visibilityState: 'visible',
  addEventListener: (event, handler) => {
    domListeners.document[event] = domListeners.document[event] || [];
    domListeners.document[event].push(handler);
  },
  removeEventListener: (event, handler) => {
    if (domListeners.document[event]) {
      domListeners.document[event] = domListeners.document[event].filter(
        h => h !== handler,
      );
    }
  },
  getElementById: () => null,
};
const cardPath = path.join(
  frontendDir,
  'components',
  'agents',
  'agent-readiness-card.tsx',
);
const panelPath = path.join(
  frontendDir,
  'components',
  'agents',
  'whatsapp-panel.tsx',
);
const formPath = path.join(
  frontendDir,
  'components',
  'agents',
  'agent-form.tsx',
);
const agentLibPath = path.join(frontendDir, 'lib', 'agent.ts');

function transpileFile(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
}

const cardOutput = transpileFile(cardPath);
const panelOutput = transpileFile(panelPath);
const formOutput = transpileFile(formPath);
const agentLibOutput = transpileFile(agentLibPath);

function loadAgentLib() {
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', agentLibOutput)(
    mod,
    mod.exports,
    require,
  );
  return mod.exports;
}
const agentLib = loadAgentLib();

const mockUi = {
  Badge: ({ children, tone }) =>
    React.createElement('span', { 'data-badge-tone': tone }, children),
  Button: ({ children, disabled, type, onClick, ...props }) =>
    React.createElement('button', { type, disabled, onClick, ...props }, children),
  Card: ({ children, id, className }) =>
    React.createElement('div', { id, className }, children),
  ConfirmDialog: ({
    children,
    open,
    title,
    description,
    confirmLabel,
    busyLabel,
    busy,
    onConfirm,
    onClose,
  }) =>
    open
      ? React.createElement(
          'div',
          {
            'data-component': 'ConfirmDialog',
            'data-busy': busy ? 'true' : 'false',
          },
          children
        )
      : null,
  Input: props => React.createElement('input', props),
  Select: ({ children, disabled, id, value, onChange, ...props }) =>
    React.createElement('select', { id, disabled, value, onChange, ...props }, children),
  StatusDot: () => React.createElement('span', { 'data-dot': true }),
  Switch: ({ pressed, onPressedChange, 'aria-labelledby': labelledby, disabled }) =>
    React.createElement('button', {
      type: 'button',
      role: 'switch',
      'aria-pressed': pressed,
      'aria-labelledby': labelledby,
      disabled,
      onClick: () => !disabled && onPressedChange?.(!pressed),
    }),
  TagInput: () => null,
  Textarea: () => null,
  buttonClasses: () => '',
};

const mockLucide = {
  AlertCircle: () => React.createElement('svg', { 'data-icon': 'alert-circle' }),
  AlertTriangle: () => React.createElement('svg', { 'data-icon': 'alert-triangle' }),
  Check: () => React.createElement('svg', { 'data-icon': 'check' }),
  Copy: () => React.createElement('svg', { 'data-icon': 'copy' }),
  Loader2: () => React.createElement('svg', { 'data-icon': 'loader' }),
};

const mockNextLink = Object.assign(
  ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children),
  { default: ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children) },
);

// Load AgentReadinessCard
const cardModule = { exports: {} };
new Function('module', 'exports', 'require', cardOutput)(
  cardModule,
  cardModule.exports,
  mod => {
    if (mod === '@/components/ui') return mockUi;
    if (mod === 'lucide-react') return mockLucide;
    if (mod === 'next/link') return mockNextLink;
    if (mod === 'react') return React;
    if (mod === 'react/jsx-runtime') return require('react/jsx-runtime');
    return require(mod);
  },
);
const { AgentReadinessCard } = cardModule.exports;

// Create Component Hook Harness
function createHarness(Component, initialProps = {}) {
  let props = initialProps;
  let hooks = [];
  let hookIndex = 0;
  let effects = [];
  let cleanups = [];
  let isMounted = true;
  let isRendering = false;
  let renderQueued = false;

  function scheduleRender() {
    if (isRendering || renderQueued || !isMounted) return;
    renderQueued = true;
    queueMicrotask(() => {
      if (!renderQueued || !isMounted) return;
      renderQueued = false;
      render();
      flushEffects();
    });
  }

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
        const val =
          typeof initialValue === 'function' ? initialValue() : initialValue;
        hooks[idx] = [
          val,
          newVal => {
            if (!isMounted) return;
            const prev = hooks[idx][0];
            const next = typeof newVal === 'function' ? newVal(prev) : newVal;
            if (Object.is(prev, next)) return;
            hooks[idx][0] = next;
            scheduleRender();
          },
        ];
      }
      return hooks[idx];
    },
    useCallback: (callback, deps) => {
      const idx = hookIndex++;
      const prev = hooks[idx];
      let hasChanged = true;
      if (prev && deps) {
        hasChanged = deps.some((d, i) => !Object.is(d, prev.deps[i]));
      }
      if (hasChanged || !prev) {
        hooks[idx] = { callback, deps };
      }
      return hooks[idx].callback;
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
    useRouter: () => ({ replace: () => {}, push: () => {} }),
  };

  const origDispatcher =
    React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher.current;

  function render(newProps) {
    if (newProps !== undefined) props = newProps;
    hookIndex = 0;
    isRendering = true;
    React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher.current =
      dispatcher;
    let vdom;
    try {
      vdom = Component(props);
    } finally {
      React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher.current =
        origDispatcher;
      isRendering = false;
    }
    return vdom;
  }

  function flushEffects() {
    if (renderQueued) {
      renderQueued = false;
      render();
    }
    const toRun = [...effects];
    effects = [];
    for (const item of toRun) {
      if (cleanups[item.idx]) {
        cleanups[item.idx]();
        cleanups[item.idx] = null;
      }
      const cleanup = item.effectFn();
      if (typeof cleanup === 'function') cleanups[item.idx] = cleanup;
    }
  }

  function unmount() {
    isMounted = false;
    for (const c of cleanups) {
      if (typeof c === 'function') c();
    }
    cleanups = [];
  }

  return { render, flushEffects, unmount, getHooks: () => hooks };
}

function loadWhatsAppPanel(mockApi) {
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', panelOutput)(
    mod,
    mod.exports,
    m => {
      if (m === '@/components/ui') return mockUi;
      if (m === '@/lib/api') return { api: mockApi, ApiError: Error };
      if (m === 'lucide-react') return mockLucide;
      if (m === 'next/link') return mockNextLink;
      if (m === 'react') return React;
      if (m === 'react/jsx-runtime') return require('react/jsx-runtime');
      return require(m);
    },
  );
  return mod.exports.WhatsAppPanel;
}

function loadAgentForm(
  mockApi,
  isOperator = false,
  ReadinessSpy = AgentReadinessCard,
) {
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', formOutput)(
    mod,
    mod.exports,
    m => {
      if (m === '@/components/ui') return mockUi;
      if (m === '@/lib/hooks/use-current-role') {
        return {
          useCurrentRole: () => ({
            role: isOperator ? 'OPERATOR' : 'ADMIN',
            isOperator,
            isAdmin: !isOperator,
          }),
        };
      }
      if (m === '@/lib/agent') return agentLib;
      if (m === '@/lib/api') return { api: mockApi, ApiError: Error };
      if (m === '@/lib/schedule') return { validateIntervals: () => true };
      if (m === './agent-limits-section') {
        return { AgentLimitsSection: () => null };
      }
      if (m === './agent-prompts-section') {
        return { AgentPromptsSection: () => null };
      }
      if (m === './agent-knowledge-section') {
        return { AgentKnowledgeSection: () => null };
      }
      if (m === './agent-schedule-section') {
        return { AgentScheduleSection: () => null };
      }
      if (m === './agent-reply-mode-section') {
        return { AgentReplyModeSection: () => null };
      }
      if (m === './agent-followups-section') {
        return { AgentFollowupsSection: () => null };
      }
      if (m === './agent-reply-filter-section') {
        return { AgentReplyFilterSection: () => null };
      }
      if (m === './agent-readiness-card') {
        return { AgentReadinessCard: ReadinessSpy };
      }
      if (m === './whatsapp-panel') {
        return { WhatsAppPanel: loadWhatsAppPanel(mockApi) };
      }
      if (m === 'lucide-react') return mockLucide;
      if (m === 'next/link') return mockNextLink;
      if (m === 'next/navigation') {
        return {
          useRouter: () => ({ replace: () => {}, push: () => {} }),
        };
      }
      if (m === 'react') return React;
      if (m === 'react/jsx-runtime') return require('react/jsx-runtime');
      return require(m);
    },
  );
  return mod.exports.AgentForm;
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

async function runSuite() {
  console.log('Running Stage 27.4 Behavioral Regression Suite...\n');

  // ==========================================
  // BLOCK 1: Baseline 10 Readiness States
  // ==========================================

  // State 1: Loading
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [],
        credentialsLoading: true,
        whatsappConnection: null,
        whatsappLoading: true,
        agentLoading: false,
      }),
    );
    assert(html.includes('Проверка готовности…'), 'State 1 FAIL');
    console.log('PASS: State 1 - Loading state handled correctly');
  }

  // State 2: Error
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [],
        credentialsLoading: false,
        credentialsError: 'Сбой сети при получении ключей',
        whatsappConnection: null,
        whatsappLoading: false,
        agentLoading: false,
      }),
    );
    assert(html.includes('Не удалось проверить состояние'), 'State 2 FAIL');
    console.log('PASS: State 2 - Error state handled correctly');
  }

  // State 3: No-key
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: null,
        llmCredentials: [{ id: 'cred-1', label: 'OpenAI Test', status: 'ok' }],
        credentialsLoading: false,
        whatsappConnection: { status: 'CONNECTED', phoneNumber: '+77001112233' },
        whatsappLoading: false,
        agentLoading: false,
      }),
    );
    assert(html.includes('Не выбран ключ ИИ'), 'State 3 FAIL');
    console.log('PASS: State 3 - No-key state handled correctly');
  }

  // State 4: Unchecked key
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [{ id: 'cred-1', label: 'OpenAI Prod', status: 'unchecked' }],
        credentialsLoading: false,
        whatsappConnection: { status: 'CONNECTED', phoneNumber: '+77001112233' },
        whatsappLoading: false,
        agentLoading: false,
      }),
    );
    assert(html.includes('ещё не был проверен'), 'State 4 FAIL');
    console.log('PASS: State 4 - Unchecked key state handled correctly');
  }

  // State 5: Invalid key
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [
          {
            id: 'cred-1',
            label: 'OpenAI Prod',
            status: 'invalid',
            lastError: 'Incorrect API key',
          },
        ],
        credentialsLoading: false,
        whatsappConnection: { status: 'CONNECTED', phoneNumber: '+77001112233' },
        whatsappLoading: false,
        agentLoading: false,
      }),
    );
    assert(html.includes('отклонён'), 'State 5 FAIL');
    console.log('PASS: State 5 - Invalid key state handled correctly');
  }

  // State 6: No-model
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: '',
        llmCredentialId: 'cred-1',
        llmCredentials: [{ id: 'cred-1', label: 'OpenAI Prod', status: 'ok' }],
        credentialsLoading: false,
        whatsappConnection: { status: 'CONNECTED', phoneNumber: '+77001112233' },
        whatsappLoading: false,
        agentLoading: false,
      }),
    );
    assert(html.includes('Языковая модель не выбрана'), 'State 6 FAIL');
    console.log('PASS: State 6 - No-model state handled correctly');
  }

  // State 7: Disconnected WhatsApp
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [{ id: 'cred-1', label: 'OpenAI Prod', status: 'ok' }],
        credentialsLoading: false,
        whatsappConnection: { status: 'DISCONNECTED' },
        whatsappLoading: false,
        agentLoading: false,
      }),
    );
    assert(html.includes('WhatsApp отключён'), 'State 7 FAIL');
    console.log('PASS: State 7 - Disconnected WhatsApp state handled correctly');
  }

  // State 8: Demo mode blocked
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [{ id: 'cred-1', label: 'OpenAI Prod', status: 'ok' }],
        credentialsLoading: false,
        whatsappConnection: {
          status: 'CONNECTED',
          phoneNumber: '+77001112233',
          aiDemoBlocked: true,
        },
        whatsappLoading: false,
        agentLoading: false,
      }),
    );
    assert(html.includes('ИИ в демо-режиме'), 'State 8 FAIL');
    console.log('PASS: State 8 - Demo mode blocked state handled correctly');
  }

  // State 9: Ready (all 5 conditions passed)
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [
          {
            id: 'cred-1',
            label: 'OpenAI Prod',
            status: 'ok',
            lastCheckedAt: '2026-10-30T10:00:00.000Z',
          },
        ],
        credentialsLoading: false,
        whatsappConnection: {
          status: 'CONNECTED',
          phoneNumber: '+77001112233',
          aiDemoBlocked: false,
          aiKeyMissing: false,
        },
        whatsappLoading: false,
        agentLoading: false,
      }),
    );
    assert(html.includes('Готов к работе'), 'State 9 FAIL');
    console.log('PASS: State 9 - Ready state handled correctly');
  }

  // State 10: OPERATOR role hint in card
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: false,
        model: 'gpt-4o-mini',
        llmCredentialId: null,
        llmCredentials: [],
        credentialsLoading: false,
        whatsappConnection: { status: 'DISCONNECTED' },
        whatsappLoading: false,
        agentLoading: false,
        isOperator: true,
      }),
    );
    assert(html.includes('(только для администратора)'), 'State 10 FAIL');
    console.log('PASS: State 10 - OPERATOR role hint handled correctly');
  }

  // ==========================================
  // BLOCK 2: WhatsApp Polling Error & Freshness
  // ==========================================

  // Scenario 11: CONNECTED with active polling error -> NOT Ready
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [{ id: 'cred-1', label: 'OpenAI Prod', status: 'ok' }],
        credentialsLoading: false,
        whatsappConnection: { status: 'CONNECTED', phoneNumber: '+77001112233' },
        whatsappLoading: false,
        whatsappError: 'Network failed',
        agentLoading: false,
      }),
    );
    assert(!html.includes('Готов к работе'), 'Scenario 11 FAIL');
    assert(html.includes('Не удалось проверить состояние'), 'Scenario 11 FAIL');
    assert(html.includes('Сбой проверки WhatsApp: Network failed'), 'Scenario 11 FAIL');
    console.log('PASS: Scenario 11 - CONNECTED with polling error invalidates ready');
  }

  // Scenario 12: Recovery after polling error -> Ready restored
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [{ id: 'cred-1', label: 'OpenAI Prod', status: 'ok' }],
        credentialsLoading: false,
        whatsappConnection: { status: 'CONNECTED', phoneNumber: '+77001112233' },
        whatsappLoading: false,
        whatsappError: '',
        agentLoading: false,
      }),
    );
    assert(html.includes('Готов к работе'), 'Scenario 12 FAIL');
    console.log('PASS: Scenario 12 - Error recovery restores ready status');
  }

  // Scenario 13: Polling error on disconnected connection
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [{ id: 'cred-1', label: 'OpenAI Prod', status: 'ok' }],
        credentialsLoading: false,
        whatsappConnection: { status: 'DISCONNECTED' },
        whatsappLoading: false,
        whatsappError: 'ETIMEDOUT',
        agentLoading: false,
      }),
    );
    assert(html.includes('Не удалось проверить состояние'), 'Scenario 13 FAIL');
    assert(html.includes('Сбой проверки WhatsApp: ETIMEDOUT'), 'Scenario 13 FAIL');
    console.log('PASS: Scenario 13 - Polling error on disconnected connection handled correctly');
  }

  // Scenario 14: Loading with cached connection prevents premature ready
  {
    const html = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, {
        agentId: 'agent-1',
        isActive: true,
        model: 'gpt-4o-mini',
        llmCredentialId: 'cred-1',
        llmCredentials: [{ id: 'cred-1', label: 'OpenAI Prod', status: 'ok' }],
        credentialsLoading: false,
        whatsappConnection: { status: 'CONNECTED', phoneNumber: '+77001112233' },
        whatsappLoading: true,
        whatsappError: '',
        agentLoading: false,
      }),
    );
    assert(!html.includes('Готов к работе'), 'Scenario 14 FAIL');
    assert(html.includes('Проверка готовности…'), 'Scenario 14 FAIL');
    console.log('PASS: Scenario 14 - Loading with cached connection prevents premature ready');
  }

  // ==========================================================
  // BLOCK 3: Real WhatsAppPanel Hook-Harness Behavioral Tests
  // ==========================================================

  // Scenario 15: Exact Curator Reproduction - All callbacks during A -> B switch strictly isolate state
  {
    let resolveA = null;
    let resolveB = null;
    const callbacks = [];

    const mockApi = {
      whatsappStatus: async id => {
        if (id === 'agent-A') {
          return new Promise(r => { resolveA = r; });
        }
        if (id === 'agent-B') {
          return new Promise(r => { resolveB = r; });
        }
        return { status: 'DISCONNECTED' };
      },
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, { agentId: 'agent-A', onConnectionChange });

    // Step 1: Render A, flushEffects, complete first whatsappStatus(A) with CONNECTED & 'synthetic-A'
    harness.render();
    harness.flushEffects();
    resolveA({ status: 'CONNECTED', phoneNumber: 'synthetic-A' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    assert.strictEqual(callbacks[callbacks.length - 1].agentId, 'agent-A');
    assert.strictEqual(callbacks[callbacks.length - 1].connection?.status, 'CONNECTED');
    assert.strictEqual(callbacks[callbacks.length - 1].connection?.phoneNumber, 'synthetic-A');

    // Step 2: Clear callbacks log
    callbacks.length = 0;

    // Step 3: Switch to agent-B. Flush effects. Do NOT complete any response for B!
    harness.render({ agentId: 'agent-B', onConnectionChange });
    harness.flushEffects();

    // Step 4: Verify ALL callbacks recorded after switching to B
    // None of them must contain synthetic-A or CONNECTED!
    assert(callbacks.length > 0, 'Must record callback for agent-B');
    for (let i = 0; i < callbacks.length; i++) {
      const cb = callbacks[i];
      assert.strictEqual(cb.agentId, 'agent-B', `Callback ${i} must belong to agent-B`);
      assert.strictEqual(
        cb.connection,
        null,
        `Callback ${i} for agent-B MUST NOT leak agent-A connection data! Found: ${JSON.stringify(cb.connection)}`,
      );
      assert.strictEqual(cb.loading, true, `Callback ${i} for agent-B must have loading=true`);
    }

    // Step 5: Resolve B with DISCONNECTED
    resolveB({ status: 'DISCONNECTED' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    const finalState = callbacks[callbacks.length - 1];
    assert.strictEqual(finalState.agentId, 'agent-B');
    assert.strictEqual(finalState.connection?.status, 'DISCONNECTED');
    assert.strictEqual(finalState.loading, false);
    harness.unmount();
    console.log('PASS: Scenario 15 - All intermediate callbacks during A -> B switch strictly isolate state');
  }

  // Scenario 16: A -> B -> A race condition (Curator reproduced case)
  {
    let resolveA1 = null;
    let resolveB = null;
    let resolveA2 = null;
    const callbacks = [];
    let callIndex = 0;

    const mockApi = {
      whatsappStatus: async id => {
        callIndex++;
        if (id === 'agent-A' && callIndex === 1) {
          return new Promise(r => { resolveA1 = r; });
        }
        if (id === 'agent-B') {
          return new Promise(r => { resolveB = r; });
        }
        if (id === 'agent-A') {
          return new Promise(r => { resolveA2 = r; });
        }
        return { status: 'DISCONNECTED' };
      },
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, { agentId: 'agent-A', onConnectionChange });

    // Step 1: Open A (Request A1 in-flight)
    harness.render();
    harness.flushEffects();

    // Step 2: Switch to B, then back to A (flushing effects between switches)
    harness.render({ agentId: 'agent-B', onConnectionChange });
    harness.flushEffects();
    resolveB?.({ status: 'DISCONNECTED' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    harness.render({ agentId: 'agent-A', onConnectionChange });
    harness.flushEffects();

    // Step 3: Complete new request A2 with DISCONNECTED
    resolveA2({ status: 'DISCONNECTED' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    const stateAfterA2 = callbacks[callbacks.length - 1];
    assert.strictEqual(stateAfterA2.connection?.status, 'DISCONNECTED', 'Step 3 must set DISCONNECTED');

    // Step 4: Complete old request A1 with CONNECTED
    resolveA1({ status: 'CONNECTED', phoneNumber: '+79998887766' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // The stale A1 response MUST be discarded and NOT replace DISCONNECTED with CONNECTED!
    const stateAfterA1 = callbacks[callbacks.length - 1];
    assert.strictEqual(
      stateAfterA1.connection?.status,
      'DISCONNECTED',
      'Scenario 16 FAIL: Stale A1 response must NOT overwrite newer A2 state with CONNECTED!',
    );
    harness.unmount();
    console.log('PASS: Scenario 16 - A -> B -> A generation protection prevents stale response race');
  }

  // Scenario 17: Unmount with pending request
  {
    let resolveReq = null;
    const callbacks = [];
    const mockApi = {
      whatsappStatus: async () => new Promise(r => { resolveReq = r; }),
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, { agentId: 'agent-unmount', onConnectionChange });

    harness.render();
    harness.flushEffects();
    const countBeforeUnmount = callbacks.length;

    // Unmount
    harness.unmount();

    // Resolve request post-unmount
    resolveReq({ status: 'CONNECTED' });
    await new Promise(r => setImmediate(r));

    // Callback count must not increase after unmount
    assert.strictEqual(callbacks.length, countBeforeUnmount, 'Scenario 17 FAIL: post-unmount update discarded');
    console.log('PASS: Scenario 17 - Unmount with pending request safely disposes cleanups');
  }

  // Scenario 18: Overlapping refresh for same agent with out-of-order resolution
  {
    let resolveReq1 = null;
    let resolveReq2 = null;
    let reqCount = 0;
    const callbacks = [];

    const mockApi = {
      whatsappStatus: async () => {
        reqCount++;
        if (reqCount === 1) return new Promise(r => { resolveReq1 = r; });
        return new Promise(r => { resolveReq2 = r; });
      },
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, { agentId: 'agent-overlap', onConnectionChange });

    harness.render();
    harness.flushEffects(); // Req 1 initiated

    // Trigger second refresh (simulating window focus / interval)
    // We get the refresh callback from hooks
    const hooks = harness.getHooks();
    const refreshCallback = hooks.find(h => typeof h?.callback === 'function')?.callback;
    assert(refreshCallback, 'refresh callback must be available in hooks');

    refreshCallback(); // Req 2 initiated

    // Req 2 completes first with DISCONNECTED
    resolveReq2({ status: 'DISCONNECTED' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    assert.strictEqual(callbacks[callbacks.length - 1].connection?.status, 'DISCONNECTED');

    // Req 1 (slower) completes later with CONNECTED
    resolveReq1({ status: 'CONNECTED', phoneNumber: '+71234567890' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // DISCONNECTED must be preserved; older Req 1 must be discarded
    assert.strictEqual(
      callbacks[callbacks.length - 1].connection?.status,
      'DISCONNECTED',
      'Scenario 18 FAIL: older overlapping response must not overwrite newer response',
    );
    harness.unmount();
    console.log('PASS: Scenario 18 - Out-of-order overlapping refresh responses handled sequentially');
  }

  // Scenario 19: Error -> Success and Success -> Error transitions
  {
    let resolveReq = null;
    let rejectReq = null;
    let mode = 'error';
    const callbacks = [];

    const mockApi = {
      whatsappStatus: async () => {
        if (mode === 'error') throw new Error('WhatsApp service offline');
        return { status: 'CONNECTED', phoneNumber: '+79991112233' };
      },
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, { agentId: 'agent-transitions', onConnectionChange });

    harness.render();
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // First: error reported
    const errState = callbacks[callbacks.length - 1];
    assert.strictEqual(errState.error, 'WhatsApp service offline');

    // Next: success recovery
    mode = 'success';
    const hooks = harness.getHooks();
    const refreshCallback = hooks.find(h => typeof h?.callback === 'function')?.callback;
    refreshCallback();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    const okState = callbacks[callbacks.length - 1];
    assert.strictEqual(okState.error, '');
    assert.strictEqual(okState.connection?.status, 'CONNECTED');
    harness.unmount();
    console.log('PASS: Scenario 19 - Error -> Success transitions correctly clear errors');
  }

  // ==========================================================
  // BLOCK 4: Mutating Actions Generation & Sequencing
  // ==========================================================

  // Scenario 20: Delayed connect() response across agent switch discarded
  {
    let resolveConnectA = null;
    const callbacks = [];
    const mockApi = {
      whatsappStatus: async () => ({ status: 'DISCONNECTED' }),
      connect: async id => {
        if (id === 'agent-A') {
          return new Promise(r => { resolveConnectA = r; });
        }
        return { status: 'QR_READY' };
      },
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, {
      agentId: 'agent-A',
      onConnectionChange,
    });

    harness.render();
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Call connect() on agent-A
    const vdomA = harness.render();
    const connectBtn = findNode(
      vdomA,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        (n.props?.children === 'Подключить' ||
          n.props?.children?.includes?.('Подключить')),
    );
    assert(connectBtn, 'Connect button must exist in WhatsAppPanel');
    connectBtn.props.onClick();

    // While connect(A) is in-flight, switch to agent-B
    harness.render({ agentId: 'agent-B', onConnectionChange });
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    callbacks.length = 0;

    // Delayed connect(A) resolves with CONNECTED
    resolveConnectA({ status: 'CONNECTED', phoneNumber: '+71112223344' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Verify connect(A) did not update agent-B
    assert.strictEqual(
      callbacks.length,
      0,
      'Delayed connect(A) must NOT trigger any callbacks for agent-B',
    );
    harness.unmount();
    console.log(
      'PASS: Scenario 20 - Delayed connect() response across agent switch discarded',
    );
  }

  // Scenario 21: Delayed pairingCode() response across agent switch discarded
  {
    let resolvePairingA = null;
    const callbacks = [];
    const mockApi = {
      whatsappStatus: async () => ({ status: 'DISCONNECTED' }),
      pairingCode: async id => {
        if (id === 'agent-A') {
          return new Promise(r => { resolvePairingA = r; });
        }
        return { code: '87654321' };
      },
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, {
      agentId: 'agent-A',
      onConnectionChange,
    });

    harness.render();
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Switch tab to phone
    let vdom = harness.render();
    const phoneTabBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children?.includes?.('По номеру телефона'),
    );
    if (phoneTabBtn) phoneTabBtn.props.onClick();
    vdom = harness.render();

    // Type phone number and request code
    const phoneInput = findNode(
      vdom,
      n =>
        (n.type === 'input' || n.type === mockUi.Input) &&
        typeof n.props?.onChange === 'function',
    );
    if (phoneInput) {
      phoneInput.props.onChange({ target: { value: '+79991234567' } });
    }
    vdom = harness.render();

    const getCodeBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children?.includes?.('Получить код'),
    );
    if (getCodeBtn) getCodeBtn.props.onClick();

    // Switch to agent-B while pairing request for A is in-flight
    harness.render({ agentId: 'agent-B', onConnectionChange });
    harness.flushEffects();

    // Resolve pairing code for A
    resolvePairingA?.({ code: '12345678' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // In agent-B, pairing code must not appear
    vdom = harness.render();
    const renderedHtml = ReactDOMServer.renderToString(vdom);
    assert(
      !renderedHtml.includes('1234-5678'),
      'Pairing code from agent-A must not appear in agent-B',
    );
    harness.unmount();
    console.log(
      'PASS: Scenario 21 - Delayed pairingCode() response across agent switch discarded',
    );
  }

  // Scenario 22: mockScan() catch sequence guard prevents overwriting newer success
  {
    let rejectMockScan = null;
    let resolveRefresh = null;
    const callbacks = [];

    const mockApi = {
      whatsappStatus: async () => new Promise(r => { resolveRefresh = r; }),
      mockScan: async () =>
        new Promise((_, reject) => { rejectMockScan = reject; }),
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, {
      agentId: 'agent-scan',
      onConnectionChange,
    });

    harness.render();
    harness.flushEffects();

    // Initial refresh resolves QR_READY (which renders mock scan button)
    resolveRefresh({
      status: 'QR_READY',
      providerType: 'MOCK',
      qrCodeBase64: 'mock-qr',
    });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Trigger mockScan (in-flight)
    const vdom = harness.render();
    const scanBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children?.includes?.('сканирование'),
    );
    assert(scanBtn, 'Mock scan button must exist in QR_READY state');
    scanBtn.props.onClick();

    // Newer refresh resolves CONNECTED
    const hooks = harness.getHooks();
    const refreshCallback = hooks.find(
      h => typeof h?.callback === 'function',
    )?.callback;
    refreshCallback();

    resolveRefresh({ status: 'CONNECTED', phoneNumber: '+77778889900' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    const okState = callbacks[callbacks.length - 1];
    assert.strictEqual(okState.connection?.status, 'CONNECTED');

    // Now earlier mockScan rejects with error
    rejectMockScan(new Error('Old scan failed'));
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Stale error must NOT overwrite the newer successful status
    const finalState = callbacks[callbacks.length - 1];
    assert.strictEqual(
      finalState.connection?.status,
      'CONNECTED',
      'Newer CONNECTED status must be preserved',
    );
    assert.strictEqual(
      finalState.error,
      '',
      'Stale mockScan error must be discarded',
    );
    harness.unmount();
    console.log(
      'PASS: Scenario 22 - mockScan() catch sequence guard prevents overwriting newer success',
    );
  }

  // Scenario 23: Out-of-order rapid pairing code requests preserve newer response
  {
    let resolveCode1 = null;
    let resolveCode2 = null;
    let callCount = 0;

    const mockApi = {
      whatsappStatus: async () => ({
        status: 'QR_READY',
        providerType: 'BAILEYS',
        qrCodeBase64: 'fake-qr',
      }),
      pairingCode: async () => {
        callCount++;
        if (callCount === 1) return new Promise(r => { resolveCode1 = r; });
        return new Promise(r => { resolveCode2 = r; });
      },
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const harness = createHarness(WhatsAppPanel, { agentId: 'agent-pair' });

    harness.render();
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Switch tab to phone and enter valid number
    let vdom = harness.render();
    const phoneTabBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children?.includes?.('По номеру телефона'),
    );
    assert(phoneTabBtn, 'Phone tab button must exist');
    phoneTabBtn.props.onClick();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    vdom = harness.render();
    const phoneInput = findNode(
      vdom,
      n =>
        (n.type === 'input' || n.type === mockUi.Input) &&
        typeof n.props?.onChange === 'function',
    );
    assert(phoneInput, 'Phone input must exist in phone tab');
    phoneInput.props.onChange({ target: { value: '+79990001122' } });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    vdom = harness.render();
    const getCodeBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children?.includes?.('Получить код'),
    );
    assert(getCodeBtn, 'Get pairing code button must exist');
    // Request 1
    getCodeBtn.props.onClick();
    // Request 2
    getCodeBtn.props.onClick();

    // Request 2 completes first with code 2222-2222
    resolveCode2?.({ code: '22222222' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    vdom = harness.render();
    let html = ReactDOMServer.renderToString(vdom);
    assert(html.includes('2222-2222'), 'Code 2 must be rendered');

    // Request 1 (older) completes later with code 1111-1111
    resolveCode1?.({ code: '11111111' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    vdom = harness.render();
    html = ReactDOMServer.renderToString(vdom);
    assert(
      html.includes('2222-2222'),
      'Newer code 2 must be preserved over stale code 1',
    );
    assert(!html.includes('1111-1111'), 'Stale code 1 must be discarded');
    harness.unmount();
    console.log(
      'PASS: Scenario 23 - Out-of-order rapid pairing code requests preserve newer response',
    );
  }

  // ==========================================
  // BLOCK 5: Real Action Handler Execution
  // ==========================================

  // Scenario 24: Real action handler execution for Switch focus next to #agent-active
  {
    let focusedElement = null;
    const mockSwitchButton = {
      matches: selector => selector.includes('button'),
      focus: () => { focusedElement = 'switch-button'; },
    };
    const mockActiveSpan = {
      id: 'agent-active',
      matches: () => false,
      querySelector: () => null,
      parentElement: {
        querySelector: selector =>
          selector.includes('button') ? mockSwitchButton : null,
      },
      scrollIntoView: () => {},
    };

    const origGetElementById = global.document.getElementById;
    global.document.getElementById = id =>
      id === 'agent-active' ? mockActiveSpan : null;

    const vdom = AgentReadinessCard({
      agentId: 'agent-1',
      isSavedActive: false,
      savedModel: 'gpt-4o-mini',
      savedLlmCredentialId: 'cred-1',
      llmCredentials: [{ id: 'cred-1', label: 'OpenAI Prod', status: 'ok' }],
      credentialsLoading: false,
      whatsappConnection: { status: 'CONNECTED', phoneNumber: '+77001112233' },
      whatsappLoading: false,
      agentLoading: false,
    });

    const actionButton = findNode(
      vdom,
      n => n.type === 'button' && typeof n.props?.onClick === 'function',
    );
    assert(actionButton, 'Action button must be rendered in AgentReadinessCard');

    actionButton.props.onClick({ preventDefault: () => {} });

    assert.strictEqual(
      focusedElement,
      'switch-button',
      'Action handler must focus Switch button next to #agent-active',
    );
    global.document.getElementById = origGetElementById;
    console.log(
      'PASS: Scenario 24 - Actual action handler executed and focused Switch button',
    );
  }

  // ==========================================================
  // BLOCK 6: Real AgentForm Hook-Harness Lifecycle & Readiness
  // ==========================================================

  // Scenario 25: Real AgentForm save lifecycle, reject rollback and draft isolation
  {
    let resolveUpdate = null;
    let rejectUpdate = null;
    const readinessPropsHistory = [];

    const mockSavedAgent = {
      id: 'agent-1',
      name: 'Support Bot',
      isActive: false,
      systemPrompt: 'You are helpful',
      llmCredentialId: 'cred-1',
      model: 'openai/gpt-4o-mini',
      temperature: 0.5,
      bufferSeconds: 0,
      contextConfig: { maxMessages: 30, maxAgeHours: 0 },
      splittingConfig: {
        enabled: false,
        delimiter: 'double_newline',
        delayMode: 'fixed',
        fixedDelaySeconds: 2,
        randomMinSeconds: 2,
        randomMaxSeconds: 5,
      },
      pauseConfig: {
        userIntervention: false,
        autoResumeHours: 0,
        ignoreFirstMessage: false,
        exemptionPhrases: [],
      },
      keywordConfig: { stopPhrases: [], resumePhrases: [] },
      timezone: 'Europe/Moscow',
      limitsConfig: { dailyTokens: 0, clientDailyTokens: 0, limitMessage: '' },
      prompts: [],
      knowledgeConfig: {
        enabled: false,
        sourceIds: [],
        topK: 3,
        maxChars: 1000,
      },
      scheduleConfig: {
        enabled: false,
        days: {},
        offHoursMode: 'silent',
        offHoursMessage: '',
      },
      replyMode: 'auto',
      followUpConfig: { enabled: false, steps: [] },
      replyFilter: { skipExistingChats: false, stopList: [] },
    };

    const mockApi = {
      llmProviders: async () => ({
        providers: [{ id: 'openai', label: 'OpenAI' }],
      }),
      llmCredentials: async () => [
        {
          id: 'cred-1',
          label: 'OpenAI Prod',
          provider: 'openai',
          status: 'ok',
        },
      ],
      llmCredentialModels: async () => ({
        models: [{ id: 'openai/gpt-4o-mini', label: 'GPT-4o Mini' }],
        recommended: [{ id: 'openai/gpt-4o-mini', label: 'GPT-4o Mini' }],
        source: 'provider',
      }),
      agent: async id => {
        if (id === 'agent-1') return JSON.parse(JSON.stringify(mockSavedAgent));
        throw new Error('Agent not found');
      },
      functions: async () => [],
      whatsappStatus: async () => ({
        status: 'CONNECTED',
        phoneNumber: '+77001112233',
      }),
      updateAgent: async () =>
        new Promise((resolve, reject) => {
          resolveUpdate = resolve;
          rejectUpdate = reject;
        }),
    };

    const ReadinessCardSpy = props => {
      readinessPropsHistory.push({ ...props });
      return React.createElement(AgentReadinessCard, props);
    };

    const AgentForm = loadAgentForm(mockApi, false, ReadinessCardSpy);
    const harness = createHarness(AgentForm, { agentId: 'agent-1' });

    // Step 1: Initial Mount & Load
    harness.render();
    harness.flushEffects();
    await new Promise(r => setTimeout(r, 20));
    harness.flushEffects();

    let vdom = harness.render();
    const getCardProps = currentVdom => {
      const node = findNode(
        currentVdom,
        n =>
          n.type === ReadinessCardSpy ||
          n.props?.isSavedActive !== undefined,
      );
      return node?.props;
    };

    let currentProps = getCardProps(vdom);
    assert(currentProps, 'AgentReadinessCard must be rendered after agent load');
    assert.strictEqual(currentProps.agentId, 'agent-1');
    assert.strictEqual(currentProps.isSavedActive, false);
    assert.strictEqual(currentProps.draftActive, false);
    assert.strictEqual(currentProps.hasUnsavedChanges, false);
    assert.strictEqual(currentProps.isSaving, false);

    // Step 2: Edit Draft (toggle active switch)
    const toggleSwitch = node => {
      if (typeof node.props?.onPressedChange === 'function') {
        node.props.onPressedChange(!node.props.pressed);
      } else if (typeof node.props?.onClick === 'function') {
        node.props.onClick();
      }
    };
    vdom = harness.render();
    const switchNode = findNode(
      vdom,
      n =>
        n.type === mockUi.Switch ||
        (n.type === 'button' && n.props?.role === 'switch'),
    );
    assert(switchNode, 'isActive Switch button must exist in AgentForm');
    toggleSwitch(switchNode);
    await new Promise(r => setTimeout(r, 10));
    harness.flushEffects();

    vdom = harness.render();
    currentProps = getCardProps(vdom);
    assert.strictEqual(currentProps.draftActive, true);
    assert.strictEqual(
      currentProps.isSavedActive,
      false,
      'isSavedActive MUST REMAIN false while unsaved',
    );
    assert.strictEqual(currentProps.hasUnsavedChanges, true);

    // Step 3: Trigger Save -> Pending State
    const formNode = findNode(
      vdom,
      n => n.type === 'form' && typeof n.props?.onSubmit === 'function',
    );
    assert(formNode, 'form with onSubmit must exist in AgentForm');
    formNode.props.onSubmit({ preventDefault: () => {} });
    await new Promise(r => setTimeout(r, 5));
    harness.flushEffects();

    vdom = harness.render();
    currentProps = getCardProps(vdom);
    assert.strictEqual(currentProps.isSaving, true);
    assert.strictEqual(currentProps.isSavedActive, false);

    // Step 4: Reject Save (API failure)
    rejectUpdate(new Error('Validation failed on server'));
    await new Promise(r => setTimeout(r, 10));
    harness.flushEffects();

    vdom = harness.render();
    currentProps = getCardProps(vdom);
    assert.strictEqual(currentProps.isSaving, false);
    assert.strictEqual(
      currentProps.saveError,
      'Validation failed on server',
    );
    assert.strictEqual(
      currentProps.isSavedActive,
      false,
      'isSavedActive MUST REMAIN false after failed save',
    );
    assert.strictEqual(currentProps.hasUnsavedChanges, true);

    // Step 5: Successful Save
    formNode.props.onSubmit({ preventDefault: () => {} });
    await new Promise(r => setTimeout(r, 5));
    harness.flushEffects();

    const savedResult = {
      ...mockSavedAgent,
      isActive: true,
    };
    resolveUpdate(savedResult);
    await new Promise(r => setTimeout(r, 10));
    harness.flushEffects();

    // Deliver confirmed WhatsApp connection via the WhatsAppPanel rendered inside AgentForm
    vdom = harness.render();
    const panelNode = findNode(
      vdom,
      n => typeof n.props?.onConnectionChange === 'function',
    );
    assert(panelNode, 'WhatsAppPanel must be rendered in AgentForm');
    panelNode.props.onConnectionChange({
      agentId: 'agent-1',
      generation: 1,
      connection: {
        status: 'CONNECTED',
        phoneNumber: '+77001112233',
        aiDemoBlocked: false,
        aiKeyMissing: false,
      },
      loading: false,
      error: '',
    });
    await new Promise(r => setTimeout(r, 5));
    harness.flushEffects();

    vdom = harness.render();
    currentProps = getCardProps(vdom);
    assert.strictEqual(currentProps.isSaving, false);
    assert.strictEqual(currentProps.saveError, '');
    assert.strictEqual(
      currentProps.isSavedActive,
      true,
      'isSavedActive MUST BE true from confirmed API response',
    );
    assert.strictEqual(currentProps.draftActive, true);
    assert.strictEqual(currentProps.hasUnsavedChanges, false);

    const cardHtml = ReactDOMServer.renderToString(
      React.createElement(AgentReadinessCard, currentProps),
    );
    assert(
      cardHtml.includes('Готов к работе'),
      'Card must show Готов к работе after confirmed save',
    );

    // Step 6: Draft cancellation / revert by restoring initial value
    // (Note: AgentForm does not provide a separate "Отменить" button;
    // reverting the input control back to the saved state restores dirty=false)
    const activeSwitchNode = findNode(
      vdom,
      n =>
        n.type === mockUi.Switch ||
        (n.type === 'button' && n.props?.role === 'switch'),
    );
    assert(activeSwitchNode, 'Switch node must exist');
    toggleSwitch(activeSwitchNode); // toggle back to false (dirty=true)
    await new Promise(r => setTimeout(r, 5));
    harness.flushEffects();

    vdom = harness.render();
    currentProps = getCardProps(vdom);
    assert.strictEqual(currentProps.hasUnsavedChanges, true);
    assert.strictEqual(currentProps.isSavedActive, true);

    // Revert switch back to true (matching saved state)
    const switchNodeAfterToggle = findNode(
      vdom,
      n =>
        n.type === mockUi.Switch ||
        (n.type === 'button' && n.props?.role === 'switch'),
    );
    assert(switchNodeAfterToggle, 'Switch node must exist');
    toggleSwitch(switchNodeAfterToggle);
    await new Promise(r => setTimeout(r, 5));
    harness.flushEffects();

    vdom = harness.render();
    currentProps = getCardProps(vdom);
    assert.strictEqual(
      currentProps.hasUnsavedChanges,
      false,
      'Reverting field restores hasUnsavedChanges=false',
    );
    harness.unmount();
    console.log(
      'PASS: Scenario 25 - Real AgentForm save lifecycle, reject rollback and draft isolation verified',
    );
  }

  // Scenario 26: AgentForm agentId prop switch resets state and remounts WhatsAppPanel
  {
    const readinessPropsHistory = [];
    const mockApi = {
      llmProviders: async () => ({ providers: [] }),
      llmCredentials: async () => [],
      llmCredentialModels: async () => ({ models: [], recommended: [] }),
      agent: async id => ({
        id,
        name: `Agent ${id}`,
        isActive: false,
        llmCredentialId: null,
        model: 'openai/gpt-4o-mini',
        contextConfig: {},
        splittingConfig: {},
        pauseConfig: { exemptionPhrases: [] },
        keywordConfig: { stopPhrases: [], resumePhrases: [] },
        limitsConfig: {},
        knowledgeConfig: { sourceIds: [] },
        scheduleConfig: { days: {} },
        followUpConfig: { steps: [] },
        replyFilter: { stopList: [] },
      }),
      functions: async () => [],
      whatsappStatus: async id => ({
        status: id === 'agent-A' ? 'CONNECTED' : 'DISCONNECTED',
        phoneNumber: id === 'agent-A' ? '+77001112233' : undefined,
      }),
    };

    const ReadinessCardSpy = props => {
      readinessPropsHistory.push({ ...props });
      return React.createElement(AgentReadinessCard, props);
    };

    const AgentForm = loadAgentForm(mockApi, false, ReadinessCardSpy);
    const harness = createHarness(AgentForm, { agentId: 'agent-A' });

    const getCardProps = currentVdom => {
      const node = findNode(
        currentVdom,
        n =>
          n.type === ReadinessCardSpy ||
          n.props?.isSavedActive !== undefined,
      );
      return node?.props;
    };

    harness.render();
    harness.flushEffects();
    await new Promise(r => setTimeout(r, 20));
    harness.flushEffects();

    // Switch to agent-B and wait for agent-B load
    harness.render({ agentId: 'agent-B' });
    harness.flushEffects();
    await new Promise(r => setTimeout(r, 20));
    harness.flushEffects();

    // Props delivered to ReadinessCard for agent-B must NOT have agent-A connection!
    const vdomB = harness.render();
    const propsForB = getCardProps(vdomB);
    assert(propsForB, 'Must render ReadinessCard for agent-B');
    assert.strictEqual(propsForB.agentId, 'agent-B');
    assert.strictEqual(
      propsForB.whatsappConnection,
      null,
      'whatsappConnection must be null for agent-B while loading',
    );
    harness.unmount();
    console.log(
      'PASS: Scenario 26 - AgentForm agentId switch synchronously isolates WhatsApp panel state',
    );
  }

  // Scenario 27: OPERATOR form integration enforces readOnly protections
  {
    const mockApi = {
      agent: async () => ({ id: 'agent-op', name: 'Operator View' }),
      functions: async () => [],
      llmProviders: async () => ({ mode: 'live', providers: [] }),
      llmCredentials: async () => [],
      llmCredentialModels: async () => ({ models: [], recommended: [] }),
      whatsappStatus: async () => ({ status: 'DISCONNECTED' }),
    };

    const AgentForm = loadAgentForm(mockApi, true);
    const formHtml = ReactDOMServer.renderToString(
      React.createElement(AgentForm, {}),
    );

    // 1. Submit button is NOT rendered for OPERATOR
    assert(
      !formHtml.includes('Сохранить</button>'),
      'Scenario 27 FAIL: Submit button rendered for operator',
    );
    // 2. Operator info banner is displayed
    assert(
      formHtml.includes(
        'Только просмотр — изменять агентов могут администраторы',
      ),
      'Scenario 27 FAIL: info banner missing',
    );
    // 3. Form controls are wrapped in disabled fieldset
    assert(
      formHtml.includes('<fieldset disabled=""'),
      'Scenario 27 FAIL: fieldset not disabled',
    );
    // 4. Operator notice in card actions
    assert(
      formHtml.includes('(только для администратора)'),
      'Scenario 27 FAIL: operator notice missing',
    );
    console.log(
      'PASS: Scenario 27 - OPERATOR form integration enforces readOnly protections',
    );
  }

  // ==========================================================
  // BLOCK 7: Operation Busy Ownership & Channel Decoupling (Stage 27.4)
  // ==========================================================

  // Scenario 28: CONNECTED -> disconnect -> nested refresh DISCONNECTED -> busy=false
  {
    let resolveDisconnect = null;
    let resolveRefresh = null;
    let callCount = 0;
    const callbacks = [];

    const mockApi = {
      whatsappStatus: async () => {
        callCount++;
        if (callCount === 1) {
          return {
            status: 'CONNECTED',
            providerType: 'BAILEYS',
            phoneNumber: '+77771112233',
          };
        }
        return new Promise(r => { resolveRefresh = r; });
      },
      disconnect: async () =>
        new Promise(r => { resolveDisconnect = r; }),
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, {
      agentId: 'agent-disc-ok',
      onConnectionChange,
    });

    // Step 1: Initial mount -> CONNECTED
    harness.render();
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    assert.strictEqual(
      callbacks[callbacks.length - 1].connection?.status,
      'CONNECTED',
    );

    // Step 2: Click "Отключить" in UI -> opens ConfirmDialog
    let vdom = harness.render();
    const disconnectBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children === 'Отключить',
    );
    assert(disconnectBtn, 'Disconnect button must exist in CONNECTED state');
    disconnectBtn.props.onClick();

    // Step 3: Find ConfirmDialog and execute onConfirm
    vdom = harness.render();
    const dialogNode = findNode(
      vdom,
      n =>
        n.type === mockUi.ConfirmDialog ||
        typeof n.props?.onConfirm === 'function',
    );
    assert(dialogNode, 'ConfirmDialog must exist');
    dialogNode.props.onConfirm();

    // Step 4: Resolve api.disconnect
    resolveDisconnect({ success: true });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Step 5: Internal refresh resolves with DISCONNECTED
    resolveRefresh({ status: 'DISCONNECTED', providerType: 'BAILEYS' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Step 6: Verify connection is DISCONNECTED and busy is FALSE
    const latestState = callbacks[callbacks.length - 1];
    assert.strictEqual(latestState.connection?.status, 'DISCONNECTED');

    vdom = harness.render();
    const connectBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        (n.props?.children === 'Подключить' ||
          n.props?.children?.includes?.('Подключить')),
    );
    assert(connectBtn, 'Connect button must exist in DISCONNECTED state');
    assert.strictEqual(
      connectBtn.props.disabled,
      false,
      'Connect button must NOT be disabled (busy must be false)',
    );
    harness.unmount();
    console.log(
      'PASS: Scenario 28 - Successful disconnect releases busy and restores connect button',
    );
  }

  // Scenario 29: Disconnect succeeded, internal refresh failed -> busy=false, error visible
  {
    let resolveDisconnect = null;
    let rejectRefresh = null;
    let callCount = 0;
    const callbacks = [];

    const mockApi = {
      whatsappStatus: async () => {
        callCount++;
        if (callCount === 1) {
          return {
            status: 'CONNECTED',
            providerType: 'BAILEYS',
            phoneNumber: '+77771112233',
          };
        }
        return new Promise((_, reject) => { rejectRefresh = reject; });
      },
      disconnect: async () =>
        new Promise(r => { resolveDisconnect = r; }),
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, {
      agentId: 'agent-disc-err',
      onConnectionChange,
    });

    harness.render();
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Click disconnect confirmation
    let vdom = harness.render();
    const dialogNode = findNode(
      vdom,
      n =>
        n.type === mockUi.ConfirmDialog ||
        typeof n.props?.onConfirm === 'function',
    );
    dialogNode.props.onConfirm();

    // Disconnect succeeds
    resolveDisconnect({ success: true });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Internal refresh fails
    rejectRefresh(new Error('Network error on refresh'));
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    const latestState = callbacks[callbacks.length - 1];
    assert(
      latestState.error.includes('Network error on refresh'),
      'Error must be reported',
    );

    // busy must be false, button not disabled
    vdom = harness.render();
    const repeatBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children === 'Повторить',
    );
    assert(repeatBtn, 'Повторить button must exist when refresh failed');
    assert.strictEqual(
      repeatBtn.props.disabled,
      undefined,
      'Button must not be busy',
    );
    harness.unmount();
    console.log(
      'PASS: Scenario 29 - Disconnect succeeded with refresh error releases busy and displays error',
    );
  }

  // Scenario 30: Connect awaiting response while newer refresh finishes -> busy released
  {
    let resolveConnect = null;
    let resolveRefresh = null;
    let callCount = 0;
    const callbacks = [];

    const mockApi = {
      whatsappStatus: async () => {
        callCount++;
        if (callCount === 1) return { status: 'DISCONNECTED' };
        return new Promise(r => { resolveRefresh = r; });
      },
      connect: async () => new Promise(r => { resolveConnect = r; }),
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const onConnectionChange = state => callbacks.push({ ...state });
    const harness = createHarness(WhatsAppPanel, {
      agentId: 'agent-race-busy',
      onConnectionChange,
    });

    harness.render();
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Trigger connect (in-flight)
    let vdom = harness.render();
    const connectBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children === 'Подключить',
    );
    connectBtn.props.onClick();

    // Trigger refresh (simulating focus) while connect is pending
    const hooks = harness.getHooks();
    const refreshCallback = hooks.find(
      h => typeof h?.callback === 'function',
    )?.callback;
    refreshCallback();

    // Refresh completes first with DISCONNECTED
    resolveRefresh({ status: 'DISCONNECTED' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Now connect (older request) completes with QR_READY
    resolveConnect({ status: 'QR_READY', qrCodeBase64: 'stale-qr' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Status must remain DISCONNECTED (stale QR_READY dropped)
    assert.strictEqual(
      callbacks[callbacks.length - 1].connection?.status,
      'DISCONNECTED',
    );

    // BUT busy MUST BE FALSE!
    vdom = harness.render();
    const connectBtnAfter = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children === 'Подключить',
    );
    assert.strictEqual(
      connectBtnAfter.props.disabled,
      false,
      'Connect button must not remain stuck disabled',
    );
    harness.unmount();
    console.log(
      'PASS: Scenario 30 - Superseded connect response drops stale status but releases busy',
    );
  }

  // Scenario 31: Pairing request awaiting response while parallel polling succeeds -> pairing code accepted
  {
    let resolvePairing = null;
    let resolveRefresh = null;
    let callCount = 0;

    const mockApi = {
      whatsappStatus: async () => {
        callCount++;
        if (callCount === 1) {
          return {
            status: 'QR_READY',
            providerType: 'BAILEYS',
            qrCodeBase64: 'qr',
          };
        }
        return new Promise(r => { resolveRefresh = r; });
      },
      pairingCode: async () =>
        new Promise(r => { resolvePairing = r; }),
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const harness = createHarness(WhatsAppPanel, {
      agentId: 'agent-pair-channel',
    });

    harness.render();
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Switch to phone tab & enter phone
    let vdom = harness.render();
    const phoneTabBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children?.includes?.('По номеру телефона'),
    );
    phoneTabBtn.props.onClick();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    vdom = harness.render();
    const phoneInput = findNode(
      vdom,
      n =>
        (n.type === 'input' || n.type === mockUi.Input) &&
        typeof n.props?.onChange === 'function',
    );
    phoneInput.props.onChange({ target: { value: '+79995556677' } });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    vdom = harness.render();
    const getCodeBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children?.includes?.('Получить код'),
    );
    getCodeBtn.props.onClick(); // Pairing in-flight

    // Parallel polling refresh happens and finishes
    const hooks = harness.getHooks();
    const refreshCallback = hooks.find(
      h => typeof h?.callback === 'function',
    )?.callback;
    refreshCallback();
    resolveRefresh({
      status: 'QR_READY',
      providerType: 'BAILEYS',
      qrCodeBase64: 'qr2',
    });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Pairing resolves
    resolvePairing({ code: '77778888' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    vdom = harness.render();
    const html = ReactDOMServer.renderToString(vdom);
    assert(
      html.includes('7777-8888'),
      'Pairing code must be accepted despite parallel polling',
    );

    const getCodeBtnAfter = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children?.includes?.('Получить код'),
    );
    assert.strictEqual(
      getCodeBtnAfter.props.disabled,
      false,
      'pairingBusy must be released',
    );
    harness.unmount();
    console.log(
      'PASS: Scenario 31 - Pairing channel is decoupled from polling status sequence',
    );
  }

  // Scenario 32: Stale generation/unmount does not release busy of new generation
  {
    let resolveConnectA = null;
    let resolveConnectB = null;

    const mockApi = {
      whatsappStatus: async () => ({ status: 'DISCONNECTED' }),
      connect: async id => {
        if (id === 'agent-A') {
          return new Promise(r => { resolveConnectA = r; });
        }
        return new Promise(r => { resolveConnectB = r; });
      },
    };

    const WhatsAppPanel = loadWhatsAppPanel(mockApi);
    const harness = createHarness(WhatsAppPanel, { agentId: 'agent-A' });

    harness.render();
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Start connect on A
    let vdom = harness.render();
    const btnA = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children === 'Подключить',
    );
    btnA.props.onClick();

    // Switch to B
    harness.render({ agentId: 'agent-B' });
    harness.flushEffects();
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Start connect on B
    vdom = harness.render();
    const btnB = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children === 'Подключить',
    );
    btnB.props.onClick();

    // Agent B is now busy
    vdom = harness.render();
    const btnBInFlight = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children === 'Подключить',
    );
    assert.strictEqual(
      btnBInFlight.props.disabled,
      true,
      'B must be busy',
    );

    // Agent A's old connect resolves
    resolveConnectA({ status: 'QR_READY' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    // Agent B MUST STILL BE BUSY! (A cannot clear B's busy)
    vdom = harness.render();
    const btnBStillBusy = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children === 'Подключить',
    );
    assert.strictEqual(
      btnBStillBusy.props.disabled,
      true,
      'Agent A completion must NOT clear Agent B busy',
    );

    // Agent B finishes
    resolveConnectB({ status: 'QR_READY' });
    await new Promise(r => setImmediate(r));
    harness.flushEffects();

    vdom = harness.render();
    const disconnectBtn = findNode(
      vdom,
      n =>
        (n.type === 'button' || n.type === mockUi.Button) &&
        n.props?.children === 'Отключить',
    );
    assert(
      disconnectBtn,
      'B now transitioned to QR_READY with actions enabled',
    );
    harness.unmount();
    console.log(
      'PASS: Scenario 32 - Generation isolation prevents old operations from clearing new busy state',
    );
  }

  console.log(
    '\nAll 32 Stage 27.4 behavioral regression scenarios passed successfully.',
  );
}

runSuite()
  .then(() => {
    for (const id of activeIntervals) clearInterval(id);
    process.exit(0);
  })
  .catch(err => {
    for (const id of activeIntervals) clearInterval(id);
    console.error('\nFAIL:', err);
    process.exit(1);
  });
