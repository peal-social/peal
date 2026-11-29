<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The rule ended (`reason`) and changes no more. Resume it when it ended for a reason that can be put right (`planLimit`, `contentRejected`, `noChannels`, `queueFull`, `sourceWithdrawn`); start a new rule from the post otherwise.
 */
class RecyclingRuleEndedEncoded extends JsonSerializableType
{
    /**
     * @var value-of<RecyclingRuleEndedEncodedTag> $tag The kind of object, always `RecyclingRuleEnded`.
     */
    #[JsonProperty('_tag')]
    public string $tag;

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
     * @var string $reason Why the rule ended: `completed`, `stopped`, `sourceGone`, `starterGone`, `noChannels`, `contentRejected`, `planLimit`, `queueGone`, `queueFull` or `sourceWithdrawn`.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<RecyclingRuleEndedEncodedTag>,
     *   reason: string,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->reason = $values['reason'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
