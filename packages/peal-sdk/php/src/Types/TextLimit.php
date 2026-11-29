<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A limit on a post's text: at most `maximum`, counted in `unit`.
 */
class TextLimit extends JsonSerializableType
{
    /**
     * @var int $maximum The most the text may hold, counted in `unit`.
     */
    #[JsonProperty('maximum')]
    public int $maximum;

    /**
     * @var value-of<TextUnit> $unit What `maximum` counts.
     */
    #[JsonProperty('unit')]
    public string $unit;

    /**
     * @param array{
     *   maximum: int,
     *   unit: value-of<TextUnit>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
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
