<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A workspace's use of X's API on a server that bills, which X bills per call and Peal passes through at X's published rates (the rate card's `x.rates`), within the billing account's `x` ceiling: publishing to an X channel always counts, reading its counts only when `reads` is on.
 */
class XUsage extends JsonSerializableType
{
    /**
     * @var bool $reads Whether the workspace reads its X channels' counts, which X bills.
     */
    #[JsonProperty('reads')]
    public bool $reads;

    /**
     * @var ?DateTime $setAt When `reads` last changed, in UTC (ISO 8601). Null when it never did, so it is off.
     */
    #[JsonProperty('setAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $setAt;

    /**
     * @param array{
     *   reads: bool,
     *   setAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->reads = $values['reads'];
        $this->setAt = $values['setAt'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
