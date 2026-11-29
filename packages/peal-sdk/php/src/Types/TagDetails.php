<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A tag's name and colour, as a member writes them.
 */
class TagDetails extends JsonSerializableType
{
    /**
     * @var value-of<TagColour> $colour The tag's colour.
     */
    #[JsonProperty('colour')]
    public string $colour;

    /**
     * @var string $name The tag's name: 40 characters at most, on one line, with no spaces at either end. No other tag of the workspace may have it, whatever its case.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @param array{
     *   colour: value-of<TagColour>,
     *   name: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->colour = $values['colour'];
        $this->name = $values['name'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
