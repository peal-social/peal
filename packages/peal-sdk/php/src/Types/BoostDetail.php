<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A boost with the journal of the requests Peal sent the ad network for it.
 */
class BoostDetail extends JsonSerializableType
{
    /**
     * @var Boost $boost The boost.
     */
    #[JsonProperty('boost')]
    public Boost $boost;

    /**
     * @var array<BoostStep> $steps The requests Peal sent the network for it, oldest first.
     */
    #[JsonProperty('steps'), ArrayType([BoostStep::class])]
    public array $steps;

    /**
     * @param array{
     *   boost: Boost,
     *   steps: array<BoostStep>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->boost = $values['boost'];
        $this->steps = $values['steps'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
