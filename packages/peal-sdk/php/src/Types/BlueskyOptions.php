<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * How a post goes out on a Bluesky account: its record's text is the post's text. Who may reply is the thread's; the others apply to every part. Scheduling needs none of them; `replies` `limited` needs one of `replyFollowers`, `replyFollowing` and `replyMentioned`, and the two gates (`replies`, `disableQuotes`) a channel connected since Peal asks for their scopes.
 */
class BlueskyOptions extends JsonSerializableType
{
    /**
     * @var ?value-of<BlueskyContentLabel> $contentLabel Labels the media of each part that has any.
     */
    #[JsonProperty('contentLabel')]
    public ?string $contentLabel;

    /**
     * @var ?bool $disableQuotes Keeps each part from being quoted. False when left out. Needs the channel to have granted its scope.
     */
    #[JsonProperty('disableQuotes')]
    public ?bool $disableQuotes;

    /**
     * @var ?array<string> $languages The languages of the text: 3 BCP 47 tags at most, as "en" or "pt-BR".
     */
    #[JsonProperty('languages'), ArrayType(['string'])]
    public ?array $languages;

    /**
     * @var ?value-of<BlueskyReplies> $replies Who may reply to the thread. `everyone` when left out; any other value needs the channel to have granted its scope.
     */
    #[JsonProperty('replies')]
    public ?string $replies;

    /**
     * @var ?bool $replyFollowers With `replies` `limited`: the author's followers may reply.
     */
    #[JsonProperty('replyFollowers')]
    public ?bool $replyFollowers;

    /**
     * @var ?bool $replyFollowing With `replies` `limited`: the accounts the author follows may reply.
     */
    #[JsonProperty('replyFollowing')]
    public ?bool $replyFollowing;

    /**
     * @var ?bool $replyMentioned With `replies` `limited`: the accounts the post mentions may reply.
     */
    #[JsonProperty('replyMentioned')]
    public ?bool $replyMentioned;

    /**
     * @param array{
     *   contentLabel?: ?value-of<BlueskyContentLabel>,
     *   disableQuotes?: ?bool,
     *   languages?: ?array<string>,
     *   replies?: ?value-of<BlueskyReplies>,
     *   replyFollowers?: ?bool,
     *   replyFollowing?: ?bool,
     *   replyMentioned?: ?bool,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->contentLabel = $values['contentLabel'] ?? null;
        $this->disableQuotes = $values['disableQuotes'] ?? null;
        $this->languages = $values['languages'] ?? null;
        $this->replies = $values['replies'] ?? null;
        $this->replyFollowers = $values['replyFollowers'] ?? null;
        $this->replyFollowing = $values['replyFollowing'] ?? null;
        $this->replyMentioned = $values['replyMentioned'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
