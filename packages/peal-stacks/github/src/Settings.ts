/**
 * What the GitHub stack makes, all of it public: the organisation, its
 * main repository, and the Homebrew tap's name and page. No secret: the
 * credentials are the deploying operator's (`gh auth token`), resolved by
 * Alchemy's GitHub auth provider.
 */
export interface GitHubSettings {
  /** The organisation that owns Peal's repositories. */
  readonly owner: string;
  /** Peal's main repository, whose release workflow reads the variables. */
  readonly repository: string;
  /**
   * The Homebrew tap, which holds the Scoop bucket too: `brew install
   * peal-social/tap/peal` reads `homebrew-tap`, by Homebrew's naming.
   */
  readonly tap: {
    readonly name: string;
    readonly description: string;
    readonly homepage: string;
    readonly topics: ReadonlyArray<string>;
  };
  /**
   * The repository variable `CLI_NPM`: `on` has the release workflow
   * publish the command line to npm (`peal` and its five platform
   * packages), which needs each package's trusted publisher on npm first.
   */
  readonly cliNpm: "on" | "off";
  /**
   * The main repository's `release` environment, which the release
   * workflow's publishing jobs run in: who approves each run, and the one
   * branch that may release.
   */
  readonly release: {
    readonly reviewers: ReadonlyArray<string>;
    readonly branches: ReadonlyArray<string>;
  };
}

export const gitHubSettings: GitHubSettings = {
  owner: "peal-social",
  repository: "peal",
  tap: {
    name: "homebrew-tap",
    description:
      "Homebrew formula and Scoop manifest of Peal's command line, updated from each release.",
    homepage: "https://docs.peal.social/developers/cli",
    topics: ["homebrew", "homebrew-tap", "scoop", "scoop-bucket", "cli", "peal"],
  },
  cliNpm: "off",
  release: { reviewers: ["maximebrmd"], branches: ["main"] },
};
