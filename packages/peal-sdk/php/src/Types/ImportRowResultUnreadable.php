<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class ImportRowResultUnreadable extends JsonSerializableType
{
    /**
     * @var ?ImportRowResultUnreadableCells $cells Set when the row has more or fewer cells than the first line names, as a comma its text did not quote makes it. Such a row is not read at all, and `problems` is empty.
     */
    #[JsonProperty('cells')]
    public ?ImportRowResultUnreadableCells $cells;

    /**
     * @var array<ImportCellProblem> $problems The cells that could not be read.
     */
    #[JsonProperty('problems'), ArrayType([ImportCellProblem::class])]
    public array $problems;

    /**
     * @var int $row The row's place under the file's first line, from 1. Blank lines are not counted.
     */
    #[JsonProperty('row')]
    public int $row;

    /**
     * @param array{
     *   problems: array<ImportCellProblem>,
     *   row: int,
     *   cells?: ?ImportRowResultUnreadableCells,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->cells = $values['cells'] ?? null;
        $this->problems = $values['problems'];
        $this->row = $values['row'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
