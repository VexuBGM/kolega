import { loadConfig } from "./config.ts";
import { SAMPLE_FLAG, startServer } from "./server.ts";

const server = await startServer(loadConfig(process.env), {
  sampleModule: process.argv.includes(SAMPLE_FLAG),
});
console.log(`Сървърът слуша на http://localhost:${server.port}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close().finally(() => process.exit(0));
  });
}
