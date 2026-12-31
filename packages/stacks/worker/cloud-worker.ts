import { DurableObject } from "cloudflare:workers";
import type { CloudWorkerEnv } from "../src/cloud-runtime.ts";
import {
  handleWorkerFetch,
  handleWorkerScheduled,
  PealCloudBackupController,
  PealCloudPrimaryController,
} from "../src/cloud-runtime.ts";

export class PealCloudPrimary extends DurableObject<CloudWorkerEnv> {
  private readonly controller: PealCloudPrimaryController;

  constructor(state: DurableObjectState, env: CloudWorkerEnv) {
    super(state, env);
    this.controller = new PealCloudPrimaryController(state, env);
  }

  override alarm(): Promise<void> {
    return this.controller.alarm();
  }

  override fetch(request: Request): Promise<Response> {
    return this.controller.fetch(request);
  }
}

export class PealCloudBackup extends DurableObject<CloudWorkerEnv> {
  private readonly controller: PealCloudBackupController;

  constructor(state: DurableObjectState, env: CloudWorkerEnv) {
    super(state, env);
    this.controller = new PealCloudBackupController(state, env);
  }

  override fetch(request: Request): Promise<Response> {
    return this.controller.fetch(request);
  }
}

export default {
  fetch(request: Request, env: CloudWorkerEnv): Promise<Response> {
    return handleWorkerFetch(request, env);
  },

  scheduled(controller: ScheduledController, env: CloudWorkerEnv): Promise<void> {
    return handleWorkerScheduled(controller, env);
  },
};
