<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * A coming slot of a queue, and the post that holds it, if one does.
 */
class PreviewSlot extends JsonSerializableType
{
    /**
     * @var DateTime $at When the slot comes, in UTC (ISO 8601).
     */
    #[JsonProperty('at'), Date(Date::TYPE_DATETIME)]
    public DateTime $at;

    /**
     * @var ?string $postId The id of the post that holds the slot. Null while it is free.
     */
    #[JsonProperty('postId')]
    public ?string $postId;

    /**
     * @param array{
     *   at: DateTime,
     *   postId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->at = $values['at'];
        $this->postId = $values['postId'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
