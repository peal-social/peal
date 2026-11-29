<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post goes out on a Telegram channel or group, on every part of a thread. Scheduling needs none of them.
 */
class TelegramOptions extends JsonSerializableType
{
    /**
     * @var ?bool $linkPreview False sends a text alone without its link's preview; a part with media shows none whatever it says. Left out, the preview is shown.
     */
    #[JsonProperty('linkPreview')]
    public ?bool $linkPreview;

    /**
     * @var ?bool $silent Sends the message with a notification that makes no sound.
     */
    #[JsonProperty('silent')]
    public ?bool $silent;

    /**
     * @param array{
     *   linkPreview?: ?bool,
     *   silent?: ?bool,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->linkPreview = $values['linkPreview'] ?? null;
        $this->silent = $values['silent'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
