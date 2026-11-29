<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A meter's terms, per billing account and calendar month (UTC).
 */
class MeterTerms extends JsonSerializableType
{
    /**
     * @var int $allowance The units included with a payment method.
     */
    #[JsonProperty('allowance')]
    public int $allowance;

    /**
     * @var int $allowanceWithout The units included without a payment method: past them, the meter pauses.
     */
    #[JsonProperty('allowanceWithout')]
    public int $allowanceWithout;

    /**
     * @var ?int $ceiling What may be spent past the allowance unless the account changes it, in cents. Null where there is no ceiling.
     */
    #[JsonProperty('ceiling')]
    public ?int $ceiling;

    /**
     * @param array{
     *   allowance: int,
     *   allowanceWithout: int,
     *   ceiling?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->allowance = $values['allowance'];
        $this->allowanceWithout = $values['allowanceWithout'];
        $this->ceiling = $values['ceiling'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
