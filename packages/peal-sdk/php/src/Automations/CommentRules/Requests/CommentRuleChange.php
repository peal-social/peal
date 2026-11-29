<?php

namespace Peal\Automations\CommentRules\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class CommentRuleChange extends JsonSerializableType
{
    /**
     * @var ?array<string> $keywords The rule's new keywords. The words the rule listens for: 1 to 10, each 60 characters at most. A comment matches when it holds one as a whole word, whatever its case and accents.
     */
    #[JsonProperty('keywords'), ArrayType(['string'])]
    public ?array $keywords;

    /**
     * @var ?bool $paused `true` pauses the rule; `false` sets it going again.
     */
    #[JsonProperty('paused')]
    public ?bool $paused;

    /**
     * @var ?string $privateReply The rule's new private reply, 5000 characters at most, not empty. Null takes it off.
     */
    #[JsonProperty('privateReply')]
    public ?string $privateReply;

    /**
     * @var ?string $reply The rule's new public reply, 5000 characters at most, not empty.
     */
    #[JsonProperty('reply')]
    public ?string $reply;

    /**
     * @param array{
     *   keywords?: ?array<string>,
     *   paused?: ?bool,
     *   privateReply?: ?string,
     *   reply?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->keywords = $values['keywords'] ?? null;
        $this->paused = $values['paused'] ?? null;
        $this->privateReply = $values['privateReply'] ?? null;
        $this->reply = $values['reply'] ?? null;
    }
}
