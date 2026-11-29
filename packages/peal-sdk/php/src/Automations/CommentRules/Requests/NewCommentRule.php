<?php

namespace Peal\Automations\CommentRules\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class NewCommentRule extends JsonSerializableType
{
    /**
     * @var ?string $channelId The id of the channel whose posts' comments the rule answers. Give exactly one of `channelId` and `postId`.
     */
    #[JsonProperty('channelId')]
    public ?string $channelId;

    /**
     * @var array<string> $keywords The words the rule listens for: 1 to 10, each 60 characters at most. A comment matches when it holds one as a whole word, whatever its case and accents.
     */
    #[JsonProperty('keywords'), ArrayType(['string'])]
    public array $keywords;

    /**
     * @var ?string $postId The id of a post that went out, whose comments the rule answers on the channels the post is for. Give exactly one of `channelId` and `postId`.
     */
    #[JsonProperty('postId')]
    public ?string $postId;

    /**
     * @var ?string $privateReply The one private message sent to the author of each comment the rule answers, after its public reply is out: on Instagram and Facebook Pages, within 7 days of the comment, on the channels whose messages are on. Plain text, 5000 characters at most, not empty. Left out, the rule answers in public only.
     */
    #[JsonProperty('privateReply')]
    public ?string $privateReply;

    /**
     * @var string $reply The public reply the rule sends. Plain text, 5000 characters at most, not empty, and no longer than each platform takes.
     */
    #[JsonProperty('reply')]
    public string $reply;

    /**
     * @param array{
     *   keywords: array<string>,
     *   reply: string,
     *   channelId?: ?string,
     *   postId?: ?string,
     *   privateReply?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'] ?? null;
        $this->keywords = $values['keywords'];
        $this->postId = $values['postId'] ?? null;
        $this->privateReply = $values['privateReply'] ?? null;
        $this->reply = $values['reply'];
    }
}
