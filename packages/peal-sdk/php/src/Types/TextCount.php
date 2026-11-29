<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A text's length in one of the units a platform counts in, and its limit.
 */
class TextCount extends JsonSerializableType
{
    /**
     * @var int $length The text's length, counted in `unit`.
     */
    #[JsonProperty('length')]
    public int $length;

    /**
     * @var int $maximum The most the platform takes, in the same unit.
     */
    #[JsonProperty('maximum')]
    public int $maximum;

    /**
     * @var value-of<TextUnit> $unit What is counted.
     */
    #[JsonProperty('unit')]
    public string $unit;

    /**
     * @param array{
     *   length: int,
     *   maximum: int,
     *   unit: value-of<TextUnit>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->length = $values['length'];
        $this->maximum = $values['maximum'];
        $this->unit = $values['unit'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
