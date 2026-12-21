import { createHash } from "node:crypto";
import { readFile, stat, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import {
  InitializeResultSchema,
  type JSONRPCResultResponse,
  ListToolsResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { Effect, Semaphore } from "effect";
import { writeFileAtomically } from "./atomic-json-file";
import type { ClaudeMcpServer } from "./mcp-provider-shapes";

interface CatalogCipher {
  canPersist(): boolean;
  encrypt(value: string): Buffer;
  decrypt(value: Buffer): string;
}

type Reply = JSONRPCResultResponse["result"];
interface Snapshot {
  at: number;
  fingerprint: string;
  client: string;
  hello: Reply;
  list: Reply;
}

const lifetime = 24 * 60 * 60 * 1000;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export class StdioCatalog {
  #snapshot: Snapshot | undefined;
  readonly #writes = Semaphore.makeUnsafe(1);
  constructor(
    private readonly path: string,
    readonly fingerprint: string,
    private readonly cipher: CatalogCipher,
    readonly revision: number,
  ) {}

  readonly load = Effect.fn("StdioCatalog.load")(function* (this: StdioCatalog) {
    const payload = yield* Effect.tryPromise(() => readFile(this.path, "utf8"));
    const value = yield* Effect.try(() => JSON.parse(this.cipher.decrypt(Buffer.from(payload, "base64"))));
    if (
      value?.fingerprint !== this.fingerprint ||
      typeof value.client !== "string" ||
      !Number.isFinite(value.at) ||
      value.at > Date.now() ||
      Date.now() - value.at > lifetime
    )
      return;
    const hello = InitializeResultSchema.safeParse(value.hello);
    const list = ListToolsResultSchema.safeParse(value.list);
    if (hello.success && list.success && list.data.tools.length && !list.data.nextCursor) {
      this.#snapshot = {
        fingerprint: this.fingerprint,
        client: value.client,
        at: value.at,
        hello: hello.data,
        list: list.data,
      };
    }
  });

  get(client: string) {
    const snapshot = this.#snapshot;
    return snapshot && snapshot.client === client && Date.now() - snapshot.at < lifetime ? snapshot : undefined;
  }

  save(client: string, hello: Reply, list: Reply) {
    if (!Array.isArray(list.tools) || !list.tools.length || list.nextCursor || !hello.serverInfo || !hello.capabilities)
      return;
    const snapshot = {
      at: Date.now(),
      fingerprint: this.fingerprint,
      client,
      hello: {
        protocolVersion: hello.protocolVersion,
        serverInfo: hello.serverInfo,
        capabilities: hello.capabilities,
        instructions: hello.instructions,
      },
      list: { tools: list.tools },
    };
    this.#snapshot = snapshot;
    this.#persist(snapshot);
  }

  invalidate() {
    this.#snapshot = undefined;
    this.#persist(undefined);
  }

  #persist(snapshot: Snapshot | undefined) {
    Effect.runFork(
      this.#writes
        .withPermit(
          Effect.gen({ self: this }, function* () {
            if (this.#snapshot !== snapshot || !this.cipher.canPersist()) return;
            if (!snapshot) {
              yield* Effect.tryPromise(() => unlink(this.path));
              return;
            }
            const encoded = yield* Effect.try(() => this.cipher.encrypt(JSON.stringify(snapshot)).toString("base64"));
            yield* writeFileAtomically(this.path, encoded, { createDirectory: true });
          }),
        )
        .pipe(Effect.ignore),
    );
  }
}

export class PiMcpCatalog {
  readonly #entries = new Map<string, StdioCatalog>();
  constructor(
    private readonly directory: string,
    private readonly cipher: CatalogCipher,
  ) {}

  readonly forServer = Effect.fn("PiMcpCatalog.forServer")(function* (
    this: PiMcpCatalog,
    name: string,
    server: Extract<ClaudeMcpServer, { type: "stdio" }>,
    cwd: string,
    revision: number,
  ) {
    const key = digest([name, server.cwd ?? cwd]);
    const files = [
      server.command,
      ...server.args.filter(
        (arg, index) => server.args[index - 1] === "--config" || /\.(?:py|js|mjs|cjs|exe|cmd)$/iu.test(arg),
      ),
    ].filter(isAbsolute);
    const stamps = yield* Effect.forEach(
      files,
      (file) =>
        Effect.tryPromise(() => stat(file)).pipe(
          Effect.map((s) => [s.mtimeMs, s.size]),
          Effect.orElseSucceed(() => null),
        ),
      { concurrency: 4 },
    );
    const fingerprint = digest([key, server, stamps]);
    const cached = this.#entries.get(key);
    if (cached?.fingerprint === fingerprint && cached.revision === revision) return cached;
    const slot = new StdioCatalog(join(this.directory, `${key}.bin`), fingerprint, this.cipher, revision);
    if (!cached && !revision && this.cipher.canPersist()) yield* slot.load().pipe(Effect.ignore);
    if (this.#entries.size >= 128) this.#entries.delete(this.#entries.keys().next().value ?? "");
    this.#entries.set(key, slot);
    return slot;
  });
}
