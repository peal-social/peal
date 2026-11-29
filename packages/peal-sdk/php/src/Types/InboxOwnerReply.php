<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The location's reply to a review, as the platform shows it, whoever wrote it.
 */
class InboxOwnerReply extends JsonSerializableType
{
    /**
     * @var ?value-of<InboxOwnerReplyModeration> $moderation Where Google's moderation has the reply. Null when the platform does not say.
     */
    #[JsonProperty('moderation')]
    public ?string $moderation;

    /**
     * @var string $text The reply, in plain text.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @var DateTime $updatedAt When the reply was last changed, in UTC (ISO 8601).
     */
    #[JsonProperty('updatedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $updatedAt;

    /**
     * @param array{
     *   text: string,
     *   updatedAt: DateTime,
     *   moderation?: ?value-of<InboxOwnerReplyModeration>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->moderation = $values['moderation'] ?? null;
        $this->text = $values['text'];
        $this->updatedAt = $values['updatedAt'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
