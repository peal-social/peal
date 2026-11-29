<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What the platform takes of each file's alt text.
 */
class MediaCapabilitiesAltText extends JsonSerializableType
{
    /**
     * @var int $maxLength The longest alt text of one image or video, in code points.
     */
    #[JsonProperty('maxLength')]
    public int $maxLength;

    /**
     * @var ?bool $shown Whether the platform shows the alt text. Null when Peal does not know.
     */
    #[JsonProperty('shown')]
    public ?bool $shown;

    /**
     * @param array{
     *   maxLength: int,
     *   shown?: ?bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->maxLength = $values['maxLength'];
        $this->shown = $values['shown'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
