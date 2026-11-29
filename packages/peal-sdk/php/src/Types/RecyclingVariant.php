<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A text a recycling rule's post says in place of the source's: it replaces the first part's text and the texts by channel.
 */
class RecyclingVariant extends JsonSerializableType
{
    /**
     * @var ?array<TextOverride> $overrides The post's texts by channel, in place of the source's. The media, the later parts and the options stay the source's. None when left out.
     */
    #[JsonProperty('overrides'), ArrayType([TextOverride::class])]
    public ?array $overrides;

    /**
     * @var string $text The text the post says in place of the source's first part. 65536 characters at most.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   text: string,
     *   overrides?: ?array<TextOverride>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->overrides = $values['overrides'] ?? null;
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
