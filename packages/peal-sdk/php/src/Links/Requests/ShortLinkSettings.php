<?php

namespace Peal\Links\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ShortLinkSettings extends JsonSerializableType
{
    /**
     * @var bool $byDefault Whether new posts ask for short links unless they say not (`shortenLinks`).
     */
    #[JsonProperty('byDefault')]
    public bool $byDefault;

    /**
     * @param array{
     *   byDefault: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->byDefault = $values['byDefault'];
    }
}
