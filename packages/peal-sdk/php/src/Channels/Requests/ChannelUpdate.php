<?php

namespace Peal\Channels\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ChannelUpdate extends JsonSerializableType
{
    /**
     * @var ?string $label The name the workspace calls the channel by: 60 characters at most, on one line, with no spaces at either end. Null takes the name away.
     */
    #[JsonProperty('label')]
    public ?string $label;

    /**
     * @param array{
     *   label?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->label = $values['label'] ?? null;
    }
}
