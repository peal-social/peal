<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class RecyclingRuleVariantsItem extends JsonSerializableType
{
    /**
     * @var array<TextOverride> $overrides The post's texts by channel, in place of the source's. The media, the later parts and the options stay the source's. Empty for none.
     */
    #[JsonProperty('overrides'), ArrayType([TextOverride::class])]
    public array $overrides;

    /**
     * @var string $text The text the post says in place of the source's first part.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   overrides: array<TextOverride>,
     *   text: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->overrides = $values['overrides'];
        $this->text = $values['text'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
