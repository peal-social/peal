<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A lookup a channel has: its name, the fields its input takes, whether its answer comes in pages, and the options of the platform whose values it answers.
 */
class LookupDescription extends JsonSerializableType
{
    /**
     * @var array<string> $fills The names of the platform's options whose values the lookup answers.
     */
    #[JsonProperty('fills'), ArrayType(['string'])]
    public array $fills;

    /**
     * @var array<FieldDescription> $input The fields the lookup's input takes, each saying whether the lookup needs it.
     */
    #[JsonProperty('input'), ArrayType([FieldDescription::class])]
    public array $input;

    /**
     * @var value-of<LookupName> $name The lookup's name, which `channels.lookups.run` takes.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var bool $paged Whether the answer comes in pages: each names the next page's `cursor` until the last one.
     */
    #[JsonProperty('paged')]
    public bool $paged;

    /**
     * @var value-of<Platform> $platform The platform the lookup asks.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @param array{
     *   fills: array<string>,
     *   input: array<FieldDescription>,
     *   name: value-of<LookupName>,
     *   paged: bool,
     *   platform: value-of<Platform>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->fills = $values['fills'];
        $this->input = $values['input'];
        $this->name = $values['name'];
        $this->paged = $values['paged'];
        $this->platform = $values['platform'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
