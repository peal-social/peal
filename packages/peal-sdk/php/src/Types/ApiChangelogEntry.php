<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * One release of the API: what it changed from the one before.
 */
class ApiChangelogEntry extends JsonSerializableType
{
    /**
     * @var int $additions How many additions the release made in all: operations, fields, values and errors.
     */
    #[JsonProperty('additions')]
    public int $additions;

    /**
     * @var array<BreakingChange> $breaking The changes that could break a client. Empty in almost every release: the API only grows.
     */
    #[JsonProperty('breaking'), ArrayType([BreakingChange::class])]
    public array $breaking;

    /**
     * @var DateTime $date The day of the release, in UTC (ISO 8601, as `2026-11-09`), which is the API's version.
     */
    #[JsonProperty('date'), Date(Date::TYPE_DATE)]
    public DateTime $date;

    /**
     * @var array<string> $deprecations The operations the release deprecated, by operation id (`posts.list`).
     */
    #[JsonProperty('deprecations'), ArrayType(['string'])]
    public array $deprecations;

    /**
     * @var array<string> $operations The operations the release added, by operation id.
     */
    #[JsonProperty('operations'), ArrayType(['string'])]
    public array $operations;

    /**
     * @var string $title The release's title.
     */
    #[JsonProperty('title')]
    public string $title;

    /**
     * @param array{
     *   additions: int,
     *   breaking: array<BreakingChange>,
     *   date: DateTime,
     *   deprecations: array<string>,
     *   operations: array<string>,
     *   title: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->additions = $values['additions'];
        $this->breaking = $values['breaking'];
        $this->date = $values['date'];
        $this->deprecations = $values['deprecations'];
        $this->operations = $values['operations'];
        $this->title = $values['title'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
