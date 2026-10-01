const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { desktopClient, readDesktopClient, connectionStatus, replaceAuthorization } = require("../electron/google-oauth.cjs");

const client = { client_id: "123456789-fixture.apps.googleusercontent.com", client_secret: "fixture-native-secret" };
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "athercrypt-oauth-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const configPath = path.join(directory, "rclone.conf");
  const original = "[drive]\ntoken = old-token\n\n[crypt]\npassword = unchanged\n";
  fs.writeFileSync(configPath, original);
  return { directory, configPath, original };
}

test("only native Desktop client JSON is accepted", () => {
  assert.deepEqual(desktopClient({ installed: client }), client);
  for (const value of [{ web: client }, { type: "service_account" }, { installed: { ...client, client_id: "bad\nvalue" } }, { installed: { ...client, client_id: [client.client_id] } },
    { installed: { ...client, client_secret: "value\nnew_config = unsafe" } },
    { installed: { ...client, client_id: "202264815644-shared.apps.googleusercontent.com" } }]) {
    assert.throws(() => desktopClient(value));
  }
});

test("client file reads are bounded and errors do not echo credentials", (t) => {
  const { directory } = fixture(t);
  const file = path.join(directory, "client.json");
  assert.equal(readDesktopClient(file), null);
  fs.writeFileSync(file, JSON.stringify({ installed: client }));
  assert.deepEqual(readDesktopClient(file), client);
  fs.writeFileSync(file, "private-credential:not-json");
  assert.throws(() => readDesktopClient(file), (error) => !error.message.includes("private-credential"));
  fs.writeFileSync(file, "x".repeat(16385));
  assert.throws(() => readDesktopClient(file), /too large/);
});

test("connection status reports sources without exposing tokens or client values", () => {
  assert.deepEqual(connectionStatus({ type: "drive", token: "private-token" }, client), { connected: true, source: "shared", publisherConfigured: true });
  assert.equal(connectionStatus({ type: "drive", token: "secret", ...client }, client).source, "athercrypt");
  assert.equal(connectionStatus({ type: "drive", token: "secret", ...client }, null).source, "custom");
  assert.equal(connectionStatus({}, null).source, "unconfigured");
});

for (const failure of ["cancel", "authentication", "wrong-vault", "network"]) {
  test(`staged ${failure} failure preserves the entire old config and removes staging files`, async (t) => {
    const { directory, configPath, original } = fixture(t);
    const attempt = replaceAuthorization({ configPath,
      prepare: (file) => fs.appendFileSync(file, "new staged credential"),
      authenticate: async () => failure === "cancel" ? { ok: false, cancelled: true } : failure === "authentication" ? { ok: false } : { ok: true },
      verify: async () => { throw new Error(failure); },
    });
    if (["wrong-vault", "network"].includes(failure)) await assert.rejects(attempt, new RegExp(failure));
    else assert.equal((await attempt).ok, false);
    assert.equal(fs.readFileSync(configPath, "utf8"), original);
    assert.deepEqual(fs.readdirSync(directory), ["rclone.conf"]);
  });
}

test("successful authorization commits only after verification", async (t) => {
  const { directory, configPath, original } = fixture(t);
  const response = await replaceAuthorization({ configPath,
    prepare: (file) => fs.writeFileSync(file, original.replace("old-token", "new-token")),
    authenticate: async () => ({ ok: true }),
    verify: async (file) => {
      assert.equal(fs.readFileSync(configPath, "utf8"), original);
      assert.match(fs.readFileSync(file, "utf8"), /new-token/);
    },
  });
  assert.equal(response.ok, true);
  assert.equal(fs.readFileSync(configPath, "utf8"), original.replace("old-token", "new-token"));
  assert.deepEqual(fs.readdirSync(directory), ["rclone.conf"]);
});
