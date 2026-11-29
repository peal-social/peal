<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A time of the queue's week: a weekday and a wall-clock time.
 */
class QueueSlot extends JsonSerializableType
{
    /**
     * @var value-of<Weekday> $day The slot's day.
     */
    #[JsonProperty('day')]
    public string $day;

    /**
     * @var string $time The slot's time of day, on the clock of the queue's time zone. A time daylight saving skips moves to the moment the clocks jump, and a time it repeats happens once.
     */
    #[JsonProperty('time')]
    public string $time;

    /**
     * @param array{
     *   day: value-of<Weekday>,
     *   time: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->day = $values['day'];
        $this->time = $values['time'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
