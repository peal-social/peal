import { defineConfig } from "vitest/config";
import { BaseSequencer } from "vitest/node";
import type { TestSpecification } from "vitest/node";

const PRIORITY_FILES: readonly string[] = [
  "/AdAccount.prove.test.ts",
  "/ApproveAdChangeDecision.prove.test.ts",
  "/Post.prove.test.ts",
  "/ReviewBatch.prove.test.ts",
];

const priorityRank = (moduleId: string): number => {
  const index = PRIORITY_FILES.findIndex((suffix) => moduleId.endsWith(suffix));

  return index === -1 ? PRIORITY_FILES.length : index;
};

/** Starts the slowest Z3 proofs first so tail latency stays bounded across workers. */
class ProofSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files);

    return sorted.toSorted(
      (left, right) => priorityRank(left.moduleId) - priorityRank(right.moduleId),
    );
  }
}

export default defineConfig({
  test: {
    sequence: {
      sequencer: ProofSequencer,
    },
  },
});
