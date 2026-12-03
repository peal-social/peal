import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { serverSettings } from "peal-stacks-servers/Settings";
import { sshTargetOf } from "peal-stacks-servers/Ssh";
import { dockerHostOf } from "../src/DockerHost.ts";

// A documentation address (RFC 5737), never the server's.
const address = Redacted.make("192.0.2.30");
const sandboxTarget = sshTargetOf(serverSettings.sandbox.ssh, address);

describe("the monitor's Docker host", () => {
  it("reaches the sandbox's engine through SSH's own tunnel, as the Servers stack says", () => {
    assert.strictEqual(
      dockerHostOf(Option.none(), sandboxTarget),
      "ssh://ops@sandbox-ssh.peal.social",
    );
  });

  it("never names the server's address while the sandbox's SSH rides the tunnel", () => {
    assert.notInclude(dockerHostOf(Option.none(), sandboxTarget), "192.0.2.30");
  });

  it("takes PEAL_UPTIME_DOCKER_HOST over it when the operator sets one", () => {
    assert.strictEqual(
      dockerHostOf(Option.some("ssh://ops@peal-sandbox"), sandboxTarget),
      "ssh://ops@peal-sandbox",
    );
  });
});
