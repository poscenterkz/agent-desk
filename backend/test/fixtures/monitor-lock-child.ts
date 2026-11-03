// Вспомогательный процесс теста блокировки: несколько таких процессов одновременно борются за monitor.lock.
// usage: monitor-lock-child.ts <stateDir> <logFile>. В лог пишется A <pid> при захвате и R <pid> перед освобождением.
import * as fs from 'node:fs';
import { acquireLock } from '../../ops/monitoring/state';

const [dir, log] = process.argv.slice(2);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let got = 0;
  for (let i = 0; i < 80 && got < 2; i++) {
    const release = acquireLock(dir);
    if (release) { fs.appendFileSync(log, `A ${process.pid}\n`); await sleep(120); fs.appendFileSync(log, `R ${process.pid}\n`); release(); got++; }
    else await sleep(30 + Math.random() * 40);
  }
  process.exit(0);
})();
