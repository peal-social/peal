<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a CSV import came to.
 */
class ImportResult extends JsonSerializableType
{
    /**
     * @var int $created How many posts it made, or answered again from an earlier request.
     */
    #[JsonProperty('created')]
    public int $created;

    /**
     * @var bool $dryRun Whether it only checked the file.
     */
    #[JsonProperty('dryRun')]
    public bool $dryRun;

    /**
     * @var array<ImportRowResult> $rows One result per row, in the file's order.
     */
    #[JsonProperty('rows'), ArrayType([ImportRowResult::class])]
    public array $rows;

    /**
     * @param array{
     *   created: int,
     *   dryRun: bool,
     *   rows: array<ImportRowResult>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->created = $values['created'];
        $this->dryRun = $values['dryRun'];
        $this->rows = $values['rows'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
