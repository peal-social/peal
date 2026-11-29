<?php

namespace Peal\Channels\DefaultOptions\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\TargetOptions;
use Peal\Core\Json\JsonProperty;

class NewChannelDefaults extends JsonSerializableType
{
    /**
     * @var TargetOptions $options The options to keep, of the channel's own platform. They may be unfinished, as a draft's may be.
     */
    #[JsonProperty('options')]
    public TargetOptions $options;

    /**
     * @param array{
     *   options: TargetOptions,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->options = $values['options'];
    }
}
