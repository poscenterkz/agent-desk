module.exports = {
  __esModule: true,
  default: jest.fn(() => ({
    ev: { on: jest.fn(), emit: jest.fn() },
    user: { id: '79991234567:0@s.whatsapp.net' },
    sendPresenceUpdate: jest.fn().mockResolvedValue(undefined),
    sendMessage: jest.fn().mockResolvedValue({ key: { id: 'outbound-key-999' } }),
    requestPairingCode: jest.fn().mockResolvedValue('PAIR-4321'),
    end: jest.fn(),
    logout: jest.fn(),
  })),
  makeWASocket: jest.fn(() => ({
    ev: { on: jest.fn(), emit: jest.fn() },
    user: { id: '79991234567:0@s.whatsapp.net' },
    sendPresenceUpdate: jest.fn().mockResolvedValue(undefined),
    sendMessage: jest.fn().mockResolvedValue({ key: { id: 'outbound-key-999' } }),
    requestPairingCode: jest.fn().mockResolvedValue('PAIR-4321'),
    end: jest.fn(),
    logout: jest.fn(),
  })),
  DisconnectReason: {
    loggedOut: 401,
    restartRequired: 515,
    timedOut: 408,
    connectionClosed: 428,
    connectionLost: 408,
    badSession: 500,
    connectionReplaced: 440,
    multideviceMismatch: 411,
  },
  BufferJSON: {
    replacer: (_k, v) => v,
    reviver: (_k, v) => v,
  },
  initAuthCreds: jest.fn(() => ({})),
  makeCacheableSignalKeyStore: jest.fn((keys) => keys),
  proto: {
    Message: {
      AppStateSyncKeyData: {
        fromObject: jest.fn((v) => v),
      },
    },
  },
  WAMessageStubType: {
    CIPHERTEXT: 2,
  },
};
