<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The queue `queueId` has no slot for the post: it has no slot at all (`noSlots`), or every slot of the year to come is taken (`full`). Add slots to the queue, or choose a time. Nothing was made or moved.
 */
class QueueHasNoRoomEncoded extends JsonSerializableType
{
    /**
     * @var value-of<QueueHasNoRoomEncodedTag> $tag The kind of object, always `QueueHasNoRoom`.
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
     * @var string $queueId The id of the queue with no free slot.
     */
    #[JsonProperty('queueId')]
    public string $queueId;

    /**
     * @var value-of<QueueNoRoom> $reason Why the queue has no slot to give.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<QueueHasNoRoomEncodedTag>,
     *   queueId: string,
     *   reason: value-of<QueueNoRoom>,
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
        $this->queueId = $values['queueId'];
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
