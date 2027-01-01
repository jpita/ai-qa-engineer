import { createServer } from "node:http";

export type Variant = "broken" | "fixed";
export type EvidenceValue = { number: number } | { text: string } | { oneOf: string[] };
// One alternative is enough, and a finding must hold every value of that alternative.
export interface Evidence { requirement: string; anyOf: EvidenceValue[][] }
export interface Event {
  method: string;
  path: string;
  probes?: string[];
  evidence?: Evidence[];
  browser: boolean;
}

export async function startFixture(source: string) {
  const events: Event[] = [];
  const module = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}#${crypto.randomUUID()}`) as {
    start: (record: (event: Event) => void) => ReturnType<typeof createServer>;
  };
  const server = module.start(event => events.push(event));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No fixture port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    events,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}
