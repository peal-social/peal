<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class LivePostEdit extends JsonSerializableType
{
    /**
     * @var ?string $wait How many seconds to wait for the outcome before answering, from 0 to 60. Left out, it answers at once.
     */
    public ?string $wait;

    /**
     * @var ?int $part The place of the part to edit, from 0 (the post itself). Left out, 0.
     */
    #[JsonProperty('part')]
    public ?int $part;

    /**
     * @var string $text The part's new text on that channel, never empty, 65536 characters at most. It is checked as the channel's text is when a post is scheduled.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   text: string,
     *   wait?: ?string,
     *   part?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->wait = $values['wait'] ?? null;
        $this->part = $values['part'] ?? null;
        $this->text = $values['text'];
    }
}
