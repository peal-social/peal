import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import * as Redacted from "effect/Redacted";
import { environmentSettings } from "../src/Settings.ts";
import {
  sshConnectorCommand,
  sshConnectorDigest,
  sshConnectorEngine,
  sshConnectorImage,
  sshConnectorProps,
} from "../src/SshConnector.ts";

const { production } = environmentSettings;
const token = Redacted.make("synthetic-ssh-tunnel-token");

describe("SSH's own tunnel's connector", () => {
  it("runs on the host's network, where the tunnel's route reaches sshd on the loopback", () => {
    const props = sshConnectorProps(production, token);
    assert.strictEqual(props.networkMode, "host");
    assert.strictEqual(props.restart, "always");
    assert.isTrue(props.start);
    assert.deepStrictEqual(props.command, [
      "tunnel",
      "--no-autoupdate",
      "--metrics",
      "127.0.0.1:0",
      "run",
    ]);
    // The token from the environment, kept redacted, never in its command.
    assert.strictEqual(props.environment.TUNNEL_TOKEN, token);
    assert.notInclude(props.command.join(" "), "synthetic");
  });

  it("is deployed over SSH through the SSH name, as the operators sign in", () => {
    assert.strictEqual(sshConnectorEngine(production), "host=ssh://ops@ssh.peal.social");
  });

  it("is named after what it runs, so a new release starts beside the old one", () => {
    const props = sshConnectorProps(production, token);
    assert.strictEqual(props.name, `peal-production-ssh-connector-${sshConnectorDigest()}`);
    assert.match(sshConnectorDigest(), /^[0-9a-f]{8}$/u);
    assert.notStrictEqual(
      sshConnectorDigest(sshConnectorImage.replace("2026.10.7", "2026.11.1"), sshConnectorCommand),
      sshConnectorDigest(),
    );
  });

  it("runs the cloudflared release the App stack's connector runs, pinned by digest", () => {
    const dockerfile = readFileSync(
      new URL("../../../peal-docker/cloudflared.Dockerfile", import.meta.url),
      "utf8",
    );
    assert.include(dockerfile, `FROM ${sshConnectorImage}\n`);
  });

  it("exists where SSH has its own tunnel: both environments", () => {
    assert.strictEqual(environmentSettings.sandbox.sshTunnel, "serving");
    assert.notStrictEqual(production.sshTunnel, "none");
    assert.strictEqual(
      sshConnectorEngine(environmentSettings.sandbox),
      "host=ssh://ops@sandbox-ssh.peal.social",
    );
  });
});
