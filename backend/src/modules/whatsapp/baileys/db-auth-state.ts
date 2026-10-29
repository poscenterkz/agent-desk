import { AuthenticationCreds, AuthenticationState, BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys';
import { PrismaService } from '../../prisma/prisma.service';
import { CryptoService } from '../../crypto/crypto.service';

export async function useDbAuthState(
  connectionId: string,
  prisma: PrismaService,
  crypto: CryptoService,
): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }> {
  // 1. Load or initialize credentials
  const connection = await prisma.whatsAppConnection.findUnique({
    where: { id: connectionId },
    select: { encryptedCredentials: true },
  });

  let creds: AuthenticationCreds;
  if (connection?.encryptedCredentials) {
    try {
      const decrypted = crypto.decrypt(connection.encryptedCredentials);
      creds = JSON.parse(decrypted, BufferJSON.reviver);
    } catch {
      creds = initAuthCreds();
    }
  } else {
    creds = initAuthCreds();
  }

  const saveCreds = async () => {
    const serialized = JSON.stringify(creds, BufferJSON.replacer);
    const encrypted = crypto.encrypt(serialized);
    await prisma.whatsAppConnection.update({
      where: { id: connectionId },
      data: { encryptedCredentials: encrypted },
    });
  };

  const state: AuthenticationState = {
    creds,
    keys: {
      get: async (type: string, ids: string[]) => {
        if (!ids || ids.length === 0) return {};

        const rows = await prisma.whatsAppAuthKey.findMany({
          where: {
            connectionId,
            type,
            keyId: { in: ids },
          },
        });

        const data: Record<string, any> = {};
        for (const row of rows) {
          try {
            const decrypted = crypto.decrypt(row.value);
            let value = JSON.parse(decrypted, BufferJSON.reviver);
            // Baileys expects app state keys as protobuf objects, as its own file store returns them
            if (type === 'app-state-sync-key' && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            data[row.keyId] = value;
          } catch {
            // Ignore parse/decrypt error on single key
          }
        }
        return data;
      },
      set: async (data: Record<string, Record<string, any>>) => {
        const operations: any[] = [];

        for (const type of Object.keys(data)) {
          const typeData = data[type];
          if (!typeData) continue;

          for (const keyId of Object.keys(typeData)) {
            const val = typeData[keyId];
            if (val) {
              const serialized = JSON.stringify(val, BufferJSON.replacer);
              const encrypted = crypto.encrypt(serialized);
              operations.push(
                prisma.whatsAppAuthKey.upsert({
                  where: {
                    connectionId_type_keyId: {
                      connectionId,
                      type,
                      keyId,
                    },
                  },
                  create: {
                    connectionId,
                    type,
                    keyId,
                    value: encrypted,
                  },
                  update: {
                    value: encrypted,
                  },
                }),
              );
            } else {
              operations.push(
                prisma.whatsAppAuthKey.deleteMany({
                  where: {
                    connectionId,
                    type,
                    keyId,
                  },
                }),
              );
            }
          }
        }

        if (operations.length > 0) {
          await prisma.$transaction(operations);
        }
      },
    },
  };

  return {
    state,
    saveCreds,
  };
}
