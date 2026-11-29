<?php

namespace Peal\Channels\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class StartSiteSignIn extends JsonSerializableType
{
    /**
     * @var ?string $channelId The id of the channel to reconnect, as `channels.list` answers it. The sign-in must reach that channel's site again. Left out, the sign-in connects a new site.
     */
    #[JsonProperty('channelId')]
    public ?string $channelId;

    /**
     * @param array{
     *   channelId?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->channelId = $values['channelId'] ?? null;
    }
}
