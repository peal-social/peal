<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Set when the row has more or fewer cells than the first line names, as a comma its text did not quote makes it. Such a row is not read at all, and `problems` is empty.
 */
class ImportRowResultUnreadableCells extends JsonSerializableType
{
    /**
     * @var int $expected How many cells the first line names.
     */
    #[JsonProperty('expected')]
    public int $expected;

    /**
     * @var int $found How many cells the row has.
     */
    #[JsonProperty('found')]
    public int $found;

    /**
     * @param array{
     *   expected: int,
     *   found: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->expected = $values['expected'];
        $this->found = $values['found'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
