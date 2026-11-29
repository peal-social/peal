<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A cell of a CSV row that cannot be read, and why.
 */
class ImportCellProblem extends JsonSerializableType
{
    /**
     * @var value-of<ImportColumn> $column The cell's column.
     */
    #[JsonProperty('column')]
    public string $column;

    /**
     * @var value-of<ImportCellProblemProblem> $problem `missing`: the row needs the cell, and it is empty. `invalid`: what it holds is not valid for its column.
     */
    #[JsonProperty('problem')]
    public string $problem;

    /**
     * @param array{
     *   column: value-of<ImportColumn>,
     *   problem: value-of<ImportCellProblemProblem>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->column = $values['column'];
        $this->problem = $values['problem'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
