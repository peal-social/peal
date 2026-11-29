<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * One short link, with its clicks each day of the period.
 */
class ShortLinkReport extends JsonSerializableType
{
    /**
     * @var array<ShortLinkDay> $days The link's clicks each day of the period, oldest first.
     */
    #[JsonProperty('days'), ArrayType([ShortLinkDay::class])]
    public array $days;

    /**
     * @var ShortLink $link The short link.
     */
    #[JsonProperty('link')]
    public ShortLink $link;

    /**
     * @var ShortLinkPeriod $period The days the clicks were counted over.
     */
    #[JsonProperty('period')]
    public ShortLinkPeriod $period;

    /**
     * @param array{
     *   days: array<ShortLinkDay>,
     *   link: ShortLink,
     *   period: ShortLinkPeriod,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->days = $values['days'];
        $this->link = $values['link'];
        $this->period = $values['period'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
