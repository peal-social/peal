<?php

namespace Peal\Analytics\Requests;

use Peal\Core\Json\JsonSerializableType;

class BestTimesAnalyticsRequest extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    public string $channelId;

    /**
     * @var ?string $days How many days ending today to read: 30, 90 or 180. 90 when left out.
     */
    public ?string $days;

    /**
     * @var string $timeZone The IANA time zone the days run in, such as Europe/Paris.
     */
    public string $timeZone;

    /**
     * @param array{
     *   channelId: string,
     *   timeZone: string,
     *   days?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->days = $values['days'] ?? null;
        $this->timeZone = $values['timeZone'];
    }
}
