<?php

namespace Peal\Automations\Recycling\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;
use Peal\Types\RecyclingVariant;
use Peal\Core\Types\ArrayType;

class RecyclingRuleChange extends JsonSerializableType
{
    /**
     * @var ?int $count How many posts it makes in all, the source counted: from 2 to 100. Null takes the count away.
     */
    #[JsonProperty('count')]
    public ?int $count;

    /**
     * @var ?bool $paused True pauses the rule; false sets a paused rule going again.
     */
    #[JsonProperty('paused')]
    public ?bool $paused;

    /**
     * @var ?DateTime $until The last day it makes a post on, as YYYY-MM-DD in the source's time zone. Null takes it away.
     */
    #[JsonProperty('until'), Date(Date::TYPE_DATE)]
    public ?DateTime $until;

    /**
     * @var ?array<RecyclingVariant> $variants The texts the rule's posts take turns with, 10 at most: the source's text, then each variant in turn, then the source's again. Each is checked as the source saying it would be. An empty array takes them away.
     */
    #[JsonProperty('variants'), ArrayType([RecyclingVariant::class])]
    public ?array $variants;

    /**
     * @param array{
     *   count?: ?int,
     *   paused?: ?bool,
     *   until?: ?DateTime,
     *   variants?: ?array<RecyclingVariant>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->count = $values['count'] ?? null;
        $this->paused = $values['paused'] ?? null;
        $this->until = $values['until'] ?? null;
        $this->variants = $values['variants'] ?? null;
    }
}
