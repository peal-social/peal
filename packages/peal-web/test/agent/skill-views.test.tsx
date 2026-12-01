import { describe, expect, it } from "@effect/vitest";
import { NextIntlClientProvider } from "next-intl";
import type { Locale } from "next-intl";
import { SkillId } from "peal-domain-agent/Skill/Skill";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { draftOf, emptySkillDraft } from "#agent/skill-draft.ts";
import type { UsableSkill } from "#agent/skills.ts";
import { ComposerView } from "#components/agent/chat-views.tsx";
import { SkillChipsView } from "#components/agent/skill-picker-views.tsx";
import {
  SkillFormView,
  SkillListView,
} from "#components/agent/skill-views.tsx";
import type { LinkComponent } from "#components/shell/sidebar-view.tsx";
import { loadMessages } from "#i18n/messages.ts";

const PlainLink: LinkComponent = ({ children, ...props }) => (
  <a data-app-link="" {...props}>
    {children}
  </a>
);

const render = async (node: ReactNode, locale: Locale = "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={await loadMessages(locale)}
      timeZone="Europe/Paris"
    >
      {node}
    </NextIntlClientProvider>
  );

const nothing = () => {
  // Not pressed in a render.
};

const skill = (fields: Partial<UsableSkill>): UsableSkill => ({
  authorId: null,
  instructions: "Look at next week, then write a draft for each empty day.",
  name: "Plan next week",
  scope: "personal",
  skillId: SkillId.make("skill-1"),
  ...fields,
});

const shared = skill({
  name: "Answer a review",
  scope: "workspace",
  skillId: SkillId.make("skill-2"),
});

describe(SkillChipsView, () => {
  it("shows each picked skill with a way to take it off", async () => {
    const html = await render(
      <SkillChipsView
        skills={[{ name: "Plan next week", skillId: "skill-1" }]}
        onRemove={nothing}
      />
    );

    expect([
      html.includes('aria-label="Picked skills"'),
      html.includes("Plan next week"),
      html.includes('aria-label="Remove the skill Plan next week"'),
    ]).toStrictEqual([true, true, true]);
  });

  it("draws nothing without a skill", async () => {
    await expect(
      render(<SkillChipsView skills={[]} onRemove={nothing} />)
    ).resolves.toBe("");
  });
});

// The send button's tag, as rendered.
const sendButton = (html: string): string =>
  /<button[^>]*aria-label="Send"[^>]*>/u.exec(html)?.[0] ?? "";

// The composer, with skills picked or not.
const composer = async (fields: {
  readonly picked: boolean;
  readonly value: string;
}) =>
  await render(
    <ComposerView
      disabled={false}
      label="Message to Peal"
      placeholder="Ask Peal…"
      sending={false}
      onChange={nothing}
      onSend={nothing}
      {...fields}
    />
  );

describe(ComposerView, () => {
  it("sends a message with skills picked and no text of its own", async () => {
    const empty = await composer({ picked: false, value: "" });
    const picked = await composer({ picked: true, value: "" });

    expect([
      sendButton(empty).includes('disabled=""'),
      sendButton(picked).includes('disabled=""'),
    ]).toStrictEqual([true, false]);
  });
});

describe(SkillListView, () => {
  it("lists each skill with whose it is, opening its page", async () => {
    const html = await render(
      <SkillListView
        hrefOf={(id) => `/synthetic-studio/settings/agent/skills/${id}`}
        link={PlainLink}
        newSkill={null}
        skills={[skill({}), shared]}
      />
    );

    expect([
      html.includes('href="/synthetic-studio/settings/agent/skills/skill-1"'),
      html.includes("Personal"),
      html.includes("Workspace"),
    ]).toStrictEqual([true, true, true]);
  });

  it("says what a skill is when there is none, with the way to make one", async () => {
    const html = await render(
      <SkillListView
        hrefOf={(id) => id}
        link={PlainLink}
        newSkill={<PlainLink href="/new">New skill</PlainLink>}
        skills={[]}
      />,
      "fr"
    );

    expect([
      html.includes("Aucune compétence pour l’instant"),
      html.includes('href="/new"'),
    ]).toStrictEqual([true, true]);
  });
});

// A new skill's form, for one who may share it with the workspace or not.
const newSkillForm = async (mayShare: boolean) =>
  await render(
    <SkillFormView
      busy={false}
      cancel={null}
      draft={emptySkillDraft}
      editable
      mayShare={mayShare}
      problem={null}
      tried={false}
      onChange={nothing}
      onSave={nothing}
    />
  );

describe(SkillFormView, () => {
  it("says what is wrong once the person tried to save, and the refusal in words", async () => {
    const html = await render(
      <SkillFormView
        busy={false}
        cancel={null}
        draft={emptySkillDraft}
        editable
        mayShare
        problem="nameTaken"
        tried
        onChange={nothing}
        onSave={nothing}
      />
    );

    expect([
      html.includes("Give the skill a name."),
      html.includes("Write what Peal should do."),
      html.includes("You can already use a skill with this name."),
      html.includes("Only you can use it."),
      html.includes("Every member who may use the agent"),
      html.includes(">Save<"),
    ]).toStrictEqual([true, true, true, true, true, true]);
  });

  it("shows a skill the person may not change read-only, saying why, with no Save", async () => {
    const html = await render(
      <SkillFormView
        busy={false}
        cancel={null}
        draft={draftOf(shared)}
        editable={false}
        mayShare={false}
        problem={null}
        tried={false}
        onChange={nothing}
        onSave={nothing}
      />
    );

    expect([
      html.includes("manages the assistant&#x27;s settings"),
      html.includes(">Save<"),
      html.includes('disabled=""'),
    ]).toStrictEqual([true, false, true]);
  });

  it("offers who can use it only to those who may share a skill with the workspace", async () => {
    const shown = await newSkillForm(true);
    const hidden = await newSkillForm(false);

    expect([
      shown.includes("Who can use it"),
      hidden.includes("Who can use it"),
      hidden.includes("Every member who may use the agent"),
      hidden.includes(">Save<"),
    ]).toStrictEqual([true, false, false, true]);
  });
});
