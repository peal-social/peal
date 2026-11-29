<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

class ReviewCommentResolved extends JsonSerializableType
{
    /**
     * @var DateTime $at When the thread was resolved, in UTC (ISO 8601).
     */
    #[JsonProperty('at'), Date(Date::TYPE_DATETIME)]
    public DateTime $at;

    /**
     * @var Reviewer $by Who resolved the thread.
     */
    #[JsonProperty('by')]
    public Reviewer $by;

    /**
     * @param array{
     *   at: DateTime,
     *   by: Reviewer,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->at = $values['at'];
        $this->by = $values['by'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
