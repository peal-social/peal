<?php

namespace Peal\Automations\Recycling\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\RecyclingVariant;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class RecyclingResume extends JsonSerializableType
{
    /**
     * @var ?array<RecyclingVariant> $variants The texts the rule's posts take turns with, 10 at most: the source's text, then each variant in turn, then the source's again. Each is checked as the source saying it would be. Left out, the rule keeps its own.
     */
    #[JsonProperty('variants'), ArrayType([RecyclingVariant::class])]
    public ?array $variants;

    /**
     * @param array{
     *   variants?: ?array<RecyclingVariant>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->variants = $values['variants'] ?? null;
    }
}
