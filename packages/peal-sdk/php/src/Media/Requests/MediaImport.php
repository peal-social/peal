<?php

namespace Peal\Media\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class MediaImport extends JsonSerializableType
{
    /**
     * @var ?string $altText What the file shows, for people who cannot see it: the description platforms attach to it. Trimmed, and 2,000 characters at most (AltTextTooLong). It can also be written later.
     */
    #[JsonProperty('altText')]
    public ?string $altText;

    /**
     * @var string $url The file's address: an HTTPS URL anyone can fetch, without credentials, 2048 characters at most.
     */
    #[JsonProperty('url')]
    public string $url;

    /**
     * @param array{
     *   url: string,
     *   altText?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->altText = $values['altText'] ?? null;
        $this->url = $values['url'];
    }
}
