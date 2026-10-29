import { PrismaClient } from '@prisma/client';
import { normalizePhone } from '../src/common/utils/phone';

async function main() {
  const isApply = process.argv.includes('--apply');
  const prisma = new PrismaClient();

  try {
    console.log(`Starting phone normalization check (mode: ${isApply ? 'APPLY' : 'DRY-RUN'})...`);

    const dialogs = await prisma.dialog.findMany({
      select: {
        id: true,
        agentId: true,
        clientPhone: true,
        externalChatId: true,
        clientName: true,
      },
    });

    console.log(`Loaded ${dialogs.length} dialogs.`);

    // Build index of existing phones per agent to detect collisions
    const agentPhoneMap = new Map<string, Set<string>>();
    for (const d of dialogs) {
      if (!agentPhoneMap.has(d.agentId)) {
        agentPhoneMap.set(d.agentId, new Set());
      }
      agentPhoneMap.get(d.agentId)!.add(d.clientPhone);
    }

    const updates: Array<{ id: string; oldPhone: string; newPhone: string; oldChatId: string; newChatId: string; agentId: string }> = [];
    const conflicts: Array<{ id: string; agentId: string; clientPhone: string; targetPhone: string; reason: string }> = [];
    const invalid: Array<{ id: string; clientPhone: string }> = [];

    for (const d of dialogs) {
      const canonical = normalizePhone(d.clientPhone);
      if (!canonical) {
        invalid.push({ id: d.id, clientPhone: d.clientPhone });
        continue;
      }

      const needsPhoneUpdate = d.clientPhone !== canonical;
      const needsChatIdUpdate = d.externalChatId !== canonical;

      if (!needsPhoneUpdate && !needsChatIdUpdate) {
        continue; // Already canonical
      }

      // Check collision
      if (needsPhoneUpdate) {
        const existingPhones = agentPhoneMap.get(d.agentId);
        if (existingPhones && existingPhones.has(canonical)) {
          conflicts.push({
            id: d.id,
            agentId: d.agentId,
            clientPhone: d.clientPhone,
            targetPhone: canonical,
            reason: `Another dialog for agent ${d.agentId} already exists with phone ${canonical}`,
          });
          continue;
        }
      }

      updates.push({
        id: d.id,
        agentId: d.agentId,
        oldPhone: d.clientPhone,
        newPhone: canonical,
        oldChatId: d.externalChatId,
        newChatId: canonical,
      });

      // Update in-memory set to prevent duplicate target phones within batch
      agentPhoneMap.get(d.agentId)?.delete(d.clientPhone);
      agentPhoneMap.get(d.agentId)?.add(canonical);
    }

    console.log('\n--- Normalization Summary ---');
    console.log(`Total dialogs: ${dialogs.length}`);
    console.log(`To update:     ${updates.length}`);
    console.log(`Conflicts:     ${conflicts.length}`);
    console.log(`Invalid:       ${invalid.length}`);

    if (invalid.length > 0) {
      console.log('\nInvalid phone numbers:');
      for (const inv of invalid) {
        console.log(`  Dialog ${inv.id}: "${inv.clientPhone}"`);
      }
    }

    if (conflicts.length > 0) {
      console.log('\nConflicts (NOT merging):');
      for (const c of conflicts) {
        console.log(`  [CONFLICT] Dialog ${c.id} (agent ${c.agentId}): ${c.clientPhone} -> ${c.targetPhone} (${c.reason})`);
      }
    }

    if (updates.length > 0) {
      console.log(`\nPlanned changes (${updates.length}):`);
      for (const u of updates) {
        console.log(`  Dialog ${u.id}: phone "${u.oldPhone}" -> "${u.newPhone}", chatId "${u.oldChatId}" -> "${u.newChatId}"`);
      }

      if (isApply) {
        console.log('\nApplying updates to database...');
        for (const u of updates) {
          await prisma.dialog.update({
            where: { id: u.id },
            data: {
              clientPhone: u.newPhone,
              externalChatId: u.newChatId,
            },
          });
        }
        console.log(`Successfully updated ${updates.length} dialogs.`);
      } else {
        console.log('\nDRY-RUN completed. Run with --apply to execute changes.');
      }
    } else {
      console.log('\nAll dialogs are already in canonical format (+digits). No changes needed.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Failed to run normalize-phones:', err);
  process.exit(1);
});
