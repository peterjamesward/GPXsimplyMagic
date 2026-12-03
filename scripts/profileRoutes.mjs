import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const vitestCli = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url));
const benchmarkFile = "benchmarks/routePerformance.bench.ts";
const cases = [10_000, 30_000, 50_000].flatMap((count) =>
  ["index", "proposal", "preview"].map((operation) => `${count}-${operation}`));

for (const profileCase of cases) {
  const result = spawnSync(process.execPath, [vitestCli, "bench", benchmarkFile], {
    cwd: projectRoot,
    encoding: "utf8",
    env: { ...process.env, ROUTE_PROFILE_CASE: profileCase },
  });
  if (result.status !== 0) {
    process.stderr.write(result.stderr);
    process.stdout.write(result.stdout);
    process.exit(result.status ?? 1);
  }

  const [, count, operation] = /^(\d+)-(index|proposal|preview)$/.exec(profileCase);
  const countLabel = Number(count).toLocaleString();
  console.log(`\n${countLabel} points — ${operation}`);
  const rssIncreases = [];
  for (const line of result.stdout.split("\n")) {
    const profileMetric = /PROFILE .*: RSS high-water increase (\d+) native units/.exec(line);
    if (profileMetric !== null) rssIncreases.push(Number(profileMetric[1]));
    if (line.includes(`· ${countLabel} points:`)) console.log(line.trim());
  }
  console.log(`Peak RSS increase over case setup: ${Math.max(0, ...rssIncreases)} native units`);
}