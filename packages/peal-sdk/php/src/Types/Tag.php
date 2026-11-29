<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A label a workspace files its posts under. Tags stay inside Peal: nothing of a tag goes out with a post.
 */
class Tag extends JsonSerializableType
{
    /**
     * @var value-of<TagColour> $colour The tag's colour.
     */
    #[JsonProperty('colour')]
    public string $colour;

    /**
     * @var DateTime $createdAt When the tag was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $id The tag's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $name The tag's name. No other tag of the workspace has it, whatever its case.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @param array{
     *   colour: value-of<TagColour>,
     *   createdAt: DateTime,
     *   id: string,
     *   name: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->colour = $values['colour'];
        $this->createdAt = $values['createdAt'];
        $this->id = $values['id'];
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
