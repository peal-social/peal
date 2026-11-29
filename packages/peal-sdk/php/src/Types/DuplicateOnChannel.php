<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A channel that already has the content, and the post that sends it.
 */
class DuplicateOnChannel extends JsonSerializableType
{
    /**
     * @var string $channelId The id of the channel that already has the content.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var string $postId The id of the earliest post that sends the content to that channel within the window.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @param array{
     *   channelId: string,
     *   postId: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->postId = $values['postId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
