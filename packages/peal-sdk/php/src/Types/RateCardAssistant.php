<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How the writing assistant's prices are made: its cost, plus a margin.
 */
class RateCardAssistant extends JsonSerializableType
{
    /**
     * @var int $margin The margin added to the assistant's cost, in percent.
     */
    #[JsonProperty('margin')]
    public int $margin;

    /**
     * @param array{
     *   margin: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->margin = $values['margin'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
