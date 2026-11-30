import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { digestAt } from "../src/Digest/Week.ts";
import { EraseNotices } from "../src/Erasure/EraseNotices.saga.ts";
import { ErasePerson } from "../src/Erasure/ErasePerson.saga.ts";
import { Erasure } from "../src/Erasure/Erasure.aggregate.ts";
import { EraseWorkspace, WorkspaceErased } from "../src/Erasure/EraseWorkspace.command.ts";
import { ForgetPerson, PersonForgotten } from "../src/Erasure/ForgetPerson.command.ts";
import { Inbox } from "../src/Inbox/Inbox.aggregate.ts";
import { List } from "../src/Inbox/List.query.ts";
import { MarkRead, NoticeRead } from "../src/Inbox/MarkRead.command.ts";
import { IssueNotice, NoticeIssued } from "../src/Notice/IssueNotice.command.ts";
import { Notice } from "../src/Notice/Notice.aggregate.ts";
import { NoticeId } from "../src/Notice/Notice.id.ts";
import { ChoosePreferences, DigestTurnedOn, PreferencesChosen } from "../src/Preferences/ChoosePreferences.command.ts";
import { defaultEmail } from "../src/Preferences/Email.ts";
import { Preferences } from "../src/Preferences/Preferences.aggregate.ts";
import { Members } from "../src/Systems/Members.external.ts";
import { StartWelcome, WelcomeStarted } from "../src/Welcome/StartWelcome.command.ts";
import { Welcome } from "../src/Welcome/Welcome.aggregate.ts";
import {
  addressed,
  as,
  at,
  author,
  byAuthor,
  holding,
  otherWs,
  published,
  story,
  ws,
} from "./fixtures.ts";

const first = NoticeId.make("publishing:settled:target-1:1");
const elsewhere = NoticeId.make("publishing:settled:target-9:1");
const withDigest = { ...defaultEmail, weeklyDigest: true };

/** A post published in `workspaceId`, told to its author in the app. */
const tell = (id: NoticeId, workspaceId = ws) =>
  [
    Story.when(new IssueNotice({ noticeId: id, workspaceId, kind: published, audience: byAuthor })),
    Story.then(
      Notice.ref(id),
      new NoticeIssued({ workspaceId, kind: published, audience: byAuthor, issuedAt: at("2026-11-30T09:00:00Z") }),
    ),
    Story.call(Members.list, { workspaceId }),
    Story.succeed(Members.list, holding([author, ["post:read"]])),
    Story.then(Notice.ref(id), addressed({ userId: author, email: false })),
  ] as const;

describe("forgetting a person", () => {
  it.effect("removes their rows, what they read, their choices, their digest's deadline and their welcome", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      ...tell(first),
      as(author),
      Story.when(new MarkRead({ userId: author, noticeId: first })),
      Story.then(Inbox.ref(author), new NoticeRead({ noticeId: first, issuedAt: at("2026-11-30T09:00:00Z") })),
      Story.replied({ readUpTo: null, read: [{ noticeId: first, issuedAt: at("2026-11-30T09:00:00Z") }] }),
      Story.when(new ChoosePreferences({ userId: author, email: { weeklyDigest: true }, everyPost: true })),
      Story.then(
        Preferences.ref(author),
        new PreferencesChosen({ email: withDigest, everyPost: true }),
        new DigestTurnedOn({ generation: 1 }),
      ),
      Story.replied({ email: withDigest, everyPost: true }),
      Story.when(new StartWelcome({ userId: author })),
      Story.then(Welcome.ref(author), new WelcomeStarted()),
      Story.when(new ForgetPerson({ userId: author })),
      // `ClearInbox` removed the read mark before this step: the story's
      // count of the stream's events moved with it, so `PersonForgotten`
      // is checked through the state below.
      Story.then(Inbox.ref(author)),
      Story.saga(ErasePerson, author, { _tag: "Completed", result: undefined }),
      Story.state(Preferences.ref(author), { email: defaultEmail, everyPost: false, generation: 0 }),
      Story.state(Welcome.ref(author), { _tag: "Absent" }),
      Story.state(Inbox.ref(author), { readUpTo: null, read: [], forgotten: true }),
      Story.query(List, { userId: author }, []),
      // Neither the welcome's first check nor the digest's Monday fires.
      Story.clock(digestAt(author, at("2026-11-30T09:00:00Z"))),
      Story.then(Preferences.ref(author)),
      Story.then(Welcome.ref(author)),
    ),
  );

  it.effect("forgotten twice, it runs once", () =>
    story(
      Story.when(new ForgetPerson({ userId: author })),
      Story.then(Inbox.ref(author), new PersonForgotten()),
      Story.when(new ForgetPerson({ userId: author }), { commandId: "again" }),
      Story.then(Inbox.ref(author)),
    ),
  );
});

describe("erasing a workspace", () => {
  it.effect("removes every notice of the workspace, and only of it", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      ...tell(first),
      ...tell(elsewhere, otherWs),
      Story.when(new EraseWorkspace({ workspaceId: ws })),
      Story.then(Erasure.ref(ws), new WorkspaceErased()),
      Story.saga(EraseNotices, ws, { _tag: "Completed", result: undefined }),
      Story.state(Notice.ref(first), { _tag: "Absent" }),
      as(author),
      Story.query(List, { userId: author }, [{ noticeId: elsewhere, workspaceId: otherWs }]),
      Story.when(new EraseWorkspace({ workspaceId: ws }), { commandId: "again" }),
      Story.then(Erasure.ref(ws)),
    ),
  );
});
