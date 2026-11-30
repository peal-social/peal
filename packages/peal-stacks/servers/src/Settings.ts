/** The two servers, each a stage of the Servers stack. */
export const serverStages = ["sandbox", "production"] as const;
export type ServerStage = (typeof serverStages)[number];

export const isServerStage = (stage: string): stage is ServerStage =>
  (serverStages as ReadonlyArray<string>).includes(stage);

/**
 * What the Servers stack does for one server. All of it is public: the
 * server's address and its id at the hosting company are read from the
 * company's API, never written here.
 */
export interface ServerSettings {
  /** The server's host name at the hosting company, which finds it. */
  readonly hostname: string;
  /** The hosting company's zone the server is in. */
  readonly zone: string;
  /** The tags this stack puts on the server, beside any a person added. */
  readonly tags: ReadonlyArray<string>;
  /**
   * The host name its address answers a reverse lookup with, or none to
   * leave the reverse as it is. Its forward record (an A record, unproxied)
   * must exist first: the hosting company checks it.
   */
  readonly reverse: string | undefined;
}

/** Each server's settings, by stage. */
export const serverSettings: Readonly<Record<ServerStage, ServerSettings>> = {
  sandbox: {
    hostname: "peal-sandbox",
    zone: "fr-par-1",
    tags: ["peal", "peal-sandbox"],
    reverse: undefined,
  },
  production: {
    hostname: "peal-production",
    zone: "fr-par-1",
    tags: ["peal", "peal-production"],
    reverse: undefined,
  },
};
