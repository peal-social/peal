<?php

namespace Peal\Media\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class MediaDescription extends JsonSerializableType
{
    /**
     * @var ?string $altText What the file shows, for people who cannot see it: the description platforms attach to it. Trimmed, and 2,000 characters at most (AltTextTooLong). Null, or only spaces, removes it.
     */
    #[JsonProperty('altText')]
    public ?string $altText;

    /**
     * @param array{
     *   altText?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->altText = $values['altText'] ?? null;
    }
}
