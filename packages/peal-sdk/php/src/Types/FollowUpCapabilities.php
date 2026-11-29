<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The parts a post may have on a platform after its first (`content.followUps`): replies in a thread, or comments under the post.
 */
class FollowUpCapabilities extends JsonSerializableType
{
    /**
     * @var ?value-of<FollowUpCapabilitiesCommentNeeds> $commentNeeds Who on the account may comment, where the platform restricts it: `pageAdministrator`, on a LinkedIn page, the page's administrator. Left out elsewhere.
     */
    #[JsonProperty('commentNeeds')]
    public ?string $commentNeeds;

    /**
     * @var ?array<TextLimit> $commentTextLimits The limits on a comment's text, for `kind` `comment`.
     */
    #[JsonProperty('commentTextLimits'), ArrayType([TextLimit::class])]
    public ?array $commentTextLimits;

    /**
     * @var value-of<FollowUpCapabilitiesKind> $kind `thread`: replies, each to the part before it, which follow the rules of a post there, text and media. `comment`: comments the account posts under its post once it is live, text alone.
     */
    #[JsonProperty('kind')]
    public string $kind;

    /**
     * @var int $maxCount The most parts a post may have after its first.
     */
    #[JsonProperty('maxCount')]
    public int $maxCount;

    /**
     * @param array{
     *   kind: value-of<FollowUpCapabilitiesKind>,
     *   maxCount: int,
     *   commentNeeds?: ?value-of<FollowUpCapabilitiesCommentNeeds>,
     *   commentTextLimits?: ?array<TextLimit>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->commentNeeds = $values['commentNeeds'] ?? null;
        $this->commentTextLimits = $values['commentTextLimits'] ?? null;
        $this->kind = $values['kind'];
        $this->maxCount = $values['maxCount'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
