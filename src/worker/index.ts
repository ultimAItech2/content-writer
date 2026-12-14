/**
 * Background worker. Runs next to the dashboard (e.g. as a second pm2 process) and
 * does everything that happens on a clock:
 *   - daily automatic writing per site (tops the pipeline up to its buffer)
 *   - running queued live jobs (manual "write now" and revisions)
 *   - submitting and collecting Batch API jobs
 *   - publishing scheduled articles when their slot arrives
 */
import "dotenv/config";
import { MOCK, MODEL } from "@/lib/claude";
import { claimLiveJobs, collectBatches, recoverInterruptedLiveJobs, runLiveJob, submitQueuedBatch } from "@/lib/generate";
import { publishDue, runAutomaticWriting } from "@/lib/jobs";

const TICK_MS = Number(process.env.WORKER_TICK_SECONDS || 30) * 1000;
const LIVE_CONCURRENCY = Number(process.env.WORKER_LIVE_CONCURRENCY || 2);

const running = new Set<string>();
let stopping = false;

async function step(name: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    console.error(`[worker] ${name} failed:`, err);
  }
}

async function tick() {
  await step("publish", publishDue);
  await step("auto-writing", runAutomaticWriting);
  await step("batch submit", submitQueuedBatch);
  await step("batch collect", collectBatches);
  await step("live jobs", async () => {
    const ids = await claimLiveJobs(LIVE_CONCURRENCY - running.size);
    for (const id of ids) {
      running.add(id);
      // Not awaited: a live article can take a few minutes; the loop keeps publishing meanwhile.
      runLiveJob(id).finally(() => running.delete(id));
    }
  });
}

async function main() {
  console.log(`[worker] starting — model ${MODEL}${MOCK ? " (MOCK mode, no API calls)" : ""}, tick ${TICK_MS / 1000}s`);
  await recoverInterruptedLiveJobs();
  while (!stopping) {
    await tick();
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
  // Let in-flight live jobs finish so they aren't paid for twice.
  while (running.size) await new Promise((r) => setTimeout(r, 1000));
  process.exit(0);
}

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    if (stopping) process.exit(1);
    console.log(`[worker] ${sig} received, finishing ${running.size} running job(s)…`);
    stopping = true;
  });
}

main();
