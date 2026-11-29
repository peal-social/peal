<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A day's clicks of one short link.
 */
class ShortLinkDay extends JsonSerializableType
{
    /**
     * @var int $clicks The clicks counted that day.
     */
    #[JsonProperty('clicks')]
    public int $clicks;

    /**
     * @var DateTime $day The UTC day.
     */
    #[JsonProperty('day'), Date(Date::TYPE_DATE)]
    public DateTime $day;

    /**
     * @param array{
     *   clicks: int,
     *   day: DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->clicks = $values['clicks'];
        $this->day = $values['day'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
