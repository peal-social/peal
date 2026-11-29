<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post goes out on a Slack channel, on every part of a thread. Scheduling needs none of them.
 */
class SlackOptions extends JsonSerializableType
{
    /**
     * @var ?bool $unfurlLinks True shows previews of the pages and the media the text links to. Left out, the message shows none.
     */
    #[JsonProperty('unfurlLinks')]
    public ?bool $unfurlLinks;

    /**
     * @param array{
     *   unfurlLinks?: ?bool,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->unfurlLinks = $values['unfurlLinks'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
