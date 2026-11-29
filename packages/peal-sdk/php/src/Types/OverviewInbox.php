<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A workspace's inbox threads that wait for an answer, counted.
 */
class OverviewInbox extends JsonSerializableType
{
    /**
     * @var int $unanswered How many threads of the inbox have a comment waiting for an answer.
     */
    #[JsonProperty('unanswered')]
    public int $unanswered;

    /**
     * @param array{
     *   unanswered: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->unanswered = $values['unanswered'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
