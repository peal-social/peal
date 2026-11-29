<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post goes out on a Discord channel, on every part of a thread. Scheduling needs none of them; a forum channel needs a thread name.
 */
class DiscordOptions extends JsonSerializableType
{
    /**
     * @var ?bool $mentions Notifies whoever the text mentions: people, roles and `@everyone`. Left out, the message notifies nobody it mentions.
     */
    #[JsonProperty('mentions')]
    public ?bool $mentions;

    /**
     * @var ?bool $silent Sends the message without a notification.
     */
    #[JsonProperty('silent')]
    public ?bool $silent;

    /**
     * @var ?bool $suppressEmbeds Shows no embed for the text's links.
     */
    #[JsonProperty('suppressEmbeds')]
    public ?bool $suppressEmbeds;

    /**
     * @var ?string $threadName The title of the forum post the first part opens: one line of 1 to 100 characters. A forum or media channel needs it; any other channel refuses it.
     */
    #[JsonProperty('threadName')]
    public ?string $threadName;

    /**
     * @param array{
     *   mentions?: ?bool,
     *   silent?: ?bool,
     *   suppressEmbeds?: ?bool,
     *   threadName?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->mentions = $values['mentions'] ?? null;
        $this->silent = $values['silent'] ?? null;
        $this->suppressEmbeds = $values['suppressEmbeds'] ?? null;
        $this->threadName = $values['threadName'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
