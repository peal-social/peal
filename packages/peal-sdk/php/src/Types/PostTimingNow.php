<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class PostTimingNow extends JsonSerializableType
{
    /**
     * @var ?string $timeZone The IANA time zone the time was chosen in, such as `Europe/Paris`, which calendars show the post in. An offset such as `+01:00` is refused. Left out, UTC.
     */
    #[JsonProperty('timeZone')]
    public ?string $timeZone;

    /**
     * @param array{
     *   timeZone?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->timeZone = $values['timeZone'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
