import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { optionalRouteCodec } from "@openbot/contracts/team-protocol/optional-routes";
import {
  decodeTestedEffort,
  MODEL_EFFORT_TEST_CAPABILITY,
  PROVIDER_DETECTION_CAPABILITY,
  PROVIDER_DETECTION_ROUTES,
} from "@openbot/contracts/team-protocol/provider-detection-v1";
import { Effect } from "effect";
import { routeProviderDetection } from "../src/main/team-api/route-provider-detection.ts";

const path = PROVIDER_DETECTION_ROUTES.testModelEffort;
const codec = optionalRouteCodec(path);
assert.ok(codec);
let calls = 0;
const admin = {
  providerDetection: {
    detection: {
      testModelEffort: (input) =>
        Effect.sync(() => {
          assert.equal(input.model, "opaque");
          assert.equal(input.effort, "low");
          calls++;
          return "accepted";
        }),
    },
  },
};
const server = createServer(async (request, response) => {
  const json = (status, value) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(value));
    return "handled";
  };
  try {
    const capabilities = new Set([PROVIDER_DETECTION_CAPABILITY]);
    if (!request.headers.legacy) capabilities.add(MODEL_EFFORT_TEST_CAPABILITY);
    await routeProviderDetection(
      {
        method: "POST",
        url: new URL(path, "http://localhost"),
        member: { role: request.headers.role },
        request,
        json,
        capabilities,
      },
      admin,
    );
  } catch (error) {
    json(error.status ?? 500, {});
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
try {
  const payload = { baseUrl: "https://fixture.invalid/v1", apiKey: null, headers: [], model: "opaque", effort: "low" };
  const send = (body, headers = {}) =>
    fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: "POST",
      headers: { role: "owner", ...headers },
      body: JSON.stringify(body),
    });
  assert.equal((await send(payload, { role: "member" })).status, 403);
  assert.equal((await send(payload, { legacy: "1" })).status, 400);
  assert.equal((await send({ ...payload, effort: "other" })).status, 400);
  assert.equal(calls, 0);
  const response = await send(codec.request(payload));
  assert.equal(response.status, 200);
  assert.equal(decodeTestedEffort(codec.response(200, await response.json())), "accepted");
  assert.equal(calls, 1);
  await mkdir(".openbot-build/effort-test", { recursive: true });
  await writeFile(".openbot-build/effort-test/route.json", JSON.stringify({ accepted: calls, denied: 3 }));
  console.log("Admin, member, legacy client and invalid effort verified");
} finally {
  server.closeAllConnections();
  server.close();
}
