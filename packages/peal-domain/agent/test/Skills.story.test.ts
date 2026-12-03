import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { deskId } from "../src/Desk.id.ts";
import { CreateSkill, TooManySkills } from "../src/Skill/CreateSkill.command.ts";
import { DeleteSkill } from "../src/Skill/DeleteSkill.command.ts";
import { EditSkill } from "../src/Skill/EditSkill.command.ts";
import { NameTaken } from "../src/Skill/NameTaken.rejection.ts";
import { ShareSkill } from "../src/Skill/ShareSkill.command.ts";
import { Shelf } from "../src/Skill/Shelf.aggregate.ts";
import { SkillId } from "../src/Skill/Skill.ts";
import { SkillAdded } from "../src/Skill/SkillAdded.event.ts";
import { SkillChanged } from "../src/Skill/SkillChanged.event.ts";
import { SkillNotFound } from "../src/Skill/SkillNotFound.rejection.ts";
import { SkillRemoved } from "../src/Skill/SkillRemoved.event.ts";
import { UnshareSkill } from "../src/Skill/UnshareSkill.command.ts";
import {
  alice,
  alicePerson,
  aliceAgent,
  as,
  asKey,
  catalogue,
  manager,
  shelf,
  story,
  ws,
} from "./fixtures.ts";

const tone = SkillId.make("skill-tone");
const legal = SkillId.make("skill-legal");
const added = (skillId = tone, name = "Our tone", authorId: UserId | null = alice) =>
  SkillAdded.make({ skillId, name, instructions: "Write warmly.", authorId });
const create = (scope: "personal" | "workspace" = "personal", name = "Our tone", skillId = tone) =>
  CreateSkill.make({
    workspaceId: ws,
    userId: alice,
    skillId,
    scope,
    name,
    instructions: "Write warmly.",
  });
const on = { workspaceId: ws, userId: alice };

describe("a person's skills", () => {
  it.effect("saves one of their own, and the same id again makes nothing more", () =>
    story(
      as(),
      Story.when(create()),
      Story.then(shelf, added()),
      Story.replied({ skills: [{ skillId: tone, name: "Our tone", scope: "personal" }] } as const),
      Story.when(create()),
      Story.then(shelf),
    ),
  );

  it.effect("a name another skill they see has, whatever its case, is taken", () =>
    story(
      Story.given(catalogue, added(legal, "Legal", null)),
      as(),
      Story.when(create("personal", "LEGAL")),
      Story.rejected(NameTaken.make()),
    ),
  );

  it.effect("they see 100 skills at most, theirs and the workspace's", () =>
    story(
      Story.given(
        shelf,
        ...Array.from({ length: 60 }, (_, i) => added(SkillId.make(`own-${i}`), `Own ${i}`)),
      ),
      Story.given(
        catalogue,
        ...Array.from({ length: 40 }, (_, i) =>
          added(SkillId.make(`ws-${i}`), `Shared ${i}`, null),
        ),
      ),
      as(),
      Story.when(create()),
      Story.rejected(TooManySkills.make({ limit: 100 })),
    ),
  );

  it.effect("only the person, in their own session: not a key, not their agent", () =>
    story(
      asKey,
      Story.when(create()),
      Story.rejected(PersonRequired.make()),
      as(aliceAgent),
      Story.when(create()),
      Story.rejected(PersonRequired.make()),
    ),
  );

  it.effect("changes and deletes their own", () =>
    story(
      Story.given(shelf, added()),
      as(),
      Story.when(EditSkill.make({ ...on, skillId: tone, name: "House tone", instructions: null })),
      Story.then(
        shelf,
        SkillChanged.make({ skillId: tone, name: "House tone", instructions: "Write warmly." }),
      ),
      Story.replied({
        skills: [{ skillId: tone, name: "House tone", scope: "personal" }],
      } as const),
      Story.when(DeleteSkill.make({ ...on, skillId: tone })),
      Story.then(shelf, SkillRemoved.make({ skillId: tone })),
      Story.replied({ skills: [] } as const),
    ),
  );

  it.effect("another person's own skill reads as none", () =>
    story(
      Story.given(
        Shelf.ref(deskId(ws, UserId.make("user-bob"))),
        added(tone, "Bob's", UserId.make("user-bob")),
      ),
      as(alicePerson(manager)),
      Story.when(DeleteSkill.make({ ...on, skillId: tone })),
      Story.rejected(SkillNotFound.make()),
    ),
  );
});

describe("the workspace's skills", () => {
  it.effect("are made, changed and deleted by those who manage them", () =>
    story(
      as(),
      Story.when(create("workspace")),
      Story.rejected(MissingPermission.make({ permission: "assistant:configure" })),
      as(alicePerson(manager)),
      Story.when(create("workspace")),
      Story.then(catalogue, added()),
      Story.replied({ skills: [{ skillId: tone, name: "Our tone", scope: "workspace" }] } as const),
      as(),
      Story.when(EditSkill.make({ ...on, skillId: tone, name: null, instructions: "Be brief." })),
      Story.rejected(MissingPermission.make({ permission: "assistant:configure" })),
      Story.when(DeleteSkill.make({ ...on, skillId: tone })),
      Story.rejected(MissingPermission.make({ permission: "assistant:configure" })),
    ),
  );

  it.effect("a manager shares their own, and its author alone takes it back", () =>
    story(
      Story.given(shelf, added()),
      as(alicePerson(manager)),
      Story.when(ShareSkill.make({ ...on, skillId: tone })),
      Story.then(shelf, SkillRemoved.make({ skillId: tone })),
      Story.then(catalogue, added()),
      Story.replied({ skills: [{ skillId: tone, name: "Our tone", scope: "workspace" }] } as const),
      Story.when(UnshareSkill.make({ ...on, skillId: tone })),
      Story.then(catalogue, SkillRemoved.make({ skillId: tone })),
      Story.then(shelf, added()),
      Story.replied({ skills: [{ skillId: tone, name: "Our tone", scope: "personal" }] } as const),
    ),
  );

  it.effect("a workspace skill someone else wrote is not theirs to take back", () =>
    story(
      Story.given(catalogue, added(legal, "Legal", UserId.make("user-bob"))),
      as(alicePerson(manager)),
      Story.when(UnshareSkill.make({ ...on, skillId: legal })),
      Story.rejected(SkillNotFound.make()),
    ),
  );
});
