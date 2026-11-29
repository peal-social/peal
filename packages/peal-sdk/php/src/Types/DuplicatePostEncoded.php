<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * Another post of the workspace sends the same content (the text the channel receives and the same media, in the same order) to some of the same channels, less than 23 hours from this one's time: nothing was made. `duplicates` names each such channel and that post. Only posts that go out or went out count, those that wait for an approval among them: not drafts, cancelled posts, nor a channel where the post failed. When it is meant, send the request again with `allowDuplicate: true`.
 */
class DuplicatePostEncoded extends JsonSerializableType
{
    /**
     * @var ?string $code The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var ?string $message One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
     */
    #[JsonProperty('message')]
    public ?string $message;

    /**
     * @var ?string $requestId The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
     */
    #[JsonProperty('requestId')]
    public ?string $requestId;

    /**
     * @var array<DuplicateOnChannel> $duplicates One entry per channel that has the content, with the earliest post that sends it there in that time. Empty when another row of the same imported file has it, which is no post yet: `message` names the row.
     */
    #[JsonProperty('duplicates'), ArrayType([DuplicateOnChannel::class])]
    public array $duplicates;

    /**
     * @param array{
     *   duplicates: array<DuplicateOnChannel>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->duplicates = $values['duplicates'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
