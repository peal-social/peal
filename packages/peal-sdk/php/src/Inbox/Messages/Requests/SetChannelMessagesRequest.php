<?php

namespace Peal\Inbox\Messages\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class SetChannelMessagesRequest extends JsonSerializableType
{
    /**
     * @var bool $enabled `true` turns the channel's direct messages on; `false` turns them off and deletes the conversations Peal kept of the channel.
     */
    #[JsonProperty('enabled')]
    public bool $enabled;

    /**
     * @param array{
     *   enabled: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->enabled = $values['enabled'];
    }
}
